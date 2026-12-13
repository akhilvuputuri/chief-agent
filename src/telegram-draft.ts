import { randomInt } from "node:crypto";
import type { Api, Bot } from "grammy";
import type { MessageEntity } from "grammy/types";
import type { Assistant } from "./agent.js";
import { ensureUser, event, type Database } from "./db.js";
import { allowedChat } from "./security.js";
import { formatTelegram } from "./telegram-format.js";
import { tidyOwnerText } from "./owner-text.js";
import { inThread, type TelegramTopics } from "./telegram-topics.js";

/**
 * Telegram live typing: while Chief writes its final answer, the owner sees it typed in a
 * Telegram draft (sendMessageDraft, Bot API 9.3; can_stop and stopped_message_generation, 10.3).
 * A draft is decoration, never the record: the answer is still sent by the normal guarded
 * delivery, which replaces the draft. Drafts are in memory only and expire on their own (Telegram
 * keeps one about 30 seconds), so a restart leaves nothing to clean up or resend.
 */

/**
 * Least time between two draft calls for one turn, and only one is ever in flight; newer text
 * replaces older text that has not been sent. Telegram allows about 20 drafts and chat actions per
 * 5 seconds per chat, shared: one draft a second leaves three quarters of that for the typing
 * indicator, retries and the answer itself, and a second is the pace the agents that use drafts
 * settled on (OpenClaw 1,000 ms, Hermes about 700 ms).
 */
export const DRAFT_INTERVAL_MS = 1000;
/** A draft shows the first view page only, so the delivered answer's first page matches it. */
export const DRAFT_PAGE_CHARS = 1800;

/** The host side of live typing, as the Assistant sees it (agent.ts). */
export interface LiveDrafts {
  /** True when a voice note gets a spoken reply too; such turns are not drafted. */
  readonly spokenReplies: boolean;
  /** The reply written so far in one part (one model call's finish_turn). Never throws. */
  write(
    user: string,
    run: string,
    part: string,
    text: string,
    truncated: boolean,
  ): void;
  /** Nothing more is drafted for this part. */
  halt(run: string, part: string): void;
  /** The turn is about to deliver, or has ended: stop and settle any draft call in flight. */
  end(run: string): Promise<void>;
}

/** The frame a draft shows for the reply so far, or undefined when there is nothing to show. */
export function draftFrame(
  text: string,
  truncated = false,
): { text: string; entities: MessageEntity[] } | undefined {
  const parts = formatTelegram(tidyOwnerText(text), DRAFT_PAGE_CHARS);
  const first = parts[0];
  if (!first?.text.trim()) return undefined;
  return parts.length > 1 || truncated
    ? { text: `${first.text} …`, entities: first.entities }
    : first;
}

type DraftApi = Pick<Api, "sendMessageDraft">;

type Draft = {
  user: string;
  run: string;
  id: number;
  thread: Promise<number | undefined>;
  part?: string;
  halted?: string;
  latest?: { part: string; text: string; truncated: boolean };
  sent?: string;
  lastSent: number;
  timer?: ReturnType<typeof setTimeout>;
  inFlight?: Promise<void>;
  controller: AbortController;
  /** No more frames: ended, stopped by the owner, superseded or failed. */
  over: boolean;
};

export class TelegramDrafts implements LiveDrafts {
  readonly spokenReplies: boolean;
  private drafts = new Map<string, Draft>();
  private byId = new Map<number, Draft>();
  /** Recently ended runs: a late write (an approval check settling) never reopens one. */
  private ended = new Set<string>();
  private readonly interval: number;
  constructor(
    private options: {
      api: DraftApi;
      /** In-memory check that the run is still the owner's current turn (Assistant). */
      isLive: (user: string, run: string) => boolean;
      /** The thread the run's answer will be delivered in (never thread 1). */
      thread: (user: string, run: string) => Promise<number | undefined>;
      spokenReplies: boolean;
      /** The first failed draft call of a turn; drafting is then off for that turn. */
      onFailure?: (user: string, run: string, error: unknown) => void;
      intervalMs?: number;
    },
  ) {
    this.spokenReplies = options.spokenReplies;
    this.interval = options.intervalMs ?? DRAFT_INTERVAL_MS;
  }

  write(
    user: string,
    run: string,
    part: string,
    text: string,
    truncated: boolean,
  ) {
    try {
      if (this.ended.has(run) || !this.options.isLive(user, run)) return;
      let draft = this.drafts.get(run);
      if (!draft) {
        draft = this.open(user, run);
        if (!draft) return;
      }
      if (draft.over || draft.halted === part) return;
      draft.part = part;
      draft.latest = { part, text, truncated };
      this.schedule(draft);
    } catch {
      // Live typing never affects the turn.
    }
  }

  halt(run: string, part: string) {
    const draft = this.drafts.get(run);
    if (!draft) return;
    draft.halted = part;
    if (draft.latest?.part === part) draft.latest = undefined;
  }

  async end(run: string) {
    this.ended.add(run);
    if (this.ended.size > 64)
      this.ended.delete(this.ended.values().next().value!);
    const draft = this.drafts.get(run);
    if (!draft) return;
    this.close(draft);
    // An aborted call settles at once; the answer then never races a late frame.
    await draft.inFlight?.catch(() => {});
    this.drafts.delete(run);
    this.byId.delete(draft.id);
  }

  /** Whether a draft is on screen for this owner now (the typing indicator can rest). */
  showing(user: string) {
    for (const draft of this.drafts.values())
      if (draft.user === user && !draft.over && draft.sent !== undefined)
        return true;
    return false;
  }

