import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { JobTools } from "../src/tools.js";
import { projectObservation } from "../src/observations.js";
import { botCheckPage, WebTools } from "../src/providers.js";
import { ensureUser, type Database } from "../src/db.js";
import { Assistant, type Agent } from "../src/agent.js";
import { server } from "../src/server.js";
import {
  authorized,
  allowedChat,
  publicHttps,
  SerialQueue,
} from "../src/security.js";
import { action } from "../src/protocol.js";
let pg: PGlite;
let db: Database;
let tools: JobTools;
before(async () => {
  pg = new PGlite();
  await pg.exec(
    await readFile(new URL("../db/001_initial.sql", import.meta.url), "utf8"),
  );
  await pg.exec(
    await readFile(
      new URL("../db/002_preparation.sql", import.meta.url),
      "utf8",
    ),
  );
  await pg.exec(
    await readFile(new URL("../db/003_skills.sql", import.meta.url), "utf8"),
  );
  await pg.exec(
    await readFile(
      new URL("../db/002_preparation.sql", import.meta.url),
      "utf8",
    ),
  );
  await pg.exec(
    await readFile(new URL("../db/005_work.sql", import.meta.url), "utf8"),
  );
  await pg.exec(
    await readFile(new URL("../db/003_skills.sql", import.meta.url), "utf8"),
  );
  await pg.exec(
    await readFile(new URL("../db/006_runtime.sql", import.meta.url), "utf8"),
  );
  await pg.exec(
    await readFile(new URL("../db/010_memory.sql", import.meta.url), "utf8"),
  );
  await pg.exec(
    await readFile(
      new URL("../db/012_message_storage.sql", import.meta.url),
      "utf8",
    ),
  );
  await pg.exec(
    await readFile(
      new URL("../db/013_conversation_control.sql", import.meta.url),
      "utf8",
    ),
  );
  await pg.exec(
    await readFile(
      new URL("../db/014_checkpoint_steering.sql", import.meta.url),
      "utf8",
    ),
  );
  await pg.exec(
    await readFile(
      new URL("../db/015_preparation_chain.sql", import.meta.url),
      "utf8",
    ),
  );
  db = pg as unknown as Database;
  tools = new JobTools(db, {
    call: async () => ({ untrusted: true, content: "test" }),
  });
  await ensureUser(db, "alice");
  await ensureUser(db, "bob");
});
after(async () => {
  await pg.close();
});
const run = () => randomUUID();
async function save(user = "alice") {
  return (await tools.execute(user, run(), {
    operation: "job_save",
    title: "AI Engineer",
    company: "Example",
    description: "Build Python agents",
  })) as any;
}
test("save, list, update and analyze persisted roles with profile evidence", async () => {
  const role = await save();
  await tools.execute("alice", run(), {
    operation: "memory_set",
    key: "background",
    value: "Python developer",
  });
  const changed = (await tools.execute("alice", run(), {
    operation: "job_update",
    id: role.id,
    status: "interested",
    notes: "Ask about evals",
  })) as any;
  assert.equal(changed.status, "interested");
  const listed = (await tools.execute("alice", run(), {
    operation: "job_list",
    status: "interested",
  })) as any[];
  assert.ok(listed.some((x) => x.id === role.id));
  const analysis = (await tools.execute("alice", run(), {
    operation: "job_analyze",
    id: role.id,
  })) as any;
  assert.equal(analysis.role.id, role.id);
  assert.equal(analysis.profile[0].value, "Python developer");
});
test("all role operations enforce ownership", async () => {
  const role = await save();
  for (const operation of ["job_update", "job_analyze", "job_delete"])
    await assert.rejects(() =>
      tools.execute("bob", run(), { operation, id: role.id }),
    );
  assert.deepEqual(
    await tools.execute("bob", run(), { operation: "job_list" }),
    [],
  );
  assert.deepEqual(
    await tools.execute("bob", run(), { operation: "memory_list" }),
    [],
  );
});
test("deletion needs owner approval, consumes once, and deletes only the bound role", async () => {
  const role = await save();
  const other = await save();
  const approval = (await tools.execute("alice", run(), {
    operation: "job_delete",
    id: role.id,
  })) as any;
  assert.equal(
    (await db.query("SELECT id FROM jobs WHERE id=$1", [role.id])).rows.length,
    1,
  );
  await assert.rejects(() => tools.decide("bob", approval.id, true));
  const result = await tools.decide("alice", approval.id, true);
  assert.equal(result.status, "approved");
  await assert.rejects(() => tools.decide("alice", approval.id, true));
  assert.equal(
    (await db.query("SELECT id FROM jobs WHERE id=$1", [role.id])).rows.length,
    0,
  );
  assert.equal(
    (await db.query("SELECT id FROM jobs WHERE id=$1", [other.id])).rows.length,
    1,
  );
});
test("expired and denied approvals cannot be reused", async () => {
  const role = await save();
  const expired = (await tools.execute("alice", run(), {
    operation: "job_delete",
    id: role.id,
  })) as any;
  await db.query(
    "UPDATE approvals SET expires_at=now()-interval '1 minute' WHERE id=$1",
    [expired.id],
  );
  await assert.rejects(() => tools.decide("alice", expired.id, true));
  const denied = (await tools.execute("alice", run(), {
    operation: "job_delete",
    id: role.id,
  })) as any;
  await tools.decide("alice", denied.id, false);
  await assert.rejects(() => tools.decide("alice", denied.id, true));
  assert.equal(
    (await db.query("SELECT id FROM jobs WHERE id=$1", [role.id])).rows.length,
    1,
  );
});
test("invalid status, extra identity fields, and operations the host does not define are rejected", () => {
  assert.equal(
    action.safeParse({ operation: "job_list", user: "bob" }).success,
    false,
  );
  // Until 2 December 2026 this test asserted that a shell request was rejected. The owner
  // decided on 30 November that Chief owns its machine and gets a shell (docs/shell.md,
  // journal 213), so `shell` is now a defined operation with a strict schema. What the host
  // does not define is still rejected, as is an identity field on a shell request.
  assert.equal(
    action.safeParse({ operation: "shell", command: "whoami" }).success,
    true,
  );
  assert.equal(
    action.safeParse({ operation: "shell", command: "whoami", user: "bob" })
      .success,
    false,
  );
  for (const operation of ["exec", "eval", "run_command", "sudo"])
    assert.equal(
      action.safeParse({ operation, command: "whoami" }).success,
      false,
      operation,
    );
  assert.equal(
    action.safeParse({
      operation: "job_update",
      id: randomUUID(),
      status: "invented",
    }).success,
    false,
  );
});
test("conversation survives assistant recreation and run capability expires after turn", async () => {
  let oldCapability = "";
  let assistant: Assistant;
  const agent: Agent = {
    run: async (req) => {
      oldCapability = req.capability;
      await assistant.call(req.capability, { operation: "job_list" });
      return {
        reply: "Saved context",
        history: [
          ...req.history,
          { role: "user", content: req.message },
          { role: "assistant", content: "Saved context" },
        ],
      };
    },
  };
  assistant = new Assistant(db, agent, tools);
  await assistant.respond("alice", "A private sentence");
  await assert.rejects(() =>
    assistant.call(oldCapability, { operation: "job_list" }),
  );
  let previous: unknown[] = [];
  const recreated = new Assistant(
    db,
    {
      run: async (req) => {
        previous = req.history;
        return { reply: "I remember", history: req.history };
      },
    },
    tools,
  );
  await recreated.respond("alice", "Recall");
  assert.equal(previous.length, 2);
  const traces = JSON.stringify(
    (await db.query("SELECT type,data FROM events")).rows,
  );
  assert.ok(!traces.includes("A private sentence"));
  assert.ok(!traces.includes(oldCapability));
  assert.match(traces, /turn.responded/);
});
test("failure revokes capabilities and persists a failure event", async () => {
  const assistant = new Assistant(
    db,
    {
      run: async () => {
        throw new Error("provider-secret");
      },
    },
    tools,
  );
  await assert.rejects(() => assistant.respond("alice", "hello"));
  assert.equal(assistant.capabilities.size, 0);
  assert.ok(
    (await db.query("SELECT id FROM events WHERE type='turn.failed'")).rows
      .length > 0,
  );
});
test("production has no HTTP tool callback", async () => {
  const app = server();
  assert.equal((await app.inject({ url: "/healthz" })).statusCode, 200);
  for (const url of ["/internal/tool-description", "/internal/tools"])
    assert.equal((await app.inject({ url, method: "POST" })).statusCode, 404);
  await app.close();
});
test("private-chat identity allowlist and constant-time token comparison", () => {
  assert.ok(allowedChat(123, "private", new Set(["123"])));
  assert.ok(!allowedChat(123, "group", new Set(["123"])));
  assert.ok(!allowedChat(124, "private", new Set(["123"])));
  assert.ok(authorized("Bearer secret", "secret"));
  assert.ok(!authorized("Bearer other", "secret"));
  assert.ok(!authorized(undefined, "secret"));
});
test("page tools block local, literal IP, non-HTTPS, and credential URLs", () => {
  for (const url of [
    "http://example.com",
    "https://127.0.0.1",
    "https://169.254.169.254",
    "https://[::1]",
    "https://admin:pass@example.com",
    "https://host.internal",
  ])
    assert.throws(() => publicHttps(url));
  assert.equal(
    publicHttps("https://example.com/jobs"),
    "https://example.com/jobs",
  );
});
test("serial queue preserves order and recovers after failures", async () => {
  const queue = new SerialQueue();
  const order: number[] = [];
  const first = queue.run("u", async () => {
    await new Promise((r) => setTimeout(r, 10));
    order.push(1);
    throw new Error("test");
  });
  const second = queue.run("u", async () => {
    order.push(2);
    return 2;
  });
  await assert.rejects(() => first);
  assert.equal(await second, 2);
  assert.deepEqual(order, [1, 2]);
});

