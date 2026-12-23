import { HistoryStore } from "./history.js";
import { scrubTrace } from "./trace-scrub.js";
import { randomUUID } from "node:crypto";
import type { Database } from "./db.js";
import { event } from "./db.js";
import { opsLog, projectEvent } from "./ops-log.js";
import * as otel from "./otel.js";
import { action } from "./protocol.js";
import type { Message } from "./model.js";
export type StopReason =
  | "answer"
  | "interrupted"
  | "awaiting_user"
  | "awaiting_approval"
  | "budget_exhausted"
  | "cancelled"
  | "failed";
export type Budget = { ms: number; models: number; tools: number };
export const defaultBudget: Budget = { ms: 900000, models: 40, tools: 100 };
/**
 * What a parent keeps back from a helper so that it can still read the helper's result and
 * answer: two model calls, two tool calls and half a minute.
 */
export const REPLY_RESERVE: Budget = { ms: 30000, models: 2, tools: 2 };
/**
 * What a parent with this much left lends a helper: all of it less the reply reserve, or
 * undefined when no more than the reserve is left. Every helper path uses this (agents,
 * research, media, job alignment). The per-agent limits each used to carry had no recorded
 * reason, and helpers ran out of them in every weekly review (journal 212).
 */
export function lendable(left: Budget): Budget | undefined {
  if (
    left.ms <= REPLY_RESERVE.ms ||
    left.models <= REPLY_RESERVE.models ||
    left.tools <= REPLY_RESERVE.tools
  )
    return undefined;
  return {
    ms: left.ms - REPLY_RESERVE.ms,
    models: left.models - REPLY_RESERVE.models,
    tools: left.tools - REPLY_RESERVE.tools,
  };
}
export class Stop extends Error {
  constructor(readonly reason: StopReason) {
    super(reason);
  }
}
export const readOperations = new Set([
  "link_resolve",
  "mcp_tools",
  "mcp_read",
  "mcp_operation",
  "study_list",
  "finish_turn",
  "feed_read",
  "conversation_search",
  "memory_recall",
  "conversation_read",
  "canvas_list",
  "canvas_read",
  "agent_run",
  "agent_report",
  "research_report",
  "media_report",
  "job_alignment_start",
  "job_alignment_resume",
  "job_alignment_read",
  "job_alignment_report",
  "job_alignment_input",
  "work_status",
  "coding_status",
  "coding_models",
  "gather_status",
  "subscription_invoices",
  "subscription_summary",
  "gather_progress",
  "gather_search",
  "gather_email_files",
  "item_list",
  "schedule_list",
  "routine_list",
  "routine_history",
  "responsibility_list",
  "responsibility_history",
  "watchlist_list",
  "news_status",
  "calendar_list",
  "library_check",
  "library_availability",
  "library_shelf",
  "skill_list",
  "skill_read",
  "observation_read",
  "source_read",
  "skill_version_read",
  "skill_history",
  "prep_list",
  "prep_task_read",
  "gmail_accounts",
  "subscription_list",
  "portfolio_read",
  "portfolio_ibkr_query",
  "portfolio_order_drafts",
  "stock_lookup",
  "stock_rule_list",
  "sg_weather",
  "sg_air",
  "sg_alerts",
  "sg_carparks",
  "sg_holidays",
  "sg_hawker_closures",
  "sg_cameras",
  "sg_dataset",
  "sg_rain",
  "lta_bus_arrival",
  "lta_bus_stops",
  "lta_train_alerts",
  "lta_traffic",
  // Google Routes travel times (src/maps.ts): read-only, one request per probe.
  "maps_travel_time",
  "portfolio_status",
  "parcel_list",
  "parcel_match",
  "gmail_search",
  "gmail_read",
  "gmail_thread",
  "gmail_attachment",
  "gmail_recall",
  // In-memory file space; file_send and file_save are writes, to the owner only.
  "file_list",
  "file_zip",
  "file_merge",
  // Pages, emails and files opened in an anonymous session holding no account; its outputs
  // go only to the file space.
  "browser",
  "job_list",
  "job_analyze",
  "memory_list",
  "open_loops",
  "agentwatch_read",
  "web_search",
  "web_read",
  // Acts on websites, but only in an anonymous session holding no owner account or record, so
  // an unknown outcome must not stop the owner's writes (docs/public-browser.md).
  "public_browser",
  // A command can change things, here or elsewhere. It is listed with the reads so that it
  // takes no part in the uncertain-write lock: a command that exits with an error is an
  // ordinary result, and the model reads what happened from its output (docs/shell.md).
  // It is never retried by the host (src/custom-agent.ts).
  "shell",
  // The file tools beside the shell (src/home-files.ts). Writing and editing a file on
  // Chief's machine are listed here on the shell's ground: the file can be read back, so an
  // unknown outcome must never lock a later write.
  "file_read",
  "file_write",
  "file_edit",
]);
/**
 * Operations that change Chief's own machine while listed with the reads. The host never
 * retries one, since it may have acted before it failed, and a success counts as a change
 * when the agent loop decides whether a refused call could now work (src/custom-agent.ts).
 */
