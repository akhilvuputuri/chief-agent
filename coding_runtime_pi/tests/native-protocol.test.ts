import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import {
  CodingRuntime,
  TaskStore,
  anthropicModel,
  localExecutor,
  nativeModel,
  purposeHeader,
} from "../src/index.js";
import { messagesStream, toolUse, type FakeTurn } from "./anthropic-sse.js";
import {
  functionCall,
  generateStream,
  type FakeGeneration,
} from "./gemini-sse.js";

async function workspace(root: string) {
  const dir = join(root, "work");
  await mkdir(dir);
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["-C", dir, "config", "user.name", "Synthetic"]);
  execFileSync("git", [
    "-C",
    dir,
    "config",
    "user.email",
    "synthetic@example.invalid",
  ]);
  await writeFile(join(dir, "sum.js"), "// synthetic\n");
  await writeFile(
    join(dir, "AGENTS.md"),
    "Synthetic project rule: preserve the owner-selected objective.\n",
  );
  execFileSync("git", ["-C", dir, "add", "."]);
  execFileSync("git", ["-C", dir, "commit", "-qm", "Fixture"]);
  return dir;
}

for (const investigationTurns of [1, 32])
  test(`Pi's Anthropic client resends each response's content blocks unchanged (${investigationTurns} investigation turns)`, async (t) => {
    const requests: { headers: Record<string, unknown>; body: any }[] = [];
    const turns: FakeTurn[] = [];
    const server = createServer(async (req, res) => {
      assert.equal(req.url, "/gateway/v1/messages?beta=true");
      let text = "";
      for await (const chunk of req) text += chunk;
      requests.push({ headers: req.headers, body: JSON.parse(text) });
      const n = requests.length;
      const turn: FakeTurn =
        n <= investigationTurns
          ? {
              id: `msg_${n}`,
              content: [
                // Omitted-display thinking: empty text, real signature.
                { type: "thinking", thinking: "", signature: `sig-${n}-Zm9v` },
                { type: "text", text: `Reading café ${n}` },
                toolUse(`toolu_read_${n}`, "read", { path: "sum.js" }),
              ],
            }
          : {
              id: `msg_${n}`,
              content: [
                {
                  type: "thinking",
                  thinking: "Summarised reasoning",
                  signature: "sig-final",
                },
                toolUse("toolu_report", "report", {
                  kind: "done",
                  summary: "Fix café sum",
                  detail:
                    "Use addition in sum.js. Check Unicode café and sum(2,3)=5.",
                }),
              ],
            };
      turns.push(turn);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(messagesStream(turn));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    t.after(
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    const port = (server.address() as { port: number }).port;
    const root = await mkdtemp(join(tmpdir(), "pi-native-protocol-"));
    const runtime = new CodingRuntime({
      store: new TaskStore(
        join(root, "state"),
        "synthetic-state-key-32-characters",
      ),
      model: anthropicModel({
        model: "claude-opus-5-5",
        baseUrl: `http://127.0.0.1:${port}/gateway`,
        apiKey: "synthetic-capability",
        maxTokens: 8000,
        reasoning: "medium",
      }),
      executor: (task) => localExecutor(task.workspace, join(root, "home")),
    });
    const dir = await workspace(root);
    const task = await runtime.start({
      workspace: dir,
      role: "coder",
      base: execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim(),
    });
    const result = await runtime.run(task.id, "Fix the synthetic sum");
    assert.equal(result.status, "completed");
    assert(result.report?.detail.includes("café"));
    // The report ends the run through Pi's own early termination: no call after it.
    assert.equal(requests.length, investigationTurns + 1);
    // The capability lives only in the worker's memory: no file the model's tools could read
    // (workspace, task store, Pi session) contains it.
    for (const file of await readdir(root, {
      recursive: true,
      withFileTypes: true,
    }))
      if (file.isFile())
        assert(
          !(await readFile(join(file.parentPath, file.name), "utf8")).includes(
            "synthetic-capability",
          ),
          join(file.parentPath, file.name),
        );
    for (const { headers, body } of requests) {
      // The gateway capability travels as Pi's API key; there is no Anthropic key in the box.
      assert.equal(headers["x-api-key"], "synthetic-capability");
      assert.equal(headers[purposeHeader], "agent");
      assert.equal(body.model, "claude-opus-5-5");
      assert.equal(body.stream, true);
      assert.equal(body.max_tokens, 8000);
      assert.equal(body.thinking.type, "adaptive");
      // Pi's per-turn effort marker carries the configured level.
      assert.deepEqual(body.messages.at(-1), {
        role: "system",
        content: [],
        output_config: { effort: "medium" },
      });
    }
    // Every earlier response comes back in the next request exactly as the API sent it.
    const last = requests.at(-1)!.body;
    const assistants = last.messages.filter((m: any) => m.role === "assistant");
    assert.equal(assistants.length, investigationTurns);
    assistants.forEach((m: any, i: number) => {
      assert.equal(
        JSON.stringify(m.content),
        JSON.stringify(turns[i]!.content),
      );
    });
    assert(
      last.messages.some(
        (m: any) =>
          m.role === "user" &&
          Array.isArray(m.content) &&
          m.content.some(
            (b: any) =>
              b.type === "tool_result" && b.tool_use_id === "toolu_read_1",
          ),
      ),
    );
    // The request is the first message, sent once; the system prompt holds the role text.
    assert.equal(
      JSON.stringify(last.messages).split("Fix the synthetic sum").length,
      2,
    );
    if (investigationTurns === 32) {
      // No budget ends the session early: all 32 turns run as sent.
      const system = last.system.map((b: any) => b.text).join("\n");
      assert(system.includes("You are the coder of a Chief coding job"));
      assert(system.includes("preserve the owner-selected objective"));
      assert.deepEqual(
        last.tools.map((tool: any) => tool.name),
        requests[0]!.body.tools.map((tool: any) => tool.name),
      );
    }
  });

test("a model Pi's catalogue does not list is refused before any request", async () => {
  await assert.rejects(
    anthropicModel({ model: "claude-unknown-0" })(),
    /no Anthropic model claude-unknown-0/,
  );
});

test("a session restored in a new box continues, and a tool call the old box never finished gets a result from Pi", async (t) => {
  const requests: any[] = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    requests.push(JSON.parse(text));
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      messagesStream({
        id: "msg_restored",
        content: [
          toolUse("toolu_done", "report", {
            kind: "done",
            summary: "Continued",
            detail: "Continued after the box change.",
          }),
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const root = await mkdtemp(join(tmpdir(), "pi-restored-"));
  const dir = await workspace(root);
  // The previous box's session: the request, then a bash call whose box ended mid-tool.
  const old = SessionManager.create(dir, join(root, "old-session"));
  old.appendMessage({
    role: "user",
    content: "Synthetic first request",
    timestamp: Date.now(),
  });
  old.appendMessage({
    role: "assistant",
    content: [
      {
        type: "toolCall",
        id: "toolu_dangling",
        name: "bash",
        arguments: { command: "kite run check" },
      },
    ],
    api: "anthropic-messages",
    provider: "runtime",
    model: "claude-opus-5-5",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "toolUse",
    timestamp: Date.now(),
  });
  const store = new TaskStore(
    join(root, "state"),
    "synthetic-state-key-32-characters",
  );
  const runtime = new CodingRuntime({
    store,
    model: anthropicModel({
      model: "claude-opus-5-5",
      baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      apiKey: "synthetic-capability",
    }),
    executor: (task) => localExecutor(task.workspace, join(root, "home")),
  });
  const task = await runtime.start({
    workspace: dir,
    role: "coder",
    base: execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim(),
  });
  // The worker writes the restored entries where the task's one session lives.
  await mkdir(join(store.path(task.id), "session"), { recursive: true });
  await writeFile(
    join(store.path(task.id), "session", "restored.jsonl"),
    await readFile(old.getSessionFile()!, "utf8"),
  );
  const result = await runtime.run(
    task.id,
    "The previous box ended; continue.",
  );
  assert.equal(result.status, "completed");
  assert.equal(requests.length, 1);
  const messages = JSON.stringify(requests[0].messages);
  assert(messages.includes("Synthetic first request"));
  assert(messages.includes("The previous box ended; continue."));
  // Anthropic requires a result for every tool_use; Pi supplies one for the dangling call.
  assert(
    requests[0].messages.some(
      (m: any) =>
        m.role === "user" &&
        Array.isArray(m.content) &&
        m.content.some(
          (b: any) =>
            b.type === "tool_result" && b.tool_use_id === "toolu_dangling",
        ),
    ),
  );
  assert.equal(
    result.sessionFile,
    join(store.path(task.id), "session", "restored.jsonl"),
  );
});

test("Pi's Google client, pointed at a gateway, sends the capability as its key and replays thought signatures (journal 241)", async (t) => {
  const requests: {
    url: string;
    headers: Record<string, unknown>;
    body: any;
  }[] = [];
  const turns: FakeGeneration[] = [
    {
      responseId: "resp_1",
      parts: [
        { text: "The sum subtracts.", thought: true },
        functionCall("call_read", "read", { path: "sum.js" }, "c2lnLXJlYWQ="),
      ],
    },
    {
      responseId: "resp_2",
      parts: [
        functionCall(
          "call_report",
          "report",
          {
            kind: "done",
            summary: "Fix café sum",
            detail: "Use addition in sum.js.",
          },
          "c2lnLXJlcG9ydA==",
        ),
      ],
    },
  ];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    requests.push({
      url: req.url!,
      headers: req.headers,
      body: JSON.parse(text),
    });
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(generateStream(turns[requests.length - 1]!));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const root = await mkdtemp(join(tmpdir(), "pi-google-protocol-"));
  const runtime = new CodingRuntime({
    store: new TaskStore(
      join(root, "state"),
      "synthetic-state-key-32-characters",
    ),
    // The same factory the worker uses: the catalogue decides which client a model id gets.
    model: nativeModel({
      model: "gemini-4-neon",
      baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/gateway`,
      apiKey: "synthetic-capability",
      // A job's allowance above the model's own output limit stops at that limit.
      maxTokens: 128000,
      reasoning: "medium",
    }),
    executor: (task) => localExecutor(task.workspace, join(root, "home")),
  });
  const dir = await workspace(root);
  const task = await runtime.start({
    workspace: dir,
    role: "coder",
    base: execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim(),
  });
  const result = await runtime.run(task.id, "Fix the synthetic sum");
  assert.equal(result.status, "completed", result.summary);
  assert(result.report?.detail.includes("addition"));
  assert.equal(requests.length, 2);
  for (const { url, headers, body } of requests) {
    // Google's client puts the API version in its base URL and the model in the path.
    assert.equal(
      url,
      "/gateway/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse",
    );
    // The gateway capability travels as Pi's API key; there is no Google key in the box.
    assert.equal(headers["x-goog-api-key"], "synthetic-capability");
    assert.equal(headers[purposeHeader], "agent");
    // The fields the host's allowlist accepts are the ones Pi sends (src/coding/pi-gemini.ts).
    assert.deepEqual(Object.keys(body).sort(), [
      "contents",
      "generationConfig",
      "systemInstruction",
      "toolConfig",
      "tools",
    ]);
    assert.deepEqual(body.generationConfig, {
      maxOutputTokens: 65536,
      thinkingConfig: { includeThoughts: true, thinkingLevel: "MEDIUM" },
    });
    assert.deepEqual(Object.keys(body.tools[0]), ["functionDeclarations"]);
    for (const declaration of body.tools[0].functionDeclarations)
      assert.deepEqual(Object.keys(declaration).sort(), [
        "description",
        "name",
        "parametersJsonSchema",
      ]);
    assert(
      ["AUTO", "VALIDATED"].includes(
        body.toolConfig.functionCallingConfig.mode,
      ),
    );
    assert(
      body.systemInstruction.parts[0].text.includes(
        "You are the coder of a Chief coding job",
      ),
    );
  }
  // The first response comes back in the second request with its thought summary and the
  // signature on the function call, followed by the tool's result under the call's id.
  const [, model, results] = requests[1]!.body.contents;
  assert.deepEqual(model, {
    role: "model",
    parts: [
      { text: "The sum subtracts.", thought: true },
      {
        functionCall: {
          name: "read",
          args: { path: "sum.js" },
          id: "call_read",
        },
        thoughtSignature: "c2lnLXJlYWQ=",
      },
    ],
  });
  assert.equal(results.role, "user");
  assert.equal(results.parts[0].functionResponse.id, "call_read");
  assert.equal(results.parts[0].functionResponse.name, "read");
  // The capability is in no file the model's tools could read.
  for (const file of await readdir(root, {
    recursive: true,
    withFileTypes: true,
  }))
    if (file.isFile())
      assert(
        !(await readFile(join(file.parentPath, file.name), "utf8")).includes(
          "synthetic-capability",
        ),
        join(file.parentPath, file.name),
      );
});

test("the catalogue decides the client: a Claude id gets Anthropic's, a Gemini id Google's, an unknown id none", async () => {
  // The 5.6 models and Gemini Helium are in Pi's catalogue from 1.11.0 (journal 246).
  for (const id of [
    "claude-sonnet-5-5",
    "claude-sonnet-5-6",
    "claude-opus-5-6",
  ]) {
    const claude = await nativeModel({ model: id })();
    assert.equal(claude.model.api, "anthropic-messages");
    assert.equal(claude.model.baseUrl, "https://api.anthropic.com");
    assert.equal(claude.model.maxTokens, 128000);
  }
  for (const id of ["gemini-4-neon", "gemini-4-hydrogen", "gemini-helium"]) {
    const gemini = await nativeModel({
      model: id,
      baseUrl: "https://host.example/pi/coder",
    })();
    assert.equal(gemini.model.api, "google-generative-ai");
    assert.equal(gemini.model.baseUrl, "https://host.example/pi/coder/v1beta");
    assert.equal(gemini.model.maxTokens, 65536);
  }
  await assert.rejects(
    nativeModel({ model: "gpt-unknown-0" })(),
    /no Anthropic or Google model gpt-unknown-0/,
  );
  // The Anthropic-only factory does not take a Gemini id.
  await assert.rejects(
    anthropicModel({ model: "gemini-4-neon" })(),
    /no Anthropic model gemini-4-neon/,
  );
});

test("a session begun on Claude continues on Gemini: Pi replays the earlier turns without thinking or signatures", async (t) => {
  const requests: any[] = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    requests.push(JSON.parse(text));
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      generateStream({
        parts: [
          functionCall(
            "call_done",
            "report",
            {
              kind: "done",
              summary: "Continued",
              detail: "Continued on the other provider.",
            },
            "c2lnLWRvbmU=",
          ),
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const root = await mkdtemp(join(tmpdir(), "pi-provider-change-"));
  const dir = await workspace(root);
  const usage = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  // The session as a Claude run left it: a finished turn with thinking and one tool call.
  const old = SessionManager.create(dir, join(root, "old-session"));
  old.appendMessage({
    role: "user",
    content: "Synthetic first request",
    timestamp: Date.now(),
  });
  old.appendMessage({
    role: "assistant",
    content: [
      {
        type: "thinking",
        thinking: "Look at the file first.",
        thinkingSignature: "claude-signature",
      },
      {
        type: "toolCall",
        id: "toolu_read",
        name: "read",
        arguments: { path: "sum.js" },
      },
    ],
    api: "anthropic-messages",
    provider: "runtime",
    model: "claude-opus-5-5",
    usage,
    stopReason: "toolUse",
    timestamp: Date.now(),
  });
  old.appendMessage({
    role: "toolResult",
    toolCallId: "toolu_read",
    toolName: "read",
    content: [{ type: "text", text: "// synthetic" }],
    isError: false,
    timestamp: Date.now(),
  });
  old.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "It subtracts; it should add." }],
    api: "anthropic-messages",
    provider: "runtime",
    model: "claude-opus-5-5",
    usage,
    stopReason: "stop",
    timestamp: Date.now(),
  });
  const store = new TaskStore(
    join(root, "state"),
    "synthetic-state-key-32-characters",
  );
  const runtime = new CodingRuntime({
    store,
    model: nativeModel({
      model: "gemini-4-neon",
      baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      apiKey: "synthetic-capability",
    }),
    executor: (task) => localExecutor(task.workspace, join(root, "home")),
  });
  const task = await runtime.start({
    workspace: dir,
    role: "coder",
    base: execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim(),
  });
  await mkdir(join(store.path(task.id), "session"), { recursive: true });
  await writeFile(
    join(store.path(task.id), "session", "restored.jsonl"),
    await readFile(old.getSessionFile()!, "utf8"),
  );
  const result = await runtime.run(task.id, "Carry on with the fix");
  assert.equal(result.status, "completed", result.summary);
  const contents = requests[0].contents;
  // Pi leaves Claude's thinking out and sends its call without a signature: neither
  // provider's signatures mean anything to the other.
  const earlier = contents.find(
    (c: any) => c.role === "model" && c.parts.some((p: any) => p.functionCall),
  );
  assert.deepEqual(earlier.parts, [
    {
      functionCall: {
        name: "read",
        args: { path: "sum.js" },
        id: "toolu_read",
      },
    },
  ]);
  assert(!JSON.stringify(requests[0]).includes("claude-signature"));
  assert(!JSON.stringify(requests[0]).includes("Look at the file first."));
  assert(JSON.stringify(contents).includes("It subtracts; it should add."));
  assert.equal(
    contents.at(-1).parts.at(-1).text.includes("Carry on with the fix"),
    true,
  );
});
