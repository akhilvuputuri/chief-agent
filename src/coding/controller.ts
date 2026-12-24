import { ToolValidationError } from "../tool-errors.js";
import { transaction } from "../db-transaction.js";
import { PiSessions } from "./pi-sessions.js";
import { z } from "zod";
import { reviewMetadata, completePlanDelivered } from "./review-proof.js";
import { CodingAutomation } from "./automation.js";
import { codingDiagnostics } from "./diagnostics.js";
import {
  modelPreferences,
  setModelPreference,
  assertEligibleModel,
  type CodingCatalog,
} from "./model-settings.js";
import { assertSquadCheckpoint } from "./squad-state.js";
import { codingDestination } from "./delivery-routing.js";
import {
  StatusMessageGone,
  fitStatus,
  inQuietHours,
  statusLine,
  type QuietHours,
  type StatusAnchor,
  type StatusLine,
} from "./notices.js";
import {
  CodingRequirements,
  requirementScope,
  startCard,
} from "./requirements.js";
import { CodingMergeApprovals } from "./merge-approvals.js";
import type { AgentGitHubTokens, AgentToken } from "./agent-github.js";
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { Database } from "../db.js";
import type { ModelAdapter, ModelMessage, ToolDefinition } from "../model.js";
import {
  codingAction,
  checkpoint,
  outcome,
  workerEvent,
  modelCallTimeoutMs,
  outputAllowance,
  BOX_SAVE_MS,
  type CodingAction,
  type CodingSettings,
  type Checkpoint,
  type Outcome,
} from "./schema.js";
import {
  AgentPublicationMismatch,
  artifactHash,
  canonicalJson,
  validateFiles,
  type RepositoryPublisher,
} from "./github.js";
import {
  SandboxAcknowledgementPending,
  WorkerRefused,
  type SandboxProvider,
  type SandboxRequest,
} from "./provider.js";
import { scrubTrace } from "../trace-scrub.js";
import { storable } from "../storable.js";
import { ownerProgress } from "./progress-text.js";
import { seal, open } from "../secret-box.js";
import { errorFields, opsLog } from "../ops-log.js";
import { ModelError } from "../model.js";
import Anthropic from "@anthropic-ai/sdk";
import { anthropicUsage } from "../anthropic.js";
import { geminiUsage } from "../gemini.js";
import {
  assembleStream,
  messagesRequest,
  piBetas,
  refusal,
  relayedError,
  upstreamFailureCode,
  type CodingAnthropic,
  type MessagesReply,
} from "./pi-messages.js";
import {
  assembleGenerateStream,
  generateRequest,
  geminiRefusal,
  geminiReport,
  GeminiUpstreamError,
  relayedGeminiError,
  type CodingGemini,
} from "./pi-gemini.js";
import { rejectionReason } from "./rejection-reason.js";
import { CodingModelFailure, type CodingFailureCode } from "./model-failure.js";
import { boxView } from "./box-sandbox.js";
import { runtimeMemory } from "./memory-schema.js";
import { shownCodingJob } from "../open-loops.js";

/**
 * Worker text (plans, findings, check output, summaries) is made storable: Postgres
 * refuses NUL and lone surrogates (journal 155). Code is published byte for byte, a
 * report document is bound to its hash, and review findings are compared with the exact
 * sealed reply, so any of these that is not storable text is refused, never changed.
 * Current Pi workers refuse such files and documents before sending them.
 */
function storableCheckpoint<T extends Checkpoint>(c: T, findings?: string): T {
  const document = c.piState?.reportDocument;
  const exact = {
    patch: c.patch,
    files: c.files,
    findings: findings ?? null,
    // Text the host compares with the document must not lose characters either.
    ...(document
      ? { document, plan: c.plan, reviewed: c.piState?.reviewed?.patch ?? null }
      : {}),
  };
  if (canonicalJson(storable(exact)) !== canonicalJson(exact))
    throw new Error("Exact content is not storable text");
  return storable(c);
}

const active = ["provisioning", "running"];
/**
 * Why the host paused an attempt. Only sandbox_stopped and heartbeat_lost are transient;
 * `lifetime`: a Pi box reached the end of its fixed lifetime, and the job continues in a new
 * box by itself while it has machine time left (journal 193).
 */
export type PauseCause = "sandbox_stopped" | "heartbeat_lost" | "lifetime";
const hash = (v: unknown) =>
  createHash("sha256").update(canonicalJson(v)).digest("hex");
/**
 * A Pi box's fixed lifetime: one attempt runs at most this long, inside the box task's
 * four-hour deadline, so no box outlives its job (journal 193). An infrastructure fact, not a
 * budget: when it ends, the job continues in a new box.
 */
const BOX_LIFETIME_MS = 10_800_000;
/** Machine time a Pi job may use from the owner's latest Start or resume (journal 193). */
const JOB_MACHINE_MS = 28_800_000;
/** What the owner is told, once, when a job stops at its eight hours of machine time. */
export const MACHINE_TIME_SPENT =
  "This job has used its eight hours of machine time; resume it to continue.";
/**
 * Revisions the host makes by itself. Every other revision of a started job is the owner's
 * (Start, resume, a reply to a stopped job), and restarts the job's machine time.
 */
const AUTOMATIC_REVISIONS = [
  "auto-retry:%",
  "continue-box:%",
  "mr-feedback:%",
  "rebase:%",
];
/**
 * What differs between the two protocols a Pi job's model call may use (Anthropic Messages,
 * journal 190; Google generateContent, journal 241). Everything else about a call (its place
 * in the job's queue, the claim, cancellation, the deadline and the record) is shared.
 */
type PiWire = {
  provider: "Anthropic" | "Gemini";
  /** The slug of the model that serves the call, when it may differ from the job's (a stand-in). */
  servedModel?: string;
  /** Recorded with the request, beside the model the job names. */
  recorded?: Record<string, unknown>;
  /** An error in the shape the worker's client reads. */
  refusal: (message: string, status?: number) => MessagesReply;
  /** Resolves with the provider's streamed reply; rejects on an error reply or no reply. */
  send: (signal: AbortSignal) => Promise<Response>;
  /** The provider's own error reply to relay, or undefined for a failure without one. */
  upstreamError: (
    error: unknown,
  ) =>
    | { reply: MessagesReply; code: CodingFailureCode; status: number }
    | undefined;
  /** Reads the host's copy of the stream into the provider's response and its priced usage. */
  assemble: (
    body: ReadableStream<Uint8Array>,
    onResponseId: (id: string) => void,
  ) => Promise<{
    message?: unknown;
    complete: boolean;
    failure?: CodingFailureCode;
    usage?: Record<string, unknown>;
  }>;
};
/** Pi model requests one job may have in flight or waiting (see `piCall`). */
const PI_QUEUE = 4;
/**
 * Progress-only coding notices (`e` a coding_events row, `j` its job), folded into the
 * status message: worker progress, automatic retry/rebase/feedback re-queues, the approved
 * candidate of the job's current attempt (its PR notice follows) and a PR rebuilt at an
 * already announced URL. Questions, approval cards, cancellations, pauses, failures and
 * outcomes are separate messages; so is any notice this list does not name.
 */
const STATUS_NOTICE = `(e.event_key NOT IN ('cancelled','status-message')
  AND NOT (e.payload ? 'requirements' OR e.payload ? 'merge' OR COALESCE(e.payload->>'question','')<>'')
  AND ((e.payload ? 'stage' AND e.payload ? 'key' AND NOT e.payload ? 'url')
    OR e.event_key LIKE 'auto-retry:%' OR e.event_key LIKE 'rebase:%' OR e.event_key LIKE 'mr-feedback:%'
    OR e.event_key LIKE 'continue-box:%'
    OR (e.event_key=j.attempt_id::text||':finished' AND j.result->>'kind'='candidate')
    OR (e.event_key LIKE '%:pr' AND EXISTS(SELECT 1 FROM coding_events p WHERE p.job_id=e.job_id AND p.id<>e.id
      AND p.event_key LIKE '%:pr' AND p.created_at<e.created_at AND p.payload->>'url'=e.payload->>'url'))))`;
/** Hours a job may wait before the model must state the owner's explicit request to restart it. */
const STALE_HOURS = 24;
/** Jobs a coding_resume or coding_reply can requeue (with a matching revision). */
const RESTARTABLE =
  "state IN ('plan_ready','awaiting_input','paused','failed') AND NOT publication_started AND cleanup IN ('none','complete') AND (lease IS NULL OR lease_until<now())";
/**
 * A Pi job's settings moved to the worker image new jobs use: the boxes accept it and it is the
 * reviewed one. That image's worker refuses the limits a Pi job carried before journal 193, and
 * Pi's own catalogue gives each Claude model's window (journal 190), so none is snapshotted.
 * Shared by coding_job_update's upgradeWorker and the host's move of a job whose image was
 * retired (journal 202), so both change a job the same way.
 */
function onCurrentWorker(
  settings: CodingSettings,
  image: string,
): CodingSettings {
  const next = { ...settings, image };
  delete next.limits;
  delete next.leaderModel;
  delete (next as { contextWindows?: unknown }).contextWindows;
  return next;
}
/** Owner-merge PRs stopped for the owner, which coding_resume returns to automation. */
const CONTINUABLE =
  "state='pr_ready' AND settings->>'prWorkflow'='owner_merge' AND stage IN ('manual_review','merge_declined') AND (lease IS NULL OR lease_until<now())";
/** Why coding_cancel left a job as it was, and what the owner can do instead. */
export function cancelRefusal(job: {
  state: string;
  stage?: string | null;
  pr_url?: string | null;
  merge_flow?: string | null;
}) {
  if (job.state === "pr_ready") {
    if (job.stage === "merged_on_github" || job.stage === "closed_on_github")
      return `Nothing to cancel: this job's PR (${job.pr_url}) was already ${job.stage === "merged_on_github" ? "merged" : "closed"} on GitHub, so the job is finished. It holds no worker and needs nothing from the owner.`;
    if (
      job.stage === "merging" ||
      job.stage === "release_pending" ||
      job.stage === "deployed"
    )
      return `Not cancelled: this job's PR is already ${job.stage === "merging" ? "merging" : "merged"} (stage ${job.stage}), so the job cannot be cancelled. Report its stage from coding_status; undoing a merged change needs a new job.`;
    const pr = job.pr_url ? ` (${job.pr_url})` : "";
    return `Not cancelled: this job already published a PR${pr}, so it stays pr_ready with that PR. Chief has no tool to close pull requests. Tell the owner it was not cancelled. ${
      job.stage === "merge_approved"
        ? "The owner already approved its merge, so Chief will merge it; to stop that, the owner closes the PR on GitHub now."
        : job.merge_flow === "owner_merge"
          ? "To abandon it, the owner closes the PR on GitHub; it never merges without the owner's tap on its Merge card."
          : "To abandon it, the owner closes the PR on GitHub; it is a draft PR that only the owner can merge there."
    } Once the PR is merged or closed on GitHub, Chief marks this job finished.`;
  }
  return `Not cancelled: the job is ${job.state}${job.stage ? ` (stage ${job.stage})` : ""}. Read coding_status and retry only if its state changed.`;
}
export type CodingJob = {
  id: string;
  user_id: string;
  revision: number;
  state: string;
  stage: string;
  base_sha: string;
  settings: CodingSettings;
  objective: string;
  context: string;
  mode: "plan" | "implement";
  checkpoint: ReturnType<typeof checkpoint.parse>;
  attempt_id: string;
  sandbox_id?: string;
  cleanup: string;
  result: Outcome;
  lease: string;
  attempt_deadline: Date;
  heartbeat_at: Date;
  used_models: number;
};

