import { randomUUID } from "node:crypto";
import type { Api } from "grammy";
import type { ForceReply } from "grammy/types";
import type { Database } from "./db.js";
import { event } from "./db.js";
import { errorFields, opsLog } from "./ops-log.js";
import { inThread } from "./telegram-topics.js";

/**
 * The Libby fallback code, by reply. When Chief asks for the 8-digit code it sends the
 * request with a ForceReply prompt; an 8-digit reply to that exact message is handled as
 * `/library code NNNNNNNN` (telegram.ts), so it is deleted from the chat the same way and
 * reaches the same approval-bound code route. The prompt grants nothing by itself: the code
 * route still needs an approved link card from the last 15 minutes.
 */
export const codePrompt: ForceReply = {
  force_reply: true,
  input_field_placeholder: "8-digit code",
};
const type = "telegram.library_code_prompt";
/**
 * A reply to a prompt counts for 20 minutes; older replies are ordinary text. The code route
 * still checks its own 15-minute approval window.
 */
const promptMinutes = 20;

export async function rememberCodePrompt(
  db: Database,
  user: string,
  messageId: number,
) {
  await event(db, user, randomUUID(), type, { messageId });
}

/** The 8 digits when `text` replies to one of this owner's recent code prompts. */
export async function codeReply(
  db: Database,
  user: string,
  text: string,
  replyTo: number,
) {
  const digits = /^\s*(\d{4}) ?(\d{4})\s*$/.exec(text);
  if (!digits) return undefined;
  const prompt = (
    await db.query(
      `SELECT 1 FROM events WHERE user_id=$1 AND type=$2 AND data->>'messageId'=$3 AND created_at>now()-interval '${promptMinutes} minutes' LIMIT 1`,
      [user, type, String(replyTo)],
    )
  ).rows.length;
  return prompt ? digits[1]! + digits[2]! : undefined;
}

/**
 * Asks for the code after the display direction ran out of time (the ceremony's own
 * message, which is edited and cannot carry a ForceReply, already explains the route).
 */
export async function sendCodePrompt(
  api: Pick<Api, "sendMessage">,
  db: Database,
  user: string,
  thread?: number,
) {
  try {
    const sent = await api.sendMessage(
      user,
      "If Libby shows an 8-digit code (Menu → Settings → Copy To Another Device), reply to this message with it. I will delete your reply once I have read it.",
      { ...inThread(thread), reply_markup: codePrompt },
    );
    await rememberCodePrompt(db, user, sent.message_id);
  } catch (error) {
    opsLog("library.code_prompt_failed", "warn", errorFields(error));
  }
}
