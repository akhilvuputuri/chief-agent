import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { migratedPGlite } from "./helpers/pglite.js";
import { Assistant } from "../src/agent.js";
import { CustomAgent } from "../src/custom-agent.js";
import { JobTools } from "../src/tools.js";
import { HistoryStore } from "../src/history.js";
import { MemoryStore } from "../src/memory.js";
import { ensureUser } from "../src/db.js";
import { context } from "../src/context.js";
import { AnthropicDirect } from "../src/anthropic.js";
import {
  OpenRouter,
  type Generation,
  type Message,
  type ModelAdapter,
  type ModelMessage,
} from "../src/model.js";
import {
  ASIDE_NEEDS_WORK,
  asideQuestion,
  asideReply,
  forkedRequest,
} from "../src/aside.js";
import { runtimeContext } from "../src/runtime.js";
import type { AgentRequest } from "../src/protocol.js";
import type { Database } from "../src/db.js";

type Call = Parameters<ModelAdapter["generate"]>[0];
const text = (content: string): Generation => ({
  message: { role: "assistant", content },
});
const toolCall = (name: string, args: unknown): Generation => ({
  message: {
    role: "assistant",
    content: null,
    tool_calls: [
      {
        id: `call_${randomUUID().slice(0, 8)}`,
        type: "function",
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
  },
});
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
const isAside = (call: Call) =>
  call.messages.at(-1)?.role === "system" &&
  String(call.messages.at(-1)?.content).includes("sent with /btw");

async function fixture(
  respond: (call: Call, index: number) => Generation | Promise<Generation>,
) {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  const calls: Call[] = [];
  const model: ModelAdapter = {
    model: "anthropic/claude-opus-5.5",
    generate: async (call) => {
      calls.push(structuredClone({ ...call, signal: undefined }) as Call);
      return respond(call, calls.length - 1);
    },
  };
  const make = () =>
    new Assistant(
      db,
      new CustomAgent(model),
      new JobTools(db, { call: async () => ({ content: "" }) }),
      { web: true },
      { ms: 900000, models: 40, tools: 100 },
    );
  return { pg, db, calls, make, assistant: make() };
}

test("/btw parsing: only the command, with or without the bot name", () => {
  assert.equal(asideQuestion("/btw what time is it?"), "what time is it?");
  assert.equal(asideQuestion("/btw@chief_bot  two\nlines "), "two\nlines");
  assert.equal(asideQuestion("/btw"), "");
  assert.equal(asideQuestion("/btwx hello"), undefined);
  assert.equal(asideQuestion("please /btw hi"), undefined);
  assert.equal(asideQuestion(undefined), undefined);
});

test("an answer is plain text or finish_turn's reply; no other call is ever an answer", () => {
  assert.deepEqual(asideReply(text("Four.").message), {
    reply: "Four.",
    ignored: [],
  });
  const finish = toolCall("finish_turn", { reply: "Done.", reason: "answer" });
  assert.equal(asideReply(finish.message).reply, "Done.");
  const work = toolCall("calendar_draft", { title: "x" });
  work.message.content = "Let me draft that.";
  assert.deepEqual(asideReply(work.message), {
    reply: undefined,
    ignored: ["calendar_draft"],
  });
});

test("/btw during a running turn answers at once without changing its run, steering or delivery", async () => {
  const blocked = deferred();
  const release = deferred<Generation>();
  const f = await fixture(async (call, index) => {
    if (isAside(call)) return text("It is four.");
    if (index === 0) return text("First answer");
    // Second turn: a read, then a step held open while the aside is asked.
    if (index === 1) return toolCall("memory_list", {});
    if (index === 2) {
      blocked.resolve();
      return release.promise;
    }
    return text("Third answer");
  });
  try {
    await f.assistant.respond("owner", "First question");
    const second = f.assistant.respondDetailed(
      "owner",
      "Second question, a long one",
    );
    await blocked.promise;
    const turnCall = f.calls[2]!;
    const turnRun = turnCall.sessionId!;
    const inputsBefore = (
      await f.db.query("SELECT count(*)::int AS n FROM conversation_inputs")
    ).rows[0].n;

    const aside = await f.assistant.aside("owner", "What is 2+2?", {
      messageId: 77,
    });
    assert.equal(aside.reply, "It is four.");
    const asideCall = f.calls[3]!;
    assert.ok(isAside(asideCall));

    // The turn is untouched: still current, no input recorded, nothing to steer in.
    assert.equal(await f.assistant.isCurrentRun("owner", turnRun), true);
    assert.equal(
      (await f.db.query("SELECT count(*)::int AS n FROM conversation_inputs"))
        .rows[0].n,
      inputsBefore,
    );

    // The same model, prefix, tools and effort as the turn's held call: every message up to
    // its per-call state message, byte for byte, then the question and the aside note.
    assert.deepEqual(
      asideCall.messages.slice(0, turnCall.messages.length - 1),
      turnCall.messages.slice(0, -1),
    );
    assert.deepEqual(asideCall.messages.at(-2), {
      role: "user",
      content: "What is 2+2?",
    });
    assert.equal(asideCall.messages.length, turnCall.messages.length + 1);
    assert.deepEqual(asideCall.cacheBreaks, turnCall.cacheBreaks);
    assert.deepEqual(asideCall.tools, turnCall.tools);
    assert.equal(asideCall.reasoning, turnCall.reasoning);
    assert.equal(asideCall.cacheKey, turnCall.cacheKey);
    assert.deepEqual(asideCall.replayScope, { user: "owner", run: turnRun });
    // Its own run, for its own costs and records.
    assert.notEqual(asideCall.sessionId, turnRun);
    assert.equal(asideCall.sessionId, aside.runId);
    // No call was dispatched for it.
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int AS n FROM runtime_calls WHERE run_id=$1",
          [aside.runId],
        )
      ).rows[0].n,
      0,
    );

    // The answer is sent while the turn is still running; it is recorded after the turn.
    await f.assistant.finishAside("owner", aside.runId, true);
    release.resolve(text("Second answer"));
    const delivery = await second;
    assert.equal(delivery.runId, turnRun);
    assert.equal(delivery.reply, "Second answer");
    assert.equal(await f.assistant.isCurrentDelivery("owner", delivery), true);

    // The next turn remembers the aside, and the cross-turn cache holds: its older history
    // ends exactly where the second turn's previous exchange ended.
    await f.assistant.respond("owner", "Third question");
    const third = f.calls.at(-1)!;
    const dump = JSON.stringify(third.messages);
    assert.match(dump, /What is 2\+2\?/);
    assert.match(dump, /It is four\./);
    assert.deepEqual(
      third.messages.slice(0, third.cacheBreaks![0]! + 1),
      turnCall.messages.slice(0, turnCall.cacheBreaks!.at(-1)! + 1),
    );
    // In the stored conversation the aside follows the turn it was asked during.
    const stored = (await new HistoryStore(f.db).recent("owner"))
      .messages as Message[];
    const at = stored.findIndex((m) =>
      String(m.content).includes("What is 2+2?"),
    );
    assert.equal(stored[at - 1]!.content, "Second answer");
    assert.equal(stored[at]!.role, "assistant");
  } finally {
    await f.pg.close();
  }
});

