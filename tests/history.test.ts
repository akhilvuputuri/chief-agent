import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite/vector";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { Database } from "../src/db.js";
import { HistoryStore } from "../src/history.js";
import { Execution, recoverRuntime } from "../src/execution.js";
import type { Message } from "../src/model.js";
import { Assistant } from "../src/agent.js";
import { CustomAgent } from "../src/custom-agent.js";
import { JobTools } from "../src/tools.js";
import {
  ContextLimitError,
  contextHardLimit,
  historyAllowanceChars,
} from "../src/context.js";
const migration = () =>
  readFile(new URL("../db/012_message_storage.sql", import.meta.url), "utf8");
async function fixture(legacy = false) {
  const pg = new PGlite({ extensions: { vector } });
  for (const f of (await readdir(new URL("../db/", import.meta.url)))
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    if (legacy && Number.parseInt(f, 10) >= 12) continue;
    await pg.exec(
      await readFile(new URL("../db/" + f, import.meta.url), "utf8"),
    );
  }
  await pg.exec("INSERT INTO users(id) VALUES('owner'),('other')");
  const db = pg as unknown as Database;
  return { pg, db, store: new HistoryStore(db) };
}
const user = (content: string): Message => ({ role: "user", content });
const answer = (content: string): Message => ({ role: "assistant", content });
test("migration exactly preserves legacy ordering, duplicate occurrences, reasoning and incomplete tools; reapplication does nothing", async () => {
  const f = await fixture(true);
  const run = randomUUID();
  const messages: Message[] = [
    user("same"),
    user("same"),
    {
      role: "assistant",
      content: null,
      reasoning_details: [{ text: "opaque" }],
      tool_calls: [
        {
          id: "call",
          type: "function",
          function: {
            name: "memory_set",
            arguments: '{"key":"a","value":"b"}',
          },
        },
      ],
    },
  ];
  try {
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id,messages) VALUES($1,$2,$3::jsonb)",
      [run, "owner", JSON.stringify(messages)],
    );
    await f.db.query(
      "INSERT INTO conversations(user_id,history) VALUES($1,$2::jsonb)",
      ["owner", JSON.stringify(messages)],
    );
    await f.pg.exec(await migration());
    await f.pg.exec(await migration());
    const reconstructed = (
      await f.db.query(
        "SELECT c.payload FROM run_messages r JOIN message_contents c USING(user_id,hash) WHERE r.run_id=$1 ORDER BY ordinal",
        [run],
      )
    ).rows.map((r) => r.payload);
    assert.deepEqual(reconstructed, messages);
    const stableIds = (
      await f.db.query("SELECT id FROM conversation_messages ORDER BY ordinal")
    ).rows;
    await f.pg.exec(
      await readFile(
        new URL("../scripts/restore-legacy-history.sql", import.meta.url),
        "utf8",
      ),
    );
    assert.deepEqual(
      (await f.db.query("SELECT history FROM conversations")).rows[0].history,
      messages,
    );
    // Simulate a turn written by the previous application after rollback.
    await f.db.query("UPDATE conversations SET history=history || $1::jsonb", [
      JSON.stringify([answer("legacy rollback reply")]),
    ]);
    await f.pg.exec(await migration());
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT id FROM conversation_messages ORDER BY ordinal LIMIT 3",
        )
      ).rows,
      stableIds,
    );
    assert.equal(
      (await f.db.query("SELECT * FROM message_contents")).rows.length,
      3,
    );
    assert.equal(
      (await f.db.query("SELECT * FROM conversation_messages")).rows.length,
      4,
    );
    assert.deepEqual(
      (await f.db.query("SELECT messages,message_count FROM runtime_runs"))
        .rows[0],
      { messages: [], message_count: 3 },
    );
    // Legacy rollback assertions above exercise only migration 012. Current queries
    // additionally require the conversation-control and delivery visibility schema.
    for (const name of ["013_conversation_control", "014_checkpoint_steering"])
      await f.pg.exec(
        await readFile(new URL(`../db/${name}.sql`, import.meta.url), "utf8"),
      );
    assert.deepEqual((await f.store.recent("owner", run)).messages, [
      user("same"),
      user("same"),
    ]);
  } finally {
    await f.pg.close();
  }
});
test("checkpoint appends once, rejects changed prefixes and stale concurrent writes atomically, scopes payloads and references", async () => {
  const f = await fixture();
  const run = randomUUID();
  const ex = new Execution(f.db, "owner", run, new AbortController().signal);
  try {
    await ex.start();
    const messages = [user("hello"), answer("hi")];
    await ex.checkpoint(messages);
    await ex.checkpoint(messages);
    await ex.checkpoint([...messages, answer("more")]);
    await assert.rejects(() => ex.checkpoint([user("changed")]), /append-only/);
    await f.store.append("owner", null, 0, messages, run);
    assert.equal(
      (await f.db.query("SELECT * FROM message_contents")).rows.length,
      3,
    );
    const before = (await f.db.query("SELECT * FROM message_contents")).rows
      .length;
    await assert.rejects(
      () => f.store.append("owner", run, 0, [answer("must not commit")]),
      /concurrently/,
    );
    assert.equal(
      (await f.db.query("SELECT * FROM message_contents")).rows.length,
      before,
    );
    assert.equal(await f.store.count("owner", run), 3);
    await assert.rejects(
      () => f.store.append("other", run, 3, [user("intruder")]),
      /concurrently/,
    );
    await assert.rejects(() => f.store.append("other", null, 0, messages, run));
    assert.equal(await f.store.count("other"), 0);
    await f.store.append("other", null, 0, messages);
    assert.equal(
      (await f.db.query("SELECT * FROM message_contents")).rows.length,
      5,
    );
    assert.deepEqual((await f.store.recent("other", run)).messages, []);
  } finally {
    await f.pg.close();
  }
});
test("bounded reads omit complete tool groups without deleting originals; lexical search and paged reads enforce owner scope", async () => {
  const f = await fixture();
  try {
    const messages: Message[] = [];
    for (let i = 0; i < 100; i++)
      messages.push(user(`meeting zebras ${i}`), answer("x".repeat(4000)));
    messages.push(
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "a",
            type: "function",
            function: { name: "job_list", arguments: "{}" },
          },
        ],
      },
      { role: "tool", tool_call_id: "a", content: '{"rows":[]}' },
      answer("done"),
    );
    await f.store.append("owner", null, 0, messages);
    const recent = await f.store.recent("owner");
    assert.ok(recent.omitted > 0);
    // Bounded by characters, with no cap on turns (journal 211): about 49 of the 100
    // exchanges fit the 200,000-character allowance.
    assert.ok(
      JSON.stringify(recent.messages).length <= historyAllowanceChars + 2000,
    );
    const turns = recent.messages.filter((m) => m.role === "user").length;
    assert.ok(turns > 20 && turns < 60, String(turns));
    // The window starts at an owner message on a block boundary, so it holds still
    // across several turns.
    assert.equal(recent.messages[0]!.role, "user");
    assert.ok(recent.messages.some((m) => m.tool_call_id === "a"));
    assert.equal(await f.store.count("owner"), 203);
    const matches = await f.store.search("owner", "zebras");
    assert.equal(matches.length, 10);
    const read = await f.store.read("owner", matches[0].id, 0);
    assert.match(read.content, /zebras/);
    await assert.rejects(
      () => f.store.read("other", matches[0].id, 0),
      /not found/,
    );
    assert.deepEqual(await f.store.search("other", "zebras"), []);
    const old = (
      await f.db.query(
        "SELECT id FROM conversation_messages WHERE user_id=$1 AND ordinal=0",
        ["owner"],
      )
    ).rows[0].id;
    assert.match((await f.store.read("owner", old, 0)).content, /zebras 0/);
    await f.db.query("DELETE FROM conversations WHERE user_id=$1", ["owner"]);
    assert.equal(await f.store.count("owner"), 0);
    assert.deepEqual(await f.store.search("owner", "zebras"), []);
    await assert.rejects(() => f.store.read("owner", old, 0), /not found/);
  } finally {
    await f.pg.close();
  }
});
test("restart preserves checkpoint and uncertain write journal without replay", async () => {
  const f = await fixture();
  const run = randomUUID();
  const ex = new Execution(f.db, "owner", run, new AbortController().signal);
  try {
    await ex.start();
    await ex.checkpoint([user("save this"), answer("checking")]);
    // A write to another service: only those are unknown after a restart (journal 209).
    await ex.beginCall("a", "portfolio_disconnect", {});
    await recoverRuntime(f.db);
    assert.equal(
      (await f.db.query("SELECT state FROM runtime_calls")).rows[0].state,
      "uncertain",
    );
    assert.deepEqual((await f.store.recent("owner", run)).messages, [
      user("save this"),
      answer("checking"),
    ]);
  } finally {
    await f.pg.close();
  }
});
test("many turns read bounded state, append only new conversation events, retrieve omitted originals through validated tools", async () => {
  const f = await fixture();
  let calls = 0;
  const tools = new JobTools(f.db, { call: async () => ({}) });
  const assistant = new Assistant(
    f.db,
    new CustomAgent({
      generate: async (input) => {
        calls++;
        assert.ok(input.messages.length < 100);
        return { message: answer(`response ${calls}`) };
      },
    }),
    tools,
    { web: false },
  );
  try {
    const old = Array.from({ length: 30 }, (_, i) => [
      user(`original giraffes ${i}`),
      answer(`past ${i}`),
    ]).flat();
    await f.store.append("owner", null, 0, old);
    await assistant.respond("owner", "hello");
    await assistant.respond("owner", "follow up");
    assert.equal(await f.store.count("owner"), 64);
    const runs = (
      await f.db.query(
        "SELECT id,message_count,messages FROM runtime_runs ORDER BY started_at",
      )
    ).rows;
    for (const run of runs) {
      assert.deepEqual(run.messages, []);
      // All 30 short earlier exchanges fit the character allowance (journal 211).
      assert.ok(
        run.message_count >= 60 && run.message_count <= 70,
        String(run.message_count),
      );
    }
    const result = await tools.execute("owner", runs[0].id, {
      operation: "conversation_search",
      query: "giraffes",
    });
    const first = (result as any[])[0];
    assert.ok(first.id);
    const saved = await tools.execute("owner", runs[0].id, {
      operation: "conversation_read",
      id: first.id,
    });
    assert.match((saved as any).content, /giraffes/);
    await assert.rejects(() =>
      tools.execute("other", runs[0].id, {
        operation: "conversation_read",
        id: first.id,
      }),
    );
    await assert.rejects(() =>
      tools.execute("owner", runs[0].id, {
        operation: "conversation_search",
        query: "x",
        user: "other",
      }),
    );
    assert.ok(
      (
        await f.db.query("SELECT data FROM events WHERE type='history.loaded'")
      ).rows // Every stored message is loaded: thirty short exchanges fit the allowance.
        .every((r) => r.data.omitted === 0),
    );
  } finally {
    await f.pg.close();
  }
});

