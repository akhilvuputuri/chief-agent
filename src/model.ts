import { spending } from "./spending.js";
import {
  readGenerationStream,
  StreamFailure,
  type StreamProgress,
} from "./openrouter-stream.js";
/** The largest output allowance one model call may request (Opus 5.5 allows 128,000). */
export const MAX_OUTPUT_TOKENS = 128000;
/**
 * Output allowance, thinking included, of every call in Chief's agent loop: the main model,
 * agents, research specialists and media reading (owner-approved 11 November 2026, journal
 * 161; it was the adapters' 8,000 default, which failed hard prompts by spending it all on
 * thinking). The run's time allocation still bounds each call.
 */
export const CHIEF_MAX_OUTPUT_TOKENS = 32000;
export type Message = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  reasoning_details?: unknown[];
};
/** OpenAI-style multimodal parts. Only the current turn's model input carries them; persisted history stays text. */
export type ContentPart =
  // cache_control is a wire-only provider prompt-cache marker (see cacheHints).
  | { type: "text"; text: string; cache_control?: { type: "ephemeral" } }
  | { type: "image_url"; image_url: { url: string } };
export type ModelMessage = Omit<Message, "content"> & {
  content: string | ContentPart[] | null;
};
/** Per-image input allowance used for cost estimates; providers bill roughly this order for a phone photo. */
export const IMAGE_TOKEN_ALLOWANCE = 1600;
/** Byte size for estimates: base64 image data is replaced by a fixed token allowance. */
export function estimateInputBytes(messages: ModelMessage[]) {
  let images = 0;
  const text = JSON.stringify(messages, (key, value) =>
    key === "image_url" && value && typeof value === "object"
      ? (images++, {})
      : value,
  );
  return Buffer.byteLength(text) + images * IMAGE_TOKEN_ALLOWANCE * 4;
}
export type ToolCall = {
  id: string;
  type: "function";
  /** Optional provider ordering metadata, preserved across tool continuation. */
  index?: number;
  function: { name: string; arguments: string };
};
export type ToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};
export type Generation = {
  message: Message;
  provider?: string;
  usage?: Record<string, unknown>;
  model?: string;
  /** Why the model stopped (provider value, at most 60 characters), e.g. stop or length. */
  finishReason?: string;
};
export const REASONING_EFFORTS = ["low", "medium", "high"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
export interface ModelAdapter {
  readonly model?: string;
  generate(input: {
    messages: ModelMessage[];
    /**
     * Indices in `messages` that end older history and the previous exchange (context.ts):
     * cross-turn prompt-cache breakpoints for Anthropic models (journal 234). At most two:
     * the adapters mark each one, beside the opening system message and the last block, and
     * Anthropic allows four marks. Callers that build no conversation leave it out.
     */
    cacheBreaks?: number[];
    tools: ToolDefinition[];
    reasoning: ReasoningEffort;
    signal: AbortSignal;
    sessionId?: string;
    /** Sent as OpenRouter session_id instead of sessionId; prompt caches are partitioned by it. */
    cacheKey?: string;
    /**
     * The owner run whose recorded thinking states this call replays, in place of the call's
     * own spending scope. A /btw aside (src/aside.ts) sends a running turn's messages under its
     * own run; their thinking blocks need that turn's states to be rebuilt exactly as sent.
     * Thinking blocks the call returns are then not recorded. Direct Anthropic route only.
     */
    replayScope?: { user: string; run: string };
    /** Coding opt-in: accept only confirmed complete provider responses. */
    requireComplete?: boolean;
    /**
     * Trusted per-request output allowance. Omitted, it is 8,000. Chief's agent loop sends
     * CHIEF_MAX_OUTPUT_TOKENS; the learner and the judge send their own (LEARNING_LIMITS,
     * JUDGE_LIMITS), and coding calls send their profile's.
     */
    maxOutputTokens?: number;
    /** Coding-only opt-in. Ordinary assistant requests keep their existing path. */
    stream?: boolean;
    onProgress?: (value: StreamProgress) => Promise<void> | void;
    /**
     * Observes each tool call's input while it streams (Telegram live typing): a start event
     * per tool_use block, then its raw JSON fragments. Only the direct Anthropic adapter calls
     * it; other adapters ignore it. Synchronous; a throw is ignored and never fails the call.
     */
    onToolInput?: (event: import("./live-reply.js").ToolInputEvent) => void;
  }): Promise<Generation>;
}
/** Mark one message for prompt caching; text content becomes a single marked text block. */
function marked(message: ModelMessage): ModelMessage | undefined {
  const cache_control = { type: "ephemeral" as const };
  if (typeof message.content === "string" && message.content)
    return {
      ...message,
      content: [{ type: "text", text: message.content, cache_control }],
    };
  const last = Array.isArray(message.content)
    ? message.content.at(-1)
    : undefined;
  if (last?.type === "text")
    return {
      ...message,
      content: [
        ...(message.content as ContentPart[]).slice(0, -1),
        { ...last, cache_control },
      ],
    };
  return undefined;
}
/**
 * Provider prompt-cache hints (journal 100), measured on OpenRouter on 19 October 2026 with
 * synthetic Chief-shaped requests:
 * - Anthropic models cache nothing unmarked. Explicit markers alone are read back (an opening
 *   system marker re-read 12,667 tokens with no top-level marker); a marker on the last message
 *   before the per-call state message also caches the growing in-turn history.
 * - Gemini Flash keeps an explicit cache on the opening system message although the request
 *   tail changes; Argon's implicit cache never hit with a changing tail.
 * Other providers cache automatically, so their requests are unchanged. Wire-only: callers'
 * messages, journals and hashes keep the original content.
 *
 * Anthropic allows four breakpoints, and a top-level automatic marker takes one of them. Since
 * journal 234 the four are explicit, the same as the direct route (anthropic.ts translate):
 * - the opening system message (instructions, memories, stable configuration), which still
 *   reads back when the conversation after it misses (an effort change, a moved window);
 * - the end of older history and the end of the previous exchange (`breaks`): the second is
 *   the first one of the next turn, so a new owner message reads the conversation from cache;
 * - the last markable message before the per-call state message, which carries the cache
 *   from one step of a turn to the next.
 * The top-level marker is gone: its breakpoint lands on the state message, a write every call.
 * Without breaks (a caller that builds no conversation) the owner's current message keeps the
 * entry it had (journal 104); with breaks the end of the previous exchange, just before the
 * exchange index and the owner's message, serves as that in-turn fallback.
 */
export function cacheHints(
  model: string,
  messages: ModelMessage[],
  breaks: number[] = [],
) {
  const at = (index: number) => {
    const message = index >= 0 ? messages[index] : undefined;
    const replacement = message && marked(message);
    return replacement
      ? messages.map((m, i) => (i === index ? replacement : m))
      : undefined;
  };
  if (model.startsWith("anthropic/")) {
    const end =
      messages.at(-1)?.role === "system" && messages.length > 1
        ? messages.length - 2
        : messages.length - 1;
    // The nearest markable message at or before an index (tool calls without text are not).
    const markable = (from: number) => {
      let index = from;
      while (index >= 0 && !marked(messages[index]!)) index--;
      return index;
    };
    const marks = new Set<number>();
    if (messages[0]?.role === "system" && marked(messages[0])) marks.add(0);
    const valid = breaks.filter(
      (b) => Number.isSafeInteger(b) && b >= 0 && b <= end,
    );
    for (const b of valid) marks.add(markable(b));
    marks.add(markable(end));
    // The owner's current message never changes during a turn. In production (20 October)
    // later calls missed entirely after a mid-turn tool load; the hypothesis (journal 104)
    // is that removing the previous step's reasoning broke the only entry each call wrote.
    if (!valid.length)
      marks.add(
        messages.findLastIndex(
          (m, i) => m.role === "user" && i <= end && !!marked(m),
        ),
      );
    marks.delete(-1);
    return {
      messages: marks.size
        ? messages.map((m, i) => (marks.has(i) ? marked(m)! : m))
        : messages,
    };
  }
  if (model.startsWith("google/") && messages[0]?.role === "system")
    return { messages: at(0) ?? messages };
  return { messages };
}
export class ModelError extends Error {
  constructor(
    message: string,
    readonly transient = false,
    readonly diagnostics: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
export class OpenRouter implements ModelAdapter {
  constructor(
    private key: string,
    readonly model = "openai/gpt-5.6-sol",
    private inputPrice = 2,
    private outputPrice = 10,
    private transport: typeof fetch = fetch,
  ) {
    if (![inputPrice, outputPrice].every((n) => Number.isFinite(n) && n > 0))
      throw new Error("Provider price ceilings must be positive");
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
    const ledger = spending.getStore();
    const estimate =
      ((estimateInputBytes(input.messages) +
        Buffer.byteLength(JSON.stringify(input.tools)) +
        4096) *
        this.inputPrice *
        1.25) /
        1e6 +
      (maxOutputTokens * this.outputPrice) / 1e6;
    const charge = await ledger?.begin("openrouter-main", estimate);
    let response: Response;
    try {
      response = await this.transport(
        "https://openrouter.ai/api/v1/chat/completions",
        {
          method: "POST",
          signal: input.signal,
          headers: {
            Authorization: `Bearer ${this.key}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: this.model,
            ...((input.cacheKey ?? input.sessionId)
              ? { session_id: input.cacheKey ?? input.sessionId }
              : {}),
            ...cacheHints(this.model, input.messages, input.cacheBreaks),
            tools: input.tools.map((f) => ({ type: "function", function: f })),
            reasoning: { enabled: true, effort: input.reasoning },
            // No price sort: OpenRouter's default routing avoids providers with recent
            // outages while still preferring cheaper ones under the max_price ceilings.
            provider: {
              max_price: {
                prompt: this.inputPrice,
                completion: this.outputPrice,
              },
              require_parameters: true,
            },
            max_tokens: maxOutputTokens,
            stream: input.stream ?? false,
          }),
        },
      );
    } catch (error) {
      if (!input.stream) throw error;
      if (input.signal.aborted) throw input.signal.reason;
      throw new ModelError("Model transport failed", true, {
        failureCode: "transport",
      });
    }
    if (!response.ok)
      throw new ModelError(
        response.status === 404
          ? "No eligible provider is available within the configured price and parameter limits."
          : `Model request failed (HTTP ${response.status}); price limits remain enforced.`,
        response.status === 429 || response.status >= 500,
        { httpStatus: response.status },
      );
    let data: any;
    try {
      data = input.stream
        ? await readGenerationStream(
            response,
            input.signal,
            input.onProgress,
            // Pi complete-response requests may contain one SSE envelope per
            // token. Bound transport overhead separately from report content.
            input.requireComplete
              ? Math.max(1600000, maxOutputTokens * 1024)
              : undefined,
          )
        : await response.json();
    } catch (error) {
      if (!input.stream) throw error;
      if (input.signal.aborted) throw input.signal.reason;
      if (error instanceof StreamFailure)
        throw new ModelError(
          "Model stream failed",
          error.code === "disconnected" ||
            (error.code === "provider" &&
              (error.providerTransient ||
                error.httpStatus === 429 ||
                (error.httpStatus !== undefined &&
                  error.httpStatus >= 500 &&
                  error.httpStatus <= 599))),
          {
            failureCode: error.code,
            ...(error.finishReason ? { finishReason: error.finishReason } : {}),
            ...(error.httpStatus ? { httpStatus: error.httpStatus } : {}),
          },
        );
      throw new ModelError("Model response transport failed", true, {
        failureCode: "transport",
      });
    }
    if (charge) await ledger!.settle(charge, data?.usage);
    const choice = data?.choices?.[0];
    const m = choice?.message;
    // Keep structural diagnostics only; never log response text or provider raw errors.
    const diagnostics = {
      provider:
        typeof data?.provider === "string" ? data.provider.slice(0, 100) : null,
      responseId: typeof data?.id === "string" ? data.id.slice(0, 160) : null,
      finishReason:
        typeof choice?.finish_reason === "string"
          ? choice.finish_reason.slice(0, 60)
          : null,
      errorCode: Number.isInteger(Number(data?.error?.code))
        ? Number(data.error.code)
        : null,
      hasUsage: !!data?.usage,
    };
    if (data?.error) {
      const code = diagnostics.errorCode;
      throw new ModelError(
        "The model provider could not complete the request. Please try again shortly.",
        code === 429 || (code !== null && code >= 500 && code <= 599),
        diagnostics,
      );
    }
    if (
      input.requireComplete &&
      !["stop", "tool_calls"].includes(choice?.finish_reason)
    )
      throw new ModelError(
        "The model response did not finish completely; no output was accepted.",
        false,
        { ...diagnostics, failureCode: "incomplete" },
      );
    const hasText =
      typeof m?.content === "string" && m.content.trim().length > 0;
    const hasTools = Array.isArray(m?.tool_calls) && m.tool_calls.length > 0;
    if (!hasText && !hasTools)
      throw new ModelError(
        "The model provider returned an empty response. Please try again shortly.",
        !["length", "content_filter"].includes(choice?.finish_reason),
        { ...diagnostics, failureCode: "empty" },
      );
    if (
      m.tool_calls &&
      !m.tool_calls.every(
        (t: any) =>
          typeof t.id === "string" &&
          t.type === "function" &&
          typeof t.function?.name === "string" &&
          typeof t.function?.arguments === "string",
      )
    )
      throw new ModelError("Invalid model tool calls");
    return {
      message: {
        role: "assistant",
        content: m.content ?? null,
        ...(m.tool_calls?.length ? { tool_calls: m.tool_calls } : {}),
        ...(m.reasoning_details
          ? { reasoning_details: m.reasoning_details }
          : {}),
      },
      provider: data.provider,
      model: data.model ?? this.model,
      usage: data.usage,
      ...(diagnostics.finishReason
        ? { finishReason: diagnostics.finishReason }
        : {}),
    };
  }
}
