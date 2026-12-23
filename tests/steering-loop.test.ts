import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { migratedPGlite } from "./helpers/pglite.js";
import { CustomAgent } from "../src/custom-agent.js";
import {
  Execution,
  Stop,
  runsTogether,
  type StopReason,
} from "../src/execution.js";
import { NotDispatchedError, ToolValidationError } from "../src/tool-errors.js";
import type { AgentRequest } from "../src/protocol.js";
import type { Message, ModelAdapter } from "../src/model.js";
import type { Database } from "../src/db.js";
import { runResearchSpecialist } from "../src/research.js";
import { researchReport } from "../src/research-schema.js";
import { HistoryStore } from "../src/history.js";

const text = (content: string) => ({
  message: { role: "assistant" as const, content },
});
const calls = (
  operations: Array<[string, unknown]>,
  content: string | null = null,
) => ({
  message: {
    role: "assistant" as const,
    content,
    tool_calls: operations.map(([name, args]) => ({
      id: randomUUID(),
      type: "function" as const,
      function: { name, arguments: JSON.stringify(args) },
    })),
  },
});
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { resolve, promise };
}
function fixture(model: ModelAdapter) {
  const controller = new AbortController();
  const pending: Array<{ id: string; message: string }> = [];
  const checkpoints: Message[][] = [];
  const records: Array<{
    operation: string;
    result?: unknown;
    state?: string;
  }> = [];
  const progress: string[] = [];
  const dispatched: unknown[] = [];
  const finished: StopReason[] = [];
  const execution = {
    user: "owner",
    run: randomUUID(),
    db: {
      query: async (sql?: string, values?: unknown[]) => ({
        rows: sql?.includes("WITH selected_messages AS")
          ? [{ saved: (values?.[2] as number[]).length }]
          : [],
      }),
    },
    checkpoint: async (messages: Message[]) => {
      const prior = checkpoints.at(-1) ?? [];
      assert.deepEqual(messages.slice(0, prior.length), prior);
      checkpoints.push(structuredClone(messages));
    },
    consume: async () => 900000,
    trace: async () => {},
    elapsed: async () => {},
    attach: async () => {},
    beginCall: async (_id: string, operation: string) => {
      records.push({ operation });
      return String(records.length - 1);
    },
    endCall: async (id: string, result: unknown, state = "success") => {
      Object.assign(records[Number(id)]!, { result, state });
    },
    finish: async (reason: StopReason) => {
      finished.push(reason);
    },
  };
  const req: AgentRequest = {
    runId: execution.run,
    capability: "",
    message: "Original request",
    history: [],
    memories: [],
    runtime: {
      context: "",
      tools: ["memory_list", "memory_set", "item_list"].map((name) => ({
        name,
        description: name,
        parameters: { type: "object", properties: {} },
      })),
    },
    execution: execution as unknown as Execution,
    signal: controller.signal,
    shouldYield: () => pending.length > 0,
    steer: async () => pending.splice(0),
    execute: async (input) => {
      dispatched.push(input);
      return { saved: true };
    },
    progress: async (message) => {
      progress.push(message);
    },
  };
  const enqueue = (...messages: string[]) => {
    pending.push(...messages.map((message) => ({ id: randomUUID(), message })));
  };
  return {
    req,
    execution,
    controller,
    checkpoints,
    records,
    progress,
    dispatched,
    finished,
    enqueue,
    run: () => new CustomAgent(model).run(req),
  };
}