test("very large originals survive migration and appends; SQL paging preserves Unicode without transferring full payloads", async () => {
  const f = await fixture(true);
  try {
    const huge =
      "indexedanchor " +
      Array.from({ length: 110000 }, (_, i) => `word${i.toString(36)}`).join(
        " ",
      ) +
      " unindexedtailmarker";
    await f.db.query(
      "INSERT INTO conversations(user_id,history) VALUES($1,$2::jsonb)",
      ["owner", JSON.stringify([answer(huge)])],
    );
    await f.pg.exec(await migration());
    for (const name of ["013_conversation_control", "014_checkpoint_steering"])
      await f.pg.exec(
        await readFile(new URL(`../db/${name}.sql`, import.meta.url), "utf8"),
      );
    const hit = (await f.store.search("owner", "indexedanchor"))[0];
    assert.ok(hit.id);
    assert.deepEqual(await f.store.search("owner", "unindexedtailmarker"), []);
    const page = await f.store.read("owner", hit.id, 0);
    assert.equal([...page.content].length, 8000);
    assert.ok(page.totalCharacters > 850000);
    const end = await f.store.read("owner", hit.id, page.totalCharacters - 100);
    assert.match(end.content, /unindexedtailmarker/);
    assert.equal(end.nextOffset, null);
    await f.store.append("owner", null, 1, [
      answer(huge),
      answer("🙂".repeat(8001) + "boundary"),
    ]);
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM message_contents")).rows[0]
        .n,
      2,
    );
    const id = (
      await f.db.query(
        "SELECT id FROM conversation_messages WHERE user_id=$1 AND ordinal=2",
        ["owner"],
      )
    ).rows[0].id;
    let largestPayload = 0;
    const boundedDb: Database = {
      query: async (q, v) => {
        const result = await f.db.query(q, v);
        for (const r of result.rows)
          if (typeof r.content === "string")
            largestPayload = Math.max(largestPayload, [...r.content].length);
        return result;
      },
    };
    const reader = new HistoryStore(boundedDb);
    let content = "",
      offset = 0;
    while (true) {
      const part = await reader.read("owner", id, offset);
      content += part.content;
      if (part.nextOffset === null) break;
      offset = part.nextOffset;
    }
    assert.deepEqual(
      JSON.parse(content),
      answer("🙂".repeat(8001) + "boundary"),
    );
    assert.ok(largestPayload <= 8000);
  } finally {
    await f.pg.close();
  }
});

