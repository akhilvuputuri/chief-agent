import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CodingRuntime,
  TaskStore,
  localExecutor,
  nativeModel,
} from "@chief-agent/pi-runtime";
import { GeminiGenerateGateway } from "../src/gemini.js";
import { server } from "../src/server.js";
import { codingApi } from "../src/coding/api.js";
import { artifactHash } from "../src/coding/github.js";
import { candidateHeader } from "../src/coding/schema.js";
import {
  assembleGenerateStream,
  type CodingGemini,
} from "../src/coding/pi-gemini.js";
import type { CodingAnthropic } from "../src/coding/pi-messages.js";
import { settings, fixture } from "./helpers/coding-fixture.js";
import {
  functionCall,
  generateResponse,
  generateStream,
  type FakeGeneration,
} from "../coding_runtime_pi/tests/gemini-sse.js";

// The policy's list prices for Gemini 4 Neon, $ per million tokens.
const prices = { input: 3, output: 15, cacheRead: 0.15 };
/** No model has an Anthropic route: the key is gone, or MODEL_PROVIDER is gemini. */
const noAnthropic: CodingAnthropic = {
  route: () => undefined,
  send: async () => {
    throw new Error("No Anthropic call is expected");
  },
};
/** Every model but `unrouted/model` is served by Neon, as a stand-in. */
const neon = (send: CodingGemini["send"]): CodingGemini => ({
  route: (model) =>
    model === "unrouted/model"
      ? undefined
      : {
          nativeModel: "gemini-4-neon",
          servedModel: "google/gemini-4-neon",
          prices,
        },
  send,
});
const streamed = (turn: FakeGeneration) =>
  new Response(generateStream(turn), {
    headers: { "content-type": "text/event-stream" },
  });

/** A running Pi job whose models Gemini serves, the gateway routes and the worker's capability. */
async function piJob(t: TestContext) {
  const sent: { nativeModel: string; body: any }[] = [];
  let reply: (body: any, signal: AbortSignal) => Promise<Response> = async () =>
    streamed({ parts: [{ text: "ok" }] });
  const f = await fixture(t, {
    anthropic: noAnthropic,
    gemini: neon(async (nativeModel, body, signal) => {
      sent.push({ nativeModel, body });
      return reply(body, signal);
    }),
  });
  const started = await f.start("pi-gemini");
  await f.c.tick();
  let job = await f.row(started.id);
  await f.db.query("UPDATE coding_jobs SET settings=$2::jsonb WHERE id=$1", [
    job.id,
    JSON.stringify({
      ...settings,
      limits: undefined,
      runtime: "pi",
      squad: false,
      autoMerge: false,
      effort: "medium",
      maxOutputTokens: 32000,
      reviewerMaxOutputTokens: 16000,
    }),
  ]);
  job = await f.row(job.id);
  const app = server();
  t.after(() => app.close());
  await codingApi(app, f.c);
  const headers = {
    "x-goog-api-key": f.c.token(job.id, job.attempt_id),
    "x-runtime-purpose": "agent",
  };
  const url = (role = "coder", model = "gemini-4-neon") =>
    `/coding/worker/${job.id}/pi/${role}/v1beta/models/${model}:streamGenerateContent?alt=sse`;
  const settled = async () => {
    for (let i = 0; i < 200; i++) {
      if (!(await f.row(job.id)).model_busy) return;
      await delay(10);
    }
    throw new Error("Model call was never recorded");
  };
  const calls = async () =>
    (
      await f.db.query(
        "SELECT id,role,state,input,result,result_box FROM coding_model_calls WHERE job_id=$1 ORDER BY created_at,id",
        [job.id],
      )
    ).rows;
  const events = async (kind: string) =>
    (
      await f.db.query(
        "SELECT payload FROM coding_events WHERE job_id=$1 AND payload->>'kind'=$2 ORDER BY created_at,id",
        [job.id, kind],
      )
    ).rows.map((r: any) => r.payload);
  const post = (
    payload: unknown,
    options: { url?: string; headers?: any } = {},
  ) =>
    app.inject({
      method: "POST",
      url: options.url ?? url(),
      payload: payload as any,
      headers: options.headers ?? headers,
    });
  return {
    f,
    job,
    app,
    headers,
    url,
    settled,
    calls,
    events,
    post,
    sent,
    setReply: (next: typeof reply) => {
      reply = next;
    },
  };
}