export const machineWrites = new Set(["shell", "file_write", "file_edit"]);
/** Listed with the reads, but each may depend on the call before it in the same step. */
const inOrder = new Set([
  ...machineWrites,
  // One browser session or page, in the order of the commands.
  "browser",
  "public_browser",
  // They write a file in Chief's home, or record an attempt, that the next call can use.
  "gmail_attachment",
  "agentwatch_read",
  "file_zip",
  "file_merge",
  "gather_search",
  "gather_email_files",
  // Another agent's whole run, whose calls can be writes.
  "agent_run",
  "job_alignment_start",
  "job_alignment_resume",
  "job_alignment_read",
  // They change what the loop does next.
  "finish_turn",
  "agent_report",
  "research_report",
  "media_report",
  "job_alignment_report",
]);
/** Whether calls of this operation, requested in one model step, may run at the same time. */
export const runsTogether = (operation: string) =>
  readOperations.has(operation) && !inOrder.has(operation);
/**
 * Writes that act outside Chief's own database: another service holds the result, so a
 * failure with no classified reason leaves the outcome unknown. Only these become
 * "uncertain" on an unclassified failure or a restart, and an uncertain one blocks only
 * further calls of the same operation. Every other write changes Chief's tables alone: its
 * state can be read back with the tools the model already has, so a failure is reported to
 * the model as a failure and nothing is locked (journal 209).
 *
 * An operation belongs here only if repeating it could duplicate an effect outside Chief.
 * Left out on that ground, although they reach another service or the worker: the Sheet
 * syncs (each rewrites the Sheet from one database snapshot), coding_cancel and
 * coding_model_set (repeating changes nothing), gather_capture (keyed by its request key)
 * and messages sent to the owner (file_send, news_edition_now, google_connect).
 */
export const externalWrites = new Set([
  // Reader, through the MCP connection.
  "mcp_write",
  "link_save",
  "link_move",
  // Coding requests that start or steer work in the sandbox and on GitHub; each settles
  // itself by request key (settleUncertainCoding).
  "coding_start",
  "coding_reply",
  "coding_resume",
  "coding_job_update",
  // Settles itself (settleUncertainDrafts); kept so that path stays as it was.
  "calendar_draft",
  // IBKR.
  "portfolio_connect",
  "portfolio_disconnect",
  "portfolio_order_draft",
  "portfolio_order_draft_delete",
  // The signed-in gathering browser acts on vendor sites.
  "gather_browser",
]);
// Operation names the host defines. A model-invented tool name is logged as
// "unknown" so model-chosen text never reaches the operational log.
const knownOperations = new Set<string>([
  ...readOperations,
  ...action.options.map((o) => o.shape.operation.value),
]);
export const logOperation = (operation: string) =>
  knownOperations.has(operation) ? operation : "unknown";
