import type { Api } from "grammy";
import type { Assistant } from "./agent.js";
import type { Database } from "./db.js";
import { errorFields, opsLog } from "./ops-log.js";
import type { TelegramViews } from "./telegram-views.js";
import {
  inThread,
  TelegramSendWithheld,
  withTelegramRootFallback,
} from "./telegram-topics.js";

/**
 * Answers a claimed `/btw` message (src/aside.ts) as a reply to it, in the topic it was typed
 * in. A question typed outside any topic is answered there too (an explicit root send), since
 * Telegram cannot reply across topics. The answer goes through the normal guarded view
 * delivery and its receipts; /cancel withholds it. A send whose outcome is unknown is never
 * repeated.
 */
export async function answerAside(o: {
  db: Database;
  api: Pick<Api, "sendMessage" | "sendChatAction">;
  assistant: Assistant;
  views: TelegramViews;
  user: string;
  chat: string;
  thread: number | undefined;
  messageId: number;
  updateId: number;
  question: string;
}) {
  const to = { id: o.chat, thread: o.thread, replyTo: o.messageId };
  const here = { ...inThread(o.thread) };
  const reply = (text: string) =>
    withTelegramRootFallback(() =>
      o.api.sendMessage(o.chat, text, {
        ...here,
        reply_parameters: {
          message_id: o.messageId,
          allow_sending_without_reply: true,
        },
      }),
    );
  const finish = (status: "completed" | "failed") =>
    o.db.query("UPDATE inbound_updates SET status=$2 WHERE update_id=$1", [
      o.updateId,
      status,
    ]);
  if (!o.question) {
    await reply(
      "Put the question after /btw, for example: /btw what time is my flight? I answer it straight away without interrupting what I'm working on.",
    );
    await finish("completed");
    return;
  }
  await withTelegramRootFallback(() =>
    o.api.sendChatAction(o.chat, "typing", here),
  ).catch(() => {});
  let answer: { reply: string; runId: string };
  try {
    answer = await o.assistant.aside(o.user, o.question, {
      messageId: o.messageId,
      threadId: o.thread,
    });
  } catch (error) {
    opsLog("aside.failed", "warn", errorFields(error));
    await finish("failed");
    await reply(
      "I couldn't answer that side question just now. What I'm working on is unaffected; ask again in a moment.",
    ).catch(() => {});
    return;
  }
  const guard = () => o.assistant.isCurrentAside(o.user, answer.runId);
  let sent = false;
  try {
    await withTelegramRootFallback(() =>
      o.views.deliver(
        o.user,
        to,
        { reply: answer.reply, runId: answer.runId },
        "answer",
        guard,
      ),
    );
    // Withheld by /cancel when the guard no longer holds.
    sent = await guard();
    await finish("completed");
  } catch (error) {
    // Possibly sent: not repeated, and not added to the conversation.
    if (!(error instanceof TelegramSendWithheld))
      opsLog("aside.delivery_failed", "warn", {
        runId: answer.runId,
        ...errorFields(error),
      });
    await finish("failed");
  } finally {
    await o.assistant.finishAside(o.user, answer.runId, sent);
  }
}
