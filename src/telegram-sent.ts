import { randomUUID } from "node:crypto";
import type { Database } from "./db.js";
import { event } from "./db.js";
import { opsLog, errorFields } from "./ops-log.js";
import { sentThread } from "./telegram-topics.js";

/**
 * What one of Chief's own Telegram messages was, found from the sent-message records
 * (`telegram.message_sent`, `telegram.view_opened`, `telegram.feed_sent` and, for older
 * coding cards, `coding_events`). Replies and reactions identify a message only by its
 * id in the owner's private chat; this turns that id back into the run, feed record or
 * job it was sent for. Owner-scoped: another owner's message id resolves to nothing.
 */
export type SentFeedKind = "news" | "markets" | "updates";
export interface SentJob {
  kind: "coding" | "task";
  id: string;
  title: string;
  /** The routine a task's run belongs to, when it is a routine occurrence. */
  routine?: string;
}
export interface SentMessage {
  messageId: number;
  /** The run recorded with the receipt. A random id for sends that had no run. */
  runId?: string;
  /** answer, progress, schedule (reminders, briefings), coding, view or a feed kind. */
  kind: string;
  sentAt?: string;
  feed?: { kind: SentFeedKind; id: string };
  /** The run's own assistant text is stored in the conversation history. */
  inConversation: boolean;
  jobs: SentJob[];
}

const feedKind = (v: unknown): v is SentFeedKind =>
  v === "news" || v === "markets" || v === "updates";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const title = (text: unknown) =>
  Array.from(
    String(text ?? "")
      .split("\n")[0]!
      .trim(),
  )
    .slice(0, 100)
    .join("");

async function codingJobs(db: Database, user: string, ids: string[]) {
  const valid = ids.filter((id) => uuid.test(id)).slice(0, 10);
  if (!valid.length) return [];
  return (
    await db.query(
      "SELECT id,objective FROM coding_jobs WHERE user_id=$1 AND id=ANY($2::uuid[]) ORDER BY created_at",
      [user, valid],
    )
  ).rows.map((r): SentJob => ({
    kind: "coding",
    id: r.id,
    title: title(r.objective),
  }));
}

async function runTask(db: Database, user: string, run: string) {
  const row = (
    await db.query(
      `SELECT t.id,t.objective,ar.name AS routine FROM runtime_runs r
       JOIN work_tasks t ON t.id=r.task_id AND t.user_id=r.user_id
       LEFT JOIN routine_occurrences o ON o.task_id=t.id AND o.user_id=t.user_id
       LEFT JOIN agent_routines ar ON ar.id=o.routine_id AND ar.user_id=o.user_id
       WHERE r.user_id=$1 AND r.id=$2`,
      [user, run],
    )
  ).rows[0];
  if (!row) return [];
  return [
    {
      kind: "task",
      id: row.id,
      title: title(row.routine ?? row.objective),
      ...(row.routine ? { routine: title(row.routine) } : {}),
    } satisfies SentJob,
  ];
}

export async function sentMessage(
  db: Database,
  user: string,
  messageId: number,
): Promise<SentMessage | null> {
  if (!Number.isSafeInteger(messageId) || messageId <= 0) return null;
  // The partial index from migration 022 covers exactly these three types.
  const receipts = (
    await db.query(
      "SELECT run_id,type,data,created_at FROM events WHERE user_id=$1 AND type IN ('telegram.message_sent','telegram.view_opened','telegram.feed_sent') AND data->>'messageId'=$2 ORDER BY id DESC LIMIT 5",
      [user, String(messageId)],
    )
  ).rows;
  const feed = receipts.find(
    (r) =>
      r.type === "telegram.feed_sent" &&
      feedKind(r.data.kind) &&
      typeof r.data.id === "string",
  );
  const sent = receipts.find((r) => r.type !== "telegram.feed_sent") ?? feed;
  if (!sent) {
    // Coding cards (Start, Merge, questions) and the live status message recorded their
    // message id on the job's events before coding sends had receipts of their own.
    const job = (
      await db.query(
        "SELECT e.job_id FROM coding_events e JOIN coding_jobs j ON j.id=e.job_id WHERE j.user_id=$1 AND (e.payload->>'telegramMessageId'=$2 OR (e.event_key='status-message' AND e.payload->>'messageId'=$2)) ORDER BY e.created_at DESC LIMIT 1",
        [user, String(messageId)],
      )
    ).rows[0];
    if (!job) return null;
    return {
      messageId,
      kind: "coding",
      inConversation: false,
      jobs: await codingJobs(db, user, [job.job_id]),
    };
  }
  const runId: string = sent.run_id;
  const kind =
    sent.type === "telegram.feed_sent"
      ? String(sent.data.kind)
      : sent.type === "telegram.view_opened"
        ? "view"
        : typeof sent.data.kind === "string"
          ? sent.data.kind
          : "answer";
  const inConversation =
    kind !== "coding" &&
    (
      await db.query(
        "SELECT 1 FROM conversation_messages e JOIN message_contents c USING(user_id,hash) WHERE e.user_id=$1 AND e.run_id=$2 AND e.delivery_state IN ('recorded','sent') AND c.payload->>'role'='assistant' AND NOT(c.payload ? 'tool_calls') LIMIT 1",
        [user, runId],
      )
    ).rows.length > 0;
  const jobs =
    kind === "coding"
      ? await codingJobs(
          db,
          user,
          Array.isArray(sent.data.jobIds) ? sent.data.jobIds.map(String) : [],
        )
      : feed && feed.data.kind !== "updates"
        ? []
        : await runTask(db, user, runId);
  return {
    messageId,
    runId,
    kind,
    sentAt: new Date((feed ?? sent).created_at).toISOString(),
    ...(feed
      ? { feed: { kind: feed.data.kind as SentFeedKind, id: feed.data.id } }
      : {}),
    inConversation,
    jobs,
  };
}

/**
 * Records a coding message's receipt, so a reply or reaction to any coding message (a
 * notice, a status message, a Start or Merge card) resolves to its job. The message is
 * already sent: a failed write only loses that link, so it is logged and never thrown,
 * which would make the controller treat a delivered message as uncertain.
 */
export async function recordCodingSent(
  db: Database,
  user: string,
  sent: { message_id: number; message_thread_id?: number },
  thread: number | undefined,
  jobIds: string[] | undefined,
) {
  if (!jobIds?.length) return;
  try {
    await event(db, user, randomUUID(), "telegram.message_sent", {
      messageId: sent.message_id,
      threadId: sentThread(sent, thread) ?? null,
      kind: "coding",
      jobIds: jobIds.slice(0, 20),
    });
  } catch (error) {
    opsLog("coding.receipt_failed", "warn", errorFields(error));
  }
}