test("input that arrives during a model call lets the calls it chose run, but not its reply, in the same run", async () => {
  const started = gate();
  const release = gate();
  let modelCalls = 0;
  let firstSignal: AbortSignal | undefined;
  const sessions: string[] = [];
  const stale = calls(
    [
      ["memory_set", { key: "style", value: "long" }],
      ["finish_turn", { reply: "Old answer", reason: "answer" }],
    ],
    "Stale progress",
  );
  const f = fixture({
    generate: async (input) => {
      sessions.push(input.sessionId!);
      if (++modelCalls === 1) {
        firstSignal = input.signal;
        started.resolve();
        await release.promise;
        assert.equal(input.signal.aborted, false);
        return stale;
      }
      assert.deepEqual(
        input.messages.filter((m) => m.role === "user").map((m) => m.content),
        ["Original request", "First correction", "Second correction"],
      );
      const [saved, unsent] = stale.message.tool_calls.map((call) =>
        JSON.parse(
          String(
            input.messages.find((m) => m.tool_call_id === call.id)!.content,
          ),
        ),
      );
      assert.equal(saved.result.saved, true);
      assert.equal(unsent.code, "NOT_DISPATCHED");
      assert.match(unsent.error, /has not seen it/);
      return text("Updated answer");
    },
  });
  const run = f.run();
  await started.promise;
  f.enqueue("First correction", "Second correction");
  assert.equal(firstSignal!.aborted, false);
  release.resolve();
  const result = await run;
  assert.equal(result.reply, "Updated answer");
  assert.equal(result.stopReason, "answer");
  assert.deepEqual(sessions, [f.req.runId, f.req.runId]);
  assert.deepEqual(f.progress, []);
  assert.equal(f.dispatched.length, 1);
  assert.deepEqual(
    f.records.map((r) => r.state),
    ["success", "interrupted"],
  );
  assert.deepEqual(f.finished, ["answer"]);
  assert.deepEqual((result.history as Message[])[1], stale.message);
});

test("input that arrives during a call lets the rest of the step run, and follows its results", async () => {
  const started = gate();
  const release = gate();
  let count = 0;
  const response = calls([
    ["memory_set", { key: "style", value: "short" }],
    ["memory_set", { key: "timezone", value: "UTC" }],
  ]);
  const f = fixture({
    generate: async (input) => {
      if (!count++) return response;
      const last = input.messages.slice(-4);
      assert.deepEqual(
        last.filter((m) => m.role !== "system").map((m) => m.role),
        ["tool", "tool", "user"],
      );
      for (const m of last.filter((m) => m.role === "tool"))
        assert.equal(JSON.parse(String(m.content)).result.saved, true);
      return text("Both saved; the correction is understood.");
    },
  });
  f.req.execute = async (input) => {
    f.dispatched.push(input);
    started.resolve();
    await release.promise;
    return { saved: true };
  };
  const run = f.run();
  await started.promise;
  f.enqueue("Keep my existing timezone");
  release.resolve();
  const result = await run;
  assert.equal(result.stopReason, "answer");
  assert.equal(f.dispatched.length, 2);
  assert.deepEqual(
    f.records.map((r) => r.state),
    ["success", "success"],
  );
});

test("new input during journal creation does not stop the call", async () => {
  let count = 0;
  const f = fixture({
    generate: async () =>
      !count++
        ? calls([["memory_set", { key: "style", value: "long" }]])
        : text("Correction applied"),
  });
  const beginCall = f.execution.beginCall;
  f.execution.beginCall = async (...args) => {
    const id = await beginCall(...args);
    f.enqueue("Make it concise");
    return id;
  };
  assert.equal((await f.run()).reply, "Correction applied");
  assert.equal(f.records[0]!.state, "success");
  assert.equal(f.dispatched.length, 1);
});

test("a call refused for newer input is recorded as not run, and the input is absorbed", async () => {
  let count = 0;
  const f = fixture({
    generate: async () =>
      !count++
        ? calls([
            ["memory_set", { key: "style", value: "long" }],
            ["item_list", {}],
          ])
        : text("Updated after authorization checkpoint"),
  });
  f.req.execute = async () => {
    f.enqueue("Changed request");
    throw new NotDispatchedError("interrupted");
  };
  const result = await f.run();
  assert.equal(result.reply, "Updated after authorization checkpoint");
  const results = (result.history as Message[]).filter(
    (m) => m.role === "tool",
  );
  assert.equal(results.length, 2);
  assert.ok(
    results.every((m) => JSON.parse(m.content!).code === "NOT_DISPATCHED"),
  );
  assert.equal(f.records[0]!.state, "interrupted");
});

