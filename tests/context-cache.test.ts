import { test } from "node:test";
import assert from "node:assert/strict";
import { context } from "../src/context.js";
import { AnthropicDirect } from "../src/anthropic.js";
import { OpenRouter, type Message, type ModelMessage } from "../src/model.js";
import { runtimeContext } from "../src/runtime.js";
import type { AgentRequest } from "../src/protocol.js";
import { randomUUID } from "node:crypto";
import { migratedPGlite } from "./helpers/pglite.js";
import { HistoryStore } from "../src/history.js";
import { conversationState } from "../src/conversation-state.js";
import { ensureUser, type Database } from "../src/db.js";

// Journals 234 and 248: the part of the conversation before the last three exchanges must be
// an exact cache hit on the next owner message, when one more exchange joins it. These tests
// build two consecutive turns through the real context and translate paths and compare the
// serialized prefix at the marks.

type Block = Record<string, any>;

const user = (content: string): Message => ({ role: "user", content });
const answer = (content: string): Message => ({ role: "assistant", content });
/** One tool call and its result; `big` results carry an observation ID and get excerpted. */
function call(id: string, big = false): Message[] {
  return [
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id,
          type: "function",
          function: { name: "web_search", arguments: `{"q":"${id}"}` },
        },
      ],
    },
    {
      role: "tool",
      tool_call_id: id,
      content: JSON.stringify(
        big
          ? { observationId: `obs-${id}`, text: `${id} `.repeat(1500) }
          : { ok: id },
      ),
    },
  ];
}
/** A tool-heavy exchange: 14 sequential calls, well over 20 content blocks. */
function heavy(tag: string, question: string): Message[] {
  return [
    user(question),
    ...Array.from({ length: 14 }, (_, i) =>
      call(`${tag}${i}`, i % 5 === 0),
    ).flat(),
    answer(`Answer to ${question}`),
  ];
}

const older: Message[] = [
  user("First question"),
  answer("First answer"),
  ...heavy("o", "Second question"),
  user("Third question"),
  answer("Third answer"),
];
const exchangeBefore = heavy("p", "Fourth question");
const exchangeN = heavy("q", "Fifth question");

function request(message: string, summary: string): AgentRequest {
  return {
    runId: `fixture-${message}`,
    capability: "fixture",
    message,
    history: [],
    memories: [{ key: "explicit_preferences", value: "Saved preference." }],
    runtime: runtimeContext({ web: true }, null),
    conversationSummary: summary,
  } as AgentRequest;
}

/**
 * Two consecutive owner messages as production assembles them: stored history read back by
 * HistoryStore.recent (older history projected there, the previous exchange raw), the exchange
 * index from conversationState, then context() with the new owner message appended.
 */
async function turns() {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  try {
    await ensureUser(db, "owner");
    const history = new HistoryStore(db);
    let count = 0;
    const store = async (messages: Message[]) => {
      const id = randomUUID();
      await db.query(
        "INSERT INTO runtime_runs(id,user_id,state) VALUES($1,'owner','stopped')",
        [id],
      );
      await history.append("owner", null, count, messages, id);
      count += messages.length;
    };
    const turn = async (message: string) => {
      const stored = await history.recent("owner");
      const { summary } = await conversationState(db, "owner");
      const input = context(request(message, summary), [
        ...stored.messages,
        user(message),
      ]);
      assert.ok(input.historyAllowance > 0);
      assert.match(summary, /^Exchange index/);
      return input;
    };
    await store(older);
    await store(exchangeBefore);
    const first = await turn("Fifth question");
    await store(exchangeN);
    const second = await turn("Sixth question");
    return { first, second };
  } finally {
    await pg.close();
  }
}
const { first, second } = await turns();

test("the exchange index sits just before the owner's message, after the conversation", () => {
  for (const input of [first, second]) {
    const owner = input.messages.findLastIndex((m) => m.role === "user");
    assert.equal(input.messages[owner - 1]!.role, "system");
    assert.match(String(input.messages[owner - 1]!.content), /^Exchange index/);
    // Only the opening message leads; the index no longer follows it.
    assert.equal(input.messages[1]!.role, "user");
    assert.doesNotMatch(String(input.messages[0]!.content), /Exchange index/);
    // The breaks end older history and the previous exchange, just before the index.
    assert.equal(input.cacheBreaks.length, 2);
    assert.equal(input.cacheBreaks[1], owner - 2);
    assert.equal(input.messages[input.cacheBreaks[0]! + 1]!.role, "user");
  }
  // Turn N+1 repeats turn N up to the first mark; the next exchange is then listed instead.
  const end = first.cacheBreaks[0]! + 1;
  assert.deepEqual(second.messages.slice(0, end), first.messages.slice(0, end));
  assert.equal(first.messages[end + 1]!.role, "assistant");
  assert.equal(second.messages[end + 1]!.role, "system");
  assert.match(String(second.messages[end + 1]!.content), /^Tool calls made/);
  // The fixture exercises the excerpt projection.
  assert.ok(first.compacted > 0);
});

