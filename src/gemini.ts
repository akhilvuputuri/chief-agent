import { randomBytes } from "node:crypto";
import {
  estimateInputBytes,
  MAX_OUTPUT_TOKENS,
  ModelError,
  type Generation,
  type ModelAdapter,
  type ModelMessage,
  type ToolCall,
} from "./model.js";
import { spending } from "./spending.js";

/** `usage.route` and `diagnostics.route` of every call this adapter serves. */
export const GEMINI_ROUTE = "gemini-direct";

/** First-party list prices, $ per million tokens. Implicit caching has no separate write price. */
export type GeminiPrices = { input: number; output: number; cacheRead: number };

export type GeminiDirectOptions = {
  /** The slug the call was requested under; journals and settings keep it. */
  model: string;
  /**
   * The OpenRouter-style slug of the Gemini model that serves the call, e.g.
   * google/gemini-4-neon. It differs from `model` when Gemini stands in for another
   * vendor's model. Returned as `Generation.model`.
   */
  servedModel: string;
  /** The Gemini API's own model id, e.g. gemini-4-neon. */
  nativeModel: string;
  prices: GeminiPrices;
  transport?: typeof fetch;
};

const TAG = "gemini.thought_signature";
const FORMAT = "gemini-direct-v1";
/**
 * A thought signature Gemini returned, kept so it can be sent back on the same part (Gemini 4
 * rejects a current-turn function call without one). `position` is the index, in the visible
 * blocks as Chief stores them, [text (when non-empty), tool_calls[0], tool_calls[1], ...], of the
 * block the signature was attached to (the same convention as the Anthropic adapter's).
 */
type GeminiDirectReasoning = {
  type: typeof TAG;
  format: typeof FORMAT;
  signature: string;
  position: number;
};
/**
 * The placeholder Google documents for a function call whose signature is unknown, such as one
 * another provider produced before a fallback.
 */
const SKIP_SIGNATURE = "skip_thought_signature_validator";
const PROVIDER = "Google AI Studio";
/** On every failure, so model.failed lines and failed spans name this pathway. */
const ROUTE = { route: GEMINI_ROUTE, provider: PROVIDER } as const;
const NATIVE_MODEL = /^gemini-[a-z0-9.-]{1,80}$/;
const ERROR_TYPE = /^[A-Z][A-Z_]{0,39}$/;
const ERROR_CODE = /^[a-z][a-z0-9_]{0,63}$/;
const REFUSALS = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "LANGUAGE",
  "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT",
  "IMAGE_RECITATION",
]);
const LEVEL = { low: "LOW", medium: "MEDIUM", high: "HIGH" } as const;

/** Whether a stored `reasoning_details` entry was produced by this adapter. */
export function isGeminiDirectReasoning(
  entry: unknown,
): entry is GeminiDirectReasoning {
  const e = entry as Partial<GeminiDirectReasoning> | null;
  return (
    !!e &&
    typeof e === "object" &&
    e.type === TAG &&
    e.format === FORMAT &&
    typeof e.signature === "string"
  );
}

/**
 * Removes this adapter's `reasoning_details` entries. Returns the same array when no message
 * carries one, and drops the key when nothing is left (as stripAnthropicDirectReasoning does).
 */
export function stripGeminiDirectReasoning<T extends ModelMessage>(
  messages: T[],
): T[] {
  // Nothing to strip: the same array and message objects, so the request is byte-identical.
  if (!messages.some((m) => m.reasoning_details?.some(isGeminiDirectReasoning)))
    return messages;
  return messages.map((message) => {
    if (!message.reasoning_details?.some(isGeminiDirectReasoning))
      return message;
    const { reasoning_details, ...rest } = message;
    const kept = reasoning_details.filter((e) => !isGeminiDirectReasoning(e));
    return (kept.length ? { ...rest, reasoning_details: kept } : rest) as T;
  });
}

type Part = Record<string, any>;
type Content = { role: "user" | "model"; parts: Part[] };