test("suppressed plain final replies stay in the run journal with projection indices", async () => {
  let count = 0;
  const f = fixture({
    generate: async (input) => {
      if (!count++) {
        f.enqueue("Use the revised question");
        return text("Undelivered old reply");
      }
      assert.doesNotMatch(
        JSON.stringify(input.messages),
        /Undelivered old reply/,
      );
      return text("Delivered new reply");
    },
  });
  const result = await f.run();
  assert.equal(result.reply, "Delivered new reply");
  assert.deepEqual(result.undeliveredMessageIndices, [1]);
  assert.equal((result.history[1] as Message).content, "Undelivered old reply");
  assert.ok(
    f.checkpoints.some(
      (messages) => messages[1]?.content === "Undelivered old reply",
    ),
  );
});

test("new input during final answer checkpoint suppresses both reply and saved-detail marker", async () => {
  let count = 0;
  const f = fixture({
    generate: async () =>
      !count++
        ? calls([
            [
              "finish_turn",
              {
                reply: "Stale detailed reply",
                reason: "answer",
                sections: [{ title: "Details", body: "Old details" }],
              },
            ],
          ])
        : text("Fresh reply"),
  });
  const checkpoint = f.execution.checkpoint;
  let queued = false;
  f.execution.checkpoint = async (messages) => {
    await checkpoint(messages);
    if (!queued && messages.some((m) => m.content === "Stale detailed reply")) {
      queued = true;
      f.enqueue("Change the scope");
    }
  };
  const result = await f.run();
  assert.equal(result.reply, "Fresh reply");
  assert.equal(result.sections, undefined);
  assert.deepEqual(result.undeliveredMessageIndices, [3, 4]);
});

test("explicit cancellation still aborts the active model and never invokes steering", async () => {
  const started = gate();
  const f = fixture({
    generate: async (input) => {
      started.resolve();
      return new Promise((_, reject) => {
        input.signal.addEventListener(
          "abort",
          () => reject(new Error("aborted")),
          { once: true },
        );
      });
    },
  });
  f.req.steer = async () => {
    assert.fail("Cancellation must not consume ordinary input");
  };
  const run = f.run();
  await started.promise;
  f.controller.abort();
  const result = await run;
  assert.equal(result.stopReason, "cancelled");
  assert.deepEqual(f.dispatched, []);
});

test("a run with no steering drain finishes its step, then stops as interrupted", async () => {
  const f = fixture({
    generate: async () => {
      f.enqueue("New parent instruction");
      return calls([["memory_list", {}]]);
    },
  });
  delete f.req.steer;
  const result = await f.run();
  assert.equal(result.stopReason, "interrupted");
  assert.equal(result.reply, "");
  assert.equal(f.dispatched.length, 1);
});

test("a task-bound steering handoff finishes the step without consuming its new input", async () => {
  const f = fixture({
    generate: async () => {
      f.enqueue("New foreground task");
      return calls([["memory_list", {}]]);
    },
  });
  f.req.steer = async () => {
    throw new Stop("interrupted");
  };
  const result = await f.run();
  assert.equal(result.stopReason, "interrupted");
  assert.deepEqual(
    (result.history as Message[])
      .filter((m) => m.role === "user")
      .map((m) => m.content),
    ["Original request"],
  );
  assert.equal(f.dispatched.length, 1);
});