  /**
   * The owner pressed Stop on a draft. Returns its run when the draft is this chat's and its
   * turn has not ended, after closing it; another chat's, an ended or an unknown draft gives
   * nothing. Whether the turn is still current is the Assistant's check (cancelRun).
   */
  stop(chat: number, draftId: number) {
    const draft = this.byId.get(draftId);
    if (!draft || draft.user !== String(chat)) return undefined;
    this.close(draft);
    return { user: draft.user, run: draft.run };
  }

  private open(user: string, run: string) {
    let id = 0;
    for (let i = 0; i < 8 && (!id || this.byId.has(id)); i++)
      id = randomInt(1, 2 ** 31 - 1);
    if (this.byId.has(id)) return undefined;
    const thread = this.options.thread(user, run);
    // A thread that cannot be resolved means the draft could land elsewhere than the answer.
    thread.catch(() => {});
    const draft: Draft = {
      user,
      run,
      id,
      thread,
      lastSent: Number.NEGATIVE_INFINITY,
      controller: new AbortController(),
      over: false,
    };
    this.drafts.set(run, draft);
    this.byId.set(id, draft);
    return draft;
  }

  private close(draft: Draft) {
    draft.over = true;
    draft.latest = undefined;
    if (draft.timer) clearTimeout(draft.timer);
    draft.timer = undefined;
    draft.controller.abort();
  }

  private schedule(draft: Draft) {
    if (draft.over || draft.inFlight || draft.timer || !draft.latest) return;
    const wait = Math.max(0, draft.lastSent + this.interval - Date.now());
    draft.timer = setTimeout(() => {
      draft.timer = undefined;
      this.pump(draft);
    }, wait);
  }

  private pump(draft: Draft) {
    const next = draft.latest;
    draft.latest = undefined;
    if (draft.over || !next) return;
    if (!this.options.isLive(draft.user, draft.run)) {
      this.close(draft);
      return;
    }
    const frame = draftFrame(next.text, next.truncated);
    if (!frame || frame.text === draft.sent) return;
    draft.lastSent = Date.now();
    draft.inFlight = (async () => {
      const thread = await draft.thread;
      if (draft.over) return;
      await this.options.api.sendMessageDraft(
        Number(draft.user),
        draft.id,
        frame.text,
        {
          ...inThread(thread),
          entities: frame.entities,
          can_stop: true,
        },
        // grammY types its signal with the abort-controller polyfill; Node's is compatible.
        draft.controller.signal as unknown as Parameters<
          DraftApi["sendMessageDraft"]
        >[4],
      );
      draft.sent = frame.text;
    })()
      .catch((error) => {
        if (draft.over) return;
        // Best effort: the first failure (a 429 included) ends drafting for this turn.
        this.close(draft);
        try {
          this.options.onFailure?.(draft.user, draft.run, error);
        } catch {
          // A failing report changes nothing.
        }
      })
      .finally(() => {
        draft.inFlight = undefined;
        this.schedule(draft);
      });
  }
}

/**
 * Turns live typing on for a bot: drafts for the Assistant's foreground turns, and the Stop
 * button. A Stop is a control like /cancel: owner-checked (the update carries only the private
 * chat, whose id is the owner's user id), claimed once by update id, and it cancels only that
 * draft's turn, only while it is still the owner's current turn. It never approves or rejects
 * anything: it reaches no approval code.
 */
export function installLiveTyping(options: {
  bot: Bot;
  db: Database;
  assistant: Assistant;
  topics: TelegramTopics;
  owners: Set<string>;
  spokenReplies: boolean;
  intervalMs?: number;
}) {
  const { bot, db, assistant, topics, owners } = options;
  const drafts = new TelegramDrafts({
    api: bot.api,
    isLive: (user, run) => assistant.isForegroundLive(user, run),
    // Where the answer goes: the run's topic, else Main (General is never addressed as 1).
    thread: async (user, run) =>
      (await assistant.deliveryThread?.(user, run)) ??
      (await topics.thread(user, "main")),
    spokenReplies: options.spokenReplies,
    onFailure: (user, run, error) => {
      const code = (error as { error_code?: unknown } | null)?.error_code;
      // Structural only: never the draft text or Telegram's description.
      void event(db, user, run, "telegram.draft_failed", {
        errorCode: typeof code === "number" ? code : null,
      }).catch(() => {});
    },
    ...(options.intervalMs !== undefined
      ? { intervalMs: options.intervalMs }
      : {}),
  });
  assistant.liveDrafts = drafts;
  bot.on("stopped_message_generation", async (ctx) => {
    const stopped = ctx.update.stopped_message_generation;
    const chat = stopped?.chat;
    // Anyone else is ignored without a reply, as for messages and taps.
    if (!stopped || !chat || !allowedChat(chat.id, chat.type, owners)) return;
    const user = String(chat.id);
    await ensureUser(db, user);
    const claimed = await db.query(
      "INSERT INTO inbound_updates(update_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING update_id",
      [ctx.update.update_id, user],
    );
    if (!claimed.rows.length) return;
    let status = "completed";
    try {
      const target = drafts.stop(chat.id, stopped.draft_id);
      const cancelled = target
        ? await assistant.cancelRun(target.user, target.run)
        : false;
      // The stopped turn then delivers its own "Cancelled." notice, as after /cancel.
      if (target)
        await event(db, target.user, target.run, "telegram.draft_stopped", {
          cancelled,
        });
    } catch {
      status = "failed";
    }
    await db.query("UPDATE inbound_updates SET status=$2 WHERE update_id=$1", [
      ctx.update.update_id,
      status,
    ]);
  });
  return drafts;
}