/** A request as Pi's Google client builds it (pi-ai 1.10.0 through @google/genai 3.6.1). */
const request = (overrides: Record<string, unknown> = {}) => ({
  contents: [
    { role: "user", parts: [{ text: "Fix the sum" }] },
    {
      role: "model",
      parts: [
        { text: "Read the file first.", thought: true },
        {
          functionCall: { name: "read", args: { path: "a" }, id: "call_1" },
          thoughtSignature: "c2lnLTE=",
        },
      ],
    },
    {
      role: "user",
      parts: [
        {
          functionResponse: {
            name: "read",
            response: { output: "source" },
            id: "call_1",
            parts: [
              { inlineData: { mimeType: "image/png", data: "iVBORw==" } },
            ],
          },
        },
      ],
    },
  ],
  systemInstruction: { role: "user", parts: [{ text: "Pi system prompt" }] },
  tools: [
    {
      functionDeclarations: [
        {
          name: "read",
          description: "Read a file",
          parametersJsonSchema: { type: "object", properties: {} },
        },
      ],
    },
  ],
  toolConfig: { functionCallingConfig: { mode: "VALIDATED" } },
  generationConfig: {
    maxOutputTokens: 65536,
    thinkingConfig: { includeThoughts: true, thinkingLevel: "HIGH" },
  },
  ...overrides,
});

test("the host relays Pi's request and Google's stream unchanged, deciding only the thinking level and output cap", async (t) => {
  const { post, headers, url, settled, calls, events, sent, setReply } =
    await piJob(t);
  const turn: FakeGeneration = {
    responseId: "resp_relay",
    parts: [
      { text: "Reading ", thought: true },
      { text: "café", thought: true },
      { text: "Now the next file." },
      functionCall("call_2", "read", { path: "b" }, "c2lnLTI="),
    ],
    usage: {
      promptTokenCount: 6000,
      cachedContentTokenCount: 5000,
      candidatesTokenCount: 150,
      thoughtsTokenCount: 50,
    },
  };
  setReply(async () => streamed(turn));
  assert.equal(
    (
      await post(request(), {
        headers: { ...headers, "x-goog-api-key": "forged" },
      })
    ).statusCode,
    401,
  );
  // The Messages route's key header is not this route's.
  assert.equal(
    (
      await post(request(), {
        headers: { "x-api-key": headers["x-goog-api-key"] },
      })
    ).statusCode,
    401,
  );
  const body = request();
  const response = await post(body);
  assert.equal(response.statusCode, 200);
  assert.match(String(response.headers["content-type"]), /text\/event-stream/);
  // The worker receives Google's bytes exactly.
  assert.equal(response.body, generateStream(turn));
  await settled();
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.nativeModel, "gemini-4-neon");
  // Only the job's output cap and effort replace Pi's values; nothing else changes.
  assert.deepEqual(sent[0]!.body, {
    ...body,
    generationConfig: {
      maxOutputTokens: 32000,
      thinkingConfig: { includeThoughts: true, thinkingLevel: "MEDIUM" },
    },
  });
  assert(!JSON.stringify(sent).includes(headers["x-goog-api-key"]));
  const [call] = await calls();
  assert.equal(call.state, "complete");
  assert.equal(call.role, "coder");
  assert.equal(call.input.purpose, "agent");
  assert.equal(call.input.requestedModel, settings.model);
  assert.equal(call.input.nativeModel, "gemini-4-neon");
  assert.equal(call.input.servedModel, "google/gemini-4-neon");
  assert.deepEqual(call.input.request.contents, body.contents);
  assert(!JSON.stringify(call).includes(headers["x-goog-api-key"]));
  // The recorded result is the response Google streamed, its text pieces joined.
  assert.equal(call.result.responseId, "resp_relay");
  assert.deepEqual(call.result.candidates[0].content.parts, [
    { text: "Reading café", thought: true },
    { text: "Now the next file." },
    {
      functionCall: { name: "read", args: { path: "b" }, id: "call_2" },
      thoughtSignature: "c2lnLTI=",
    },
  ]);
  assert.equal(call.result.candidates[0].finishReason, "STOP");
  const [usage] = await events("model_usage");
  assert.equal(usage.role, "coder");
  assert.equal(usage.purpose, "agent");
  assert.equal(usage.provider, "Gemini");
  assert.equal(usage.model, settings.model);
  assert.equal(usage.servedModel, "google/gemini-4-neon");
  assert.equal(usage.usage.route, "gemini-direct");
  assert.equal(usage.usage.prompt_tokens, 6000);
  assert.equal(usage.usage.prompt_tokens_details.cached_tokens, 5000);
  // Thinking is billed as output.
  assert.equal(usage.usage.completion_tokens, 200);
  // 1,000 uncached at $3, 5,000 cached at $0.15 and 200 out at $15, per million.
  assert.ok(
    Math.abs(usage.usage.cost - (1000 * 3 + 5000 * 0.15 + 200 * 15) / 1e6) <
      1e-12,
  );
  assert.equal(usage.incomplete, undefined);
});