test("research yields after a completed read and returns the exact owner-scoped source reference", async () => {
  const pg = await migratedPGlite([
    "001_initial",
    "002_preparation",
    "003_skills",
    "004_daily",
    "005_work",
    "006_runtime",
    "008_costs",
    "012_message_storage",
    "013_conversation_control",
    "014_checkpoint_steering",
  ]);
  const db = pg as unknown as Database;
  const signal = new AbortController().signal;
  const parent = new Execution(db, "owner", randomUUID(), signal);
  const sourceId = randomUUID();
  let pending = false;
  try {
    await db.query("INSERT INTO users(id) VALUES('owner')");
    await parent.start();
    await db.query(
      "INSERT INTO research_sources(id,user_id,url,content) VALUES($1,'owner','https://example.com/platform','Supports Linux')",
      [sourceId],
    );
    let modelCalls = 0;
    const agent = new CustomAgent({
      generate: async (input) => {
        modelCalls++;
        assert.equal(input.signal.aborted, false);
        return calls([["web_read", { url: "https://example.com/platform" }]]);
      },
    });
    const result = await runResearchSpecialist(
      {
        runId: parent.run,
        capability: "",
        message: "Read the platform",
        history: [],
        memories: [],
        execution: parent,
        signal,
        shouldYield: () => pending,
        runtime: {
          context: "",
          tools: [
            {
              name: "web_read",
              description: "Read",
              parameters: { type: "object" },
            },
          ],
        },
        executeResearch: async () => {
          pending = true;
          return {
            sourceId,
            content: "Supports Linux",
            url: "https://example.com/platform",
          };
        },
      },
      (req) => agent.run(req),
      {
        a: { objective: "Read the platform", context: "" },
        targets: [{ targetId: "https://example.com/platform" }],
        profile: {
          role: "job_alignment",
          instructions: "Read-only research specialist.",
          reportSchema: researchReport,
          reportName: "research_report",
          reads: new Set(["web_read"]),
          limits: { ms: 900000, models: 10, tools: 20 },
          metadata: {},
          validate: async () => {},
        },
      },
    );
    assert.equal(result.status, "incomplete");
    assert.equal(result.stopReason, "interrupted");
    assert.equal(modelCalls, 1);
    assert.equal(result.observedSources?.length, 1);
    assert.equal(result.observedSources?.[0].sourceId, sourceId);
    assert.equal(
      result.observedSources?.[0].url,
      "https://example.com/platform",
    );
    const rows = (
      await db.query(
        "SELECT id,operation,state FROM runtime_calls WHERE run_id=$1",
        [result.childRunId],
      )
    ).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].state, "success");
    assert.equal(rows[0].id, result.observedSources?.[0].observationId);
    const history = (
      await new HistoryStore(db).recent("owner", result.childRunId)
    ).messages;
    assert.equal(history.filter((m) => m.role === "tool").length, 1);
  } finally {
    await pg.close();
  }
});

test("input arriving during final approval lookup is handled before finalizing the run", async () => {
  let count = 0;
  const f = fixture({
    generate: async () =>
      text(!count++ ? "Old lookup reply" : "Updated lookup reply"),
  });
  const query = f.execution.db.query;
  let queued = false;
  f.execution.db.query = async (...args) => {
    if (!queued) {
      queued = true;
      f.enqueue("Update while checking approvals");
    }
    return query(...args);
  };
  const result = await f.run();
  assert.equal(result.reply, "Updated lookup reply");
  assert.deepEqual(result.undeliveredMessageIndices, [1]);
  assert.deepEqual(f.finished, ["answer"]);
});

test("steered runtime tools and images are refreshed before the next model call", async () => {
  let count = 0;
  const f = fixture({
    generate: async (input) => {
      if (!count++) {
        f.enqueue("Use the new attachment too");
        return text("Old attachment answer");
      }
      assert.ok(input.tools.some((tool) => tool.name === "source_read"));
      assert.equal(f.req.images?.length, 2);
      assert.equal(f.req.images?.[0]?.id, "old");
      assert.equal(f.req.images?.[1]?.id, "new");
      assert.match(JSON.stringify(input.messages), /refreshed context/);
      return text("Both attachments remain available");
    },
  });
  f.req.images = [
    {
      id: "old",
      name: "old.png",
      mimeType: "image/png",
      bytes: 3,
      data: "YWJj",
    },
  ];
  const drain = f.req.steer!;
  f.req.steer = async () => {
    const inputs = await drain();
    f.req.runtime = {
      context: "refreshed context",
      tools: [
        {
          name: "source_read",
          description: "Read source",
          parameters: { type: "object" },
        },
      ],
    };
    f.req.images!.push({
      id: "new",
      name: "new.png",
      mimeType: "image/png",
      bytes: 3,
      data: "ZGVm",
    });
    return inputs;
  };
  assert.equal((await f.run()).reply, "Both attachments remain available");
});