function plain(content: ModelMessage["content"]) {
  return typeof content === "string"
    ? content
    : (content ?? [])
        .flatMap((p) => (p.type === "text" ? [p.text] : []))
        .join("\n");
}
function userParts(content: ModelMessage["content"]): Part[] {
  if (typeof content === "string")
    return content.trim() ? [{ text: content }] : [];
  return (content ?? []).flatMap((p): Part[] => {
    if (p.type === "text") return p.text.trim() ? [{ text: p.text }] : [];
    const data = /^data:([a-z]+\/[a-z0-9.+-]+);base64,(.+)$/is.exec(
      p.image_url.url,
    );
    // Inline data is the only image form the API takes without an upload.
    return data
      ? [{ inlineData: { mimeType: data[1], data: data[2] } }]
      : [{ text: "[An image in an unsupported form was omitted.]" }];
  });
}
function toolArgs(value: string) {
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      return parsed;
  } catch {}
  // functionCall.args must be an object; the paired result reports the invalid call.
  return {};
}

/** Chief's OpenAI-style conversation as a generateContent request body (without config). */
function translate(messages: ModelMessage[]) {
  let start = 0;
  const system: string[] = [];
  for (; messages[start]?.role === "system"; start++) {
    const text = plain(messages[start]!.content);
    if (text.trim()) system.push(text);
  }
  // Function names and call order by id, for the results that answer them.
  const calls = new Map<string, { name: string; order: number }>();
  let order = 0;
  const contents: Content[] = [];
  // Roles must alternate, so consecutive same-role contents merge.
  const push = (role: Content["role"], parts: Part[]) => {
    if (!parts.length) return;
    const last = contents.at(-1);
    if (last?.role === role) last.parts.push(...parts);
    else contents.push({ role, parts: [...parts] });
  };
  for (let i = start; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role === "user") push("user", userParts(m.content));
    else if (m.role === "system") {
      const text = plain(m.content);
      if (text.trim())
        push("user", [
          { text: `<system-reminder>\n${text}\n</system-reminder>` },
        ]);
    } else if (m.role === "tool") {
      const id = m.tool_call_id ?? "";
      push("user", [
        {
          functionResponse: {
            ...(id ? { id } : {}),
            // A result without a matching call still needs a name; the API checks only shape.
            name: calls.get(id)?.name ?? "unknown",
            response: { result: plain(m.content) },
          },
        },
      ]);
    } else {
      const text = plain(m.content);
      const parts: Part[] = [
        ...(text.trim() ? [{ text }] : []),
        ...(m.tool_calls ?? []).map((call) => {
          calls.set(call.id, { name: call.function.name, order: order++ });
          return {
            functionCall: {
              ...(call.id ? { id: call.id } : {}),
              name: call.function.name,
              args: toolArgs(call.function.arguments),
            },
          };
        }),
      ];
      // Each stored signature back on its part; one whose part is gone goes on the last part.
      for (const e of (m.reasoning_details ?? []).filter(
        isGeminiDirectReasoning,
      )) {
        const part =
          parts[
            Number.isSafeInteger(e.position) && e.position >= 0
              ? Math.min(e.position, parts.length - 1)
              : parts.length - 1
          ];
        if (part && !part.thoughtSignature) part.thoughtSignature = e.signature;
      }
      const first = parts.find((p) => p.functionCall);
      if (first && !first.thoughtSignature)
        first.thoughtSignature = SKIP_SIGNATURE;
      push("model", parts);
    }
  }
  // A tool step's results lead their user content, all together and in call order: a
  // call, result, call, result interleaving is a 400.
  const rank = (p: Part) =>
    p.functionResponse
      ? (calls.get(p.functionResponse.id ?? "")?.order ?? order)
      : Number.MAX_SAFE_INTEGER;
  for (const c of contents)
    if (c.role === "user") c.parts.sort((a, b) => rank(a) - rank(b));
  if (contents[0]?.role !== "user")
    contents.unshift({
      role: "user",
      parts: [{ text: "(The conversation continues.)" }],
    });
  return {
    ...(system.length
      ? { systemInstruction: { parts: [{ text: system.join("\n\n") }] } }
      : {}),
    contents,
  };
}