test("the host refuses anything Pi's Google client does not send, before any call", async (t) => {
  const { post, url, headers, sent, events, f, job } = await piJob(t);
  const part = (extra: unknown, role = "user") =>
    request({ contents: [{ role, parts: [extra] }] });
  const refused: [string, unknown, RegExp, string][] = [
    [
      "a top-level field",
      request({ cachedContent: "cachedContents/x" }),
      /cachedContent/,
      "generate_field_refused",
    ],
    [
      "safety settings",
      request({ safetySettings: [] }),
      /safetySettings/,
      "generate_field_refused",
    ],
    [
      "a file the API would fetch",
      part({
        fileData: { fileUri: "https://example.com/x", mimeType: "text/html" },
      }),
      /fileData part/,
      "generate_part_refused",
    ],
    [
      "code execution output",
      part({ executableCode: { code: "1" } }, "model"),
      /executableCode part/,
      "generate_part_refused",
    ],
    [
      "a function call in a user turn",
      part({ functionCall: { name: "read", args: {} } }),
      /functionCall part/,
      "generate_part_refused",
    ],
    [
      "an extra key on a part",
      part({ text: "x", videoMetadata: {} }),
      /videoMetadata/,
      "generate_field_refused",
    ],
    [
      "an image by reference",
      part({
        inlineData: { mimeType: "image/png", data: "x", fileUri: "gs://b/o" },
      }),
      /fileUri/,
      "generate_field_refused",
    ],
    [
      "a tool Google runs",
      request({ tools: [{ googleSearch: {} }] }),
      /a tool Google runs/,
      "server_tool_refused",
    ],
    [
      "a tool Google runs beside Pi's",
      request({ tools: [{ functionDeclarations: [], urlContext: {} }] }),
      /urlContext/,
      "generate_field_refused",
    ],
    [
      "a declaration with a response schema",
      request({
        tools: [
          {
            functionDeclarations: [
              { name: "x", description: "y", response: {} },
            ],
          },
        ],
      }),
      /response in a function declaration/,
      "generate_field_refused",
    ],
    [
      "a forced function call",
      request({ toolConfig: { functionCallingConfig: { mode: "ANY" } } }),
      /must be automatic/,
      "tool_choice_refused",
    ],
    [
      "a restricted function list",
      request({
        toolConfig: {
          functionCallingConfig: {
            mode: "AUTO",
            allowedFunctionNames: ["report"],
          },
        },
      }),
      /must be automatic/,
      "tool_choice_refused",
    ],
    [
      "a temperature",
      request({ generationConfig: { maxOutputTokens: 10, temperature: 2 } }),
      /temperature/,
      "generate_field_refused",
    ],
    [
      "a response schema",
      request({ generationConfig: { responseMimeType: "application/json" } }),
      /responseMimeType/,
      "generate_field_refused",
    ],
    [
      "a thinking budget",
      request({
        generationConfig: { thinkingConfig: { thinkingBudget: 100000 } },
      }),
      /thinkingBudget/,
      "generate_field_refused",
    ],
    [
      "a turn with another role",
      request({ contents: [{ role: "system", parts: [{ text: "x" }] }] }),
      /Invalid generateContent request/,
      "generate_request_invalid",
    ],
    [
      "no output limit",
      request({ generationConfig: { thinkingConfig: {} } }),
      /Invalid generateContent request/,
      "generate_request_invalid",
    ],
    [
      "no contents",
      { generationConfig: {} },
      /Invalid generateContent request/,
      "generate_request_invalid",
    ],
  ];
  for (const [name, payload, message, reason] of refused) {
    const response = await post(payload);
    assert.equal(response.statusCode, 400, name);
    // Google's error shape, which Pi's client reads and does not retry.
    const error = response.json().error;
    assert.equal(error.code, 400, name);
    assert.equal(error.status, "INVALID_ARGUMENT", name);
    assert.match(error.message, message, name);
    const rejections = await events("worker_request_rejected");
    assert.equal(rejections.at(-1).reason, reason, name);
  }
  // The URL names the model, and it must be the one the role's route serves.
  for (const model of ["gemini-4-hydrogen", "gemini-4-neon:generateContent"]) {
    const response = await post(request(), { url: url("coder", model) });
    assert.equal(response.statusCode, 400);
    assert.match(response.json().error.message, /pinned role selection/);
  }
  // Pi warms no cache for a Gemini model.
  const warm = await post(request(), {
    headers: { ...headers, "x-runtime-purpose": "cache_warm" },
  });
  assert.equal(warm.statusCode, 400);
  assert.match(warm.json().error.message, /purpose/);
  assert.equal(sent.length, 0);
  assert.equal((await f.row(job.id)).used_models, 0);
});