test("conversation search retrieves original exchanges instead of repeated observation copies", async () => {
  const f = await fixture();
  try {
    const earlier = [
      user("Elena and Rowan's wedding is 3 October 2026, starting at 11am."),
      answer("The earlier wedding starts at 11am."),
    ];
    const copies: Message[] = Array.from({ length: 24 }, (_, i) => [
      {
        role: "assistant" as const,
        content: null,
        tool_calls: [
          {
            id: `search-${i}`,
            type: "function" as const,
            function: {
              name: "conversation_search",
              arguments: '{"query":"11am"}',
            },
          },
        ],
      },
      {
        role: "tool" as const,
        tool_call_id: `search-${i}`,
        content: JSON.stringify({
          excerpt: earlier[0]!.content,
          nested: "11am ".repeat(30),
        }),
      },
    ]).flat();
    const latest = [
      user("Please add the invitation I just sent to my calendar."),
      answer(
        "Nila and Arun's wedding is 18 March 2027. What time should I use?",
      ),
      user("Use 8am to 11am."),
    ];
    const orphan: Message = {
      role: "tool",
      tool_call_id: "missing-call",
      content: '{"copied":"11am orphan observation"}',
    };
    await f.store.append("owner", null, 0, [
      ...earlier,
      ...copies,
      ...latest,
      orphan,
    ]);
    const count = await f.store.count("owner");
    const results = await f.store.search("owner", "11am");
    assert.equal(results.length, 3);
    assert.ok(
      results.every((r) => r.role === "user" || r.role === "assistant"),
    );
    const current = results.find((r) => r.excerpt === "Use 8am to 11am.")!;
    assert.ok(current);
    assert.ok(
      current.neighborhood.some((n: any) => /Nila and Arun/.test(n.excerpt)),
    );
    assert.deepEqual(
      current.neighborhood.map((n: any) => n.ordinal),
      current.neighborhood
        .map((n: any) => n.ordinal)
        .sort((a: number, b: number) => a - b),
    );
    for (const result of results)
      for (const entry of [result, ...result.neighborhood]) {
        const original = await f.store.read("owner", entry.id, 0);
        assert.equal(original.role, entry.role);
        assert.match(original.content, new RegExp(entry.excerpt.slice(0, 12)));
      }
    assert.deepEqual(await f.store.search("other", "11am"), []);
    await assert.rejects(
      () => f.store.read("other", current.id, 0),
      /not found/,
    );
    assert.equal(await f.store.count("owner"), count);
    const orphanId = (
      await f.db.query(
        "SELECT id FROM conversation_messages WHERE user_id='owner' ORDER BY ordinal DESC LIMIT 1",
      )
    ).rows[0].id;
    const originalOrphan = await f.store.read("owner", orphanId, 0);
    assert.deepEqual(JSON.parse(originalOrphan.content), orphan);
    // Feeding the result back into history as a tool observation cannot add another hit.
    await f.store.append("owner", null, count, [
      {
        role: "tool",
        tool_call_id: "replay",
        content: JSON.stringify(results),
      },
    ]);
    assert.deepEqual(
      (await f.store.search("owner", "11am")).map((r) => r.id),
      results.map((r) => r.id),
    );
  } finally {
    await f.pg.close();
  }
});

