import { linkResolve } from "./link-schema.js";
import { linkSchemas } from "./links-schema.js";
import { singaporeSchemas } from "./singapore/schema.js";
import { mcpTools, mcpRead, mcpWrite, mcpOperation } from "./mcp-schema.js";
import {
  start as gatherStart,
  revise as gatherRevise,
  status as gatherStatus,
  progress as gatherProgress,
  search as gatherSearch,
  emailFiles as gatherEmailFiles,
  capture as gatherCapture,
  match as gatherMatch,
  check as gatherCheck,
  block as gatherBlock,
  finish as gatherFinish,
  browser as gatherBrowser,
} from "./gathering/schema.js";
import { TOOL_DOMAINS } from "./tool-domains.js";
import { publicBrowserCommand } from "./public-browser/commands.js";
import { IBKR_QUERY_TOOLS } from "./ibkr/catalogue.js";
import {
  canvasCreate,
  canvasUpdate,
  canvasRead,
  canvasList,
} from "./canvas-schema.js";
import type { Answer } from "./answer.js";
import {
  alignmentStart,
  alignmentResume,
  alignmentRead,
  alignmentInput,
  alignmentReport,
} from "./alignment-schema.js";
import { agentRun, agentReport } from "./agent-schema.js";
import { researchReport } from "./research-schema.js";
import { mediaReport } from "./media-schema.js";
import { calendarDraft } from "./calendar-draft.js";
import {
  subscriptionRecord,
  subscriptionList,
  subscriptionSettings,
  subscriptionInvoices,
  subscriptionSummary,
  subscriptionSummarySet,
} from "./subscription-schema.js";
import { parcelRecord, parcelList, parcelMatch } from "./parcel-schema.js";
import {
  responsibilityCreate,
  responsibilityUpdate,
  responsibilityList,
  responsibilityHistory,
  responsibilityReport,
} from "./responsibility-schema.js";
import {
  libraryAvailability,
  libraryCheck,
  libraryShelf,
} from "./library-schema.js";
import { z } from "zod";
import {
  codingStart,
  codingStatus,
  codingReply,
  codingCancel,
  codingResume,
  codingModels,
  codingModelSet,
  codingJobUpdate,
} from "./coding/schema.js";
const id = z.string().uuid();
// Singapore-time monitoring window; end < start runs past midnight, 24:00 = end of day.
const monitoringWindow = z
  .object({
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    end: z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/),
    days: z
      .array(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]))
      .min(1)
      .max(7)
      .nullable()
      .optional(),
  })
  .strict();
const text = z.string().min(1).max(20000);
// A file space handle, or with a home directory a file's path (src/file-space.ts).
const fileId = z.string().min(1).max(1000);
/** The coordinator's shell (src/shell-tool.ts): one command run with bash on Chief's machine. */
export const shellAction = z
  .object({
    operation: z.literal("shell"),
    command: z.string().min(1).max(20000),
    // Absolute, or relative to the shell's home directory; that directory when omitted.
    cwd: z.string().min(1).max(500).optional(),
    // Seconds before the command and everything it started are stopped; 120 when omitted.
    // The time counts against the turn's allocation (15 minutes by default), so the most a
    // single command may ask for leaves room for the turn to use its result.
    timeoutSeconds: z.number().int().min(1).max(600).optional(),
  })
  .strict();
/** The coordinator's browser (src/browser-tool.ts); one tool, its fields by action. */
export const browserAction = z
  .object({
    operation: z.literal("browser"),
    action: z.enum([
      "open",
      "read",
      "snapshot",
      "click",
      "fill",
      "press",
      "scroll",
      "back",
      "wait",
      "print",
      "screenshot",
      "download",
      "close",
    ]),
    // open: exactly one of url, messageIds (with account), fileId and html.
    url: z.string().min(1).max(4000).optional(),
    account: z.string().min(1).max(254).optional(),
    messageIds: z
      .array(z.string().regex(/^[a-f0-9]{1,64}$/i))
      .min(1)
      .max(25)
      .optional(),
    fileId: fileId.optional(),
    html: z.string().min(1).max(5_000_000).optional(),
    remoteImages: z.boolean().optional(),
    offset: z.number().int().min(0).max(200_000).optional(),
    ref: z
      .string()
      .regex(/^@?e\d{1,6}$/)
      .optional(),
    text: z.string().max(4000).optional(),
    key: z
      .string()
      .regex(/^[A-Za-z0-9+]{1,30}$/)
      .optional(),
    direction: z.enum(["up", "down", "left", "right"]).optional(),
    pixels: z.number().int().min(1).max(10_000).optional(),
    ms: z.number().int().min(1).max(10_000).optional(),
    paper: z.enum(["A4", "Letter", "Legal", "A3", "A5", "Tabloid"]).optional(),
    landscape: z.boolean().optional(),
    marginMm: z.number().min(0).max(50).optional(),
    background: z.boolean().optional(),
    scale: z.number().min(0.1).max(2).optional(),
    pageRanges: z
      .string()
      .regex(/^[\d\s,-]{1,100}$/)
      .optional(),
    headerFooter: z.boolean().optional(),
    fullPage: z.boolean().optional(),
    name: z.string().min(1).max(200).optional(),
  })
  .strict();