test("waiting for prepared input does not spend active model or tool time", async (t) => {
  for (const boundary of [
    "before-model",
    "model-failure",
    "tool-rejection",
  ] as const) {
    let now = 0;
    const dateNow = t.mock.method(Date, "now", () => now);
    let generations = 0;
    let interrupted = false;
    const elapsed: number[] = [];
    const f = fixture({
      generate: async () => {
        generations++;
        if (!interrupted && boundary === "model-failure") {
          interrupted = true;
          now += 11;
          f.enqueue("Waiting for transcription");
          throw new TypeError("Transient model failure");
        }
        if (!interrupted && boundary === "tool-rejection")
          return calls([["memory_list", {}]]);
        return text("Prepared input handled");
      },
    });
    const trace = f.execution.trace;
    f.execution.trace = async (...args) => {
      await trace(...args);
      if (!interrupted && boundary === "before-model") {
        interrupted = true;
        now += 7;
        f.enqueue("Waiting for PDF preparation");
      }
    };
    f.req.execute = async () => {
      interrupted = true;
      now += 13;
      f.enqueue("Waiting for image preparation");
      throw new NotDispatchedError("interrupted");
    };
    const drain = f.req.steer!;
    f.req.steer = async () => {
      now += 5000;
      return drain();
    };
    f.execution.elapsed = async (milliseconds: number) => {
      elapsed.push(milliseconds);
    };
    try {
      const result = await f.run();
      assert.equal(result.reply, "Prepared input handled");
      assert.equal(
        elapsed.reduce((sum, milliseconds) => sum + milliseconds, 0),
        boundary === "before-model"
          ? 7
          : boundary === "model-failure"
            ? 11
            : 13,
      );
      assert.equal(generations, boundary === "before-model" ? 1 : 2);
    } finally {
      dateNow.mock.restore();
    }
  }
});
test("new owner input lets an identical refused call run again", async () => {
  // The identical-call cap survives successful reads, but not the owner's next message.
  const bad = ["memory_set", { key: "style", value: "long" }] as [
    string,
    unknown,
  ];
  let modelCalls = 0;
  const f = fixture({
    generate: async () => {
      modelCalls++;
      if (modelCalls === 2) f.enqueue("Yes, try that again");
      if (modelCalls <= 3) return calls([bad]);
      return text("Done");
    },
  });
  f.req.execute = async (input) => {
    f.dispatched.push(input);
    throw new ToolValidationError("Synthetic refusal");
  };
  await f.run();
  const codes = f.records
    .filter((r) => r.operation === "memory_set" && r.state !== "skipped")
    .map((r) => (r.result as any)?.error?.code);
  // Two refusals, then the steered retry is dispatched instead of refused.
  assert.deepEqual(codes, [
    "VALIDATION_FAILED",
    "VALIDATION_FAILED",
    "VALIDATION_FAILED",
  ]);
  assert.equal(f.dispatched.length, 3);
});

test("text beside a lone finish_turn is not also sent as progress", async () => {
  let modelCalls = 0;
  const f = fixture({
    generate: async () => {
      modelCalls++;
      return calls(
        [
          [
            "finish_turn",
            { reply: "What time is dinner?", reason: "awaiting_user" },
          ],
        ],
        "What time is dinner?",
      );
    },
  });
  const result = await f.run();
  assert.equal(result.reply, "What time is dinner?");
  assert.equal(modelCalls, 1);
  assert.deepEqual(f.progress, []);
});