test("approval preview comes from stored action even if model omits it", async () => {
  const role = await save();
  let assistant: Assistant;
  assistant = new Assistant(
    db,
    {
      run: async (req) => {
        await assistant.call(req.capability, {
          operation: "job_delete",
          id: role.id,
        });
        return { reply: "Please review.", history: req.history };
      },
    },
    tools,
  );
  const reply = await assistant.respond("alice", "Delete the role");
  assert.match(reply, /Approval required/);
  assert.ok(reply.includes(role.id));
  assert.match(reply, /AI Engineer/);
  assert.match(reply, /\/approve [0-9a-f-]{36}/);
  assert.equal(
    (await db.query("SELECT id FROM jobs WHERE id=$1", [role.id])).rows.length,
    1,
  );
});

test("card-based approvals such as portfolio cards never produce the generic /approve notice", async () => {
  // This suite applies a subset of migrations; take 026's exact approvals statements.
  for (const statement of (
    await readFile(new URL("../db/026_portfolio.sql", import.meta.url), "utf8")
  )
    .split("\n")
    .filter((line) => line.includes("approvals_operation_check")))
    await pg.exec(statement);
  let assistant: Assistant;
  assistant = new Assistant(
    db,
    {
      run: async (req) => {
        const run = (
          await db.query(
            "SELECT run_id FROM work_turns WHERE user_id='alice' ORDER BY created_at DESC LIMIT 1",
          )
        ).rows[0].run_id;
        for (const operation of ["portfolio_connect", "portfolio_disconnect"])
          await db.query(
            "INSERT INTO approvals(id,user_id,run_id,operation,payload) VALUES($1,'alice',$2,$3,'{}'::jsonb)",
            [randomUUID(), run, operation],
          );
        return {
          reply: "A card is waiting for your tap.",
          history: req.history,
        };
      },
    },
    tools,
  );
  const reply = await assistant.respond("alice", "Connect my IBKR");
  assert.doesNotMatch(reply, /Approval required|Delete role|\/approve/);
});