export class Execution {
  private task?: string;
  get trackedTaskId() {
    return this.task;
  }
  private attaching?: Promise<void>;
  private checkpointMessages: string[] = [];
  private delegatedMs = 0;
  private used = { ms: 0, models: 0, tools: 0 };
  private calls = new Map<string, { operation: string; started: number }>();
  constructor(
    readonly db: Database,
    readonly user: string,
    readonly run: string,
    readonly signal: AbortSignal,
    readonly limits: Budget = defaultBudget,
    private parent?: Execution,
  ) {}
  async start() {
    await this.db.query("INSERT INTO runtime_runs(id,user_id) VALUES($1,$2)", [
      this.run,
      this.user,
    ]);
    opsLog("run.started", "info", {
      runId: this.run,
      parentRunId: this.parent?.run,
    });
    otel.runStarted(this.run, this.parent?.run);
    await this.attach();
  }
  async attach(_force = false) {
    if (this.parent) return;
    if (this.attaching) return this.attaching;
    const pending = this.attachSelectedTask();
    this.attaching = pending;
    try {
      await pending;
    } finally {
      if (this.attaching === pending) this.attaching = undefined;
    }
  }
  private async attachSelectedTask() {
    // Foreground turns begin unbound. Only an explicit task created/selected by
    // work tools, or the exact background task, can own this run's allocation.
    const turn = (
      await this.db.query(
        `SELECT w.task_id,t.id AS owned_task FROM work_turns w LEFT JOIN work_tasks t ON t.id=w.task_id AND t.user_id=w.user_id WHERE w.run_id=$1 AND w.user_id=$2`,
        [this.run, this.user],
      )
    ).rows[0];
    const id = turn?.task_id;
    if (this.task && id !== this.task)
      throw new Error(
        "Execution task changed; refusing to switch its allocation",
      );
    if (id && !turn.owned_task)
      throw new Error("Task unavailable for this owner");
    if (id && !this.task) {
      const attached = await this.db.query(
        `WITH attached AS (
          UPDATE runtime_runs SET task_id=$1 WHERE id=$9 AND user_id=$8 AND task_id IS NULL RETURNING id
        ) UPDATE work_tasks SET budget_ms=CASE WHEN budget_initialized THEN budget_ms ELSE $2 END,budget_models=CASE WHEN budget_initialized THEN budget_models ELSE $3 END,budget_tools=CASE WHEN budget_initialized THEN budget_tools ELSE $4 END,budget_initialized=true,used_ms=used_ms+$5,used_models=used_models+$6,used_tools=used_tools+$7
        WHERE id=$1 AND user_id=$8 AND EXISTS(SELECT 1 FROM attached) RETURNING id`,
        [
          id,
          this.limits.ms,
          this.limits.models,
          this.limits.tools,
          this.used.ms,
          this.used.models,
          this.used.tools,
          this.user,
          this.run,
        ],
      );
      if (!attached.rows.length)
        throw new Error("Execution task unavailable or already assigned");
      this.task = id;
    }
  }
  async remaining(): Promise<Budget> {
    await this.attach();
    if (this.signal.aborted) throw new Stop("cancelled");
    if (this.parent) {
      const root = await this.parent.remaining();
      return {
        ms: Math.min(this.limits.ms - this.used.ms, root.ms),
        models: Math.min(this.limits.models - this.used.models, root.models),
        tools: Math.min(this.limits.tools - this.used.tools, root.tools),
      };
    }
    if (this.task) {
      const t = (
        await this.db.query(
          "SELECT * FROM work_tasks WHERE id=$1 AND user_id=$2",
          [this.task, this.user],
        )
      ).rows[0];
      if (!t) throw new Error("Task unavailable for this owner");
      if (t.status === "cancelled") throw new Stop("cancelled");
      return {
        ms: Number(t.budget_ms) - Number(t.used_ms),
        models: t.budget_models - t.used_models,
        tools: t.budget_tools - t.used_tools,
      };
    }
    return {
      ms: this.limits.ms - this.used.ms,
      models: this.limits.models - this.used.models,
      tools: this.limits.tools - this.used.tools,
    };
  }
  private consuming: Promise<unknown> = Promise.resolve();
  /** One unit at a time: calls that run together must not all pass the same check. */
  consume(kind: "models" | "tools") {
    const next = this.consuming.then(() => this.take(kind));
    this.consuming = next.catch(() => {});
    return next;
  }
  private async take(kind: "models" | "tools") {
    const left = await this.remaining();
    if (left.ms <= 0 || left[kind] <= 0) throw new Stop("budget_exhausted");
    if (this.parent) await this.parent.consume(kind);
    const column = kind === "models" ? "used_models" : "used_tools";
    if (this.task)
      await this.db.query(
        `UPDATE work_tasks SET ${column}=${column}+1,updated_at=now() WHERE id=$1`,
        [this.task],
      );
    this.used[kind]++;
    await this.db.query(
      `UPDATE runtime_runs SET ${column}=${column}+1,updated_at=now() WHERE id=$1`,
      [this.run],
    );
    return left.ms;
  }
  async elapsed(ms: number) {
    // Child time is charged durably as it is observed. The enclosing parent tool
    // later charges only its remaining overhead, never the same child time twice.
    ms = Math.max(0, Math.ceil(ms) - this.delegatedMs);
    if (this.parent) {
      await this.db.query(
        `WITH child_charge AS (
        UPDATE runtime_runs SET used_ms=used_ms+$2,updated_at=now() WHERE id=$1 AND user_id=$4 RETURNING id
      ), parent_charge AS (
        UPDATE runtime_runs SET used_ms=used_ms+$2,updated_at=now() WHERE id=$3 AND user_id=$4 AND EXISTS(SELECT 1 FROM child_charge) RETURNING task_id,user_id
      ) UPDATE work_tasks t SET used_ms=t.used_ms+$2,updated_at=now() FROM parent_charge p WHERE t.id=p.task_id AND t.user_id=p.user_id`,
        [this.run, ms, this.parent.run, this.user],
      );
      this.parent.used.ms += ms;
      this.parent.delegatedMs += ms;
    } else {
      await this.db.query(
        `WITH charge AS (
        UPDATE runtime_runs SET used_ms=used_ms+$2,updated_at=now() WHERE id=$1 AND user_id=$3 RETURNING task_id,user_id
      ) UPDATE work_tasks t SET used_ms=t.used_ms+$2,updated_at=now() FROM charge r WHERE t.id=r.task_id AND t.user_id=r.user_id`,
        [this.run, ms, this.user],
      );
    }
    this.used.ms += ms;
    this.delegatedMs = 0;
  }
  async checkpoint(messages: Message[], pendingDeliveryIndices: number[] = []) {
    const serialized = messages.map((m) => JSON.stringify(m));
    if (
      serialized.length < this.checkpointMessages.length ||
      this.checkpointMessages.some((m, i) => m !== serialized[i])
    )
      throw new Error("Checkpoint history is append-only");
    const delta = messages.slice(this.checkpointMessages.length);
    await new HistoryStore(this.db).append(
      this.user,
      this.run,
      this.checkpointMessages.length,
      delta,
      undefined,
      pendingDeliveryIndices,
    );
    this.checkpointMessages = serialized;
  }