test("text beside working calls is still sent as progress", async () => {
  let modelCalls = 0;
  const f = fixture({
    generate: async () =>
      ++modelCalls === 1
        ? calls([["memory_list", {}]], "Checking your saved notes.")
        : calls([["finish_turn", { reply: "Done.", reason: "answer" }]]),
  });
  assert.equal((await f.run()).reply, "Done.");
  assert.deepEqual(f.progress, ["Checking your saved notes."]);
});

test("text repeating the reply is not sent as progress beside a working call either", async () => {
  const f = fixture({
    generate: async () =>
      calls(
        [
          ["memory_list", {}],
          ["finish_turn", { reply: "Dinner is at 7.", reason: "answer" }],
        ],
        "Dinner is at 7.",
      ),
  });
  assert.equal((await f.run()).reply, "Dinner is at 7.");
  assert.deepEqual(f.progress, []);
});

test("text that differs from a lone finish_turn reply is still sent", async () => {
  const f = fixture({
    generate: async () =>
      calls(
        [
          [
            "finish_turn",
            { reply: "See my question above.", reason: "awaiting_user" },
          ],
        ],
        "What time is dinner, and where?",
      ),
  });
  assert.equal((await f.run()).reply, "See my question above.");
  assert.deepEqual(f.progress, ["What time is dinner, and where?"]);
});

test("only the finish_turn that will be delivered can hide progress text", async () => {
  // Devin on PR 315: an earlier or invalid finish_turn matched while another reply was sent.
  const twoFinishes = fixture({
    generate: async () =>
      calls(
        [
          ["finish_turn", { reply: "What time?", reason: "answer" }],
          [
            "finish_turn",
            { reply: "Please send the address.", reason: "awaiting_user" },
          ],
        ],
        "What time?",
      ),
  });
  await twoFinishes.run();
  assert.deepEqual(twoFinishes.progress, ["What time?"]);
  let calls2 = 0;
  const invalid = fixture({
    generate: async () =>
      ++calls2 === 1
        ? calls(
            [["finish_turn", { reply: "What time?", reason: "not-a-reason" }]],
            "What time?",
          )
        : calls([["finish_turn", { reply: "Noted.", reason: "answer" }]]),
  });
  assert.equal((await invalid.run()).reply, "Noted.");
  assert.deepEqual(invalid.progress, ["What time?"]);
});

const operation = (input: unknown) =>
  (input as { operation: string }).operation;
const toolResults = (history: unknown[]) =>
  (history as Message[]).filter((m) => m.role === "tool");

test("reads requested in one step run together, and their results keep the requested order", async () => {
  let count = 0;
  const step = calls([
    ["memory_list", {}],
    ["item_list", {}],
    ["memory_list", {}],
  ]);
  const f = fixture({
    generate: async () => (!count++ ? step : text("Done")),
  });
  const charged: number[] = [];
  f.execution.elapsed = async (...args: unknown[]) => {
    charged.push(args[0] as number);
  };
  const all = gate();
  let running = 0;
  f.req.execute = async (input) => {
    const n = ++running;
    // No call can finish before the last one has started.
    if (n === 3) all.resolve();
    await all.promise;
    // They finish in reverse, and the one in the middle fails.
    await new Promise((r) => setTimeout(r, (3 - n) * 20));
    if (operation(input) === "item_list") throw new Error("no list");
    return { n };
  };
  const result = await f.run();
  assert.equal(result.reply, "Done");
  const results = toolResults(result.history);
  assert.deepEqual(
    results.map((m) => m.tool_call_id),
    step.message.tool_calls.map((c) => c.id),
  );
  const parsed = results.map((m) => JSON.parse(String(m.content)));
  assert.equal(parsed[0].result.n, 1);
  assert.equal(parsed[1].error.code, "TOOL_FAILED");
  assert.equal(parsed[2].result.n, 3);
  assert.deepEqual(
    f.records.map((r) => r.state),
    ["success", "failed", "success"],
  );
  // Two model calls and one step of tools: the shared time is charged once.
  assert.equal(charged.length, 3);
});