test("each route serves only the models routed to it", async (t) => {
  const gemini = await piJob(t);
  // The Messages route refuses a job whose model has no Anthropic route.
  const onMessages = await gemini.app.inject({
    method: "POST",
    url: `/coding/worker/${gemini.job.id}/pi/coder/v1/messages?beta=true`,
    payload: { model: "claude-opus-5-5", max_tokens: 10, messages: [] },
    headers: { "x-api-key": gemini.headers["x-goog-api-key"] },
  });
  assert.equal(onMessages.statusCode, 400);
  assert.match(onMessages.json().error.message, /no direct Anthropic route/);
  assert.equal(
    (await gemini.events("worker_request_rejected")).at(-1).reason,
    "model_not_direct",
  );
  // The generateContent route refuses a job whose model Anthropic serves: with both routes
  // able to take a model, Anthropic's is the one the job uses.
  let geminiCalls = 0;
  const f = await fixture(t, {
    gemini: neon(async () => {
      geminiCalls++;
      return streamed({ parts: [{ text: "no" }] });
    }),
  });
  const started = await f.start("pi-both");
  await f.c.tick();
  let job = await f.row(started.id);
  await f.db.query("UPDATE coding_jobs SET settings=$2::jsonb WHERE id=$1", [
    job.id,
    JSON.stringify({
      ...settings,
      limits: undefined,
      runtime: "pi",
      effort: "medium",
    }),
  ]);
  job = await f.row(job.id);
  const app = server();
  t.after(() => app.close());
  await codingApi(app, f.c);
  const onGenerate = await app.inject({
    method: "POST",
    url: `/coding/worker/${job.id}/pi/coder/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse`,
    payload: request(),
    headers: { "x-goog-api-key": f.c.token(job.id, job.attempt_id) },
  });
  assert.equal(onGenerate.statusCode, 400);
  assert.match(onGenerate.json().error.message, /no Gemini route/);
  assert.equal(geminiCalls, 0);
  // The worker is told Anthropic's id for it, so it runs Pi's Anthropic client.
  assert.deepEqual((await f.c.assignment(job)).nativeModels, {
    [settings.model]: "claude-opus-5-5",
    [settings.reviewerModel]: "claude-sonnet-5-5",
  });
});

