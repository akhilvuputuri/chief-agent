import type { GeminiPrices, UsageMetadata } from "../gemini.js";
import { MessagesRefusal, type MessagesReply } from "./pi-messages.js";

/**
 * How a Pi coding job reaches Gemini: the worker runs Pi's own Google Generative AI client
 * against the host, and the host sends each request on with its key and relays Google's stream
 * back unchanged (journal 241). The same arrangement as the Anthropic route of journal 190.
 */
export type CodingGemini = {
  /**
   * The Gemini route for a job's model, when Gemini is the first direct step for it: its own
   * mapping or its stand-in. Undefined when the model goes to Anthropic or has no route.
   */
  route(
    model: string,
  ):
    | { nativeModel: string; servedModel: string; prices: GeminiPrices }
    | undefined;
  /** Sends the request to the model's streamGenerateContent endpoint. */
  send(
    nativeModel: string,
    body: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Response>;
};

/** Google's reply to a request it refused or could not serve: relayed with its status. */
export class GeminiUpstreamError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    readonly retryAfter?: string,
  ) {
    super(`Gemini request failed (HTTP ${status})`);
  }
}

const STATUS: Record<number, string> = {
  400: "INVALID_ARGUMENT",
  502: "UNAVAILABLE",
  503: "UNAVAILABLE",
};

/**
 * An error in the shape Google's API returns and Pi's client reads. A host refusal (400) is
 * final; a failed connection to Google (502) and a full queue (503) are left to Pi's retry.
 */
export function geminiRefusal(message: string, status = 400): MessagesReply {
  return {
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      error: { code: status, message, status: STATUS[status] ?? "UNKNOWN" },
    }),
  };
}