test("a step with a write in it runs one call at a time, in order", async () => {
  let count = 0;
  const f = fixture({
    generate: async () =>
      !count++
        ? calls([
            ["memory_list", {}],
            ["memory_set", { key: "style", value: "short" }],
            ["item_list", {}],
          ])
        : text("Done"),
  });
  const log: string[] = [];
  f.req.execute = async (input) => {
    log.push(`start ${operation(input)}`);
    await new Promise((r) => setTimeout(r, 5));
    log.push(`end ${operation(input)}`);
    return {};
  };
  await f.run();
  assert.deepEqual(
    log,
    ["memory_list", "memory_set", "item_list"].flatMap((op) => [
      `start ${op}`,
      `end ${op}`,
    ]),
  );
});

test("the shell, browsers, agents and calls that steer the loop never run together", () => {
  for (const op of [
    "shell",
    "file_write",
    "file_edit",
    "browser",
    "public_browser",
    "agent_run",
    "gmail_attachment",
    "agentwatch_read",
    "file_zip",
    "file_merge",
    "tools_load",
    "finish_turn",
    "agent_report",
    "calendar_draft",
    "memory_set",
    "invented_tool",
  ])
    assert.equal(runsTogether(op), false, op);
  for (const op of ["web_search", "web_read", "gmail_search", "source_read"])
    assert.equal(runsTogether(op), true, op);
});

test("reads that run together take no more units than the allocation holds", async () => {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  try {
    await db.query("INSERT INTO users(id) VALUES('owner')");
    const signal = new AbortController().signal;
    const execution = new Execution(db, "owner", randomUUID(), signal, {
      ms: 900000,
      models: 5,
      tools: 2,
    });
    await execution.start();
    const model: ModelAdapter = {
      generate: async () =>
        calls([
          ["memory_list", {}],
          ["memory_list", {}],
          ["memory_list", {}],
        ]),
    };
    const f = fixture(model);
    const result = await new CustomAgent(model).run({
      ...f.req,
      runId: execution.run,
      execution,
      signal,
    });
    assert.equal(result.stopReason, "budget_exhausted");
    assert.equal(f.dispatched.length, 2);
    assert.equal(toolResults(result.history).length, 2);
    assert.deepEqual((await db.query("SELECT state FROM runtime_calls")).rows, [
      { state: "success" },
      { state: "success" },
    ]);
    assert.equal(
      (await db.query("SELECT used_tools FROM runtime_runs")).rows[0]
        .used_tools,
      2,
    );
  } finally {
    await pg.close();
  }
});

test("cancelling while reads run together keeps what finished and starts nothing more", async () => {
  const started = gate();
  const release = gate();
  const f = fixture({
    generate: async () =>
      calls([
        ["memory_list", {}],
        ["item_list", {}],
      ]),
  });
  let running = 0;
  f.req.execute = async () => {
    if (++running === 2) started.resolve();
    await release.promise;
    return { saved: true };
  };
  const run = f.run();
  await started.promise;
  f.controller.abort();
  release.resolve();
  const result = await run;
  assert.equal(result.stopReason, "cancelled");
  assert.deepEqual(
    f.records.map((r) => r.state),
    ["success", "success"],
  );
  assert.equal(toolResults(result.history).length, 2);
});

test("cancelling during a step skips every call that has not started", async () => {
  const f = fixture({
    generate: async () =>
      calls([
        ["memory_set", { key: "style", value: "short" }],
        ["memory_set", { key: "timezone", value: "UTC" }],
      ]),
  });
  f.req.execute = async (input) => {
    f.dispatched.push(input);
    f.enqueue("Another message");
    f.controller.abort();
    return { saved: true };
  };
  const result = await f.run();
  assert.equal(result.stopReason, "cancelled");
  assert.equal(f.dispatched.length, 1);
  const last = JSON.parse(String(toolResults(result.history).at(-1)!.content));
  assert.equal(last.code, "NOT_DISPATCHED");
  assert.match(last.error, /cancelled/);
});
