import { GrammyError, type Api } from "grammy";
import { inThread } from "./telegram-topics.js";

/** Telegram clears a typing status after about 5 s; renewing it every 4 s keeps it on. */
export const TYPING_EVERY_MS = 4000;

/**
 * "typing…" in the owner's chat for as long as a conversation turn works (journal 262).
 * Cosmetic: nothing here is awaited by a turn, and a failure never reaches one.
 */
export class TypingIndicator {
  private active = new Map<string, () => void>();
  constructor(
    private api: Pick<Api, "sendChatAction">,
    private every = TYPING_EVERY_MS,
  ) {}

  /**
   * Shows typing in a chat or topic until the returned function is called. The first pulse
   * goes at once. A newer message in the same place takes the indicator over, so there is
   * never more than one there.
   */
  start(chat: number | string, thread?: number) {
    const key = `${chat}:${thread ?? 0}`;
    this.active.get(key)?.();
    let busy = false;
    const stop = () => {
      clearInterval(timer);
      if (this.active.get(key) === stop) this.active.delete(key);
    };
    const pulse = async () => {
      // A slow call is not overlapped by the next one.
      if (busy) return;
      busy = true;
      try {
        await this.api.sendChatAction(chat, "typing", inThread(thread));
      } catch (error) {
        // Telegram refused it, and would again. A network failure may pass by the next pulse.
        if (error instanceof GrammyError) stop();
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => void pulse(), this.every);
    timer.unref();
    this.active.set(key, stop);
    void pulse();
    return stop;
  }

  /** The owner cancelled: nothing in this chat is being worked on any more. */
  stopAll(chat: number | string) {
    for (const [key, stop] of [...this.active])
      if (key.startsWith(`${chat}:`)) stop();
  }
}