/** Google's own error reply, with the header a retry may read. */
export function relayedGeminiError(error: GeminiUpstreamError): MessagesReply {
  return {
    status: error.status,
    headers: {
      "content-type": "application/json",
      ...(error.retryAfter ? { "retry-after": error.retryAfter } : {}),
    },
    body:
      error.body ||
      JSON.stringify({
        error: { code: error.status, message: "Model request failed" },
      }),
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function invalid(): never {
  throw new MessagesRefusal(
    "Invalid generateContent request",
    "generate_request_invalid",
  );
}
function assertFields(
  value: Record<string, unknown>,
  allowed: Set<string>,
  where: string,
) {
  for (const key of Object.keys(value))
    if (!allowed.has(key))
      throw new MessagesRefusal(
        `generateContent request field not allowed: ${key.slice(0, 60)} in ${where}`,
        "generate_field_refused",
      );
}

/**
 * What Pi's Google client sends (pi-ai 1.10.0, `dist/api/google-generative-ai.js` `buildParams`
 * and `dist/api/google-shared.js` `convertMessages` and `convertTools`, as @google/genai 3.6.1
 * writes them): `contents`, `systemInstruction`, `tools` holding function declarations,
 * `toolConfig` with a function-calling mode, and `generationConfig` with the output limit and
 * the thinking settings. The box is untrusted, so anything else is refused: a part with a
 * file URI would make Google fetch an address the box chose, and Google-run tools (search, URL
 * context, code execution), cached content and response schemas turn on paid or server-side
 * features. A forced function call is refused as a forced tool choice is on the Anthropic
 * route. Allowed content is passed through as Pi built it.
 */
const BODY_FIELDS = new Set([
  "contents",
  "systemInstruction",
  "tools",
  "toolConfig",
  "generationConfig",
]);
const GENERATION_FIELDS = new Set(["maxOutputTokens", "thinkingConfig"]);
const THINKING_FIELDS = new Set(["includeThoughts", "thinkingLevel"]);
const DECLARATION_FIELDS = new Set([
  "name",
  "description",
  "parametersJsonSchema",
]);
/** Pi sends VALIDATED when a tool asks for strict arguments, and otherwise no mode or AUTO. */
const CALLING_MODES = new Set(["AUTO", "VALIDATED"]);
const INLINE_FIELDS = new Set(["mimeType", "data"]);
/** The keys of each kind of part, named by the key that makes it that kind. */
const PART_FIELDS: Record<string, Record<string, Set<string>>> = {
  user: {
    text: new Set(["text"]),
    inlineData: new Set(["inlineData"]),
    functionResponse: new Set(["functionResponse"]),
  },
  model: {
    text: new Set(["text", "thought", "thoughtSignature"]),
    functionCall: new Set(["functionCall", "thoughtSignature"]),
  },
};
const LEVEL = { low: "LOW", medium: "MEDIUM", high: "HIGH" } as const;

function assertInline(value: unknown, where: string) {
  if (!isObject(value)) invalid();
  assertFields(value, INLINE_FIELDS, `${where} inlineData`);
}

function assertPart(part: unknown, role: "user" | "model") {
  if (!isObject(part)) invalid();
  const kinds = PART_FIELDS[role]!;
  const kind = Object.keys(kinds).find((key) => Object.hasOwn(part, key));
  if (!kind)
    throw new MessagesRefusal(
      `generateContent request content not allowed: ${
        Object.keys(part)[0]?.slice(0, 60) ?? "empty"
      } part in a ${role} turn`,
      "generate_part_refused",
    );
  assertFields(part, kinds[kind]!, `${role} ${kind} part`);
  if (kind === "inlineData") assertInline(part.inlineData, role);
  else if (kind === "functionCall") {
    if (!isObject(part.functionCall)) invalid();
    assertFields(
      part.functionCall,
      new Set(["name", "args", "id"]),
      "functionCall",
    );
  } else if (kind === "functionResponse") {
    const response = part.functionResponse;
    if (!isObject(response)) invalid();
    assertFields(
      response,
      new Set(["name", "response", "id", "parts"]),
      "functionResponse",
    );
    // A tool result's images travel inside it, as inline data (Gemini 3 and later).
    if (response.parts !== undefined) {
      if (!Array.isArray(response.parts)) invalid();
      for (const inner of response.parts) {
        if (!isObject(inner)) invalid();
        assertFields(inner, new Set(["inlineData"]), "functionResponse part");
        assertInline(inner.inlineData, "functionResponse");
      }
    }
  }
}

/**
 * The only changes the host makes to a request: the job decides the thinking level and caps
 * the output. Everything else goes to Google as Pi built it, or the request is refused.
 */
export function generateRequest(
  raw: unknown,
  pinned: { effort: "low" | "medium" | "high"; maxTokens: number },
): Record<string, unknown> {
  if (!isObject(raw) || !Array.isArray(raw.contents)) invalid();
  assertFields(raw, BODY_FIELDS, "the request");
  for (const turn of raw.contents) {
    if (
      !isObject(turn) ||
      (turn.role !== "user" && turn.role !== "model") ||
      !Array.isArray(turn.parts)
    )
      invalid();
    assertFields(turn, new Set(["role", "parts"]), "contents[]");
    for (const part of turn.parts) assertPart(part, turn.role);
  }
  if (raw.systemInstruction !== undefined) {
    const system = raw.systemInstruction;
    if (!isObject(system) || !Array.isArray(system.parts)) invalid();
    assertFields(system, new Set(["role", "parts"]), "systemInstruction");
    for (const part of system.parts) {
      if (!isObject(part) || typeof part.text !== "string") invalid();
      assertFields(part, new Set(["text"]), "systemInstruction part");
    }
  }
  if (raw.tools !== undefined) {
    if (!Array.isArray(raw.tools)) invalid();
    for (const tool of raw.tools) {
      // A tool entry without function declarations is one Google runs itself.
      if (!isObject(tool) || !Array.isArray(tool.functionDeclarations))
        throw new MessagesRefusal(
          "generateContent request includes a tool Google runs; only Pi's own tools are allowed",
          "server_tool_refused",
        );
      assertFields(tool, new Set(["functionDeclarations"]), "tools[]");
      for (const declaration of tool.functionDeclarations) {
        if (!isObject(declaration)) invalid();
        assertFields(declaration, DECLARATION_FIELDS, "a function declaration");
      }
    }
  }
  if (raw.toolConfig !== undefined) {
    const config = raw.toolConfig;
    if (!isObject(config) || !isObject(config.functionCallingConfig)) invalid();
    assertFields(config, new Set(["functionCallingConfig"]), "toolConfig");
    const calling = config.functionCallingConfig;
    if (
      Object.keys(calling).some((key) => key !== "mode") ||
      !CALLING_MODES.has(String(calling.mode))
    )
      throw new MessagesRefusal(
        "generateContent request function calling must be automatic",
        "tool_choice_refused",
      );
  }
  const generation = raw.generationConfig ?? {};
  if (!isObject(generation)) invalid();
  assertFields(generation, GENERATION_FIELDS, "generationConfig");
  const thinking = generation.thinkingConfig ?? {};
  if (!isObject(thinking)) invalid();
  assertFields(thinking, THINKING_FIELDS, "thinkingConfig");
  if (
    thinking.includeThoughts !== undefined &&
    typeof thinking.includeThoughts !== "boolean"
  )
    invalid();
  const requested = generation.maxOutputTokens;
  if (
    requested !== undefined &&
    (typeof requested !== "number" ||
      !Number.isSafeInteger(requested) ||
      requested < 1)
  )
    invalid();
  return {
    ...raw,
    generationConfig: {
      maxOutputTokens: Math.min(
        requested ?? pinned.maxTokens,
        pinned.maxTokens,
      ),
      // Pi sends its session's level here (and the lowest level for a call it wants made
      // without thinking); the job's effort decides, as on the Anthropic route.
      thinkingConfig: { ...thinking, thinkingLevel: LEVEL[pinned.effort] },
    },
  };
}

/** The response Google streamed, put back together in Google's own shape. */
export type GeminiResponse = {
  responseId?: string;
  modelVersion?: string;
  candidates: [
    { content: { role: "model"; parts: unknown[] }; finishReason?: string },
  ];
  usageMetadata?: UsageMetadata;
  promptFeedback?: unknown;
};

/**
 * Reads the host's copy of a relayed stream into one response. Consecutive pieces of the same
 * text (or the same thought summary) are joined, as Pi's client joins them; a function call
 * and its thought signature stay one part. `complete` is false when the stream ended before a
 * finish reason (or, for a prompt Google blocked, its block reason), and `error` carries the
 * status of an error Google sent inside the stream.
 */
export async function assembleGenerateStream(
  body: ReadableStream<Uint8Array>,
  onResponseId: (id: string) => void,
): Promise<{
  response?: GeminiResponse;
  complete: boolean;
  error?: { status?: number };
}> {
  const parts: any[] = [];
  const response: GeminiResponse = {
    candidates: [{ content: { role: "model", parts } }],
  };
  let seen = false;
  let error: { status?: number } | undefined;
  const consume = (payload: string) => {
    const chunk = JSON.parse(payload);
    if (!isObject(chunk)) return;
    seen = true;
    if (isObject(chunk.error)) {
      error = {
        ...(Number.isInteger(chunk.error.code)
          ? { status: chunk.error.code as number }
          : {}),
      };
      return;
    }
    if (typeof chunk.responseId === "string" && !response.responseId) {
      response.responseId = chunk.responseId;
      onResponseId(chunk.responseId);
    }
    if (typeof chunk.modelVersion === "string")
      response.modelVersion = chunk.modelVersion;
    if (isObject(chunk.usageMetadata))
      response.usageMetadata = chunk.usageMetadata as UsageMetadata;
    if (chunk.promptFeedback !== undefined)
      response.promptFeedback = chunk.promptFeedback;
    const candidate = (chunk.candidates as any[] | undefined)?.[0];
    if (typeof candidate?.finishReason === "string")
      response.candidates[0].finishReason = candidate.finishReason;
    for (const part of Array.isArray(candidate?.content?.parts)
      ? candidate.content.parts
      : []) {
      const last = parts[parts.length - 1];
      if (
        isObject(part) &&
        typeof part.text === "string" &&
        isObject(last) &&
        typeof last.text === "string" &&
        !last.functionCall &&
        (last.thought === true) === (part.thought === true)
      ) {
        last.text += part.text;
        if (typeof part.thoughtSignature === "string" && part.thoughtSignature)
          last.thoughtSignature = part.thoughtSignature;
      } else parts.push(isObject(part) ? { ...part } : part);
    }
  };
  let buffer = "";
  const decoder = new TextDecoder();
  const frames = () => {
    for (;;) {
      const end = /\r?\n\r?\n/.exec(buffer);
      if (!end) return;
      const frame = buffer.slice(0, end.index);
      buffer = buffer.slice(end.index + end[0].length);
      const data = frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (data) consume(data);
    }
  };
  try {
    for await (const piece of body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(piece, { stream: true });
      frames();
    }
    buffer += `${decoder.decode()}\n\n`;
    frames();
  } catch {
    // A cut or malformed stream: what arrived is kept and the call is recorded as incomplete.
    return { ...(seen ? { response } : {}), complete: false, error };
  }
  return {
    ...(seen ? { response } : {}),
    complete:
      !error &&
      (!!response.candidates[0].finishReason ||
        typeof (response.promptFeedback as { blockReason?: unknown })
          ?.blockReason === "string"),
    ...(error ? { error } : {}),
  };
}

/** The `report` call of a stored Google response, as the reviewer proof reads it. */
export function geminiReport(response: any, kind: string) {
  const parts = response?.candidates?.[0]?.content?.parts;
  return (Array.isArray(parts) ? parts : []).find(
    (part: any) =>
      part?.functionCall?.name === "report" &&
      part.functionCall.args?.kind === kind,
  )?.functionCall.args;
}
