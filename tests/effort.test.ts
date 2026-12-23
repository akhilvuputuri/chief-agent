import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { migratedPGlite } from "./helpers/pglite.js";
import { Assistant } from "../src/agent.js";
import { CustomAgent } from "../src/custom-agent.js";
import { JobTools } from "../src/tools.js";
import { ensureUser, type Database } from "../src/db.js";
import { coordinatorEffort, readEffortConfig } from "../src/effort.js";
import { PushbackQuestion, recentTurns } from "../src/pushback.js";
import type { Message, ReasoningEffort } from "../src/model.js";
import { setOpsSink } from "../src/ops-log.js";

const config = readEffortConfig();
const reply = (redirect: unknown) =>
  new Response(
    JSON.stringify({
      answers: { redirect: { noul: redirect } },
      usage: { cost: 0.00002 },
      model: "typesafe/jev-1.13-20260917",
    }),
  );
const previous = [
  { user: "first", assistant: "one", tools: [] },
  { user: "second", assistant: "two", tools: [] },
  { user: "third", assistant: "three", tools: [] },
];
const question = (transport: typeof fetch, over = {}) =>
  new PushbackQuestion("key", { ...config.pushback, ...over }, transport);

async function database() {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  await ensureUser(db, "owner");
  return { pg, db };
}

test("the coordinator's effort is medium, read from config, and an unreadable file means medium", () => {
  assert.equal(config.coordinator, "medium");
  const dir = mkdtempSync(join(tmpdir(), "effort-"));
  const at = (name: string, content: string) => {
    writeFileSync(join(dir, name), content);
    return pathToFileURL(join(dir, name));
  };
  assert.equal(
    coordinatorEffort(
      at("high.json", JSON.stringify({ ...config, coordinator: "high" })),
    ),
    "high",
  );
  const lines: string[] = [];
  const previousSink = setOpsSink((line) => lines.push(line));
  try {
    assert.equal(coordinatorEffort(at("broken.json", "{")), "medium");
  } finally {
    setOpsSink(previousSink);
  }
  assert.equal(JSON.parse(lines[0]!).event, "effort.config_failed");
});

test("every model call of a turn runs at the one effort, through a failed call and a follow-up", async () => {
  const { pg, db } = await database();
  const efforts: ReasoningEffort[] = [];
  let entered!: () => void;
  const inThirdCall = new Promise<void>((r) => (entered = r));
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const assistant = new Assistant(
    db,
    new CustomAgent({
      generate: async (input) => {
        efforts.push(input.reasoning);
        const n = efforts.length;
        if (n === 3) {
          entered();
          await held;
        }
        if (n >= 3)
          return { message: { role: "assistant", content: `Reply ${n}.` } };
        return {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: randomUUID(),
                type: "function",
                function: {
                  name: "memory_set",
                  // The first key is invalid, so that call fails.
                  arguments: JSON.stringify({
                    key: n === 1 ? "Bad Key" : "good_key",
                    value: "v",
                  }),
                },
              },
            ],
          },
        };
      },
    }),
    new JobTools(db, { call: async () => ({}) }),
    { web: true },
  );
  try {
    const first = assistant.respondDetailed("owner", "save that");
    await inThirdCall;
    const id = await assistant.recordInput("owner", "and plan my week");
    const second = assistant.respondDetailed(
      "owner",
      "and plan my week",
      undefined,
      undefined,
      { id },
    );
    release();
    const [answered] = await Promise.all([first, second]);
    assert.equal(answered.reply, "Reply 4.");
    assert.deepEqual(efforts, Array(4).fill("medium"));
    // Both events of each call record the effort it ran at.
    for (const type of ["model.started", "model.completed"])
      assert.deepEqual(
        (
          await db.query(
            "SELECT data->>'effort' e FROM events WHERE type=$1 ORDER BY id",
            [type],
          )
        ).rows.map((r) => r.e),
        efforts,
      );
  } finally {
    release();
    assistant.shutdown();
    await pg.close();
  }
});

test("the pushback question sends the message and the last turns, bounded, and returns a probability", async () => {
  let body: any;
  const answer = await question((async (_url: string, init: RequestInit) => {
    body = JSON.parse(String(init.body));
    return reply(0.87654);
  }) as typeof fetch).ask({ message: "x".repeat(5000), previous });
  assert.equal(answer.ok && answer.probability, 0.8765);
  assert.deepEqual(Object.keys(body.questions), ["redirect"]);
  assert.equal(body.questions.redirect.type, "noul");
  assert.equal(
    body.state.latest_user_message.length,
    config.pushback.state.messageChars,
  );
  assert.deepEqual(
    body.state.previous_turns.map((t: any) => t.user),
    ["second", "third"],
  );
});

test("a failed pushback question names its reason and never throws", async () => {
  const cases: [typeof fetch, string][] = [
    [
      (async () => new Response("no", { status: 500 })) as typeof fetch,
      "http_500",
    ],
    [(async () => reply(2)) as typeof fetch, "invalid"],
    [(async () => reply(undefined)) as typeof fetch, "invalid"],
    [
      (async () => {
        throw new Error("network");
      }) as typeof fetch,
      "failed",
    ],
    [
      ((_: string, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal!.addEventListener("abort", () =>
            reject(Object.assign(new Error("t"), { name: "TimeoutError" })),
          ),
        )) as typeof fetch,
      "timeout",
    ],
  ];
  const alive = setInterval(() => {}, 1000);
  try {
    for (const [transport, error] of cases) {
      const answer = await question(transport, { timeoutMs: 20 }).ask({
        message: "hi",
        previous,
      });
      assert.equal(!answer.ok && answer.error, error);
    }
  } finally {
    clearInterval(alive);
  }
});

