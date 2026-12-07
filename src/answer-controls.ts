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
      "Only with reason awaiting_user, when your reply asks the owner ONE question that has 2 to 4 short, distinct answers (each at most 64 characters, e.g. ['Tomorrow 9am', 'Friday 2pm']). They are shown as tap-to-answer buttons under your reply, with an Other… button for a typed answer; the tap comes back as the owner's next message. Still ask the question in reply. Never for approving an action (approval cards do that), and not together with poll or request.",
    ),
  poll: z
    .object({
      question: label(300),
      options: z.array(label(100)).min(2).max(10),
      multiple: z
        .boolean()
        .optional()
        .describe("True when the owner may pick several options."),
    })
    .strict()
    .optional()
    .describe(
      "Only with reason awaiting_user, instead of choices, when the owner should pick from more options than choices allow or may pick several: a Telegram poll sent after your reply, with a question (at most 300 characters) and 2 to 10 options (each at most 100 characters). The owner's vote comes back as their next message. Not together with choices or request.",
    ),
  request: z
    .enum(["location", "contact", "users"])
    .optional()
    .describe(
      "Only with reason awaiting_user, when you need something Telegram can share in one tap: location (the owner's current location, e.g. for weather, travel time or nearby places), contact (the owner's OWN phone number, as a contact card) or users (one or more people the owner picks from their Telegram contacts, with names and usernames). Shows a one-time button under the message box; say in reply what you need. Not together with choices or poll.",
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
      "Up to 3 copy buttons for exact text the owner will paste somewhere else, such as a short drafted message, a code, a reference number or an address: a short label and the text (at most 256 characters). A tap copies the text to the clipboard; nothing is sent. Usable with any reason. Keep the text in reply too when the owner needs to read it.",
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