export class CodingController {
  readonly requirements: CodingRequirements;
  readonly merges: CodingMergeApprovals;
  private ticking = false;
  private delivering = false;
  /** The longest one attempt of the job runs: a Pi box's lifetime, a legacy job's allocation. */
  private attemptMs(job: CodingJob) {
    return job.settings.runtime === "pi"
      ? BOX_LIFETIME_MS
      : job.settings.limits!.ms;
  }
  /**
   * The machine time a Pi job used since the owner last asked it to work: the running time
   * of every box started for it since then, from the boxes' own records (journal 193). The
   * owner asks by a Start, a resume (of a stopped job or a stopped PR), a reply that restarts
   * a stopped job, a fix request on its PR, or a message kept while it published; GitHub
   * feedback from reviewers or CI does not.
   */
  private async machineMs(job: CodingJob) {
    const used = await this.db.query(
      `SELECT COALESCE(sum(b.running_ms + CASE WHEN b.running_since IS NULL THEN 0 ELSE GREATEST(0,(EXTRACT(EPOCH FROM ($2::timestamptz-b.running_since))*1000)::bigint) END),0)::bigint AS ms
       FROM boxes b WHERE b.subject='coding:'||$1::text
         AND b.created_at >= GREATEST(
           COALESCE((SELECT max(v.created_at) FROM coding_revisions v WHERE v.job_id::text=$1::text AND NOT (v.request_key LIKE ANY($3::text[]))),'-infinity'::timestamptz),
           COALESCE((SELECT max(e.created_at) FROM coding_events e WHERE e.job_id::text=$1::text AND (e.event_key LIKE 'owner-feedback:%' OR e.event_key LIKE 'continue:%' OR (e.event_key LIKE 'inbox:%' AND e.payload ? 'heldBy'))),'-infinity'::timestamptz))`,
      [job.id, this.clock(), AUTOMATIC_REVISIONS],
    );
    return Number(used.rows[0].ms);
  }
  /**
   * Whether a Pi job's machine time is spent: what is left is no more than the worker's save
   * margin, too little for a box to do anything and save it (journal 193). A box is not
   * started then; the job waits for the owner.
   */
  async machineSpent(job: CodingJob) {
    return (
      job.settings.runtime === "pi" &&
      JOB_MACHINE_MS - (await this.machineMs(job)) <= BOX_SAVE_MS
    );
  }
  /**
   * The host's own reading of a Pi attempt's end: its deadline is less than the worker's save
   * margin away (or past). The worker stops itself at that point, so a pause then is the box
   * reaching its lifetime; a pause before it (a crash, a lost heartbeat, a failure) is not.
   */
  private lifetimeReached(job: CodingJob) {
    return (
      job.settings.runtime === "pi" &&
      new Date(job.attempt_deadline).getTime() - BOX_SAVE_MS <=
        this.clock().getTime()
    );
  }
  private automation?: CodingAutomation;
  /** Resolves when a job's current Pi model call frees its slot. */
  /** The tail of each job's queue of Pi model calls: one call at a time, in arrival order. */
  private piSlots = new Map<string, Promise<void>>();
  /** How many requests each job has in flight or waiting for its slot. */
  private piQueued = new Map<string, number>();
  private inFlightModels = new Map<
    string,
    { jobId: string; controller: AbortController }
  >();
  private abortModels(jobId: string) {
    for (const entry of this.inFlightModels.values())
      if (entry.jobId === jobId) entry.controller.abort();
  }
  constructor(
    readonly db: Database,
    readonly settings: CodingSettings,
    private provider: SandboxProvider,
    private publisher: RepositoryPublisher,
    private authKey: string,
    readonly origin: string,
    private allowed: (user: string) => boolean,
    private models: (model: string) => ModelAdapter,
    private clock: () => Date = () => new Date(),
    private catalog?: CodingCatalog,
    private priceFilters = { input: 2, output: 10 },
    legacyAutomationEnabled = false,
    private agentGit?: {
      tokens: AgentGitHubTokens;
      author: { name: string; email: string };
    },
    /** Pi jobs call Claude through this direct Anthropic route (journal 190). */
    private anthropic?: CodingAnthropic,
    /** Pi jobs whose model Gemini serves call it through this route (journal 241). */
    private gemini?: CodingGemini,
  ) {
    this.requirements = new CodingRequirements(db, allowed, clock, (job) =>
      this.begin(job),
    );
    this.merges = new CodingMergeApprovals(db, allowed, clock);
    if (
      (settings.autoMerge || settings.prWorkflow || legacyAutomationEnabled) &&
      publisher.automation
    )
      this.automation = new CodingAutomation(
        db,
        publisher.automation(),
        allowed,
        (job) => this.hasReviewerProof(job),
        clock,
        (job) => this.requirements.approved(job),
        (job) => this.machineSpent(job),
      );
    if (!/^[a-f0-9]{64}$/i.test(authKey))
      throw new Error(
        "Coding authentication key must be 64 hexadecimal characters",
      );
    const url = new URL(origin);
    if (
      url.protocol !== "https:" ||
      url.origin !== origin ||
      url.username ||
      url.password
    )
      throw new Error("Coding origin must be an HTTPS origin");
  }
  /**
   * Pi approval (journal 192): the newest sealed review the host recorded for this exact
   * candidate, from a reviewer request whose round named the candidate's artifact hash, is an
   * APPROVE whose findings match the acknowledged review document, recorded after the owner's
   * latest message. An approval of an earlier candidate, one a later REQUEST_CHANGES of the
   * same candidate overrides, or one older than the owner's last word, is not proof. Nor is
   * one older than the job's latest rebase (journal 193): a rebase can leave the files and
   * patch, and so the artifact hash, as they were, on a new base the reviewer has not read.
   */
  private async hasPiReviewerProof(
    job: CodingJob,
    result: Outcome = job.result,
    db = this.db,
  ) {
    const document = result?.checkpoint?.piState?.reportDocument;
    if (
      document?.kind !== "review" ||
      document.verdict !== "APPROVE" ||
      document.detail !== result?.review?.findings
    )
      return false;
    const calls = (
      await db.query(
        "SELECT id,attempt_id,result_box,created_at > COALESCE((SELECT max(created_at) FROM coding_events WHERE job_id=$1 AND event_key LIKE 'inbox:%' AND payload->>'source' IN ('owner','ask','rebase') AND COALESCE(payload->>'heldBy','')<>$3::text),'-infinity'::timestamptz) AS after_owner FROM coding_model_calls WHERE job_id=$1 AND role='reviewer' AND state='complete' AND result_box IS NOT NULL AND input->>'candidate'=$2 AND COALESCE(input->>'purpose','agent')='agent' ORDER BY created_at DESC,id DESC",
        // The publication commit fixes which owner messages the approval covered: one kept
        // while this attempt was publishing (held by it) goes to the PR's feedback round
        // instead; every other owner message must be older than the approval (journal 192).
        [job.id, artifactHash(result.checkpoint), String(job.attempt_id)],
      )
    ).rows;
    for (const call of calls) {
      let report: any;
      try {
        // The sealed result is the message Anthropic returned (journal 190), or the response
        // Google returned (journal 241).
        const response = JSON.parse(
          open(
            this.resultKey(),
            call.result_box,
            // Sealed to the attempt that recorded it.
            this.resultScope({ ...job, attempt_id: call.attempt_id }, call.id),
          ),
        );
        report =
          response.content?.find(
            (b: any) =>
              b?.type === "tool_use" &&
              b.name === "report" &&
              b.input?.kind === "review",
          )?.input ?? geminiReport(response, "review");
      } catch {
        /* An unreadable journal entry is not approval. */
        continue;
      }
      if (!report) continue;
      // An approval given before the owner's latest message did not see it (journal 192).
      return (
        call.after_owner === true &&
        report.verdict === "APPROVE" &&
        report.detail === document.detail
      );
    }
    return false;
  }
  /**
   * At the owner's Start (journal 193): the base is main as it is now, so a Start a day after
   * the request still builds on current main. A Pi job runs on the worker image this host was
   * released with (it has not run yet), and that worker refuses the limits a job of stage D2
   * carried. If main cannot be read the Start is refused and the card still works.
   */
  private async begin(job: CodingJob) {
    const base = await this.publisher.resolve();
    if (!/^[a-f0-9]{40}$/.test(base))
      throw new Error("Repository base identity unavailable");
    const settings = { ...job.settings };
    if (
      settings.runtime === "pi" &&
      this.settings.runtime === "pi" &&
      this.settings.image
    ) {
      settings.image = this.settings.image;
      // That worker refuses both on a Pi job (journal 193).
      delete settings.limits;
      delete settings.leaderModel;
    }
    return { base, settings };
  }
  async logs(job: CodingJob, raw: unknown) {
    if (!this.allowed(job.user_id)) throw new Error("Owner unavailable");
    return codingDiagnostics(this.db, job.user_id, raw);
  }
  private async hasReviewerProof(job: CodingJob) {
    if (job.settings.runtime === "pi") return this.hasPiReviewerProof(job);
    const calls = (
      await this.db.query(
        "SELECT id,state,input,result_box FROM coding_model_calls WHERE job_id=$1 AND attempt_id=$2 AND role='reviewer' ORDER BY created_at DESC,id DESC LIMIT $3",
        [job.id, job.attempt_id, job.settings.limits!.models],
      )
    ).rows;
    const call = calls[0];
    if (call?.state !== "complete" || !call.result_box) return false;
    const handoff = reviewMetadata(call.input, job);
    if (
      !handoff ||
      !completePlanDelivered(
        calls
          .filter(
            (c) =>
              c.state === "complete" &&
              reviewMetadata(c.input, job) === handoff,
          )
          .map((c) => c.input),
        job.result.checkpoint.plan,
      )
    )
      return false;
    const response = JSON.parse(
      open(this.resultKey(), call.result_box, this.resultScope(job, call.id)),
    );
    return (
      response.message?.tool_calls?.some((c: any) => {
        if (c.function?.name !== "report") return false;
        try {
          const r = JSON.parse(c.function.arguments);
          return (
            r.kind === "APPROVE" && r.summary === job.result.review?.findings
          );
        } catch {
          return false;
        }
      }) ?? false
    );
  }
  async automationTick() {
    await this.automation?.tick();
  }
  token(jobId: string, attemptId: string) {
    return createHmac("sha256", Buffer.from(this.authKey, "hex"))
      .update(`${jobId}:${attemptId}`)
      .digest("hex");
  }
  private resultKey() {
    return createHmac("sha256", Buffer.from(this.authKey, "hex"))
      .update("coding:model-results:v1")
      .digest();
  }
  private resultScope(job: CodingJob, callId: string) {
    return `${job.user_id}:${job.id}:${job.attempt_id}:${callId}`;
  }
  private async foreground(user: string, run: string) {
    if (!this.allowed(user)) throw new Error("Coding owner unavailable");
    if (
      !(
        await this.db.query(
          "SELECT 1 FROM work_turns WHERE user_id=$1 AND run_id=$2 AND NOT background",
          [user, run],
        )
      ).rows.length
    )
      throw new ToolValidationError(
        "Coding changes require an authenticated foreground owner request",
      );
  }
  async status(user: string, id?: string) {
    if (!this.allowed(user)) throw new Error("Coding owner unavailable");
    const rows = (
      await this.db.query(
        `SELECT id,revision,objective,mode,state,stage,summary,question,base_sha,pr_url,head_sha,cleanup,publication_started,used_models,settings->'limits' AS limits,settings->>'leaderModel' AS leader_model,settings->>'model' AS coder_model,settings->>'reviewerModel' AS reviewer_model,settings->>'prWorkflow' AS merge_flow,updated_at,checkpoint->'runtimeMemory' AS runtime_memory,checkpoint->'squadState'->>'phase' AS runtime_phase,(SELECT max(created_at) FROM coding_events e WHERE e.job_id=coding_jobs.id AND e.payload->>'kind' IN ('squad_handoff','checkpoint')) AS checkpoint_at FROM coding_jobs WHERE user_id=$1 ${id ? "AND id=$2" : ""} ORDER BY created_at DESC LIMIT 20`,
        id ? [user, id] : [user],
      )
    ).rows;
    for (const row of rows) {
      const parsed = runtimeMemory.safeParse(row.runtime_memory);
      if (parsed.success) {
        const member =
          row.runtime_phase === "coding"
            ? "coder"
            : row.runtime_phase === "reviewing"
              ? "reviewer"
              : "leader";
        const memory = parsed.data[member];
        row.runtime = memory
          ? {
              member,
              checkpointAt: row.checkpoint_at,
              lastProgressAt: memory.lastProgressAt,
              workerModelCalls: memory.modelCalls,
              workerToolsUsed: memory.toolsUsed,
              compactions: memory.compactions,
              nudges: memory.nudges,
              resets: memory.resets,
              notebook: memory.notes,
              evidenceCount: memory.receipts.length,
              notice:
                "Worker-reported observations, not verified completion. used_models is the host-admitted shared counter; notebook claims do not satisfy checks or review.",
            }
          : { member, checkpointAt: row.checkpoint_at };
      }
      delete row.runtime_memory;
      delete row.runtime_phase;
      row.mergeFlow = row.merge_flow ?? "draft_only";
      delete row.merge_flow;
      Object.assign(row, shownCodingJob(row));
    }
    if (id && !rows.length) throw new Error("Coding job unavailable");
    if (!id) return rows;
    const job = rows[0];
    const stored = (
      await this.db.query(
        "SELECT checkpoint,attempt_id,sandbox_id FROM coding_jobs WHERE user_id=$1 AND id=$2",
        [user, id],
      )
    ).rows[0];
    // Only a `box:` attempt has a box view; a job on an older sandbox keeps its old output.
    const box = await boxView(this.db, stored.sandbox_id, user);
    const state = stored.checkpoint.squadState;
    const rejection = (
      await this.db.query(
        `SELECT payload,created_at FROM coding_events WHERE job_id=$1
         AND event_key LIKE $2 AND payload->>'kind'='worker_request_rejected'
         ORDER BY created_at DESC,id DESC LIMIT 1`,
        [id, `${stored.attempt_id}:request-rejected:%`],
      )
    ).rows[0];
    const modelProgress = (
      await this.db.query(
        `SELECT payload,created_at FROM coding_events WHERE job_id=$1 AND event_key LIKE $2 AND payload->>'kind'='model_progress' ORDER BY created_at DESC,id DESC LIMIT 1`,
        [id, `${stored.attempt_id}:model-progress:%`],
      )
    ).rows[0];
    return {
      ...job,
      ...(box ? { box } : {}),
      // A job that has not started has no plan; an empty field read as a plan still to come.
      ...(stored.checkpoint.plan ? { plan: stored.checkpoint.plan } : {}),
      ...(stored.checkpoint.piState?.reportDocument
        ? {
            reportDocument: {
              version: 1,
              hash: stored.checkpoint.piState.reportDocument.hash,
              kind: stored.checkpoint.piState.reportDocument.kind,
              characters:
                stored.checkpoint.piState.reportDocument.detail.length,
            },
          }
        : {}),
      ...(modelProgress
        ? {
            modelProgress: {
              ...modelProgress.payload,
              at: modelProgress.created_at,
            },
          }
        : {}),
      ...(rejection
        ? { lastFailure: { ...rejection.payload, at: rejection.created_at } }
        : {}),
      ...(state
        ? {
            squad: {
              phase: state.phase,
              candidateVersion: state.candidateVersion,
              candidateHash: state.candidateHash,
              toolsUsed: state.toolsUsed,
              member: state.handoff?.recipient,
              findings: state.findings,
              checks: state.checks.map(
                (c: { command: string; exitCode: number }) => ({
                  command: c.command,
                  exitCode: c.exitCode,
                }),
              ),
            },
          }
        : {}),
    };
  }
  /** Fixed host error categories only; never persist raw exceptions or request data. */
  async recordRejection(
    job: CodingJob,
    failure: {
      phase:
        | "assignment"
        | "heartbeat"
        | "progress"
        | "checkpoint"
        | "finish"
        | "model"
        | "logs";
      code:
        | "invalid_worker_payload"
        | "model_provider_failed"
        | "worker_request_rejected"
        | "model_context_limit"
        | CodingFailureCode;
      /** The status the worker got back: the host's own, or Anthropic's when relayed. */
      httpStatus: number;
      /** A fixed reason code for a generic rejection (src/coding/rejection-reason.ts). */
      reason?: string;
      elapsedMs?: number;
      callId?: string;
      timeoutKind?: "first_output" | "idle" | "total";
      responseId?: string;
      finishReason?: "length" | "content_filter";
      providerStatus?: number;
      providerFailure?: "empty" | "malformed" | "refusal";
      refusalCategory?: string;
    },
  ) {
    opsLog("coding.request_rejected", "warn", {
      taskId: job.id,
      phase: failure.phase,
      errorCode: failure.code,
      httpStatus: failure.httpStatus,
      ...(failure.reason ? { reason: failure.reason } : {}),
    });
    const recorded = await this.db.query(
      `INSERT INTO coding_events(job_id,event_key,payload,delivery)
       SELECT id,$3,$4::jsonb,'suppressed' FROM coding_jobs
       WHERE id=$1 AND attempt_id=$2
       AND (state IN ('provisioning','running') OR ($5='finish' AND state!='queued')) RETURNING id`,
      [
        job.id,
        job.attempt_id,
        `${job.attempt_id}:request-rejected:${randomUUID()}`,
        JSON.stringify(
          storable({ kind: "worker_request_rejected", ...failure }),
        ),
        failure.phase,
      ],
    );
    return recorded.rows.length === 1;
  }
  async call(user: string, run: string, raw: CodingAction) {
    const a = codingAction.parse(raw);
    if (a.operation === "coding_status") return this.status(user, a.id);
    await this.foreground(user, run);
    if (a.operation === "coding_model_set") {
      this.assertDirectPiModels(
        {
          runtime: this.settings.runtime,
          model: a.model,
          reviewerModel: a.model,
        },
        "No setting was changed.",
      );
      if (!this.catalog) throw new Error("Coding model catalog unavailable");
      return setModelPreference(
        this.db,
        user,
        this.settings,
        a.role,
        a.model,
        this.catalog,
        this.priceFilters.input,
        this.priceFilters.output,
      );
    }
    if (a.operation === "coding_job_update") return this.updateJob(user, a);
    if (a.operation === "coding_models") {
      const preferences = await modelPreferences(this.db, user, this.settings);
      return {
        preferences,
        appliesTo: "new jobs only",
        bounded: true,
        notice:
          "The catalog shows up to 100 eligible models; setting an exact ID validates the full live catalog. Existing jobs keep their models unless changed with coding_job_update.",
        ...(a.list
          ? {
              models: ((await this.catalog?.()) ?? [])
                .filter(
                  (m) =>
                    m.tools &&
                    Number.isFinite(m.inputPrice) &&
                    Number.isFinite(m.outputPrice) &&
                    m.inputPrice >= 0 &&
                    m.outputPrice >= 0 &&
                    m.inputPrice <= this.priceFilters.input &&
                    m.outputPrice <= this.priceFilters.output,
                )
                .slice(0, 100),
            }
          : {}),
      };
    }
    if (a.operation === "coding_start") {
      if (!this.settings.image)
        throw new Error("Coding runtime image is not configured");
      const fingerprint = hash({
        objective: a.objective,
        context: a.context,
      });
      const prior = (
        await this.db.query(
          "SELECT id,request_hash FROM coding_jobs WHERE user_id=$1 AND request_key=$2",
          [user, a.requestKey],
        )
      ).rows[0];
      if (prior) {
        if (prior.request_hash !== fingerprint)
          throw new ToolValidationError(
            "Coding request key already belongs to a different request",
          );
        return this.status(user, prior.id);
      }
      const base = await this.publisher.resolve();
      if (!/^[a-f0-9]{40}$/.test(base))
        throw new Error("Repository base identity unavailable");
      const preferred = await modelPreferences(this.db, user, this.settings);
      // The owner chooses the coder and reviewer; the legacy squad's planner follows its
      // profile (journal 193).
      const selected = {
        ...this.settings,
        model: preferred.coder,
        reviewerModel: preferred.reviewer,
      };
      this.assertDirectPiModels(selected, "No job was started.");
      // Agent publication is snapshotted only when the separate agent App is configured.
      if (selected.agentGit && !this.agentGit) delete selected.agentGit;
      const id = randomUUID();
      // The job waits for the owner's Start (journal 191): no box, no model and no tick work
      // until then. Its first Start card is written in the same statement.
      const waiting = {
        id,
        objective: a.objective,
        context: a.context,
        revision: 1,
        checkpoint: { plan: "", patch: "", summary: "", files: [] },
      } as unknown as CodingJob;
      const made = await this.db.query(
        `WITH made AS (
        INSERT INTO coding_jobs(id,user_id,request_key,request_hash,origin_run,thread_id,objective,context,mode,state,stage,summary,checkpoint,base_sha,settings)
        SELECT $1,$2,$3,$4,$5,(SELECT (metadata->>'threadId')::bigint FROM conversation_inputs WHERE user_id=$2 AND run_id=$5 ORDER BY ordinal LIMIT 1),$6,$7,'plan','plan_ready','awaiting_start','Waiting for the owner to tap Start',$8::jsonb,$9,$10::jsonb
        ON CONFLICT(user_id,request_key) DO NOTHING RETURNING id
      ), revised AS (
        INSERT INTO coding_revisions(job_id,revision,request_key,message,mode) SELECT id,1,$3,$6,'plan' FROM made RETURNING job_id
      ) INSERT INTO coding_events(job_id,event_key,payload) SELECT job_id,'requirements:1:start',$11::jsonb FROM revised RETURNING job_id`,
        [
          id,
          user,
          a.requestKey,
          fingerprint,
          run,
          a.objective,
          a.context,
          JSON.stringify(waiting.checkpoint),
          base,
          JSON.stringify(selected),
          JSON.stringify(startCard(waiting)),
        ],
      );
      if (!made.rows.length) {
        const duplicate = (
          await this.db.query(
            "SELECT id,request_hash FROM coding_jobs WHERE user_id=$1 AND request_key=$2",
            [user, a.requestKey],
          )
        ).rows[0];
        if (duplicate.request_hash !== fingerprint)
          throw new ToolValidationError("Coding request key conflict");
        return this.status(user, duplicate.id);
      }
      return this.status(user, id);
    }
    if (a.operation === "coding_cancel") {
      // Its PR may already be gone on GitHub, which finishes the job. A failed read changes nothing.
      const parked = (
        await this.db.query(
          "SELECT * FROM coding_jobs WHERE id=$1 AND user_id=$2 AND state='pr_ready'",
          [a.id, user],
        )
      ).rows[0] as (CodingJob & { summary: string }) | undefined;
      // A stop after Chief's own merge is about the release, so closing the PR cannot help.
      const ownMerge =
        parked && ["manual_review", "merge_declined"].includes(parked.stage)
          ? (
              await this.db.query(
                "SELECT payload->>'mergeSha' AS sha FROM coding_events WHERE job_id=$1 AND event_key LIKE 'automation:%' AND payload ? 'mergeSha' LIMIT 1",
                [a.id],
              )
            ).rows[0]?.sha
          : undefined;
      if (ownMerge)
        throw new ToolValidationError(
          `Not cancelled: this job's PR already merged as ${ownMerge} (${parked!.summary}), so there is nothing to cancel or close. Explain the reason; the release must be inspected separately.`,
        );
      if (
        parked &&
        (await this.automation?.settleOutside(parked).catch((error) => {
          opsLog("coding.parked_check_failed", "warn", {
            ref: a.id,
            ...errorFields(error),
          });
          return false;
        }))
      )
        return this.status(user, a.id);
      // Only a running attempt needs its sandbox cleaned up. A paused job's cleanup is
      // already settled, and reopening it would occupy the one-active-worker slot.
      const publishing = (
        await this.db.query(
          "SELECT 1 FROM coding_jobs WHERE id=$1 AND user_id=$2 AND state='publishing' AND publication_started",
          [a.id, user],
        )
      ).rows.length;
      if (publishing)
        throw new ToolValidationError(
          "PR publication is in flight or uncertain; inspect its result before cancelling",
        );
      await this.db.query(
        `WITH changed AS (UPDATE coding_jobs SET state='cancelled',summary='Cancelled by the owner',cleanup=CASE WHEN attempt_id IS NOT NULL AND state IN ('provisioning','running','publishing') THEN 'pending' ELSE cleanup END,updated_at=now() WHERE id=$1 AND user_id=$2 AND state!='cancelled' AND (state!='pr_ready' OR (settings->>'autoMerge'='true' AND stage NOT IN ('merging','release_pending','deployed','merged_on_github','closed_on_github'))) AND NOT (state='publishing' AND publication_started) RETURNING id)
        INSERT INTO coding_events(job_id,event_key,payload) SELECT id,'cancelled',jsonb_build_object('summary','Coding job cancelled; its coding box is cleaned up separately.') FROM changed ON CONFLICT DO NOTHING`,
        [a.id, user],
      );
      const current = (
        await this.db.query(
          "SELECT state,stage,pr_url,publication_started,settings->>'prWorkflow' AS merge_flow FROM coding_jobs WHERE id=$1 AND user_id=$2",
          [a.id, user],
        )
      ).rows[0];
      if (current?.state === "publishing" && current.publication_started)
        throw new ToolValidationError(
          "PR publication is in flight or uncertain; inspect its result before cancelling",
        );
      if (current?.state === "cancelled") this.abortModels(a.id);
      // Nothing changed: say why, so the job is never reported as cancelled while it is not.
      else if (current) throw new ToolValidationError(cancelRefusal(current));
      return this.status(user, a.id);
    }
    const job = (
      await this.db.query(
        "SELECT * FROM coding_jobs WHERE id=$1 AND user_id=$2",
        [a.id, user],
      )
    ).rows[0];
    if (!job) throw new Error("Coding job unavailable");
    if (
      a.operation === "coding_reply" &&
      job.state === "pr_ready" &&
      job.settings.prWorkflow === "owner_merge"
    )
      return this.requestPrChanges(user, job, a);
    // After Start a Pi job's messages go into its inbox (journal 192); the request and its
    // approval stay as they are.
    if (
      a.operation === "coding_reply" &&
      job.mode === "implement" &&
      job.settings.runtime === "pi" &&
      job.state !== "pr_ready"
    )
      return this.followUp(user, job, a);
    // Nothing to change means nothing to resume; a message continues the job (journal 192).
    if (a.operation === "coding_resume" && job.stage === "no_change")
      throw new ToolValidationError(
        "This job ended because the coder found nothing to change, so there is nothing to resume. Relay its summary; if the owner wants more, send their message with coding_reply and the job continues with it.",
      );
    if (
      a.operation === "coding_resume" &&
      job.state === "plan_ready" &&
      job.mode === "plan"
    ) {
      if (job.revision !== a.baseRevision)
        throw new ToolValidationError("Coding revision changed");
      return this.requirements.request(job, a.requestKey);
    }
    // Owner asks to continue a parked owner-merge PR: return it to the automation, which
    // re-runs every merge gate. Real holds re-park with their reason.
    // A retried identical continue request is answered from its record, whatever the stage is now.
    if (
      a.operation === "coding_resume" &&
      job.state === "pr_ready" &&
      (
        await this.db.query(
          "SELECT 1 FROM coding_events WHERE job_id=$1 AND event_key=$2",
          [job.id, `continue:${a.requestKey}`],
        )
      ).rows.length
    )
      return this.status(user, a.id);
    if (
      a.operation === "coding_resume" &&
      job.state === "pr_ready" &&
      job.settings.prWorkflow === "owner_merge" &&
      (job.stage === "manual_review" || job.stage === "merge_declined")
    ) {
      if (job.revision !== a.baseRevision)
        throw new ToolValidationError(
          "Coding revision changed; read coding_status and retry with the current revision",
        );
      const automation = (
        await this.db.query(
          "SELECT payload FROM coding_events WHERE job_id=$1 AND event_key=$2",
          [job.id, `automation:${job.revision}`],
        )
      ).rows[0]?.payload;
      // A PR that already merged needs its release inspected, not another pass through the gates.
      if (automation?.mergeSha)
        throw new ToolValidationError(
          `This job's PR already merged as ${automation.mergeSha} (${job.summary}); it cannot continue. Explain the reason; the release must be inspected separately.`,
        );
      await this.assertFreshOrConfirmed(job, a, CONTINUABLE);
      const released = await this.db.query(
        `WITH changed AS (UPDATE coding_jobs SET stage='awaiting_ci',summary='Owner asked to continue; re-checking the PR',updated_at=now() WHERE id=$1 AND user_id=$2 AND state='pr_ready' AND stage=$3 AND revision=$4 AND (lease IS NULL OR lease_until<now()) RETURNING id),
        -- The waits and any run of failed reads restart now, so an old stop time does not re-park the job on its first check.
        waits AS (UPDATE coding_events SET payload=jsonb_set(payload,'{waitingSince}',to_jsonb($6::text)) - 'failing' WHERE job_id IN (SELECT id FROM changed) AND event_key='automation:'||$4::int RETURNING job_id)
        INSERT INTO coding_events(job_id,event_key,payload,delivery) SELECT id,$5,jsonb_build_object('summary','Owner asked to continue; the PR returns to automatic checks and the Merge card.','previousStage',$3::text),'suppressed' FROM changed RETURNING job_id`,
        [
          job.id,
          user,
          job.stage,
          job.revision,
          `continue:${a.requestKey}`,
          this.clock().toISOString(),
        ],
      );
      if (!released.rows.length)
        throw new ToolValidationError(
          "The job changed or is being processed right now; read coding_status and retry",
        );
      return this.status(user, a.id);
    }
    const prior = (
      await this.db.query(
        "SELECT revision,message,mode FROM coding_revisions WHERE job_id=$1 AND request_key=$2",
        [a.id, a.requestKey],
      )
    ).rows[0];
    const message =
      a.operation === "coding_reply" ? a.message : "Explicit resume";
    if (prior) {
      if (prior.revision !== a.baseRevision + 1 || prior.message !== message)
        throw new ToolValidationError("Coding revision request key conflict");
      return this.status(user, a.id);
    }
    await this.assertFreshOrConfirmed(job, a, RESTARTABLE);
    // A message from the owner is appended to the request, and the job waits for a new Start
    // card: the old card's scope no longer matches, so it cannot start the changed request.
    // Before Start for a Pi job (after Start it goes to the inbox above, journal 192); the
    // legacy runtimes still return a stopped job to a Start card (journal 191).
    // A started Pi job never comes back here, so no session or review state needs dropping:
    // the job has no piState before Start, and after Start the request never changes.
    const followUp =
      a.operation === "coding_reply"
        ? ({
            ...job,
            revision: job.revision + 1,
            context: `${job.context}\nOwner follow-up: ${message}`,
          } as CodingJob)
        : undefined;
    const changed = followUp
      ? await this.db.query(
          `WITH changed AS (
      UPDATE coding_jobs SET revision=revision+1,mode='plan',context=$5,state='plan_ready',stage='awaiting_start',summary='Waiting for the owner to tap Start',question='',result=NULL,attempt_id=NULL,sandbox_id=NULL,heartbeat_at=NULL,attempt_deadline=NULL,used_models=0,model_busy=false,publication_started=false,lease=NULL,lease_until=NULL,updated_at=now()
      WHERE id=$1 AND user_id=$2 AND revision=$3 AND context=$8 AND checkpoint=$9::jsonb AND ${RESTARTABLE} RETURNING id,revision,mode
    ), revised AS (
      INSERT INTO coding_revisions(job_id,revision,request_key,message,mode) SELECT id,revision,$6,$4,mode FROM changed RETURNING job_id
    ) INSERT INTO coding_events(job_id,event_key,payload) SELECT job_id,'requirements:'||($3::int+1)||':'||$6,$7::jsonb FROM revised RETURNING job_id`,
          [
            a.id,
            user,
            a.baseRevision,
            message,
            followUp.context,
            a.requestKey,
            JSON.stringify(startCard(followUp)),
            job.context,
            JSON.stringify(job.checkpoint),
          ],
        )
      : await this.db.query(
          `WITH changed AS (
      UPDATE coding_jobs SET revision=revision+1,state='queued',stage='queued',question='',result=NULL,attempt_id=NULL,sandbox_id=NULL,heartbeat_at=NULL,attempt_deadline=NULL,used_models=0,model_busy=false,publication_started=false,lease=NULL,lease_until=NULL,updated_at=now()
      WHERE id=$1 AND user_id=$2 AND revision=$3 AND state!='plan_ready' AND mode='implement' AND ${RESTARTABLE} RETURNING id,revision,mode
    ) INSERT INTO coding_revisions(job_id,revision,request_key,message,mode) SELECT id,revision,$5,$4,mode FROM changed RETURNING job_id`,
          [a.id, user, a.baseRevision, message, a.requestKey],
        );
    if (!changed.rows.length)
      // Nothing was written: a precondition, not an uncertain action, so the turn can continue.
      throw new ToolValidationError(
        job.state !== "pr_ready"
          ? "Coding scope changed, job is active, or sandbox cleanup is pending; inspect status before revising"
          : job.stage === "merged_on_github" || job.stage === "closed_on_github"
            ? `This job is finished: ${job.summary} Start a new job for further work.`
            : job.settings.prWorkflow === "owner_merge" &&
                (job.stage === "manual_review" ||
                  job.stage === "merge_declined")
              ? `This job's PR stopped for owner attention (${job.summary}). If the owner asks to continue, use coding_resume on this job: it re-runs the merge checks; holds that still apply (such as operator steps) come back with their reason.`
              : job.stage === "manual_review" || job.stage === "merge_declined"
                ? `This job's PR stopped for owner attention (${job.summary}). It will not continue automatically and Chief cannot merge it in this state; explain the reason, then the owner can act on GitHub or start a new job.`
                : job.settings.prWorkflow === "owner_merge"
                  ? "This job already has a PR and continues on its own: Chief handles MR feedback, runs review and CI again, then sends the owner a Merge / Keep open card. Main moving does not change it; a merge conflict is rebased onto main and reviewed again. Nothing to resume or revise; report its stage from coding_status."
                  : job.settings.autoMerge
                    ? "This job already has a PR and continues through its automatic merge workflow; report its stage from coding_status."
                    : "This job already has a draft PR; it predates the owner-merge workflow, so it can only be merged on GitHub or replaced by a new job.",
      );
    return this.status(user, a.id);
  }
  /**
   * The owner changes who carries out a stopped job, or how long it may run. The requirements
   * are untouched, so their approval stands. A Pi session continues under the new model: Pi
   * switches models inside a session as shipped (journal 192).
   */
  private async updateJob(
    user: string,
    a: Extract<CodingAction, { operation: "coding_job_update" }>,
  ) {
    const job = (
      await this.db.query(
        "SELECT * FROM coding_jobs WHERE id=$1 AND user_id=$2",
        [a.id, user],
      )
    ).rows[0] as CodingJob | undefined;
    if (!job) throw new Error("Coding job unavailable");
    const key = `settings:${a.requestKey}`;
    const request = hash(a);
    const prior = (
      await this.db.query(
        "SELECT payload FROM coding_events WHERE job_id=$1 AND event_key=$2",
        [job.id, key],
      )
    ).rows[0];
    if (prior) {
      if (prior.payload.request !== request)
        throw new ToolValidationError("Coding update request key conflict");
      return this.status(user, a.id);
    }
    if (job.revision !== a.baseRevision)
      throw new ToolValidationError(
        "Coding revision changed; read coding_status and retry with the current revision",
      );
    if (
      a.upgradeWorker &&
      (job.settings.runtime !== "pi" ||
        this.settings.runtime !== "pi" ||
        !this.settings.image)
    )
      throw new ToolValidationError("Only a Pi coding job can change worker");
    const models = {
      ...job.settings,
      ...(a.coderModel ? { model: a.coderModel } : {}),
      ...(a.reviewerModel ? { reviewerModel: a.reviewerModel } : {}),
    };
    // Only to the image new jobs use (checked above to exist on a Pi host).
    const next = a.upgradeWorker
      ? onCurrentWorker(models, this.settings.image!)
      : models;
    const changes = [
      ["Coder", job.settings.model, next.model],
      ["Reviewer", job.settings.reviewerModel, next.reviewerModel],
      ["Worker image", job.settings.image.slice(-12), next.image.slice(-12)],
    ].filter(([, from, to]) => from !== to);
    if (!changes.length)
      throw new ToolValidationError("The job already has these settings");
    for (const model of [a.coderModel, a.reviewerModel]) {
      if (!model) continue;
      if (!this.catalog) throw new Error("Coding model catalog unavailable");
      await assertEligibleModel(
        model,
        this.catalog,
        this.priceFilters.input,
        this.priceFilters.output,
      );
    }
    this.assertDirectPiModels(next, "The job was not changed.");
    // Pi's own catalogue gives each Claude model's window (journal 190); none is snapshotted.
    delete (next as { contextWindows?: unknown }).contextWindows;
    const checkpoint = job.checkpoint;
    const approved =
      job.mode === "implement" && (await this.requirements.approved(job));
    // A job waiting for Start shows its models on the Start card, so a model change replaces
    // the card: the revision moves on, and the card the owner saw can no longer start it.
    const waiting = job.state === "plan_ready" && job.mode === "plan";
    const recard =
      waiting &&
      (next.model !== job.settings.model ||
        next.reviewerModel !== job.settings.reviewerModel);
    const updated = await this.db.query(
      `WITH changed AS (
        UPDATE coding_jobs SET settings=$4::jsonb,checkpoint=$5::jsonb,revision=revision+CASE WHEN $10::boolean THEN 1 ELSE 0 END
        WHERE id=$1 AND user_id=$2 AND revision=$3 AND ${RESTARTABLE} AND settings=$6::jsonb AND checkpoint=$7::jsonb RETURNING id,revision
      ), revised AS (
        INSERT INTO coding_revisions(job_id,revision,request_key,message,mode)
        SELECT id,revision,$8::text,'Owner changed the models before Start','plan' FROM changed WHERE $10::boolean RETURNING job_id
      ), card AS (
        INSERT INTO coding_events(job_id,event_key,payload)
        SELECT id,'requirements:'||revision||':'||$8::text,$11::jsonb FROM changed WHERE $10::boolean RETURNING job_id
      ) INSERT INTO coding_events(job_id,event_key,payload)
        SELECT id,$8::text,$9::jsonb FROM changed RETURNING job_id`,
      [
        job.id,
        user,
        job.revision,
        JSON.stringify(next),
        JSON.stringify(checkpoint),
        JSON.stringify(job.settings),
        JSON.stringify(job.checkpoint),
        key,
        JSON.stringify({
          kind: "settings_change",
          request,
          changes: changes.map(([field, from, to]) => ({ field, from, to })),
          summary: `Job settings changed at your request. ${changes
            .map(([field, from, to]) => `${field}: ${from} → ${to}`)
            .join(
              "; ",
            )}.${approved ? " Your Start of the request still stands." : ""}${
            waiting
              ? recard
                ? " A new Start card follows; tap Start on it to begin."
                : " The job still waits for you to tap Start."
              : " The job stays stopped until you resume it."
          }`,
        }),
        recard,
        JSON.stringify(
          startCard({ ...job, revision: job.revision + 1, checkpoint }),
        ),
      ],
    );
    if (!updated.rows.length)
      throw new ToolValidationError(
        "Only a stopped job with no pending cleanup or publication can change; inspect status",
      );
    opsLog("coding.settings_changed", "info", { ref: job.id });
    return this.status(user, a.id);
  }
  /**
   * An owner message after Start (journal 192) becomes one inbox item for the coder. It never
   * changes the approved request, so the Start stands and no new card is needed. A running
   * job gets it at the coder's next turn boundary; a stopped one (a question, a pause, a
   * failure) is queued again with its work and sessions, and the message is the first thing
   * its coder reads. An answer to the job's question is labelled as that answer.
   */
  private async followUp(
    user: string,
    job: CodingJob & { question?: string },
    a: Extract<CodingAction, { operation: "coding_reply" }>,
  ) {
    const key = `inbox:reply:${a.requestKey}`;
    const prior = (
      await this.db.query(
        "SELECT payload FROM coding_events WHERE job_id=$1 AND event_key=$2",
        [job.id, key],
      )
    ).rows[0];
    if (prior) {
      if (prior.payload.text !== a.message)
        throw new ToolValidationError("Coding revision request key conflict");
      return this.status(user, job.id);
    }
    if (job.revision !== a.baseRevision)
      throw new ToolValidationError(
        "Coding revision changed; read coding_status and retry with the current revision",
      );
    const asked = job.state === "awaiting_input" && !!job.question;
    const payload = JSON.stringify({
      kind: "inbox",
      source: asked ? "ask" : "owner",
      text: a.message,
      ...(asked ? { question: job.question } : {}),
      // An answer goes to the session that asked.
      ...(asked && job.result?.askedBy === "reviewer"
        ? { to: "reviewer" }
        : {}),
    });
    if (
      ["queued", "provisioning", "running", "publishing"].includes(job.state)
    ) {
      // Under the job's row lock, which `finish` also takes: the message lands before the
      // candidate check and holds it back, or the job is already publishing (journal 192).
      const added = await transaction(this.db, async (db) => {
        const now = (
          await db.query(
            "SELECT state,stage,revision,attempt_id FROM coding_jobs WHERE id=$1 AND user_id=$2 FOR UPDATE",
            [job.id, user],
          )
        ).rows[0];
        // Once publication is committed, the change being pushed is final; the message is kept
        // for after it: the next attempt gets it if the push fails, and the PR's feedback
        // round once the PR is open (journal 192).
        if (now?.stage === "publishing" || now?.state === "publishing") {
          // Marked as held by the attempt whose publication was committed: that approval does
          // not cover it, a later attempt's must (journal 192). Not a timestamp comparison.
          await db.query(
            "INSERT INTO coding_events(job_id,event_key,payload,delivery,created_at) VALUES($1,$2,$3::jsonb || jsonb_build_object('heldBy',$4::text),'suppressed',clock_timestamp()) ON CONFLICT DO NOTHING",
            [job.id, key, payload, now.attempt_id],
          );
          return "held";
        }
        if (
          !now ||
          now.revision !== job.revision ||
          !["queued", "provisioning", "running"].includes(now.state)
        )
          return now?.state as string | undefined;
        // Stamped when written under the row lock, not when the transaction began, so its
        // order against a reviewer call (claimed under the same lock) is the real one.
        await db.query(
          "INSERT INTO coding_events(job_id,event_key,payload,delivery,created_at) VALUES($1,$2,$3::jsonb,'suppressed',clock_timestamp()) ON CONFLICT DO NOTHING",
          [job.id, key, payload],
        );
        return "added";
      });
      if (added === "added") return this.status(user, job.id);
      if (added === "held")
        return {
          ...(await this.status(user, job.id)),
          note:
            job.settings.prWorkflow === "owner_merge"
              ? "The job's change is being published right now, so this message was kept and is applied after publication: in a follow-up round on the PR once it is open, or when the job continues if publishing does not complete."
              : "The job's change is being published right now, so this message was kept; it is applied when the job continues.",
        };
    } else if (["awaiting_input", "paused", "failed"].includes(job.state)) {
      await this.assertFreshOrConfirmed(job, a, RESTARTABLE);
      const continued = await this.db.query(
        `WITH changed AS (
        UPDATE coding_jobs SET revision=revision+1,state='queued',stage='queued',summary='The owner replied; the job continues',question='',result=NULL,attempt_id=NULL,sandbox_id=NULL,heartbeat_at=NULL,attempt_deadline=NULL,used_models=0,model_busy=false,publication_started=false,lease=NULL,lease_until=NULL,updated_at=now()
        WHERE id=$1 AND user_id=$2 AND revision=$3 AND mode='implement' AND state IN ('awaiting_input','paused','failed') AND ${RESTARTABLE} RETURNING id,revision,mode
      ), revised AS (
        INSERT INTO coding_revisions(job_id,revision,request_key,message,mode) SELECT id,revision,$4,$5,mode FROM changed RETURNING job_id
      ) INSERT INTO coding_events(job_id,event_key,payload,delivery) SELECT job_id,$6,$7::jsonb,'suppressed' FROM revised RETURNING job_id`,
        [job.id, user, job.revision, a.requestKey, a.message, key, payload],
      );
      if (continued.rows.length) return this.status(user, job.id);
    }
    throw new ToolValidationError(
      job.state === "publishing"
        ? "The job's change is being published right now; send the message again once its PR is open, and it reaches the coder on that PR."
        : job.state === "cancelled"
          ? "This job was cancelled; start a new coding job."
          : "The job changed or is being processed right now, or its sandbox cleanup is pending; read coding_status and retry.",
    );
  }
  /**
   * The owner asks for changes to an open owner-merge PR. The request joins the PR's next
   * review-feedback round, so the coder fixes it on the same PR within the approved scope,
   * and the PR returns to review, CI and the Merge card. A merged or finished PR
   * cannot change.
   */
  private async requestPrChanges(
    user: string,
    job: CodingJob,
    a: Extract<CodingAction, { operation: "coding_reply" }>,
  ) {
    const key = `owner-feedback:${a.requestKey}`;
    const prior = (
      await this.db.query(
        "SELECT payload FROM coding_events WHERE job_id=$1 AND event_key=$2",
        [job.id, key],
      )
    ).rows[0];
    if (prior) {
      if (prior.payload.text !== a.message)
        throw new ToolValidationError("Coding revision request key conflict");
      return this.status(user, job.id);
    }
    const parked = [
      "awaiting_merge_approval",
      "merge_approved",
      "manual_review",
      "merge_declined",
    ];
    const open = ["pr_ready", "readying", "awaiting_ci", ...parked];
    if (!open.includes(job.stage))
      throw new ToolValidationError(
        `This job's PR is ${job.stage.replaceAll("_", " ")} and can no longer change. Start a new coding job for further changes.`,
      );
    if (job.revision !== a.baseRevision)
      throw new ToolValidationError(
        "Coding revision changed; read coding_status and retry with the current revision",
      );
    // Every request is delivered whole in the next feedback round, however many rounds the
    // PR has had (journal 193); the job's machine time is the only bound.
    if (parked.includes(job.stage))
      await this.assertFreshOrConfirmed(
        job,
        a,
        `state='pr_ready' AND stage=ANY(ARRAY['${parked.join("','")}'])`,
      );
    const merged = (
      await this.db.query(
        "SELECT 1 FROM coding_events WHERE job_id=$1 AND event_key LIKE 'automation:%' AND payload ? 'mergeSha' LIMIT 1",
        [job.id],
      )
    ).rows.length;
    if (merged)
      throw new ToolValidationError(
        "This job's PR already merged, so it cannot change. Start a new coding job for further changes.",
      );
    const recorded = await this.db.query(
      `WITH changed AS (
        UPDATE coding_jobs SET stage=CASE WHEN stage=ANY($5::text[]) THEN 'awaiting_ci' ELSE stage END,
          summary=CASE WHEN stage=ANY($5::text[]) THEN 'The owner asked for changes; the coder will fix them on this PR, then review and CI run again' ELSE summary END,
          updated_at=now()
        WHERE id=$1 AND user_id=$2 AND state='pr_ready' AND revision=$3 AND stage=$4 AND (lease IS NULL OR lease_until<now()) RETURNING id
      ), waits AS (
        UPDATE coding_events SET payload=jsonb_set(payload,'{waitingSince}',to_jsonb($8::text)) - 'failing'
        WHERE job_id IN (SELECT id FROM changed) AND event_key='automation:'||$3::int AND $4=ANY($5::text[]) RETURNING job_id
      ) INSERT INTO coding_events(job_id,event_key,payload,delivery)
        SELECT id,$6,jsonb_build_object('kind','owner_feedback','text',$7::text,'revision',$3::int),'suppressed' FROM changed RETURNING job_id`,
      [
        job.id,
        user,
        job.revision,
        job.stage,
        parked,
        key,
        a.message,
        this.clock().toISOString(),
      ],
    );
    if (!recorded.rows.length)
      throw new ToolValidationError(
        "The job changed or is being processed right now; read coding_status and retry",
      );
    return this.status(user, job.id);
  }
  /**
   * Work that has waited more than a day restarts only on the owner's explicit request in
   * the current conversation (20 October: a three-day-old parked job was resumed while
   * answering an unrelated question, and held the worker slot until the owner cancelled
   * it). The model states that request with confirmStale. The host's own transient retry
   * (autoRetryOnce) does not come through here. Only a job the following update could
   * restart (`restartable`, at the caller's revision) is gated, so any other job gets the
   * update's own precondition reason instead of a misleading request for confirmation.
   */
  private async assertFreshOrConfirmed(
    job: CodingJob,
    a: { operation: string; baseRevision: number; confirmStale?: boolean },
    restartable: string,
  ) {
    if (a.confirmStale === true) return;
    const waiting = (
      await this.db.query(
        `SELECT updated_at FROM coding_jobs WHERE id=$1 AND revision=$2 AND ${restartable} AND updated_at < now() - interval '${STALE_HOURS} hours'`,
        [job.id, a.baseRevision],
      )
    ).rows[0];
    if (!waiting) return;
    const since = new Date(waiting.updated_at).toISOString().slice(0, 10);
    throw new ToolValidationError(
      `Nothing changed: this coding job has been waiting since ${since}, more than ${STALE_HOURS} hours, so ${a.operation} needs the owner's explicit request to restart it. Ask the owner whether to resume this specific job. Repeat the call with confirmStale: true only if the owner explicitly asked, in this conversation, to resume or answer this job.`,
    );
  }
  async authenticate(
    id: string,
    token: string,
    includeFinished = false,
  ): Promise<CodingJob> {
    if (!/^[a-f0-9]{64}$/.test(token))
      throw new WorkerRefused("Invalid worker capability");
    const job = (
      await this.db.query("SELECT * FROM coding_jobs WHERE id=$1", [id])
    ).rows[0] as CodingJob | undefined;
    if (!job?.attempt_id || !this.allowed(job.user_id))
      throw new WorkerRefused("Invalid worker capability");
    const expected = this.token(id, job.attempt_id);
    if (
      !timingSafeEqual(Buffer.from(token), Buffer.from(expected)) ||
      (!includeFinished &&
        (!active.includes(job.state) ||
          new Date(job.attempt_deadline).getTime() <= this.clock().getTime()))
    )
      throw new WorkerRefused("Invalid worker capability");
    // Nothing runs before the owner's Start, and a build needs the owner's approval of the
    // exact request (journal 191).
    if (job.mode !== "implement" || !(await this.requirements.approved(job)))
      throw new WorkerRefused("The owner has not started this request");
    if (!job.sandbox_id && (!includeFinished || active.includes(job.state))) {
      if (job.state === "provisioning")
        throw new SandboxAcknowledgementPending();
      throw new WorkerRefused("Invalid worker capability");
    }
    return job;
  }
  /**
   * The route a Pi job's model is called through, and the provider's own id for it: Anthropic
   * when the model is called there, else Gemini (its own mapping or its stand-in). A job never
   * moves between the two inside a call or a session (journal 241).
   */
  private piRoute(model: string) {
    const anthropic = this.anthropic?.route(model);
    if (anthropic) return { provider: "anthropic" as const, ...anthropic };
    const gemini = this.gemini?.route(model);
    return gemini ? { provider: "gemini" as const, ...gemini } : undefined;
  }
  /** Pi jobs call their models directly (journals 190 and 241): refuse a model with no route. */
  private assertDirectPiModels(
    settings: Pick<CodingSettings, "runtime" | "model" | "reviewerModel">,
    outcome: string,
  ) {
    if (settings.runtime !== "pi") return;
    for (const model of new Set([settings.model, settings.reviewerModel]))
      if (!this.piRoute(model))
        throw new ToolValidationError(
          `Coding jobs call their models directly at Anthropic or Gemini, and ${model} is not a model Chief calls directly (config/model-policy.json lists them, such as anthropic/claude-opus-5.6, anthropic/claude-sonnet-5.6 and google/gemini-4-neon). ${outcome}`,
        );
  }
  private agentTokens = new Map<string, AgentToken>();
  /** Issues the attempt's single-repository agent token; never for plans, other jobs or unapproved work. */
  async githubToken(job: CodingJob) {
    if (
      !this.agentGit ||
      !job.settings.agentGit ||
      job.mode !== "implement" ||
      job.state !== "running" ||
      !this.allowed(job.user_id) ||
      !(await this.requirements.approved(job)) ||
      new Date(job.attempt_deadline).getTime() <= this.clock().getTime() ||
      // The box uses the token only to push and open the PR, so it gets one only after the
      // host committed this attempt's publication (journal 192); cloning and fetching the
      // base need no credential.
      job.stage !== "publishing" ||
      !(
        await this.db.query(
          "SELECT 1 FROM coding_events WHERE job_id=$1 AND event_key=$2",
          [job.id, `${job.attempt_id}:publish-approved`],
        )
      ).rows.length
    )
      throw new Error("Agent GitHub access unavailable for this attempt");
    const cached = this.agentTokens.get(job.attempt_id);
    if (
      cached &&
      Date.parse(cached.expiresAt) - this.clock().getTime() > 600000
    )
      return cached;
    const issued = await this.agentGit.tokens.issue();
    this.agentTokens.set(job.attempt_id, issued);
    opsLog("coding.agent_token_issued", "info", { taskId: job.id });
    return issued;
  }
  private async revokeAgentToken(attempt: string | null | undefined) {
    const issued = attempt ? this.agentTokens.get(attempt) : undefined;
    if (!issued || !attempt) return;
    this.agentTokens.delete(attempt);
    await this.agentGit?.tokens.revoke(issued.token);
  }
  async assignment(job: CodingJob) {
    // Workers strictly validate settings: native model ids travel beside them and host-only workflow stays home.
    const {
      contextWindows: _unused,
      prWorkflow: _hostOnly,
      autoRetryTransientOnce: _hostRetry,
      agentGit,
      ...settings
    } = job.settings;
    return {
      protocolVersion: 1,
      ...(job.settings.squad || job.settings.runtime === "pi"
        ? { attemptId: job.attempt_id }
        : {}),
      id: job.id,
      revision: job.revision,
      objective: job.objective,
      context: job.context,
      mode: job.mode,
      baseSha: job.base_sha,
      settings,
      ...(job.settings.runtime === "pi"
        ? {
            nativeModels: Object.fromEntries(
              [job.settings.model, job.settings.reviewerModel].flatMap(
                (model) => {
                  const route = this.piRoute(model);
                  return route ? [[model, route.nativeModel]] : [];
                },
              ),
            ),
          }
        : {}),
      ...(agentGit && this.agentGit && job.mode === "implement"
        ? {
            agentGit: {
              repository: job.settings.repository,
              branch: `chief/coding-${job.id}`,
              author: this.agentGit.author,
            },
          }
        : {}),
      checkpoint: job.checkpoint,
      deadline: new Date(job.attempt_deadline).toISOString(),
      // When the worker stops by itself to save, measured on the host's clock so the two
      // never disagree about it (journal 193).
      ...(job.settings.runtime === "pi"
        ? {
            stopInMs: Math.max(
              0,
              new Date(job.attempt_deadline).getTime() -
                BOX_SAVE_MS -
                this.clock().getTime(),
            ),
          }
        : {}),
      usedModels: job.used_models,
      ...(job.settings.runtime === "pi"
        ? { inbox: await this.inbox(job) }
        : {}),
    };
  }
  /**
   * The job's inbox (journal 192): every message for the coder after Start, oldest first, or
   * only those the checkpoint does not list as delivered.
   */
  async inbox(job: CodingJob, undeliveredIn?: Checkpoint, db = this.db) {
    const delivered = new Set(undeliveredIn?.piState?.delivered ?? []);
    return (
      await db.query(
        "SELECT id,payload FROM coding_events WHERE job_id=$1 AND event_key LIKE 'inbox:%' ORDER BY created_at,COALESCE((payload->>'seq')::int,0),id",
        [job.id],
      )
    ).rows
      .filter((r: { id: string }) => !undeliveredIn || !delivered.has(r.id))
      .map((r: { id: string; payload: any }) => ({
        id: r.id,
        source: r.payload.source,
        text: r.payload.text,
        ...(typeof r.payload.question === "string"
          ? { question: r.payload.question }
          : {}),
        ...(Number.isSafeInteger(r.payload.choice)
          ? { choice: r.payload.choice }
          : {}),
        ...(r.payload.to === "reviewer" ? { to: "reviewer" } : {}),
        // A rebase: the base the job's saved work is on (journal 193).
        ...(r.payload.source === "rebase" ? { from: r.payload.from } : {}),
      }));
  }
  piSessionAppend(job: CodingJob, raw: unknown) {
    return new PiSessions(this.db, this.resultKey()).append(job, raw);
  }
  piSessionRead(job: CodingJob, scope: string, offset: number) {
    return new PiSessions(this.db, this.resultKey()).read(job, scope, offset);
  }
  async heartbeat(job: CodingJob) {
    const feedback = (
      await this.db.query(
        "SELECT payload FROM coding_events WHERE job_id=$1 AND event_key=$2",
        [job.id, `feedback:${job.revision}`],
      )
    ).rows[0]?.payload;
    // A Pi attempt lasts the box's lifetime, or what is left of the job's machine time if that
    // is less (journal 193); a legacy attempt keeps its allocation.
    const attemptMs =
      job.settings.runtime === "pi"
        ? job.state === "provisioning"
          ? Math.max(
              0,
              Math.min(
                BOX_LIFETIME_MS,
                JOB_MACHINE_MS - (await this.machineMs(job)),
              ),
            )
          : 0
        : Math.min(
            feedback?.remainingMs ?? this.attemptMs(job),
            this.attemptMs(job),
          );
    const update = await this.db.query(
      "UPDATE coding_jobs SET heartbeat_at=$3,attempt_deadline=CASE WHEN state='provisioning' THEN $3::timestamptz + ($4::bigint * interval '1 millisecond') ELSE attempt_deadline END,state='running',updated_at=now() WHERE id=$1 AND attempt_id=$2 AND state IN ('provisioning','running') RETURNING id",
      [job.id, job.attempt_id, this.clock(), attemptMs],
    );
    if (!update.rows.length) throw new Error("Worker attempt superseded");
    // New messages for the coder ride on the heartbeat (journal 192).
    return job.settings.runtime === "pi"
      ? { accepted: true, inbox: await this.inbox(job, job.checkpoint) }
      : { accepted: true };
  }
  async progress(job: CodingJob, raw: unknown) {
    const reported = storable(workerEvent.parse(raw));
    // Stored and shown in owner-facing words; deterministic, so a retry still matches.
    const e = { ...reported, summary: ownerProgress(reported.summary) };
    const prior = (
      await this.db.query(
        "SELECT payload FROM coding_events WHERE job_id=$1 AND event_key=$2",
        [job.id, `${job.attempt_id}:${e.key}`],
      )
    ).rows[0];
    if (prior) {
      // A record stored before the owner wording existed holds the raw report.
      if (
        hash(prior.payload) !== hash(e) &&
        hash(prior.payload) !== hash(reported)
      )
        throw new Error("Progress key conflict");
      return { accepted: true };
    }
    const update = await this.db.query(
      `WITH changed AS (UPDATE coding_jobs SET stage=CASE WHEN stage='publishing' THEN stage ELSE $3 END,summary=CASE WHEN stage='publishing' THEN summary ELSE $4 END WHERE id=$1 AND attempt_id=$2 AND state IN ('provisioning','running') RETURNING id)
      INSERT INTO coding_events(job_id,event_key,payload) SELECT id,$5,$6::jsonb FROM changed ON CONFLICT DO NOTHING RETURNING id`,
      [
        job.id,
        job.attempt_id,
        e.stage,
        e.summary,
        `${job.attempt_id}:${e.key}`,
        JSON.stringify(e),
      ],
    );
    return { accepted: !!update.rows.length };
  }
  private validateReportCheckpoint(job: CodingJob, c: Checkpoint) {
    if (job.settings.runtime !== "pi" && c.piState)
      throw new Error("Pi report state requires the Pi runtime");
    if (
      c.piState?.phase === "review" &&
      (job.mode !== "implement" || !c.files.length)
    )
      throw new Error("A review needs the started Pi candidate");
  }
  /**
   * Work a Pi box saves or publishes is against the job's base and says so (journal 193):
   * after a conflict the stored work is still on the old base until the box rebases it, and
   * whole files from the old base published onto main would undo main's changes to them. A
   * candidate is always checked; any other checkpoint only when it changes the stored one, so
   * a box that stops before it rebased can still hand back the work as it was.
   */
  private assertOnBase(job: CodingJob, c: Checkpoint, candidate = false) {
    if (job.settings.runtime !== "pi") return;
    if (
      (candidate || canonicalJson(c) !== canonicalJson(job.checkpoint)) &&
      c.piState?.base !== job.base_sha
    )
      throw new Error("The saved work must be on the job's base commit");
  }
  /** Delivery only grows, and names this job's own inbox (journal 192). */
  private async assertDelivery(job: CodingJob, c: Checkpoint) {
    if (job.settings.runtime !== "pi") return;
    this.assertOnBase(job, c);
    const before = job.checkpoint.piState?.delivered ?? [];
    const now = c.piState?.delivered ?? [];
    const inbox = new Set((await this.inbox(job)).map((i) => i.id));
    if (
      before.some((id) => !now.includes(id)) ||
      now.some((id) => !inbox.has(id))
    )
      throw new Error("Inbox delivery must name this job's own messages");
  }
  async save(job: CodingJob, raw: unknown) {
    // After the publication commit the checkpoint is final (journal 192).
    if (job.stage === "publishing")
      throw new Error("The candidate is committed for publication");
    const c = storableCheckpoint(checkpoint.parse(raw));
    this.validateReportCheckpoint(job, c);
    if (
      job.mode === "implement" &&
      (c.plan !== job.checkpoint.plan ||
        !(await this.requirements.approved(job)))
    )
      throw new Error(
        "The started request is immutable; a change needs a new Start first",
      );
    validateFiles(c.files);
    if (
      job.settings.runtime === "pi" &&
      (!c.piState || c.squadState || c.runtimeMemory)
    )
      throw new Error("Pi checkpoint state is invalid");
    await this.assertDelivery(job, c);
    assertSquadCheckpoint(job, c);
    if (canonicalJson(c) === canonicalJson(job.checkpoint))
      return { saved: true };
    const update = await this.db.query(
      `WITH changed AS (UPDATE coding_jobs SET checkpoint=$3::jsonb,updated_at=now() WHERE id=$1 AND attempt_id=$2 AND state IN ('provisioning','running') AND checkpoint=$4::jsonb RETURNING id)
      INSERT INTO coding_events(job_id,event_key,payload,delivery) SELECT id,$5,$6::jsonb,'suppressed' FROM changed ON CONFLICT DO NOTHING RETURNING id`,
      [
        job.id,
        job.attempt_id,
        JSON.stringify(c),
        JSON.stringify(job.checkpoint),
        c.squadState
          ? `squad:${job.attempt_id}:${c.squadState.sequence}`
          : `checkpoint:${randomUUID()}`,
        JSON.stringify(
          c.squadState
            ? { kind: "squad_handoff", state: c.squadState }
            : { kind: "checkpoint" },
        ),
      ],
    );
    if (!update.rows.length) throw new Error("Worker attempt superseded");
    return { saved: true };
  }
  /**
   * The commit point for publishing a Pi candidate (journal 192), before the worker pushes
   * anything: under the job's row lock, every inbox item has reached its session and the
   * host's record shows an approval of this exact candidate newer than the owner's last
   * message. The job's stage becomes `publishing`, so a later follow-up is told the change is
   * being published; `finish` then records the result.
   */
  async approvePublication(job: CodingJob, raw: unknown) {
    const r = outcome.parse(raw);
    if (job.settings.runtime !== "pi" || r.kind !== "candidate")
      throw new Error("Only a Pi candidate is approved for publication");
    const c = storableCheckpoint(r.checkpoint, r.review?.findings);
    const hashNow = artifactHash(c);
    const reported = c.piState?.reportDocument;
    if (
      r.review?.verdict !== "APPROVE" ||
      r.review.model !== job.settings.reviewerModel ||
      r.review.patchHash !== hashNow ||
      !c.files.length ||
      reported?.kind !== "review" ||
      reported.verdict !== "APPROVE" ||
      reported.detail !== r.review.findings ||
      c.plan !== job.checkpoint.plan ||
      !(await this.requirements.approved(job))
    )
      throw new Error(
        "Candidate needs an independent review of the exact artifact",
      );
    validateFiles(c.files);
    this.assertOnBase(job, c, true);
    await this.assertDelivery(job, c);
    if (new Date(job.attempt_deadline).getTime() <= this.clock().getTime())
      throw new Error("Worker allocation expired");
    const key = `${job.attempt_id}:publish-approved`;
    return transaction(this.db, async (db) => {
      await db.query("SELECT 1 FROM coding_jobs WHERE id=$1 FOR UPDATE", [
        job.id,
      ]);
      const prior = (
        await db.query(
          "SELECT payload->>'hash' AS hash FROM coding_events WHERE job_id=$1 AND event_key=$2",
          [job.id, key],
        )
      ).rows[0]?.hash;
      if (prior) {
        if (prior !== hashNow)
          throw new Error(
            "Another candidate was already approved for publication",
          );
        return { accepted: true };
      }
      const waiting = await this.inbox(job, c, db);
      if (waiting.length) return { accepted: false, inbox: waiting };
      if (!(await this.hasPiReviewerProof(job, { ...r, checkpoint: c }, db)))
        throw new Error("No sealed reviewer approval of this exact candidate");
      const committed = await db.query(
        `WITH changed AS (UPDATE coding_jobs SET stage='publishing',summary='Publishing the reviewed change',checkpoint=$3::jsonb,updated_at=now() WHERE id=$1 AND attempt_id=$2 AND state IN ('provisioning','running') AND checkpoint=$4::jsonb RETURNING id)
        INSERT INTO coding_events(job_id,event_key,payload,delivery) SELECT id,$5,$6::jsonb,'suppressed' FROM changed RETURNING id`,
        [
          job.id,
          job.attempt_id,
          JSON.stringify(c),
          JSON.stringify(job.checkpoint),
          key,
          JSON.stringify({ kind: "publish_approved", hash: hashNow }),
        ],
      );
      if (!committed.rows.length) throw new Error("Worker attempt superseded");
      return { accepted: true };
    });
  }
  async finish(job: CodingJob, raw: unknown) {
    const parsed = outcome.parse(raw);
    const r = storable({
      ...parsed,
      checkpoint: storableCheckpoint(
        parsed.checkpoint,
        parsed.review?.findings,
      ),
    });
    this.validateReportCheckpoint(job, r.checkpoint);
    if (
      job.settings.runtime !== "pi" &&
      (r.review?.findings.length ?? 0) > 8000
    )
      throw new Error("Legacy review findings exceed the supported bound");
    validateFiles(r.checkpoint.files);
    const reported = r.checkpoint.piState?.reportDocument;
    if (
      r.kind === "candidate" &&
      reported &&
      (reported.kind !== "review" ||
        reported.verdict !== "APPROVE" ||
        reported.detail !== r.review?.findings)
    )
      throw new Error(
        "Candidate verdict must match the acknowledged complete review document",
      );
    if (job.settings.squad && r.kind === "candidate") {
      const state = r.checkpoint.squadState;
      if (
        !state ||
        state.phase !== "approved" ||
        canonicalJson(r.checkpoint) !== canonicalJson(job.checkpoint) ||
        canonicalJson(r.checks) !== canonicalJson(state.checks) ||
        canonicalJson(r.review) !== canonicalJson(state.review)
      )
        throw new Error(
          "Squad completion needs its latest acknowledged approved artifact",
        );
    }
    if (
      job.mode === "implement" &&
      (r.checkpoint.plan !== job.checkpoint.plan ||
        !(await this.requirements.approved(job)))
    )
      throw new Error("Implementation needs the exact approved requirements");
    if (!active.includes(job.state)) {
      if (job.result && hash(job.result) === hash(r)) return { accepted: true };
      throw new Error("Worker attempt superseded");
    }
    if (new Date(job.attempt_deadline).getTime() <= this.clock().getTime())
      throw new Error("Worker allocation expired");
    // A Pi coder runs the tests itself and GitHub CI checks the PR (journal 192); the legacy
    // runtimes still hand over the sandbox's check receipts.
    if (
      r.kind === "candidate" &&
      (r.review?.verdict !== "APPROVE" ||
        r.review.model !== job.settings.reviewerModel ||
        r.review.patchHash !== artifactHash(r.checkpoint) ||
        !r.checkpoint.files.length ||
        !!r.published !== !!(job.settings.agentGit && this.agentGit) ||
        (job.settings.runtime !== "pi" &&
          ["kite run check", "kite run build", "kite run format:check"].some(
            (cmd) =>
              !r.checks.some((c) => c.command === cmd && c.exitCode === 0),
          )))
    )
      throw new Error(
        job.settings.runtime === "pi"
          ? "Candidate needs an independent review of the exact artifact"
          : "Candidate needs passing checks and review of the exact artifact",
      );
    const pi = job.settings.runtime === "pi";
    if (pi && r.kind === "candidate")
      this.assertOnBase(job, r.checkpoint, true);
    if (pi) await this.assertDelivery(job, r.checkpoint);
    if (r.kind === "no_change" && (!pi || r.checkpoint.files.length))
      throw new Error("Only a Pi job with no change can finish without one");
    // `no_change`: the coder found nothing to change. The job stops with its summary and can
    // continue on another owner message.
    const state =
      r.kind === "candidate"
        ? "publishing"
        : r.kind === "no_change"
          ? "paused"
          : r.kind;
    const stage = r.kind === "no_change" ? "no_change" : state;
    // A Pi worker that stops by itself near the deadline saved its work for the next box
    // (journal 193): the owner is not told of a pause, and the tick continues the job.
    const lifetime = pi && r.kind === "paused" && this.lifetimeReached(job);
    // A job that already has a PR keeps it as it was.
    if (r.kind === "no_change" && (job as { pr_url?: string }).pr_url)
      r.summary =
        `${r.summary} The pull request is still open and unchanged.`.slice(
          0,
          4000,
        );
    // One transaction that locks the job: a follow-up either lands before this check and
    // holds the candidate back, or finds the job publishing and is told so (journal 192).
    const written = await transaction(this.db, async (db) => {
      await db.query("SELECT 1 FROM coding_jobs WHERE id=$1 FOR UPDATE", [
        job.id,
      ]);
      // A Pi candidate was committed for publication by `approvePublication`, under this lock,
      // before anything was pushed; a follow-up since then was told so (journal 192).
      if (r.kind === "candidate" && pi) {
        const approved = (
          await db.query(
            "SELECT payload->>'hash' AS hash FROM coding_events WHERE job_id=$1 AND event_key=$2",
            [job.id, `${job.attempt_id}:publish-approved`],
          )
        ).rows[0]?.hash;
        // The checkpoint stored at the commit, exactly: its delivered list included.
        if (
          approved !== artifactHash(r.checkpoint) ||
          canonicalJson(r.checkpoint) !== canonicalJson(job.checkpoint)
        )
          throw new Error(
            "Publication of this candidate was not approved first",
          );
      }
      // A question to the owner or "nothing to change" waits until the session has every
      // message, so an owner's "also do X" is read before the job stops (journal 192).
      if (pi && (r.kind === "no_change" || r.kind === "awaiting_input")) {
        const waiting = await this.inbox(job, r.checkpoint, db);
        if (waiting.length) return { accepted: false, inbox: waiting };
      }
      // The host's own record must show an approval of this exact candidate (journal 192).
      if (
        r.kind === "candidate" &&
        pi &&
        !(await this.hasPiReviewerProof(job, r, db))
      )
        throw new Error("No sealed reviewer approval of this exact candidate");
      return db.query(
        `WITH changed AS (UPDATE coding_jobs SET state=$3,stage=$11,summary=$4,question=$5,checkpoint=$6::jsonb,result=$7::jsonb,cleanup='pending',model_busy=false,updated_at=now() WHERE id=$1 AND attempt_id=$2 AND state IN ('provisioning','running') AND checkpoint=$10::jsonb RETURNING id)
      INSERT INTO coding_events(job_id,event_key,payload,delivery) SELECT id,$8,jsonb_build_object('summary',$4::text,'question',$5::text) || $9::jsonb,CASE WHEN $12::boolean THEN 'suppressed' ELSE 'pending' END FROM changed ON CONFLICT DO NOTHING RETURNING id`,
        [
          job.id,
          job.attempt_id,
          state,
          r.summary,
          r.question,
          JSON.stringify(r.checkpoint),
          JSON.stringify(r),
          `${job.attempt_id}:finished`,
          JSON.stringify({
            ...(r.options?.length ? { options: r.options } : {}),
            ...(lifetime ? { cause: "lifetime" } : {}),
          }),
          JSON.stringify(job.checkpoint),
          stage,
          lifetime,
        ],
      );
    });
    if ("accepted" in written) return written;
    const update = written;
    if (!update.rows.length) throw new Error("Worker attempt superseded");
    // The attempt is over: its agent token no longer has a purpose.
    await this.revokeAgentToken(job.attempt_id);
    return { accepted: true };
  }
  /**
   * One Pi model call (journal 190): the request goes to Anthropic as Pi built it, apart from
   * the model, effort and output cap this job decides, and Anthropic's stream comes back to
   * the worker unchanged. The host keeps its own copy of the stream to record the call.
   */
  async piMessages(
    job: CodingJob,
    role: "coder" | "reviewer",
    raw: unknown,
    request: {
      betas?: string | string[];
      version?: string | string[];
      purpose?: string | string[];
      /** A reviewer request: the artifact hash its round is about, carried out of band. */
      candidate?: string | string[];
      /** Aborts when the worker's connection closes. */
      signal: AbortSignal;
    },
  ): Promise<MessagesReply> {
    const refuse = (error: unknown) => this.piRefuse(job, error, refusal);
    const selected =
      role === "reviewer" ? job.settings.reviewerModel : job.settings.model;
    let body: Record<string, unknown>;
    let betas: string[];
    let route: NonNullable<ReturnType<CodingAnthropic["route"]>>;
    let purpose: "agent" | "compaction" | "cache_warm" | undefined;
    try {
      if (job.settings.runtime !== "pi")
        throw new Error("Native Pi endpoint requires a Pi job");
      const direct = this.anthropic?.route(selected);
      if (!direct)
        throw new Error("Pi coding model has no direct Anthropic route");
      route = direct;
      if (
        request.purpose !== undefined &&
        request.purpose !== "agent" &&
        request.purpose !== "compaction" &&
        request.purpose !== "cache_warm"
      )
        throw new Error("Invalid model request purpose");
      purpose = request.purpose;
      betas = piBetas(request.betas);
      body = messagesRequest(raw, {
        model: route.nativeModel,
        effort: job.settings.effort,
        maxTokens: outputAllowance(job.settings, role),
      });
    } catch (error) {
      return refuse(error);
    }
    // The request apart from its output cap: Pi's cache warmer replays the previous request
    // exactly with a one-token cap, so a warm call must have the shape of the role's previous
    // recorded call in this attempt, and nothing else can pass as one (journal 192).
    const { max_tokens: _cap, ...uncapped } = body;
    const shape = createHash("sha256")
      .update(canonicalJson(uncapped))
      .digest("hex");
    // Pi's cache warming replays a request with a one-token output cap. A refused warm call
    // is no failure of the job, so it is not recorded as a rejection (journal 192), but it is
    // logged with its reason, so a measurement can tell a warm that was refused from one that
    // was never sent (journal 243).
    const refuseWarm = (message: string, reason: string) => {
      opsLog("coding.cache_warm_refused", "info", {
        taskId: job.id,
        reason,
        kind: role,
      });
      return refusal(message);
    };
    if (
      purpose === "cache_warm" &&
      (raw as { max_tokens?: unknown })?.max_tokens !== 1
    )
      return refuseWarm(
        "A cache-warming request has a one-token output cap",
        "warm_output_cap",
      );
    if (purpose === "cache_warm") {
      const previous = (
        await this.db.query(
          "SELECT input->>'shape' AS shape FROM coding_model_calls WHERE job_id=$1 AND attempt_id=$2 AND role=$3 AND COALESCE(input->>'purpose','agent')<>'cache_warm' ORDER BY created_at DESC,id DESC LIMIT 1",
          [job.id, job.attempt_id, role],
        )
      ).rows[0]?.shape;
      if (previous !== shape)
        return refuseWarm(
          "A cache-warming request must replay the role's previous request",
          previous === undefined ? "warm_no_previous_call" : "warm_not_replay",
        );
    }
    const version = Array.isArray(request.version)
      ? request.version[0]
      : request.version;
    const prices = route.prices;
    return this.piCall(job, role, {
      selected,
      body,
      purpose,
      candidate: request.candidate,
      signal: request.signal,
      wire: {
        provider: "Anthropic",
        recorded: { shape },
        refusal,
        send: (signal) =>
          this.anthropic!.send(
            body,
            {
              betas,
              ...(version && /^\d{4}-\d{2}-\d{2}$/.test(version)
                ? { version }
                : {}),
            },
            signal,
          ),
        upstreamError: (error) =>
          error instanceof Anthropic.APIError &&
          !(error instanceof Anthropic.APIConnectionError) &&
          typeof error.status === "number"
            ? {
                reply: relayedError(error),
                code: upstreamFailureCode(error.status, error.type),
                status: error.status,
              }
            : undefined,
        assemble: async (stream, onResponseId) => {
          const { message, complete, error } = await assembleStream(
            stream,
            (event) => {
              if (event.type === "message_start" && event.message.id)
                onResponseId(event.message.id);
            },
          );
          const apiError =
            error instanceof Anthropic.APIError ? error : undefined;
          return {
            message,
            complete,
            ...(apiError
              ? { failure: upstreamFailureCode(apiError.status, apiError.type) }
              : {}),
            ...(message?.usage
              ? { usage: anthropicUsage(message, prices) }
              : {}),
          };
        },
      },
    });
  }
  /**
   * One Pi model call to Gemini (journal 241): the request goes to Google as Pi built it,
   * apart from the thinking level and output cap this job decides, and Google's stream comes
   * back to the worker unchanged. The URL names the model, which must be the one the role's
   * route serves; a model Anthropic serves is called on the Messages route, never here.
   */
  async piGenerate(
    job: CodingJob,
    role: "coder" | "reviewer",
    raw: unknown,
    request: {
      /** The model id in the request's URL. */
      model: string;
      purpose?: string | string[];
      /** A reviewer request: the artifact hash its round is about, carried out of band. */
      candidate?: string | string[];
      /** Aborts when the worker's connection closes. */
      signal: AbortSignal;
    },
  ): Promise<MessagesReply> {
    const selected =
      role === "reviewer" ? job.settings.reviewerModel : job.settings.model;
    let body: Record<string, unknown>;
    let route: NonNullable<ReturnType<CodingGemini["route"]>>;
    let purpose: "agent" | "compaction" | undefined;
    try {
      if (job.settings.runtime !== "pi")
        throw new Error("Native Pi endpoint requires a Pi job");
      const direct = this.anthropic?.route(selected)
        ? undefined
        : this.gemini?.route(selected);
      if (!direct) throw new Error("Pi coding model has no Gemini route");
      route = direct;
      if (request.model !== route.nativeModel)
        throw new Error("Model is not the job's pinned role selection");
      // Pi warms no cache for a Gemini model, so there is no cache-warming purpose here.
      if (
        request.purpose !== undefined &&
        request.purpose !== "agent" &&
        request.purpose !== "compaction"
      )
        throw new Error("Invalid model request purpose");
      purpose = request.purpose;
      body = generateRequest(raw, {
        effort: job.settings.effort,
        maxTokens: outputAllowance(job.settings, role),
      });
    } catch (error) {
      return this.piRefuse(job, error, geminiRefusal);
    }
    const { nativeModel, servedModel, prices } = route;
    return this.piCall(job, role, {
      selected,
      body,
      purpose,
      candidate: request.candidate,
      signal: request.signal,
      wire: {
        provider: "Gemini",
        servedModel,
        // The request body does not name the model (the URL does), so the record does.
        recorded: { nativeModel, servedModel },
        refusal: geminiRefusal,
        send: async (signal) => {
          const response = await this.gemini!.send(nativeModel, body, signal);
          if (!response.ok)
            throw new GeminiUpstreamError(
              response.status,
              await response.text().catch(() => ""),
              response.headers.get("retry-after") ?? undefined,
            );
          return response;
        },
        upstreamError: (error) =>
          error instanceof GeminiUpstreamError
            ? {
                reply: relayedGeminiError(error),
                code: upstreamFailureCode(error.status, undefined),
                status: error.status,
              }
            : undefined,
        assemble: async (stream, onResponseId) => {
          const { response, complete, error } = await assembleGenerateStream(
            stream,
            onResponseId,
          );
          return {
            message: response,
            complete,
            ...(error
              ? { failure: upstreamFailureCode(error.status, undefined) }
              : {}),
            ...(response?.usageMetadata
              ? { usage: geminiUsage(response.usageMetadata, prices) }
              : {}),
          };
        },
      },
    });
  }
  /** Records a refused Pi model request and answers it in the shape the worker's client reads. */
  private async piRefuse(
    job: CodingJob,
    error: unknown,
    refusal: PiWire["refusal"],
  ) {
    await this.recordRejection(job, {
      phase: "model",
      code: "worker_request_rejected",
      httpStatus: 400,
      reason: rejectionReason(error),
    }).catch(() => false);
    return refusal(
      error instanceof Error
        ? error.message
        : "Coding request rejected; inspect job state before retrying",
    );
  }
  /**
   * The part of a Pi model call both protocols share: its turn in the job's queue, the claim
   * of the job's model slot, the send, the relay of the provider's stream and the record.
   */
  private async piCall(
    job: CodingJob,
    role: "coder" | "reviewer",
    call: {
      /** The model the job names for the role. */
      selected: string;
      /** The checked request, as it is sent. */
      body: Record<string, unknown>;
      purpose?: "agent" | "compaction" | "cache_warm";
      candidate?: string | string[];
      signal: AbortSignal;
      wire: PiWire;
    },
  ): Promise<MessagesReply> {
    const { selected, body, purpose, wire } = call;
    const request = { candidate: call.candidate, signal: call.signal };
    const refusal = wire.refusal;
    const refuse = (error: unknown) => this.piRefuse(job, error, refusal);
    // One call at a time per job: each request queues behind the ones before it (a real
    // call and Pi's cache warming can arrive together) instead of being refused (journal 192).
    // A job has at most PI_QUEUE requests in flight or waiting. Pi sends one turn at a time,
    // so legitimately there are: the call the host is still recording after its stream ended,
    // Pi's next turn, one cache-warming replay, and one retry of a call whose first connection
    // the host is still closing. More come from a box that should not hold gateway
    // connections; they get a retryable refusal.
    const holding = this.piQueued.get(job.id) ?? 0;
    if (holding >= PI_QUEUE) {
      // A refused warm call is otherwise invisible to a measurement (journal 243).
      if (purpose === "cache_warm")
        opsLog("coding.cache_warm_refused", "info", {
          taskId: job.id,
          reason: "warm_queue_full",
          kind: role,
        });
      return refusal("Too many model requests are waiting for this job", 503);
    }
    this.piQueued.set(job.id, holding + 1);
    const previous = this.piSlots.get(job.id) ?? Promise.resolve();
    let freeSlot!: () => void;
    const slot = new Promise<void>((resolve) => (freeSlot = resolve));
    const turn = previous.then(() => slot);
    this.piSlots.set(job.id, turn);
    let passed = false;
    const passOn = () => {
      if (passed) return;
      passed = true;
      freeSlot();
      if (this.piSlots.get(job.id) === turn) this.piSlots.delete(job.id);
      const left = (this.piQueued.get(job.id) ?? 1) - 1;
      if (left > 0) this.piQueued.set(job.id, left);
      else this.piQueued.delete(job.id);
    };
    await new Promise<void>((resolve) => {
      if (request.signal.aborted) return resolve();
      request.signal.addEventListener("abort", () => resolve(), { once: true });
      void previous.then(() => resolve());
    });
    // A worker that hung up while waiting gets nothing, and costs no allowance or call record;
    // its place passes on once the call before it is done.
    if (request.signal.aborted) {
      void previous.then(passOn);
      return refuse(
        new Error("Coding request cancelled before model dispatch"),
      );
    }
    const callId = randomUUID();
    let claimed: { rows: unknown[] };
    try {
      claimed = await this.db.query(
        // No call count is admitted against (journal 193): `used_models` only counts calls.
        `WITH claimed AS (UPDATE coding_jobs SET used_models=used_models+CASE WHEN $8 THEN 0 ELSE 1 END,model_busy=true WHERE id=$1 AND attempt_id=$2 AND state IN ('provisioning','running') AND NOT model_busy AND attempt_deadline>$3 RETURNING id)
      INSERT INTO coding_model_calls(id,job_id,attempt_id,role,request_hash,input,created_at) SELECT $4,id,$2,$5,$6,$7::jsonb,clock_timestamp() FROM claimed RETURNING id`,
        [
          job.id,
          job.attempt_id,
          this.clock(),
          callId,
          role,
          // The exact request, serialised once for its hash (no key-sorted copy).
          createHash("sha256").update(JSON.stringify(body)).digest("hex"),
          // The readable copy; the request itself goes to the provider exactly.
          JSON.stringify(
            storable({
              ...(purpose ? { purpose } : {}),
              requestedModel: selected,
              ...wire.recorded,
              // The candidate the reviewer's round names; an approval binds to it.
              ...(role === "reviewer" &&
              typeof request.candidate === "string" &&
              /^[a-f0-9]{64}$/.test(request.candidate)
                ? { candidate: request.candidate }
                : {}),
              request: scrubTrace(body),
            }),
          ),
          // Pi's cache warming is recorded with its purpose and is not an agent call.
          purpose === "cache_warm",
        ],
      );
    } catch (error) {
      // A failed claim must not hold the job's place: every later call would wait behind it.
      passOn();
      throw error;
    }
    if (!claimed.rows.length) {
      passOn();
      // Say which condition refused the slot, so a pause can be diagnosed.
      const now = (
        await this.db.query(
          "SELECT state,attempt_id,model_busy,used_models,attempt_deadline FROM coding_jobs WHERE id=$1",
          [job.id],
        )
      ).rows[0];
      return refuse(
        new Error(
          !now ||
            !active.includes(now.state) ||
            now.attempt_id !== job.attempt_id
            ? "Coding attempt is no longer active"
            : new Date(now.attempt_deadline).getTime() <= this.clock().getTime()
              ? "Coding attempt deadline has passed"
              : "Another model request is already in flight",
        ),
      );
    }
    const started = Date.now();
    const cancellation = new AbortController();
    this.inFlightModels.set(callId, {
      jobId: job.id,
      controller: cancellation,
    });
    const deadline = AbortSignal.timeout(
      Math.max(
        1,
        new Date(job.attempt_deadline).getTime() - this.clock().getTime(),
      ),
    );
    const signal = AbortSignal.any([
      cancellation.signal,
      deadline,
      request.signal,
    ]);
    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      this.inFlightModels.delete(callId);
      try {
        await this.db.query(
          "UPDATE coding_jobs SET model_busy=false WHERE id=$1 AND attempt_id=$2",
          [job.id, job.attempt_id],
        );
      } finally {
        passOn();
      }
    };
    const fail = async (
      code: CodingFailureCode,
      details: {
        httpStatus?: number;
        providerStatus?: number;
        responseId?: string;
      } = {},
    ) => {
      await this.db.query(
        "UPDATE coding_model_calls SET state='uncertain' WHERE id=$1 AND state='pending'",
        [callId],
      );
      const { httpStatus, ...rest } = details;
      await this.recordRejection(job, {
        phase: "model",
        code,
        httpStatus: httpStatus ?? details.providerStatus ?? 400,
        elapsedMs: Date.now() - started,
        callId,
        // The attempt's deadline bounds the whole call.
        ...(code === "model_timeout" ? { timeoutKind: "total" as const } : {}),
        ...rest,
      }).catch(() => false);
    };
    const abortCode = (): CodingFailureCode =>
      cancellation.signal.aborted
        ? "model_cancelled"
        : deadline.aborted
          ? "model_timeout"
          : "model_disconnected";
    let response: Response;
    try {
      const live = (
        await this.db.query(
          "SELECT state,attempt_id FROM coding_jobs WHERE id=$1",
          [job.id],
        )
      ).rows[0];
      if (
        signal.aborted ||
        !live ||
        !active.includes(live.state) ||
        live.attempt_id !== job.attempt_id ||
        !this.allowed(job.user_id)
      ) {
        try {
          await fail("model_cancelled");
        } finally {
          await release();
        }
        return refusal("Coding request cancelled before model dispatch");
      }
      response = await wire.send(signal);
    } catch (error) {
      try {
        const upstream = wire.upstreamError(error);
        if (upstream) {
          await fail(upstream.code, { providerStatus: upstream.status });
          return upstream.reply;
        }
        if (signal.aborted) {
          await fail(abortCode());
          return refusal("Coding model generation cancelled");
        }
        await fail("model_disconnected", { httpStatus: 502 });
        // A transport failure before any reply: Pi's own retry decides whether to send again.
        return refusal("Model provider connection error", 502);
      } finally {
        await release();
      }
    }
    if (!response.body) {
      try {
        await fail("model_provider_failed", { httpStatus: 502 });
      } finally {
        await release();
      }
      return refusal("Model provider returned no stream", 502);
    }
    const [toWorker, toHost] = response.body.tee();
    void this.recordPiStream(job, {
      callId,
      role,
      purpose,
      selected,
      wire,
      started,
      body: toHost,
      signal,
      abortCode,
      fail,
      release,
    }).catch((error) =>
      opsLog("coding.model_record_failed", "warn", {
        taskId: job.id,
        ...errorFields(error),
      }),
    );
    const headers: Record<string, string> = {
      "content-type":
        response.headers.get("content-type") ?? "text/event-stream",
    };
    const requestId = response.headers.get("request-id");
    if (requestId) headers["request-id"] = requestId;
    return { status: response.status, headers, body: toWorker };
  }
  /** Records one relayed Pi call from the host's copy of the stream. */
  private async recordPiStream(
    job: CodingJob,
    call: {
      callId: string;
      role: "coder" | "reviewer";
      purpose?: "agent" | "compaction" | "cache_warm";
      selected: string;
      wire: PiWire;
      started: number;
      body: ReadableStream<Uint8Array>;
      signal: AbortSignal;
      abortCode: () => CodingFailureCode;
      fail: (
        code: CodingFailureCode,
        details?: {
          httpStatus?: number;
          providerStatus?: number;
          responseId?: string;
        },
      ) => Promise<void>;
      release: () => Promise<void>;
    },
  ) {
    let bytes = 0;
    let responseId: string | undefined;
    let progressSavedAt = Date.now();
    const progress = () => {
      if (Date.now() - progressSavedAt < 10000) return;
      progressSavedAt = Date.now();
      void this.db
        .query(
          `INSERT INTO coding_events(job_id,event_key,payload,delivery) SELECT id,$3,$4::jsonb,'suppressed' FROM coding_jobs WHERE id=$1 AND attempt_id=$2 AND state IN ('provisioning','running')`,
          [
            job.id,
            job.attempt_id,
            `${job.attempt_id}:model-progress:${randomUUID()}`,
            JSON.stringify(
              storable({
                kind: "model_progress",
                role: call.role,
                callId: call.callId,
                responseId,
                provider: call.wire.provider,
                elapsedMs: Date.now() - call.started,
                receivedBytes: bytes,
              }),
            ),
          ],
        )
        .catch(() => {});
    };
    const counted = call.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          bytes += chunk.byteLength;
          controller.enqueue(chunk);
          progress();
        },
      }),
    );
    try {
      const { message, complete, failure, usage } = await call.wire.assemble(
        counted,
        (id) => {
          responseId = id.slice(0, 160);
        },
      );
      // A stream that reached its end (Anthropic's message_stop, Google's finish reason)
      // finished, whatever happened afterwards (the worker closing its finished connection
      // aborts the signal too).
      const aborted = !complete && call.signal.aborted;
      const abortCode = aborted ? call.abortCode() : undefined;
      // The stream is over: free the slot before recording, so Pi's next request is not refused.
      await call.release();
      if (complete && message && !aborted) {
        await this.db.query(
          "UPDATE coding_model_calls SET state='complete',result=$2::jsonb,result_box=$3 WHERE id=$1",
          [
            call.callId,
            // The readable copy; the sealed copy and the worker's stream stay exact.
            JSON.stringify(storable(scrubTrace(message))),
            seal(
              this.resultKey(),
              JSON.stringify(message),
              this.resultScope(job, call.callId),
            ),
          ],
        );
      } else {
        await call.fail(abortCode ?? failure ?? "model_disconnected", {
          httpStatus: 200,
          ...(responseId ? { responseId } : {}),
        });
      }
      // A started generation is billed whether or not it finished.
      if (usage)
        await this.db.query(
          "INSERT INTO coding_events(job_id,event_key,payload,delivery) VALUES($1,$2,$3::jsonb,'suppressed')",
          [
            job.id,
            `${job.attempt_id}:model:${randomUUID()}`,
            JSON.stringify(
              storable({
                kind: "model_usage",
                role: call.role,
                ...(call.purpose ? { purpose: call.purpose } : {}),
                model: call.selected,
                ...(call.wire.servedModel &&
                call.wire.servedModel !== call.selected
                  ? { servedModel: call.wire.servedModel }
                  : {}),
                usage,
                provider: call.wire.provider,
                ...(complete && !aborted ? {} : { incomplete: true }),
              }),
            ),
          ],
        );
    } finally {
      await call.release();
    }
  }
  async generate(
    job: CodingJob,
    input: {
      callId: string;
      role: "leader" | "coder" | "reviewer";
      messages: ModelMessage[];
      tools: ToolDefinition[];
    },
  ) {
    // Pi jobs reach Claude through piMessages; this route serves the legacy workers.
    if (job.settings.runtime === "pi")
      throw new Error("Pi jobs use the Messages route");
    if (input.role === "leader" && !job.settings.squad)
      throw new Error("Leader role requires the reviewed squad runtime");
    const prior = (
      await this.db.query("SELECT * FROM coding_model_calls WHERE id=$1", [
        input.callId,
      ])
    ).rows[0];
    if (prior) {
      if (
        prior.job_id !== job.id ||
        prior.attempt_id !== job.attempt_id ||
        prior.request_hash !== hash(input)
      )
        throw new Error("Model request key conflict");
      if (prior.state !== "complete")
        throw new Error(
          "Earlier model request is pending or uncertain; do not replay it",
        );
      if (!prior.result_box)
        throw new Error(
          "Exact model response unavailable; inspect before continuing",
        );
      return JSON.parse(
        open(
          this.resultKey(),
          prior.result_box,
          this.resultScope(job, input.callId),
        ),
      );
    }
    const cancellation = new AbortController();
    if (this.inFlightModels.has(input.callId))
      throw new Error("Model call is already in flight");
    this.inFlightModels.set(input.callId, {
      jobId: job.id,
      controller: cancellation,
    });
    let admitted = false;
    let received = false;
    const started = Date.now();
    const requestedModel =
      input.role === "reviewer"
        ? job.settings.reviewerModel
        : input.role === "leader"
          ? (job.settings.leaderModel ?? job.settings.model)
          : job.settings.model;
    const enhanced = job.settings.harnessVersion === 2;
    const allowance = outputAllowance(
      job.settings,
      input.role === "reviewer" ? "reviewer" : "coder",
    );
    const total = AbortSignal.timeout(
      Math.max(
        1,
        Math.min(
          // Bounds the whole call. The 90-second idle timeout stops a silent stream, but any
          // received bytes re-arm it (on the direct route, the API's thinking-phase pings do), so
          // a stream that only keeps sending pings is stopped by this limit alone.
          enhanced ? modelCallTimeoutMs(allowance) : 120000,
          new Date(job.attempt_deadline).getTime() - this.clock().getTime(),
        ),
      ),
    );
    const idle = new AbortController();
    let timeoutKind: "first_output" | "idle" | "total" = "first_output";
    let responseId: string | undefined;
    let progressSavedAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (ms: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => idle.abort(), ms);
      timer.unref();
    };
    if (enhanced) arm(120000);
    try {
      const claimed = await this.db.query(
        `WITH claimed AS (UPDATE coding_jobs SET used_models=used_models+1,model_busy=true WHERE id=$1 AND attempt_id=$2 AND state IN ('provisioning','running') AND NOT model_busy AND used_models<$3 AND attempt_deadline>$4
         RETURNING id)
      INSERT INTO coding_model_calls(id,job_id,attempt_id,role,request_hash,input) SELECT $5,id,$2,$6,$7,$8::jsonb FROM claimed RETURNING id`,
        [
          job.id,
          job.attempt_id,
          job.settings.limits!.models,
          this.clock(),
          input.callId,
          input.role,
          hash(input),
          // The readable copy; the request hash and provider request stay exact.
          JSON.stringify(
            storable({
              ...scrubTrace(input),
              requestedModel:
                input.role === "reviewer"
                  ? job.settings.reviewerModel
                  : input.role === "leader"
                    ? (job.settings.leaderModel ?? job.settings.model)
                    : job.settings.model,
            }),
          ),
        ],
      );
      if (!claimed.rows.length) {
        // Say which condition refused the slot, so a pause can be diagnosed.
        const now = (
          await this.db.query(
            "SELECT state,attempt_id,model_busy,used_models,attempt_deadline FROM coding_jobs WHERE id=$1",
            [job.id],
          )
        ).rows[0];
        throw new Error(
          !now ||
            !active.includes(now.state) ||
            now.attempt_id !== job.attempt_id
            ? "Coding attempt is no longer active"
            : new Date(now.attempt_deadline).getTime() <= this.clock().getTime()
              ? "Coding attempt deadline has passed"
              : now.used_models >= job.settings.limits!.models
                ? "Model allocation exhausted"
                : "Another model request is already in flight",
        );
      }
      admitted = true;
      const live = (
        await this.db.query(
          "SELECT state,attempt_id FROM coding_jobs WHERE id=$1",
          [job.id],
        )
      ).rows[0];
      if (
        cancellation.signal.aborted ||
        !live ||
        !active.includes(live.state) ||
        live.attempt_id !== job.attempt_id ||
        !this.allowed(job.user_id)
      )
        throw new Error("Coding request cancelled before model dispatch");
      const result = await this.models(requestedModel).generate({
        messages: input.messages,
        tools: input.tools,
        reasoning: job.settings.effort,
        signal: AbortSignal.any([cancellation.signal, total, idle.signal]),
        ...(enhanced
          ? {
              stream: true,
              onProgress: async (value: {
                responseId?: string;
                provider?: string;
                bytes: number;
              }) => {
                if (
                  received ||
                  cancellation.signal.aborted ||
                  total.aborted ||
                  idle.signal.aborted
                )
                  return;
                timeoutKind = "idle";
                responseId = value.responseId?.slice(0, 160);
                arm(90000);
                if (Date.now() - progressSavedAt < 10000) return;
                progressSavedAt = Date.now();
                const telemetryWrite = this.db.query(
                  `INSERT INTO coding_events(job_id,event_key,payload,delivery) SELECT id,$3,$4::jsonb,'suppressed' FROM coding_jobs WHERE id=$1 AND attempt_id=$2 AND state IN ('provisioning','running')`,
                  [
                    job.id,
                    job.attempt_id,
                    `${job.attempt_id}:model-progress:${randomUUID()}`,
                    JSON.stringify(
                      storable({
                        kind: "model_progress",
                        role: input.role,
                        callId: input.callId,
                        responseId,
                        provider: value.provider?.slice(0, 100),
                        elapsedMs: Date.now() - started,
                        receivedBytes: value.bytes,
                      }),
                    ),
                  ],
                );
                // Optional telemetry must not hold the stream reader indefinitely.
                let telemetryTimer: ReturnType<typeof setTimeout> | undefined;
                await Promise.race([
                  telemetryWrite.catch(() => {}),
                  new Promise<void>((resolve) => {
                    telemetryTimer = setTimeout(resolve, 1000);
                    telemetryTimer.unref();
                  }),
                ]);
                if (telemetryTimer) clearTimeout(telemetryTimer);
              },
            }
          : {}),
        cacheKey: `coding:${job.id}:${job.revision}:${input.role}`,
      });
      received = true;
      await this.db.query(
        "UPDATE coding_model_calls SET state='complete',result=$2::jsonb,result_box=$3 WHERE id=$1",
        [
          input.callId,
          // The readable copy; the sealed copy and the worker's response stay exact.
          JSON.stringify(storable(scrubTrace(result))),
          seal(
            this.resultKey(),
            JSON.stringify(result),
            this.resultScope(job, input.callId),
          ),
        ],
      );
      await this.db.query(
        "INSERT INTO coding_events(job_id,event_key,payload,delivery) VALUES($1,$2,$3::jsonb,'suppressed')",
        [
          job.id,
          `${job.attempt_id}:model:${randomUUID()}`,
          JSON.stringify(
            storable({
              kind: "model_usage",
              role: input.role,
              model: result.model,
              usage: result.usage,
              provider: result.provider,
            }),
          ),
        ],
      );
      return result;
    } catch (error) {
      await this.db.query(
        "UPDATE coding_model_calls SET state='uncertain' WHERE id=$1 AND state='pending'",
        [input.callId],
      );
      // A complete response that the adapter then refused (a refusal, an incomplete or empty
      // answer) was still billed: record its usage, marked incomplete, like a completed call's.
      const billed =
        error instanceof ModelError &&
        error.diagnostics.usage &&
        typeof error.diagnostics.usage === "object"
          ? error.diagnostics
          : undefined;
      if (admitted && !received && billed)
        await this.db
          .query(
            "INSERT INTO coding_events(job_id,event_key,payload,delivery) VALUES($1,$2,$3::jsonb,'suppressed')",
            [
              job.id,
              `${job.attempt_id}:model:${randomUUID()}`,
              JSON.stringify(
                storable({
                  kind: "model_usage",
                  role: input.role,
                  model: requestedModel,
                  usage: billed.usage,
                  provider: billed.provider,
                  incomplete: true,
                  ...(typeof billed.failureCode === "string"
                    ? { failureCode: billed.failureCode.slice(0, 40) }
                    : {}),
                }),
              ),
            ],
          )
          // Best-effort accounting: a failed insert must not replace the model error being
          // handled here, which is still classified and recorded below.
          .catch(() => {});
      if (admitted && !received) {
        let code: CodingFailureCode | undefined;
        if (cancellation.signal.aborted) code = "model_cancelled";
        else if (total.aborted || idle.signal.aborted) {
          code = "model_timeout";
          if (total.aborted) timeoutKind = "total";
        } else if (enhanced && error instanceof ModelError) {
          code =
            error.diagnostics.failureCode === "incomplete" ||
            error.diagnostics.finishReason === "length"
              ? "model_incomplete"
              : error.diagnostics.httpStatus === 429
                ? "model_rate_limited"
                : ["transport", "disconnected"].includes(
                      String(error.diagnostics.failureCode),
                    )
                  ? "model_disconnected"
                  : error.transient &&
                      (Number(error.diagnostics.httpStatus) >= 500 ||
                        ["provider", "empty"].includes(
                          String(error.diagnostics.failureCode),
                        ))
                    ? "model_transient_failure"
                    : "model_provider_failed";
        }
        if (code)
          throw new CodingModelFailure(code, {
            elapsedMs: Date.now() - started,
            callId: input.callId,
            ...(error instanceof ModelError &&
            (error.diagnostics.failureCode === "empty" ||
              error.diagnostics.failureCode === "malformed" ||
              error.diagnostics.failureCode === "refusal")
              ? { providerFailure: error.diagnostics.failureCode }
              : {}),
            // So a paused job can say the model declined, and in which category.
            ...(error instanceof ModelError &&
            error.diagnostics.failureCode === "refusal" &&
            typeof error.diagnostics.refusalCategory === "string" &&
            /^[a-z][a-z0-9_]{0,59}$/.test(error.diagnostics.refusalCategory)
              ? { refusalCategory: error.diagnostics.refusalCategory }
              : {}),
            ...(code === "model_timeout" ? { timeoutKind } : {}),
            ...(responseId ? { responseId } : {}),
            ...(error instanceof ModelError &&
            Number.isInteger(error.diagnostics.httpStatus) &&
            Number(error.diagnostics.httpStatus) >= 400 &&
            Number(error.diagnostics.httpStatus) <= 599
              ? { providerStatus: Number(error.diagnostics.httpStatus) }
              : {}),
            ...(["length", "content_filter"].includes(
              String(
                error instanceof ModelError
                  ? error.diagnostics.finishReason
                  : "",
              ),
            )
              ? {
                  finishReason: (error as ModelError).diagnostics
                    .finishReason as "length" | "content_filter",
                }
              : {}),
          });
      }
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
      this.inFlightModels.delete(input.callId);
      if (admitted)
        await this.db.query(
          "UPDATE coding_jobs SET model_busy=false WHERE id=$1 AND attempt_id=$2",
          [job.id, job.attempt_id],
        );
    }
  }
  private async stopped(
    j: CodingJob,
    summary: string,
    attempted = true,
    sandboxId?: string,
    /** Only the transient causes in TRANSIENT_PAUSES make a pause eligible for the one automatic retry. */
    cause?: PauseCause,
  ) {
    this.abortModels(j.id);
    await this.db.query(
      `WITH changed AS (UPDATE coding_jobs SET state=CASE WHEN state IN ('provisioning','running') THEN 'paused' ELSE state END,stage=CASE WHEN state IN ('provisioning','running') THEN 'paused' ELSE stage END,summary=CASE WHEN state IN ('provisioning','running') THEN $3 ELSE summary END,sandbox_id=COALESCE($6::text,sandbox_id),cleanup=CASE WHEN state IN ('provisioning','running') THEN CASE WHEN $5 THEN 'pending' ELSE 'none' END ELSE cleanup END,model_busy=false,updated_at=now() WHERE id=$1 AND attempt_id=$2 AND (state IN ('provisioning','running') OR ($6::text IS NOT NULL AND state IN ('paused','cancelled') AND cleanup='pending')) RETURNING id,state)
      INSERT INTO coding_events(job_id,event_key,payload,delivery) SELECT id,$4,jsonb_build_object('summary',$3::text) || CASE WHEN $7::text IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('cause',$7::text) END,CASE WHEN $7::text='lifetime' THEN 'suppressed' ELSE 'pending' END FROM changed WHERE state='paused' ON CONFLICT DO NOTHING`,
      [
        j.id,
        j.attempt_id,
        summary,
        `${j.attempt_id}:paused`,
        attempted,
        sandboxId ?? null,
        cause ?? null,
      ],
    );
  }
  /** Revokes agent tokens whose attempt is no longer running (timeout, stop, cancel, crash). */
  private async sweepAgentTokens() {
    for (const attempt of [...this.agentTokens.keys()]) {
      const live = await this.db.query(
        "SELECT 1 FROM coding_jobs WHERE attempt_id=$1 AND state IN ('provisioning','running')",
        [attempt],
      );
      if (!live.rows.length) await this.revokeAgentToken(attempt);
    }
  }
  /**
   * The owner's one automatic retry for a classified transient pause (owner-approved
   * 17 October 2026; AGENTS.md exception). Eligible pauses: the host saw the sandbox stop
   * without a stated reason or lose its heartbeat, or the worker itself paused when its
   * last model request was rejected as a provider 429 or 5xx (no model call completed after
   * the rejection, so the fault ended the run), or a gateway restart cut off its model call.
   * Re-queues through the same guarded update as
   * coding_resume, keyed auto-retry:<attempt> so it is idempotent, and never again for a
   * revision that an automatic retry created. Jobs with a PR, publication, pending cleanup,
   * leases and revoked owners are left for the owner.
   */
  async autoRetryOnce() {
    if (this.settings.autoRetryTransientOnce === false) return;
    const candidates = (
      await this.db.query(
        `SELECT j.* FROM coding_jobs j
         WHERE j.state='paused' AND NOT j.publication_started AND j.pr_url IS NULL AND j.cleanup IN ('none','complete')
           AND (j.lease IS NULL OR j.lease_until<now()) AND j.attempt_id IS NOT NULL
           AND j.updated_at < now() - interval '2 minutes' AND j.updated_at > now() - interval '1 day'
           AND NOT EXISTS(SELECT 1 FROM coding_revisions v WHERE v.job_id=j.id AND v.revision=j.revision
             AND v.request_key LIKE 'auto-retry:%')
           AND NOT EXISTS(SELECT 1 FROM coding_revisions v WHERE v.job_id=j.id
             AND v.request_key='auto-retry:'||j.attempt_id::text)
           -- The owner changed this job while it was stopped, and was told it stays stopped.
           AND NOT EXISTS(SELECT 1 FROM coding_events s WHERE s.job_id=j.id
             AND s.event_key LIKE 'settings:%' AND s.created_at>=j.updated_at)
           AND NOT EXISTS(SELECT 1 FROM coding_events m WHERE m.job_id=j.id
             AND m.event_key='machine-time:'||j.attempt_id::text)
           -- A box that reached its lifetime is continued, not retried (journal 193).
           AND NOT EXISTS(SELECT 1 FROM coding_events l WHERE l.job_id=j.id
             AND l.event_key IN (j.attempt_id::text||':paused', j.attempt_id::text||':finished')
             AND l.payload->>'cause'='lifetime')
           AND (EXISTS(SELECT 1 FROM coding_events e WHERE e.job_id=j.id
                  AND e.event_key=j.attempt_id::text||':paused'
                  AND e.payload->>'cause' IN ('sandbox_stopped','heartbeat_lost'))
             OR (j.result->>'kind'='paused' AND EXISTS(SELECT 1 FROM coding_events e WHERE e.job_id=j.id
                  AND e.event_key=j.attempt_id::text||':finished')
               -- Judge only the latest rejection: an older fault is never a fallback.
               AND (SELECT (p.payload->>'code'='gateway_restart'
                         OR p.payload->>'code'='model_rate_limited' AND p.payload->>'providerStatus'='429'
                         OR p.payload->>'code'='model_transient_failure'
                            AND p.payload->>'providerStatus' IN ('500','502','503','504'))
                       AND NOT (p.payload ? 'timeoutKind' OR p.payload ? 'finishReason' OR p.payload ? 'providerFailure')
                       AND NOT EXISTS(SELECT 1 FROM coding_model_calls c WHERE c.job_id=j.id
                         AND c.attempt_id=j.attempt_id AND c.state='complete' AND c.created_at>p.created_at)
                    FROM coding_events p WHERE p.job_id=j.id
                      AND p.event_key LIKE j.attempt_id::text||':request-rejected:%'
                      AND p.payload->>'kind'='worker_request_rejected'
                    ORDER BY p.created_at DESC,p.id DESC LIMIT 1)))
         ORDER BY j.updated_at`,
      )
    ).rows as CodingJob[];
    // Unbounded on purpose (pauses from the last day): revoked owners must not crowd out others.
    const j = candidates.find((c) => this.allowed(c.user_id));
    if (!j) return;
    // No box is started for a job whose machine time is spent (journal 193).
    if (await this.machineSpent(j)) {
      await this.holdForOwner(j, MACHINE_TIME_SPENT);
      return;
    }
    const key = `auto-retry:${j.attempt_id}`;
    const message =
      "Automatic retry after a transient fault (the sandbox stopped, its heartbeat was lost, or the model provider failed temporarily)";
    const retried = await this.db.query(
      `WITH changed AS (
      UPDATE coding_jobs SET revision=revision+1,state='queued',stage='queued',question='',result=NULL,attempt_id=NULL,sandbox_id=NULL,heartbeat_at=NULL,attempt_deadline=NULL,used_models=0,model_busy=false,publication_started=false,lease=NULL,lease_until=NULL,summary='Retrying once automatically after a transient fault',updated_at=now()
      WHERE id=$1 AND revision=$2 AND state='paused' AND NOT publication_started AND cleanup IN ('none','complete') AND (lease IS NULL OR lease_until<now())
        AND settings=$5::jsonb
        AND NOT EXISTS(SELECT 1 FROM coding_events s WHERE s.job_id=$1 AND s.event_key LIKE 'settings:%' AND s.created_at>=coding_jobs.updated_at) RETURNING id,revision,mode
    ), revised AS (
      INSERT INTO coding_revisions(job_id,revision,request_key,message,mode) SELECT id,revision,$3,$4,mode FROM changed RETURNING job_id
    ) INSERT INTO coding_events(job_id,event_key,payload) SELECT job_id,$3,jsonb_build_object('summary','Retrying once automatically after a transient fault. If it pauses again, it will wait for you.') FROM revised RETURNING job_id`,
      [j.id, j.revision, key, message, JSON.stringify(j.settings)],
    );
    if (retried.rows.length) opsLog("coding.auto_retry", "info", { ref: j.id });
  }
  /**
   * A Pi box has a fixed lifetime (journal 193). When an attempt reached it, the host (never
   * the worker's word) recorded the pause with the cause `lifetime`; once the box is cleaned
   * up, the job continues in a new box with the same sessions and work, while its machine time
   * since the owner's latest Start or resume is under eight hours. At eight hours it stays
   * paused and the owner is told once. A crash or a lost heartbeat is not a lifetime: it keeps
   * the single automatic retry. Keyed `continue-box:<attempt>`, so a repeated tick or finish
   * continues an attempt at most once; the update is guarded by the revision and state.
   */
  async continueAfterLifetime() {
    const candidates = (
      await this.db.query(
        `SELECT j.* FROM coding_jobs j
         WHERE j.state='paused' AND j.mode='implement' AND NOT j.publication_started
           AND j.cleanup IN ('none','complete') AND (j.lease IS NULL OR j.lease_until<now())
           AND j.attempt_id IS NOT NULL AND j.settings->>'runtime'='pi'
           AND EXISTS(SELECT 1 FROM coding_events l WHERE l.job_id=j.id
             AND l.event_key IN (j.attempt_id::text||':paused', j.attempt_id::text||':finished')
             AND l.payload->>'cause'='lifetime')
           AND NOT EXISTS(SELECT 1 FROM coding_revisions v WHERE v.job_id=j.id
             AND v.request_key='continue-box:'||j.attempt_id::text)
           AND NOT EXISTS(SELECT 1 FROM coding_events m WHERE m.job_id=j.id
             AND m.event_key='machine-time:'||j.attempt_id::text)
           -- The owner changed this job while it was stopped, and was told it stays stopped.
           AND NOT EXISTS(SELECT 1 FROM coding_events s WHERE s.job_id=j.id
             AND s.event_key LIKE 'settings:%' AND s.created_at>=j.updated_at)
         ORDER BY j.updated_at`,
      )
    ).rows as CodingJob[];
    for (const j of candidates) {
      if (!this.allowed(j.user_id)) continue;
      // Never past eight hours of machine time without the owner (nor with too little left
      // to do anything and save it), and never without the owner's Start of the request.
      const spent = await this.machineSpent(j);
      if (spent || !(await this.requirements.approved(j))) {
        await this.holdForOwner(
          j,
          spent
            ? MACHINE_TIME_SPENT
            : "This job's coding box reached its time limit, but the job has no Start from you for its current request, so it cannot continue by itself.",
        );
        continue;
      }
      const key = `continue-box:${j.attempt_id}`;
      const continued = await this.db.query(
        `WITH changed AS (
        UPDATE coding_jobs SET revision=revision+1,state='queued',stage='queued',question='',result=NULL,attempt_id=NULL,sandbox_id=NULL,heartbeat_at=NULL,attempt_deadline=NULL,model_busy=false,publication_started=false,lease=NULL,lease_until=NULL,summary='Continuing in a new coding box',updated_at=now()
        WHERE id=$1 AND revision=$2 AND attempt_id=$3 AND state='paused' AND NOT publication_started AND cleanup IN ('none','complete') AND (lease IS NULL OR lease_until<now())
          AND settings=$5::jsonb RETURNING id,revision,mode
      ), revised AS (
        INSERT INTO coding_revisions(job_id,revision,request_key,message,mode) SELECT id,revision,$4,'The coding box reached its lifetime; continued in a new box',mode FROM changed RETURNING job_id
      ) INSERT INTO coding_events(job_id,event_key,payload) SELECT job_id,$4,jsonb_build_object('summary','The coding box reached its time limit; the job continues in a new box.') FROM revised RETURNING job_id`,
        [j.id, j.revision, j.attempt_id, key, JSON.stringify(j.settings)],
      );
      if (continued.rows.length)
        opsLog("coding.box_continued", "info", { ref: j.id });
    }
    // A box that reached its lifetime but never shut down holds the job; the owner is told
    // once, with that cause (journal 193). The tick normally ends a box within seconds.
    const stuck = (
      await this.db.query(
        `SELECT j.* FROM coding_jobs j
         WHERE j.state='paused' AND j.cleanup='pending' AND j.attempt_id IS NOT NULL
           AND j.updated_at < now() - interval '30 minutes'
           AND EXISTS(SELECT 1 FROM coding_events l WHERE l.job_id=j.id
             AND l.event_key IN (j.attempt_id::text||':paused', j.attempt_id::text||':finished')
             AND l.payload->>'cause'='lifetime')
           AND NOT EXISTS(SELECT 1 FROM coding_events m WHERE m.job_id=j.id
             AND m.event_key='box-stuck:'||j.attempt_id::text)`,
      )
    ).rows as CodingJob[];
    // Only a notice: once cleanup completes, the job continues as above.
    for (const j of stuck)
      if (this.allowed(j.user_id))
        await this.holdForOwner(
          j,
          "This job's coding box reached its time limit but has not shut down yet, so the job cannot continue until it does; the box may need an operator.",
          "box-stuck",
        );
  }
  /**
   * A stopped Pi job the host does not continue by itself: its summary and one owner notice
   * say why, once per attempt. `machine-time:<attempt>` also keeps the job stopped until the
   * owner acts; `box-stuck:<attempt>` is only a notice.
   */
  private async holdForOwner(
    j: CodingJob,
    summary: string,
    key: "machine-time" | "box-stuck" = "machine-time",
  ) {
    await this.db.query(
      `WITH changed AS (UPDATE coding_jobs SET summary=$4 WHERE id=$1 AND revision=$2 AND attempt_id=$3 AND state='paused' RETURNING id)
      INSERT INTO coding_events(job_id,event_key,payload) SELECT id,$5::text||':'||$3::text,jsonb_build_object('summary',$4::text) FROM changed ON CONFLICT DO NOTHING`,
      [j.id, j.revision, j.attempt_id, summary, key],
    );
  }
  /**
   * Moves a just-claimed Pi job off a retired worker image to the one new jobs use, with the
   * same settings change as coding_job_update's upgradeWorker (journal 202). Returns true when
   * the job was moved (and `j.settings` updated) so its box can launch; false when it was
   * paused instead or is no longer this pass's to launch.
   *
   * updateJob changes only a stopped job (RESTARTABLE) so that no box, lease, cleanup or
   * publication is using the settings it replaces. The same holds here, checked in the update:
   * this pass holds the lease it claimed the job with, the attempt has no box yet (sandbox_id
   * is null and cleanup='pending' only marks this attempt), and every path that queues a job
   * clears publication_started. The owner's Start covers the request, not who carries it out
   * (requirements.ts), so it stands, as it does for upgradeWorker; the revision is unchanged,
   * as in updateJob for a job past Start.
   */
  private async moveRetiredWorker(j: CodingJob) {
    const next = onCurrentWorker(j.settings, this.settings.image!);
    try {
      // The check updateJob applies to the moved settings; the models themselves are unchanged.
      this.assertDirectPiModels(next, "The job was not moved.");
    } catch (error) {
      if (!(error instanceof ToolValidationError)) throw error;
      await this.stopped(
        j,
        `This job's worker image has been retired, so no coding box runs it any more. Its saved work is kept. It could not be moved to the current worker image: ${error.message} Change its models and move it (coding_job_update with upgradeWorker), then resume it`,
        false,
      );
      return false;
    }
    const from = j.settings.image.slice(-12);
    const to = next.image.slice(-12);
    // One statement: the settings and the owner's notice change together or not at all, and
    // the notice is keyed to the attempt, so a repeated pass cannot write a second one.
    const moved = await this.db.query(
      `WITH changed AS (
        UPDATE coding_jobs SET settings=$5::jsonb
        WHERE id=$1 AND attempt_id=$2 AND lease=$3 AND state='provisioning' AND sandbox_id IS NULL AND NOT publication_started AND settings=$4::jsonb RETURNING id
      ), noted AS (
        INSERT INTO coding_events(job_id,event_key,payload)
        SELECT id,'worker-moved:'||$2::text,$6::jsonb FROM changed ON CONFLICT DO NOTHING RETURNING job_id
      ) SELECT id FROM changed`,
      [
        j.id,
        j.attempt_id,
        j.lease,
        JSON.stringify(j.settings),
        JSON.stringify(next),
        JSON.stringify({
          kind: "settings_change",
          by: "host",
          reason: "worker_image_retired",
          changes: [{ field: "Worker image", from, to }],
          summary: `This job's worker image was retired, so Chief moved it to the current one and is starting it. Worker image: ${from} → ${to}. Its saved work, its coder and reviewer models and your Start of the request stay as they were.`,
        }),
      ],
    );
    if (!moved.rows.length) {
      // Nothing was moved. Nothing in this file changes a provisioning job's settings except
      // this move, which needs the lease, and no queued job has publication_started, so the
      // row either left this pass (its lease ran out and another pass took it, or the owner
      // cancelled it) or was changed outside the controller. Only a job this pass still holds
      // is paused, with a text that says what happened; one it no longer holds is left alone.
      const held = (
        await this.db.query(
          "SELECT 1 FROM coding_jobs WHERE id=$1 AND attempt_id=$2 AND lease=$3 AND state='provisioning' AND sandbox_id IS NULL",
          [j.id, j.attempt_id, j.lease],
        )
      ).rows.length;
      opsLog("coding.worker_move_skipped", "warn", {
        ref: j.id,
        state: held ? "paused" : "not_held",
      });
      if (held)
        await this.stopped(
          j,
          "This job's worker image has been retired, and moving it to the current one did not apply, so no coding box was started. Its saved work is kept; resume it to try again",
          false,
        );
      return false;
    }
    j.settings = next;
    opsLog("coding.worker_moved", "info", { ref: j.id });
    return true;
  }
  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    await this.sweepAgentTokens().catch(() => {});
    await this.autoRetryOnce().catch((error) =>
      opsLog("coding.auto_retry_failed", "warn", errorFields(error)),
    );
    await this.continueAfterLifetime().catch((error) =>
      opsLog("coding.box_continue_failed", "warn", errorFields(error)),
    );
    let j: CodingJob | undefined;
    try {
      j = (
        await this.db.query(
          `UPDATE coding_jobs SET lease=$1,lease_until=now()+interval '3 minutes' WHERE id=(SELECT id FROM coding_jobs WHERE (state IN ('provisioning','running','publishing') OR cleanup='pending') AND (lease IS NULL OR lease_until<now()) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,
          [randomUUID()],
        )
      ).rows[0];
      if (!j) {
        j = (
          await this.db.query(
            `UPDATE coding_jobs SET state='provisioning',stage='provisioning',attempt_id=$1,heartbeat_at=$2,attempt_deadline=$3,cleanup='pending',lease=$4,lease_until=now()+interval '3 minutes' WHERE id=(SELECT id FROM coding_jobs WHERE state='queued' AND NOT EXISTS(SELECT 1 FROM coding_jobs WHERE state IN ('provisioning','running','publishing') OR cleanup='pending') ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,
            [
              randomUUID(),
              this.clock(),
              new Date(
                this.clock().getTime() +
                  (this.settings.runtime === "pi"
                    ? BOX_LIFETIME_MS
                    : this.settings.limits!.ms) +
                  300000,
              ),
              randomUUID(),
            ],
          )
        ).rows[0];
        if (!j) return;
        if (!this.allowed(j.user_id)) {
          await this.stopped(
            j,
            "Owner access was revoked before the coding box was started",
            false,
          );
          return;
        }
        try {
          // No box starts before the owner's Start of the exact request (journal 191).
          if (
            j.mode !== "implement" ||
            !(await this.requirements.approved(j))
          ) {
            await this.stopped(
              j,
              "The owner must tap Start on the current request before any work",
              false,
            );
            return;
          }
          // Too little machine time left to do anything and save it: no box (journal 193).
          if (await this.machineSpent(j)) {
            await this.stopped(j, MACHINE_TIME_SPENT, false);
            return;
          }
          const request: SandboxRequest = {
            jobId: j.id,
            attemptId: j.attempt_id,
            token: this.token(j.id, j.attempt_id),
            origin: this.origin,
            image: j.settings.image,
            runtime: j.settings.runtime ?? "node",
            timeoutMinutes: Math.max(
              5,
              Math.ceil(this.attemptMs(j) / 60000) + 5,
            ),
          };
          // A job snapshotted with a worker image no sandbox runs any more (one from before
          // EC2 boxes, or one retired from the coding profile) is paused before anything is
          // launched, so it never blocks the queue.
          if (this.provider.accepts && !this.provider.accepts(request)) {
            // A Pi job can move to the image new jobs use (what coding_job_update with
            // upgradeWorker does, which only a Pi job on a Pi host accepts) when the sandbox
            // runs that image. Any other job keeps the earlier advice (journal 200).
            const movable =
              j.settings.runtime === "pi" &&
              this.settings.runtime === "pi" &&
              !!this.settings.image &&
              this.settings.image !== j.settings.image &&
              this.provider.accepts({ ...request, image: this.settings.image });
            if (!movable) {
              await this.stopped(
                j,
                "This job's worker image is no longer run by the coding sandbox (it predates EC2 boxes or has been retired); start a new coding job to continue",
                false,
              );
              return;
            }
            // A retired image can never run the job, so moving it was the only way on: the
            // host moves it now and launches its box (journal 202).
            if (!(await this.moveRetiredWorker(j))) return;
            request.image = j.settings.image;
          }
          const id = await this.provider.create(request);
          await this.db.query(
            "UPDATE coding_jobs SET sandbox_id=$3 WHERE id=$1 AND attempt_id=$2",
            [j.id, j.attempt_id, id],
          );
        } catch {
          await this.stopped(
            j,
            "Starting the coding box gave an uncertain answer; checking before any new attempt",
          );
        }
        return;
      }
      if (!j.sandbox_id) {
        const found = await this.provider.find(
          j.attempt_id,
          active.includes(j.state)
            ? Math.max(5, Math.ceil(this.attemptMs(j) / 60000) + 5)
            : undefined,
        );
        if (found) {
          await this.db.query(
            "UPDATE coding_jobs SET sandbox_id=$3 WHERE id=$1 AND attempt_id=$2",
            [j.id, j.attempt_id, found],
          );
          j.sandbox_id = found;
        } else if (this.provider.authoritativeFind) {
          // The provider's own record says nothing was launched for this attempt, so there
          // is nothing to clean up; the job pauses for the owner without blocking the queue.
          await this.stopped(
            j,
            "The coding box never started; resume to try again",
            false,
          );
          await this.db.query(
            "UPDATE coding_jobs SET cleanup='complete',summary=CASE WHEN state='paused' THEN 'The coding box never started; resume to try again' ELSE summary END,updated_at=now() WHERE id=$1 AND attempt_id=$2 AND sandbox_id IS NULL AND cleanup='pending' AND state NOT IN ('provisioning','running','publishing')",
            [j.id, j.attempt_id],
          );
          return;
        } else {
          await this.stopped(
            j,
            "The coding box could not be identified; an operator must inspect it before resuming",
          );
          return;
        }
      }
      const state = await this.provider.inspect(j.sandbox_id);
      if (active.includes(j.state)) {
        if (!this.allowed(j.user_id))
          await this.stopped(j, "Owner access revoked; saved work is retained");
        else if (state === "terminal" && this.provider.terminalReason) {
          const reason = await this.provider
            .terminalReason(j.sandbox_id)
            .catch(() => null); // unknown, not "no stated reason"
          const expired =
            new Date(j.attempt_deadline).getTime() <= this.clock().getTime();
          const exitNote = await this.provider
            .exitNote?.(j.sandbox_id)
            .catch(() => undefined);
          await this.stopped(
            j,
            reason ??
              (expired
                ? "The coding box stopped without a result after its time ran out; the cause is unconfirmed, and saved work is retained"
                : `The coding box stopped before a result was recorded${exitNote ? ` (${exitNote})` : ""}; saved work is retained`),
            true,
            undefined,
            // Only a confirmed absence of a provider reason is transient. A Pi box gone after
            // its deadline with no stated reason reached its lifetime (journal 193).
            reason == null && expired && j.settings.runtime === "pi"
              ? "lifetime"
              : reason === undefined && !expired
                ? "sandbox_stopped"
                : undefined,
          );
        } else if (
          new Date(j.attempt_deadline).getTime() <= this.clock().getTime()
        )
          await this.stopped(
            j,
            state === "terminal"
              ? "The coding box stopped without a result after its time ran out; the cause is unconfirmed, and saved work is retained"
              : "Coding time ran out while the coding box was still working; saved work is retained",
            true,
            undefined,
            // The attempt reached its deadline: a Pi box's lifetime (journal 193).
            j.settings.runtime === "pi" ? "lifetime" : undefined,
          );
        else if (state === "terminal")
          await this.stopped(
            j,
            "The coding box stopped before a result was recorded; saved work is retained",
            true,
            undefined,
            "sandbox_stopped",
          );
        else if (
          this.clock().getTime() - new Date(j.heartbeat_at).getTime() >
          180000 +
            // Before the first heartbeat, a provider may need longer to boot (a cold box).
            (j.state === "provisioning"
              ? (this.provider.startupGraceMs?.(j.sandbox_id) ?? 0)
              : 0)
        )
          await this.stopped(
            j,
            "Worker heartbeat was lost before verified completion; saved work is retained",
            true,
            undefined,
            "heartbeat_lost",
          );
        return;
      }
      if (j.cleanup === "pending") {
        if (state === "running") {
          await this.provider.terminate(j.sandbox_id);
          return;
        }
        await this.db.query(
          "UPDATE coding_jobs SET cleanup='complete' WHERE id=$1 AND attempt_id=$2",
          [j.id, j.attempt_id],
        );
      }
      if (j.state === "publishing" && this.allowed(j.user_id)) {
        // Check state again before publication; cancel cannot authorise a new publish.
        const fresh = (
          await this.db.query(
            "UPDATE coding_jobs SET publication_started=true WHERE id=$1 AND state='publishing' RETURNING *",
            [j.id],
          )
        ).rows[0];
        if (!fresh) return;
        let published: { url: string; head: string; tree?: string };
        try {
          published =
            fresh.settings.agentGit && fresh.result?.published
              ? await this.publisher.verifyAgentPublication!(
                  fresh,
                  fresh.result.published,
                )
              : await this.publisher.publish(fresh);
        } catch (error) {
          if (!(error instanceof AgentPublicationMismatch)) throw error;
          // A PR that is not the reviewed artifact is never retried or recorded. The owner is
          // told, since the status message last said the change was being published.
          await this.db.query(
            `WITH changed AS (UPDATE coding_jobs SET state='paused',stage='paused',publication_started=false,summary=$2,updated_at=now() WHERE id=$1 AND state='publishing' RETURNING id)
            INSERT INTO coding_events(job_id,event_key,payload) SELECT id,$3,jsonb_build_object('summary',$2::text) FROM changed ON CONFLICT DO NOTHING`,
            [
              j.id,
              "Agent PR does not match the independently reviewed artifact; inspect it, then resume to republish the reviewed candidate or cancel",
              `publication-paused:${j.revision}:${j.attempt_id}`,
            ],
          );
          return;
        }
        await this.db.query(
          `WITH changed AS (UPDATE coding_jobs SET state='pr_ready',stage='pr_ready',pr_url=$2,head_sha=$3,summary=$6,updated_at=now() WHERE id=$1 AND state='publishing' RETURNING id)
          INSERT INTO coding_events(job_id,event_key,payload) SELECT id,$4,jsonb_build_object('summary',$6::text,'url',$2::text,'tree',$5::text,'coderSummary',$7::text) FROM changed ON CONFLICT DO NOTHING`,
          [
            j.id,
            published.url,
            published.head,
            `${j.attempt_id}:pr`,
            published.tree ?? null,
            j.settings.autoMerge
              ? "Draft PR prepared; checking CI and MR feedback before guarded merge."
              : j.settings.prWorkflow
                ? "Draft PR prepared; collecting CI and MR feedback before asking the owner to merge."
                : "Draft PR prepared; CI and independent review of its head remain required.",
            // The approved candidate's notice is folded into the status message, so the coder's
            // summary travels with the PR notice (journal 115).
            typeof fresh.result?.summary === "string"
              ? fresh.result.summary
              : null,
          ],
        );
        if ((j.settings.autoMerge || j.settings.prWorkflow) && published.tree) {
          await this.automation?.start(
            { ...fresh, head_sha: published.head, pr_url: published.url },
            published.tree,
          );
        }
      } else if (j.state === "publishing") {
        await this.db.query(
          "UPDATE coding_jobs SET state='paused',summary='Owner access revoked; inspect any uncertain PR publication before resuming',updated_at=now() WHERE id=$1 AND state='publishing'",
          [j.id],
        );
      }
    } finally {
      try {
        if (j)
          await this.db.query(
            "UPDATE coding_jobs SET lease=NULL,lease_until=NULL WHERE id=$1 AND lease=$2",
            [j.id, j.lease],
          );
      } finally {
        this.ticking = false;
      }
    }
  }
  /**
   * The owner tapped an answer on a job's question (journal 192). The tap counts only on the
   * delivered message, while the job still waits at the attempt that asked; it becomes one
   * inbox item and queues the job again with its work and sessions. A second tap on the same
   * answer is answered from the record; any other later tap is refused.
   */
  async answerAsk(
    user: string,
    eventId: string,
    index: number,
    chat: string,
    messageId: number,
  ) {
    if (
      !this.allowed(user) ||
      chat !== user ||
      !Number.isSafeInteger(messageId) ||
      messageId <= 0 ||
      !Number.isSafeInteger(index)
    )
      throw new Error("Answer unavailable");
    const event = (
      await this.db.query(
        "SELECT e.event_key,e.delivery,e.payload,j.id AS job_id,j.attempt_id,j.revision,j.question AS asked,j.result->>'askedBy' AS asked_by FROM coding_events e JOIN coding_jobs j ON j.id=e.job_id WHERE e.id=$1 AND j.user_id=$2",
        [eventId, user],
      )
    ).rows[0];
    const option = event?.payload?.options?.[index];
    if (
      !event ||
      event.delivery !== "sent" ||
      Number(event.payload.telegramMessageId) !== messageId ||
      typeof option !== "string"
    )
      throw new Error("Answer unavailable");
    if (event.payload.answer !== undefined) {
      if (event.payload.answer !== index)
        throw new Error("This question was already answered");
      return { status: "answered", duplicate: true, jobId: event.job_id };
    }
    const key = `inbox:ask:${eventId}`;
    const answered = await this.db.query(
      `WITH changed AS (
        UPDATE coding_jobs SET revision=revision+1,state='queued',stage='queued',summary='The owner answered; the job continues',question='',result=NULL,attempt_id=NULL,sandbox_id=NULL,heartbeat_at=NULL,attempt_deadline=NULL,used_models=0,model_busy=false,publication_started=false,lease=NULL,lease_until=NULL,updated_at=now()
        WHERE id=$1 AND user_id=$2 AND revision=$3 AND state='awaiting_input' AND mode='implement' AND attempt_id::text||':finished'=$4 AND ${RESTARTABLE}
          AND EXISTS(SELECT 1 FROM coding_events WHERE id=$5 AND job_id=$1 AND delivery='sent' AND NOT payload ? 'answer')
        RETURNING id,revision,mode
      ), marked AS (
        UPDATE coding_events SET payload=payload || jsonb_build_object('answer',$6::int) WHERE id=$5 AND job_id IN (SELECT id FROM changed) RETURNING job_id
      ), revised AS (
        INSERT INTO coding_revisions(job_id,revision,request_key,message,mode) SELECT id,revision,$7,$8,mode FROM changed RETURNING job_id
      ) INSERT INTO coding_events(job_id,event_key,payload,delivery) SELECT job_id,$7,$9::jsonb,'suppressed' FROM revised RETURNING job_id`,
      [
        event.job_id,
        user,
        event.revision,
        event.event_key,
        eventId,
        index,
        key,
        option,
        JSON.stringify({
          kind: "inbox",
          source: "ask",
          text: option,
          choice: index + 1,
          question: event.payload.question,
          ...(event.asked_by === "reviewer" ? { to: "reviewer" } : {}),
        }),
      ],
    );
    if (!answered.rows.length) {
      const closing = (
        await this.db.query(
          "SELECT 1 FROM coding_jobs WHERE id=$1 AND state='awaiting_input' AND attempt_id::text||':finished'=$2 AND cleanup NOT IN ('none','complete')",
          [event.job_id, event.event_key],
        )
      ).rows.length;
      throw new Error(
        closing
          ? "The job is still closing its last box; tap again in a moment"
          : "This question is no longer open",
      );
    }
    return { status: "answered", duplicate: false, jobId: event.job_id };
  }
  async recoverDelivery() {
    await this.db.query(
      "UPDATE coding_events SET delivery='uncertain' WHERE delivery='sending'",
    );
    // Status leases are left alone: an overlapping gateway may still hold one. A lease left
    // by a stopped process expires within two minutes, and until then it delays only that
    // job's progress (the claim skips it).
  }
  /**
   * After a gateway restart no model call is in flight: a call cut off mid-way never ran
   * its cleanup. Its result is unknown, so it becomes uncertain (never replayed), and the
   * job's model slot is freed so the worker, which survives in its box, can continue.
   * Runs before the worker routes open.
   */
  async recoverModels() {
    // A call this restart cut off is recorded, so the pause it causes can be retried once.
    await this.db.query(
      `WITH interrupted AS (UPDATE coding_model_calls SET state='uncertain' WHERE state='pending' RETURNING id,job_id,attempt_id)
       INSERT INTO coding_events(job_id,event_key,payload,delivery)
       SELECT job_id,attempt_id::text||':request-rejected:'||id::text,
         jsonb_build_object('kind','worker_request_rejected','phase','model','code','gateway_restart','callId',id::text),'suppressed'
       FROM interrupted WHERE attempt_id IS NOT NULL ON CONFLICT DO NOTHING`,
    );
    await this.db.query(
      "UPDATE coding_jobs SET model_busy=false WHERE model_busy",
    );
  }
  /**
   * Delivers the coding outbox, one claim per call (journal 115). Progress-only notices are
   * folded into one status message per job, edited in place until a separate notice for that
   * job (question, approval card, failure or outcome) goes out; the next progress then starts
   * a new status message below it. In quiet hours, progress that would need a new message
   * waits, while edits of a current status message (which do not notify) continue. Pending
   * cancellations for one owner become one summary. Notices claimed together share one
   * outcome: a send whose outcome is unknown makes all of them `uncertain`, never replayed.
   */
  async deliver(
    send: (
      user: string,
      target: import("../delivery-routing.js").Destination,
      text: string,
      approval?: import("./delivery.js").CodingApproval,
      /** Text shown as written, never parsed as markup. */
      plain?: string,
    ) => Promise<unknown>,
    options: {
      /** Edits a status message in place; without it, each progress run is a new message. */
      edit?: (
        user: string,
        messageId: number,
        text: string,
      ) => Promise<unknown>;
      quietHours?: QuietHours;
    } = {},
  ) {
    if (this.delivering) return;
    this.delivering = true;
    try {
      const quiet = inQuietHours(this.clock(), options.quietHours);
      const e = (
        await this.db.query(
          `UPDATE coding_events SET delivery='sending' WHERE id=(SELECT e.id FROM coding_events e JOIN coding_jobs j ON j.id=e.job_id WHERE e.delivery='pending' AND (NOT(e.payload ? 'requirements') OR j.state!='plan_ready' OR j.revision!=(e.payload->'requirements'->>'revision')::int OR (j.cleanup IN ('none','complete') AND (j.lease IS NULL OR j.lease_until<now())))
           AND NOT (e.event_key='cancelled' AND e.created_at>now()-interval '15 seconds')
           AND NOT ($1::boolean AND ${STATUS_NOTICE} AND NOT ($2::boolean AND EXISTS(SELECT 1 FROM coding_events s WHERE s.job_id=e.job_id AND s.event_key='status-message' AND s.payload->>'current'='true')))
           AND NOT (${STATUS_NOTICE} AND EXISTS(SELECT 1 FROM coding_events s WHERE s.job_id=e.job_id AND s.event_key='status-message' AND (s.payload->>'leaseUntil')::timestamptz>now()))
           ORDER BY e.created_at FOR UPDATE OF e SKIP LOCKED LIMIT 1) RETURNING *`,
          [quiet, !!options.edit],
        )
      ).rows[0];
      if (!e) return;
      const ctx = { claimed: [e.id as string], attempted: false };
      try {
        const j = (
          await this.db.query("SELECT * FROM coding_jobs WHERE id=$1", [
            e.job_id,
          ])
        ).rows[0];
        const req = e.payload.requirements;
        const merge = e.payload.merge;
        // A job's question with answers the owner can tap (journal 192).
        const ask =
          typeof e.payload.question === "string" &&
          e.payload.question &&
          Array.isArray(e.payload.options) &&
          e.payload.options.length > 0;
        const status =
          (
            await this.db.query(
              `SELECT ${STATUS_NOTICE} AS status FROM coding_events e JOIN coding_jobs j ON j.id=e.job_id WHERE e.id=$1`,
              [e.id],
            )
          ).rows[0]?.status === true;
        if (
          !this.allowed(j.user_id) ||
          // Progress after the owner cancelled the job is noise.
          (status && j.state === "cancelled") ||
          (merge &&
            (j.state !== "pr_ready" ||
              j.stage !== "awaiting_merge_approval" ||
              j.revision !== merge.revision ||
              j.head_sha !== merge.head)) ||
          (req &&
            (j.state !== "plan_ready" ||
              j.mode !== "plan" ||
              j.revision !== req.revision ||
              j.checkpoint.plan !== req.plan ||
              requirementScope(j) !== req.scope ||
              artifactHash(j.checkpoint) !== req.artifact))
        ) {
          await this.db.query(
            "UPDATE coding_events SET delivery='suppressed' WHERE id=$1",
            [e.id],
          );
          return;
        }
        if (status) {
          await this.deliverStatus(e, j, send, options, quiet, ctx);
          return;
        }
        if (e.event_key === "cancelled") {
          await this.deliverCancellations(e, j, send, ctx);
          return;
        }
        await this.closeStatus(e.id);
        const id = (model: string) => Array.from(model).slice(0, 60).join("");
        // Telegram counts UTF-16 units, so emoji-heavy text is cut by units, not characters.
        const units = (text: string, max: number) => {
          let out = "";
          for (const ch of Array.from(text)) {
            if (out.length + ch.length > max) break;
            out += ch;
          }
          return out;
        };
        // The Start card (journal 191): the goal, who builds and reviews it, one Start button.
        // The goal and model ids are the owner's and the profile's text: cut first, then sent
        // as written, so neither markup in them nor a cut through it changes the card.
        const goal = String(j.objective)
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .slice(0, 2)
          .join("\n");
        const caption = req ? "**Ready to start**" : undefined;
        const plain = req
          ? `${units(goal, 300)}\n\nCoder: ${id(j.settings.model)}. Reviewer: ${id(j.settings.reviewerModel)}.`
          : undefined;
        // Without the owner-merge workflow no Merge card repeats the coder's summary, so the
        // first PR notice carries it, whole like the Merge card.
        const coderSummary =
          !req &&
          !merge &&
          e.event_key.endsWith(":pr") &&
          j.settings.prWorkflow !== "owner_merge"
            ? typeof e.payload.coderSummary === "string"
              ? e.payload.coderSummary
              : e.event_key === `${j.attempt_id}:pr`
                ? j.result?.summary
                : undefined
            : undefined;
        ctx.attempted = true;
        const sent = await send(
          j.user_id,
          codingDestination(e.payload),
          caption ??
            [
              `Coding job ${e.job_id}`,
              // In full: the summary and the question are bounded where they are written
              // (a report's summary is at most 4,000 characters), and a long message is
              // sent in parts. A cut here once hid the coder's question (journal 238).
              typeof e.payload.summary === "string"
                ? e.payload.summary
                : undefined,
              typeof e.payload.question === "string"
                ? e.payload.question
                : undefined,
              // The answers are listed in full too: a button may shorten its label.
              ask
                ? (e.payload.options as string[])
                    .map((option, i) => `${i + 1}. ${option}`)
                    .join("\n")
                : undefined,
              e.payload.url,
              typeof coderSummary === "string" && coderSummary
                ? `Coder's own summary (not verified by Chief): ${coderSummary}`
                : undefined,
            ]
              .filter(Boolean)
              .join("\n\n"),
          req
            ? { kind: "requirements", id: e.id }
            : merge
              ? { kind: "merge", id: e.id }
              : ask
                ? { kind: "ask", id: e.id, options: e.payload.options }
                : undefined,
          plain,
        );
        if (req || merge || ask) {
          const receipt = sent as { message_id?: number } | undefined;
          if (
            !Number.isSafeInteger(receipt?.message_id) ||
            receipt!.message_id! <= 0
          )
            throw new Error("Requirement delivery receipt unavailable");
          // A merge card stays valid only while the job remains at that exact head.
          await this.db.query(
            "UPDATE coding_events SET payload=payload || jsonb_build_object('telegramMessageId',$2::bigint,'confirmUntil',$3::text) WHERE id=$1",
            [
              e.id,
              receipt!.message_id,
              new Date(
                this.clock().getTime() + (merge ? 7 * 86400000 : 86400000),
              ).toISOString(),
            ],
          );
        }
        await this.markSent(ctx.claimed);
        // Close again after the send: with overlapping gateways, another process may have
        // taken the lease and opened a new status message between the first close and the
        // send. Needs no lease; the notice is already sent, so a failure here changes nothing.
        await this.closeStatus(e.id).catch(() => {});
      } catch {
        await this.db.query(
          "UPDATE coding_events SET delivery=$2 WHERE id=ANY($1::uuid[]) AND delivery='sending'",
          [ctx.claimed, ctx.attempted ? "uncertain" : "pending"],
        );
      }
    } finally {
      this.delivering = false;
    }
  }
  private async markSent(ids: string[]) {
    await this.db.query(
      "UPDATE coding_events SET delivery='sent' WHERE id=ANY($1::uuid[]) AND delivery='sending'",
      [ids],
    );
  }
  /**
   * A separate notice ends the job's current status message; later progress goes below it.
   * It takes no lease, so it never waits; `closedAt` lets a status delivery already in
   * flight see the close and not reopen the message (`saveStatus`).
   */
  private async closeStatus(eventId: string) {
    await this.db.query(
      `INSERT INTO coding_events(job_id,event_key,payload,delivery) SELECT job_id,'status-message',jsonb_build_object('current',false,'lines','[]'::jsonb,'total',0,'separateAt',created_at::text,'closedAt',clock_timestamp()::text),'suppressed' FROM coding_events WHERE id=$1
       ON CONFLICT(job_id,event_key) DO UPDATE SET payload=coding_events.payload || jsonb_build_object('current',false,'closedAt',clock_timestamp()::text,'separateAt',GREATEST((coding_events.payload->>'separateAt')::timestamptz,(EXCLUDED.payload->>'separateAt')::timestamptz)::text)`,
      [eventId],
    );
  }
  /**
   * Saves the anchor under this delivery's lease. Keeps `separateAt`; a missing messageId
   * clears the old one. A close at or after the lease was taken stays closed, and a save
   * whose lease has been lost (expired and taken by another process) writes nothing.
   */
  private async saveStatus(
    job: string,
    anchor: StatusAnchor,
    lease: string,
  ): Promise<boolean> {
    return (
      (
        await this.db.query(
          `UPDATE coding_events SET payload=(payload - 'messageId') || $2::jsonb
         || CASE WHEN (payload->>'closedAt')::timestamptz>=(payload->>'leasedAt')::timestamptz THEN '{"current":false}'::jsonb ELSE '{}'::jsonb END
       WHERE job_id=$1 AND event_key='status-message' AND payload->>'lease'=$3 RETURNING id`,
          [job, JSON.stringify(anchor), lease],
        )
      ).rows.length === 1
    );
  }
  /** Folds the job's run of pending progress, up to its next separate notice, into its status message. */
  private async deliverStatus(
    e: any,
    j: CodingJob,
    send: (
      user: string,
      target: import("../delivery-routing.js").Destination,
      text: string,
    ) => Promise<unknown>,
    options: {
      edit?: (
        user: string,
        messageId: number,
        text: string,
      ) => Promise<unknown>;
    },
    quiet: boolean,
    ctx: { claimed: string[]; attempted: boolean },
  ) {
    // One deliverer per job's status message, even across overlapping gateway processes:
    // the anchor's read, edit or send, and save happen under a short lease on its row.
    const lease = randomUUID();
    const leased = (
      await this.db.query(
        `INSERT INTO coding_events(job_id,event_key,payload,delivery) VALUES($1,'status-message',jsonb_build_object('current',false,'lines','[]'::jsonb,'total',0,'lease',$2::text,'leaseUntil',(now()+interval '2 minutes')::text,'leasedAt',clock_timestamp()::text),'suppressed')
         ON CONFLICT(job_id,event_key) DO UPDATE SET payload=coding_events.payload || jsonb_build_object('lease',$2::text,'leaseUntil',(now()+interval '2 minutes')::text,'leasedAt',clock_timestamp()::text)
         WHERE NOT (coding_events.payload ? 'leaseUntil') OR (coding_events.payload->>'leaseUntil')::timestamptz<now() RETURNING id`,
        [e.job_id, lease],
      )
    ).rows.length;
    if (!leased) {
      // Another deliverer holds it; nothing was attempted, so these wait for the next tick.
      await this.db.query(
        "UPDATE coding_events SET delivery='pending' WHERE id=ANY($1::uuid[]) AND delivery='sending'",
        [ctx.claimed],
      );
      return;
    }
    try {
      await this.foldStatus(e, j, send, options, quiet, ctx, lease);
    } finally {
      await this.db.query(
        "UPDATE coding_events SET payload=payload - 'lease' - 'leaseUntil' WHERE job_id=$1 AND event_key='status-message' AND payload->>'lease'=$2",
        [e.job_id, lease],
      );
    }
  }
  private async foldStatus(
    e: any,
    j: CodingJob,
    send: (
      user: string,
      target: import("../delivery-routing.js").Destination,
      text: string,
    ) => Promise<unknown>,
    options: {
      edit?: (
        user: string,
        messageId: number,
        text: string,
      ) => Promise<unknown>;
    },
    quiet: boolean,
    ctx: { claimed: string[]; attempted: boolean },
    lease: string,
  ) {
    const following = (
      await this.db.query(
        `SELECT e.id,${STATUS_NOTICE} AS status FROM coding_events e JOIN coding_jobs j ON j.id=e.job_id
         WHERE e.job_id=$1 AND e.delivery='pending' AND e.created_at>=(SELECT created_at FROM coding_events WHERE id=$2)
         ORDER BY e.created_at,e.id LIMIT 50`,
        [e.job_id, e.id],
      )
    ).rows;
    const run: string[] = [];
    for (const r of following) {
      if (r.status !== true) break;
      run.push(r.id);
    }
    if (run.length) {
      const more = new Set(
        (
          await this.db.query(
            "UPDATE coding_events SET delivery='sending' WHERE id=ANY($1::uuid[]) AND delivery='pending' RETURNING id",
            [run],
          )
        ).rows.map((r: { id: string }) => r.id),
      );
      ctx.claimed.push(...run.filter((id) => more.has(id)));
    }
    // Progress held over quiet hours is superseded by a separate notice already sent after it.
    const superseded = new Set(
      (
        await this.db.query(
          `UPDATE coding_events e SET delivery='suppressed' FROM coding_events s
           WHERE e.id=ANY($1::uuid[]) AND e.delivery='sending' AND s.job_id=e.job_id AND s.event_key='status-message'
           AND s.payload ? 'separateAt' AND e.created_at<=(s.payload->>'separateAt')::timestamptz RETURNING e.id`,
          [ctx.claimed],
        )
      ).rows.map((r: { id: string }) => r.id),
    );
    ctx.claimed = ctx.claimed.filter((id) => !superseded.has(id));
    if (!ctx.claimed.length) return;
    const fresh: StatusLine[] = (
      await this.db.query(
        "SELECT event_key,payload,created_at FROM coding_events WHERE id=ANY($1::uuid[]) ORDER BY created_at,id",
        [ctx.claimed],
      )
    ).rows.map((r: any) => ({
      at: new Date(r.created_at).toISOString(),
      text: statusLine(r.event_key, r.payload),
    }));
    const anchor = (
      await this.db.query(
        "SELECT payload FROM coding_events WHERE job_id=$1 AND event_key='status-message'",
        [e.job_id],
      )
    ).rows[0]?.payload as StatusAnchor | undefined;
    const current =
      options.edit &&
      anchor?.current === true &&
      Number.isSafeInteger(anchor.messageId) &&
      anchor.messageId! > 0
        ? anchor
        : undefined;
    const total = (current?.total ?? 0) + fresh.length;
    // Oldest lines go first until the text is one Telegram message, so it stays editable.
    const { lines, text } = fitStatus(
      e.job_id,
      [...(current?.lines ?? []), ...fresh],
      total,
    );
    if (current) {
      // The intended text is saved first: if this edit fails or its outcome is lost, the next edit shows it.
      const saved = await this.saveStatus(
        e.job_id,
        {
          messageId: current.messageId,
          current: true,
          lines,
          total,
        },
        lease,
      );
      if (!saved) {
        // The lease was lost (expired and taken by another process): nothing was attempted.
        await this.db.query(
          "UPDATE coding_events SET delivery='pending' WHERE id=ANY($1::uuid[]) AND delivery='sending'",
          [ctx.claimed],
        );
        return;
      }
      ctx.attempted = true;
      try {
        await options.edit!(j.user_id, current.messageId!, text);
        await this.markSent(ctx.claimed);
        return;
      } catch (error) {
        if (!(error instanceof StatusMessageGone)) throw error;
        // Telegram refused the edit, so nothing changed; a new status message replaces it.
        ctx.attempted = false;
        await this.saveStatus(
          e.job_id,
          { current: false, lines, total },
          lease,
        );
      }
    }
    if (quiet) {
      // A new message would notify the owner at night: hold the run until quiet hours end.
      await this.db.query(
        "UPDATE coding_events SET delivery='pending' WHERE id=ANY($1::uuid[]) AND delivery='sending'",
        [ctx.claimed],
      );
      return;
    }
    ctx.attempted = true;
    const receipt = (await send(
      j.user_id,
      codingDestination(e.payload),
      text,
    )) as { message_id?: number } | undefined;
    const id = receipt?.message_id;
    const saved = await this.saveStatus(
      e.job_id,
      Number.isSafeInteger(id) && id! > 0
        ? { messageId: id, current: true, lines, total }
        : { current: false, lines, total },
      lease,
    );
    // The message went out but its id was not recorded: it is an orphan, never edited again.
    if (!saved)
      opsLog("coding.status_lease_lost", "warn", {
        taskId: e.job_id,
        messages: ctx.claimed.length,
      });
    await this.markSent(ctx.claimed);
  }
  /** One summary for the owner's pending cancellations instead of one notice per job. */
  private async deliverCancellations(
    e: any,
    j: CodingJob,
    send: (
      user: string,
      target: import("../delivery-routing.js").Destination,
      text: string,
    ) => Promise<unknown>,
    ctx: { claimed: string[]; attempted: boolean },
  ) {
    const others = (
      await this.db.query(
        `UPDATE coding_events e SET delivery='sending' FROM coding_jobs j
         WHERE j.id=e.job_id AND j.user_id=$1 AND e.event_key='cancelled' AND e.delivery='pending' AND e.id<>$2
         RETURNING e.id,e.job_id`,
        [j.user_id, e.id],
      )
    ).rows as { id: string; job_id: string }[];
    ctx.claimed.push(...others.map((r) => r.id));
    const jobs = [e.job_id as string, ...others.map((r) => r.job_id)];
    const objectives = new Map<string, string>(
      (
        await this.db.query(
          "SELECT id,objective FROM coding_jobs WHERE id=ANY($1::uuid[]) AND user_id=$2",
          [jobs, j.user_id],
        )
      ).rows.map((r: { id: string; objective: string }) => [
        r.id,
        Array.from(String(r.objective).split("\n")[0]!.trim())
          .slice(0, 80)
          .join(""),
      ]),
    );
    ctx.attempted = true;
    await send(
      j.user_id,
      codingDestination(e.payload),
      jobs.length === 1
        ? `Coding job ${e.job_id}\n\n${String(e.payload.summary ?? "").slice(0, 1500)}`
        : `**${jobs.length} coding jobs cancelled**\n${jobs.map((id) => `• ${objectives.get(id) || "Coding job"} (job ${id})`).join("\n")}\n\nTheir coding boxes are cleaned up separately.`,
    );
    await this.markSent(ctx.claimed);
  }
}