test("a Pi job is accepted when Gemini serves its models, and refused when nothing does", async (t) => {
  const pi = { ...settings, limits: undefined, runtime: "pi" as const };
  const f = await fixture(t, {
    settings: pi,
    anthropic: noAnthropic,
    gemini: neon(async () => streamed({ parts: [{ text: "ok" }] })),
  });
  const started = await f.start("accepted");
  await f.c.tick();
  const job = await f.row(started.id);
  // The worker is told the Gemini id, so it runs Pi's Google client.
  assert.deepEqual((await f.c.assignment(job)).nativeModels, {
    [settings.model]: "gemini-4-neon",
    [settings.reviewerModel]: "gemini-4-neon",
  });
  await assert.rejects(
    f.c.call("a", f.run, {
      operation: "coding_model_set",
      role: "coder",
      model: "unrouted/model",
    }),
    /unrouted\/model is not a model Chief calls directly.*No setting was changed/,
  );
  // No Gemini key either: nothing can serve the job.
  const g = await fixture(t, { settings: pi, anthropic: noAnthropic });
  await assert.rejects(
    g.start("refused"),
    /Coding jobs call their models directly at Anthropic or Gemini, and fixture\/coder is not a model Chief calls directly.*No job was started/,
  );
});

test("Google's error reply reaches Pi with its status, and is recorded", async (t) => {
  const { post, settled, calls, events, setReply } = await piJob(t);
  const limited = {
    error: {
      code: 429,
      message: "Resource has been exhausted (e.g. check quota).",
      status: "RESOURCE_EXHAUSTED",
    },
  };
  setReply(
    async () =>
      new Response(JSON.stringify(limited), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "7" },
      }),
  );
  const response = await post(request());
  assert.equal(response.statusCode, 429);
  assert.equal(response.headers["retry-after"], "7");
  assert.deepEqual(response.json(), limited);
  await settled();
  setReply(
    async () =>
      new Response(
        JSON.stringify({ error: { code: 503, status: "UNAVAILABLE" } }),
        {
          status: 503,
        },
      ),
  );
  assert.equal((await post(request())).statusCode, 503);
  await settled();
  // No reply at all: Pi's own retry decides whether to send again.
  setReply(async () => {
    throw new TypeError("fetch failed");
  });
  const down = await post(request());
  assert.equal(down.statusCode, 502);
  assert.equal(down.json().error.status, "UNAVAILABLE");
  await settled();
  assert.deepEqual(
    (await calls()).map((c: any) => c.state),
    ["uncertain", "uncertain", "uncertain"],
  );
  const rejections = (await events("worker_request_rejected")).map((e: any) => [
    e.code,
    e.providerStatus ?? e.httpStatus,
  ]);
  assert.deepEqual(rejections, [
    ["model_rate_limited", 429],
    ["model_transient_failure", 503],
    ["model_disconnected", 502],
  ]);
  assert.deepEqual(await events("model_usage"), []);
});

test("a stream cut before its finish reason, or carrying an error, is recorded as incomplete with what was billed", async (t) => {
  const { post, settled, calls, events, setReply } = await piJob(t);
  const whole = generateStream({
    parts: [{ text: "partial " }, { text: "answer" }],
    usage: { promptTokenCount: 500, candidatesTokenCount: 20 },
  });
  // Everything but the last frame, which carries the finish reason and the usage.
  const cut = whole.slice(0, whole.lastIndexOf("data: "));
  setReply(
    async () =>
      new Response(cut, { headers: { "content-type": "text/event-stream" } }),
  );
  const response = await post(request());
  assert.equal(response.statusCode, 200);
  assert.equal(response.body, cut);
  await settled();
  setReply(
    async () =>
      new Response(
        `${cut}data: ${JSON.stringify({ error: { code: 503, status: "UNAVAILABLE" } })}\n\n`,
        { headers: { "content-type": "text/event-stream" } },
      ),
  );
  await post(request());
  await settled();
  assert.deepEqual(
    (await calls()).map((c: any) => [c.state, c.result]),
    [
      ["uncertain", null],
      ["uncertain", null],
    ],
  );
  assert.deepEqual(
    (await events("worker_request_rejected")).map((e: any) => e.code),
    ["model_disconnected", "model_transient_failure"],
  );
});