  async trace(type: string, data: Record<string, unknown>) {
    if (type === "model.completed" || type === "model.started")
      await this.db.query("UPDATE runtime_runs SET model=$2 WHERE id=$1", [
        this.run,
        data.model ?? null,
      ]);
    await event(this.db, this.user, this.run, type, scrubTrace(data));
    otel.runEvent(this.run, type, data, this.task);
  }
  async beginCall(callId: string, operation: string, args: unknown) {
    const id = randomUUID();
    await this.db.query(
      "INSERT INTO runtime_calls(id,run_id,call_id,operation,arguments,is_write) VALUES($1,$2,$3,$4,$5::jsonb,$6)",
      [
        id,
        this.run,
        callId,
        operation,
        JSON.stringify(args),
        !readOperations.has(operation),
      ],
    );
    this.calls.set(id, { operation, started: Date.now() });
    // callId is the journal row ID, not the provider's tool-call ID.
    opsLog("tool.started", "info", {
      runId: this.run,
      taskId: this.task,
      callId: id,
      operation: logOperation(operation),
      write: !readOperations.has(operation),
    });
    otel.callStarted(
      this.run,
      id,
      logOperation(operation),
      !readOperations.has(operation),
      args,
    );
    return id;
  }
  async endCall(id: string, result: unknown, state = "success") {
    await this.db.query(
      "UPDATE runtime_calls SET result=$2::jsonb,state=$3,finished_at=now() WHERE id=$1",
      [id, JSON.stringify(result), state],
    );
    const call = this.calls.get(id);
    this.calls.delete(id);
    const code = (result as { error?: { code?: unknown } } | null)?.error?.code;
    opsLog("tool.finished", state === "success" ? "info" : "warn", {
      runId: this.run,
      taskId: this.task,
      callId: id,
      operation: call ? logOperation(call.operation) : undefined,
      state,
      write: call ? !readOperations.has(call.operation) : undefined,
      latencyMs: call ? Date.now() - call.started : undefined,
      errorCode: typeof code === "string" ? code : undefined,
    });
    otel.callFinished(
      id,
      state,
      typeof code === "string" ? code : undefined,
      result,
    );
  }
  /** Whether a run (a delegated child of this owner) had a write refused for an earlier uncertain write. */
  async writesBlockedIn(run: string) {
    return (
      (
        await this.db.query(
          "SELECT 1 FROM runtime_calls c JOIN runtime_runs r ON r.id=c.run_id WHERE c.run_id=$1 AND r.user_id=$2 AND c.result->'error'->>'code'='WRITE_BLOCKED' LIMIT 1",
          [run, this.user],
        )
      ).rows.length > 0
    );
  }
  async finish(reason: StopReason) {
    await this.db.query(
      "UPDATE runtime_runs SET state='stopped',stop_reason=$2,updated_at=now() WHERE id=$1",
      [this.run, reason],
    );
    await this.trace("runtime.stopped", { stopReason: reason });
  }
}
/**
 * Settles the owner's uncertain calendar_draft calls that provably saved nothing.
 * A draft's only new records are one approval and one success receipt in its run,
 * and a successful draft call stores both IDs in its result. A call only becomes
 * uncertain after its dispatch has returned, and restart recovery stops the run of
 * any call a crash interrupted. So once the run has stopped, an approval or success
 * receipt in the run that no successful draft call accounts for is the only trace
 * this call could have left; with none, it failed. The two-minute wait is margin.
 * Anything else stays uncertain for an operator. Never replays. The update and its
 * event are one statement.
 */