export type UsageMetadata = {
  promptTokenCount?: number;
  cachedContentTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  toolUsePromptTokenCount?: number;
};
const count = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
/** OpenRouter-shaped usage, priced from the configured per-million rates. */
export function geminiUsage(u: UsageMetadata, p: GeminiPrices) {
  // promptTokenCount already includes the cached tokens.
  const prompt = count(u.promptTokenCount) + count(u.toolUsePromptTokenCount);
  const cached = Math.min(count(u.cachedContentTokenCount), prompt);
  const thoughts = count(u.thoughtsTokenCount);
  // candidatesTokenCount excludes thinking, which is billed at the output price.
  const completion = count(u.candidatesTokenCount) + thoughts;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: prompt + completion,
    prompt_tokens_details: { cached_tokens: cached, cache_write_tokens: 0 },
    completion_tokens_details: { reasoning_tokens: thoughts },
    cost:
      ((prompt - cached) * p.input +
        cached * p.cacheRead +
        completion * p.output) /
      1e6,
    route: GEMINI_ROUTE,
  };
}

type Fault =
  | "auth"
  | "permission"
  | "billing"
  | "rate_limit"
  | "unavailable"
  | "not_found"
  | "rejected";

function retryAfter(headers: Headers | undefined, details: any[]) {
  const value = headers?.get("retry-after");
  if (value) {
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
    const at = Date.parse(value);
    if (Number.isFinite(at))
      return Math.max(0, Math.ceil((at - Date.now()) / 1000));
  }
  for (const d of details) {
    const delay = /^(\d+(?:\.\d+)?)s$/.exec(String(d?.retryDelay ?? ""));
    if (delay) return Math.ceil(Number(delay[1]));
  }
  return undefined;
}

/**
 * A provider error as a ModelError carrying enum values only, never the provider's message.
 * A fault (which tells the router that falling back is safe) only when nothing was emitted.
 */
function providerError(
  status: number | undefined,
  error: any,
  headers: Headers | undefined,
  emitted: boolean,
) {
  const details: any[] = Array.isArray(error?.details) ? error.details : [];
  const reason = details
    .map((d) => d?.reason)
    .find((r) => typeof r === "string");
  const type = typeof error?.status === "string" ? error.status : undefined;
  const value: Fault | undefined =
    (status === 400 && reason === "API_KEY_INVALID") || status === 401
      ? "auth"
      : status === 400 && type === "FAILED_PRECONDITION"
        ? "billing"
        : status === 400
          ? "rejected"
          : status === 402
            ? "billing"
            : status === 403
              ? "permission"
              : status === 404
                ? "not_found"
                : status === 429
                  ? "rate_limit"
                  : status !== undefined && status >= 500 && status <= 599
                    ? "unavailable"
                    : undefined;
  const code = typeof reason === "string" ? reason.toLowerCase() : undefined;
  const seconds = retryAfter(headers, details);
  return new ModelError(
    status ? `Model request failed (HTTP ${status}).` : "Model stream failed",
    value === "rate_limit" || value === "unavailable",
    {
      ...ROUTE,
      ...(status ? { httpStatus: status } : { failureCode: "provider" }),
      ...(type && ERROR_TYPE.test(type) ? { errorType: type } : {}),
      ...(code && ERROR_CODE.test(code) ? { errorCode: code } : {}),
      ...(value && !emitted ? { providerFault: value } : {}),
      ...(seconds !== undefined ? { retryAfterSeconds: seconds } : {}),
    },
  );
}

/** Where a streamed signature was attached, resolved to a position once the text is known. */
type Mark =
  | { on: "text" }
  | { on: "call"; index: number }
  | { on: "empty"; textBefore: boolean; callsBefore: number };

