import { z } from "zod";
import { configuredTiers, type ModelTier } from "./model-policy.js";
import { REASONING_EFFORTS } from "./model.js";

/**
 * The one delegation tool. Generic by design: the agent type decides what it needs, and any IDs
 * or links it should work on travel in the objective or context as ordinary text.
 */
export const agentRun = z
  .object({
    operation: z.literal("agent_run"),
    type: z.string().regex(/^([a-z][a-z0-9-]{0,47}\/)?[a-z][a-z0-9-]{0,47}$/),
    objective: z.string().min(1).max(2000),
    context: z.string().max(4000).default(""),
    // Only tiers the reviewed model policy maps are offered.
    model: z.enum(configuredTiers() as [ModelTier, ...ModelTier[]]).optional(),
    effort: z.enum(REASONING_EFFORTS).optional(),
  })
  .strict();
export type AgentRun = z.infer<typeof agentRun>;

const UUID_TEXT =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** An ID a helper cites. Written with words around it ("observation <id> (search result)"), it is that ID. */
const citedId = z.preprocess((value) => {
  const ids = typeof value === "string" ? value.match(UUID_TEXT) : null;
  return ids?.length === 1 ? ids[0]!.toLowerCase() : value;
}, z.string().uuid());

/**
 * findings/v1: the general report contract any plugin agent can use. It sets no length limits:
 * they refuse a correct report, and nothing downstream needs one (journal 263).
 */
export const agentReport = z
  .object({
    operation: z.literal("agent_report"),
    status: z.enum(["complete", "partial", "blocked"]),
    summary: z.string().min(1),
    findings: z
      .array(
        z
          .object({
            text: z.string().min(1),
            sourceId: citedId.optional(),
            quote: z.string().min(1).optional(),
            observationId: citedId.optional(),
          })
          .strict(),
      )
      // A summary with nothing to list under it is a whole report.
      .default([]),
    /** IDs of records this agent created, changed or relied on, exactly as its tools returned them. */
    refs: z.array(z.string().min(1)),
    /** A question only the owner can answer; the coordinator asks it. */
    needsOwner: z.string().optional(),
  })
  .strict();
export type AgentReport = z.infer<typeof agentReport>;

/** Helper report tools, whose input is read with modelInput before it is validated. */
export const REPORT_OPERATIONS = new Set([
  "agent_report",
  "research_report",
  "media_report",
  "job_alignment_report",
]);

/**
 * A report tool's input read the way models write it, before the schema checks it: `null` in a
 * field the schema marks optional (and not nullable) means the field is absent, and an array
 * or object sent as JSON text is decoded. Everything else is left for the schema to judge.
 * Report tools only: on a write tool, a `null` may mean "clear this", not "leave it out".
 */
export function modelInput(schema: z.ZodTypeAny, value: unknown): unknown {
  if (
    schema instanceof z.ZodDiscriminatedUnion &&
    value &&
    typeof value === "object"
  ) {
    const option = schema.optionsMap.get(
      (value as Record<string, unknown>)[schema.discriminator] as string,
    );
    return option ? modelInput(option, value) : value;
  }
  let s = schema;
  while (
    s instanceof z.ZodOptional ||
    s instanceof z.ZodDefault ||
    s instanceof z.ZodNullable ||
    s instanceof z.ZodEffects
  )
    s = s instanceof z.ZodEffects ? s.innerType() : s._def.innerType;
  if (
    typeof value === "string" &&
    (s instanceof z.ZodArray || s instanceof z.ZodObject)
  )
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object") value = parsed;
    } catch {
      // Not JSON text: the schema refuses the string with its own message.
    }
  if (s instanceof z.ZodArray && Array.isArray(value)) {
    const element = s.element as z.ZodTypeAny;
    return value.map((v) => modelInput(element, v));
  }
  if (
    s instanceof z.ZodObject &&
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    const shape = s.shape as Record<string, z.ZodTypeAny>;
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      const field = shape[key];
      if (v === null && field?.isOptional() && !field.isNullable()) continue;
      out[key] = field ? modelInput(field, v) : v;
    }
    return out;
  }
  return value;
}
