import { tidyOwnerText } from "./owner-text.js";
import {
  withTelegramSendGuard,
  TelegramSendWithheld,
  sentThread,
} from "./telegram-topics.js";
import { errorFields, opsLog } from "./ops-log.js";
import { HistoryStore } from "./history.js";
import { Canvases } from "./canvases.js";
import { randomUUID } from "node:crypto";
import type { Api } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";
import type { Database } from "./db.js";
import { event } from "./db.js";
import { answerSchema, type Delivery } from "./answer.js";
import { formatTelegram } from "./telegram-format.js";
import { inThread } from "./telegram-topics.js";
import { AnswerControlsOut } from "./telegram-controls.js";
import {
  initialPosition,
  renderView,
  type Action,
  type Position,
  type View,
} from "./telegram-view-render.js";

interface State {
  version: 1;
  chat: string;
  message?: number;
  view: View;
  position: Position;
  actions: Action[][];
  revision: number;
  created: number;
  expires: number;
  firstTap?: number;
  lastEdit?: number;
  /** Host-made buttons kept under the view's own, such as a briefing's Listen. */
  extra?: InlineKeyboardButton[][];
}
const ttl = 7 * 86400000;
/** Progress edits to one run's status message are at least this far apart. */
export const PROGRESS_EDIT_MS = 10_000;
/** A run's status message is forgotten after this long, even if its run never answered. */
const progressTtl = 60 * 60_000;
/** One run's silent progress message: sent once, then edited with the latest line. */
interface Progress {
  chat: string;
  extra: { message_thread_id?: number };
  message?: number;
  lastEdit: number;
  pending?: { text: string; entities?: unknown[] };
  guard?: () => Promise<boolean>;
  timer?: NodeJS.Timeout;
  chain: Promise<void>;
  closed: boolean;
  created: number;
}
export const viewCallback = /^v:([0-9a-f]{32}):(\d{1,6}):(\d{1,3})$/;
const uuid = (hex: string) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
const keyboard = (id: string, state: State) => {
  let index = 0;
  return {
    inline_keyboard: [
      ...state.actions.map((row) =>
        row.map((a): InlineKeyboardButton => ({
          text: a.label,
          callback_data: `v:${id.replaceAll("-", "")}:${state.revision}:${index++}`,
        })),
      ),
      ...(state.extra ?? []),
    ],
  };
};
type ViewApi = Pick<Api, "sendMessage" | "editMessageText"> &
  Partial<Pick<Api, "sendPoll">>;
/**
 * A chat, or a chat and the topic (thread) to send into, optionally as a reply to one of its
 * messages (a /btw answer replies to the question, src/telegram-aside.ts).
 */
export type Chat = string | { id: string; thread?: number; replyTo?: number };
const target = (
  chat: Chat,
): {
  id: string;
  extra: {
    message_thread_id?: number;
    reply_parameters?: {
      message_id: number;
      allow_sending_without_reply: boolean;
    };
  };
} =>
  typeof chat === "string"
    ? { id: chat, extra: {} }
    : {
        id: chat.id,
        extra: {
          ...inThread(chat.thread),
          ...(chat.replyTo
            ? {
                reply_parameters: {
                  message_id: chat.replyTo,
                  allow_sending_without_reply: true,
                },
              }
            : {}),
        },
      };

/** Read-only UI controller. The mutable event is view state, not an approval or tool receipt.
 * SQL leases serialize edits across handlers; callback actions come only from the saved keyboard. */