export async function settleUncertainDrafts(db: Database, user: string) {
  const settled = await db.query(
    `WITH accounted AS (
      SELECT run_id, result->'result'->>'approvalId' AS approval, result->>'receiptId' AS receipt
      FROM runtime_calls WHERE operation='calendar_draft' AND state='success'
    ), target AS (
      SELECT c.id, c.run_id FROM runtime_calls c JOIN runtime_runs r ON r.id=c.run_id
      WHERE r.user_id=$1 AND c.operation='calendar_draft' AND c.state='uncertain'
        AND r.state<>'running' AND c.started_at < now() - interval '2 minutes'
        AND NOT EXISTS(SELECT 1 FROM approvals a WHERE a.user_id=$1 AND a.run_id=c.run_id
          AND a.operation='calendar_create'
          AND NOT EXISTS(SELECT 1 FROM accounted k WHERE k.run_id=c.run_id AND k.approval=a.id::text))
        AND NOT EXISTS(SELECT 1 FROM tool_receipts t WHERE t.user_id=$1 AND t.run_id=c.run_id
          AND t.operation='calendar_draft' AND t.status='success'
          AND NOT EXISTS(SELECT 1 FROM accounted k WHERE k.run_id=c.run_id AND k.receipt=t.id::text))
      FOR UPDATE OF c
    ), fixed AS (
      UPDATE runtime_calls c SET state='failed',
        result=COALESCE(c.result,'{}'::jsonb) || jsonb_build_object('reconciliation',
          jsonb_build_object('at',now(),'from','uncertain','to','failed',
            'basis','run stopped with no approval or successful draft receipt that a successful draft call does not account for'))
      FROM target WHERE c.id=target.id AND c.state='uncertain'
      RETURNING c.id, target.run_id
    )
    INSERT INTO events(run_id,user_id,type,data)
    SELECT run_id,$1,'runtime.call_reconciled',jsonb_build_object('id',id,'operation','calendar_draft') FROM fixed
    RETURNING run_id,data`,
    [user],
  );
  for (const row of settled.rows)
    projectEvent("runtime.call_reconciled", row.run_id, row.data);
  return settled.rows.length;
}
// Startup recovery is deliberately conservative. No old invocation is replayed.
/** Each settled coding operation and the record its write would leave, keyed by its request key. */
const codingTraces: Record<string, string> = {
  coding_start: `EXISTS(SELECT 1 FROM coding_jobs j WHERE j.user_id=$2 AND j.request_key=$3)`,
  coding_reply: `(EXISTS(SELECT 1 FROM coding_revisions v WHERE v.job_id::text=$4 AND v.request_key=$3)
    OR EXISTS(SELECT 1 FROM coding_events e WHERE e.job_id::text=$4 AND e.event_key='owner-feedback:'||$3))`,
  coding_job_update: `EXISTS(SELECT 1 FROM coding_events e WHERE e.job_id::text=$4 AND e.event_key='settings:'||$3)`,
  coding_resume: `(EXISTS(SELECT 1 FROM coding_revisions v WHERE v.job_id::text=$4 AND v.request_key=$3)
    OR EXISTS(SELECT 1 FROM coding_events e WHERE e.job_id::text=$4
      AND (e.event_key='continue:'||$3 OR (e.event_key ~ '^requirements:[0-9]+:'
        AND regexp_replace(e.event_key,'^requirements:[0-9]+:','')=$3))))`,
};
/**
 * Settles the owner's uncertain coding_start/coding_reply/coding_resume/coding_job_update
 * calls that provably saved nothing. Each is idempotent by request key: its only write is a job
 * (start), a revision (reply/resume), a continue event or a requirements card (resume), a settings event (update),
 * all keyed by that request key and inserted in the dispatcher's single statement. Once
 * the run has stopped, no such row means the call failed. Rows that exist stay uncertain
 * for an operator. Never replays. The update and its event are one statement.
 */
