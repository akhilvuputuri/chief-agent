const DEFAULT_LIMITS = { field: 8000, total: 12000 };
// Email reads return whole messages, attachment text and a full search page by design
// (src/gmail.ts bounds each result below `total`); every other tool keeps the default limits.
const EMAIL_LIMITS = { field: 20_000, total: 110_000 };
// The shell bounds its own result: the first 12,000 and last 4,000 characters of each stream,
// with the file that holds the rest named after them (src/shell-tool.ts). Under the default
// limits a longer output reached the model as the first 10,000 characters of the serialised
// result, without the end of the output or the file's name (journal 224). This total is
// above what two full streams serialise to, so the result is never cut a second time.
const SHELL_LIMITS = { field: 8000, total: 220_000 };
// file_read shows at most 50,000 characters as serialised (src/home-files.ts).
const FILE_READ_LIMITS = { field: 60_000, total: 70_000 };
// agentwatch_read returns at most 50,000 characters of JSON whole, and saves a longer answer
// to a file whose name it gives (src/agentwatch-read.ts).
const AGENTWATCH_LIMITS = { field: 12_000, total: 70_000 };
// Web reads and searches bound their own results: web_read and source_read return one
// SOURCE_PAGE_CHARS page and compute nextOffset from it (src/tools.ts), and a search returns
// every result its provider sent (src/providers.ts). Under the default limits a page was cut
// again to 8,000 characters after that offset was computed, and later search results were
// lost (journal 254).
const WEB_LIMITS = { field: Infinity, total: Infinity };
// A helper's report reaches the coordinator whole: the report is the helper's answer, and the
// default total cut a long one to its first 10,000 characters (journal 263). An alignment
// report is read in pages that already carry their own nextOffset (src/alignment.ts).
const REPORT_LIMITS = { field: Infinity, total: Infinity };
const LIMITS: Record<string, { field: number; total: number }> = {
  gmail_search: EMAIL_LIMITS,
  gmail_thread: EMAIL_LIMITS,
  gmail_read: EMAIL_LIMITS,
  gmail_attachment: EMAIL_LIMITS,
  shell: SHELL_LIMITS,
  file_read: FILE_READ_LIMITS,
  agentwatch_read: AGENTWATCH_LIMITS,
  web_read: WEB_LIMITS,
  source_read: WEB_LIMITS,
  web_search: WEB_LIMITS,
  agent_run: REPORT_LIMITS,
  job_alignment_read: REPORT_LIMITS,
};
/** Longest payload field and serialised result an operation's projection keeps whole. */
export function projectionLimits(operation: string) {
  return LIMITS[operation] ?? DEFAULT_LIMITS;
}
/** Model-facing projections; complete results remain in runtime_calls. */
export function projectObservation(
  operation: string,
  value: any,
  observationId?: string,
): any {
  const result = value?.result ?? value;
  let projected: any = result;
  if (operation === "finish_turn" && result?.answer) {
    projected = {
      recorded: true,
      sectionCount: result.answer.sections?.length ?? 0,
      recordCount: result.answer.records?.length ?? 0,
      notice:
        "Full answer envelope is stored. Use observation_read with this observationId and offsets for follow-ups.",
    };
  } else if (operation.startsWith("work_") && result?.task) {
    projected = compactWork(result);
  } else if (Array.isArray(result)) {
    projected = result.map((item) =>
      item && typeof item === "object" ? compactRecord(item) : item,
    );
  } else if (operation === "job_analyze" && result?.role) {
    projected = {
      role: compactRecord(result.role),
      instruction:
        "These are analysis inputs, not a completed assessment. Use explicit memories from current context; retrieve the full observation if needed.",
    };
  }
  const limits = projectionLimits(operation);
  // Trim payload fields before serialization so identifiers at the end survive.
  if (projected && !Array.isArray(projected) && typeof projected === "object") {
    projected = { ...projected };
    for (const key of ["content", "description", "text"]) {
      if (
        typeof projected[key] === "string" &&
        projected[key].length > limits.field
      ) {
        projected[key] = projected[key].slice(0, limits.field);
        projected.truncated = true;
      }
    }
  }
  const serialized = JSON.stringify(projected);
  if (serialized && serialized.length > limits.total)
    projected = {
      ...(projected && !Array.isArray(projected)
        ? Object.fromEntries(
            [
              "id",
              "sourceId",
              "sourceUrl",
              "url",
              "revision",
              "total",
              "nextOffset",
            ]
              .filter((k) => projected[k] !== undefined)
              .map((k) => [k, projected[k]]),
          )
        : {}),
      excerpt: serialized.slice(0, 10000),
      truncated: true,
      notice:
        "Full result is stored. Use observation_read with observationId and offset to retrieve more.",
    };
  return {
    ...(value?.receiptId ? { receiptId: value.receiptId } : {}),
    ...(observationId ? { observationId } : {}),
    result: projected,
  };
}
function compactRecord(item: any) {
  const { user_id, created_at, updated_at, ...rest } = item;
  return {
    ...rest,
    ...(typeof rest.description === "string"
      ? {
          description: rest.description.slice(0, 200),
          descriptionTruncated: rest.description.length > 200,
        }
      : {}),
  };
}
export function compactWork(snapshot: any) {
  if (!snapshot) return null;
  return {
    task: {
      id: snapshot.task.id,
      revision: snapshot.task.revision,
      objective: snapshot.task.objective,
      request: snapshot.task.request,
      status: snapshot.task.status,
      pause_reason: snapshot.task.pause_reason,
    },
    counts: snapshot.counts,
    steps: snapshot.steps.map((s: any) => ({
      key: s.key,
      title: s.title,
      status: s.status,
      verification: s.verification,
      expected_operation: s.expected_operation,
      result: s.result.slice(0, 250),
    })),
    notice:
      "Compact current state. Work updates do not repeat receipt history. Read original observations for exact evidence.",
  };
}