export class TelegramViews {
  /** Whether a live draft is on screen for this owner (set by the Telegram client). */
  liveDraftShowing?: (user: string) => boolean;
  private progressMessages = new Map<string, Progress>();
  constructor(
    private db: Database,
    private api: ViewApi,
    private now = () => Date.now(),
    private miniOrigin = "",
  ) {}
  async open(
    user: string,
    to: Chat,
    view: View,
    run: string = randomUUID(),
    guard?: () => Promise<boolean>,
    onSent?: () => Promise<void>,
    buttons?: InlineKeyboardButton[][],
  ) {
    const id = randomUUID();
    const { id: chat, extra } = target(to);
    if (view.kind === "task" && !view.id) {
      view = {
        ...view,
        id: (
          await this.db.query(
            "SELECT id FROM work_tasks WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1",
            [user],
          )
        ).rows[0]?.id,
      };
    }
    const rendered = await renderView(this.db, user, view, initialPosition());
    const state: State = {
      version: 1,
      chat,
      view,
      position: initialPosition(),
      actions: rendered.actions,
      revision: 0,
      created: this.now(),
      expires: this.now() + ttl,
      ...(buttons?.length ? { extra: buttons } : {}),
    };
    await event(
      this.db,
      user,
      id,
      "telegram.view_state",
      state as unknown as Record<string, unknown>,
    );
    if (guard && !(await guard())) return;
    const sent = await this.sendMessage(
      chat,
      rendered.text,
      {
        ...extra,
        entities: rendered.entities,
        reply_markup: keyboard(id, state),
        link_preview_options: { is_disabled: true },
      },
      guard,
    );
    if (!sent) return;
    await onSent?.();
    state.message = sent.message_id;
    await this.db.query(
      "UPDATE events SET data=$3::jsonb WHERE run_id=$1 AND user_id=$2 AND type='telegram.view_state'",
      [id, user, JSON.stringify(state)],
    );
    await event(this.db, user, run, "telegram.view_opened", {
      viewId: id,
      kind: view.kind,
      messageId: sent.message_id,
      threadId: sentThread(sent, extra.message_thread_id) ?? null,
    });
    return id;
  }
  async navigate(
    user: string,
    chat: string,
    message: number,
    callback: string,
  ) {
    const match = viewCallback.exec(callback);
    if (!match) return "View unavailable.";
    const id = uuid(match[1]!);
    const lease = randomUUID();
    // Message binding is essential: a forwarded/copied keyboard cannot reveal another user's state.
    const rows = (
      await this.db.query(
        `UPDATE events SET data=data || jsonb_build_object('lease',$5::text,'leaseUntil',$6::bigint) WHERE run_id=$1 AND user_id=$2 AND type='telegram.view_state' AND data->>'chat'=$3 AND data->>'message'=$4 AND (COALESCE((data->>'leaseUntil')::bigint,0)<$7) RETURNING data`,
        [
          id,
          user,
          chat,
          String(message),
          lease,
          this.now() + 30000,
          this.now(),
        ],
      )
    ).rows;
    if (!rows.length) return "View unavailable or updating. Try again.";
    try {
      const state = rows[0].data as State;
      if (state.version !== 1 || state.expires < this.now())
        return "This view expired. Open a new view with /status, /roles or another view command.";
      if (state.lastEdit && this.now() - state.lastEdit < 750)
        return "View just updated. Try again in a moment.";
      const stale = Number(match[2]) !== state.revision;
      const action = state.actions.flat()[Number(match[3])];
      if (!stale && !action) return "View action unavailable.";
      // Old buttons only refresh their current position, never apply a different action by index.
      const position = stale ? state.position : action!.position;
      const rendered = await renderView(this.db, user, state.view, position);
      const next: State = {
        ...state,
        position,
        actions: rendered.actions,
        revision: (state.revision + 1) % 1000000,
        firstTap: state.firstTap ?? this.now(),
        lastEdit: this.now(),
      };
      await this.api.editMessageText(
        chat,
        message,
        rendered.text,
        {
          entities: rendered.entities,
          reply_markup: keyboard(id, next),
          link_preview_options: { is_disabled: true },
        },
        AbortSignal.timeout(10000) as unknown as Parameters<
          Api["editMessageText"]
        >[4],
      );
      await this.db.query(
        "UPDATE events SET data=$4::jsonb WHERE run_id=$1 AND user_id=$2 AND type='telegram.view_state' AND data->>'lease'=$3",
        [id, user, lease, JSON.stringify(next)],
      );
      await event(this.db, user, id, "telegram.view_tapped", {
        viewId: id,
        kind: state.view.kind,
        stale,
        action: stale ? "refresh" : Number(match[3]),
        firstTapMs: state.firstTap ? null : this.now() - state.created,
      });
      return undefined;
    } catch {
      // No model or external write ran. A retry refreshes the saved view if an edit had an ambiguous outcome.
      await event(this.db, user, id, "telegram.view_failed", { viewId: id });
      return "Could not update this view. Try Refresh or open a new view.";
    } finally {
      await this.db.query(
        "UPDATE events SET data=data - 'lease' - 'leaseUntil' WHERE run_id=$1 AND user_id=$2 AND type='telegram.view_state' AND data->>'lease'=$3",
        [id, user, lease],
      );
    }
  }
  async deliver(
    user: string,
    chat: Chat,
    input: string | Delivery,
    kind: "answer" | "progress" | "schedule" = "answer",
    guard?: () => Promise<boolean>,
    buttons?: InlineKeyboardButton[][],
  ) {
    try {
      return await this.deliverOnce(user, chat, input, kind, guard, buttons);
    } catch (error) {
      // An error anywhere in delivery handling, which can follow a partial
      // send; phase telegram_api means the Bot API itself rejected a call.
      const status = (error as { error_code?: unknown })?.error_code;
      const name = (error as { name?: unknown })?.name;
      opsLog("telegram.delivery_error", "error", {
        runId: typeof input === "string" ? undefined : input.runId,
        kind,
        phase:
          name === "GrammyError" || name === "HttpError"
            ? "telegram_api"
            : "delivery",
        httpStatus: typeof status === "number" ? status : undefined,
        ...errorFields(error),
      });
      throw error;
    }
  }
  private async sendMessage(
    chat: Parameters<Api["sendMessage"]>[0],
    text: string,
    options: Parameters<Api["sendMessage"]>[2],
    guard?: () => Promise<boolean>,
  ) {
    try {
      return await withTelegramSendGuard(guard, () =>
        this.api.sendMessage(chat, text, options),
      );
    } catch (error) {
      if (error instanceof TelegramSendWithheld) return undefined;
      throw error;
    }
  }
  /**
   * Forgets a run's progress message: a waiting edit is dropped, and the message itself is
   * kept, because receipts and owner replies refer to its id. Called when the run's answer
   * is delivered and when its turn ends.
   */
  endProgress(user: string, run: string) {
    this.closeProgress(`${user}:${run}`);
  }
  private closeProgress(key: string) {
    const state = this.progressMessages.get(key);
    if (!state) return;
    state.closed = true;
    clearTimeout(state.timer);
    state.timer = undefined;
    this.progressMessages.delete(key);
  }
  /**
   * Progress for one run is one silent message (7 December 2026). The first line is sent
   * with disable_notification; later lines edit that message, at most once every
   * PROGRESS_EDIT_MS, and lines that arrive in between are coalesced to the latest. Only the
   * first send is awaited; edits run on a timer and never hold the turn.
   */
  private async progressOnce(
    user: string,
    to: Chat,
    text: string,
    run: string,
    guard?: () => Promise<boolean>,
  ) {
    // A status line is one message; a longer line keeps its first chunk.
    const part = formatTelegram(tidyOwnerText(text))[0];
    if (!part?.text.trim()) return;
    for (const [key, old] of this.progressMessages)
      if (old.created < this.now() - progressTtl) this.closeProgress(key);
    const key = `${user}:${run}`;
    let state = this.progressMessages.get(key);
    if (!state) {
      const { id, extra } = target(to);
      state = {
        chat: id,
        extra,
        lastEdit: 0,
        chain: Promise.resolve(),
        closed: false,
        created: this.now(),
      };
      this.progressMessages.set(key, state);
    }
    const s = state;
    const step = s.chain.then(async () => {
      if (s.closed) return;
      if (s.message === undefined) {
        // Sending would clear the live draft of the answer being written (telegram-draft.ts);
        // the draft already shows the turn is alive, so this line is skipped.
        if (this.liveDraftShowing?.(user)) return;
        if (guard && !(await guard())) return;
        const sent = await this.sendMessage(
          s.chat,
          part.text,
          {
            ...s.extra,
            entities: part.entities,
            link_preview_options: { is_disabled: true },
            disable_notification: true,
          },
          guard,
        );
        if (!sent) return;
        // Without a message id there is nothing to edit; the next line sends again.
        if (typeof sent.message_id === "number") {
          s.message = sent.message_id;
          s.lastEdit = this.now();
        }
        await event(this.db, user, run, "telegram.message_sent", {
          messageId: sent.message_id,
          threadId: sentThread(sent, s.extra.message_thread_id) ?? null,
          kind: "progress",
        });
        return;
      }
      s.pending = part;
      s.guard = guard;
      const wait = s.lastEdit + PROGRESS_EDIT_MS - this.now();
      if (wait <= 0) await this.flushProgress(s);
      else if (!s.timer) {
        s.timer = setTimeout(() => {
          s.timer = undefined;
          s.chain = s.chain.then(() => this.flushProgress(s));
        }, wait);
        s.timer.unref?.();
      }
    });
    s.chain = step.catch(() => {});
    await step;
  }
  /** Applies the latest waiting progress line to the status message. Never throws. */
  private async flushProgress(s: Progress) {
    clearTimeout(s.timer);
    s.timer = undefined;
    const part = s.pending;
    s.pending = undefined;
    if (s.closed || !part || s.message === undefined) return;
    try {
      if (s.guard && !(await s.guard())) return;
      await this.api.editMessageText(
        s.chat,
        s.message,
        part.text,
        {
          entities: part.entities,
          link_preview_options: { is_disabled: true },
        } as Parameters<Api["editMessageText"]>[3],
        AbortSignal.timeout(10000) as unknown as Parameters<
          Api["editMessageText"]
        >[4],
      );
      s.lastEdit = this.now();
    } catch (error) {
      s.lastEdit = this.now();
      const e = error as { error_code?: number; description?: string };
      if (/not modified/i.test(String(e.description ?? ""))) return;
      opsLog("telegram.progress_edit_failed", "warn", {
        httpStatus: typeof e.error_code === "number" ? e.error_code : undefined,
        ...errorFields(error),
      });
      // Telegram refused the edit (the message is gone or can no longer be edited): the
      // next line starts a new status message. Any other failure keeps this one.
      if (e.error_code === 400) s.message = undefined;
    }
  }
  private async deliverOnce(
    user: string,
    to: Chat,
    input: string | Delivery,
    kind: "answer" | "progress" | "schedule",
    guard?: () => Promise<boolean>,
    buttons?: InlineKeyboardButton[][],
  ) {
    if (kind === "progress" && typeof input !== "string" && input.runId)
      return this.progressOnce(user, to, input.reply, input.runId, guard);
    // The answer supersedes the run's progress: a waiting status edit is dropped.
    if (kind === "answer" && typeof input !== "string" && input.runId)
      this.endProgress(user, input.runId);
    const delivery = typeof input === "string" ? { reply: input } : input;
    const { id: chat, extra } = target(to);
    // Model-written answers and progress lose internal names and long IDs; schedules keep their text.
    const tidy = kind === "schedule" ? (text: string) => text : tidyOwnerText;
    const answer = answerSchema.parse({
      reply: tidy(delivery.reply),
      canvases: delivery.canvases,
      records: delivery.records,
      numbers: delivery.numbers?.map((n) => ({
        ...n,
        label: tidy(n.label),
        value: tidy(n.value),
      })),
      sections: delivery.sections?.map((section) => ({
        ...section,
        title: tidy(section.title),
        body: tidy(section.body),
      })),
      // Source URLs stay exact; only their labels are prose.
      sources: delivery.sources?.map((source) => ({
        ...source,
        label: tidy(source.label),
      })),
    });
    const parts = formatTelegram(answer.reply);
    const interactive =
      parts.length > 1 ||
      formatTelegram(answer.reply, 1800).length > 1 ||
      !!(
        answer.records?.length ||
        answer.sections?.length ||
        answer.sources?.length ||
        answer.numbers?.length
      );
    const run = delivery.runId ?? randomUUID();
    const onSent =
      kind === "answer"
        ? () => new HistoryStore(this.db).markDelivered(user, run)
        : undefined;
    // Answer buttons, copy buttons, a poll or a picker (telegram-controls.ts).
    const controls = await AnswerControlsOut.prepare(
      this.db,
      user,
      chat,
      run,
      delivery,
      kind,
      tidy,
      this.now,
    );
    let question:
      { message_id: number; message_thread_id?: number } | undefined;
    if (interactive) {
      const view = await this.open(
        user,
        to,
        { kind: "answer", answer },
        run,
        guard,
        onSent,
        buttons,
      );
      const opened = view
        ? (
            await this.db.query(
              "SELECT data FROM events WHERE run_id=$1 AND user_id=$2 AND type='telegram.view_opened' ORDER BY id DESC LIMIT 1",
              [run, user],
            )
          ).rows[0]?.data
        : undefined;
      if (opened)
        question = {
          message_id: opened.messageId,
          message_thread_id: opened.threadId ?? undefined,
        };
    } else
      for (const [index, part] of parts.entries()) {
        if (guard && !(await guard())) return;
        const markup =
          index === parts.length - 1
            ? withHostButtons(controls?.attach(), buttons)
            : undefined;
        const options = {
          ...extra,
          entities: part.entities,
          link_preview_options: { is_disabled: true },
          // Progress without a run to coalesce into is still silent.
          ...(kind === "progress" ? { disable_notification: true } : {}),
        };
        let sent;
        try {
          sent = await this.sendMessage(
            chat,
            part.text,
            markup ? { ...options, reply_markup: markup } : options,
            guard,
          );
        } catch (error) {
          // A 400 is a definite refusal: nothing was sent, so the answer goes without the
          // controls rather than not at all. Anything else may have arrived and is not resent;
          // a refused topic is the topic router's fallback, not the keyboard's.
          const refusal = error as {
            error_code?: number;
            description?: string;
          };
          if (
            !markup ||
            refusal.error_code !== 400 ||
            /topic|thread/i.test(String(refusal.description))
          )
            throw error;
          opsLog("telegram.controls_rejected", "warn", {
            runId: run,
            ...errorFields(error),
          });
          controls?.detach();
          sent = await this.sendMessage(
            chat,
            part.text,
            buttons?.length
              ? { ...options, reply_markup: { inline_keyboard: buttons } }
              : options,
            guard,
          );
        }
        if (!sent) return;
        question = sent;
        await onSent?.();
        await event(this.db, user, run, "telegram.message_sent", {
          messageId: sent.message_id,
          threadId: sentThread(sent, extra.message_thread_id) ?? null,
          kind,
        });
      }
    const controlMessages =
      controls && question
        ? await controls.finish(this.api, chat, extra, question, guard)
        : 0;
    let canvasMessages = 0;
    if (this.miniOrigin && answer.canvases?.length) {
      const buttons = [];
      for (const ref of answer.canvases) {
        // Model-provided IDs cannot become links without an owner-scoped existence check.
        try {
          const saved = await new Canvases(this.db).read(
            user,
            ref.id,
            ref.revision,
          );
          const query = new URLSearchParams({ canvas: ref.id });
          if (ref.revision) query.set("revision", String(ref.revision));
          buttons.push([
            {
              text: saved.document.title.slice(0, 100),
              web_app: {
                url: this.miniOrigin + "/miniapp/?" + query.toString(),
              },
            },
          ]);
        } catch {
          /* Do not expose or link unavailable/cross-owner records. */
        }
      }
      if (buttons.length) {
        if (guard && !(await guard())) return;
        const sent = await this.sendMessage(
          chat,
          "Open saved canvases",
          {
            ...extra,
            reply_markup: { inline_keyboard: buttons },
          },
          guard,
        );
        if (!sent) return;
        canvasMessages = 1;
      }
    }
    // Never hide authoritative approval notices behind a disclosure button.
    let noticeMessages = 0;
    for (const notice of delivery.notices ?? [])
      for (const part of formatTelegram(notice)) {
        if (guard && !(await guard())) return;
        const sent = await this.sendMessage(
          chat,
          part.text,
          {
            ...extra,
            entities: part.entities,
          },
          guard,
        );
        if (!sent) return;
        noticeMessages++;
      }
    await event(this.db, user, run, "telegram.delivered", {
      kind,
      characters: answer.reply.length,
      legacyChunks: parts.length,
      messages:
        (interactive ? 1 : parts.length) + canvasMessages + controlMessages,
      canvasMessages,
      controlMessages,
      noticeMessages,
      interactive,
    });
  }
}

/**
 * The answer's own controls plus host-made buttons such as a briefing's Listen. Host buttons
 * go under inline controls; a reply keyboard (picker) cannot carry them, so they are dropped.
 */
function withHostButtons(
  markup: ReturnType<AnswerControlsOut["attach"]>,
  buttons?: InlineKeyboardButton[][],
) {
  if (!buttons?.length) return markup;
  if (!markup) return { inline_keyboard: buttons };
  if ("inline_keyboard" in markup)
    return { inline_keyboard: [...markup.inline_keyboard, ...buttons] };
  return markup;
}