export async function settleUncertainCoding(db: Database, user: string) {
  const candidates = (
    await db.query(
      `SELECT c.id,c.operation,c.arguments FROM runtime_calls c JOIN runtime_runs r ON r.id=c.run_id
       WHERE r.user_id=$1 AND c.state='uncertain' AND c.operation = ANY($2::text[])
         AND r.state<>'running' AND c.started_at < now() - interval '2 minutes'`,
      [user, Object.keys(codingTraces)],
    )
  ).rows;
  let count = 0;
  for (const row of candidates) {
    let args: { requestKey?: unknown; id?: unknown };
    try {
      args = JSON.parse(row.arguments?.raw ?? "");
    } catch {
      continue;
    }
    const key = typeof args.requestKey === "string" ? args.requestKey : "";
    // Stored job ids are canonical lower-case uuids; the tool schema also accepts upper case.
    const job =
      typeof args.id === "string" && /^[0-9a-f-]{36}$/i.test(args.id)
        ? args.id.toLowerCase()
        : "";
    if (!key || (row.operation !== "coding_start" && !job)) continue;
    const settled = await db.query(
      `WITH fixed AS (
        UPDATE runtime_calls c SET state='failed',
          result=COALESCE(c.result,'{}'::jsonb) || jsonb_build_object('reconciliation',
            jsonb_build_object('at',now(),'from','uncertain','to','failed',
              'basis','run stopped with no coding record for this request key'))
        FROM runtime_runs r WHERE c.id=$1 AND r.id=c.run_id AND r.user_id=$2 AND r.state<>'running'
          AND c.state='uncertain' AND $3::text IS NOT NULL AND $4::text IS NOT NULL
          AND NOT ${codingTraces[row.operation]}
        RETURNING c.id, c.run_id, c.operation
      )
      INSERT INTO events(run_id,user_id,type,data)
      SELECT run_id,$2,'runtime.call_reconciled',jsonb_build_object('id',id,'operation',operation) FROM fixed
      RETURNING run_id,data`,
      [row.id, user, key, job],
    );
    for (const s of settled.rows) {
      projectEvent("runtime.call_reconciled", s.run_id, s.data);
      count++;
    }
  }
  return count;
}
export async function recoverRuntime(db: Database) {
  // Charge interrupted active execution conservatively, capped at remaining allocation.
  await db.query(
    `UPDATE work_tasks t SET used_ms=LEAST(t.budget_ms,t.used_ms+COALESCE((SELECT sum(GREATEST(0,EXTRACT(EPOCH FROM now()-r.updated_at)*1000))::bigint FROM runtime_runs r WHERE r.task_id=t.id AND r.state='running'),0)) WHERE EXISTS(SELECT 1 FROM runtime_runs r WHERE r.task_id=t.id AND r.state='running')`,
  );
  // Only a write to another service is unknown after a restart; a write to Chief's own
  // tables either committed or did not, and the model can read which.
  const calls = await db.query(
    "UPDATE runtime_calls SET state=CASE WHEN is_write AND operation = ANY($1::text[]) THEN 'uncertain' ELSE 'interrupted' END WHERE state='started' RETURNING state",
    [[...externalWrites]],
  );
  // Work that was under way is paused until the owner says to continue: it would otherwise
  // resume from a checkpoint the owner has not seen. A background task that had not started
  // has no checkpoint and nothing done, so it stays queued and runs after the restart
  // (journal 232): a routine's occurrence, or a turn a command asked for, queued just before
  // a release was otherwise lost. A watch's investigation that had not started is kept the
  // same way (journal 235): paused, it stopped that watch until the owner continued or
  // cancelled it. One that was under way is still paused, and the watch pipeline records
  // that itself (src/responsibility-worker.ts).
  const unstarted = `status='queued' AND passes=0
    AND NOT EXISTS(SELECT 1 FROM runtime_runs r WHERE r.task_id=work_tasks.id)`;
  const kept = await db.query(
    `SELECT count(*)::int AS n FROM work_tasks WHERE ${unstarted}`,
  );
  const tasks = await db.query(
    `UPDATE work_tasks SET status='paused',lease=NULL,pause_reason=CASE WHEN EXISTS(SELECT 1 FROM runtime_calls c JOIN runtime_runs r ON r.id=c.run_id WHERE r.task_id=work_tasks.id AND c.state='uncertain') THEN 'uncertain_write' ELSE 'restart' END WHERE status IN ('active','queued','running') AND NOT (${unstarted}) RETURNING id`,
  );
  const runs = await db.query(
    "UPDATE runtime_runs SET state='stopped',stop_reason='failed' WHERE state='running' RETURNING id",
  );
  const inputs = await db.query(
    "UPDATE conversation_inputs SET state='failed',finished_at=now() WHERE state IN ('queued','running') RETURNING id",
  );
  opsLog("runtime.recovered", calls.rows.length ? "warn" : "info", {
    uncertainCalls: calls.rows.filter((r) => r.state === "uncertain").length,
    interruptedCalls: calls.rows.filter((r) => r.state === "interrupted")
      .length,
    pausedTasks: tasks.rows.length,
    keptQueuedTasks: kept.rows[0]?.n ?? 0,
    failedRuns: runs.rows.length,
    failedInputs: inputs.rows.length,
  });
}