test("recent turns pair each message with its final reply, never the saved-details pointer or a tool result", () => {
  const answer = "x".repeat(1000);
  const history: Message[] = [
    { role: "user", content: "did the shop reply?" },
    {
      role: "assistant",
      content: "Checking.",
      tool_calls: [
        {
          id: "c1",
          type: "function",
          function: { name: "gmail_search", arguments: "{}" },
        },
      ],
    },
    { role: "tool", tool_call_id: "c1", content: "PRIVATE MAIL BODY" },
    { role: "assistant", content: answer },
    // Follows a long answer, for the model's own use.
    {
      role: "assistant",
      content:
        "[Saved answer details: observationId=o1. Use observation_read.]",
    },
    { role: "user", content: "and the other one?" },
  ];
  assert.deepEqual(recentTurns(history), [
    { user: "did the shop reply?", assistant: answer },
    { user: "and the other one?", assistant: "" },
  ]);
});

test("a turn replies without waiting for the pushback question, whose answer is still recorded", async () => {
  const { pg, db } = await database();
  let answerQuestion!: (r: Response) => void;
  let asked = 0;
  let shown: any;
  let sent = "";
  const assistant = new Assistant(
    db,
    new CustomAgent({
      generate: async (input) => {
        sent = JSON.stringify(input.messages);
        return {
          message: { role: "assistant", content: "It is sunny in Singapore." },
        };
      },
    }),
    new JobTools(db, { call: async () => ({}) }),
    { web: true },
    undefined,
    question(
      ((_: string, init: RequestInit) => {
        asked++;
        shown = JSON.parse(String(init.body)).state.previous_turns;
        return new Promise<Response>((r) => (answerQuestion = r));
      }) as typeof fetch,
      { timeoutMs: 60_000 },
    ),
  );
  const redirects = async () =>
    (
      await db.query(
        "SELECT run_id,data FROM events WHERE type='turn.redirect' ORDER BY id",
      )
    ).rows;
  try {
    const first = await assistant.respondDetailed("owner", "Weather today?");
    // Nothing to judge before the first reply.
    assert.equal(asked, 0);
    // No text rule matches this message, so only the question can label it.
    const second = await assistant.respondDetailed("owner", "but it's cloudy?");
    assert.equal(second.reply, "It is sunny in Singapore.");
    for (let i = 0; i < 50 && !asked; i++)
      await new Promise((r) => setTimeout(r, 10));
    assert.equal(asked, 1);
    // Only the main model's request dates the earlier message; the question gets the owner's
    // own words, and so does the run's journal (journal 253).
    assert.match(
      sent,
      /\[Earlier message, [^\]]+ Singapore time\]\\nWeather today\?/,
    );
    assert.deepEqual(shown, [
      { user: "Weather today?", assistant: "It is sunny in Singapore." },
    ]);
    assert.deepEqual(
      (
        await db.query(
          "SELECT 1 FROM message_contents WHERE payload::text LIKE '%Earlier message,%'",
        )
      ).rows,
      [],
    );
    assert.deepEqual(await redirects(), []);
    answerQuestion(reply(0.9));
    for (let i = 0; i < 50 && !(await redirects()).length; i++)
      await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(await redirects(), [
      { run_id: first.runId, data: { kind: "pushback", by: second.runId } },
    ]);
  } finally {
    await pg.close();
  }
});

test("a message that redirects the last answer is kept on that turn for the nightly learner", async () => {
  const { pg, db } = await database();
  const assistant = new Assistant(
    db,
    new CustomAgent({
      generate: async () => ({
        message: { role: "assistant", content: "It is sunny in Singapore." },
      }),
    }),
    new JobTools(db, { call: async () => ({}) }),
    { web: true },
  );
  const redirects = async () =>
    (
      await db.query(
        "SELECT e.run_id,e.data FROM events e WHERE e.type='turn.redirect' ORDER BY e.id",
      )
    ).rows as Array<{ run_id: string; data: { kind: string; by: string } }>;
  const lastRun = async () =>
    (
      await db.query(
        "SELECT run_id FROM conversation_inputs WHERE user_id='owner' ORDER BY ordinal DESC LIMIT 1",
      )
    ).rows[0].run_id as string;
  try {
    await assistant.respond("owner", "What is the weather like today?");
    const first = await lastRun();
    // A new request says nothing against the answer before it.
    await assistant.respond("owner", "And what about tomorrow in Penang?");
    const second = await lastRun();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(await redirects(), []);
    await assistant.respond("owner", "try again");
    const third = await lastRun();
    // The write is not awaited by the turn, which must never wait on feedback.
    for (let i = 0; i < 50 && !(await redirects()).length; i++)
      await new Promise((r) => setTimeout(r, 10));
    const stored = await redirects();
    assert.equal(stored.length, 1);
    assert.equal(stored[0]!.run_id, second);
    assert.deepEqual(stored[0]!.data, { kind: "retry", by: third });
    assert.notEqual(first, second);
  } finally {
    await pg.close();
  }
});