test("the stream reader joins split frames, both line endings and a last frame with no blank line", async () => {
  const turn: FakeGeneration = {
    responseId: "resp_split",
    parts: [
      { text: "a", thought: true },
      { text: "b", thought: true, thoughtSignature: "c2ln" },
      { text: "c" },
      functionCall("call_x", "read", { path: "é" }, "c2lnLXg="),
      { text: "d" },
    ],
    usage: { promptTokenCount: 10, candidatesTokenCount: 4 },
  };
  const text = generateStream(turn).replace(/\r\n\r\n$/, "\n");
  const bytes = new TextEncoder().encode(text);
  for (const size of [1, 7, bytes.length]) {
    const ids: string[] = [];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += size)
          controller.enqueue(bytes.slice(i, i + size));
        controller.close();
      },
    });
    const { response, complete, error } = await assembleGenerateStream(
      body,
      (id) => ids.push(id),
    );
    assert.equal(complete, true);
    assert.equal(error, undefined);
    assert.deepEqual(ids, ["resp_split"]);
    assert.deepEqual(response!.candidates[0].content.parts, [
      { text: "ab", thought: true, thoughtSignature: "c2ln" },
      { text: "c" },
      {
        functionCall: { name: "read", args: { path: "é" }, id: "call_x" },
        thoughtSignature: "c2lnLXg=",
      },
      { text: "d" },
    ]);
    assert.deepEqual(
      response!.usageMetadata,
      generateResponse(turn).usageMetadata,
    );
  }
  // A prompt Google blocked ends with a block reason and no candidate: that is its whole reply.
  const blocked = await assembleGenerateStream(
    new Response(
      `data: ${JSON.stringify({ promptFeedback: { blockReason: "SAFETY" }, usageMetadata: { promptTokenCount: 9 } })}\n\n`,
    ).body!,
    () => {},
  );
  assert.equal(blocked.complete, true);
  assert.deepEqual(blocked.response!.promptFeedback, { blockReason: "SAFETY" });
  const empty = await assembleGenerateStream(
    new Response("").body ?? new ReadableStream({ start: (c) => c.close() }),
    () => {},
  );
  assert.deepEqual(empty, { complete: false });
});

test("a reviewer's approval from Gemini is proof for the candidate its round named", async (t) => {
  const { f, job, post, url, headers, settled, setReply } = await piJob(t);
  const detail = "The candidate implements the request exactly.";
  const checkpoint = {
    plan: "",
    patch: "one\n",
    summary: "s",
    files: [{ path: "a.ts", content: "one\n" }],
    piState: {
      version: 1,
      delivered: [],
      reportDocument: { kind: "review", verdict: "APPROVE", detail },
    },
  };
  const proof = () =>
    (f.c as any).hasReviewerProof({
      ...job,
      result: { review: { verdict: "APPROVE", findings: detail }, checkpoint },
    });
  assert.equal(await proof(), false);
  setReply(async () =>
    streamed({
      parts: [
        functionCall(
          "call_review",
          "report",
          { kind: "review", verdict: "APPROVE", summary: "Yes", detail },
          "c2lnLXJldmlldw==",
        ),
      ],
    }),
  );
  const reviewed = await post(request(), {
    url: url("reviewer"),
    headers: {
      ...headers,
      [candidateHeader]: artifactHash(checkpoint as any),
    },
  });
  assert.equal(reviewed.statusCode, 200);
  await settled();
  assert.equal(await proof(), true);
  // The same reply for another candidate proves nothing about this one.
  assert.equal(
    await (f.c as any).hasReviewerProof({
      ...job,
      result: {
        review: { verdict: "APPROVE", findings: detail },
        checkpoint: { ...checkpoint, patch: "two\n" },
      },
    }),
    false,
  );
});

/**
 * A real Pi session in a git workspace, through the real host route and the host's Gemini
 * gateway, to a local stand-in for the Gemini API. `respond` answers the n-th upstream
 * request (1-based).
 */
