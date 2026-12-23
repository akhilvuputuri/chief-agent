// Whether the owner's message pushes back on the last reply, answered by TypeSafe's Jev as a
// probability. It feeds implicit feedback (src/turn-feedback.ts) and nothing in the turn, so
// no turn waits for it and a failure only means there is no second opinion.
import { readEffortConfig, type EffortConfig } from "./effort.js";
import type { Spending } from "./spending.js";
import type { Message } from "./model.js";

export interface RecentTurn {
  user: string;
  assistant: string;
}

/** The last user messages, each with the assistant's final reply. */
export function recentTurns(history: Message[]): RecentTurn[] {
  const turns: RecentTurn[] = [];
  for (const message of history) {
    if (message.role === "user")
      turns.push({ user: message.content ?? "", assistant: "" });
    const turn = turns.at(-1);
    // The saved-details pointer follows long answers; keep the answer itself.
    if (
      turn &&
      message.role === "assistant" &&
      message.content &&
      !message.content.startsWith("[Saved answer details:")
    )
      turn.assistant = message.content;
  }
  return turns;
}

export type PushbackAnswer =
  | { ok: true; probability: number; latencyMs: number }
  | { ok: false; error: string; latencyMs: number };

export class PushbackQuestion {
  constructor(
    private key: string,
    readonly config: EffortConfig["pushback"] = readEffortConfig().pushback,
    private transport: typeof fetch = fetch,
  ) {}

  /** Never throws. `previous` must hold the reply being judged. */
  async ask(
    input: { message: string; previous: RecentTurn[] },
    ledger?: Spending,
  ): Promise<PushbackAnswer> {
    const { state: s, instructions, criteria } = this.config;
    const started = Date.now();
    let charge: string | undefined;
    const settle = (usage: unknown) =>
      charge ? ledger!.settle(charge, usage).catch(() => {}) : undefined;
    const failed = (error: string): PushbackAnswer => ({
      ok: false,
      error,
      latencyMs: Date.now() - started,
    });
    try {
      charge = await ledger
        ?.begin("openrouter-jev", 0.001)
        .catch(() => undefined);
      const response = await this.transport(
        "https://openrouter.ai/api/alpha/decisions",
        {
          method: "POST",
          signal: AbortSignal.timeout(this.config.timeoutMs),
          headers: {
            Authorization: `Bearer ${this.key}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: this.config.model,
            state: {
              latest_user_message: input.message.slice(0, s.messageChars),
              previous_turns: input.previous
                .slice(-s.previousTurns)
                .map((t) => ({
                  user: t.user.slice(0, s.previousUserChars),
                  assistant: t.assistant.slice(0, s.assistantChars),
                })),
            },
            questions: { redirect: { type: "noul", instructions, criteria } },
          }),
        },
      );
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500)
          await settle({ cost: 0 });
        return failed(`http_${response.status}`);
      }
      const data: any = await response.json();
      await settle(data?.usage);
      const p = data?.answers?.redirect?.noul;
      if (typeof p !== "number" || !(p >= 0 && p <= 1))
        return failed("invalid");
      return {
        ok: true,
        probability: Math.round(p * 10_000) / 10_000,
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      return failed(
        (error as Error)?.name === "TimeoutError" ? "timeout" : "failed",
      );
    }
  }
}
