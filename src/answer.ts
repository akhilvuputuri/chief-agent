import { canvasRef } from "./canvas-schema.js";
import {
  answerControls,
  controlRules,
  type AnswerControls,
} from "./answer-controls.js";
import { z } from "zod";

// Optional presentation data, never an instruction to fetch, mutate or approve records.
export const recordRef = z
  .object({
    kind: z.enum(["role", "item", "schedule", "calendar_draft"]),
    id: z.string().uuid(),
  })
  .strict();
export const answerFields = {
  canvases: z.array(canvasRef).max(10).optional(),
  records: z.array(recordRef).max(200).optional(),
  numbers: z
    .array(
      z
        .object({
          label: z.string().min(1).max(120),
          value: z.string().min(1).max(120),
        })
        .strict(),
    )
    .max(20)
    .optional(),
  sections: z
    .array(
      z
        .object({
          title: z.string().min(1).max(120),
          body: z.string().min(1).max(20000),
        })
        .strict(),
    )
    .max(30)
    .optional(),
  sources: z
    .array(
      z
        .object({
          label: z.string().min(1).max(200),
          url: z
            .string()
            .url()
            .max(2000)
            .regex(/^https?:\/\//i),
        })
        .strict(),
    )
    .max(50)
    .optional(),
};
export const answerSchema = z
  .object({ reply: z.string().min(1).max(50000), ...answerFields })
  .strict();
const finishShape = answerSchema.extend({
  reason: z.enum(["answer", "awaiting_user", "awaiting_approval"]),
  ...answerControls,
  silent: z
    .boolean()
    .optional()
    .describe(
      "Only in a run of a scheduled routine, or a run a command asked for with chief wake: true when this run found nothing the owner needs to hear. Nothing is sent; reply is then one line saying what was checked. Ignored anywhere else.",
    ),
});
/** finish_turn, with the rules that span fields (answer-controls.ts). */
export const finishSchema = finishShape.superRefine(controlRules);
export type Answer = z.infer<typeof answerSchema>;
export type RecordRef = z.infer<typeof recordRef>;
export type Delivery = Answer & {
  /** Host-only outcome and transport metadata; answerSchema rejects these from a model. */
  reason?: string;
  threadId?: number;
  destination?: import("./delivery-routing.js").Destination;
  sourceLabel?: string;
  runId?: string;
  notices?: string[];
  /**
   * Host-only: a scheduled routine's run that finished with nothing to report. Set by the
   * host from finish_turn's silent, only for a routine's run that ended with an answer.
   */
  silent?: boolean;
  /** Host-only delivery fence; never accepted from a model answer. */
  inputRevision?: number;
  voiceReply?: boolean;
  /** Owner-input controls the host kept from finish_turn (answer-controls.ts). */
  choices?: AnswerControls["choices"];
  poll?: AnswerControls["poll"];
  request?: AnswerControls["request"];
  copy?: AnswerControls["copy"];
};