async function throughHost(
  t: TestContext,
  respond: (n: number, body: any, res: ServerResponse) => void,
  files: Record<string, string> = {},
  options: { contextWindow?: number } = {},
) {
  const upstream: {
    url: string;
    headers: Record<string, unknown>;
    body: any;
  }[] = [];
  const googleApi = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    upstream.push({ url: req.url!, headers: req.headers, body });
    respond(upstream.length, body, res);
  });
  await new Promise<void>((resolve) =>
    googleApi.listen(0, "127.0.0.1", resolve),
  );
  t.after(
    () => new Promise<void>((resolve) => googleApi.close(() => resolve())),
  );
  const gateway = new GeminiGenerateGateway("host-gemini-key", {
    baseURL: `http://127.0.0.1:${(googleApi.address() as AddressInfo).port}`,
  });
  const f = await fixture(t, {
    anthropic: noAnthropic,
    gemini: neon((nativeModel, body, signal) =>
      gateway.send(nativeModel, body, signal),
    ),
  });
  const started = await f.start("pi-gemini-e2e");
  await f.c.tick();
  let job = await f.row(started.id);
  await f.db.query("UPDATE coding_jobs SET settings=$2::jsonb WHERE id=$1", [
    job.id,
    JSON.stringify({
      ...settings,
      limits: undefined,
      runtime: "pi",
      squad: false,
      autoMerge: false,
      effort: "medium",
      maxOutputTokens: 32000,
    }),
  ]);
  job = await f.row(job.id);
  const app = server();
  t.after(() => app.close());
  await codingApi(app, f.c);
  await app.listen({ port: 0, host: "127.0.0.1" });
  const host = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const token = f.c.token(job.id, job.attempt_id);
  const root = await mkdtemp(join(tmpdir(), "pi-host-gemini-"));
  const workspace = join(root, "work");
  await mkdir(workspace);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", workspace, ...args], { stdio: "pipe" });
  await writeFile(join(workspace, "sum.js"), "// synthetic\n");
  for (const [name, content] of Object.entries(files))
    await writeFile(join(workspace, name), content);
  git("init", "-q");
  git("add", ".");
  git(
    "-c",
    "user.name=Synthetic",
    "-c",
    "user.email=synthetic@example.invalid",
    "commit",
    "-qm",
    "Fixture",
  );
  const assignment = await f.c.assignment(job);
  const runtime = new CodingRuntime({
    store: new TaskStore(
      join(root, "state"),
      "synthetic-state-key-32-characters",
    ),
    // As the worker builds it: the id the assignment names, and the role's base URL.
    model: nativeModel({
      model: assignment.nativeModels![settings.model]!,
      baseUrl: `${host}/coding/worker/${job.id}/pi/coder`,
      apiKey: token,
      maxTokens: 32000,
      reasoning: "medium",
      ...(options.contextWindow
        ? { contextWindow: options.contextWindow, maxTokens: 16000 }
        : {}),
    }),
    executor: (task: { workspace: string }) =>
      localExecutor(task.workspace, join(root, "home")),
  });
  const task = await runtime.start({
    workspace,
    role: "coder",
    base: execFileSync("git", ["-C", workspace, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim(),
  });
  const result = await runtime.run(task.id, "Fix the synthetic sum");
  for (let i = 0; i < 200; i++) {
    if (!(await f.row(job.id)).model_busy) break;
    await delay(10);
  }
  const recorded = (
    await f.db.query(
      "SELECT state,input,result FROM coding_model_calls WHERE job_id=$1 ORDER BY created_at,id",
      [job.id],
    )
  ).rows;
  const rejections = (
    await f.db.query(
      "SELECT payload FROM coding_events WHERE job_id=$1 AND payload->>'kind'='worker_request_rejected'",
      [job.id],
    )
  ).rows;
  return { upstream, result, recorded, rejections, token, f, job };
}

const sse = (res: ServerResponse, turn: FakeGeneration) => {
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(generateStream(turn));
};
const doneReport = (signature: string) =>
  functionCall(
    "call_report",
    "report",
    {
      kind: "done",
      summary: "Fix café sum",
      detail: "Use addition in sum.js and check sum(2,3)=5.",
    },
    signature,
  );

test("a real Pi session runs through the host to Gemini: the host's key upstream, signatures replayed, every call recorded", async (t) => {
  const turns: FakeGeneration[] = [
    {
      responseId: "resp_1",
      parts: [
        { text: "The sum subtracts.", thought: true },
        functionCall("call_read", "read", { path: "sum.js" }, "c2lnLXJlYWQ="),
      ],
      usage: {
        promptTokenCount: 2000,
        candidatesTokenCount: 30,
        thoughtsTokenCount: 10,
      },
    },
    { responseId: "resp_2", parts: [doneReport("c2lnLXJlcG9ydA==")] },
  ];
  const run = await throughHost(t, (n, _body, res) => sse(res, turns[n - 1]!));
  assert.equal(run.result.status, "completed", run.result.summary);
  assert.deepEqual(run.rejections, []);
  assert.equal(run.upstream.length, 2);
  for (const { url, headers, body } of run.upstream) {
    assert.equal(
      url,
      "/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse",
    );
    // Google sees the host's key, never the worker's capability.
    assert.equal(headers["x-goog-api-key"], "host-gemini-key");
    assert(!JSON.stringify({ headers, body }).includes(run.token));
    assert.deepEqual(body.generationConfig, {
      maxOutputTokens: 32000,
      thinkingConfig: { includeThoughts: true, thinkingLevel: "MEDIUM" },
    });
  }
  // The first response comes back to Google as Google sent it, signature included.
  assert.deepEqual(run.upstream[1]!.body.contents[1], {
    role: "model",
    parts: turns[0]!.parts,
  });
  assert.deepEqual(
    run.recorded.map((c: any) => [c.state, c.result.responseId]),
    [
      ["complete", "resp_1"],
      ["complete", "resp_2"],
    ],
  );
  assert.deepEqual(
    run.recorded[1].result.candidates[0].content.parts,
    turns[1]!.parts,
  );
  const usage = (
    await run.f.db.query(
      "SELECT payload FROM coding_events WHERE job_id=$1 AND payload->>'kind'='model_usage' ORDER BY created_at,id",
      [run.job.id],
    )
  ).rows.map((r: any) => r.payload);
  assert.equal(usage.length, 2);
  assert.equal(usage[0].usage.route, "gemini-direct");
  assert.ok(Math.abs(usage[0].usage.cost - (2000 * 3 + 40 * 15) / 1e6) < 1e-12);
});

test("Pi's own compaction call for a Gemini model passes the host's checks and is recorded as compaction", async (t) => {
  let compactions = 0;
  let turns = 0;
  const built = await throughHost(
    t,
    (_n, body, res) => {
      if (!body.tools?.length) {
        compactions++;
        sse(res, {
          parts: [
            {
              text: "Working state: sum.js inspected; use addition, then report done.",
            },
          ],
          usage: { promptTokenCount: 2000, candidatesTokenCount: 100 },
        });
        return;
      }
      turns++;
      sse(res, {
        parts: [
          compactions > 0
            ? doneReport("c2lnLWRvbmU=")
            : functionCall(
                `call_b${turns}`,
                "read",
                { path: "sum.js" },
                "c2lnLWI=",
              ),
        ],
        usage: { promptTokenCount: 35000, candidatesTokenCount: 100 },
      });
    },
    // A large file, so each read fills the small window.
    {
      "sum.js":
        Array.from(
          { length: 200 },
          (_, i) =>
            `export const rule_${i} = ${JSON.stringify({ id: i, text: "Retain the documented validation behavior and source evidence across context maintenance." })};`,
        ).join("\n") + "\n",
    },
    { contextWindow: 40000 },
  );
  assert(compactions > 0, "Pi made a compaction call");
  assert.deepEqual(built.rejections, []);
  assert.equal(built.result.status, "completed", built.result.summary);
  assert(
    built.recorded.some((c: any) => c.input.purpose === "compaction"),
    "the summary call is recorded with its purpose",
  );
  // Whatever level Pi asked for its summary, the job's effort is what Google is sent.
  for (const { body } of built.upstream)
    assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, "MEDIUM");
});