test("/btw with no turn running builds the next turn's prefix, and is remembered", async () => {
  const f = await fixture((call, index) =>
    isAside(call) ? text("Your flight is at 9.") : text(`Answer ${index}`),
  );
  try {
    await f.assistant.respond("owner", "First question");
    await f.assistant.respond("owner", "Second question");
    const last = f.calls.at(-1)!;
    const aside = await f.assistant.aside("owner", "When is my flight?");
    assert.equal(aside.reply, "Your flight is at 9.");
    const asideCall = f.calls.at(-1)!;
    // The coordinator's opening message, tools and effort.
    assert.deepEqual(asideCall.messages[0], last.messages[0]);
    assert.deepEqual(asideCall.tools, last.tools);
    assert.equal(asideCall.reasoning, last.reasoning);
    assert.equal(asideCall.replayScope, undefined);
    assert.equal(asideCall.cacheBreaks!.length, 2);
    await f.assistant.finishAside("owner", aside.runId, true);
    // Idle: recorded at once.
    await new Promise((done) => setTimeout(done, 50));
    await f.assistant.respond("owner", "Third question");
    const next = f.calls.at(-1)!;
    // The real next turn starts with exactly the prefix the aside sent up to its last mark.
    const end = asideCall.cacheBreaks!.at(-1)! + 1;
    assert.deepEqual(
      next.messages.slice(0, end),
      asideCall.messages.slice(0, end),
    );
    assert.match(JSON.stringify(next.messages), /When is my flight\?/);
  } finally {
    await f.pg.close();
  }
});

