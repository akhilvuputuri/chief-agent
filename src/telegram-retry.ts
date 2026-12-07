import type { Api } from "grammy";
import { opsLog } from "./ops-log.js";
import { currentSendGuard, TelegramSendWithheld } from "./telegram-topics.js";

/** The longest flood-control wait honoured in line; a longer one fails as before. */
export const FLOOD_WAIT_MAX_S = 10;
/** Retries after the first attempt, at most. */
export const FLOOD_RETRIES = 3;
/**
 * Never retried here: getUpdates (the poller has its own retry), and the best-effort
 * presence calls, which stop at their first failure by design (a live draft's frames,
 * telegram-draft.ts, and the typing indicator, telegram-presence.ts). Waiting would only
 * show a stale frame or a typing status after the answer.
 */
const NOT_RETRIED = new Set([
  "getUpdates",
  "sendMessageDraft",
  "sendChatAction",
]);

const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });

/**
 * Honours Telegram's flood control for ordinary calls. Telegram answers a call it refused
 * for flood control with error 429 and `parameters.retry_after`, "the number of seconds left
 * to wait before the request can be repeated" (Bot API, ResponseParameters). A 429 means
 * nothing was sent, so repeating the call after that wait cannot send twice.
 *
 * Only a 429 that carries `retry_after` of at most FLOOD_WAIT_MAX_S is retried, at most
 * FLOOD_RETRIES times. A network error (the outcome is unknown) throws past this unchanged
 * and is never retried; neither is any other refusal, nor the NOT_RETRIED methods. A send made under a delivery guard is re-checked after the wait, so a reply
 * that newer owner input superseded meanwhile is withheld rather than sent late.
 * Install it after the topic router so each retry goes through the router again.
 */
export function retryFloodControl(
  api: Api,
  wait: (ms: number, signal?: AbortSignal) => Promise<void> = pause,
) {
  api.config.use(async (previous, method, payload, signal) => {
    let response = await previous(method, payload, signal);
    if (NOT_RETRIED.has(method)) return response;
    for (let retry = 1; retry <= FLOOD_RETRIES; retry++) {
      if (response.ok || response.error_code !== 429) return response;
      const after = response.parameters?.retry_after;
      if (
        typeof after !== "number" ||
        !Number.isFinite(after) ||
        after < 0 ||
        after > FLOOD_WAIT_MAX_S
      )
        return response;
      opsLog("telegram.flood_wait", "warn", {
        operation: method.toLowerCase(),
        cooldownS: Math.ceil(after),
        attempt: retry,
      });
      await wait(after * 1000, signal as AbortSignal | undefined);
      if (signal?.aborted) return response;
      const guard = currentSendGuard();
      if (guard && !(await guard())) throw new TelegramSendWithheld();
      response = await previous(method, payload, signal);
    }
    return response;
  });
}