export const status = z.enum([
  "saved",
  "interested",
  "applied",
  "interviewing",
  "offer",
  "rejected",
  "archived",
]);
const skillKey = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,49}(?:\/[a-z][a-z0-9-]{0,47})?$/);
const workKey = z.string().regex(/^[a-z0-9_-]{1,60}$/);
const workSteps = z
  .array(
    z
      .object({
        key: workKey,
        title: z.string().min(1).max(300),
        verification: z.enum(["evidence", "action", "analysis"]),
        expectedOperation: z
          .string()
          .regex(/^[a-z_]{1,60}$/)
          .optional(),
      })
      .strict(),
  )
  .min(1)
  .max(100)
  .refine(
    (steps) =>
      steps.every((s) => s.verification !== "action" || !!s.expectedOperation),
    "Action steps require expectedOperation",
  )
  .refine(
    (x) => new Set(x.map((s) => s.key)).size === x.length,
    "Unique step keys required",
  );
export const action = z.discriminatedUnion("operation", [
  linkResolve,
  ...singaporeSchemas,
  mcpTools,
  mcpRead,
  mcpWrite,
  mcpOperation,
  ...linkSchemas,
  z
    .object({
      operation: z.literal("conversation_search"),
      query: z.string().min(1).max(300),
    })
    .strict(),
  z
    .object({
      operation: z.literal("memory_recall"),
      query: z.string().min(1).max(500),
      limit: z.number().int().min(1).max(20).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("conversation_read"),
      id: z.string().uuid(),
      offset: z.number().int().min(0).max(10000000).default(0),
    })
    .strict(),
  canvasCreate,
  canvasUpdate,
  canvasRead,
  canvasList,
  alignmentStart,
  alignmentResume,
  alignmentRead,
  alignmentInput,
  alignmentReport,
  agentRun,
  agentReport,
  researchReport,
  mediaReport,
  calendarDraft.extend({ operation: z.literal("calendar_draft") }).strict(),
  z
    .object({ operation: z.literal("calendar_revoke"), approvalId: id })
    .strict(),
  libraryCheck,
  libraryAvailability,
  libraryShelf,
  z
    .object({
      operation: z.literal("observation_read"),
      id,
      offset: z.number().int().min(0).default(0),
    })
    .strict(),
  z
    .object({
      operation: z.literal("source_read"),
      id,
      offset: z.number().int().min(0).default(0),
    })
    .strict(),
  z
    .object({
      operation: z.literal("work_start"),
      objective: z.string().min(1).max(4000),
      steps: workSteps,
    })
    .strict(),
  z
    .object({
      operation: z.literal("work_revise"),
      id,
      objective: z.string().min(1).max(4000),
      steps: workSteps,
    })
    .strict(),
  z
    .object({
      operation: z.literal("work_status"),
      id: z.string().uuid().optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("work_step"),
      id,
      key: workKey,
      status: z.enum(["pending", "done", "blocked"]),
      result: z.string().max(6000),
      proofs: z.array(id).max(30).default([]),
    })
    .strict(),
  z
    .object({
      operation: z.literal("work_evidence"),
      id,
      sourceId: id,
      claim: z.string().min(1).max(2000),
      sourceQuote: z.string().min(1).max(4000),
      applicability: z.enum(["matched", "unverified", "mismatch"]),
      reason: z.string().min(1).max(2000),
    })
    .strict(),
  z.object({ operation: z.literal("work_yield"), id }).strict(),
  z.object({ operation: z.literal("work_cancel"), id }).strict(),
  z
    .object({
      operation: z.literal("item_save"),
      kind: z.enum(["task", "note"]),
      title: z.string().trim().min(1).max(300),
      content: z.string().max(6000).default(""),
      dueAt: z.string().datetime({ offset: true }).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("item_list"),
      kind: z.enum(["task", "note"]).optional(),
      status: z.enum(["open", "done", "archived"]).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("item_update"),
      id,
      title: z.string().trim().min(1).max(300).optional(),
      content: z.string().max(6000).optional(),
      status: z.enum(["open", "done", "archived"]).optional(),
      dueAt: z.string().datetime({ offset: true }).nullable().optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("schedule_create"),
      kind: z.enum(["reminder", "briefing"]),
      content: z.string().trim().min(1).max(2000),
      schedule: z.string().trim().min(1).max(150),
      includeEmail: z.boolean().default(false),
      includeCalendar: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      operation: z.literal("routine_create"),
      name: z.string().trim().min(1).max(150),
      instruction: z.string().trim().min(1).max(12000),
      schedule: z.string().trim().min(1).max(150),
      missedPolicy: z.enum(["latest", "skip"]).default("latest"),
      command: z.string().trim().min(1).max(20000).optional(),
      onOutput: z.enum(["send", "wake"]).default("wake"),
    })
    .strict(),
  z.object({ operation: z.literal("routine_list") }).strict(),
  z.object({ operation: z.literal("routine_history"), id }).strict(),
  z
    .object({
      operation: z.literal("routine_update"),
      id,
      name: z.string().trim().min(1).max(150).optional(),
      instruction: z.string().trim().min(1).max(12000).optional(),
      schedule: z.string().trim().min(1).max(150).optional(),
      status: z.enum(["scheduled", "paused", "cancelled"]).optional(),
      missedPolicy: z.enum(["latest", "skip"]).optional(),
      // An empty string removes the command: the routine is a model turn again.
      command: z.string().trim().max(20000).optional(),
      onOutput: z.enum(["send", "wake"]).optional(),
    })
    .strict(),
  z.object({ operation: z.literal("schedule_list") }).strict(),
  z
    .object({
      operation: z.literal("watchlist_add"),
      query: z.string().trim().min(1).max(100),
      exchange: z.string().trim().min(1).max(100).optional(),
      dropPct: z.number().min(0.1).max(50).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("watchlist_update"),
      id,
      dropPct: z.number().min(0.1).max(50).nullable().optional(),
      status: z.enum(["active", "paused"]).optional(),
      window: monitoringWindow.nullable().optional(),
    })
    .strict(),
  z.object({ operation: z.literal("watchlist_remove"), id }).strict(),
  z
    .object({
      operation: z.literal("news_source_add"),
      site: z.string().trim().min(3).max(300),
      name: z.string().trim().min(1).max(80).optional(),
    })
    .strict(),
  z.object({ operation: z.literal("news_source_remove"), id }).strict(),
  z
    .object({
      operation: z.literal("news_settings"),
      deliveryTime: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .nullable()
        .optional(),
      topics: z
        .array(z.string().trim().min(1).max(60))
        .max(20)
        .nullable()
        .optional(),
      itemsPerEdition: z.number().int().min(1).max(5).optional(),
      enabled: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("feed_read"),
      kind: z.enum(["news", "markets", "updates"]),
      id: z.string().uuid(),
      offset: z.number().int().min(0).default(0),
    })
    .strict(),
  z.object({ operation: z.literal("news_status") }).strict(),
  z.object({ operation: z.literal("news_edition_now") }).strict(),
  z.object({ operation: z.literal("watchlist_list") }).strict(),
  z
    .object({
      operation: z.literal("stock_rule_add"),
      scope: z.enum(["item", "holdings", "watchlist"]),
      itemId: id.optional(),
      direction: z.enum(["below", "above"]),
      reference: z.enum([
        "prev_close",
        "avg_cost",
        "avg_12w",
        "avg_26w",
        "avg_52w",
        "low_12w",
        "low_26w",
        "low_52w",
        "high_12w",
        "high_26w",
        "high_52w",
        "all_time_low",
        "all_time_high",
      ]),
      marginPct: z.number().min(0).max(90).optional(),
      basis: z.enum(["intraday", "close"]),
      notify: z.enum(["cross", "daily"]).optional(),
      label: z.string().trim().min(1).max(200),
    })
    .strict(),
  z.object({ operation: z.literal("stock_rule_list") }).strict(),
  z
    .object({
      operation: z.literal("stock_rule_update"),
      id,
      status: z.enum(["active", "paused"]).optional(),
      marginPct: z.number().min(0).max(90).optional(),
      notify: z.enum(["cross", "daily"]).optional(),
      label: z.string().trim().min(1).max(200).optional(),
    })
    .strict(),
  z.object({ operation: z.literal("stock_rule_remove"), id }).strict(),
  z
    .object({
      operation: z.literal("stock_lookup"),
      query: z.string().trim().min(1).max(100).optional(),
      exchange: z.string().trim().min(1).max(100).optional(),
      id: id.optional(),
    })
    .strict(),
  z.object({ operation: z.literal("portfolio_read") }).strict(),
  z.object({ operation: z.literal("portfolio_status") }).strict(),
  z.object({ operation: z.literal("portfolio_connect") }).strict(),
  z.object({ operation: z.literal("portfolio_disconnect") }).strict(),
  z
    .object({
      operation: z.literal("google_connect"),
      account: z.enum(["gmail", "gmail_secondary", "calendar", "sheets"]),
    })
    .strict(),
  z
    .object({
      operation: z.literal("portfolio_ibkr_query"),
      tool: z.enum(IBKR_QUERY_TOOLS),
      arguments: z
        .record(z.string(), z.unknown())
        .refine((v) => JSON.stringify(v).length <= 4000, "arguments too large")
        .optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("portfolio_order_draft"),
      symbol: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9.\- ]{1,12}$/),
      exchange: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9.\-]{1,20}$/)
        .optional(),
      side: z.enum(["BUY", "SELL"]),
      quantity: z.number().int().min(1).max(100000),
      orderType: z.enum(["LIMIT", "MARKET"]),
      limitPrice: z.number().positive().finite().optional(),
      timeInForce: z.enum(["DAY", "GTC", "OVT", "OND", "OPG"]).optional(),
    })
    .strict(),
  z.object({ operation: z.literal("portfolio_order_drafts") }).strict(),
  z
    .object({
      operation: z.literal("portfolio_order_draft_delete"),
      id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    })
    .strict(),
  z
    .object({
      operation: z.literal("watchlist_settings"),
      defaultDropPct: z.number().min(0.1).max(50).optional(),
      paused: z.boolean().optional(),
      pollMinutes: z.number().int().min(5).max(240).optional(),
      includeExtended: z.boolean().optional(),
      window: monitoringWindow.nullable().optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("schedule_update"),
      id,
      status: z.enum(["paused", "cancelled", "scheduled"]).optional(),
      schedule: z.string().trim().min(1).max(150).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("calendar_list"),
      start: z.string().datetime({ offset: true }),
      end: z.string().datetime({ offset: true }),
    })
    .strict(),
  z.object({ operation: z.literal("daily_sync") }).strict(),

  z.object({ operation: z.literal("skill_list") }).strict(),
  z
    .object({
      operation: z.literal("skill_read"),
      key: skillKey,
      offset: z.number().int().min(0).max(32000).optional(),
    })
    .strict(),
  z
    .object({ operation: z.literal("skill_version_read"), key: skillKey, id })
    .strict(),
  z.object({ operation: z.literal("skill_history"), key: skillKey }).strict(),
  z
    .object({
      operation: z.literal("skill_draft"),
      key: skillKey,
      content: z.string().trim().min(1).max(12000),
      reason: z.string().trim().min(1).max(1000),
    })
    .strict(),
  z
    .object({
      operation: z.literal("skill_evaluate"),
      id,
      report: z.string().trim().min(40).max(6000),
    })
    .strict(),
  z.object({ operation: z.literal("skill_activate"), id }).strict(),
  z.object({ operation: z.literal("prep_list"), id: id.optional() }).strict(),
  z
    .object({
      operation: z.literal("prep_task_read"),
      id,
      offset: z.number().int().min(0).default(0),
      version: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("prep_save"),
      id,
      topic: z.string().trim().min(1).max(200),
      importance: z.enum(["required", "preferred", "inferred"]),
      sourceId: id.optional(),
      sourceQuote: z.string().min(1).max(2000),
      assessment: z.enum(["strength", "gap", "unknown"]),
      evidence: z.string().max(4000).default(""),
      question: z.string().max(1000).default(""),
    })
    .strict(),
  z
    .object({
      operation: z.literal("prep_task_save"),
      topic: z.string().trim().min(1).max(200),
      exercise: z.string().min(1).max(4000),
      completionCriteria: z.string().min(1).max(2000),
      priority: z.enum(["high", "medium", "low"]),
      status: z.enum(["todo", "doing", "done"]).optional(),
      links: z
        .array(
          z
            .object({
              scopeId: id,
              jobId: id,
              preparationId: z.string().trim().min(1).max(60),
            })
            .strict(),
        )
        .min(1)
        .max(16)
        .optional(),
    })
    .strict(),
  subscriptionRecord,
  subscriptionList,
  subscriptionSettings,
  subscriptionInvoices,
  subscriptionSummary,
  subscriptionSummarySet,
  gatherStart,
  gatherRevise,
  gatherStatus,
  gatherProgress,
  gatherSearch,
  gatherEmailFiles,
  gatherCapture,
  gatherMatch,
  gatherCheck,
  gatherBlock,
  gatherFinish,
  gatherBrowser,
  parcelRecord,
  codingStart,
  codingStatus,
  codingReply,
  codingCancel,
  codingResume,
  codingModels,
  codingModelSet,
  codingJobUpdate,
  responsibilityCreate,
  responsibilityUpdate,
  responsibilityList,
  responsibilityHistory,
  responsibilityReport,
  parcelList,
  parcelMatch,
  z.object({ operation: z.literal("sheet_sync") }).strict(),
  z.object({ operation: z.literal("gmail_accounts") }).strict(),
  z
    .object({
      operation: z.literal("gmail_search"),
      account: z.string().min(1).max(254).optional(),
      query: z.string().min(1).max(500),
      pageToken: z.string().max(1000).optional(),
      pageSize: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("gmail_read"),
      account: z.string().min(1).max(254).optional(),
      // Exactly one of messageId and messageIds; the Gmail adapter rejects both or neither.
      messageId: z
        .string()
        .regex(/^[a-f0-9]{1,64}$/i)
        .optional(),
      // Bounded by the longest text a read can return (BODY_MAX in src/gmail.ts).
      offset: z.number().int().min(0).max(2_000_000).optional(),
      messageIds: z
        .array(z.string().regex(/^[a-f0-9]{1,64}$/i))
        .min(1)
        .max(25)
        .optional(),
      // With a single messageId only; the Gmail adapter rejects them with messageIds.
      links: z.boolean().optional(),
      // Positions in the link and attachment lists; neither list can be longer than the
      // response it comes from (2 MB), so that bounds them.
      linksOffset: z.number().int().min(0).max(2_000_000).optional(),
      attachmentsOffset: z.number().int().min(0).max(2_000_000).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("gmail_attachment"),
      account: z.string().min(1).max(254).optional(),
      messageId: z.string().regex(/^[a-f0-9]{1,64}$/i),
      // A part ID as Gmail gives it and gmail_read lists it, "" for the top-level part
      // (PART_ID in src/gmail.ts).
      partId: z.string().regex(/^(?:\d{1,5}(?:\.\d{1,5}){0,15})?$/),
      // Bounded, as gmail_read's offset is, by the longest text the tool can return: a
      // 20 MB text file (ATTACHMENT_MAX in src/gmail.ts) decodes to at most that many.
      offset: z
        .number()
        .int()
        .min(0)
        .max(20 * 1024 * 1024)
        .optional(),
      // Puts the attachment's bytes in the file space instead of returning its text.
      toFile: z.boolean().optional(),
    })
    .strict(),
  z.object({ operation: z.literal("file_list") }).strict(),
  z
    .object({
      operation: z.literal("file_send"),
      fileIds: z.array(fileId).min(1).max(10),
      caption: z.string().min(1).max(1024).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("file_save"),
      fileId,
      name: z.string().min(1).max(200).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("file_zip"),
      fileIds: z.array(fileId).min(2).max(50),
      name: z.string().min(1).max(200),
    })
    .strict(),
  z
    .object({
      operation: z.literal("file_merge"),
      fileIds: z.array(fileId).min(2).max(50),
      name: z.string().min(1).max(200),
    })
    .strict(),
  browserAction,
  shellAction,
  // The file tools beside the shell (src/home-files.ts): a text file on Chief's machine by
  // its path, absolute or relative to the home.
  z
    .object({
      operation: z.literal("file_read"),
      path: z.string().min(1).max(1000),
      // The first line to show, counted from 1; the first line when omitted.
      offset: z.number().int().min(1).optional(),
      limit: z.number().int().min(1).max(2000).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("file_write"),
      path: z.string().min(1).max(1000),
      content: z.string().max(200_000),
    })
    .strict(),
  z
    .object({
      operation: z.literal("file_edit"),
      path: z.string().min(1).max(1000),
      oldText: z.string().min(1).max(100_000),
      newText: z.string().max(100_000),
      replaceAll: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("gmail_thread"),
      account: z.string().min(1).max(254).optional(),
      threadId: z.string().regex(/^[a-f0-9]{1,64}$/i),
    })
    .strict(),
  z
    .object({
      operation: z.literal("gmail_recall"),
      query: z.string().min(1).max(500),
      keywords: z.array(z.string().min(1).max(500)).min(1).max(3).optional(),
      limit: z.number().int().min(1).max(10).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("job_save"),
      title: z.string().min(1).max(300),
      company: z.string().min(1).max(300),
      url: z.string().url().optional(),
      description: text.optional(),
    })
    .strict(),
  z
    .object({ operation: z.literal("job_list"), status: status.optional() })
    .strict(),
  z
    .object({
      operation: z.literal("job_update"),
      id,
      status: status.optional(),
      notes: text.optional(),
    })
    .strict(),
  z.object({ operation: z.literal("job_analyze"), id }).strict(),
  z.object({ operation: z.literal("job_delete"), id }).strict(),
  z
    .object({
      operation: z.literal("memory_set"),
      key: z.string().regex(/^[a-z_]{1,50}$/),
      value: z.string().min(1).max(4000),
    })
    .strict(),
  z.object({ operation: z.literal("memory_list") }).strict(),
  // What is waiting on the owner (src/open-loops.ts), for a run that has no conversation.
  z.object({ operation: z.literal("open_loops") }).strict(),
  // The owner said to forget something, or that it is wrong: the key is retired as theirs,
  // so the learner does not bring it back (docs/learning.md#correcting-memory-in-conversation).
  // A forgotten fact comes back only by saving it again; a forgotten procedure only through a
  // coding session.
  z
    .object({
      operation: z.literal("memory_forget"),
      key: z.string().regex(/^[a-z0-9_:.-]{1,80}$/),
      reason: z.string().min(1).max(300).optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("web_search"),
      query: z.string().min(1).max(500),
    })
    .strict(),
  z
    .object({ operation: z.literal("web_read"), url: z.string().url() })
    .strict(),
  z
    .object({
      operation: z.literal("public_browser"),
      command: publicBrowserCommand,
    })
    .strict(),
  z
    .object({
      operation: z.literal("tools_load"),
      domains: z.array(z.enum(TOOL_DOMAINS)).min(1).max(TOOL_DOMAINS.length),
    })
    .strict(),
]);
export type Action = z.infer<typeof action>;
/** An image supplied for the current turn only; bytes are never persisted in history or traces. */
export interface ImageAttachment {
  /** Per-turn attachment ID the media agent reads; invalid after the turn ends. */
  id: string;
  name: string;
  mimeType: string;
  bytes: number;
  data: string; // base64
  sha256?: string;
}
export interface AgentRequest {
  runId: string;
  /** Stable per-owner provider cache key. Provider prompt caches are partitioned by it. */
  cacheKey?: string;
  capability: string;
  message: string;
  images?: ImageAttachment[];
  history: unknown[];
  historyOmitted?: number;
  /** Character limits for compaction and refusal; defaults are context.ts's constants. */
  contextLimits?: { compaction: number; hard: number };
  /** Keep reasoning on this turn's earlier steps, for prompt caching (journal 108). */
  keepTurnReasoning?: boolean;
  /** Set internally when kept reasoning was dropped to avoid compaction. */
  reasoningDropped?: boolean;
  /** Older-history allowance set by the turn's first call; 0 once dropped (journal 104). */
  historyAllowance?: number;
  /** Stable start of this foreground exchange, including all absorbed follow-ups. */
  turnStart?: number;
  managedDelivery?: boolean;
  conversationSummary?: string;
  shouldYield?: () => boolean;
  /** Host-claimed ordered inputs at a safe boundary. No model-supplied identity. */
  steer?: () => Promise<Array<{ id: string; message: string }>>;
  afterTool?: (operation: string) => void;
  modelSignal?: AbortSignal;
  memories: { key: string; value: string }[];
  /** Facts and lessons learned from completed work, within the selection budget. */
  learned?: import("./memory.js").LearnedItem[];
  runtime?: {
    context: string;
    tools?: import("./model.js").ToolDefinition[];
    /** Every enabled definition, for specialist delegation, when tools are domain-limited. */
    allTools?: import("./model.js").ToolDefinition[];
  };
  /** Adds tool domains for the rest of this turn (issue #77). */
  loadTools?: (domains: string[]) => Promise<{
    loaded: string[];
    offered: number;
    unavailable?: string[];
    note?: string;
  }>;
  specialist?: "research" | "job_alignment" | "media" | "agent";
  systemInstructions?: string;
  /** Host-resolved model ID for a child run (from a model tier or a host override), never a raw tool argument. */
  childModel?: string;
  /**
   * A host-decided first step (Telegram topics, phase 2): the run starts by dispatching this
   * call instead of asking the model for it. It is journaled like any model-made call, so
   * history, approvals and later steps are unchanged; the model takes over from the result.
   */
  firstCall?: { name: "agent_run"; arguments: string; reason: string };
  /** Reasoning effort for this run's model calls; medium when unset. */
  effort?: import("./model.js").ReasoningEffort;
  /**
   * Asked when the model requests tools, while they run. Returns a higher effort for the
   * next model call, or undefined to keep the current one. Never lowers effort.
   */
  escalateEffort?: (
    progress: import("./effort.js").EffortProgress,
  ) => Promise<import("./model.js").ReasoningEffort | undefined>;
  executeResearch?: (run: string, input: unknown) => Promise<unknown>;
  /** Dispatches a domain agent's call under its child run, after the host checks that run's granted tools. */
  executeAgent?: (run: string, input: unknown) => Promise<unknown>;
  /** Frees what a finished domain agent's run held on the host, such as its browser session. */
  releaseAgent?: (run: string) => Promise<void>;
  /** Current host state a domain agent needs (for example pending Calendar approvals), by agent ID. */
  agentState?: (agentId: string) => Promise<unknown>;
  refreshContext?: () => Promise<void>;
  /**
   * Told each coordinator model call just before it is sent (never a child's), so a /btw aside
   * can send the same prefix and read the prompt cache it writes (src/aside.ts).
   */
  onModelCall?: (call: import("./aside.js").ModelCall) => void;
  execution?: import("./execution.js").Execution;
  execute?: (input: unknown) => Promise<unknown>;
  signal?: AbortSignal;
  progress?: (text: string) => Promise<void>;
  /**
   * Telegram live typing: receives the finish_turn reply while the model writes it. Only an
   * owner's foreground turn gets one; children, routines and background runs never do.
   */
  draft?: import("./live-reply.js").LiveReplySink;
}
export interface AgentResponse extends Answer {
  reply: string;
  history: unknown[];
  interrupted?: boolean;
  undeliveredMessageIndices?: number[];
  stopReason?: import("./execution.js").StopReason;
  /** finish_turn's silent, as the model gave it; the host decides whether it applies. */
  silent?: boolean;
  /** finish_turn's answer controls, as the model gave them; the host decides which apply. */
  choices?: import("./answer-controls.js").AnswerControls["choices"];
  poll?: import("./answer-controls.js").AnswerControls["poll"];
  request?: import("./answer-controls.js").AnswerControls["request"];
  copy?: import("./answer-controls.js").AnswerControls["copy"];
  /** finish_turn's reactOnly, as the model gave it; the host decides whether it applies. */
  reactOnly?: (typeof import("./answer.js").ACKNOWLEDGEMENT_REACTIONS)[number];
}
export const agentResponse = z.object({
  interrupted: z.boolean().optional(),
  reply: z.string().max(50000),
  history: z.array(z.unknown()).max(1000),
});