test("concurrent approval consumption deletes only once", async () => {
  const role = await save();
  const approval = (await tools.execute("alice", run(), {
    operation: "job_delete",
    id: role.id,
  })) as any;
  const results = await Promise.allSettled([
    tools.decide("alice", approval.id, true),
    tools.decide("alice", approval.id, true),
  ]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(results.filter((x) => x.status === "rejected").length, 1);
});

test("preparation enforces role/source ownership, real quotes, and explicit uncertainty", async () => {
  const role = await save();
  const base = {
    operation: "prep_save",
    id: role.id,
    topic: "Python",
    importance: "required",
    sourceQuote: "Build Python agents",
    assessment: "unknown",
    question: "Have you shipped Python agents?",
  };
  await assert.rejects(() => tools.execute("bob", run(), base));
  await assert.rejects(() =>
    tools.execute("alice", run(), {
      ...base,
      sourceQuote: "Invented requirement",
    }),
  );
  await assert.rejects(() =>
    tools.execute("alice", run(), { ...base, assessment: "gap" }),
  );
  await assert.rejects(() =>
    tools.execute("alice", run(), { ...base, question: "" }),
  );
  const first = (await tools.execute("alice", run(), base)) as any;
  const second = (await tools.execute("alice", run(), {
    ...base,
    assessment: "strength",
    evidence: "User reports building Python agents",
  })) as any;
  assert.equal(first.id, second.id);
  const source = (await tools.execute("alice", run(), {
    operation: "web_read",
    url: "https://example.com/jobs",
  })) as any;
  const other = await save("bob");
  await assert.rejects(() =>
    tools.execute("bob", run(), {
      ...base,
      id: other.id,
      sourceId: source.sourceId,
      sourceQuote: "test",
    }),
  );
  const listed = (await tools.execute("alice", run(), {
    operation: "prep_list",
    id: role.id,
  })) as any;
  assert.equal(listed.requirements.length, 1);
  assert.equal(listed.requirements[0].assessment, "strength");
});
test("unlinked preparation writes are rejected and legacy data remains readable", async () => {
  const task = {
    operation: "prep_task_save",
    topic: "RAG",
    exercise: "Build retrieval baseline",
    completionCriteria: "Report recall on 20 queries",
    priority: "high",
    status: "doing",
  };
  await assert.rejects(
    () => tools.execute("alice", run(), task),
    /require links/,
  );
  await db.query(
    "INSERT INTO preparation_tasks(id,user_id,topic,exercise,completion_criteria,priority,status) VALUES($1,'alice','legacy','Existing exercise','Existing check','high','doing')",
    [randomUUID()],
  );
  const legacy = (await tools.execute("alice", run(), {
    operation: "prep_list",
  })) as any;
  assert.equal(
    legacy.tasks.find((t: any) => t.topic === "legacy").link_count,
    0,
  );
  const bob = (await tools.execute("bob", run(), {
    operation: "prep_list",
  })) as any;
  assert.deepEqual(bob.tasks, []);
});
test("a long page is stored whole: web_read shows its first part and source_read reads the rest", async () => {
  // Before 2 December 2026 the page was cut at 24,000 characters and the remainder could
  // not be reached (journal 212).
  const page = "A".repeat(24000) + "MIDDLE_MARKER" + "B".repeat(9000) + "END";
  const long = new JobTools(db, {
    call: async () => ({
      untrusted: true,
      content: page.slice(0, 24000),
      truncated: true,
      full: page,
    }),
  });
  const first = (await long.execute("alice", run(), {
    operation: "web_read",
    url: "https://example.com/long",
  })) as any;
  assert.equal(first.content.length, 24000);
  assert.equal(first.totalCharacters, page.length);
  assert.equal(first.nextOffset, 24000);
  assert.match(first.more, /source_read/);
  assert.ok(!("full" in first));
  let rest = "";
  for (let offset: number | null = first.nextOffset; offset !== null;) {
    const part = (await long.execute("alice", run(), {
      operation: "source_read",
      id: first.sourceId,
      offset,
    })) as any;
    rest += part.content;
    offset = part.nextOffset;
  }
  assert.equal(first.content + rest, page);
  // A page that fits is returned as before, with nothing about a remainder.
  const short = (await tools.execute("alice", run(), {
    operation: "web_read",
    url: "https://example.com/short",
  })) as any;
  assert.equal(short.content, "test");
  assert.ok(!("nextOffset" in short));
  assert.ok(!("totalCharacters" in short));
});
test("the model receives a page whole, or a pointer to exactly where it stopped", async () => {
  // Journal 254: a page was cut to 24,000 characters, then to 8,000 by the projection, with
  // nextOffset from the first cut or none. This reads what the model is given, not what the
  // tool returned.
  const lines = (chars: number) => {
    let text = "";
    for (let n = 1; text.length < chars; n++)
      text += `Line ${n}: "quoted" \\ text\n`;
    return text.slice(0, chars);
  };
  const original = globalThis.fetch;
  try {
    for (const key of ["", "tavily-key"])
      for (const chars of [7000, 9000, 24000, 24001, 55000]) {
        const page = lines(chars);
        globalThis.fetch = async (url) =>
          Response.json(
            String(url).startsWith("https://r.jina.ai/")
              ? { code: 200, data: { content: page } }
              : { results: [{ raw_content: page }] },
          );
        const web = new JobTools(db, new WebTools(key));
        const seen = async (action: any) =>
          projectObservation(
            action.operation,
            await web.execute("alice", run(), action),
            "observation",
          ).result;
        const first = await seen({
          operation: "web_read",
          url: "https://example.com/page",
        });
        const stored = (
          await db.query("SELECT content FROM research_sources WHERE id=$1", [
            first.sourceId,
          ])
        ).rows[0].content;
        if (!key) assert.equal(stored, page);
        assert.equal(first.nextOffset !== undefined, stored.length > 24000);
        assert.equal(Boolean(first.truncated), stored.length > 24000);
        let read = first.content;
        for (let offset = first.nextOffset ?? null; offset !== null;) {
          assert.equal(offset, read.length);
          const part = await seen({
            operation: "source_read",
            id: first.sourceId,
            offset,
          });
          read += part.content;
          offset = part.nextOffset;
        }
        assert.equal(read, stored);
      }
  } finally {
    globalThis.fetch = original;
  }
});
test("the model receives every search result, however long they are", async () => {
  // Journal 254: 8 of 21 searches lost text, and 3 of them their last result.
  const text = (n: number) => `Result ${n}: ` + 'a "quoted" word. '.repeat(900);
  const original = globalThis.fetch;
  globalThis.fetch = async (url) =>
    Response.json(
      String(url).startsWith("https://openrouter.ai/")
        ? {
            choices: [
              {
                message: {
                  annotations: [1, 2, 3].map((n) => ({
                    type: "url_citation",
                    url_citation: {
                      url: `https://example.com/${n}`,
                      content: text(n),
                    },
                  })),
                },
              },
            ],
          }
        : {
            results: [1, 2, 3].map((n) => ({
              url: `https://example.com/${n}`,
              content: text(n),
            })),
          },
    );
  try {
    for (const web of [
      new WebTools("", "test-key", "test-model"),
      new WebTools("tavily-key"),
    ]) {
      const shown = projectObservation(
        "web_search",
        await new JobTools(db, web).execute("alice", run(), {
          operation: "web_search",
          query: "opening hours",
        }),
        "observation",
      ).result;
      assert.ok(!("truncated" in shown));
      const parsed = JSON.parse(shown.content);
      const results = parsed.results ?? parsed;
      assert.deepEqual(
        results.map((r: any) => r.content),
        [1, 2, 3].map(text),
      );
    }
  } finally {
    globalThis.fetch = original;
  }
});
test("a bot-check page is not a read: web_read says it was blocked and stores nothing", async () => {
  // Journal 219: a "verify you are human" page came back as a successful read.
  const count = async () =>
    (
      await db.query(
        "SELECT count(*)::int AS n FROM research_sources WHERE user_id='alice'",
      )
    ).rows[0].n;
  const before = await count();
  const blocked = new JobTools(db, {
    call: async () => ({
      untrusted: true,
      content:
        "Title: Just a moment...\n\nURL Source: https://example.com/news\n\nMarkdown Content:\nexample.com\nVerify you are human by completing the action below.\nexample.com needs to review the security of your connection before proceeding.",
    }),
  });
  await assert.rejects(
    blocked.execute("alice", run(), {
      operation: "web_read",
      url: "https://example.com/news",
    }),
    (error: Error) =>
      error.constructor.name === "ToolValidationError" &&
      /^Blocked: .*bot check.*nothing was read/.test(error.message),
  );
  assert.equal(await count(), before);
  // A short help page with ordinary words that a bot check also uses is still a page.
  assert.equal(
    botCheckPage(
      "Restart the phone: press and hold the side button until the logo appears, then let go.",
    ),
    false,
  );
  assert.equal(
    botCheckPage("Press & Hold to confirm you are a human (and not a bot)."),
    true,
  );
  // A long article that mentions such a phrase is still a page.
  const article = new JobTools(db, {
    call: async () => ({
      untrusted: true,
      content:
        "How sites check you are human. " +
        "Many sites ask visitors to verify you are human. ".repeat(80),
    }),
  });
  const read = (await article.execute("alice", run(), {
    operation: "web_read",
    url: "https://example.com/explainer",
  })) as any;
  assert.ok(read.sourceId);
});
