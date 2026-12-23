import type { Database } from "./db.js";
import type { Delivery } from "./answer.js";
import { HistoryStore } from "./history.js";
import { errorFields, opsLog } from "./ops-log.js";

export type Destination =
  | { kind: "general" }
  | { kind: "thread"; threadId: number }
  | { kind: "topic"; topic: "news" | "markets" | "coding" | "updates" };

export const threadId = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 1
    ? value
    : undefined;
export const sameThread = (a: unknown, b: unknown) =>
  threadId(a) === threadId(b);

/** Routing authority is host metadata, never fields supplied in a model answer. */
export function destination(input: {
  kind:
    "foreground" | "owner_work" | "unprompted" | "news" | "markets" | "notice";
  threadId?: number;
  reason?: string;
}): Destination {
  if (input.kind === "foreground" || input.kind === "owner_work")
    return threadId(input.threadId)
      ? { kind: "thread", threadId: threadId(input.threadId)! }
      : { kind: "general" };
  if (input.kind === "news" || input.kind === "markets")
    return { kind: "topic", topic: input.kind };
  return { kind: "general" };
}

/** Redirect already queued background posts away from the retired Updates feed. */
export function workDestination(payload: Delivery): Destination {
  if (
    payload.sourceLabel ||
    (payload.destination?.kind === "topic" &&
      payload.destination.topic === "updates")
  )
    return { kind: "general" };
  return payload.destination ?? { kind: "general" };
}

export async function taskDelivery(
  db: Database,
  user: string,
  task: string,
  payload: Delivery,
) {
  const saved = (
    await db.query(
      `SELECT t.delivery_context,r.name FROM work_tasks t
     LEFT JOIN routine_occurrences o ON o.task_id=t.id AND o.user_id=t.user_id
     LEFT JOIN agent_routines r ON r.id=o.routine_id AND r.user_id=t.user_id
     WHERE t.id=$1 AND t.user_id=$2`,
      [task, user],
    )
  ).rows[0];
  if (!saved) throw new Error("Unknown delivery task");
  const context = saved.delivery_context ?? {};
  const owner = context.source === "owner" || (!context.source && !saved.name);
  const target = destination({
    kind: owner ? "owner_work" : "unprompted",
    threadId: context.threadId,
    reason: payload.reason,
  });
  return {
    ...payload,
    destination: target,
    ...(owner
      ? {}
      : {
          sourceLabel:
            (saved.name ?? (context.source === "command" && context.routine))
              ? `From routine '${String(saved.name ?? context.routine).slice(0, 120)}':`
              : // A turn a command asked for with `chief wake` (src/tool-bridge.ts).
                context.source === "command"
                ? "From a command Chief ran:"
                : "From background work:",
        }),
  } satisfies Delivery;
}

/**
 * What the owner was sent outside a turn of theirs, as the conversation keeps it: with where
 * it came from and when, so a later turn knows it as something the owner was already told.
 */
export const deliveredText = (delivery: Delivery, at = new Date()) =>
  delivery.sourceLabel
    ? `[Already sent to the owner on ${at.toLocaleString("en-SG", {
        timeZone: "Asia/Singapore",
        dateStyle: "medium",
        timeStyle: "short",
      })} SGT. ${delivery.sourceLabel.replace(/:$/, "")}]\n\n${delivery.reply}`
    : delivery.reply;

/**
 * Records a sent background message in the conversation. A run's reply is recorded under that
 * run. What a script sent (a routine command's output, `chief notify`) was written by no run,
 * so it is recorded without one: naming the run it was sent during would clash with that
 * run's own messages (journal 255).
 */
export async function recordDelivered(
  db: Database,
  assistant: {
    recordDelivery(user: string, run: string, reply: string): Promise<void>;
  },
  user: string,
  delivery: Delivery,
) {
  const text = deliveredText(delivery);
  if (delivery.runId)
    return assistant.recordDelivery(user, delivery.runId, text);
  // The owner has the message. A failure here must not tell the script it was not sent, or
  // it would send it again.
  await new HistoryStore(db)
    .appendSent(user, text)
    .catch((error) =>
      opsLog("conversation.record_failed", "error", errorFields(error)),
    );
}

export const slowReply = (
  input: { threadId?: number; receivedAt?: string; pointerSent?: boolean },
  now = Date.now(),
) =>
  !!threadId(input.threadId) &&
  !input.pointerSent &&
  !!input.receivedAt &&
  Number.isFinite(Date.parse(input.receivedAt)) &&
  now - Date.parse(input.receivedAt) > 60_000;