/**
 * Sends one generateContent request exactly as given and returns Google's raw streamed
 * response, for a caller that relays it unchanged (Pi coding workers,
 * src/coding/pi-gemini.ts). The caller owns retries and reads the reply's status itself.
 */
export class GeminiGenerateGateway {
  private readonly transport: typeof fetch;
  private readonly baseURL: string;
  constructor(
    private key: string,
    options: { transport?: typeof fetch; baseURL?: string } = {},
  ) {
    this.transport = options.transport ?? fetch;
    this.baseURL =
      options.baseURL ?? "https://generativelanguage.googleapis.com";
  }
  send(
    nativeModel: string,
    body: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Response> {
    return this.transport(
      `${this.baseURL}/v1beta/models/${nativeModel}:streamGenerateContent?alt=sse`,
      {
        method: "POST",
        signal,
        headers: {
          "x-goog-api-key": this.key,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      },
    );
  }
}

export class GeminiDirect implements ModelAdapter {
  readonly model: string;
  private readonly transport: typeof fetch;
  constructor(
    private key: string,
    private options: GeminiDirectOptions,
  ) {
    const { input, output, cacheRead } = options.prices;
    if (![input, output, cacheRead].every((n) => Number.isFinite(n) && n > 0))
      throw new Error("Gemini prices must be positive");
    if (!NATIVE_MODEL.test(options.nativeModel))
      throw new Error("Unsupported Gemini model");
    this.model = options.model;
    this.transport = options.transport ?? fetch;
  }

  async generate(
    input: Parameters<ModelAdapter["generate"]>[0],
  ): Promise<Generation> {
    const maxOutputTokens = input.maxOutputTokens ?? 8000;
    if (
      !Number.isSafeInteger(maxOutputTokens) ||
      maxOutputTokens < 1 ||
      maxOutputTokens > MAX_OUTPUT_TOKENS
    )
      throw new Error("Invalid model output allowance");
    const prices = this.options.prices;
    const ledger = spending.getStore();
    const estimate =
      ((estimateInputBytes(input.messages) +
        Buffer.byteLength(JSON.stringify(input.tools)) +
        4096) *
        prices.input *
        1.25) /
        1e6 +
      (maxOutputTokens * prices.output) / 1e6;
    const charge = await ledger?.begin("gemini-main", estimate);
    // Implicit caching needs nothing sent: cacheBreaks, sessionId and cacheKey are ignored.
    const body = {
      ...translate(input.messages),
      ...(input.tools.length
        ? {
            tools: [
              {
                functionDeclarations: input.tools.map((t) => ({
                  name: t.name,
                  description: t.description,
                  parametersJsonSchema: t.parameters,
                })),
              },
            ],
          }
        : {}),
      generationConfig: {
        maxOutputTokens,
        // Gemini 4 always thinks; the level is required and summaries are not wanted.
        thinkingConfig: {
          thinkingLevel: LEVEL[input.reasoning],
          includeThoughts: false,
        },
      },
    };
    const signal = input.signal;
    // Model output seen (text or a call): after it, a failure is not a provider fault.
    let emitted = false;
    let response: Response;
    try {
      response = await this.transport(
        `https://generativelanguage.googleapis.com/v1beta/models/${this.options.nativeModel}:streamGenerateContent?alt=sse`,
        {
          method: "POST",
          signal,
          headers: {
            "x-goog-api-key": this.key,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        },
      );
    } catch {
      if (signal.aborted) throw signal.reason;
      throw this.transportFailure(emitted);
    }
    if (!response.ok) {
      let error: unknown;
      try {
        error = JSON.parse(await response.text())?.error;
      } catch {
        if (signal.aborted) throw signal.reason;
      }
      throw providerError(response.status, error, response.headers, false);
    }
    if (!response.body) throw this.transportFailure(false);

    let text = "";
    const calls: ToolCall[] = [];
    const marks: { signature: string; mark: Mark }[] = [];
    let finish: string | undefined;
    let blockReason: string | undefined;
    let usageMetadata: UsageMetadata | undefined;
    let responseId: string | undefined;
    let bytes = 0;
    // Complete-response (coding) calls bound the wire size as OpenRouter's stream reader does.
    const maxWireBytes = input.requireComplete
      ? Math.max(1600000, maxOutputTokens * 1024)
      : undefined;
    const consume = (payload: string) => {
      let chunk: any;
      try {
        chunk = JSON.parse(payload);
      } catch {
        throw new ModelError("Model stream failed", false, {
          ...ROUTE,
          failureCode: "malformed",
        });
      }
      if (chunk?.error)
        throw providerError(
          Number.isInteger(chunk.error.code) ? chunk.error.code : undefined,
          chunk.error,
          undefined,
          emitted,
        );
      if (typeof chunk?.responseId === "string") responseId = chunk.responseId;
      if (chunk?.usageMetadata && typeof chunk.usageMetadata === "object")
        usageMetadata = chunk.usageMetadata;
      if (typeof chunk?.promptFeedback?.blockReason === "string")
        blockReason = chunk.promptFeedback.blockReason;
      const candidate = chunk?.candidates?.[0];
      if (typeof candidate?.finishReason === "string")
        finish = candidate.finishReason;
      const parts = candidate?.content?.parts;
      for (const part of Array.isArray(parts) ? parts : []) {
        // Thought summaries are not requested; any that arrive are not model output.
        if (!part || typeof part !== "object" || part.thought === true)
          continue;
        let mark: Mark | undefined;
        if (part.functionCall && typeof part.functionCall === "object") {
          const call = part.functionCall;
          mark = { on: "call", index: calls.length };
          calls.push({
            id:
              typeof call.id === "string" && call.id
                ? call.id
                : `call_${randomBytes(12).toString("hex")}`,
            type: "function",
            function: {
              name: typeof call.name === "string" ? call.name : "",
              arguments: JSON.stringify(call.args ?? {}),
            },
          });
          emitted = true;
        } else if (typeof part.text === "string") {
          if (part.text) {
            text += part.text;
            emitted = true;
            mark = { on: "text" };
          } else
            mark = {
              on: "empty",
              textBefore: !!text.trim(),
              callsBefore: calls.length,
            };
        }
        if (mark && typeof part.thoughtSignature === "string")
          marks.push({ signature: part.thoughtSignature, mark });
      }
    };
    const progress = () =>
      input.onProgress?.({
        responseId: responseId?.slice(0, 160),
        provider: PROVIDER,
        bytes,
      });
    const reader = response.body.getReader();
    // The signal also ends a body whose transport ignores aborts.
    const abort = () => void reader.cancel().catch(() => {});
    signal.addEventListener("abort", abort, { once: true });
    const decoder = new TextDecoder();
    let buffer = "";
    let frame: string[] = [];
    const line = (value: string) => {
      if (!value) {
        if (frame.length) consume(frame.join("\n"));
        frame = [];
      } else if (value.startsWith("data:"))
        frame.push(value.slice(5).replace(/^ /, ""));
    };
    try {
      while (true) {
        if (signal.aborted) throw signal.reason;
        const next = await reader.read();
        if (next.done) break;
        bytes += next.value.byteLength;
        if (maxWireBytes !== undefined && bytes > maxWireBytes)
          throw new ModelError("Model stream failed", false, {
            ...ROUTE,
            failureCode: "malformed",
          });
        buffer += decoder.decode(next.value, { stream: true });
        let index: number;
        while ((index = buffer.search(/\r\n|\r|\n/)) >= 0) {
          // A lone \r at the end may be the first half of \r\n.
          if (buffer[index] === "\r" && index === buffer.length - 1) break;
          const width = buffer.startsWith("\r\n", index) ? 2 : 1;
          const value = buffer.slice(0, index);
          buffer = buffer.slice(index + width);
          line(value);
        }
        // Every received chunk is a sign of life for the caller's idle timer; a failing
        // progress report never fails the call.
        if (input.stream && input.onProgress)
          try {
            void Promise.resolve(progress()).catch(() => {});
          } catch {}
      }
      if (signal.aborted) throw signal.reason;
      buffer += decoder.decode();
      line(buffer);
      line("");
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      if (error instanceof ModelError) throw error;
      throw this.transportFailure(emitted);
    } finally {
      signal.removeEventListener("abort", abort);
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }

    // The stream ended: the response was billed, so it is settled even when it fails below.
    const usage = usageMetadata
      ? geminiUsage(usageMetadata, prices)
      : undefined;
    if (charge) await ledger!.settle(charge, usage);
    const refused =
      blockReason !== undefined || (!!finish && REFUSALS.has(finish));
    const finishReason = refused
      ? "content_filter"
      : finish === "STOP"
        ? calls.length
          ? "tool_calls"
          : "stop"
        : finish === "MAX_TOKENS"
          ? "length"
          : finish
            ? finish.slice(0, 60)
            : null;
    // Structural diagnostics only; never response text or provider messages.
    const diagnostics = {
      ...ROUTE,
      responseId: responseId?.slice(0, 160) ?? null,
      finishReason,
      errorCode: null,
      hasUsage: !!usage,
      ...(usage ? { usage } : {}),
    };
    if (refused) {
      // Partial output is discarded; a refusal is the model's answer, not a provider fault.
      const category = (blockReason ?? finish!).toLowerCase();
      throw new ModelError("The model declined this request.", false, {
        ...diagnostics,
        failureCode: "refusal",
        ...(ERROR_CODE.test(category) ? { refusalCategory: category } : {}),
      });
    }
    if (!finish)
      throw new ModelError("Model stream failed", true, {
        ...diagnostics,
        failureCode: "disconnected",
      });
    if (
      finishReason !== "stop" &&
      finishReason !== "tool_calls" &&
      finishReason !== "length"
    )
      // MALFORMED_FUNCTION_CALL, MISSING_THOUGHT_SIGNATURE, OTHER and the like: the agent
      // loop retries a transient error once.
      throw new ModelError("Model stream failed", true, {
        ...diagnostics,
        failureCode: "malformed",
      });
    if (input.requireComplete && finishReason === "length")
      throw new ModelError(
        "The model response did not finish completely; no output was accepted.",
        false,
        { ...diagnostics, failureCode: "incomplete" },
      );
    if (!text.trim() && !calls.length)
      throw new ModelError(
        "The model provider returned an empty response. Please try again shortly.",
        finishReason !== "length",
        { ...diagnostics, failureCode: "empty" },
      );
    if (!calls.every((c) => c.function.name))
      throw new ModelError("Invalid model tool calls", false, {
        ...ROUTE,
        ...(usage ? { usage } : {}),
      });
    const textSlot = text.trim() ? 1 : 0;
    const reasoning: GeminiDirectReasoning[] = marks.map(
      ({ signature, mark }) => ({
        type: TAG,
        format: FORMAT,
        signature,
        position:
          mark.on === "text"
            ? 0
            : mark.on === "call"
              ? textSlot + mark.index
              : (mark.textBefore ? textSlot : 0) + mark.callsBefore,
      }),
    );
    return {
      message: {
        role: "assistant",
        content: text || null,
        ...(calls.length ? { tool_calls: calls } : {}),
        ...(reasoning.length ? { reasoning_details: reasoning } : {}),
      },
      provider: PROVIDER,
      model: this.options.servedModel,
      ...(usage ? { usage } : {}),
      finishReason,
    };
  }

  private transportFailure(emitted: boolean) {
    return new ModelError("Model transport failed", true, {
      ...ROUTE,
      failureCode: "transport",
      ...(emitted ? {} : { providerFault: "unavailable" }),
    });
  }
}
