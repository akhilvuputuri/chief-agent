import { AsyncLocalStorage } from "node:async_hooks";
import type { Api } from "grammy";
import { inQuietHours, type QuietHours } from "./coding/notices.js";

/**
 * Notification tiers (7 December 2026). Telegram rings for every message unless the send
 * carries `disable_notification`. Chief decides per delivery kind:
 *
 * - ring: the reply to a message the owner just sent (and everything that turn sends, its
 *   approval cards included), approval cards, the daily briefing, reminders, and reports
 *   the owner asked for (routine results, owner-started work, coding outcomes);
 * - ring: operational warnings that need the owner to act (a Telegram polling outage and its
 *   "send that again" recovery, IBKR access that ended, a box held for an operator);
 * - silent: progress and status messages, background updates, feed posts (News, Markets)
 *   and anything else Chief sends on its own initiative.
 *
 * During the owner's quiet hours (QUIET_HOURS) only a reply and a reminder ring. Edits never
 * notify, so they need no tier. The kind comes from the async context the send runs in
 * (`notifying`), so the many existing call sites keep their payloads; a call that sets
 * `disable_notification` itself keeps it.
 */
export type NotifyKind =
  | "reply"
  | "approval"
  | "briefing"
  | "reminder"
  | "report"
  | "warning"
  | "progress"
  | "status"
  | "background"
  | "feed"
  | "notice";

const ringing = new Set<NotifyKind>([
  "reply",
  "approval",
  "briefing",
  "reminder",
  "report",
  "warning",
]);

/** Whether a delivery of this kind should ring now. */
export function rings(kind: NotifyKind, quiet: boolean) {
  if (kind === "reply") return true;
  if (!ringing.has(kind)) return false;
  return !quiet || kind === "reminder";
}

type Scope = { kind: NotifyKind; open: boolean; parent?: Scope };
const scopes = new AsyncLocalStorage<Scope>();

/**
 * Runs `send` with every Telegram send inside it treated as `kind`. Inside a live reply
 * scope a ringing kind stays a reply (an approval card the owner's own turn produced rings
 * even in quiet hours); a silent kind still wins. The scope closes when `send` settles, so
 * work it left running later counts as Chief's own initiative.
 */
export function notifying<T>(kind: NotifyKind, send: () => Promise<T>) {
  const parent = scopes.getStore();
  const outer = parent && currentScope(parent);
  const scope: Scope = {
    kind: outer?.kind === "reply" && ringing.has(kind) ? "reply" : kind,
    open: true,
    parent,
  };
  return scopes.run(scope, async () => {
    try {
      return await send();
    } finally {
      scope.open = false;
    }
  });
}

/** Like `notifying`, but a send already inside an open scope keeps that scope's kind. */
export function notifyingByDefault<T>(
  kind: NotifyKind,
  send: () => Promise<T>,
) {
  return currentScope(scopes.getStore()) ? send() : notifying(kind, send);
}

function currentScope(scope: Scope | undefined) {
  while (scope && !scope.open) scope = scope.parent;
  return scope;
}

/** The kind of a send made now; outside any open scope it is Chief's own initiative. */
export function currentNotifyKind(): NotifyKind {
  return currentScope(scopes.getStore())?.kind ?? "notice";
}

/**
 * The kind of a background work delivery (src/main.ts sendWorkMessage). The host labels
 * every unprompted delivery (delivery-routing.ts taskDelivery, routines.ts output): a
 * routine's result is a report the owner asked for, as is owner-started work (no label);
 * a command's run and other background work are Chief's own updates.
 */
export function workNotifyKind(
  delivery: string | { sourceLabel?: string },
): NotifyKind {
  if (typeof delivery === "string") return "background";
  if (!delivery.sourceLabel) return "report";
  return delivery.sourceLabel.startsWith("From routine ")
    ? "report"
    : "background";
}

/** Bot API send methods that take `disable_notification` (types 5.0.0, Bot API 10.3). */
const silenceable = new Set([
  "sendMessage",
  "sendRichMessage",
  "sendPhoto",
  "sendLivePhoto",
  "sendAudio",
  "sendDocument",
  "sendVideo",
  "sendAnimation",
  "sendVoice",
  "sendVideoNote",
  "sendMediaGroup",
  "sendPaidMedia",
  "sendLocation",
  "sendVenue",
  "sendContact",
  "sendPoll",
  "sendChecklist",
  "sendDice",
  "sendSticker",
  "sendInvoice",
  "sendGame",
  "copyMessage",
  "copyMessages",
  "forwardMessage",
  "forwardMessages",
]);

/**
 * Sets `disable_notification` on sends to an owner's chat when the send's kind should not
 * ring now. A payload that already sets it is left alone; other chats and methods pass.
 */
export function notificationTiers(
  api: Api,
  owners: ReadonlySet<string>,
  quiet: QuietHours | undefined,
  clock: () => Date = () => new Date(),
) {
  api.config.use((previous, method, payload, signal) => {
    const data = payload as {
      chat_id?: string | number;
      disable_notification?: boolean;
    };
    if (
      !silenceable.has(method) ||
      !owners.has(String(data.chat_id ?? "")) ||
      data.disable_notification !== undefined ||
      rings(currentNotifyKind(), inQuietHours(clock(), quiet))
    )
      return previous(method, payload, signal);
    return previous(
      method,
      { ...payload, disable_notification: true } as typeof payload,
      signal,
    );
  });
}
