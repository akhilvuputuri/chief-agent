import { z } from "zod";
const uuid = z.string().uuid();
export const mediaAssignment = z
  .object({
    operation: z.literal("media_delegate"),
    objective: z.string().min(1).max(2000),
    context: z.string().max(4000),
    attachmentIds: z.array(uuid).max(4),
    sourceIds: z.array(uuid).max(4),
  })
  .strict();
// No length limits on what the helper writes: one refused a correct reading (journal 263).
export const mediaTarget = z
  .object({
    targetId: uuid,
    kind: z.enum(["image", "document"]),
    status: z.enum(["complete", "partial", "blocked"]),
    summary: z.string().min(1),
    facts: z.array(
      z
        .object({
          text: z.string().min(1),
          reference: z.string(),
          confidence: z.enum(["high", "medium", "low"]),
        })
        .strict(),
    ),
    quotes: z.array(
      z.object({ sourceId: uuid, quote: z.string().min(1) }).strict(),
    ),
    omissions: z.string(),
    uncertainty: z.string(),
  })
  .strict();
export const mediaReport = z
  .object({
    operation: z.literal("media_report"),
    targets: z.array(mediaTarget).min(1).max(8),
  })
  .strict();
export type MediaTarget = z.infer<typeof mediaTarget>;
/** The media specialist reads stored text only; it has no web or write access. */
export const mediaReads = new Set(["source_read"]);
