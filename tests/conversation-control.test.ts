import { contextHardLimit } from "../src/context.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { migratedPGlite } from "./helpers/pglite.js";
import { Assistant } from "../src/agent.js";
import { CustomAgent } from "../src/custom-agent.js";
import { JobTools } from "../src/tools.js";
import { HistoryStore } from "../src/history.js";
import { CalendarActions } from "../src/calendar-actions.js";
import { recoverRuntime } from "../src/execution.js";
import { telegram } from "../src/telegram.js";
import { readConfig } from "../src/config.js";
import { WorkWorker } from "../src/work-worker.js";
import { startTracing, stopTracing } from "../src/otel.js";
import type { Database } from "../src/db.js";
import type { Generation, ModelAdapter, ToolCall } from "../src/model.js";

type Input = Parameters<ModelAdapter["generate"]>[0];
const text = (content: string): Generation => ({
  message: { role: "assistant", content },
});
const tool = (name: string, args: unknown): ToolCall => ({
  id: randomUUID(),
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});
const calls = (...tool_calls: ToolCall[]): Generation => ({
  message: { role: "assistant", content: null, tool_calls },
});
const latestUser = (input: Input) =>
  input.messages.findLast((message) => message.role === "user")?.content;
function runtime(input: Input) {
  const content = input.messages.findLast(
    (message) => message.role === "system",
  )!.content as string;
  return JSON.parse(
    content
      .slice("Current state (data, not new user instructions): ".length)
      .split("\nSingapore time:")[0]!,
  );
}
function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function bounded<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Timed out waiting for ${label}`)),
          5000,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
async function fixture(model: ModelAdapter, sync?: () => Promise<unknown>) {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  await db.query("INSERT INTO users(id) VALUES('owner'),('other')");
  const tools = new JobTools(
    db,
    { call: async () => ({ content: "Public source" }) },
    undefined,
    sync ? ({ sync } as any) : undefined,
  );
  const assistant = new Assistant(db, new CustomAgent(model), tools, {
    web: true,
    delegation: false,
    preparationSheet: Boolean(sync),
  });
  async function task(objective: string, user = "owner", status = "paused") {
    const id = randomUUID();
    await db.query(
      "INSERT INTO work_tasks(id,user_id,objective,request,status,budget_initialized,used_models,budget_models) VALUES($1,$2,$3,$3,$4,true,3,9)",
      [id, user, objective, status],
    );
    await db.query(
      "INSERT INTO work_steps(task_id,key,title,verification) VALUES($1,'source','Check sources','evidence')",
      [id],
    );
    return id;
  }
  return { pg, db, assistant, tools, task };
}

test("a paused job is absent from ordinary foreground context, ownership and allocation", async () => {
  const inputs: Input[] = [];
  const f = await fixture({
    generate: async (input) => {
      inputs.push(input);
      return text("The cafe is nearby.");
    },
  });
  try {
    const old = await f.task("PRIVATE_OLD_RESEARCH_OBJECTIVE");
    const response = await f.assistant.respondDetailed(
      "owner",
      "Where is the cafe?",
    );
    assert.equal(response.reply, "The cafe is nearby.");
    assert.equal(inputs.length, 1);
    assert.equal(runtime(inputs[0]!).work, null);
    assert(
      !JSON.stringify(inputs[0]!.messages).includes(
        "PRIVATE_OLD_RESEARCH_OBJECTIVE",
      ),
    );
    const turn = (
      await f.db.query(
        "SELECT task_id,background FROM work_turns WHERE run_id=$1",
        [response.runId],
      )
    ).rows[0];
    assert.deepEqual(turn, { task_id: null, background: false });
    const run = (
      await f.db.query(
        "SELECT task_id,used_models,state FROM runtime_runs WHERE id=$1",
        [response.runId],
      )
    ).rows[0];
    assert.deepEqual(run, { task_id: null, used_models: 1, state: "stopped" });
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT status,used_models,budget_models FROM work_tasks WHERE id=$1",
          [old],
        )
      ).rows[0],
      { status: "paused", used_models: 3, budget_models: 9 },
    );
  } finally {
    await f.pg.close();
  }
});

test("a background job uses its exact history and allocation while foreground answers immediately", async () => {
  const entered = deferred<Input>();
  const release = deferred<Generation>();
  const inputs: Input[] = [];
  const f = await fixture({
    generate: async (input) => {
      inputs.push(input);
      if (runtime(input).work) {
        entered.resolve(input);
        return release.promise;
      }
      return text(
        latestUser(input) === "Remember our cafe chat"
          ? "Our recent cafe conversation."
          : "Yes, the cafe is open.",
      );
    },
  });
  let background: ReturnType<Assistant["resumeDetailed"]> | undefined;
  try {
    await f.assistant.respond("owner", "Remember our cafe chat");
    const selected = await f.task(
      "EXACT_BACKGROUND_OBJECTIVE",
      "owner",
      "queued",
    );
    const unrelated = await f.task("NEWER_UNRELATED_OBJECTIVE");
    const previous = randomUUID();
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id,task_id,state) VALUES($1,'owner',$2,'stopped')",
      [previous, selected],
    );
    const history = new HistoryStore(f.db);
    await history.append("owner", previous, 0, [
      { role: "user", content: "BACKGROUND_PRIVATE_HISTORY" },
      { role: "assistant", content: "Recorded research checkpoint." },
    ]);
    background = f.assistant.resumeDetailed("owner", selected);
    const jobInput = await bounded(entered.promise, "background model");
    assert.equal(runtime(jobInput).work.task.id, selected);
    assert(
      JSON.stringify(jobInput.messages).includes("BACKGROUND_PRIVATE_HISTORY"),
    );
    assert(
      !JSON.stringify(jobInput.messages).includes(
        "Our recent cafe conversation.",
      ),
    );
    const foreground = await bounded(
      f.assistant.respondDetailed("owner", "Is the cafe open?"),
      "foreground answer during background work",
    );
    assert.equal(foreground.reply, "Yes, the cafe is open.");
    assert.equal(jobInput.signal.aborted, false);
    const foregroundInput = inputs.find(
      (input) => latestUser(input) === "Is the cafe open?",
    )!;
    assert.equal(runtime(foregroundInput).work, null);
    assert(
      JSON.stringify(foregroundInput.messages).includes(
        "Our recent cafe conversation.",
      ),
    );
    assert(
      !JSON.stringify(foregroundInput.messages).includes(
        "BACKGROUND_PRIVATE_HISTORY",
      ),
    );
    assert.equal(
      (
        await f.db.query("SELECT task_id FROM runtime_runs WHERE id=$1", [
          foreground.runId,
        ])
      ).rows[0].task_id,
      null,
    );
    release.resolve(text("BACKGROUND_DELIVERED_RESULT"));
    const result = await bounded(background, "background completion");
    assert.equal(
      (
        await f.db.query("SELECT task_id FROM runtime_runs WHERE id=$1", [
          result.runId,
        ])
      ).rows[0].task_id,
      selected,
    );
    assert.equal(
      (
        await f.db.query("SELECT used_models FROM work_tasks WHERE id=$1", [
          selected,
        ])
      ).rows[0].used_models,
      4,
    );
    assert.equal(
      (
        await f.db.query("SELECT used_models FROM work_tasks WHERE id=$1", [
          unrelated,
        ])
      ).rows[0].used_models,
      3,
    );
    assert(
      !JSON.stringify((await history.recent("owner")).messages).includes(
        "BACKGROUND_DELIVERED_RESULT",
      ),
    );
    await f.assistant.recordDelivery("owner", result.runId!, result.reply);
    await f.assistant.recordDelivery("owner", result.runId!, result.reply);
    const conversation = await history.recent("owner");
    assert.equal(
      conversation.messages.filter(
        (message) => message.content === result.reply,
      ).length,
      1,
    );
    assert(
      !JSON.stringify(conversation.messages).includes(
        "BACKGROUND_PRIVATE_HISTORY",
      ),
    );
    const references = (
      await f.db.query(
        "SELECT id FROM conversation_messages WHERE user_id='owner' AND run_id=$1",
        [result.runId],
      )
    ).rows;
    assert.equal(references.length, 1);
    assert.equal(
      JSON.parse((await history.read("owner", references[0].id, 0)).content)
        .content,
      result.reply,
    );
  } finally {
    release.resolve(text("Cleanup background result"));
    if (background) await background;
    f.assistant.shutdown();
    await f.pg.close();
  }
});

test("new foreground input waits for the model checkpoint and retains the latest exchange in one run", async () => {
  const release = deferred<Generation>();
  let first: ReturnType<Assistant["respondDetailed"]> | undefined;
  let second: ReturnType<Assistant["respondDetailed"]> | undefined;
  const entered = deferred<Input>();
  const inputs: Input[] = [];
  const f = await fixture({
    generate: async (input) => {
      inputs.push(input);
      if (latestUser(input) === "Check the slower option") {
        entered.resolve(input);
        return release.promise;
      }
      return text(
        latestUser(input) === "What details do you need?"
          ? "Which option and date should I use?"
          : "I will use the newer option for tomorrow.",
      );
    },
  });
  try {
    await f.assistant.respond("owner", "What details do you need?");
    first = f.assistant.respondDetailed("owner", "Check the slower option");
    const active = await bounded(entered.promise, "first foreground model");
    const id = await f.assistant.recordInput(
      "owner",
      "Use the newer option tomorrow instead",
    );
    second = f.assistant.respondDetailed(
      "owner",
      "Use the newer option tomorrow instead",
      undefined,
      undefined,
      { id },
    );
    assert.equal(active.signal.aborted, false);
    release.resolve(text("Stale slower-option answer"));
    const [answered, absorbed] = await bounded(
      Promise.all([first, second]),
      "corrected foreground turn",
    );
    assert.equal(active.signal.aborted, false);
    assert.equal(absorbed.reply, "");
    assert.equal(answered.reply, "I will use the newer option for tomorrow.");
    assert.equal(
      new Set(inputs.slice(1).map((input) => input.sessionId)).size,
      1,
    );
    const next = inputs.find(
      (input) => latestUser(input) === "Use the newer option tomorrow instead",
    )!;
    const content = next.messages.map((message) => message.content);
    assert(content.includes("Which option and date should I use?"));
    assert(
      content.indexOf("Check the slower option") <
        content.indexOf("Use the newer option tomorrow instead"),
    );
    assert.equal(runtime(next).work, null);
    assert.equal(
      (
        await f.db.query("SELECT stop_reason FROM runtime_runs WHERE id=$1", [
          answered.runId,
        ])
      ).rows[0].stop_reason,
      "answer",
    );
    const records = (
      await f.db.query(
        "SELECT message,state FROM conversation_inputs WHERE message IN ($1,$2)",
        ["Check the slower option", "Use the newer option tomorrow instead"],
      )
    ).rows;
    assert.deepEqual(
      Object.fromEntries(
        records.map((record) => [record.message, record.state]),
      ),
      {
        "Check the slower option": "completed",
        "Use the newer option tomorrow instead": "completed",
      },
    );
  } finally {
    release.resolve(text("Cleanup"));
    f.assistant.shutdown();
    await bounded(
      Promise.allSettled([first, second].filter(Boolean)),
      "foreground cleanup",
    );
    await f.pg.close();
  }
});

test("a follow-up the running turn adopts is in that turn's traced input", async () => {
  const release = deferred<Generation>();
  const entered = deferred<Input>();
  const bodies: string[] = [];
  startTracing({
    endpoint: "http://collector/v1/traces",
    intervalMs: 60_000,
    fetch: (async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(String(init?.body));
      return new Response("{}", { status: 200 });
    }) as typeof fetch,
    captureContent: true,
  });
  let first: ReturnType<Assistant["respondDetailed"]> | undefined;
  let second: ReturnType<Assistant["respondDetailed"]> | undefined;
  const f = await fixture({
    generate: async (input) => {
      if (latestUser(input) === "Check the slower option") {
        entered.resolve(input);
        return release.promise;
      }
      return text("I will use the newer option for tomorrow.");
    },
  });
  try {
    first = f.assistant.respondDetailed("owner", "Check the slower option");
    await bounded(entered.promise, "first foreground model");
    const id = await f.assistant.recordInput(
      "owner",
      "Use the newer option tomorrow instead",
    );
    second = f.assistant.respondDetailed(
      "owner",
      "Use the newer option tomorrow instead",
      undefined,
      undefined,
      { id },
    );
    release.resolve(text("Stale slower-option answer"));
    const [answered] = await bounded(
      Promise.all([first, second]),
      "corrected foreground turn",
    );
    await stopTracing(1000);
    type Span = {
      name: string;
      attributes: { key: string; value: { stringValue?: string } }[];
    };
    const value = (span: Span, key: string) =>
      span.attributes.find((a) => a.key === key)?.value.stringValue;
    const root = bodies
      .flatMap(
        (body) =>
          JSON.parse(body).resourceSpans[0].scopeSpans[0].spans as Span[],
      )
      .find(
        (span) =>
          span.name === "invoke_agent chief" &&
          value(span, "chief.run_id") === answered.runId,
      )!;
    const input = JSON.parse(value(root, "gen_ai.input.messages")!) as {
      role: string;
      parts: { content: string }[];
    }[];
    assert.deepEqual(
      input.map((m) => [m.role, m.parts[0]!.content]),
      [
        ["user", "Check the slower option"],
        ["user", "Use the newer option tomorrow instead"],
      ],
    );
  } finally {
    await stopTracing(100);
    release.resolve(text("Cleanup"));
    f.assistant.shutdown();
    await bounded(
      Promise.allSettled([first, second].filter(Boolean)),
      "foreground cleanup",
    );
    await f.pg.close();
  }
});

test("new input waits for the whole step already chosen, then reaches the model after its results", async () => {
  const startedWrite = deferred();
  const finishWrite = deferred();
  let writes = 0;
  const inputs: Input[] = [];
  const later = tool("memory_set", {
    key: "chosen_earlier",
    value: "Old request",
  });
  const write = tool("sheet_sync", {});
  const f = await fixture(
    {
      generate: async (input) => {
        inputs.push(input);
        return latestUser(input) === "Save this and remember it"
          ? calls(write, later)
          : text("I received the correction after the export completed.");
      },
    },
    async () => {
      writes++;
      startedWrite.resolve();
      await finishWrite.promise;
      return {
        synced: true,
        url: "https://docs.google.com/spreadsheets/d/test",
      };
    },
  );
  let first: ReturnType<Assistant["respondDetailed"]> | undefined;
  let second: ReturnType<Assistant["respondDetailed"]> | undefined;
  try {
    first = f.assistant.respondDetailed("owner", "Save this and remember it");
    await bounded(startedWrite.promise, "dispatched write");
    const id = await f.assistant.recordInput(
      "owner",
      "Only export; do not save a preference",
    );
    second = f.assistant.respondDetailed(
      "owner",
      "Only export; do not save a preference",
      undefined,
      undefined,
      { id },
    );
    assert.equal(inputs.length, 1);
    assert.deepEqual(
      (await f.db.query("SELECT operation,state FROM runtime_calls")).rows,
      [{ operation: "sheet_sync", state: "started" }],
    );
    finishWrite.resolve();
    const [answered, absorbed] = await bounded(
      Promise.all([first, second]),
      "write completion and correction",
    );
    assert.equal(absorbed.reply, "");
    assert.equal(
      answered.reply,
      "I received the correction after the export completed.",
    );
    assert.equal(new Set(inputs.map((input) => input.sessionId)).size, 1);
    assert.equal(writes, 1);
    assert.equal((await f.db.query("SELECT key FROM memories")).rows.length, 1);
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT operation,state FROM runtime_calls WHERE run_id=$1 ORDER BY started_at",
          [answered.runId],
        )
      ).rows,
      [
        { operation: "sheet_sync", state: "success" },
        { operation: "memory_set", state: "success" },
      ],
    );
    const newInput = inputs.find(
      (input) => latestUser(input) === "Only export; do not save a preference",
    )!;
    assert(
      newInput.messages.some(
        (message) =>
          message.tool_call_id === write.id &&
          String(message.content).includes('"synced":true'),
      ),
    );
    assert(
      newInput.messages.some(
        (message) =>
          message.tool_call_id === later.id &&
          String(message.content).includes('"saved":true'),
      ),
    );
    await f.assistant.respond("owner", "Thank you");
    assert.equal(writes, 1);
  } finally {
    finishWrite.resolve();
    f.assistant.shutdown();
    await Promise.allSettled([first, second].filter(Boolean));
    await f.pg.close();
  }
});

test("/continue settles a task's provably empty draft but still refuses any other uncertainty", async () => {
  const f = await fixture({ generate: async () => text("Unused model") });
  try {
    const uncertainIn = async (task: string, operation: string) => {
      const run = randomUUID();
      await f.db.query(
        "INSERT INTO runtime_runs(id,user_id,task_id,state,stop_reason) VALUES($1,'owner',$2,'stopped','failed')",
        [run, task],
      );
      await f.db.query(
        "INSERT INTO runtime_calls(id,run_id,call_id,operation,arguments,is_write,state,started_at) VALUES($1,$2,'c',$3,'{}',true,'uncertain',now()-interval '10 minutes')",
        [randomUUID(), run, operation],
      );
      await f.db.query(
        "UPDATE work_tasks SET pause_reason='uncertain_write' WHERE id=$1",
        [task],
      );
    };
    const drafted = await f.task("Job with an empty draft");
    await uncertainIn(drafted, "calendar_draft");
    assert.deepEqual((await f.assistant.grant("owner", drafted)).rows, [
      { id: drafted },
    ]);
    const other = await f.task("Job with another uncertain write");
    await uncertainIn(other, "memory_set");
    assert.equal((await f.assistant.grant("owner", other)).rows.length, 0);
  } finally {
    f.assistant.shutdown();
    await f.pg.close();
  }
});

test("continuation and cancellation choose exact owner jobs and never guess among candidates", async () => {
  const f = await fixture({ generate: async () => text("Unused model") });
  try {
    const one = await f.task("First paused job");
    const two = await f.task("Second paused job");
    const other = await f.task("Other-owner job", "other");
    const ambiguous = await f.assistant.grant("owner");
    assert.equal((ambiguous as any).ambiguous, true);
    assert.equal(ambiguous.rows.length, 0);
    assert.equal((await f.assistant.grant("owner", other)).rows.length, 0);
    assert.deepEqual(await f.assistant.cancel("owner"), { cancelled: false });
    assert.deepEqual(await f.assistant.cancel("owner", other), {
      cancelled: false,
    });
    assert.deepEqual((await f.assistant.grant("owner", one)).rows, [
      { id: one },
    ]);
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT status,budget_models FROM work_tasks WHERE id=$1",
          [one],
        )
      ).rows[0],
      { status: "queued", budget_models: 49 },
    );
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT status,budget_models FROM work_tasks WHERE id=$1",
          [two],
        )
      ).rows[0],
      { status: "paused", budget_models: 9 },
    );
    assert.deepEqual(await f.assistant.cancel("owner", two), {
      cancelled: true,
    });
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks WHERE id=$1", [one]))
        .rows[0].status,
      "queued",
    );
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks WHERE id=$1", [other]))
        .rows[0].status,
      "paused",
    );
  } finally {
    await f.pg.close();
  }
});

test("an exact continuation ID remains usable beyond the brief job list limit", async () => {
  const f = await fixture({ generate: async () => text("Unused model") });
  try {
    const older = await f.task("Old but explicitly selected job");
    await f.db.query(
      "UPDATE work_tasks SET updated_at=now()-interval '1 year' WHERE id=$1",
      [older],
    );
    for (let index = 0; index < 50; index++)
      await f.task(`Newer unrelated ${index}`, "owner", "running");
    assert.deepEqual((await f.assistant.grant("owner", older)).rows, [
      { id: older },
    ]);
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int AS total FROM work_tasks WHERE status='running'",
        )
      ).rows[0].total,
      50,
    );
  } finally {
    await f.pg.close();
  }
});

test("a pending question retains exact sources across restart and text assent cannot create Calendar events", async () => {
  const source = randomUUID();
  let initialCalls = 0;
  let creates = 0;
  const f = await fixture({
    generate: async () => {
      initialCalls++;
      return initialCalls === 1
        ? calls(tool("source_read", { id: source }))
        : calls(
            tool("finish_turn", {
              reason: "awaiting_user",
              reply:
                "What date and time should I use for the Board review in this document?",
            }),
          );
    },
  });
  let restarted: Assistant | undefined;
  try {
    await f.task("OLDER_UNRELATED_CALENDAR_TASK");
    await f.db.query(
      "INSERT INTO research_sources(id,user_id,url,content) VALUES($1,'owner','https://example.com/board-review','Current document: Board review, main office, one hour.')",
      [source],
    );
    const question = await f.assistant.respondDetailed(
      "owner",
      "Add the Board review from this document to my calendar",
    );
    assert.match(question.reply, /What date and time/);
    const stored = (
      await f.db.query(
        "SELECT pending_reply FROM conversation_contexts WHERE user_id='owner' AND run_id=$1",
        [question.runId],
      )
    ).rows[0].pending_reply;
    assert.deepEqual(stored.sourceIds, [source]);
    assert.equal(stored.runId, question.runId);
    assert.match(stored.question, /Board review/);
    f.assistant.shutdown();
    await recoverRuntime(f.db);

    const calendar = new CalendarActions(
      f.db,
      {
        create: async () => {
          creates++;
          return {
            id: "created-event",
            url: "https://calendar.google.com/calendar/event",
          };
        },
        findCreated: async () => null,
      } as any,
      "owner",
    );
    const tools = new JobTools(
      f.db,
      { call: async () => ({}) },
      undefined,
      undefined,
      undefined,
      calendar,
    );
    const inputs: Input[] = [];
    const perRun = new Map<string, number>();
    restarted = new Assistant(
      f.db,
      new CustomAgent({
        generate: async (input) => {
          inputs.push(input);
          const attempt = (perRun.get(input.sessionId!) ?? 0) + 1;
          perRun.set(input.sessionId!, attempt);
          if (latestUser(input) === "Tomorrow at 9 for one hour")
            return attempt === 1
              ? calls(
                  tool("calendar_draft", {
                    title: "Board review",
                    start: "2026-09-14T09:00:00+08:00",
                    end: "2026-09-14T10:00:00+08:00",
                    location: "Main office",
                  }),
                )
              : calls(
                  tool("finish_turn", {
                    reason: "awaiting_approval",
                    reply:
                      "Please approve the saved Board review event using its Calendar card.",
                  }),
                );
          // Even an erroneous model call after text assent cannot reach Calendar creation.
          return attempt === 1
            ? calls(tool("calendar_create", { title: "Board review" }))
            : text("Use the exact Calendar approval card to create the event.");
        },
      }),
      tools,
      { calendar: true, delegation: false },
    );
    const draft = await restarted.respondDetailed(
      "owner",
      "Tomorrow at 9 for one hour",
    );
    assert.match(draft.reply, /approve the saved Board review/);
    const resumed = inputs[0]!;
    assert.deepEqual(runtime(resumed).conversation.pendingReply.sourceIds, [
      source,
    ]);
    assert.equal(
      runtime(resumed).conversation.pendingReply.runId,
      question.runId,
    );
    assert(
      JSON.stringify(resumed.messages).includes(
        "What date and time should I use for the Board review",
      ),
    );
    assert(
      !JSON.stringify(resumed.messages).includes(
        "OLDER_UNRELATED_CALENDAR_TASK",
      ),
    );
    const approval = (
      await f.db.query(
        "SELECT id,status,payload FROM approvals WHERE user_id='owner' AND operation='calendar_create'",
      )
    ).rows[0];
    assert.equal(approval.payload.draft.title, "Board review");
    assert.equal(approval.status, "pending");
    assert.equal(creates, 0);
    await restarted.respond("owner", "Yes, go ahead");
    assert.equal(creates, 0);
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT status,payload->>'execution' AS execution FROM approvals WHERE id=$1",
          [approval.id],
        )
      ).rows[0],
      { status: "pending", execution: "not_started" },
    );
    const rejected = (
      await f.db.query(
        "SELECT state FROM runtime_calls WHERE operation='calendar_create'",
      )
    ).rows;
    assert.deepEqual(rejected, [{ state: "failed" }]);
  } finally {
    restarted?.shutdown();
    f.assistant.shutdown();
    await f.pg.close();
  }
});

/** A task-bound step of three writes, held after the second one's journal row is written. */
async function heldStep() {
  const journalStarted = deferred();
  const releaseJournal = deferred();
  let gated = false;
  const inputs: Input[] = [];
  const step = [
    tool("work_start", {
      objective: "Save the requested preferences",
      steps: [
        {
          key: "save",
          title: "Save preference",
          verification: "action",
          expectedOperation: "memory_set",
        },
      ],
    }),
    tool("memory_set", { key: "first_choice", value: "Old instruction" }),
    tool("memory_set", { key: "second_choice", value: "Old instruction" }),
  ];
  const f = await fixture({ generate: async () => text("Unused model") });
  const db: Database = {
    query: async (sql, values) => {
      const result = await f.db.query(sql, values);
      if (
        !gated &&
        sql.startsWith("INSERT INTO runtime_calls") &&
        values?.[3] === "memory_set"
      ) {
        gated = true;
        journalStarted.resolve();
        await releaseJournal.promise;
      }
      return result;
    },
  };
  const assistant = new Assistant(
    db,
    new CustomAgent({
      generate: async (input) => {
        inputs.push(input);
        return latestUser(input) === "Save both preferences"
          ? calls(...step)
          : text("Both were saved before your message.");
      },
    }),
    // Only the turn is held; the tools keep the store with transactions.
    new JobTools(f.db, { call: async () => ({}) }),
  );
  return { f, assistant, inputs, step, journalStarted, releaseJournal };
}

test(
  "new input between journal creation and dispatch lets the step finish, then pauses its task",
  { timeout: 15000 },
  async () => {
    const h = await heldStep();
    const { f, assistant } = h;
    let first: ReturnType<Assistant["respondDetailed"]> | undefined;
    let second: ReturnType<Assistant["respondDetailed"]> | undefined;
    try {
      first = assistant.respondDetailed("owner", "Save both preferences");
      await bounded(h.journalStarted.promise, "journal before write dispatch");
      const id = await bounded(
        assistant.recordInput("owner", "What did you save?"),
        "new input while journal result is held",
      );
      second = assistant.respondDetailed(
        "owner",
        "What did you save?",
        undefined,
        undefined,
        { id },
      );
      h.releaseJournal.resolve();
      const [interrupted, answered] = await bounded(
        Promise.all([first, second]),
        "the step and the next turn",
      );
      assert.equal(interrupted.reply, "");
      assert.equal(answered.reply, "Both were saved before your message.");
      assert.deepEqual(
        (await f.db.query("SELECT key FROM memories ORDER BY key")).rows,
        [{ key: "first_choice" }, { key: "second_choice" }],
      );
      const next = h.inputs.find(
        (input) => latestUser(input) === "What did you save?",
      )!;
      for (const call of h.step.slice(1))
        assert(
          next.messages.some(
            (message) =>
              message.tool_call_id === call.id &&
              String(message.content).includes('"saved":true'),
          ),
        );
      const task = (
        await f.db.query("SELECT id,status,pause_reason FROM work_tasks")
      ).rows[0];
      assert.equal(task.status, "paused");
      assert.equal(task.pause_reason, "interrupted");
      assert.equal(runtime(next).work, null);
      assert.equal(runtime(next).conversation.interruptedJob.id, task.id);
      let resumes = 0;
      const worker = new WorkWorker(
        f.db,
        async () => {
          resumes++;
          return "Must not resume";
        },
        async () => {},
      );
      await f.db.query("UPDATE work_tasks SET next_run=now()");
      await worker.tick();
      assert.equal(resumes, 0);
    } finally {
      h.releaseJournal.resolve();
      assistant.shutdown();
      await bounded(
        Promise.allSettled([first, second].filter(Boolean)),
        "interrupted test cleanup",
      );
      await f.pg.close();
    }
  },
);

test(
  "a cancel between journal creation and dispatch prevents the write and closes its tool group",
  { timeout: 15000 },
  async () => {
    const h = await heldStep();
    const { f, assistant } = h;
    let first: ReturnType<Assistant["respondDetailed"]> | undefined;
    try {
      first = assistant.respondDetailed("owner", "Save both preferences");
      await bounded(h.journalStarted.promise, "journal before write dispatch");
      await assistant.cancel("owner");
      h.releaseJournal.resolve();
      const cancelled = await bounded(first, "cancelled turn");
      assert.equal(cancelled.reason, "cancelled");
      assert.equal(
        (await f.db.query("SELECT key FROM memories")).rows.length,
        0,
      );
      assert.equal(
        (
          await f.db.query(
            "SELECT id FROM tool_receipts WHERE operation='memory_set'",
          )
        ).rows.length,
        0,
      );
      const journal = (
        await f.db.query(
          "SELECT state,result FROM runtime_calls WHERE run_id=$1 AND operation='memory_set'",
          [cancelled.runId],
        )
      ).rows;
      assert.equal(journal.length, 1);
      assert.equal(journal[0].state, "interrupted");
      assert.equal(journal[0].result.code, "NOT_DISPATCHED");
      const messages = (
        await f.db.query(
          "SELECT c.payload FROM run_messages e JOIN message_contents c USING(user_id,hash) WHERE e.user_id='owner' AND e.run_id=$1 ORDER BY e.ordinal",
          [cancelled.runId],
        )
      ).rows.map((row) => row.payload);
      for (const call of h.step.slice(1)) {
        const results = messages.filter(
          (message) =>
            message.role === "tool" && message.tool_call_id === call.id,
        );
        assert.equal(results.length, 1);
        assert.equal(JSON.parse(results[0].content).code, "NOT_DISPATCHED");
      }
    } finally {
      h.releaseJournal.resolve();
      assistant.shutdown();
      await bounded(
        Promise.allSettled([first].filter(Boolean)),
        "cancelled test cleanup",
      );
      await f.pg.close();
    }
  },
);

/**
 * A coordinator step that starts one web agent. The agent's `reportAt`-th model call reports;
 * the earlier ones each search. The owner's second message arrives during the coordinator's
 * first model call, or during the agent's first search.
 */
async function agentStep(arrives: "before" | "during", reportAt: number) {
  const entered = deferred();
  const release = deferred();
  const hold = async () => {
    entered.resolve();
    await release.promise;
  };
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  let coordinator = 0;
  let agent = 0;
  let searches = 0;
  let next: Input | undefined;
  const assistant = new Assistant(
    db,
    new CustomAgent({
      generate: async (input) => {
        if (input.tools.some((t) => t.name === "agent_report"))
          return ++agent >= reportAt
            ? calls(
                tool("agent_report", {
                  status: "complete",
                  summary: "The library closes at 5pm.",
                  findings: [],
                  refs: [],
                }),
              )
            : calls(
                tool("web_search", { query: `library hours ${agent}` }),
                tool("web_search", { query: `library address ${agent}` }),
              );
        if (!coordinator++) {
          if (arrives === "before") await hold();
          return calls(
            tool("agent_run", {
              type: "web",
              objective: "When does the library close?",
            }),
          );
        }
        next = input;
        return text("Both answered.");
      },
    }),
    new JobTools(db, {
      call: async () => {
        if (!searches++ && arrives === "during") await hold();
        return { content: "Closes at 5pm" };
      },
    }),
    { web: true },
  );
  try {
    const first = assistant.respondDetailed("owner", "When does it close?");
    await bounded(entered.promise, "the held call");
    const id = await assistant.recordInput("owner", "And what day is it?");
    const second = assistant.respondDetailed(
      "owner",
      "And what day is it?",
      undefined,
      undefined,
      { id },
    );
    release.resolve();
    const [answered] = await bounded(Promise.all([first, second]), "the turn");
    assert.equal(answered.reply, "Both answered.");
    assert.equal(latestUser(next!), "And what day is it?");
    const { result } = JSON.parse(
      String(next!.messages.findLast((m) => m.role === "tool")!.content),
    );
    return { result, agent, searches };
  } finally {
    release.resolve();
    assistant.shutdown();
    await pg.close();
  }
}

for (const arrives of ["before", "during"] as const)
  test(`an agent finishes one step, then yields, when a message arrives ${arrives} its run`, async () => {
    const { result, agent, searches } = await agentStep(arrives, 5);
    assert.equal(result.stopReason, "interrupted");
    // One model call and both of its searches; no second step.
    assert.equal(agent, 1);
    assert.equal(searches, 2);
    assert.equal(result.observations.length, 2);
  });

test("an agent whose step under way is its report still delivers it", async () => {
  const { result, agent } = await agentStep("before", 1);
  assert.equal(agent, 1);
  assert.equal(result.status, "complete");
  assert.equal(result.summary, "The library closes at 5pm.");
});

test("mixed-case Telegram controls preserve their command and exact task target", async () => {
  let modelCalls = 0;
  const f = await fixture({
    generate: async () => {
      modelCalls++;
      return text("Must not reach the model");
    },
  });
  const replies: string[] = [];
  try {
    await f.db.query("INSERT INTO users(id) VALUES('123')");
    const selected = await f.task("Selected paused job", "123");
    const other = await f.task("Separate paused job", "123");
    const bot = telegram(
      readConfig({
        DATABASE_URL: "postgres://x:x@localhost/x",
        TELEGRAM_BOT_TOKEN: "123:long-test-token",
        TELEGRAM_ALLOWED_USER_IDS: "123",
      }),
      f.assistant,
      f.db,
    );
    bot.api.config.use(async (_previous, method, payload) => {
      if (method === "getMe")
        return {
          ok: true,
          result: {
            id: 999,
            is_bot: true,
            first_name: "Test",
            username: "test_bot",
          },
        };
      if (method === "sendMessage") replies.push((payload as any).text);
      return { ok: true, result: true } as any;
    });
    await bot.init();
    let updateId = 20000;
    const send = (message: string) =>
      bot.handleUpdate({
        update_id: ++updateId,
        message: {
          message_id: updateId,
          date: 0,
          chat: { id: 123, type: "private" },
          from: { id: 123, is_bot: false, first_name: "Test" },
          text: message,
        },
      } as any);
    await send(`/Status ${selected}`);
    assert(replies.at(-1)!.includes("Selected paused job"));
    assert.equal(
      (
        await f.db.query("SELECT status FROM work_tasks WHERE id=$1", [
          selected,
        ])
      ).rows[0].status,
      "paused",
    );
    await send(`/Continue ${selected}`);
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT status,budget_models FROM work_tasks WHERE id=$1",
          [selected],
        )
      ).rows[0],
      { status: "queued", budget_models: 49 },
    );
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks WHERE id=$1", [other]))
        .rows[0].status,
      "paused",
    );
    await send(`/CaNcEl ${selected}`);
    assert.equal(
      (
        await f.db.query("SELECT status FROM work_tasks WHERE id=$1", [
          selected,
        ])
      ).rows[0].status,
      "cancelled",
    );
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks WHERE id=$1", [other]))
        .rows[0].status,
      "paused",
    );
    await send(`/WoRkCaNcEl ${other}`);
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks WHERE id=$1", [other]))
        .rows[0].status,
      "cancelled",
    );
    assert.equal(modelCalls, 0);
    assert.equal(
      (await f.db.query("SELECT id FROM conversation_inputs")).rows.length,
      0,
    );
  } finally {
    await f.pg.close();
  }
});

test("large stored reasoning cannot erase the latest target and clarification before a short reply", async () => {
  const inputs: Input[] = [];
  const f = await fixture({
    generate: async (input) => {
      inputs.push(input);
      return text("I will use tomorrow at 9 for the original Board review.");
    },
  });
  try {
    const previous = randomUUID();
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id,state) VALUES($1,'owner','stopped')",
      [previous],
    );
    const user = {
      role: "user" as const,
      content:
        "Use the current Board review document, exact target BR-792, to draft the calendar event.",
    };
    const question = {
      role: "assistant" as const,
      content: "What date and time should I use for Board review BR-792?",
      reasoning_details: [{ type: "reasoning.text", text: "r".repeat(100001) }],
    };
    const history = new HistoryStore(f.db);
    await history.append("owner", previous, 0, [user, question]);
    await history.appendConversation("owner", previous, [user, question]);
    const reply = await f.assistant.respondDetailed("owner", "Tomorrow at 9");
    assert.equal(
      reply.reply,
      "I will use tomorrow at 9 for the original Board review.",
    );
    assert.equal(inputs.length, 1);
    const messages = inputs[0]!.messages;
    assert(
      messages.some(
        (message) =>
          message.role === "user" &&
          // Dated, because it is an earlier message (journal 253).
          String(message.content).endsWith(`]\n${user.content}`),
      ),
    );
    assert(
      messages.some(
        (message) =>
          message.role === "assistant" && message.content === question.content,
      ),
    );
    assert(
      messages.some(
        (message) =>
          message.role === "user" && message.content === "Tomorrow at 9",
      ),
    );
    assert(
      messages.every((message) => !Object.hasOwn(message, "reasoning_details")),
    );
    for (const table of ["run_messages", "conversation_messages"]) {
      const original = (
        await f.db.query(
          `SELECT c.payload FROM ${table} e JOIN message_contents c USING(user_id,hash) WHERE e.user_id='owner' AND e.run_id=$1 AND c.payload->>'role'='assistant'`,
          [previous],
        )
      ).rows[0].payload;
      assert.deepEqual(original, question);
    }
  } finally {
    await f.pg.close();
  }
});

test("inputs queued before a foreground controller starts are consumed together once", async () => {
  const seen: Input[] = [];
  const f = await fixture({
    generate: async (input) => {
      seen.push(input);
      return text("I will use the correction.");
    },
  });
  try {
    const first = await f.assistant.recordInput("owner", "Use the early time");
    const second = await f.assistant.recordInput("owner", "Actually use 9am");
    const old = await f.assistant.respondDetailed(
      "owner",
      "Use the early time",
      undefined,
      undefined,
      { id: first },
    );
    assert.equal(old.reply, "I will use the correction.");
    assert.equal(seen.length, 1);
    const absorbed = await f.assistant.respondDetailed(
      "owner",
      "Actually use 9am",
      undefined,
      undefined,
      { id: second },
    );
    assert.equal(absorbed.reply, "");
    assert.equal(seen.length, 1);
    assert.equal(latestUser(seen[0]!), "Actually use 9am");
    assert.ok(
      seen[0]!.messages.some(
        (m) => m.role === "user" && m.content === "Use the early time",
      ),
    );
    assert.equal(
      (
        await f.db.query("SELECT state FROM conversation_inputs WHERE id=$1", [
          first,
        ])
      ).rows[0].state,
      "completed",
    );
  } finally {
    await f.pg.close();
  }
});

test("an oversized historical job exchange pauses instead of endlessly requeueing without budget use", async () => {
  const f = await fixture({
    generate: async () => {
      throw new Error("Model must not be called");
    },
  });
  try {
    const taskId = await f.task("Oversized old job");
    const run = randomUUID();
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id,task_id,state) VALUES($1,'owner',$2,'stopped')",
      [run, taskId],
    );
    await new HistoryStore(f.db).append("owner", run, 0, [
      { role: "user", content: "huge" },
      { role: "assistant", content: "x".repeat(contextHardLimit + 10000) },
    ]);
    await f.db.query(
      "UPDATE work_tasks SET status='queued',next_run=now() WHERE id=$1",
      [taskId],
    );
    let deliveries = 0;
    const worker = new WorkWorker(
      f.db,
      (user, id) => f.assistant.resumeDetailed(user, id),
      async () => {
        deliveries++;
      },
    );
    await worker.tick();
    await f.db.query("UPDATE work_tasks SET next_run=now() WHERE id=$1", [
      taskId,
    ]);
    await worker.tick();
    assert.equal(deliveries, 1);
    const task = (
      await f.db.query(
        "SELECT status,pause_reason FROM work_tasks WHERE id=$1",
        [taskId],
      )
    ).rows[0];
    assert.deepEqual(task, { status: "paused", pause_reason: "context_limit" });
  } finally {
    await f.pg.close();
  }
});
