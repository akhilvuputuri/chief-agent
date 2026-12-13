import test from "node:test";
import assert from "node:assert/strict";
import {
  GEMINI_ROUTE,
  GeminiDirect,
  isGeminiDirectReasoning,
  stripGeminiDirectReasoning,
} from "../src/gemini.js";
import { ModelError, type ModelMessage } from "../src/model.js";
import { spending, type Spending } from "../src/spending.js";

const prices = { input: 2, output: 12, cacheRead: 0.1 };
const encoder = new TextEncoder();
const KEY = "sentinel-key-123";
const SECRET = "SENTINEL provider message text";
type Chunk = Record<string, any>;

/** A hand-built SSE response: one `data:` event per GenerateContentResponse chunk. */
function sse(chunks: Chunk[], { close = true } = {}) {
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const c of chunks)
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(c)}\r\n\r\n`),
          );
        if (close) controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
}
const usageMetadata = {
  promptTokenCount: 10000,
  cachedContentTokenCount: 6000,
  candidatesTokenCount: 300,
  thoughtsTokenCount: 700,
  totalTokenCount: 11000,
};
/** One chunk carrying parts, with the finish reason and usage of a final chunk. */
const final = (parts: Chunk[], finishReason = "STOP", extra: Chunk = {}) => ({
  candidates: [{ content: { role: "model", parts }, finishReason }],
  usageMetadata,
  responseId: "resp_1",
  modelVersion: "gemini-4-neon",
  ...extra,
});
const errorResponse = (
  status: number,
  error: Chunk,
  headers: Record<string, string> = {},
) =>
  new Response(JSON.stringify({ error: { message: SECRET, ...error } }), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

function adapter(respond: (call: number) => Response | Promise<Response>) {
  const requests: { url: string; headers: Headers; body: any }[] = [];
  const model = new GeminiDirect(KEY, {
    model: "anthropic/claude-opus-5.5",
    servedModel: "google/gemini-4-neon",
    nativeModel: "gemini-4-neon",
    prices,
    transport: (async (url: unknown, init?: RequestInit) => {
      requests.push({
        url: String(url),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)),
      });
      return respond(requests.length);
    }) as typeof fetch,
  });
  return { model, requests };
}
const run = (
  model: GeminiDirect,
  messages: ModelMessage[],
  extra: Partial<Parameters<GeminiDirect["generate"]>[0]> = {},
) =>
  model.generate({
    messages,
    tools: [],
    reasoning: "medium",
    signal: new AbortController().signal,
    ...extra,
  });
const user = (content: string): ModelMessage => ({ role: "user", content });
const reply = () => sse([final([{ text: "Done." }])]);

test("requests carry the key in a header, the system instruction, merged roles, tools, thinking level and images", async () => {
  const { model, requests } = adapter(reply);
  const messages: ModelMessage[] = [
    { role: "system", content: "Stable instructions" },
    { role: "system", content: "Memories" },
    user("first"),
    {
      role: "user",
      content: [
        { type: "text", text: "Look" },
        { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
      ],
    },
    { role: "assistant", content: "Seen." },
    user("next"),
    { role: "system", content: "state" },
  ];
  const result = await run(model, messages, {
    reasoning: "high",
    maxOutputTokens: 32000,
    tools: [
      {
        name: "memory_set",
        description: "Save",
        parameters: { type: "object", properties: { v: { type: "string" } } },
      },
    ],
  });
  const { url, headers, body } = requests[0]!;
  assert.equal(
    url,
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse",
  );
  assert.ok(!url.includes(KEY));
  assert.equal(headers.get("x-goog-api-key"), KEY);
  assert.equal(headers.get("content-type"), "application/json");
  assert.deepEqual(body.systemInstruction, {
    parts: [{ text: "Stable instructions\n\nMemories" }],
  });
  assert.deepEqual(body.contents, [
    {
      role: "user",
      parts: [
        { text: "first" },
        { text: "Look" },
        { inlineData: { mimeType: "image/png", data: "AAAA" } },
      ],
    },
    { role: "model", parts: [{ text: "Seen." }] },
    {
      role: "user",
      parts: [
        { text: "next" },
        { text: "<system-reminder>\nstate\n</system-reminder>" },
      ],
    },
  ]);
  assert.deepEqual(body.tools, [
    {
      functionDeclarations: [
        {
          name: "memory_set",
          description: "Save",
          parametersJsonSchema: {
            type: "object",
            properties: { v: { type: "string" } },
          },
        },
      ],
    },
  ]);
  assert.deepEqual(body.generationConfig, {
    maxOutputTokens: 32000,
    thinkingConfig: { thinkingLevel: "HIGH", includeThoughts: false },
  });
  for (const key of ["toolConfig", "safetySettings", "cachedContent", "store"])
    assert.ok(!(key in body));
  assert.equal(result.message.content, "Done.");
  assert.equal(result.provider, "Google AI Studio");
  assert.equal(result.model, "google/gemini-4-neon");
  assert.equal(result.finishReason, "stop");

  // Each effort maps to its level; no tools means no tools key; the default allowance.
  for (const [effort, level] of [
    ["low", "LOW"],
    ["medium", "MEDIUM"],
  ] as const) {
    await run(model, [user("x")], { reasoning: effort });
    const last = requests.at(-1)!.body;
    assert.equal(last.generationConfig.thinkingConfig.thinkingLevel, level);
    assert.equal(last.generationConfig.maxOutputTokens, 8000);
    assert.ok(!("tools" in last));
  }
});

test("tool calls round trip: ids echoed, results grouped in call order, strings wrapped", async () => {
  const { model, requests } = adapter((call) =>
    call === 1
      ? sse([
          final(
            [
              {
                functionCall: { id: "fc_a", name: "read", args: { p: 1 } },
                thoughtSignature: "sig-a",
              },
              { functionCall: { id: "fc_b", name: "write", args: {} } },
            ],
            "STOP",
          ),
        ])
      : reply(),
  );
  const first = await run(model, [user("go")]);
  assert.equal(first.finishReason, "tool_calls");
  assert.deepEqual(first.message.tool_calls, [
    {
      id: "fc_a",
      type: "function",
      function: { name: "read", arguments: '{"p":1}' },
    },
    {
      id: "fc_b",
      type: "function",
      function: { name: "write", arguments: "{}" },
    },
  ]);
  assert.deepEqual(first.message.reasoning_details, [
    {
      type: "gemini.thought_signature",
      format: "gemini-direct-v1",
      signature: "sig-a",
      position: 0,
    },
  ]);
  // Results arrive out of order; they go back in call order, in one user content.
  await run(model, [
    user("go"),
    first.message,
    { role: "tool", tool_call_id: "fc_b", content: "wrote" },
    { role: "tool", tool_call_id: "fc_a", content: "read it" },
    { role: "system", content: "state" },
  ]);
  const contents = requests[1]!.body.contents;
  assert.equal(contents.length, 3);
  assert.deepEqual(contents[1], {
    role: "model",
    parts: [
      {
        functionCall: { id: "fc_a", name: "read", args: { p: 1 } },
        thoughtSignature: "sig-a",
      },
      { functionCall: { id: "fc_b", name: "write", args: {} } },
    ],
  });
  assert.deepEqual(contents[2], {
    role: "user",
    parts: [
      {
        functionResponse: {
          id: "fc_a",
          name: "read",
          response: { result: "read it" },
        },
      },
      {
        functionResponse: {
          id: "fc_b",
          name: "write",
          response: { result: "wrote" },
        },
      },
      { text: "<system-reminder>\nstate\n</system-reminder>" },
    ],
  });
});

test("signatures keep their positions, a foreign first call gets the placeholder, and foreign reasoning is never sent", async () => {
  const { model, requests } = adapter(reply);
  const sig = (signature: string, position: number) => ({
    type: "gemini.thought_signature",
    format: "gemini-direct-v1",
    signature,
    position,
  });
  await run(model, [
    user("go"),
    {
      role: "assistant",
      content: "Checking.",
      tool_calls: [
        {
          id: "c1",
          type: "function",
          function: { name: "a", arguments: "{}" },
        },
        {
          id: "c2",
          type: "function",
          function: { name: "b", arguments: "not json" },
        },
      ],
      reasoning_details: [
        sig("s-call", 1),
        { type: "reasoning.text", text: "foreign thoughts" },
        {
          type: "anthropic.thinking",
          format: "anthropic-direct-v1",
          block: {},
        },
      ],
    },
    { role: "tool", tool_call_id: "c1", content: "1" },
    { role: "tool", tool_call_id: "c2", content: "2" },
    // A step produced by another provider (no stored signature).
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "functions.memory_set:0",
          type: "function",
          function: { name: "memory_set", arguments: '{"v":"x"}' },
        },
      ],
    },
    { role: "tool", tool_call_id: "functions.memory_set:0", content: "ok" },
    // A text-only answer whose signature's position (1) has no part: the last part takes it.
    {
      role: "assistant",
      content: "All done.",
      reasoning_details: [sig("s-end", 1)],
    },
    user("thanks"),
  ]);
  const contents = requests[0]!.body.contents;
  assert.deepEqual(contents[1].parts, [
    { text: "Checking." },
    {
      functionCall: { id: "c1", name: "a", args: {} },
      thoughtSignature: "s-call",
    },
    { functionCall: { id: "c2", name: "b", args: {} } },
  ]);
  assert.deepEqual(contents[3].parts, [
    {
      functionCall: {
        id: "functions.memory_set:0",
        name: "memory_set",
        args: { v: "x" },
      },
      thoughtSignature: "skip_thought_signature_validator",
    },
  ]);
  assert.deepEqual(contents[5].parts, [
    { text: "All done.", thoughtSignature: "s-end" },
  ]);
  const wire = JSON.stringify(requests[0]!.body);
  assert.ok(!wire.includes("foreign thoughts"));
  assert.ok(!wire.includes("anthropic"));
});

test("streamed text concatenates and a signature in an empty text part takes the next position", async () => {
  const { model } = adapter(() =>
    sse([
      {
        candidates: [{ content: { role: "model", parts: [{ text: "Hel" }] } }],
      },
      { candidates: [{ content: { role: "model", parts: [{ text: "lo" }] } }] },
      {
        candidates: [
          {
            content: {
              role: "model",
              parts: [{ text: "secret thought", thought: true }],
            },
          },
        ],
      },
      final([{ text: "", thoughtSignature: "sig-last" }]),
    ]),
  );
  const result = await run(model, [user("hi")]);
  assert.equal(result.message.content, "Hello");
  assert.deepEqual(result.message.reasoning_details, [
    {
      type: "gemini.thought_signature",
      format: "gemini-direct-v1",
      signature: "sig-last",
      position: 1,
    },
  ]);
  // A missing call id is generated.
  const generated = adapter(() =>
    sse([final([{ functionCall: { name: "x", args: {} } }])]),
  );
  const call = (await run(generated.model, [user("hi")])).message
    .tool_calls![0]!;
  assert.match(call.id, /^call_[0-9a-f]+$/);
});

test("frames split across reads, and a last frame without a blank line, are read whole", async () => {
  const wire =
    `data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "Hel" }] } }] })}\r\n\r\n` +
    `data: ${JSON.stringify(final([{ text: "lo." }]))}`;
  // Cut inside the first frame's JSON and between its \r and \n.
  const cuts = [20, wire.indexOf("\r\n") + 1];
  const pieces = [
    wire.slice(0, cuts[0]),
    wire.slice(cuts[0], cuts[1]),
    wire.slice(cuts[1]),
  ];
  const { model } = adapter(
    () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const piece of pieces)
              controller.enqueue(encoder.encode(piece));
            controller.close();
          },
        }),
      ),
  );
  const result = await run(model, [user("Hi")]);
  assert.equal(result.message.content, "Hello.");
  assert.equal(result.finishReason, "stop");
});

test("usage and cost count cached input, thinking and tool-use prompt tokens", async () => {
  const { model } = adapter(() =>
    sse([
      final([{ text: "x" }], "STOP", {
        usageMetadata: { ...usageMetadata, toolUsePromptTokenCount: 500 },
      }),
    ]),
  );
  const { usage } = await run(model, [user("hi")]);
  assert.deepEqual(usage, {
    prompt_tokens: 10500,
    completion_tokens: 1000,
    total_tokens: 11500,
    prompt_tokens_details: { cached_tokens: 6000, cache_write_tokens: 0 },
    completion_tokens_details: { reasoning_tokens: 700 },
    cost: (4500 * 2 + 6000 * 0.1 + 1000 * 12) / 1e6,
    route: GEMINI_ROUTE,
  });
  assert.equal(GEMINI_ROUTE, "gemini-direct");
});

test("finish reasons: length, refusals, block reasons and malformed outcomes", async () => {
  const length = adapter(() => sse([final([{ text: "cut" }], "MAX_TOKENS")]));
  assert.equal((await run(length.model, [user("x")])).finishReason, "length");
  await assert.rejects(
    run(length.model, [user("x")], { requireComplete: true }),
    (e: ModelError) =>
      e.diagnostics.failureCode === "incomplete" && !e.transient,
  );
  const emptyLength = adapter(() => sse([final([], "MAX_TOKENS")]));
  await assert.rejects(
    run(emptyLength.model, [user("x")]),
    (e: ModelError) => e.diagnostics.failureCode === "empty" && !e.transient,
  );

  for (const reason of [
    "SAFETY",
    "RECITATION",
    "PROHIBITED_CONTENT",
    "IMAGE_SAFETY",
  ]) {
    const { model } = adapter(() =>
      sse([final([{ text: "partial" }], reason)]),
    );
    await assert.rejects(run(model, [user("x")]), (e: ModelError) => {
      assert.equal(e.diagnostics.failureCode, "refusal");
      assert.equal(e.diagnostics.refusalCategory, reason.toLowerCase());
      assert.equal(e.transient, false);
      assert.equal(e.diagnostics.providerFault, undefined);
      assert.equal((e.diagnostics.usage as any).route, GEMINI_ROUTE);
      return true;
    });
  }
  const blocked = adapter(() =>
    sse([{ promptFeedback: { blockReason: "SAFETY" }, usageMetadata }]),
  );
  await assert.rejects(run(blocked.model, [user("x")]), (e: ModelError) => {
    assert.equal(e.diagnostics.failureCode, "refusal");
    assert.equal(e.diagnostics.providerFault, undefined);
    assert.ok((e.diagnostics.usage as any).cost > 0);
    return true;
  });

  for (const reason of [
    "MALFORMED_FUNCTION_CALL",
    "MISSING_THOUGHT_SIGNATURE",
    "OTHER",
    "NEW_REASON",
  ]) {
    const { model } = adapter(() => sse([final([{ text: "x" }], reason)]));
    await assert.rejects(run(model, [user("x")]), (e: ModelError) => {
      assert.equal(e.diagnostics.failureCode, "malformed");
      assert.equal(e.transient, true);
      assert.equal((e.diagnostics.usage as any).prompt_tokens, 10000);
      return true;
    });
  }
  // A stream that ends without a finish reason was cut off.
  const cut = adapter(() =>
    sse([{ candidates: [{ content: { parts: [{ text: "x" }] } }] }]),
  );
  await assert.rejects(
    run(cut.model, [user("x")]),
    (e: ModelError) =>
      e.diagnostics.failureCode === "disconnected" && e.transient,
  );
});

test("errors classify into provider faults with enum diagnostics only", async () => {
  const cases: [Response | (() => never), Record<string, unknown>, boolean][] =
    [
      [
        errorResponse(400, {
          code: 400,
          status: "INVALID_ARGUMENT",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.ErrorInfo",
              reason: "API_KEY_INVALID",
            },
          ],
        }),
        {
          providerFault: "auth",
          errorType: "INVALID_ARGUMENT",
          errorCode: "api_key_invalid",
        },
        false,
      ],
      [
        errorResponse(401, { status: "UNAUTHENTICATED" }),
        { providerFault: "auth" },
        false,
      ],
      [
        errorResponse(400, { status: "FAILED_PRECONDITION" }),
        { providerFault: "billing" },
        false,
      ],
      [
        errorResponse(400, { status: "INVALID_ARGUMENT" }),
        { providerFault: "rejected" },
        false,
      ],
      [errorResponse(402, {}), { providerFault: "billing" }, false],
      [
        errorResponse(403, { status: "PERMISSION_DENIED" }),
        { providerFault: "permission" },
        false,
      ],
      [
        errorResponse(404, { status: "NOT_FOUND" }),
        { providerFault: "not_found" },
        false,
      ],
      [
        errorResponse(429, {
          status: "RESOURCE_EXHAUSTED",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.RetryInfo",
              retryDelay: "12s",
            },
          ],
        }),
        { providerFault: "rate_limit", retryAfterSeconds: 12 },
        true,
      ],
      [
        errorResponse(429, {}, { "retry-after": "7" }),
        { providerFault: "rate_limit", retryAfterSeconds: 7 },
        true,
      ],
      [
        errorResponse(500, { status: "INTERNAL" }),
        { providerFault: "unavailable" },
        true,
      ],
      [
        errorResponse(503, { status: "UNAVAILABLE" }),
        { providerFault: "unavailable" },
        true,
      ],
      [
        errorResponse(504, { status: "DEADLINE_EXCEEDED" }),
        { providerFault: "unavailable" },
        true,
      ],
      [errorResponse(413, {}), { providerFault: undefined }, false],
      [
        () => {
          throw new TypeError(`fetch failed ${SECRET}`);
        },
        { providerFault: "unavailable", failureCode: "transport" },
        true,
      ],
    ];
  for (const [response, expected, transient] of cases) {
    const { model } = adapter(() =>
      typeof response === "function" ? response() : response,
    );
    await assert.rejects(run(model, [user("x")]), (e: ModelError) => {
      assert.ok(e instanceof ModelError);
      for (const [key, value] of Object.entries(expected))
        assert.equal(e.diagnostics[key], value, key);
      assert.equal(e.transient, transient);
      assert.equal(e.diagnostics.route, GEMINI_ROUTE);
      const all = `${e.message} ${JSON.stringify(e.diagnostics)}`;
      assert.ok(!all.includes("SENTINEL"));
      assert.ok(!all.includes(KEY));
      return true;
    });
  }
  // An error event after output started is not a provider fault.
  const late = adapter(() =>
    sse([
      { candidates: [{ content: { parts: [{ text: "partial" }] } }] },
      { error: { code: 503, status: "UNAVAILABLE", message: SECRET } },
    ]),
  );
  await assert.rejects(run(late.model, [user("x")]), (e: ModelError) => {
    assert.equal(e.diagnostics.httpStatus, 503);
    assert.equal(e.diagnostics.providerFault, undefined);
    assert.ok(!JSON.stringify(e.diagnostics).includes("SENTINEL"));
    return true;
  });
});

test("progress reports bytes when streaming and abort rethrows the signal's reason", async () => {
  const progress: any[] = [];
  const { model } = adapter(reply);
  await run(model, [user("x")], {
    stream: true,
    onProgress: (value) => {
      progress.push(value);
      throw new Error("a failing progress report is ignored");
    },
  });
  assert.ok(progress.length >= 1);
  assert.ok(
    progress.every((p) => p.provider === "Google AI Studio" && p.bytes > 0),
  );
  const quiet: any[] = [];
  await run(model, [user("x")], { onProgress: (v) => void quiet.push(v) });
  assert.equal(quiet.length, 0);

  const controller = new AbortController();
  const reason = new Error("cancelled");
  const hanging = adapter(() =>
    sse([{ candidates: [{ content: { parts: [{ text: "x" }] } }] }], {
      close: false,
    }),
  );
  await assert.rejects(
    run(hanging.model, [user("x")], {
      signal: controller.signal,
      stream: true,
      onProgress: () => controller.abort(reason),
    }),
    (error) => error === reason,
  );
});

test("the spending ledger records an estimate and settles billed responses", async () => {
  const calls: any[] = [];
  const ledger = {
    begin: async (provider: string, estimate: number) => (
      calls.push({ provider, estimate }),
      `charge-${calls.length}`
    ),
    settle: async (id: string, usage: any) => void calls.push({ id, usage }),
  } as unknown as Spending;
  const { model } = adapter(reply);
  const result = await spending.run(ledger, () => run(model, [user("x")]));
  assert.equal(calls[0].provider, "gemini-main");
  assert.ok(calls[0].estimate > (8000 * 12) / 1e6);
  assert.deepEqual(calls[1], { id: "charge-1", usage: result.usage });
  // A refused but billed response is settled too.
  const refused = adapter(() => sse([final([{ text: "x" }], "SAFETY")]));
  await assert.rejects(
    spending.run(ledger, () => run(refused.model, [user("x")])),
  );
  assert.equal(calls[3].id, "charge-3");
  assert.equal(calls[3].usage.route, GEMINI_ROUTE);
});

test("is/strip helpers and constructor validation", () => {
  const own = {
    type: "gemini.thought_signature",
    format: "gemini-direct-v1",
    signature: "s",
    position: 0,
  };
  const foreign = { type: "reasoning.text", text: "t" };
  assert.ok(isGeminiDirectReasoning(own));
  assert.ok(!isGeminiDirectReasoning(foreign));
  assert.ok(!isGeminiDirectReasoning({ ...own, format: "other" }));
  const untouched: ModelMessage = { role: "user", content: "x" };
  const stripped = stripGeminiDirectReasoning<ModelMessage>([
    untouched,
    { role: "assistant", content: "a", reasoning_details: [own, foreign] },
    { role: "assistant", content: "b", reasoning_details: [own] },
  ]);
  assert.equal(stripped[0], untouched);
  assert.deepEqual(stripped[1]!.reasoning_details, [foreign]);
  assert.ok(!("reasoning_details" in stripped[2]!));
  const clean: ModelMessage[] = [
    untouched,
    { role: "assistant", content: "a", reasoning_details: [foreign] },
  ];
  assert.equal(stripGeminiDirectReasoning(clean), clean);

  const options = {
    model: "google/gemini-4-neon",
    servedModel: "google/gemini-4-neon",
    nativeModel: "gemini-4-neon",
    prices,
  };
  assert.throws(
    () => new GeminiDirect(KEY, { ...options, nativeModel: "gpt-5" }),
    /Unsupported Gemini model/,
  );
  assert.throws(
    () =>
      new GeminiDirect(KEY, {
        ...options,
        prices: { ...prices, cacheRead: 0 },
      }),
    /prices must be positive/,
  );
  const model = new GeminiDirect(KEY, options);
  assert.equal(model.model, "google/gemini-4-neon");
  return assert.rejects(
    run(model, [user("x")], { maxOutputTokens: 200000 }),
    /Invalid model output allowance/,
  );
});
