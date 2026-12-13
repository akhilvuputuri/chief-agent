import { squadState } from "./squad-schema.js";
import { boundedArray } from "../bounded-array.js";
import { runtimeMemory } from "./memory-schema.js";
import { z } from "zod";
import { MAX_OUTPUT_TOKENS } from "../model.js";
import { reportLimits, reportDocument } from "@chief-agent/pi-runtime/report";

/**
 * How long before its attempt's deadline a Pi worker stops by itself, so the session and the
 * workspace it saves reach the host while the host still accepts them (journal 193). A
 * paused finish the host receives this close to the deadline means the box reached its
 * lifetime. It covers one session upload, one snapshot and one checkpoint.
 */
export const BOX_SAVE_MS = 300_000;
/** The header a reviewer request names its round's candidate in (journal 192). */
export const candidateHeader = "x-chief-candidate";
const id = z.string().uuid();
export const codingStart = z
  .object({
    operation: z.literal("coding_start"),
    requestKey: z.string().min(1).max(100),
    objective: z.string().min(1),
    context: z.string().default(""),
  })
  .strict();
export const codingStatus = z
  .object({ operation: z.literal("coding_status"), id: id.optional() })
  .strict();
export const codingReply = z
  .object({
    operation: z.literal("coding_reply"),
    id,
    baseRevision: z.number().int().positive(),
    requestKey: z.string().min(1).max(100),
    message: z.string().min(1),
    /** Only when the owner explicitly asked, in this conversation, to resume or answer this job. */
    confirmStale: z.boolean().optional(),
  })
  .strict();
export const codingCancel = z
  .object({ operation: z.literal("coding_cancel"), id })
  .strict();
export const codingResume = z
  .object({
    operation: z.literal("coding_resume"),
    id,
    baseRevision: z.number().int().positive(),
    requestKey: z.string().min(1).max(100),
    /** Only when the owner explicitly asked, in this conversation, to resume this job. */
    confirmStale: z.boolean().optional(),
  })
  .strict();
export const codingModels = z
  .object({
    operation: z.literal("coding_models"),
    list: z.boolean().optional(),
  })
  .strict();
export const codingModelSet = z
  .object({
    operation: z.literal("coding_model_set"),
    role: z.enum(["coder", "reviewer"]),
    model: z.string().min(1).max(120),
  })
  .strict();
export const codingJobUpdate = z
  .object({
    operation: z.literal("coding_job_update"),
    id,
    baseRevision: z.number().int().positive(),
    requestKey: z.string().min(1).max(100),
    /** Only after the owner asked for this change on this job, and confirmed it if unclear. */
    ownerConfirmed: z.literal(true),
    coderModel: z.string().min(1).max(120).optional(),
    reviewerModel: z.string().min(1).max(120).optional(),
    /** Move a stopped Pi job to the worker image new jobs use, keeping its work. */
    upgradeWorker: z.literal(true).optional(),
  })
  .strict();
export const codingAction = z.discriminatedUnion("operation", [
  codingStart,
  codingStatus,
  codingReply,
  codingCancel,
  codingResume,
  codingModels,
  codingModelSet,
  codingJobUpdate,
]);
export type CodingAction = z.infer<typeof codingAction>;

/** A coder's answer to one pull request review thread, as its report document holds it. */
const threadAnswer = z
  .object({
    /** The id of a comment in the thread, as the review feedback gave it. */
    comment: z.number().int().positive(),
    reply: z.string().min(1).max(reportLimits.threadReply),
    resolve: z.boolean(),
  })
  .strict();
/**
 * An answer as the job keeps it: with the hash of the done report it came from, so the host
 * can tell an answer it already carried out from a later one, even with the same words.
 */
