import type { Api } from "grammy";
import type { ReactionTypeEmoji } from "grammy/types";
import { threadId } from "./delivery-routing.js";
import { errorFields, opsLog } from "./ops-log.js";

/**
 * Turn presence in the owner's chat (7 December 2026): a typing indicator that stays on
 * while a foreground turn works, and a reaction on the owner's message that says where the
 * turn is. Both are cosmetic: an error here never fails, delays or changes a turn.
 */

/** A reaction Telegram lets a bot set (ReactionTypeEmoji in the Bot API types). */
export type ReactionEmoji = ReactionTypeEmoji["emoji"];

export const TURN_REACTIONS = {
  /** The turn started on this message. */
  working: "👀",
  /** The turn ended with an answer. */
  answered: "👌",
  /** The turn ended waiting for the owner: a question or an approval. */
  waiting: "🤔",
  /** The turn could not finish (failed, stopped, out of budget or cancelled). */
  failed: "🤷",
} as const satisfies Record<string, ReactionEmoji>;

/** The reaction for how a turn ended (Delivery.reason, a StopReason). */
export function turnReaction(reason: string | undefined): ReactionEmoji {
  if (!reason || reason === "answer") return TURN_REACTIONS.answered;
  if (reason === "awaiting_user" || reason === "awaiting_approval")
    return TURN_REACTIONS.waiting;
  return TURN_REACTIONS.failed;
}

/** Telegram clears a typing status after about 5 s; renewing it every 4 s keeps it on. */
export const TYPING_EVERY_MS = 4000;

/**
 * Shows "typing…" in a chat or topic until the returned stop function is called. The first
 * pulse goes at once; a pulse never overlaps the one before; the first error stops it. No
 * pulse is sent while `paused()` is true (a live draft is showing the answer instead).
 */
export function keepTyping(
  api: Pick<Api, "sendChatAction">,
  chat: number | string,
  extra: { message_thread_id?: number },
  every = TYPING_EVERY_MS,
  paused?: () => boolean,
) {
  let stopped = false;
  let busy = false;
  const stop = () => {
    stopped = true;
    clearInterval(timer);
  };
  const pulse = () => {
    if (stopped || busy) return;
    try {
      if (paused?.()) return;
    } catch {
      // A failing check never stops or fails the turn; it only means "not paused".
    }
    busy = true;
    let sent: Promise<unknown>;
    try {
      sent = api.sendChatAction(chat, "typing", extra);
    } catch {
      stop();
      return;
    }
    sent.then(
      () => {
        busy = false;
      },
      () => {
        busy = false;
        stop();
      },
    );
  };
  const timer = setInterval(pulse, every);
  timer.unref?.();
  pulse();
  return stop;
}

type Watched = { messageId: number; thread?: number };

/**
 * Reactions on the owner's messages for foreground turns. Calls for one message run in
 * order, so a slow 👀 can never land after the final reaction. Messages marked 👀 are
 * remembered until a turn in the same thread ends, so input that a later turn took over
 * (interrupted or superseded) gets that turn's final reaction too. In memory only: after a
 * restart an old 👀 simply stays.
 */
export class TurnReactions {
  private chains = new Map<string, Promise<boolean>>();
  private watched = new Map<string, Watched[]>();
  constructor(private api: Pick<Api, "setMessageReaction">) {}

  /** Marks the owner's message 👀 as its turn starts. */
  working(chat: number | string, messageId: number, thread?: number) {
    const list = this.watched.get(String(chat)) ?? [];
    list.push({ messageId, thread: threadId(thread) });
    // Bounded: a handler that never finished must not grow this forever.
    this.watched.set(String(chat), list.slice(-50));
    return this.set(chat, messageId, TURN_REACTIONS.working);
  }

  /**
   * Sets the final reaction on the messages a turn consumed, and on any earlier message in
   * the same thread still marked 👀. Resolves true only when every reaction was set.
   */
  async finished(
    chat: number | string,
    messageIds: number[],
    thread: number | undefined,
    emoji: ReactionEmoji,
  ) {
    const own = [...new Set(messageIds)];
    if (!own.length) return false;
    const last = Math.max(...own);
    const list = this.watched.get(String(chat)) ?? [];
    const earlier = list.filter(
      (w) => w.messageId <= last && threadId(w.thread) === threadId(thread),
    );
    const targets = [
      ...new Set([...own, ...earlier.map((w) => w.messageId)]),
    ].sort((a, b) => a - b);
    this.forget(chat, (w) => targets.includes(w.messageId));
    const results = await Promise.all(
      targets.map((id) => this.set(chat, id, emoji)),
    );
    return results.every(Boolean);
  }

  /** The turn on this message failed before it could deliver anything. */
  failed(chat: number | string, messageId: number) {
    this.forget(chat, (w) => w.messageId === messageId);
    return this.set(chat, messageId, TURN_REACTIONS.failed);
  }

  /** Settles once every reaction asked for so far has been sent or has failed (tests). */
  idle() {
    return Promise.all([...this.chains.values()]).then(() => undefined);
  }

  private forget(chat: number | string, drop: (w: Watched) => boolean) {
    const list = this.watched.get(String(chat));
    if (!list) return;
    const kept = list.filter((w) => !drop(w));
    if (kept.length) this.watched.set(String(chat), kept);
    else this.watched.delete(String(chat));
  }

  private set(chat: number | string, messageId: number, emoji: ReactionEmoji) {
    const key = `${chat}:${messageId}`;
    const next = (this.chains.get(key) ?? Promise.resolve(true))
      .then(() =>
        this.api.setMessageReaction(chat, messageId, [
          { type: "emoji", emoji },
        ]),
      )
      .then(
        () => true,
        (error) => {
          opsLog("telegram.reaction_failed", "warn", errorFields(error));
          return false;
        },
      );
    this.chains.set(key, next);
    void next.finally(() => {
      if (this.chains.get(key) === next) this.chains.delete(key);
    });
    return next;
  }
}