test("/btw between turns reads memories as the next turn will: unchanged ones keep the prefix, a deleted one is gone", async () => {
  const f = await fixture((call, index) =>
    isAside(call) ? text("Noted.") : text(`Answer ${index}`),
  );
  try {
    await ensureUser(f.db, "owner");
    const store = new MemoryStore(f.db);
    const fact = (key: string, value: string) =>
      store.write("owner", {
        key,
        value,
        kind: "fact",
        origin: "owner",
        reason: "test",
        source: {},
      });
    await fact("seat", "Prefers an aisle seat.");
    await fact("home", "Lives in Singapore.");
    await f.assistant.respond("owner", "First question");
    const last = f.calls.at(-1)!;
    assert.match(String(last.messages[0]!.content), /aisle seat/);
    // Unchanged: the opening message, memories included, is byte-identical.
    await f.assistant.aside("owner", "Still there?");
    assert.deepEqual(f.calls.at(-1)!.messages[0], last.messages[0]);
    // Deleted since the last turn: the aside no longer shows it.
    await store.retire("owner", "seat", { origin: "owner", reason: "test" });
    await f.assistant.aside("owner", "Which seat do I like?");
    const opening = String(f.calls.at(-1)!.messages[0]!.content);
    assert.doesNotMatch(opening, /aisle seat/);
    assert.match(opening, /Lives in Singapore/);
  } finally {
    await f.pg.close();
  }
});

test("an aside that asks for a tool runs nothing, says so, and is not remembered", async () => {
  const f = await fixture((call) =>
    isAside(call)
      ? toolCall("memory_set", { key: "x", value: "y" })
      : text("Answer"),
  );
  try {
    await f.assistant.respond("owner", "Hello");
    const aside = await f.assistant.aside("owner", "Remember that I like tea");
    assert.equal(aside.reply, ASIDE_NEEDS_WORK);
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int AS n FROM runtime_calls c JOIN runtime_runs r ON r.id=c.run_id WHERE r.user_id='owner' AND c.operation='memory_set'",
        )
      ).rows[0].n,
      0,
    );
    assert.equal(
      (await f.db.query("SELECT count(*)::int AS n FROM approvals")).rows[0].n,
      0,
    );
    await f.assistant.finishAside("owner", aside.runId, true);
    await new Promise((done) => setTimeout(done, 50));
    const stored = await new HistoryStore(f.db).recent("owner");
    assert.doesNotMatch(JSON.stringify(stored.messages), /like tea/);
  } finally {
    await f.pg.close();
  }
});

test("before any turn since the start, an aside still answers, with no tools at all", async () => {
  const f = await fixture((call) =>
    isAside(call) ? text("Hello again.") : text("Answer"),
  );
  try {
    await f.assistant.respond("owner", "Hello");
    const fresh = f.make();
    const aside = await fresh.aside("owner", "Are you there?");
    assert.equal(aside.reply, "Hello again.");
    const asideCall = f.calls.at(-1)!;
    assert.deepEqual(asideCall.tools, []);
    assert.match(JSON.stringify(asideCall.messages), /"Hello"/);
  } finally {
    await f.pg.close();
  }
});

test("/cancel withholds an aside's answer and it is not remembered", async () => {
  const f = await fixture((call) =>
    isAside(call) ? text("Something") : text("Answer"),
  );
  try {
    await f.assistant.respond("owner", "Hello");
    const aside = await f.assistant.aside("owner", "Quick one?");
    assert.equal(await f.assistant.isCurrentAside("owner", aside.runId), true);
    assert.equal(await f.assistant.isCurrentAside("other", aside.runId), false);
    await f.assistant.cancel("owner");
    assert.equal(await f.assistant.isCurrentAside("owner", aside.runId), false);
    await f.assistant.finishAside("owner", aside.runId, false);
    await new Promise((done) => setTimeout(done, 50));
    const stored = await new HistoryStore(f.db).recent("owner");
    assert.doesNotMatch(JSON.stringify(stored.messages), /Quick one/);
  } finally {
    await f.pg.close();
  }
});