const savedThreadAnswer = threadAnswer
  .extend({ report: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();
export type ThreadAnswer = z.infer<typeof savedThreadAnswer>;

export const checkpoint = z
  .object({
    plan: z.string().max(reportLimits.document).default(""),
    patch: z.string().max(10_000_000).default(""),
    summary: z.string().max(4000).default(""),
    squadState: squadState.optional(),
    runtimeMemory: runtimeMemory.optional(),
    /** A Pi job's state between attempts (journal 192); the sessions themselves are stored apart. */
    piState: z
      .object({
        version: z.literal(1),
        phase: z.enum(["build", "review"]).optional(),
        /** Inbox events already in the coder's session. */
        delivered: boundedArray(z.string().uuid()).default([]),
        /**
         * The commit the saved files are against (journal 193). After a conflict the job's
         * base moves to main while its saved work is still on the old base, until the worker
         * rebases it.
         */
        base: z
          .string()
          .regex(/^[a-f0-9]{40}$/)
          .optional(),
        /**
         * Files a rebase left conflicted, until the coder is told about them: git's status
         * code ("us" is main, "them" the change) and whether the file has conflict markers.
         */
        conflicts: boundedArray(
          z
            .object({
              path: z.string().min(1).max(240),
              status: z.enum(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]),
              markers: z.boolean(),
            })
            .strict(),
          { max: 500 },
        ).optional(),
        /** The candidate the reviewer last judged, so the next round reads what changed since. */
        reviewed: z
          .object({
            hash: z.string().regex(/^[a-f0-9]{64}$/),
            base: z.string().regex(/^[a-f0-9]{40}$/),
            patch: z.string().max(10_000_000),
            verdict: z.enum(["APPROVE", "REQUEST_CHANGES"]).optional(),
            /** A hash of that round's findings: the owner decides only when they repeat. */
            findings: z
              .string()
              .regex(/^[a-f0-9]{64}$/)
              .optional(),
          })
          .strict()
          .optional(),
        /**
         * Where a new box continues (journal 192): the coder finished this candidate and it
         * waits for review, or the reviewer approved it and it waits to be finished.
         */
        next: z
          .object({
            step: z.enum(["review", "finish"]),
            hash: z.string().regex(/^[a-f0-9]{64}$/),
          })
          .strict()
          .optional(),
        reportDocument: z
          .object({
            version: z.literal(1),
            hash: z.string().regex(/^[a-f0-9]{64}$/),
            kind: z.enum(["done", "review", "ask"]),
            summary: z.string().max(reportLimits.summary),
            detail: z.string().max(reportLimits.document),
            verdict: z.enum(["APPROVE", "REQUEST_CHANGES"]).optional(),
            ask: z.string().max(reportLimits.ask).optional(),
            options: boundedArray(
              z
                .string()
                .min(1)
                .max(reportLimits.option)
                // One line, as a button shows it.
                .regex(/^[^\n\r]*$/),
              { max: reportLimits.options },
            ).optional(),
            threads: boundedArray(threadAnswer, {
              max: reportLimits.threads,
            }).optional(),
          })
          .strict()
          .refine((d) => {
            try {
              return reportDocument(d).hash === d.hash;
            } catch {
              return false;
            }
          }, "Report document identity/content invalid")
          .optional(),
        /**
         * The coder's answers to pull request review threads (journal 238), the latest for
         * each comment and the latest answer last, kept across the review that replaces its
         * report. The host carries them out once the candidate is published and CI has passed.
         */
        threads: boundedArray(savedThreadAnswer, {
          max: reportLimits.threads,
        }).optional(),
      })
      .strict()
      .optional(),
    files: boundedArray(
      z
        .object({
          path: z.string().min(1).max(240),
          content: z.string().max(1_000_000).nullable(),
          mode: z.enum(["100644", "100755"]).optional(),
        })
        .strict(),
      { max: 500 },
    ).default([]),
  })
  .strict();
export const outcome = z
  .object({
    /** `no_change`: the coder found nothing to change; the job stops with its summary. */
    kind: z.enum([
      "awaiting_input",
      "candidate",
      "paused",
      "failed",
      "no_change",
    ]),
    summary: z.string().min(1).max(4000),
    question: z.string().max(2000).default(""),
    /** Answers the owner can tap for a Pi ask (journal 192). */
    options: boundedArray(
      z
        .string()
        .min(1)
        .max(reportLimits.option)
        // One line, as a button shows it.
        .regex(/^[^\n\r]*$/),
      { max: reportLimits.options },
    ).optional(),
    /** Which session asked the question, so the owner's answer goes back to it. */
    askedBy: z.enum(["coder", "reviewer"]).optional(),
    checkpoint,
    /** Receipts from the legacy runtimes; a Pi coder runs the tests itself (journal 192). */
    checks: boundedArray(
      z
        .object({
          command: z.string().max(100),
          exitCode: z.number().int(),
          output: z.string().max(8000),
        })
        .strict(),
      { max: 4 },
    ).default([]),
    review: z
      .object({
        verdict: z.enum(["APPROVE", "REQUEST_CHANGES"]),
        findings: z.string().max(reportLimits.document),
        model: z.string().max(120),
        patchHash: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict()
      .optional(),
    /** The draft PR an agent-git worker pushed and opened; the host verifies it before recording. */
    published: z
      .object({
        url: z
          .string()
          .max(300)
          .regex(
            /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9][0-9]*$/,
          ),
        head: z.string().regex(/^[a-f0-9]{40}$/),
      })
      .strict()
      .optional(),
  })
  .strict();
export type Checkpoint = z.infer<typeof checkpoint>;
export type Outcome = z.infer<typeof outcome>;
export const workerEvent = z
  .object({
    key: z.string().min(1).max(100),
    stage: z.enum(["planning", "implementing", "verifying", "reviewing"]),
    summary: z.string().min(1).max(2000),
  })
  .strict();

/** Catalog context windows snapshotted for a Pi job's selected models. */
export const codingContextWindows = z
  .record(
    z.string().min(1).max(120),
    z.number().int().min(1024).max(100_000_000),
  )
  .refine((value) => Object.keys(value).length <= 3, "Too many models");
export const codingSettings = z
  .object({
    repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
    branch: z.literal("main"),
    image: z
      .string()
      .regex(/^ghcr\.io\/[a-z0-9/_.-]+@sha256:[a-f0-9]{64}$/)
      .or(z.literal("")),
    model: z.string().min(1).max(120),
    reviewerModel: z.string().min(1).max(120),
    /** The legacy squad's planner; a Pi job is one coder and one reviewer (journal 193). */
    leaderModel: z.string().min(1).max(120).optional(),
    squad: z.boolean().optional(),
    autoMerge: z.boolean().optional(),
    runtime: z.enum(["node", "python", "pi"]).optional(),
    harnessVersion: z.literal(2).optional(),
    effort: z.enum(["low", "medium", "high"]),
    // Coder allowance (journal 156).
    maxOutputTokens: z
      .number()
      .int()
      .positive()
      .max(MAX_OUTPUT_TOKENS)
      .optional(),
    /** Reviewer allowance; defaults to the coder allowance capped at the earlier 16,000. */
    reviewerMaxOutputTokens: z
      .number()
      .int()
      .positive()
      .max(MAX_OUTPUT_TOKENS)
      .optional(),
    contextWindows: codingContextWindows.optional(),
    /** Host-only: Pi PRs collect GitHub review feedback, then merge only after the owner confirms. */
    prWorkflow: z.literal("owner_merge").optional(),
    /** Host-only: the sandbox commits, pushes its branch and opens the draft PR with a scoped agent token. */
    agentGit: z.boolean().optional(),
    /** Host-only operator switch (default on): re-queue a job once after a classified transient pause. */
    autoRetryTransientOnce: z.boolean().optional(),
    /**
     * The legacy runtimes' per-attempt time, model-call and tool-call allowances. A Pi job has
     * none: a box has a fixed lifetime and the job eight hours of machine time from each owner
     * Start or resume (journal 193).
     */
    limits: z
      .object({
        ms: z.number().int().positive().max(14_400_000),
        // Raised from 400 and 1000 when coding moved to EC2 boxes (no 45-minute CodeBuild cap).
        models: z.number().int().positive().max(2000),
        tools: z.number().int().positive().max(5000),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.runtime === "pi" && value.limits !== undefined)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "A Pi job has no time or call limits; its box lifetime and machine time bound it",
      });
    if (value.runtime === "pi" && value.leaderModel !== undefined)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A Pi job has no planner model",
      });
    if (value.runtime !== "pi" && value.limits === undefined)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "The legacy runtimes need their limits",
      });
    if (
      (value.maxOutputTokens !== undefined ||
        value.reviewerMaxOutputTokens !== undefined) &&
      value.runtime !== "pi"
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Explicit output allowance belongs to the Pi profile",
      });
    if (value.contextWindows !== undefined && value.runtime !== "pi")
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Model context windows belong to the Pi profile",
      });
    if (
      value.agentGit &&
      (value.runtime !== "pi" || value.prWorkflow !== "owner_merge")
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Agent git publication requires the Pi owner-merge profile",
      });
    if (value.prWorkflow !== undefined && value.runtime !== "pi")
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Owner-confirmed merge belongs to the Pi profile",
      });
    if (
      value.runtime === "pi" &&
      (value.squad || value.harnessVersion || value.autoMerge)
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Pi is a separate draft-only runtime profile",
      });
    if (
      value.harnessVersion === 2 &&
      (value.runtime !== "python" || value.squad !== true)
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Working-state harness requires the Python squad",
      });
  });
export type CodingSettings = z.infer<typeof codingSettings>;
/**
 * The host's time limit for one model call: at least 100 tokens a second of its allowance,
 * never below 5 minutes. The worker waits a minute longer for the reply.
 */
export function modelCallTimeoutMs(allowance: number) {
  return Math.max(300000, allowance * 10);
}
/** The output allowance for one model role of a job (the legacy squad's leader has the coder's). */
export function outputAllowance(
  settings: Pick<CodingSettings, "maxOutputTokens" | "reviewerMaxOutputTokens">,
  role: "coder" | "reviewer",
) {
  const coder = settings.maxOutputTokens ?? 8000;
  return role === "reviewer"
    ? (settings.reviewerMaxOutputTokens ?? Math.min(coder, 16000))
    : coder;
}