test("conversation commits retry concurrent appends, preserve exact retries and reject changed suffixes", async () => {
  const f = await fixture();
  const runs = [randomUUID(), randomUUID(), randomUUID()];
  try {
    for (const run of runs)
      await f.db.query(
        "INSERT INTO runtime_runs(id,user_id) VALUES($1,'owner')",
        [run],
      );
    const first = [user("First inquiry"), answer("First answer")];
    const second = [user("Second inquiry"), answer("Second answer")];
    await Promise.all([
      f.store.appendConversation("owner", runs[0]!, first),
      f.store.appendConversation("owner", runs[1]!, second),
      f.store.appendDelivery("owner", runs[2]!, "Background result delivered"),
    ]);
    assert.equal(await f.store.count("owner"), 5);
    const refs = (
      await f.db.query(
        "SELECT id,ordinal FROM conversation_messages ORDER BY ordinal",
      )
    ).rows;
    assert.deepEqual(
      refs.map((r) => r.ordinal),
      [0, 1, 2, 3, 4],
    );
    await Promise.all([
      f.store.appendConversation(
        "owner",
        runs[0]!,
        first.map((m) => ({ content: m.content, role: m.role })),
      ),
      f.store.appendDelivery("owner", runs[2]!, "Background result delivered"),
    ]);
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT id,ordinal FROM conversation_messages ORDER BY ordinal",
        )
      ).rows,
      refs,
    );
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM events WHERE type='conversation.delivery'",
        )
      ).rows[0].n,
      1,
    );
    await assert.rejects(
      () =>
        f.store.appendConversation("owner", runs[0]!, [
          ...first,
          answer("Unmatched extra suffix"),
        ]),
      /different suffix/,
    );
    await assert.rejects(
      () =>
        f.store.appendDelivery("owner", runs[2]!, "Different delivered reply"),
      /different suffix/,
    );
    await assert.rejects(
      () => f.store.appendConversation("other", runs[0]!, first),
      /not found/,
    );
    assert.equal(await f.store.count("owner"), 5);
    assert.equal(await f.store.count("other"), 0);
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM message_contents")).rows[0]
        .n,
      5,
    );
  } finally {
    await f.pg.close();
  }
});

