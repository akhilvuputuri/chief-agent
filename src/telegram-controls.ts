import { createHash, randomUUID } from "node:crypto";
import type { Api } from "grammy";
import type {
  ForceReply,
  InlineKeyboardButton,
  InlineKeyboardMarkup,
  Message,
  PollAnswer,
  ReplyKeyboardMarkup,
  ReplyKeyboardRemove,
} from "grammy/types";
import type { Database } from "./db.js";
import { event } from "./db.js";
import { parseControls, type AnswerControls } from "./answer-controls.js";
import { errorFields, opsLog } from "./ops-log.js";
import {
  inThread,
  sentThread,
  TelegramSendWithheld,
  withTelegramSendGuard,
} from "./telegram-topics.js";

// Answer controls (answer-controls.ts) on Telegram: tap-to-answer choices, copy buttons, a
// poll and a native picker. Every label lives server-side in the events table; callback data
// is `q:<host id>:<index>`, so no model text reaches callback data, and `q:` is no approval
// handler's prefix. A tap or a vote is owner INPUT that telegram.ts records through the same
// claimed, persisted intake as a typed message; nothing here invokes the model or approves.

/** Callback data of a choice button: a host-made state id and a choice index, or o for Other. */
export const choiceCallback = /^q:([0-9a-f]{32}):([0-3]|o)$/;
const uuid = (hex: string) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
/** A stable run id for a lookup key, so the events(run_id) index finds the row. */
const keyed = (key: string) => {
  const h = createHash("sha256").update(key).digest("hex");
  return uuid(`${h.slice(0, 12)}4${h.slice(13, 16)}8${h.slice(17, 32)}`);
};
const pollRun = (pollId: string) => keyed(`telegram-poll:${pollId}`);
const pickerRun = (user: string) => keyed(`telegram-picker:${user}`);

