// A deterministic Gemini streamGenerateContent stream for tests: no paid inference.
export type FakePart =
  | { text: string; thought?: true; thoughtSignature?: string }
  | {
      functionCall: { name: string; args: unknown; id?: string };
      thoughtSignature?: string;
    };

export type FakeGeneration = {
  responseId?: string;
  parts: FakePart[];
  finishReason?: string;
  usage?: {
    promptTokenCount?: number;
    cachedContentTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
};

const frame = (chunk: unknown) => `data: ${JSON.stringify(chunk)}\r\n\r\n`;

export const functionCall = (
  id: string,
  name: string,
  args: unknown,
  thoughtSignature?: string,
): FakePart => ({
  functionCall: { name, args, id },
  ...(thoughtSignature ? { thoughtSignature } : {}),
});

/** The response as Google returns it whole, which is also what the host records. */
export function generateResponse(turn: FakeGeneration) {
  const usage = {
    promptTokenCount: 100,
    candidatesTokenCount: 10,
    ...turn.usage,
  };
  return {
    responseId: turn.responseId ?? "resp_fixture",
    modelVersion: "gemini-4-neon",
    candidates: [
      {
        content: { role: "model", parts: turn.parts },
        finishReason: turn.finishReason ?? "STOP",
      },
    ],
    usageMetadata: {
      ...usage,
      totalTokenCount:
        usage.promptTokenCount +
        usage.candidatesTokenCount +
        (usage.thoughtsTokenCount ?? 0),
    },
  };
}

/**
 * Server-sent events as the Gemini API streams one response: one frame for each part, with the
 * finish reason and the usage on the last frame.
 */
export function generateStream(turn: FakeGeneration) {
  const whole = generateResponse(turn);
  const head = { responseId: whole.responseId, modelVersion: "gemini-4-neon" };
  return turn.parts
    .map((part, index) =>
      frame({
        ...head,
        candidates: [
          {
            content: { role: "model", parts: [part] },
            ...(index === turn.parts.length - 1
              ? { finishReason: whole.candidates[0]!.finishReason }
              : {}),
          },
        ],
        ...(index === turn.parts.length - 1
          ? { usageMetadata: whole.usageMetadata }
          : {}),
      }),
    )
    .join("");
}