test("search excludes internal worker and specialist messages but retains delivered reply provenance", async () => {
  const f = await fixture();
  try {
    const task = randomUUID(),
      worker = randomUUID(),
      child = randomUUID(),
      delivery = randomUUID();
    await f.db.query(
      "INSERT INTO work_tasks(id,user_id,objective,request,status) VALUES($1,'owner','Research','Original request','paused')",
      [task],
    );
    for (const run of [worker, child, delivery])
      await f.db.query(
        "INSERT INTO runtime_runs(id,user_id,task_id) VALUES($1,'owner',$2)",
        [run, task],
      );
    for (const run of [worker, delivery])
      await f.db.query(
        "INSERT INTO work_turns(run_id,user_id,request,background,task_id) VALUES($1,'owner','Continue recorded task',true,$2)",
        [run, task],
      );
    await f.db.query(
      "INSERT INTO events(user_id,run_id,type,data) VALUES('owner',$1,'research.child_started','{}')",
      [child],
    );
    await f.store.append(
      "owner",
      null,
      0,
      [user("Internal worker zebras"), answer("Worker-only zebras checkpoint")],
      worker,
    );
    await f.store.append(
      "owner",
      null,
      2,
      [
        user("Specialist zebras assignment"),
        answer("Specialist-only zebras result"),
      ],
      child,
    );
    await f.store.appendDelivery("owner", delivery, "Delivered zebras finding");
    const hits = await f.store.search("owner", "zebras");
    assert.equal(hits.length, 1);
    assert.equal(hits[0].excerpt, "Delivered zebras finding");
    assert.equal(hits[0].task_id, task);
    assert.equal(hits[0].run_id, delivery);
    assert.deepEqual(hits[0].neighborhood, []);
    const read = await f.store.read("owner", hits[0].id, 0);
    assert.equal(read.source, "background_delivery");
    assert.equal(read.taskId, task);
    assert.equal(read.runId, delivery);
    assert.equal(read.role, "assistant");
    assert.equal(await f.store.count("owner"), 5);
  } finally {
    await f.pg.close();
  }
});

test("many long matching exchanges retain bounded structured search results", async () => {
  const f = await fixture();
  try {
    const messages = Array.from({ length: 20 }, (_, i) => [
      user(`Appointment ${i}: ${"a".repeat(600)}`),
      answer(`Appointment details ${i}: ${"b".repeat(600)}`),
    ]).flat();
    await f.store.append("owner", null, 0, messages);
    const hits = await f.store.search("owner", "appointment");
    assert.equal(hits.length, 10);
    assert.ok(JSON.stringify(hits).length <= 11000);
    assert.ok(
      hits.every(
        (h) => h.neighborhood.length > 0 && h.neighborhood.length <= 4,
      ),
    );
    assert.ok(hits.some((h) => h.neighborhoodTruncated));
  } finally {
    await f.pg.close();
  }
});

