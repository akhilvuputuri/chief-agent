import { z } from "zod";
import { opsLog } from "./ops-log.js";

// Optional answer controls on finish_turn. Each is owner INPUT, never authority: a tapped
// choice, a poll vote or a picked location comes back as the owner's next message through the
// same durable intake as typed text. The host keeps the labels server-side; callback data
// carries only a host id, so no model text can ever reach an approval handler's prefix.
const label = (max: number) => z.string().trim().min(1).max(max);
export const answerControls = {
  choices: z
    .array(label(64))
    .min(2)
    .max(4)
    .optional()
    .describe(
      "awaiting_user only: 2-4 short answers to the ONE question your reply asks, shown as tap buttons plus Other…; a tap returns as the owner's next message. Never for approvals.",
    ),
  poll: z
    .object({
      question: label(300),
      options: z.array(label(100)).min(2).max(10),
      multiple: z.boolean().optional().describe("Owner may pick several."),
    })
    .strict()
    .optional()
    .describe(
      "awaiting_user only: a Telegram poll after your reply, for more options than choices or several picks. The vote returns as the owner's next message.",
    ),
  request: z
    .enum(["location", "contact", "users"])
    .optional()
    .describe(
      "awaiting_user only: a one-tap share button for location (owner's current place), contact (the owner's OWN phone number) or users (people they pick). Say in reply what you need.",
    ),
  copy: z
    .array(
      z
        .object({
          label: label(64),
          text: label(256),
        })
        .strict(),
    )
    .min(1)
    .max(3)
    .optional()
    .describe(
      "Copy-to-clipboard buttons for exact text the owner will paste elsewhere (a drafted message, code, reference, address). A button shows only its label: keep text the owner must read in reply too.",
    ),
};
const controlsSchema = z.object(answerControls).strict();
export type AnswerControls = z.infer<typeof controlsSchema>;

const distinct = (items: string[]) =>
  new Set(items.map((item) => item.trim().toLowerCase())).size === items.length;
/** finish_turn rules that span fields; zod object shapes cannot express them. */
export function controlRules(
  value: AnswerControls & { reason: string },
  ctx: z.RefinementCtx,
) {
  const waiting = value.reason === "awaiting_user";
  for (const key of ["choices", "poll", "request"] as const)
    if (value[key] !== undefined && !waiting)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [key],
        message: `${key} is only allowed with reason awaiting_user`,
      });
  const ways = (["choices", "poll", "request"] as const).filter(
    (key) => value[key] !== undefined,
  );
  if (ways.length > 1)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [ways[1]!],
      message: "Use only one of choices, poll and request",
    });
  if (value.choices && !distinct(value.choices))
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["choices"],
      message: "Choices must be distinct",
    });
  if (value.poll && !distinct(value.poll.options))
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["poll", "options"],
      message: "Poll options must be distinct",
    });
}

/**
 * The controls a turn's delivery carries. Copy buttons go with any answer. Choices, a poll and
 * a picker only go with a turn that ended awaiting the owner and produced no approval card: an
 * approval card is how the owner decides that turn, so a competing set of buttons is dropped,
 * with a log line.
 */
export function deliveredControls(
  output: AnswerControls & { stopReason?: string },
  approvalCard: boolean,
  runId?: string,
): AnswerControls {
  const asks = (["choices", "poll", "request"] as const).filter(
    (key) => output[key] !== undefined,
  );
  const keep = output.stopReason === "awaiting_user" && !approvalCard;
  if (asks.length && !keep)
    opsLog("answer.controls_dropped", "warn", {
      runId,
      kind: asks.join("_"),
      reason: approvalCard ? "approval_card" : (output.stopReason ?? "answer"),
    });
  return {
    ...(output.copy ? { copy: output.copy } : {}),
    ...(keep && output.choices ? { choices: output.choices } : {}),
    ...(keep && output.poll ? { poll: output.poll } : {}),
    ...(keep && output.request ? { request: output.request } : {}),
  };
}

/** Re-validates stored controls before rendering; bad stored data renders nothing. */
export function parseControls(value: unknown): AnswerControls {
  const parsed = controlsSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}
