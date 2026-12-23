// The reasoning effort of the coordinator's conversation turns, and the question behind the
// pushback signal (src/pushback.ts); both are in config/reasoning-effort.json. The effort is
// one fixed level: a change between consecutive calls makes Anthropic miss the cached
// conversation (journal 252).
import { readFileSync } from "node:fs";
import { z } from "zod";
import { REASONING_EFFORTS, type ReasoningEffort } from "./model.js";
import { errorFields, opsLog } from "./ops-log.js";

const text = z.string().min(1).max(2000);
const count = z.number().int().positive();
const schema = z
  .object({
    schemaVersion: z.literal(2),
    /** Every model call of a conversation turn; agents, background work and jobs have their own. */
    coordinator: z.enum(REASONING_EFFORTS),
    // Implicit feedback (#323): whether a message pushes back on the last reply.
    pushback: z
      .object({
        model: z
          .string()
          .regex(/^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/),
        timeoutMs: count,
        state: z
          .object({
            previousTurns: count,
            messageChars: count,
            previousUserChars: count,
            assistantChars: count,
          })
          .strict(),
        instructions: text,
        criteria: z.object({ true: text, false: text }).strict(),
        /** The lowest probability counted as pushback. */
        apply: z.number().min(0).max(1),
      })
      .strict(),
  })
  .strict();
export type EffortConfig = z.infer<typeof schema>;

export function readEffortConfig(
  url: URL = new URL("../config/reasoning-effort.json", import.meta.url),
): EffortConfig {
  return schema.parse(JSON.parse(readFileSync(url, "utf8")));
}

/** The configured coordinator effort. An unreadable file means medium, never a failed start. */
export function coordinatorEffort(url?: URL): ReasoningEffort {
  try {
    return readEffortConfig(url).coordinator;
  } catch (error) {
    opsLog("effort.config_failed", "error", errorFields(error));
    return "medium";
  }
}