async function direct(input: ReturnType<typeof context>) {
  let body: any;
  const model = new AnthropicDirect("test-key", {
    model: "anthropic/claude-opus-5.5",
    nativeModel: "claude-opus-5-5",
    prices: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
    transport: (async (_url: unknown, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return new Response("", { status: 500 });
    }) as typeof fetch,
  });
  await model
    .generate({
      messages: input.messages,
      cacheBreaks: input.cacheBreaks,
      tools: [],
      reasoning: "medium",
      signal: new AbortController().signal,
    })
    .catch(() => undefined);
  return body;
}

/** The request as Anthropic reads it for caching: system blocks, then each message block. */
function sequence(body: any) {
  return [
    ...(body.system ?? []).map((block: Block) => ({ at: "system", block })),
    ...body.messages.flatMap((m: any, i: number) =>
      m.content.map((block: Block) => ({ at: `${i}:${m.role}`, block })),
    ),
  ];
}
/**
 * The cached prefix ending at a marked block: every block's content, without cache_control.
 * A marker selects where an entry is written or looked up; it is not part of the prefix, which
 * is why an earlier turn's entry still reads back once that turn's mark has moved on. The mark
 * this prefix ends at must itself be present (checked by the callers).
 */
const unmarked = (value: unknown) =>
  JSON.stringify(value, (key, v) => (key === "cache_control" ? undefined : v));
const prefix = (items: { block: Block }[], end: number) =>
  unmarked(items.slice(0, end + 1));

test("direct route: turn N+1 repeats turn N's prefix to its first mark, within the lookback of its own", async () => {
  const bodies = [await direct(first), await direct(second)];
  const marks = bodies.map((body) => {
    const items = sequence(body);
    const at = items.flatMap((item, i) =>
      item.block.cache_control ? [i] : [],
    );
    // At most four breakpoints, all explicit: the opening system block, the end of the
    // listed exchanges, the end of the previous exchange and the last block before the state.
    assert.equal(body.cache_control, undefined);
    assert.equal(at.length, 4);
    assert.equal(items[at[0]!]!.at, "system");
    assert.equal(body.system.length, 1);
    return { items, at };
  });
  const [n, next] = marks;
  assert.equal(prefix(n!.items, n!.at[1]!), prefix(next!.items, n!.at[1]!));
  // Turn N+1's first mark is one listed exchange further on, so the provider's lookback of 20
  // blocks reaches the entry turn N wrote; from its second mark it would not.
  assert.ok(next!.at[1]! > n!.at[1]! && next!.at[1]! - n!.at[1]! < 20);
  assert.ok(next!.at[2]! - n!.at[1]! > 20);
  // The opening system block is unchanged too, so it still reads back on a history miss.
  assert.deepEqual(bodies[0].system, bodies[1].system);
});

async function openRouter(input: ReturnType<typeof context>) {
  let body: any;
  const adapter = new OpenRouter(
    "test",
    "anthropic/claude-opus-5.5",
    4,
    20,
    (async (_url: unknown, options?: RequestInit) => {
      body = JSON.parse(String(options?.body));
      return Response.json({
        choices: [{ message: { role: "assistant", content: "ok" } }],
        usage: { cost: 0 },
      });
    }) as typeof fetch,
  );
  await adapter.generate({
    messages: input.messages,
    cacheBreaks: input.cacheBreaks,
    tools: [],
    reasoning: "medium",
    signal: new AbortController().signal,
  });
  return body;
}

test("OpenRouter route: the same cross-turn prefix, within four breakpoints", async () => {
  const bodies = [await openRouter(first), await openRouter(second)];
  const marks = bodies.map((body) => {
    assert.equal(body.cache_control, undefined);
    const at = body.messages.flatMap((m: ModelMessage, i: number) =>
      Array.isArray(m.content) &&
      m.content.some((p) => p.type === "text" && p.cache_control)
        ? [i]
        : [],
    );
    assert.equal(at.length, 4);
    assert.equal(at[0], 0);
    return at as number[];
  });
  // Plain string content and a single text part are the same block to Anthropic; marking
  // turns the first into the second, so compare in the part form, without the markers.
  const cut = (body: any, end: number) =>
    unmarked(
      body.messages.slice(0, end + 1).map((m: ModelMessage) => ({
        ...m,
        content:
          typeof m.content === "string"
            ? [{ type: "text", text: m.content }]
            : m.content,
      })),
    );
  assert.equal(cut(bodies[0], marks[0]![1]!), cut(bodies[1], marks[0]![1]!));
  // The marks are where context() put the breaks (both end on a markable message).
  assert.deepEqual(marks[0]!.slice(1, 3), first.cacheBreaks);
  assert.deepEqual(marks[1]!.slice(1, 3), second.cacheBreaks);
});