test("recent history projects old reasoning in SQL while keeping the exact exchange and immutable originals", async () => {
  const f = await fixture();
  try {
    const run = randomUUID();
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id) VALUES($1,'owner')",
      [run],
    );
    const original = [
      user("Draft the event for the current Board review BR-792."),
      {
        ...answer("What date and time should I use for BR-792?"),
        reasoning_details: [
          { type: "reasoning.text", text: "r".repeat(100001) },
        ],
      },
    ];
    await f.store.append("owner", run, 0, original);
    await f.store.appendConversation("owner", run, original);
    let transferredPayloadCharacters = 0;
    const reader = new HistoryStore({
      query: async (sql, values) => {
        const result = await f.db.query(sql, values);
        for (const row of result.rows)
          if (row.payload)
            transferredPayloadCharacters += JSON.stringify(row.payload).length;
        return result;
      },
    });
    const expected = original.map(
      ({ reasoning_details: _reasoning, ...message }: Message) => message,
    );
    for (const source of [undefined, run]) {
      const recent = await reader.recent("owner", source);
      assert.deepEqual(recent.messages, expected);
      assert.equal(recent.total, 2);
      assert.equal(recent.omitted, 0);
    }
    assert.ok(
      transferredPayloadCharacters < 1000,
      "opaque reasoning never reaches the caller",
    );
    for (const table of ["run_messages", "conversation_messages"]) {
      const saved = (
        await f.db.query(
          `SELECT c.payload FROM ${table} e JOIN message_contents c USING(user_id,hash) WHERE e.user_id='owner' AND e.run_id=$1 ORDER BY ordinal`,
          [run],
        )
      ).rows.map((row) => row.payload);
      assert.deepEqual(saved, original);
    }
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM message_contents")).rows[0]
        .n,
      2,
    );
    assert.deepEqual((await reader.recent("other", run)).messages, []);
  } finally {
    await f.pg.close();
  }
});

test("older history keeps every exchange's text and turns a large old tool result into an excerpt with its read reference", async () => {
  const f = await fixture();
  try {
    const observationId = randomUUID();
    const big = JSON.stringify({
      observationId,
      text: "Old search result line. ".repeat(600),
    });
    const toolTurn = (id: string, content: string): Message[] => [
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id,
            type: "function",
            function: { name: "gmail_search", arguments: "{}" },
          },
        ],
      },
      { role: "tool", tool_call_id: id, content },
    ];
    const messages: Message[] = [
      user("Find the order email"),
      ...toolTurn("old", big),
      answer("It was order 1112."),
      user("And the newest one?"),
      ...toolTurn("new", big),
      answer("Order 1200."),
    ];
    await f.store.append("owner", null, 0, messages);
    const recent = await f.store.recent("owner");
    assert.equal(recent.omitted, 0);
    assert.deepEqual(
      recent.messages.map((m) => m.role),
      messages.map((m) => m.role),
    );
    // The exchange before the previous one: text exact, tool result an excerpt.
    assert.equal(recent.messages[0]!.content, "Find the order email");
    assert.equal(recent.messages[3]!.content, "It was order 1112.");
    const old = JSON.parse(String(recent.messages[2]!.content));
    assert.equal(old.contextProjection, "earlier tool result excerpts");
    assert.equal(old.totalCharacters, big.length);
    assert.ok(JSON.stringify(old.references).includes(observationId));
    assert.ok(String(recent.messages[2]!.content).length < 3000);
    // The previous exchange is left exact here; context.ts decides its projection.
    assert.equal(recent.messages[6]!.content, big);
    // Nothing stored was changed.
    const stored = (
      await f.db.query(
        "SELECT c.payload FROM conversation_messages e JOIN message_contents c USING(user_id,hash) WHERE e.user_id='owner' ORDER BY ordinal",
      )
    ).rows.map((row) => row.payload);
    assert.deepEqual(stored, messages);
  } finally {
    await f.pg.close();
  }
});

test("the older-history window starts at the same message for several turns, then moves by a block", async () => {
  const f = await fixture();
  try {
    const exchange = (i: number) => [
      user(`question ${i}`),
      answer(`answer ${i} ` + "x".repeat(4000)),
    ];
    const messages: Message[] = [];
    for (let i = 0; i < 100; i++) messages.push(...exchange(i));
    await f.store.append("owner", null, 0, messages);
    const starts: string[] = [];
    for (let i = 100; i < 112; i++) {
      const recent = await f.store.recent("owner");
      assert.equal(recent.messages[0]!.role, "user");
      assert.ok(
        JSON.stringify(recent.messages).length <= historyAllowanceChars + 5000,
      );
      starts.push(String(recent.messages[0]!.content));
      await f.store.append(
        "owner",
        null,
        await f.store.count("owner"),
        exchange(i),
      );
    }
    // Twelve turns add 24 messages. An unaligned window would start somewhere new on
    // every one of them; a 40-message block allows at most one move.
    const distinct = [...new Set(starts)];
    assert.ok(distinct.length <= 2, distinct.join(" | "));
    // And it does not run backwards.
    const numbers = starts.map((s) => Number(s.split(" ")[1]));
    assert.deepEqual(
      numbers,
      [...numbers].sort((a, b) => a - b),
    );
  } finally {
    await f.pg.close();
  }
});