/** "14:02" in the owner's time zone. */
export const clock = (at: Date) =>
  at.toLocaleTimeString("en-GB", {
    timeZone: "Asia/Singapore",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
/** A greyed, untappable record of what was decided or chosen, in place of the buttons. */
export const decidedRecord = (
  text: string,
  at = new Date(),
): InlineKeyboardButton[][] => [
  [{ text: `${text} ${clock(at)}`, disabled: {} }],
];
/** Bot API 9.4 button colours: approve/confirm is green, reject/cancel is red. */
export const confirmStyle = { style: "success" } as const;
export const rejectStyle = { style: "danger" } as const;

interface ChoiceState {
  version: 1;
  chat: string;
  run: string;
  thread: number | null;
  choices: string[];
  copy: { label: string; text: string }[];
  /** The message that asked the question: a typed reply to it resolves to this turn. */
  question?: number;
  /** The message carrying the buttons. */
  message?: number;
  created: number;
  chosen?: number;
  chosenAt?: number;
  chosenUpdate?: number;
  otherPrompt?: number;
}
const copyRows = (copy: ChoiceState["copy"]): InlineKeyboardButton[][] =>
  copy.map((item) => [
    { text: `📋 ${item.label}`, copy_text: { text: item.text } },
  ]);
const choiceKeyboard = (
  id: string,
  state: ChoiceState,
): InlineKeyboardMarkup => {
  const hex = id.replaceAll("-", "");
  return {
    inline_keyboard: [
      ...state.choices.map((text, index) => [
        { text, callback_data: `q:${hex}:${index}` },
      ]),
      ...(state.choices.length
        ? [[{ text: "Other…", callback_data: `q:${hex}:o` }]]
        : []),
      ...copyRows(state.copy),
    ],
  };
};
const pickers = {
  location: {
    button: { text: "📍 Share my location", request_location: true },
    placeholder: "Tap the button to share your location",
    prompt: "Tap 📍 Share my location below to send your current location.",
  },
  contact: {
    button: { text: "📇 Share my contact", request_contact: true },
    placeholder: "Tap the button to share your contact",
    prompt: "Tap 📇 Share my contact below to send your phone number.",
  },
  users: {
    button: { text: "👤 Choose people" },
    placeholder: "Tap the button to choose people",
    prompt: "Tap 👤 Choose people below to pick from your Telegram contacts.",
  },
} as const;
function pickerKeyboard(
  kind: NonNullable<AnswerControls["request"]>,
  requestId: number,
): ReplyKeyboardMarkup {
  const button =
    kind === "users"
      ? {
          ...pickers.users.button,
          request_users: {
            request_id: requestId,
            user_is_bot: false,
            max_quantity: 10,
            request_name: true,
            request_username: true,
          },
        }
      : pickers[kind].button;
  return {
    keyboard: [[button]],
    one_time_keyboard: true,
    resize_keyboard: true,
    input_field_placeholder: pickers[kind].placeholder,
  };
}
type Markup =
  InlineKeyboardMarkup | ReplyKeyboardMarkup | ReplyKeyboardRemove | ForceReply;
export type ControlApi = Pick<Api, "sendMessage"> &
  Partial<Pick<Api, "sendPoll">>;
type Send = (
  text: string,
  options: Parameters<Api["sendMessage"]>[2],
) => Promise<Message.TextMessage | undefined>;

/**
 * The controls of one answer delivery. The answer's last plain message carries the inline
 * buttons, or else the picker; whatever it cannot carry (an answer shown as a paged view,
 * or both kinds at once) follows in its own short message, then the poll.
 */
export class AnswerControlsOut {
  private attachedInline = false;
  private attachedPicker = false;
  private attachedCleanup = false;
  private constructor(
    private db: Database,
    private user: string,
    private run: string,
    private controls: AnswerControls,
    private choiceId: string | undefined,
    private state: ChoiceState | undefined,
    private cleanup: number | undefined,
  ) {}
  /** Nothing to render returns undefined; choice state is saved before anything is sent. */
  static async prepare(
    db: Database,
    user: string,
    chat: string,
    run: string,
    delivery: AnswerControls & { reason?: string },
    kind: string,
    tidy: (text: string) => string,
    now: () => number,
  ) {
    if (kind !== "answer") return undefined;
    const raw = {
      choices: delivery.choices,
      poll: delivery.poll,
      request: delivery.request,
      copy: delivery.copy,
    };
    let controls = parseControls(raw);
    if (
      Object.values(raw).some((v) => v !== undefined) &&
      !Object.keys(controls).length
    )
      opsLog("telegram.controls_invalid", "warn", { runId: run });
    // A turn that produced an approval card is decided there (answer-controls.ts).
    if (
      (controls.choices || controls.poll || controls.request) &&
      delivery.reason !== "awaiting_user"
    ) {
      opsLog("telegram.controls_dropped", "warn", {
        runId: run,
        reason: delivery.reason ?? "answer",
      });
      controls = controls.copy ? { copy: controls.copy } : {};
    }
    // Labels are prose; copied text is delivered exactly, like source URLs.
    const shown = (text: string) => tidy(text).trim() || text;
    if (controls.choices) controls.choices = controls.choices.map(shown);
    if (controls.copy)
      controls.copy = controls.copy.map((item) => ({
        ...item,
        label: shown(item.label),
      }));
    if (controls.poll)
      controls.poll = {
        ...controls.poll,
        question: shown(controls.poll.question),
        options: controls.poll.options.map(shown),
      };
    let cleanup: number | undefined;
    if (!controls.request) {
      const picker = (
        await db.query(
          "SELECT id,data,created_at FROM events WHERE run_id=$1 AND user_id=$2 AND type='telegram.picker_state' ORDER BY id DESC LIMIT 1",
          [pickerRun(user), user],
        )
      ).rows[0];
      // A picker keyboard is removed by the first answer after the owner replied to it.
      if (
        picker &&
        !picker.data.closed &&
        (
          await db.query(
            "SELECT 1 FROM conversation_inputs WHERE user_id=$1 AND received_at>$2 LIMIT 1",
            [user, picker.created_at],
          )
        ).rows.length
      )
        cleanup = Number(picker.id);
    }
    if (!Object.keys(controls).length && cleanup === undefined)
      return undefined;
    let choiceId: string | undefined;
    let state: ChoiceState | undefined;
    if (controls.choices || controls.copy) {
      choiceId = randomUUID();
      state = {
        version: 1,
        chat,
        run,
        thread: null,
        choices: controls.choices ?? [],
        copy: controls.copy ?? [],
        created: now(),
      };
      await event(
        db,
        user,
        choiceId,
        "telegram.choice_state",
        state as unknown as Record<string, unknown>,
      );
    }
    return new AnswerControlsOut(
      db,
      user,
      run,
      controls,
      choiceId,
      state,
      cleanup,
    );
  }
  /** The markup for the answer's last plain message, if it can carry one. */
  attach(): Markup | undefined {
    if (this.choiceId && this.state) {
      this.attachedInline = true;
      return choiceKeyboard(this.choiceId, this.state);
    }
    if (this.controls.request) {
      this.attachedPicker = true;
      return pickerKeyboard(this.controls.request, this.requestId);
    }
    if (this.cleanup !== undefined) {
      this.attachedCleanup = true;
      return { remove_keyboard: true };
    }
    return undefined;
  }
  /** Telegram refused the markup on the answer: it was sent without it. */
  detach() {
    this.attachedInline = this.attachedPicker = this.attachedCleanup = false;
  }
  private requestId = 1 + Math.floor(Math.random() * 0x7ffffffe);
  /**
   * After the answer: records the question message, sends whatever the answer could not
   * carry, then the poll. A control that fails is logged and skipped; the answer itself was
   * already delivered. Returns the number of extra messages sent.
   */
  async finish(
    api: ControlApi,
    chat: string,
    extra: { message_thread_id?: number },
    question: { message_id: number; message_thread_id?: number },
    guard?: () => Promise<boolean>,
  ) {
    let messages = 0;
    const thread = sentThread(question, extra.message_thread_id) ?? null;
    const send: Send = async (text, options) => {
      if (guard && !(await guard())) throw new TelegramSendWithheld();
      return withTelegramSendGuard(guard, () =>
        api.sendMessage(chat, text, { ...extra, ...options }),
      );
    };
    try {
      if (this.choiceId && this.state) {
        let carrier = question.message_id;
        if (!this.attachedInline) {
          const sent = await send(
            this.state.choices.length
              ? "Tap an answer, or Other… to type your own."
              : "Tap to copy.",
            { reply_markup: choiceKeyboard(this.choiceId, this.state) },
          );
          if (!sent) return messages;
          messages++;
          carrier = sent.message_id;
        }
        await this.db.query(
          "UPDATE events SET data=data || jsonb_build_object('question',$3::bigint,'message',$4::bigint,'thread',$5::bigint) WHERE run_id=$1 AND user_id=$2 AND type='telegram.choice_state'",
          [this.choiceId, this.user, question.message_id, carrier, thread],
        );
      }
      if (this.controls.request) {
        let carrier = question.message_id;
        if (!this.attachedPicker) {
          const sent = await send(pickers[this.controls.request].prompt, {
            reply_markup: pickerKeyboard(this.controls.request, this.requestId),
          });
          if (!sent) return messages;
          messages++;
          carrier = sent.message_id;
        }
        await event(
          this.db,
          this.user,
          pickerRun(this.user),
          "telegram.picker_state",
          {
            kind: this.controls.request,
            requestId: this.requestId,
            run: this.run,
            message: carrier,
            closed: false,
          },
        );
      }
      if (this.attachedCleanup && this.cleanup !== undefined)
        await this.db.query(
          "UPDATE events SET data=data || '{\"closed\":true}'::jsonb WHERE id=$1 AND user_id=$2",
          [this.cleanup, this.user],
        );
      if (this.controls.poll) {
        if (!api.sendPoll) throw new Error("Poll sending unavailable");
        const poll = this.controls.poll;
        if (guard && !(await guard())) throw new TelegramSendWithheld();
        const sent = await withTelegramSendGuard(guard, () =>
          api.sendPoll!(
            chat,
            poll.question,
            poll.options.map((text) => ({ text })),
            {
              ...extra,
              is_anonymous: false,
              allows_multiple_answers: poll.multiple ?? false,
            },
          ),
        );
        messages++;
        await event(
          this.db,
          this.user,
          pollRun(sent.poll.id),
          "telegram.poll_state",
          {
            version: 1,
            chat,
            run: this.run,
            thread: sentThread(sent, extra.message_thread_id) ?? null,
            pollId: sent.poll.id,
            question: poll.question,
            options: poll.options,
            multiple: poll.multiple ?? false,
            message: sent.message_id,
            questionMessage: question.message_id,
          },
        );
      }
    } catch (error) {
      if (error instanceof TelegramSendWithheld) return messages;
      // Not resent: an unconfirmed send may have arrived. The question is in the answer, so
      // the owner can still type a reply.
      opsLog("telegram.control_failed", "warn", {
        runId: this.run,
        ...errorFields(error),
      });
    }
    return messages;
  }
}

/** What a tap on a choice button means; the caller turns a choice into owner input. */
export type ChoiceTap =
  | { kind: "unavailable" }
  | { kind: "already" }
  | { kind: "other"; prompted: boolean }
  | {
      kind: "chosen";
      text: string;
      thread?: number;
      question?: number;
      run: string;
      /** Greys out the buttons; called once the input is recorded. */
      record: () => Promise<void>;
    };

/**
 * Settles a tap on a choice button. The state is bound to the exact chat and message that
 * carries the buttons, and the first tap claims it with a conditional update, so a double tap
 * or a forwarded keyboard never yields a second input. A replay of the same update (a restart
 * before the input was recorded) passes again; the update claim in telegram.ts dedupes it.
 * The caller claims the update and records the input before any network wait. If the tap
 * that chose never got that far (no update claim, or a failed one), a later tap may choose.
 */
export async function settleChoiceTap(
  db: Database,
  api: Pick<Api, "sendMessage" | "editMessageReplyMarkup">,
  user: string,
  chat: string,
  message: number,
  data: string,
  updateId: number,
  now = () => Date.now(),
): Promise<ChoiceTap> {
  const match = choiceCallback.exec(data);
  if (!match) return { kind: "unavailable" };
  const id = uuid(match[1]!);
  const bound = [id, user, chat, String(message)];
  const where =
    "run_id=$1 AND user_id=$2 AND type='telegram.choice_state' AND data->>'chat'=$3 AND data->>'message'=$4";
  const row = (await db.query(`SELECT data FROM events WHERE ${where}`, bound))
    .rows[0];
  if (!row) return { kind: "unavailable" };
  let state = row.data as ChoiceState;
  if (state.version !== 1) return { kind: "unavailable" };
  if (match[2] === "o") {
    if (state.chosen !== undefined) return { kind: "already" };
    const claimed = await db.query(
      `UPDATE events SET data=data || jsonb_build_object('otherPrompt',$5::bigint) WHERE ${where} AND NOT (data ? 'otherPrompt') AND NOT (data ? 'chosen') RETURNING data`,
      [...bound, now()],
    );
    if (!claimed.rows.length) return { kind: "other", prompted: false };
    let sent: Message.TextMessage;
    try {
      sent = await api.sendMessage(chat, "Type your answer.", {
        ...inThread(state.thread ?? undefined),
        reply_markup: {
          force_reply: true,
          input_field_placeholder: "Your answer",
        },
      });
    } catch (error) {
      // The prompt is not input; a later Other tap may ask again.
      await db.query(
        `UPDATE events SET data=data - 'otherPrompt' WHERE ${where}`,
        bound,
      );
      throw error;
    }
    // A typed reply to the prompt resolves to the question's turn, like a reply to the answer.
    await event(db, user, state.run, "telegram.message_sent", {
      messageId: sent.message_id,
      threadId: sentThread(sent, state.thread ?? undefined) ?? null,
      kind: "choice_prompt",
    });
    return { kind: "other", prompted: true };
  }
  const index = Number(match[2]);
  if (index >= state.choices.length) return { kind: "unavailable" };
  const claimed = await db.query(
    `UPDATE events SET data=data || jsonb_build_object('chosen',$5::int,'chosenAt',$6::bigint,'chosenUpdate',$7::bigint) WHERE ${where} AND NOT (data ? 'chosen') RETURNING data`,
    [...bound, index, now(), updateId],
  );
  if (claimed.rows.length) state = claimed.rows[0].data as ChoiceState;
  else {
    const current = (
      await db.query(`SELECT data FROM events WHERE ${where}`, bound)
    ).rows[0]?.data as ChoiceState | undefined;
    if (!current) return { kind: "already" };
    if (current.chosenUpdate === updateId) state = current;
    else {
      // The earlier tap chose but never became input: this tap may choose instead. The
      // conditional update lets only one later tap take it over.
      if (
        current.chosenUpdate === undefined ||
        !(await lostTap(db, user, current.chosenUpdate))
      )
        return { kind: "already" };
      const retaken = await db.query(
        `UPDATE events SET data=data || jsonb_build_object('chosen',$5::int,'chosenAt',$6::bigint,'chosenUpdate',$7::bigint) WHERE ${where} AND (data->>'chosenUpdate')::bigint=$8 RETURNING data`,
        [...bound, index, now(), updateId, current.chosenUpdate],
      );
      if (!retaken.rows.length) return { kind: "already" };
      state = retaken.rows[0].data as ChoiceState;
    }
  }
  const text = state.choices[state.chosen ?? index]!;
  const chosenAt = new Date(state.chosenAt ?? now());
  const copy = state.copy;
  return {
    kind: "chosen",
    text,
    thread: state.thread ?? undefined,
    question: state.question,
    run: state.run,
    // Cosmetic: the record is a disabled button and cannot be tapped. A failed edit leaves
    // the buttons, and a second tap is still refused above.
    record: () =>
      api
        .editMessageReplyMarkup(chat, message, {
          reply_markup: {
            inline_keyboard: [
              ...decidedRecord(`✓ ${text} ·`, chosenAt),
              ...copyRows(copy),
            ],
          },
        })
        .then(
          () => undefined,
          (error) =>
            opsLog("telegram.choice_record_failed", "warn", errorFields(error)),
        ),
  };
}

/**
 * Whether the tap that chose (its update) never became owner input: its update was never
 * claimed, or its claim failed. An unclaimed update is settled as failed here first, so if
 * that tap's handler is still running, its own claim loses and it makes no input; only one
 * of the two can.
 */
async function lostTap(db: Database, user: string, update: number) {
  const settled = await db.query(
    "INSERT INTO inbound_updates(update_id,user_id,status) VALUES($1,$2,'failed') ON CONFLICT DO NOTHING RETURNING update_id",
    [update, user],
  );
  if (settled.rows.length) return true;
  const row = (
    await db.query("SELECT status FROM inbound_updates WHERE update_id=$1", [
      update,
    ])
  ).rows[0];
  if (row?.status !== "failed") return false;
  // A failed claim means "never became input" only if the tap was never recorded: a
  // recorded tap whose turn then failed must not be taken over (a double tap would re-run
  // a failed turn that may have done part of its work). telegram.input_received is written
  // only after a full record; a failed record fails its input and writes none.
  const recorded = await db.query(
    "SELECT 1 FROM events WHERE user_id=$1 AND type='telegram.input_received' AND (data->>'updateId')::bigint=$2 LIMIT 1",
    [user, update],
  );
  return !recorded.rows.length;
}

/** The owner's words for a tapped choice; the reply anchor names the question. */
export const choiceInput = (text: string) =>
  `Tapped answer to your question: ${text}`;

/**
 * Settles an owner's vote on a poll Chief sent. A vote that matches the last one turned into
 * input (or an empty, retracted vote) is not input again. Votes are handled concurrently, so
 * one older than the last one taken (a smaller update id) is never input either. A replay of
 * the same update passes again; the update claim in telegram.ts dedupes it.
 */
export async function settlePollVote(
  db: Database,
  user: string,
  answer: Pick<PollAnswer, "poll_id" | "option_ids">,
  updateId: number,
): Promise<{ text: string; thread?: number; question?: number } | undefined> {
  const run = pollRun(answer.poll_id);
  const row = (
    await db.query(
      "SELECT data FROM events WHERE run_id=$1 AND user_id=$2 AND type='telegram.poll_state' ORDER BY id DESC LIMIT 1",
      [run, user],
    )
  ).rows[0];
  if (!row || row.data.version !== 1) return undefined;
  const options = row.data.options as string[];
  const ids = [...new Set(answer.option_ids)].sort((a, b) => a - b);
  if (!ids.length) {
    opsLog("telegram.poll_retracted", "info", { runId: row.data.run });
    return undefined;
  }
  if (ids.some((i) => !Number.isInteger(i) || i < 0 || i >= options.length))
    return undefined;
  const claimed = await db.query(
    "UPDATE events SET data=data || jsonb_build_object('answered',$3::jsonb,'answeredUpdate',$4::bigint) WHERE run_id=$1 AND user_id=$2 AND type='telegram.poll_state' AND (data->'answered') IS DISTINCT FROM $3::jsonb AND COALESCE((data->>'answeredUpdate')::bigint,0)<$4 RETURNING id",
    [run, user, JSON.stringify(ids), updateId],
  );
  if (!claimed.rows.length) {
    const same = (
      await db.query(
        "SELECT 1 FROM events WHERE run_id=$1 AND user_id=$2 AND type='telegram.poll_state' AND (data->>'answeredUpdate')::bigint=$3",
        [run, user, updateId],
      )
    ).rows.length;
    if (!same) return undefined;
  }
  return {
    text: `Poll answer to '${row.data.question}': ${ids.map((i) => options[i]).join("; ")}`,
    thread: row.data.thread ?? undefined,
    // A vote answers the turn that asked, like a reply to its message.
    question: row.data.questionMessage ?? undefined,
  };
}
