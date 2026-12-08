import { createHash } from "node:crypto";
import type { Api } from "grammy";
import type { Database } from "./db.js";
import { ensureUser, event } from "./db.js";
import { errorFields, opsLog } from "./ops-log.js";
import { openLoops } from "./open-loops.js";
import { SerialQueue } from "./security.js";
import {
  hostText,
  sgtTime,
  type FormattedMessage,
  type HostTime,
} from "./telegram-format.js";
import { sentThread, type TelegramTopics } from "./telegram-topics.js";
import { WorkTools } from "./work.js";

/**
 * One pinned message in Main, edited in place: what is running, what waits on the owner,
 * and what is scheduled next. It reads the same records as /status (WorkTools.list) and as
 * the turn context's open loops, so there is no second source of truth. It is a view: it
 * never calls the model and authorizes nothing.
 */
type StatusApi = Pick<
  Api,
  | "sendMessage"
  | "editMessageText"
  | "pinChatMessage"
  | "unpinChatMessage"
  | "deleteMessage"
>;
interface State {
  /** Absent means on: the status line is on by default. */
  enabled?: boolean;
  messageId?: number;
  threadId?: number | null;
  text?: string;
  pinned?: boolean;
  editedAt?: number;
  /** A send whose outcome is unknown. It is never repeated until the owner turns the line on again. */
  sending?: boolean;
  uncertain?: boolean;
  retryAt?: number;
  /** A refused pin waits until then (the same backoff); edits go on meanwhile. */
  pinRetryAt?: number;
}
/** At most one edit or send a minute. */
export const statusLineInterval = 60_000;
const type = "telegram.status_line";
// One stable ledger run per owner in the existing events table (no migration), like topics.
const ledger = (user: string) => {
  const h = createHash("sha256")
    .update(`telegram-status-line:${user}`)
    .digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const describe = (error: unknown) =>
  String(
    (error as { description?: string })?.description ??
      (error as Error)?.message,
  );
const code = (error: unknown) => (error as { error_code?: number })?.error_code;
// The pinned message was deleted (or can no longer be edited): send and pin a new one.
const gone = (error: unknown) =>
  code(error) === 400 &&
  /message to edit not found|message can't be edited|MESSAGE_ID_INVALID/i.test(
    describe(error),
  );
const unchanged = (error: unknown) =>
  code(error) === 400 && /message is not modified/i.test(describe(error));