test("a conversation that fits the allowance is read whole, from its first message", async () => {
  const f = await fixture();
  try {
    const messages: Message[] = [];
    for (let i = 0; i < 60; i++)
      messages.push(user(`short question ${i}`), answer(`short answer ${i}`));
    await f.store.append("owner", null, 0, messages);
    const recent = await f.store.recent("owner");
    // 120 messages span three 40-message blocks; nothing was cut, so nothing is aligned away.
    assert.equal(recent.omitted, 0);
    assert.deepEqual(recent.messages, messages);
    // The same when the conversation opens with a message from Chief: that reply has no
    // question before it and is left out, which is not a cut, so everything after it stays.
    const opened = [answer("Good morning. Two things today."), ...messages];
    await f.store.append("other", null, 0, opened);
    const second = await f.store.recent("other");
    assert.deepEqual(second.messages, messages);
  } finally {
    await f.pg.close();
  }
});

test("the most recent complete tool exchange is read whole however large, with older history beside it", async () => {
  const f = await fixture();
  try {
    const call: Message = {
      role: "assistant",
      content: "Reading the current document.",
      reasoning_details: [{ text: "old reasoning".repeat(9000) }],
      tool_calls: [
        {
          id: "read-current",
          type: "function",
          function: {
            name: "source_read",
            arguments: JSON.stringify({ id: randomUUID() }),
          },
        },
      ],
    };
    const result: Message = {
      role: "tool",
      tool_call_id: "read-current",
      content: JSON.stringify({
        observationId: randomUUID(),
        text: "Extracted current document ".repeat(4100),
      }),
    };
    const latest = [
      user("Draft a calendar event from the current Board review document."),
      call,
      result,
      answer("Which date should I use for the Board review?"),
    ];
    const old = [user("Unrelated earlier topic"), answer("Earlier answer")];
    await f.store.append("owner", null, 0, [...old, ...latest]);
    const recent = await f.store.recent("owner");
    const expected = [...old, ...latest].map(
      ({ reasoning_details: _reasoning, ...message }: Message) => message,
    );
    // The exchange is larger than 100,000 characters and stays exact; the older exchange
    // is no longer dropped to make room for it (journal 211).
    assert.deepEqual(recent.messages, expected);
    assert.ok(JSON.stringify(recent.messages).length > 100000);
    assert.ok(JSON.stringify(recent.messages).length < contextHardLimit);
    assert.equal(recent.omitted, 0);
    assert.equal(recent.messages[4]!.content, result.content);
    const stored = (
      await f.db.query(
        "SELECT c.payload FROM conversation_messages e JOIN message_contents c USING(user_id,hash) WHERE e.user_id='owner' ORDER BY ordinal",
      )
    ).rows.map((row) => row.payload);
    assert.deepEqual(stored, [...old, ...latest]);
  } finally {
    await f.pg.close();
  }
});

test("an oversized protected answer fails before loading its body instead of returning a misleading partial exchange", async () => {
  const f = await fixture();
  try {
    const original = [
      user("Use the current event target."),
      answer(
        "Question context ".repeat(Math.ceil(contextHardLimit / 17) + 1) +
          "Which date should I use?",
      ),
    ];
    await f.store.append("owner", null, 0, original);
    let loadedPayloads = 0;
    const reader = new HistoryStore({
      query: async (sql, values) => {
        const result = await f.db.query(sql, values);
        loadedPayloads += result.rows.filter((row) => row.payload).length;
        return result;
      },
    });
    await assert.rejects(
      () => reader.recent("owner"),
      (error: unknown) =>
        error instanceof ContextLimitError &&
        error.sizes.protectedHistoryCharacters! > contextHardLimit,
    );
    assert.equal(loadedPayloads, 0);
    assert.equal(await f.store.count("owner"), original.length);
    const id = (
      await f.db.query(
        "SELECT id FROM conversation_messages WHERE user_id='owner' AND ordinal=1",
      )
    ).rows[0].id;
    const firstPage = await f.store.read("owner", id, 0);
    assert.ok(firstPage.nextOffset);
    assert.match(
      (await f.store.read("owner", id, firstPage.totalCharacters - 100))
        .content,
      /Which date should I use/,
    );
  } finally {
    await f.pg.close();
  }
});