// The wire form: the aside reads the coordinator's cache. Both routes, like
// tests/context-cache.test.ts: the blocks up to the coordinator's last mark are identical, and
// the aside's own last mark is within the 20-block lookback of it.
const user = (content: string): Message => ({ role: "user", content });
const answer = (content: string): Message => ({ role: "assistant", content });
function working(n: number): Message[] {
  return Array.from({ length: n }, (_, i) => [
    {
      role: "assistant" as const,
      content: null,
      tool_calls: [
        {
          id: `w${i}`,
          type: "function" as const,
          function: { name: "web_search", arguments: `{"q":"${i}"}` },
        },
      ],
    },
    { role: "tool" as const, tool_call_id: `w${i}`, content: `{"ok":${i}}` },
  ]).flat();
}
const history: Message[] = [
  user("First"),
  answer("First answer"),
  user("Second"),
  ...working(3),
  answer("Second answer"),
];
const coordinator = context(
  {
    runId: "run",
    capability: "x",
    message: "Third",
    history,
    turnStart: history.length,
    memories: [{ key: "k", value: "Saved preference." }],
    runtime: runtimeContext({ web: true }, null),
    conversationSummary: "Exchange index: …",
  } as AgentRequest,
  [...history, user("Third"), ...working(4)],
);
const forked = forkedRequest(
  {
    model: {} as ModelAdapter,
    messages: coordinator.messages,
    cacheBreaks: coordinator.cacheBreaks,
    tools: [],
    effort: "medium",
    runtimeContext: "",
  },
  "By the way, what is 2+2?",
);
const strip = (value: unknown) =>
  JSON.stringify(value, (key, v) => (key === "cache_control" ? undefined : v));

test("direct route: the aside's prefix is the coordinator's up to its last mark", async () => {
  const body = async (messages: ModelMessage[], breaks: number[]) => {
    let sent: any;
    const model = new AnthropicDirect("test-key", {
      model: "anthropic/claude-opus-5.5",
      nativeModel: "claude-opus-5-5",
      prices: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
      transport: (async (_url: unknown, init?: RequestInit) => {
        sent = JSON.parse(String(init?.body));
        return new Response("", { status: 500 });
      }) as typeof fetch,
    });
    await model
      .generate({
        messages,
        cacheBreaks: breaks,
        tools: [],
        reasoning: "medium",
        signal: new AbortController().signal,
      })
      .catch(() => undefined);
    const blocks = [
      ...(sent.system ?? []),
      ...sent.messages.flatMap((m: any) => m.content),
    ];
    return {
      blocks,
      marks: blocks.flatMap((b: any, i: number) =>
        b.cache_control ? [i] : [],
      ),
    };
  };
  const a = await body(coordinator.messages, coordinator.cacheBreaks);
  const b = await body(forked.messages, forked.cacheBreaks);
  assert.equal(a.marks.length, 4);
  assert.ok(b.marks.length <= 4);
  const last = a.marks.at(-1)!;
  assert.equal(
    strip(b.blocks.slice(0, last + 1)),
    strip(a.blocks.slice(0, last + 1)),
  );
  // The same marks on the shared prefix, and the aside's own last one right after it.
  assert.deepEqual(b.marks.slice(0, 3), a.marks.slice(0, 3));
  assert.ok(b.marks.at(-1)! > last && b.marks.at(-1)! - last <= 20);
  // The question and the note are all that is new.
  assert.equal(b.blocks.length - a.blocks.length, 1);
});

test("OpenRouter route: the same shared prefix", async () => {
  const body = async (messages: ModelMessage[], breaks: number[]) => {
    let sent: any;
    await new OpenRouter("test", "anthropic/claude-opus-5.5", 4, 20, (async (
      _url: unknown,
      init?: RequestInit,
    ) => {
      sent = JSON.parse(String(init?.body));
      return Response.json({
        choices: [{ message: { role: "assistant", content: "ok" } }],
        usage: { cost: 0 },
      });
    }) as typeof fetch).generate({
      messages,
      cacheBreaks: breaks,
      tools: [],
      reasoning: "medium",
      signal: new AbortController().signal,
    });
    return sent.messages as ModelMessage[];
  };
  const a = await body(coordinator.messages, coordinator.cacheBreaks);
  const b = await body(forked.messages, forked.cacheBreaks);
  const form = (m: ModelMessage) => ({
    ...m,
    content:
      typeof m.content === "string"
        ? [{ type: "text", text: m.content }]
        : m.content,
  });
  const shared = a.length - 1; // all but the per-call state message
  assert.equal(
    strip(b.slice(0, shared).map(form)),
    strip(a.slice(0, shared).map(form)),
  );
});