const line = (value: unknown, max: number) => {
  const flat = [
    ...String(value ?? "")
      .replace(/\s+/g, " ")
      .trim(),
  ];
  return flat.length > max
    ? flat.slice(0, max - 1).join("") + "…"
    : flat.join("");
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const cardKind = (operation: string) =>
  operation === "calendar_create"
    ? "calendar"
    : operation.startsWith("library_")
      ? "library"
      : operation.startsWith("portfolio_")
        ? "IBKR"
        : operation === "responsibility_confirm"
          ? "monitoring"
          : "other";

export class StatusLine {
  private queue = new SerialQueue();
  constructor(
    private db: Database,
    private api: StatusApi,
    private topics: Pick<TelegramTopics, "send">,
    private options: { coding: boolean } = { coding: false },
    private now: () => number = Date.now,
  ) {}

  /** The status text, from saved state only. */
  async compose(user: string): Promise<FormattedMessage> {
    const tasks = await new WorkTools(this.db).list(user);
    const running = tasks.filter((t) =>
      ["active", "queued", "running"].includes(t.status),
    );
    const paused = tasks.filter((t) => t.status === "paused");
    // Delivered approval cards that can still be tapped.
    const cards = (
      await this.db.query(
        "SELECT operation FROM approvals WHERE user_id=$1 AND status='pending' AND expires_at>now() AND payload->>'telegramDeliveryState'='sent' ORDER BY created_at",
        [user],
      )
    ).rows.map((r) => cardKind(String(r.operation)));
    const loops = await openLoops(this.db, user, {
      coding: this.options.coding,
    });
    const waiting = [
      cards.length
        ? `${plural(cards.length, "card")} (${[...new Set(cards)].join(", ")})`
        : "",
      loops?.questions?.length
        ? plural(loops.questions.length, "question")
        : "",
      loops?.coding?.length ? plural(loops.coding.length, "coding job") : "",
      paused.length ? `${plural(paused.length, "paused task")}` : "",
    ].filter(Boolean);
    const next = await this.next(user);
    return hostText([
      "Chief status\n",
      running.length
        ? `Running: ${line(running[0]!.objective, 80)}${running.length > 1 ? ` (+${running.length - 1} more)` : ""}\n`
        : "Running: nothing\n",
      `Waiting on you: ${waiting.length ? waiting.join(", ") : "nothing"}\n`,
      ...(next
        ? [`Next: ${next.label}, `, next.at]
        : ["Next: nothing scheduled"]),
    ]);
  }

  /** The earliest scheduled reminder, briefing or routine. */
  private async next(
    user: string,
  ): Promise<{ label: string; at: HostTime } | undefined> {
    const schedule = (
      await this.db.query(
        "SELECT kind,content,next_run FROM daily_schedules WHERE user_id=$1 AND status='scheduled' ORDER BY next_run LIMIT 1",
        [user],
      )
    ).rows[0];
    const routine = (
      await this.db.query(
        "SELECT name,next_run FROM agent_routines WHERE user_id=$1 AND status='scheduled' AND next_run IS NOT NULL ORDER BY next_run LIMIT 1",
        [user],
      )
    ).rows[0];
    const pick =
      routine &&
      (!schedule ||
        new Date(routine.next_run).getTime() <
          new Date(schedule.next_run).getTime())
        ? {
            label: `routine "${line(routine.name, 50)}"`,
            when: routine.next_run,
          }
        : schedule
          ? {
              label:
                schedule.kind === "briefing"
                  ? "briefing"
                  : `reminder "${line(schedule.content, 50)}"`,
              when: schedule.next_run,
            }
          : undefined;
    return pick ? { label: pick.label, at: sgtTime(pick.when) } : undefined;
  }

  private async load(user: string): Promise<State> {
    return (
      ((
        await this.db.query(
          "SELECT data FROM events WHERE run_id=$1 AND user_id=$2 AND type=$3 ORDER BY id DESC LIMIT 1",
          [ledger(user), user, type],
        )
      ).rows[0]?.data as State | undefined) ?? {}
    );
  }
  private async save(user: string, state: State) {
    const updated = await this.db.query(
      "UPDATE events SET data=$4::jsonb WHERE id=(SELECT id FROM events WHERE run_id=$1 AND user_id=$2 AND type=$3 ORDER BY id DESC LIMIT 1) RETURNING id",
      [ledger(user), user, type, JSON.stringify(state)],
    );
    if (updated.rows.length) return;
    // Calls for one owner are serialized in this process, so this insert cannot race itself.
    await ensureUser(this.db, user);
    await event(
      this.db,
      user,
      ledger(user),
      type,
      state as Record<string, unknown>,
    );
  }

  /**
   * Brings the pinned message up to date: edits it only when the text changed, at most once
   * a minute, and sends and pins a new one when it was deleted. Edits and pins never notify.
   */
  refresh(user: string, force = false) {
    return this.queue.run(user, () => this.refreshOnce(user, force));
  }
  private async refreshOnce(user: string, force: boolean) {
    const state = await this.load(user);
    if (state.enabled === false) return;
    const now = this.now();
    // A send that was cut off may have reached Telegram; never send another on our own.
    if (state.sending || state.uncertain) {
      if (!state.uncertain)
        await this.save(user, { ...state, sending: false, uncertain: true });
      return;
    }
    if (!force && state.retryAt && now < state.retryAt) return;
    if (!force && state.editedAt && now - state.editedAt < statusLineInterval)
      return;
    const message = await this.compose(user);
    const pinDue = !state.pinRetryAt || now >= state.pinRetryAt;
    if (state.messageId !== undefined) {
      if (message.text === state.text && (state.pinned || !pinDue)) return;
      let replace = false;
      if (message.text !== state.text) {
        try {
          await this.api.editMessageText(user, state.messageId, message.text, {
            entities: message.entities,
            link_preview_options: { is_disabled: true },
          });
        } catch (error) {
          if (gone(error)) replace = true;
          else if (!unchanged(error)) {
            // An edit is safe to repeat; try again after the interval.
            opsLog(
              "telegram.status_line_edit_failed",
              "warn",
              errorFields(error),
            );
            await this.save(user, {
              ...state,
              editedAt: now,
              ...this.backoff(error, now),
            });
            return;
          }
        }
      }
      if (!replace) {
        await this.save(user, {
          ...state,
          text: message.text,
          editedAt: now,
          retryAt: undefined,
          ...(state.pinned || !pinDue
            ? {}
            : await this.pin(user, state.messageId, now)),
        });
        return;
      }
      await this.api
        .unpinChatMessage(user, state.messageId)
        .catch(() => undefined);
      state.messageId = undefined;
      state.pinned = false;
    }
    await this.save(user, { ...state, sending: true, editedAt: now });
    let sent;
    try {
      sent = await this.topics.send(user, "main", (extra) =>
        this.api.sendMessage(user, message.text, {
          ...extra,
          entities: message.entities,
          disable_notification: true,
          link_preview_options: { is_disabled: true },
        }),
      );
    } catch (error) {
      const definite = (code(error) ?? 0) >= 400 && (code(error) ?? 0) < 500;
      opsLog("telegram.status_line_send_failed", "warn", errorFields(error));
      await this.save(user, {
        ...state,
        editedAt: now,
        sending: false,
        ...(definite ? this.backoff(error, now) : { uncertain: true }),
      });
      return;
    }
    await this.save(user, {
      ...state,
      messageId: sent.message_id,
      threadId: sentThread(sent) ?? null,
      text: message.text,
      editedAt: now,
      sending: false,
      retryAt: undefined,
      ...(await this.pin(user, sent.message_id, now)),
    });
  }
  /** A 429 waits for retry_after; another definite refusal waits ten minutes. */
  private backoff(error: unknown, now: number): Pick<State, "retryAt"> {
    const retryAfter = (error as { parameters?: { retry_after?: number } })
      ?.parameters?.retry_after;
    if (code(error) === 429 && typeof retryAfter === "number")
      return { retryAt: now + Math.min(86400, Math.max(0, retryAfter)) * 1000 };
    if ((code(error) ?? 0) >= 400 && (code(error) ?? 0) < 500)
      return { retryAt: now + 600_000 };
    return {};
  }
  /** A pin is safe to repeat; a refused one waits like a refused edit (backoff). */
  private async pin(
    user: string,
    messageId: number,
    now: number,
  ): Promise<Pick<State, "pinned" | "pinRetryAt">> {
    try {
      // Pins in a private chat never notify; disable_notification says so explicitly.
      await this.api.pinChatMessage(user, messageId, {
        disable_notification: true,
      });
      return { pinned: true, pinRetryAt: undefined };
    } catch (error) {
      opsLog("telegram.status_line_pin_failed", "warn", errorFields(error));
      return {
        pinned: false,
        pinRetryAt: this.backoff(error, now).retryAt,
      };
    }
  }

  async enabled(user: string) {
    return (await this.load(user)).enabled !== false;
  }
  /** The owner's switch. Off unpins and removes the message; on sends a fresh one. */
  setEnabled(user: string, on: boolean) {
    return this.queue.run(user, async () => {
      const state = await this.load(user);
      if (!on) {
        if (state.messageId !== undefined) {
          await this.api
            .unpinChatMessage(user, state.messageId)
            .catch(() => undefined);
          await this.api
            .deleteMessage(user, state.messageId)
            .catch(() => undefined);
        }
        await this.save(user, { enabled: false });
        return "Status line off. Send /statusline on to bring it back.";
      }
      // Turning it on is the owner's request for a fresh message, even after an uncertain send.
      await this.save(user, {
        ...state,
        enabled: true,
        sending: false,
        uncertain: false,
        retryAt: undefined,
        pinRetryAt: undefined,
      });
      await this.refreshOnce(user, true);
      const after = await this.load(user);
      return after.messageId !== undefined
        ? "Status line on. It is pinned in Main and updates by itself."
        : "Status line on, but I could not post it yet. I will try again in a minute.";
    });
  }
}