test("a latest exchange whose user anchor lies beyond the reference cap fails explicitly", async () => {
  const f = await fixture();
  try {
    const original = [
      user("Original target at the start of this exchange"),
      ...Array.from({ length: 1000 }, (_, i) => answer(`Continuation ${i}`)),
    ];
    await f.store.append("owner", null, 0, original);
    let loadedPayloads = 0;
    const reader = new HistoryStore({
      query: async (sql, values) => {
        const result = await f.db.query(sql, values);
        loadedPayloads += result.rows.filter((row) => row.payload).length;
        return result;
      },
    });
    await assert.rejects(
      () => reader.recent("owner"),
      (error: unknown) =>
        error instanceof ContextLimitError &&
        error.sizes.protectedHistoryMessages === 1001,
    );
    assert.equal(loadedPayloads, 0);
    assert.equal(await f.store.count("owner"), original.length);
  } finally {
    await f.pg.close();
  }
});

test("oversized stored tool results use bounded exact excerpts and owner-verified read references", async () => {
  const f = await fixture();
  try {
    const run = randomUUID(),
      observation = randomUUID(),
      otherRun = randomUUID(),
      otherObservation = randomUUID();
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id) VALUES($1,'owner'),($2,'other')",
      [run, otherRun],
    );
    const body =
      "HEAD: exact current target. " +
      // Above the hard limit (journal 113 raised it to 1.3M characters).
      "large unparsed tool body ".repeat(
        Math.ceil(contextHardLimit / 25) + 1000,
      ) +
      " TAIL: source ends here.";
    for (const [runId, observationId] of [
      [run, observation],
      [otherRun, otherObservation],
    ])
      await f.db.query(
        "INSERT INTO runtime_calls(id,run_id,call_id,operation,arguments,is_write,state,result) VALUES($1,$2,'large-read','source_read','{}',false,'success',$3::jsonb)",
        [observationId, runId, JSON.stringify({ text: body })],
      );
    const original: Message[] = [
      user("Read the current target and ask for the date."),
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "large-read",
            type: "function",
            function: { name: "source_read", arguments: "{}" },
          },
        ],
      },
      { role: "tool", tool_call_id: "large-read", content: body },
      answer("Which date should I use for this target?"),
    ];
    await f.store.append("owner", run, 0, original);
    let transferred = 0;
    const reader = new HistoryStore({
      query: async (sql, values) => {
        const result = await f.db.query(sql, values);
        for (const row of result.rows)
          if (row.payload) transferred += JSON.stringify(row.payload).length;
        return result;
      },
    });
    const recentRun = await reader.recent("owner", run);
    assert.equal(recentRun.messages.length, 4);
    assert.deepEqual(recentRun.messages[0], original[0]);
    assert.deepEqual(recentRun.messages[1], original[1]);
    assert.deepEqual(recentRun.messages[3], original[3]);
    const projected = JSON.parse(recentRun.messages[2]!.content!);
    assert.equal(projected.observationId, observation);
    assert.notEqual(projected.observationId, otherObservation);
    assert.equal(projected.totalCharacters, body.length);
    for (const excerpt of projected.excerpts)
      assert.equal(
        excerpt.text,
        body.slice(excerpt.offset, excerpt.offset + excerpt.text.length),
      );
    assert.ok(transferred < 5000);
    await f.store.appendConversation("owner", run, original);
    const recentChat = await reader.recent("owner");
    const conversationProjection = JSON.parse(recentChat.messages[2]!.content!);
    const source = await f.store.read(
      "owner",
      conversationProjection.originalMessageId,
      0,
    );
    assert.equal(source.role, "tool");
    assert.equal(source.runId, run);
    await assert.rejects(
      () => f.store.read("other", conversationProjection.originalMessageId, 0),
      /not found/,
    );
    for (const table of ["run_messages", "conversation_messages"])
      assert.deepEqual(
        (
          await f.db.query(
            `SELECT c.payload FROM ${table} e JOIN message_contents c USING(user_id,hash) WHERE e.user_id='owner' AND e.run_id=$1 ORDER BY ordinal`,
            [run],
          )
        ).rows.map((row) => row.payload),
        original,
      );
    assert.deepEqual(
      (
        await f.db.query("SELECT result FROM runtime_calls WHERE id=$1", [
          observation,
        ])
      ).rows[0].result,
      { text: body },
    );
  } finally {
    await f.pg.close();
  }
});
