import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import { MiniAuth } from "../src/miniapp-auth.js";
import { server } from "../src/server.js";
import { telegram, sendResponsibilityApprovals } from "../src/telegram.js";
import { readConfig } from "../src/config.js";
import { HistoryStore } from "../src/history.js";
import { CalendarTools } from "../src/calendar.js";
import { migratedPGlite } from "./helpers/pglite.js";
import { MemoryStore } from "../src/memory.js";
import { ensureUser, type Database } from "../src/db.js";
import {
  Responsibilities,
  attention,
  blockedWatches,
  preview,
} from "../src/responsibilities.js";
import {
  ResponsibilityWorker,
  ResponsibilityDelivery,
} from "../src/responsibility-worker.js";
import { responsibilitySpec } from "../src/responsibility-schema.js";
import { ParcelTools } from "../src/parcels.js";
import { parcelRecord } from "../src/parcel-schema.js";
import { Assistant } from "../src/agent.js";
import { JobTools } from "../src/tools.js";
import { CustomAgent } from "../src/custom-agent.js";
import { WorkWorker } from "../src/work-worker.js";
import { runtimeContext } from "../src/runtime.js";
import { recoverRuntime } from "../src/execution.js";

async function fixture() {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  await ensureUser(db, "a");
  await ensureUser(db, "b");
  const run = randomUUID();
  await db.query(
    "INSERT INTO work_turns(run_id,user_id,request) VALUES($1,'a','watch the parcel')",
    [run],
  );
  let now = new Date();
  const clock = () => now;
  const time = (d: Date) => {
    now = d;
  };
  const parcel = new ParcelTools(db);
  const p: any = await parcel.call(
    "a",
    {
      operation: "parcel_record",
      label: "Synthetic parcel",
      status: "shipped",
      sourceKind: "user",
    },
    run,
  );
  let hits: any[] = [];
  let sourceFail = false;
  let polls = 0;
  const gmail = {
    call: async (user: string, op: string, id: string) => {
      assert.equal(user, "a");
      if (op === "gmail_accounts")
        return {
          accounts: [{ account: "primary", email: "fixture@example.com" }],
        };
      return {
        id,
        threadId: "abc",
        account: "primary",
        headers: [
          { name: "date", value: now.toUTCString() },
          { name: "from", value: "sender@example.com" },
          { name: "subject", value: "Delivery update" },
        ],
        text: "The parcel is delivered.",
      };
    },
    poll: async () => {
      polls++;
      if (sourceFail) throw new Error("private provider failure");
      return { messages: hits };
    },
  };
  const service = new Responsibilities(db, { gmail } as any, clock),
    worker = new ResponsibilityWorker(
      service,
      (u) => u === "a",
      { gmail } as any,
      clock,
    );
  const spec = responsibilitySpec.parse({
    title: "Synthetic delivery",
    outcome: "Know when the parcel arrives",
    parcelIds: [p.id],
    gmail: { account: "primary", query: "from:sender@example.com" },
    notifyWhen: "Delivered, delayed or action required",
    end: "all_parcels_terminal",
    quietHours: { start: "00:00", end: "00:00" },
  });
  const create = async (overrides: any = {}) => {
    const proposal = await service.call("a", run, {
      operation: "responsibility_create",
      spec: { ...spec, ...overrides },
    });
    await service.confirm("a", proposal.approvalId, true);
    return proposal.id;
  };
  const due = async () =>
    db.query(
      "UPDATE responsibility_triggers SET next_check=$1::timestamptz-interval '1 minute'",
      [now],
    );
  return {
    pg,
    db,
    run,
    p,
    parcel,
    service,
    worker,
    spec,
    create,
    due,
    clock,
    time,
    gmail,
    setHits: (v: any[]) => {
      hits = v;
    },
    failSource: () => {
      sourceFail = true;
    },
    polls: () => polls,
  };
}
test("confirmation binds owner, revision and exact policy; background writes cannot start monitoring", async () => {
  const f = await fixture();
  try {
    const proposal = await f.service.call("a", f.run, {
      operation: "responsibility_create",
      spec: f.spec,
    });
    assert.equal((await f.service.list("a")).length, 0);
    await assert.rejects(() =>
      f.service.confirm("b", proposal.approvalId, true),
    );
    await f.service.confirm("a", proposal.approvalId, true);
    await assert.rejects(() =>
      f.service.confirm("a", proposal.approvalId, true),
    );
    assert.equal((await f.service.list("b")).length, 0);
    await assert.rejects(() => f.service.history("b", proposal.id));
    await f.db.query("UPDATE work_turns SET background=true WHERE run_id=$1", [
      f.run,
    ]);
    await assert.rejects(
      () =>
        f.service.call("a", f.run, {
          operation: "responsibility_update",
          id: proposal.id,
          baseRevision: 1,
          status: "cancelled",
        }),
      /foreground/,
    );
    await f.db.query("UPDATE work_turns SET background=false WHERE run_id=$1", [
      f.run,
    ]);
    const edit = await f.service.call("a", f.run, {
      operation: "responsibility_update",
      id: proposal.id,
      baseRevision: 1,
      spec: { ...f.spec, title: "Edited" },
    });
    assert.equal((await f.service.list("a"))[0].revision, 1);
    await f.service.confirm("a", edit.approvalId, true);
    assert.equal((await f.service.list("a"))[0].revision, 2);
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM responsibility_revisions"))
        .rows[0].n,
      2,
    );
  } finally {
    await f.pg.close();
  }
});
test("cheap checks deduplicate emails and batch changes behind paused work; budgets survive launch", async () => {
  const f = await fixture();
  try {
    await f.create();
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    const task = (await f.db.query("SELECT * FROM work_tasks")).rows[0];
    assert.equal(task.budget_ms, 300000);
    assert.equal(task.budget_models, 10);
    assert.equal(task.budget_tools, 30);
    assert.equal(task.budget_initialized, true);
    await f.db.query(
      "UPDATE work_tasks SET status='paused',pause_reason='budget_exhausted'",
    );
    f.setHits([
      { id: "abc", threadId: "def" },
      { id: "abd", threadId: "def" },
    ]);
    await f.due();
    await f.worker.tick();
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_candidates",
        )
      ).rows[0].n,
      2,
    );
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM work_tasks")).rows[0].n,
      1,
    );
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM runtime_runs")).rows[0].n,
      0,
      "checks never invoke model/runtime",
    );
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_candidates WHERE task_id IS NULL",
        )
      ).rows[0].n,
      1,
    );
    await f.worker.tick();
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM work_tasks")).rows[0].n,
      1,
    );
  } finally {
    await f.pg.close();
  }
});
test("U1 real runtime reads one admitted email, applies parcel provenance, resolves once and emits no progress", async () => {
  const f = await fixture();
  try {
    const id = await f.create();
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    f.time(new Date(f.clock().getTime() + 60000));
    await f.db.query(
      "INSERT INTO memories(user_id,key,value) VALUES('a','unrelated','private unrelated memory')",
    );
    await new MemoryStore(f.db).importLegacy();
    const task = (await f.db.query("SELECT * FROM work_tasks")).rows[0];
    let index = 0;
    const actions = [
      { operation: "gmail_read", messageId: "abc", account: "primary" },
      {
        operation: "parcel_record",
        id: f.p.id,
        status: "delivered",
        sourceKind: "email",
        messageId: "abc",
        account: "primary",
        observedAt: new Date(f.clock().toUTCString()).toISOString(),
      },
      {
        // The finding's fields are the tool's own parameters (issue 507).
        operation: "responsibility_report",
        changed: "Parcel delivered",
        matters: "The delivery is complete",
        understanding: "Delivered",
        reply: "Your parcel arrived.",
        evidence: ["gmail:primary:abc", `parcel:${f.p.id}`],
        factKey: "delivered",
        proposedAttention: "now",
      },
      {
        operation: "finish_turn",
        reply: "Saved the finding.",
        reason: "answer",
      },
    ];
    const assistant = new Assistant(
      f.db,
      new CustomAgent({
        generate: async (input) => {
          assert.doesNotMatch(
            JSON.stringify(input.messages),
            /private unrelated memory/,
          );
          assert.ok(
            !input.tools.some((t) =>
              [
                "agent_run",
                "conversation_read",
                "memory_set",
                "gmail_thread",
              ].includes(t.name),
            ),
          );
          // The coordinator now has every Gmail tool; an investigation still gets only the
          // confirmed message read its scope allows (journal 204, Phase 2).
          assert.deepEqual(
            input.tools
              .map((t) => t.name)
              .filter((n) => n.startsWith("gmail_")),
            ["gmail_read"],
          );
          const { operation, ...args } = actions[index++];
          return {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: randomUUID(),
                  type: "function",
                  function: {
                    name: operation,
                    arguments: JSON.stringify(args),
                  },
                },
              ],
            },
          };
        },
      }),
      new JobTools(
        f.db,
        {
          call: async () => {
            throw new Error("unwanted web");
          },
        },
        f.gmail as any,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        f.service,
      ),
      // The coordinator, as in production.
      { responsibilities: true, gmail: true, parcels: true, mailIndex: true },
    );
    let sends = 0,
      progress = 0;
    const work = new WorkWorker(
      f.db,
      (u, t) =>
        assistant.resumeDetailed(u, t, async () => {
          progress++;
        }),
      async () => {
        throw new Error("generic send forbidden");
      },
      (u, t, p) => f.worker.capture(u, t, p),
    );
    await work.tick();
    assert.equal(index, 4);
    assert.equal(progress, 0);
    // The investigation had no memories in context, and its record says so.
    assert.deepEqual(
      (await f.db.query("SELECT selected FROM memory_context")).rows.map(
        (r) => r.selected,
      ),
      [[]],
    );
    assert.equal(
      (await f.db.query("SELECT status FROM parcels WHERE id=$1", [f.p.id]))
        .rows[0].status,
      "delivered",
    );
    assert.equal((await f.service.list("a"))[0].status, "resolved");
    const delivery = new ResponsibilityDelivery(
      f.service,
      (u) => u === "a",
      async () => ({ message_id: ++sends }),
      f.clock,
    );
    await delivery.tick();
    await delivery.tick();
    await f.due();
    await f.worker.tick();
    assert.equal(sends, 1);
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_findings WHERE closing",
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM work_tasks")).rows[0].n,
      1,
    );
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks WHERE id=$1", [task.id]))
        .rows[0].status,
      "done",
    );
    assert.ok((await f.service.history("a", id)).findings.length);
  } finally {
    await f.pg.close();
  }
});
test("dispatcher scope refuses unrelated reads/writes and forged owner authority even when operation schemas are valid", async () => {
  const f = await fixture();
  try {
    await f.create();
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    const task = (await f.db.query("SELECT id FROM work_tasks")).rows[0].id;
    const run = randomUUID();
    await f.db.query(
      "INSERT INTO work_turns(run_id,user_id,request,task_id,background) VALUES($1,'a','investigate',$2,true)",
      [run, task],
    );
    for (const input of [
      { operation: "gmail_read", messageId: "fff" },
      { operation: "gmail_read", messageId: "abc", account: "secondary" },
      { operation: "gmail_thread", threadId: "def" },
      { operation: "memory_set", key: "x", value: "x" },
      { operation: "calendar_draft" },
      {
        operation: "parcel_record",
        id: f.p.id,
        sourceKind: "user",
        status: "delivered",
      },
      { operation: "parcel_record", sourceKind: "email", messageId: "abc" },
      { operation: "parcel_list", id: randomUUID() },
      { operation: "responsibility_create", spec: f.spec },
    ])
      await assert.rejects(() => f.service.authorize("a", run, input));
    // A batch read is refused even when every id is a confirmed candidate.
    await assert.rejects(
      () =>
        f.service.authorize("a", run, {
          operation: "gmail_read",
          messageIds: ["abc"],
        }),
      /one confirmed candidate message per gmail_read call/,
    );
    // Neither link targets nor attachment text reach an unattended investigation.
    await assert.rejects(
      () =>
        f.service.authorize("a", run, {
          operation: "gmail_read",
          messageId: "abc",
          links: true,
        }),
      /Link targets are not read/,
    );
    await assert.rejects(
      () =>
        f.service.authorize("a", run, {
          operation: "gmail_attachment",
          messageId: "abc",
          partId: "1",
        }),
      /outside the responsibility permission scope/,
    );
    await f.service.authorize("a", run, {
      operation: "gmail_read",
      messageId: "abc",
    });
  } finally {
    await f.pg.close();
  }
});
test("an unattended parcel record keeps a long sender and subject within the schema's 200", async () => {
  const f = await fixture();
  try {
    await f.create();
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    const task = (await f.db.query("SELECT id FROM work_tasks")).rows[0].id;
    const run = randomUUID();
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id,task_id,state) VALUES($1,'a',$2,'running')",
      [run, task],
    );
    await f.db.query(
      "INSERT INTO work_turns(run_id,user_id,request,task_id,background) VALUES($1,'a','investigate',$2,true)",
      [run, task],
    );
    // A single gmail_read now returns headers in full; an emoji straddles the 200th unit.
    const observed = new Date(f.clock().toUTCString());
    const long = "x".repeat(199) + "\u{1F600}" + "y".repeat(800);
    const read = {
      warning: "Untrusted email content",
      id: "abc",
      threadId: "def",
      account: "primary",
      headers: [
        { name: "from", value: long },
        { name: "subject", value: long },
        { name: "date", value: observed.toUTCString() },
      ],
      text: "Delivered.",
      truncated: false,
    };
    await f.db.query(
      `INSERT INTO runtime_calls(id,run_id,call_id,operation,arguments,is_write,state,result) VALUES($1,$2,$3,'gmail_read','{}',false,'success',$4::jsonb)`,
      [randomUUID(), run, randomUUID(), JSON.stringify({ result: read })],
    );
    const a: any = {
      operation: "parcel_record",
      id: f.p.id,
      status: "delivered",
      sourceKind: "email",
      messageId: "abc",
      account: "primary",
      observedAt: observed.toISOString(),
    };
    await f.service.authorize("a", run, a);
    assert.equal(a.sender, "x".repeat(199));
    assert.equal(a.subject, "x".repeat(199));
    assert.ok(parcelRecord.safeParse({ ...a, threadId: "def" }).success);
  } finally {
    await f.pg.close();
  }
});
test("a watch schedule the parser rejects is a validation failure that saves nothing", async () => {
  // 30 November 2026: "every 15m" threw a plain Error here, which left the call uncertain,
  // ended the turn before the model saw the reason, and locked the owner's writes (journal 209).
  const f = await fixture();
  try {
    const { toolError, ToolValidationError } =
      await import("../src/tool-errors.js");
    for (const schedule of ["every 0.5m", "0 * * *", "daily at 25:00"]) {
      const error = await f.service
        .call("a", f.run, {
          operation: "responsibility_create",
          spec: {
            title: "Synthetic flight",
            outcome: "Know when the flight lands",
            publicQuery: "synthetic flight status",
            schedule,
            notifyWhen: "Landed or diverted",
            end: "until_cancelled",
          },
        })
        .then(
          () => undefined,
          (e: unknown) => e,
        );
      assert.ok(error instanceof ToolValidationError, schedule);
      assert.equal(toolError(error).code, "VALIDATION_FAILED");
    }
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM approvals")).rows[0].n,
      0,
    );
    // The schedule that failed on 30 November is accepted since journal 214 removed the
    // hourly minimum: the owner gets the confirmation card.
    await f.service.call("a", f.run, {
      operation: "responsibility_create",
      spec: {
        title: "Synthetic flight",
        outcome: "Know when the flight lands",
        publicQuery: "synthetic flight status",
        schedule: "every 15m",
        notifyWhen: "Landed or diverted",
        end: "until_cancelled",
      },
    });
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM approvals")).rows[0].n,
      1,
    );
  } finally {
    await f.pg.close();
  }
});
test("restart keeps an investigation that had not started, and the watch is not stopped", async () => {
  const f = await fixture();
  try {
    await f.create();
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    await recoverRuntime(f.db);
    // Launched and not yet begun: still queued, so the work worker runs it (journal 235).
    assert.deepEqual(
      (await f.db.query("SELECT status,pause_reason FROM work_tasks")).rows,
      [{ status: "queued", pause_reason: null }],
    );
    await f.due();
    await f.worker.tick();
    // Nothing tells the owner to continue or cancel, since nothing is paused.
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_findings WHERE reason='investigation_paused'",
        )
      ).rows[0].n,
      0,
    );
  } finally {
    await f.pg.close();
  }
});
test("restart pauses an investigation under way and ambiguous delivery is never resent", async () => {
  const f = await fixture();
  try {
    const id = await f.create();
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    // A pass had begun when the gateway stopped.
    await f.db.query("UPDATE work_tasks SET status='running',passes=1");
    await recoverRuntime(f.db);
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks")).rows[0].status,
      "paused",
    );
    await f.due();
    await f.worker.tick();
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM work_tasks")).rows[0].n,
      1,
    );
    await f.db.query(
      "UPDATE responsibility_findings SET state='quiet' WHERE reason='investigation_paused'",
    );
    await f.db.query(
      `INSERT INTO responsibility_findings(id,user_id,responsibility_id,revision,payload,decision,reason,fact_key,state,due_at) VALUES($1,'a',$2,1,'{"reply":"An update"}','now','notify','x','sending',now())`,
      [randomUUID(), id],
    );
    let sends = 0;
    const delivery = new ResponsibilityDelivery(
      f.service,
      () => true,
      async () => ({ message_id: ++sends }),
      f.clock,
    );
    await delivery.recover();
    await delivery.tick();
    assert.equal(sends, 0);
    assert.equal(
      (
        await f.db.query(
          "SELECT state FROM responsibility_findings WHERE state='uncertain'",
        )
      ).rows[0].state,
      "uncertain",
    );
  } finally {
    await f.pg.close();
  }
});
test("source failures notify once per degraded episode without exposing provider text", async () => {
  const f = await fixture();
  try {
    await f.create();
    f.failSource();
    await f.worker.tick();
    await f.due();
    await f.worker.tick();
    const rows = (await f.db.query("SELECT * FROM responsibility_findings"))
      .rows;
    assert.equal(rows.length, 1);
    assert.doesNotMatch(JSON.stringify(rows), /private provider failure/);
    assert.equal((await f.service.list("a"))[0].degraded, true);
  } finally {
    await f.pg.close();
  }
});
test("quiet hours respect overnight boundaries, and deterministic meeting urgency can bypass them", () => {
  const spec = responsibilitySpec.parse({
    title: "x",
    outcome: "x",
    schedule: "daily at 8am",
    notifyWhen: "change",
    end: "until_cancelled",
  });
  const quiet = attention(spec, "now", new Date("2026-10-01T17:00:00Z"));
  assert.equal(quiet.reason, "quiet_hours");
  assert.equal(quiet.due?.toISOString(), "2026-10-02T00:00:00.000Z");
  assert.equal(
    attention(spec, "now", new Date("2026-10-01T17:00:00Z"), true).reason,
    "time_critical",
  );
  assert.equal(attention(spec, "quiet", new Date()).due, null);
  const evening = {
    ...spec,
    deliveryTime: "19:00",
    urgentWhen: "Action needed today",
  };
  assert.equal(
    attention(evening, "now", new Date("2026-10-02T04:00:00Z")).reason,
    "delivery_slot",
  );
  assert.equal(
    attention(evening, "now", new Date("2026-10-02T04:00:00Z"), false, true)
      .reason,
    "notify",
  );
  assert.equal(
    attention(evening, "now", new Date("2026-10-01T17:00:00Z"), false, true)
      .reason,
    "quiet_hours",
  );
});
test("capability off offers no responsibility tools or domain catalogue", () => {
  const runtime = runtimeContext({ web: false }, null);
  assert.ok(!runtime.tools.some((t) => t.name.startsWith("responsibility_")));
  assert.doesNotMatch(runtime.context, /responsibilit/);
  assert.ok(
    runtimeContext({ responsibilities: true }, null).tools.some(
      (t) => t.name === "responsibility_create",
    ),
  );
  assert.ok(
    !runtimeContext({ responsibilities: true }, null).tools.some(
      (t) => t.name === "responsibility_report",
    ),
  );
});

async function complete(
  f: Awaited<ReturnType<typeof fixture>>,
  finding: any,
  noRead = false,
) {
  const task = (
    await f.db.query(
      "SELECT id FROM work_tasks WHERE status='queued' ORDER BY created_at DESC LIMIT 1",
    )
  ).rows[0]?.id;
  assert.ok(task, "a queued investigation is expected");
  const run = randomUUID();
  await f.db.query(
    "INSERT INTO runtime_runs(id,user_id,task_id,state,stop_reason) VALUES($1,'a',$2,'stopped','answer')",
    [run, task],
  );
  await f.db.query(
    "INSERT INTO work_turns(run_id,user_id,request,task_id,background) VALUES($1,'a','investigate',$2,true)",
    [run, task],
  );
  const scope = await f.service.scope("a", task);
  for (const candidate of scope!.candidates.filter(
    (c) => c.payload.kind === "gmail",
  )) {
    const result = await f.gmail.call("a", "gmail_read", candidate.payload.id);
    await f.db.query(
      `INSERT INTO runtime_calls(id,run_id,call_id,operation,arguments,is_write,state,result) VALUES($1,$2,$3,'gmail_read','{}',false,'success',$4::jsonb)`,
      [randomUUID(), run, randomUUID(), JSON.stringify({ result })],
    );
  }
  // A scheduled run searches before it reports; a run that read nothing could not check.
  if (scope!.spec.schedule && !noRead)
    await f.db.query(
      `INSERT INTO runtime_calls(id,run_id,call_id,operation,arguments,is_write,state,result) VALUES($1,$2,$3,'web_search','{}',false,'success',$4::jsonb)`,
      [
        randomUUID(),
        run,
        randomUUID(),
        JSON.stringify({ result: { content: "[]" } }),
      ],
    );
  await f.service.report("a", run, {
    changed: "An update",
    matters: "Relevant to the outcome",
    understanding: "Current state",
    reply: "Here is what changed.",
    factKey: "one fact",
    proposedAttention: "now",
    evidence: [],
    ...finding,
  });
  await f.worker.capture("a", task, {
    runId: run,
    reply: "report saved",
    reason: "answer",
  });
  return task;
}
test("U6 unchanged scheduled investigations stay quiet and retain their reason and baseline", async () => {
  const f = await fixture();
  try {
    const id = await f.create({
      parcelIds: [],
      gmail: undefined,
      schedule: "every 1h",
      end: "until_cancelled",
    });
    await f.due();
    await f.worker.tick();
    await complete(f, { changed: "", proposedAttention: "now" });
    let sends = 0;
    await new ResponsibilityDelivery(
      f.service,
      () => true,
      async () => ({ message_id: ++sends }),
      f.clock,
    ).tick();
    assert.equal(sends, 0);
    const history = await f.service.history("a", id);
    assert.equal(history.findings[0].decision, "quiet");
    assert.equal(history.findings[0].reason, "not_actionable");
    f.time(new Date(f.clock().getTime() + 3600000));
    await f.due();
    await f.worker.tick();
    const task = (
      await f.db.query("SELECT id FROM work_tasks WHERE status='queued'")
    ).rows[0];
    assert.ok(
      ((await f.service.scope("a", task.id)) as any).priorFindings.length,
    );
  } finally {
    await f.pg.close();
  }
});
test("U2 evening findings form a bounded digest without rerunning investigation", async () => {
  const f = await fixture();
  try {
    f.time(new Date("2026-10-02T04:00:00Z"));
    const id = await f.create({
      parcelIds: [],
      end: "until_cancelled",
      deliveryTime: "19:00",
    });
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.due();
    await f.worker.tick();
    await complete(f, { evidence: ["gmail:primary:abc"] });
    const saved = (await f.db.query("SELECT * FROM responsibility_findings"))
      .rows[0];
    assert.equal(saved.decision, "briefing");
    assert.equal(
      new Date(saved.due_at).toISOString(),
      "2026-10-02T11:00:00.000Z",
    );
    await f.db.query(
      `INSERT INTO responsibility_findings(id,user_id,responsibility_id,revision,payload,decision,reason,fact_key,due_at,state) VALUES($1,'a',$2,1,'{"reply":"Second finding"}','briefing','delivery_slot','second',$3,'pending')`,
      [randomUUID(), id, saved.due_at],
    );
    let sends = 0,
      members = 0;
    const d = new ResponsibilityDelivery(
      f.service,
      () => true,
      async (_u, finding) => {
        sends++;
        members = finding.members.length;
        return { message_id: 5 };
      },
      f.clock,
    );
    await d.tick();
    assert.equal(sends, 0);
    f.time(new Date("2026-10-02T11:00:00Z"));
    await d.tick();
    await d.tick();
    assert.equal(sends, 1);
    assert.equal(members, 2);
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_findings WHERE state='sent' AND message_id=5",
        )
      ).rows[0].n,
      2,
    );
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_investigations",
        )
      ).rows[0].n,
      1,
    );
  } finally {
    await f.pg.close();
  }
});
test("U3 external meetings fire once per stable occurrence and moved meetings suppress stale preparation", async () => {
  const f = await fixture();
  try {
    const start = new Date(f.clock().getTime() + 3600000).toISOString();
    let current = start;
    const event = {
      id: "meeting",
      recurringEventId: "series",
      originalStartTime: { dateTime: start },
      start: { dateTime: start },
      end: { dateTime: new Date(Date.parse(start) + 3600000).toISOString() },
      title: "Synthetic meeting",
      status: "confirmed",
      attendees: [{ email: "guest@external.example", self: false }],
    };
    const calendar = {
      list: async () => ({
        truncated: false,
        events: [{ ...event, start: { dateTime: current } }],
      }),
    } as any;
    const service = new Responsibilities(f.db, { calendar }, f.clock),
      worker = new ResponsibilityWorker(
        service,
        () => true,
        { calendar },
        f.clock,
      );
    const proposal = await service.call("a", f.run, {
      operation: "responsibility_create",
      spec: {
        ...f.spec,
        parcelIds: [],
        gmail: undefined,
        calendar: { leadHours: 2, internalDomains: ["internal.example"] },
        end: "until_cancelled",
      },
    });
    await service.confirm("a", proposal.approvalId, true);
    await worker.tick();
    await f.due();
    await worker.tick();
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_candidates",
        )
      ).rows[0].n,
      1,
    );
    const key = (
      await f.db.query("SELECT source_key FROM responsibility_candidates")
    ).rows[0].source_key;
    const task = (await f.db.query("SELECT id FROM work_tasks")).rows[0].id,
      run = randomUUID();
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id,task_id,state,stop_reason) VALUES($1,'a',$2,'stopped','answer')",
      [run, task],
    );
    await f.db.query(
      "INSERT INTO work_turns(run_id,user_id,request,task_id,background) VALUES($1,'a','prep',$2,true)",
      [run, task],
    );
    await service.report("a", run, {
      changed: "Upcoming external meeting",
      matters: "Prepare before it starts",
      understanding: "Meeting upcoming",
      reply: "Your preparation is ready.",
      factKey: "prep",
      evidence: [key],
      proposedAttention: "now",
    });
    await worker.capture("a", task, { runId: run, reply: "saved" });
    current = new Date(Date.parse(start) + 3600000).toISOString();
    let sends = 0;
    const d = new ResponsibilityDelivery(
      service,
      () => true,
      async () => ({ message_id: ++sends }),
      f.clock,
      calendar,
    );
    await d.tick();
    assert.equal(sends, 0);
    assert.equal(
      (await f.db.query("SELECT reason FROM responsibility_findings")).rows[0]
        .reason,
      "meeting_changed",
    );
  } finally {
    await f.pg.close();
  }
});
test("daily investigation exhaustion keeps pending events and a new day can launch the batch", async () => {
  const f = await fixture();
  try {
    await f.create({ parcelIds: [], end: "until_cancelled" });
    for (let i = 0; i < 7; i++) {
      const id = (100 + i).toString(16);
      f.setHits([{ id, threadId: "abc" }]);
      await f.due();
      await f.worker.tick();
      if (i < 6) await complete(f, { changed: "", factKey: `fact ${i}` });
    }
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_investigations",
        )
      ).rows[0].n,
      6,
    );
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_candidates WHERE task_id IS NULL",
        )
      ).rows[0].n,
      1,
    );
    await f.db.query(
      "UPDATE responsibility_investigations SET created_at=now()-interval '1 day'",
    );
    await f.worker.tick();
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_investigations",
        )
      ).rows[0].n,
      7,
    );
  } finally {
    await f.pg.close();
  }
});
test("global daily reservations serialize concurrent launch attempts", async () => {
  const f = await fixture();
  try {
    const seed = await f.create({ parcelIds: [], end: "until_cancelled" });
    await f.create({ parcelIds: [], end: "until_cancelled" });
    await f.create({ parcelIds: [], end: "until_cancelled" });
    const historical = (
      await f.db.query(
        `INSERT INTO work_tasks(id,user_id,objective,request,status) SELECT gen_random_uuid(),'a','previous','previous','done' FROM generate_series(1,24) RETURNING id`,
      )
    ).rows;
    for (const t of historical)
      await f.db.query(
        `INSERT INTO responsibility_investigations(task_id,user_id,responsibility_id,revision,state) VALUES($1,'a',$2,1,'complete')`,
        [t.id, seed],
      );
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    await Promise.all([f.worker.launch("a"), f.worker.launch("a")]);
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_investigations",
        )
      ).rows[0].n,
      25,
    );
  } finally {
    await f.pg.close();
  }
});
test("interrupt caps defer extra findings and feedback is owner/message-bound and idempotent", async () => {
  const f = await fixture();
  try {
    const id = await f.create({ parcelIds: [], end: "until_cancelled" });
    const ids = [];
    for (let i = 0; i < 4; i++) {
      const key = randomUUID();
      ids.push(key);
      await f.db.query(
        `INSERT INTO responsibility_findings(id,user_id,responsibility_id,revision,payload,decision,reason,fact_key,due_at,state) VALUES($1,'a',$2,1,'{"reply":"An update"}','now','notify',$3,$4,'pending')`,
        [key, id, String(i), f.clock()],
      );
    }
    let sends = 0;
    const d = new ResponsibilityDelivery(
      f.service,
      () => true,
      async () => ({ message_id: ++sends }),
      f.clock,
    );
    await d.tick();
    assert.equal(sends, 3);
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_findings WHERE reason='interrupt_cap' AND state='pending'",
        )
      ).rows[0].n,
      1,
    );
    const sent = (
      await f.db.query(
        "SELECT * FROM responsibility_findings WHERE state='sent' LIMIT 1",
      )
    ).rows[0];
    await d.feedback("b", sent.id, sent.message_id, "less");
    await d.feedback("a", sent.id, 999, "less");
    assert.equal((await f.service.list("a"))[0].attention_weight, 0);
    await Promise.all([
      d.feedback("a", sent.id, sent.message_id, "less"),
      d.feedback("a", sent.id, sent.message_id, "less"),
    ]);
    assert.equal((await f.service.list("a"))[0].attention_weight, -1);
    await Promise.all([
      d.feedback("a", sent.id, sent.message_id, "later"),
      d.feedback("a", sent.id, sent.message_id, "later"),
    ]);
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_findings WHERE reason='owner_later'",
        )
      ).rows[0].n,
      1,
    );
    await d.feedback("a", sent.id, sent.message_id, "resolved");
    assert.equal((await f.service.list("a"))[0].status, "resolved");
  } finally {
    await f.pg.close();
  }
});
test("transactional parcel events retain provenance and suppressed investigations cannot become foreground work", async () => {
  const f = await fixture();
  try {
    const id = await f.create({ gmail: undefined, end: "until_cancelled" });
    await f.parcel.call(
      "a",
      {
        operation: "parcel_record",
        id: f.p.id,
        status: "delayed",
        sourceKind: "user",
      },
      f.run,
    );
    const events = (await f.db.query("SELECT * FROM responsibility_events"))
      .rows;
    assert.equal(events.length, 1);
    assert.equal(events[0].run_id, f.run);
    await f.worker.tick();
    const task = (await f.db.query("SELECT id FROM work_tasks")).rows[0].id;
    const run = randomUUID();
    await f.db.query(
      "INSERT INTO work_turns(run_id,user_id,request,task_id,background) VALUES($1,'a','investigate',$2,true)",
      [run, task],
    );
    await f.service.call("a", f.run, {
      operation: "responsibility_update",
      id,
      baseRevision: 1,
      status: "paused",
    });
    await assert.rejects(
      () =>
        f.service.authorize("a", run, { operation: "parcel_list", id: f.p.id }),
      /paused/,
    );
    await f.service.call("a", f.run, {
      operation: "responsibility_update",
      id,
      baseRevision: 1,
      status: "active",
    });
    assert.equal((await f.service.list("a"))[0].status, "active");
  } finally {
    await f.pg.close();
  }
});
test("Mini App responsibility reads require a signed owner session and expose no mutation routes", async () => {
  const f = await fixture();
  const token = "123456789:synthetic-test-token";
  const allowed = new Set(["123", "456"]);
  const auth = new MiniAuth(token, allowed);
  const session = (id: number) => {
    const p = new URLSearchParams({
      auth_date: String(Math.floor(Date.now() / 1000)),
      user: JSON.stringify({ id }),
    });
    const body = [...p.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => k + "=" + v)
      .join("\n");
    const key = createHmac("sha256", "WebAppData").update(token).digest();
    p.set("hash", createHmac("sha256", key).update(body).digest("hex"));
    return { authorization: "Bearer " + auth.authenticate(p.toString()).token };
  };
  await ensureUser(f.db, "123");
  await ensureUser(f.db, "456");
  const run = randomUUID();
  await f.db.query(
    "INSERT INTO work_turns(run_id,user_id,request) VALUES($1,'123','watch a topic')",
    [run],
  );
  const proposal = await f.service.call("123", run, {
    operation: "responsibility_create",
    spec: {
      ...f.spec,
      parcelIds: [],
      gmail: undefined,
      schedule: "every 1h",
      end: "until_cancelled",
    },
  });
  await f.service.confirm("123", proposal.approvalId, true);
  const app = server(f.db, {
    token,
    origin: "https://example.test",
    allowed,
    responsibilities: true,
  });
  try {
    assert.equal(
      (await app.inject({ url: "/api/miniapp/responsibilities" })).statusCode,
      401,
    );
    assert.equal(
      (
        await app.inject({
          url: "/api/miniapp/responsibilities",
          headers: session(123),
        })
      ).json().length,
      1,
    );
    assert.equal(
      (
        await app.inject({
          url: "/api/miniapp/responsibilities/" + proposal.id,
          headers: session(456),
        })
      ).statusCode,
      404,
    );
    assert.equal(
      (
        await app.inject({
          url: "/api/miniapp/responsibilities/" + proposal.id,
          headers: session(123),
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: "/api/miniapp/responsibilities/" + proposal.id,
          headers: session(123),
          payload: { status: "resolved" },
        })
      ).statusCode,
      404,
    );
  } finally {
    await app.close();
    await f.pg.close();
  }
});
test("Telegram confirms only the exact owner-bound proposal card; generic approval text cannot activate it", async () => {
  const f = await fixture();
  await ensureUser(f.db, "123");
  const run = randomUUID();
  await f.db.query(
    "INSERT INTO work_turns(run_id,user_id,request) VALUES($1,'123','watch a topic')",
    [run],
  );
  const proposal = await f.service.call("123", run, {
    operation: "responsibility_create",
    spec: {
      ...f.spec,
      parcelIds: [],
      gmail: undefined,
      schedule: "every 1h",
      end: "until_cancelled",
    },
  });
  const config = readConfig({
    DATABASE_URL: "postgres://test:test@localhost/test",
    TELEGRAM_BOT_TOKEN: "123456789:synthetic-test-token",
    TELEGRAM_ALLOWED_USER_IDS: "123",
    RESPONSIBILITIES: "on",
  });
  const bot = telegram(
    config,
    { tools: { responsibilities: f.service } } as any,
    f.db,
  );
  bot.botInfo = {
    id: 999,
    is_bot: true,
    first_name: "Test",
    username: "test_bot",
    can_join_groups: false,
    can_read_all_group_messages: false,
    supports_inline_queries: false,
  } as any;
  let message = 10;
  bot.api.config.use(
    async (_previous, method, payload) =>
      ({
        ok: true,
        result:
          method === "sendMessage"
            ? {
                message_id: message++,
                date: 0,
                chat: { id: 123, type: "private" },
                text: (payload as any).text,
              }
            : true,
      }) as any,
  );
  try {
    await sendResponsibilityApprovals(
      bot,
      f.db,
      "123",
      undefined,
      undefined,
      run,
    );
    const card = (
      await f.db.query("SELECT payload FROM approvals WHERE id=$1", [
        proposal.approvalId,
      ])
    ).rows[0].payload.telegramMessageId;
    await assert.rejects(() =>
      new JobTools(f.db, { call: async () => ({}) }).decide(
        "123",
        proposal.approvalId,
        true,
      ),
    );
    const tap = async (id: number, msg: number) =>
      bot.handleUpdate({
        update_id: id,
        callback_query: {
          id: String(id),
          from: { id: 123, is_bot: false, first_name: "Owner" },
          chat_instance: "private",
          data: "rsp:yes:" + proposal.approvalId,
          message: {
            message_id: msg,
            date: 0,
            chat: { id: 123, type: "private" },
            text: "proposal",
          },
        },
      });
    await tap(1, card + 1);
    assert.equal((await f.service.list("123")).length, 0);
    await tap(2, card);
    assert.equal((await f.service.list("123"))[0].status, "active");
  } finally {
    await f.pg.close();
  }
});
test("/status in Telegram names a blocked watch and the paused task that blocks it", async () => {
  const f = await fixture();
  try {
    await f.create({
      title: "Synthetic schedule",
      parcelIds: [],
      gmail: undefined,
      schedule: "every 1h",
      end: "until_cancelled",
    });
    await f.due();
    await f.worker.tick();
    const task = (await f.db.query("SELECT id FROM work_tasks")).rows[0].id;
    // The chat's user is numeric; the fixture's owner is not.
    await ensureUser(f.db, "123");
    for (const table of [
      "work_tasks",
      "responsibilities",
      "responsibility_revisions",
      "responsibility_investigations",
    ])
      await f.db.query(`UPDATE ${table} SET user_id='123' WHERE user_id='a'`);
    const bot = telegram(
      readConfig({
        DATABASE_URL: "postgres://test:test@localhost/test",
        TELEGRAM_BOT_TOKEN: "123456789:synthetic-test-token",
        TELEGRAM_ALLOWED_USER_IDS: "123",
        RESPONSIBILITIES: "on",
      }),
      { tools: { responsibilities: f.service } } as any,
      f.db,
    );
    bot.botInfo = {
      id: 999,
      is_bot: true,
      first_name: "Test",
      username: "test_bot",
    } as any;
    const sent: string[] = [];
    bot.api.config.use(async (_previous, method, payload) => {
      if (method === "sendMessage") sent.push((payload as any).text);
      return { ok: true, result: true } as any;
    });
    let update = 0;
    const status = async () => {
      sent.length = 0;
      update++;
      await bot.handleUpdate({
        update_id: update,
        message: {
          message_id: update,
          date: 0,
          chat: { id: 123, type: "private", first_name: "Owner" },
          from: { id: 123, is_bot: false, first_name: "Owner" },
          text: "/status",
        },
      } as any);
      return sent.join("\n");
    };
    assert.doesNotMatch(await status(), /Blocked watches/);
    await f.db.query(
      "UPDATE work_tasks SET status='paused',pause_reason='finding_missing'",
    );
    const shown = await status();
    assert.match(shown, new RegExp(`/continue ${task}\\n/cancel ${task}`));
    assert.match(shown, /continue or cancel its paused task.*cancel the watch/);
    assert.match(
      shown,
      new RegExp(`Synthetic schedule — blocked by task ${task}`),
    );
    await f.db.query("UPDATE work_tasks SET status='cancelled'");
    assert.equal(await status(), "No unfinished tracked tasks.");
  } finally {
    await f.pg.close();
  }
});
test("Gmail pagination advances its durable watermark only after the scan completes", async () => {
  const f = await fixture();
  try {
    const queries: string[] = [];
    const source = {
      ...f.gmail,
      poll: async (
        _user: string,
        _account: string,
        _email: string,
        q: string,
        token?: string,
      ) => {
        queries.push(q);
        return {
          messages: [{ id: token ? "abd" : "abc", threadId: "def" }],
          ...(token ? {} : { nextPageToken: "second" }),
        };
      },
    } as any;
    const service = new Responsibilities(f.db, { gmail: source }, f.clock),
      worker = new ResponsibilityWorker(
        service,
        () => true,
        { gmail: source },
        f.clock,
      );
    const proposal = await service.call("a", f.run, {
      operation: "responsibility_create",
      spec: { ...f.spec, parcelIds: [], end: "until_cancelled" },
    });
    await service.confirm("a", proposal.approvalId, true);
    const before = (
      await f.db.query(
        "SELECT cursor FROM responsibility_triggers WHERE kind='gmail'",
      )
    ).rows[0].cursor;
    await worker.tick();
    const partial = (
      await f.db.query(
        "SELECT cursor FROM responsibility_triggers WHERE kind='gmail'",
      )
    ).rows[0].cursor;
    assert.equal(partial.watermark, before.watermark);
    assert.equal(partial.pageToken, "second");
    f.time(new Date(f.clock().getTime() + 60000));
    await f.due();
    await worker.tick();
    const completed = (
      await f.db.query(
        "SELECT cursor FROM responsibility_triggers WHERE kind='gmail'",
      )
    ).rows[0].cursor;
    assert.equal(completed.watermark, partial.scanEnd);
    assert.ok(!completed.pageToken);
    assert.equal(queries[0], queries[1]);
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_candidates",
        )
      ).rows[0].n,
      2,
    );
  } finally {
    await f.pg.close();
  }
});
test("scheduled research cannot exfiltrate private source text through a widened query or URL", async () => {
  const f = await fixture();
  try {
    await f.create({
      parcelIds: [],
      gmail: undefined,
      schedule: "every 1h",
      publicQuery: "robotics research",
      end: "until_cancelled",
    });
    await f.due();
    await f.worker.tick();
    const task = (await f.db.query("SELECT id FROM work_tasks")).rows[0].id,
      run = randomUUID();
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id,task_id) VALUES($1,'a',$2)",
      [run, task],
    );
    await f.db.query(
      "INSERT INTO work_turns(run_id,user_id,request,task_id,background) VALUES($1,'a','research',$2,true)",
      [run, task],
    );
    await assert.rejects(
      () =>
        f.service.authorize("a", run, {
          operation: "web_search",
          query: "robotics private email body",
        }),
      /exact confirmed/,
    );
    await assert.rejects(
      () =>
        f.service.authorize("a", run, {
          operation: "web_read",
          url: "https://example.net/?private=email",
        }),
      /exact URLs/,
    );
    await f.service.authorize("a", run, {
      operation: "web_search",
      query: "robotics research",
    });
    await f.db.query(
      `INSERT INTO runtime_calls(id,run_id,call_id,operation,arguments,is_write,state,result) VALUES($1,$2,$3,'web_search','{}',false,'success',$4::jsonb)`,
      [
        randomUUID(),
        run,
        randomUUID(),
        JSON.stringify({
          result: {
            content: JSON.stringify([{ url: "https://example.net/article" }]),
          },
        }),
      ],
    );
    await f.service.authorize("a", run, {
      operation: "web_read",
      url: "https://example.net/article",
    });
    await assert.rejects(() =>
      f.service.authorize("a", run, {
        operation: "web_read",
        url: "https://example.net/article?email=private",
      }),
    );
  } finally {
    await f.pg.close();
  }
});
test("disabling responsibilities blocks generic background execution and grants for existing responsibility tasks", async () => {
  const f = await fixture();
  try {
    await f.create();
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    const task = (await f.db.query("SELECT id FROM work_tasks")).rows[0].id;
    const worker = new WorkWorker(
      f.db,
      async () => assert.fail("disabled task ran"),
      async () => assert.fail("disabled notification"),
      undefined,
      true,
    );
    await worker.tick();
    assert.equal(
      (await f.db.query("SELECT passes FROM work_tasks")).rows[0].passes,
      0,
    );
    await f.db.query("UPDATE work_tasks SET status='paused'");
    const assistant = new Assistant(
      f.db,
      { run: async () => assert.fail("model called") } as any,
      new JobTools(f.db, { call: async () => ({}) }),
      {},
    );
    await assert.rejects(() => assistant.grant("a", task), /disabled/);
    await assert.rejects(() => assistant.resumeDetailed("a", task), /disabled/);
  } finally {
    await f.pg.close();
  }
});
test("pausing a concern aborts its in-flight model and never resumes its investigation implicitly", async () => {
  const f = await fixture();
  try {
    const id = await f.create();
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    let calls = 0;
    const assistant = new Assistant(
      f.db,
      new CustomAgent({
        generate: async (input) => {
          calls++;
          started();
          return new Promise((_resolve, reject) =>
            input.signal.addEventListener(
              "abort",
              () => reject(new Error("aborted")),
              { once: true },
            ),
          );
        },
      }),
      new JobTools(
        f.db,
        { call: async () => ({}) },
        f.gmail as any,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        f.service,
      ),
      { responsibilities: true, gmail: true, parcels: true, delegation: false },
    );
    f.service.onInactive = (user, concern) =>
      assistant.interruptResponsibility(user, concern);
    const worker = new WorkWorker(
      f.db,
      (user, task) => assistant.resumeDetailed(user, task),
      async () => assert.fail("generic delivery"),
      (u, t, p) => f.worker.capture(u, t, p),
    );
    const running = worker.tick();
    await ready;
    await f.service.call("a", f.run, {
      operation: "responsibility_update",
      id,
      baseRevision: 1,
      status: "paused",
    });
    await running;
    assert.equal(calls, 1);
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks")).rows[0].status,
      "paused",
    );
    await f.service.call("a", f.run, {
      operation: "responsibility_update",
      id,
      baseRevision: 1,
      status: "active",
    });
    await f.worker.tick();
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_investigations",
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks")).rows[0].status,
      "paused",
    );
  } finally {
    await f.pg.close();
  }
});
test("each meeting occurrence has independent preparation when another occurrence is cancelled", async () => {
  const f = await fixture();
  try {
    const start = new Date(f.clock().getTime() + 3600000).toISOString();
    let cancelled = "";
    const events = ["one", "two"].map((id) => ({
      id,
      title: id,
      start: { dateTime: start },
      end: { dateTime: new Date(Date.parse(start) + 3600000).toISOString() },
      status: "confirmed",
      attendees: [{ email: "guest@external.example" }],
    }));
    const calendar = {
      list: async () => ({
        truncated: false,
        events: events.map((e) => ({
          ...e,
          status: e.id === cancelled ? "cancelled" : "confirmed",
        })),
      }),
    } as any;
    const service = new Responsibilities(f.db, { calendar }, f.clock),
      worker = new ResponsibilityWorker(
        service,
        () => true,
        { calendar },
        f.clock,
      );
    const proposal = await service.call("a", f.run, {
      operation: "responsibility_create",
      spec: {
        ...f.spec,
        parcelIds: [],
        gmail: undefined,
        calendar: { leadHours: 2, internalDomains: ["internal.example"] },
        end: "until_cancelled",
      },
    });
    await service.confirm("a", proposal.approvalId, true);
    await worker.tick();
    const first = (
        await f.db.query("SELECT id FROM work_tasks WHERE status='queued'")
      ).rows[0].id,
      scope = await service.scope("a", first);
    assert.equal(scope!.candidates.length, 1);
    cancelled = scope!.candidates[0].payload.event.id;
    await complete(f, { evidence: [scope!.candidates[0].source_key] });
    let sends = 0;
    const delivery = new ResponsibilityDelivery(
      service,
      () => true,
      async () => ({ message_id: ++sends }),
      f.clock,
      calendar,
    );
    await delivery.tick();
    assert.equal(sends, 0);
    await worker.tick();
    const second = (
        await f.db.query("SELECT id FROM work_tasks WHERE status='queued'")
      ).rows[0].id,
      next = await service.scope("a", second);
    assert.equal(next!.candidates.length, 1);
    assert.notEqual(next!.candidates[0].payload.event.id, cancelled);
    await complete(f, { evidence: [next!.candidates[0].source_key] });
    await delivery.tick();
    assert.equal(sends, 1);
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_investigations",
        )
      ).rows[0].n,
      2,
    );
  } finally {
    await f.pg.close();
  }
});
test("ongoing Calendar events cannot receive preparation after their start", async () => {
  const f = await fixture();
  try {
    const start = new Date(f.clock().getTime() + 3600000).toISOString();
    const event = {
      id: "one",
      title: "Meeting",
      start: { dateTime: start },
      end: { dateTime: new Date(Date.parse(start) + 3600000).toISOString() },
      status: "confirmed",
      attendees: [{ email: "guest@external.example" }],
    };
    const calendar = {
        list: async () => ({ truncated: false, events: [event] }),
      } as any,
      service = new Responsibilities(f.db, { calendar }, f.clock),
      worker = new ResponsibilityWorker(
        service,
        () => true,
        { calendar },
        f.clock,
      );
    const proposal = await service.call("a", f.run, {
      operation: "responsibility_create",
      spec: {
        ...f.spec,
        parcelIds: [],
        gmail: undefined,
        calendar: { leadHours: 2, internalDomains: [] },
        end: "until_cancelled",
      },
    });
    await service.confirm("a", proposal.approvalId, true);
    await worker.tick();
    const key = (
      await f.db.query("SELECT source_key FROM responsibility_candidates")
    ).rows[0].source_key;
    await complete(f, { evidence: [key] });
    f.time(new Date(Date.parse(start) + 600000));
    let sends = 0;
    await new ResponsibilityDelivery(
      service,
      () => true,
      async () => ({ message_id: ++sends }),
      f.clock,
      calendar,
    ).tick();
    assert.equal(sends, 0);
    assert.equal(
      (await f.db.query("SELECT reason FROM responsibility_findings")).rows[0]
        .reason,
      "meeting_elapsed",
    );
  } finally {
    await f.pg.close();
  }
});
test("a confirmation racing lifecycle mutation rejects stale pause without suppressing new-revision findings", async () => {
  const f = await fixture();
  try {
    const id = await f.create({
      parcelIds: [],
      gmail: undefined,
      schedule: "every 1h",
      end: "until_cancelled",
    });
    const proposal = await f.service.call("a", f.run, {
      operation: "responsibility_update",
      id,
      baseRevision: 1,
      spec: {
        ...f.spec,
        parcelIds: [],
        gmail: undefined,
        schedule: "every 1h",
        end: "until_cancelled",
        title: "New revision",
      },
    });
    let intercepted = false;
    const proxy = {
      query: async (sql: string, args?: unknown[]) => {
        const result = await f.db.query(sql, args);
        if (
          !intercepted &&
          sql.startsWith("SELECT * FROM responsibilities WHERE id=")
        ) {
          intercepted = true;
          await f.service.confirm("a", proposal.approvalId, true);
          await f.db.query(
            `INSERT INTO responsibility_findings(id,user_id,responsibility_id,revision,payload,decision,reason,fact_key,due_at,state) VALUES($1,'a',$2,2,'{"reply":"New revision update"}','now','notify','new',now(),'pending')`,
            [randomUUID(), id],
          );
        }
        return result;
      },
      transaction: f.pg.transaction.bind(f.pg),
    } as any;
    const service = new Responsibilities(proxy, {}, f.clock);
    let interrupted = false;
    service.onInactive = async () => {
      interrupted = true;
    };
    await assert.rejects(
      () =>
        service.call("a", f.run, {
          operation: "responsibility_update",
          id,
          baseRevision: 1,
          status: "paused",
        }),
      /changed concurrently/,
    );
    const row = (await f.service.list("a"))[0];
    assert.equal(row.revision, 2);
    assert.equal(row.status, "active");
    assert.equal(interrupted, false);
    assert.equal(
      (await f.db.query("SELECT state FROM responsibility_findings")).rows[0]
        .state,
      "pending",
    );
  } finally {
    await f.pg.close();
  }
});
test("first-match monitoring survives an irrelevant candidate and closes only on evidenced fulfillment", async () => {
  const f = await fixture();
  try {
    const id = await f.create({ parcelIds: [], end: "first_match" });
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    await complete(f, {
      changed: "",
      resolved: false,
      proposedAttention: "drop",
    });
    assert.equal((await f.service.list("a"))[0].status, "active");
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_findings WHERE closing",
        )
      ).rows[0].n,
      0,
    );
    f.setHits([{ id: "abd", threadId: "def" }]);
    await f.due();
    await f.worker.tick();
    await complete(f, {
      changed: "The appointment confirmation arrived",
      resolved: true,
      evidence: ["gmail:primary:abd"],
      factKey: "appointment confirmed",
    });
    assert.equal((await f.service.list("a"))[0].status, "resolved");
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_findings WHERE closing",
        )
      ).rows[0].n,
      1,
    );
  } finally {
    await f.pg.close();
  }
});
test("Resolved suppresses a saved Later reminder and rejects Later feedback after resolution", async () => {
  const f = await fixture();
  try {
    const id = await f.create({ parcelIds: [], end: "until_cancelled" }),
      finding = randomUUID();
    await f.db.query(
      `INSERT INTO responsibility_findings(id,user_id,responsibility_id,revision,payload,decision,reason,fact_key,state,message_id) VALUES($1,'a',$2,1,'{"reply":"Saved update"}','now','notify','saved','sent',99)`,
      [finding, id],
    );
    let sends = 0;
    const delivery = new ResponsibilityDelivery(
      f.service,
      () => true,
      async () => ({ message_id: ++sends }),
      f.clock,
    );
    await delivery.feedback("a", finding, 99, "later");
    await delivery.feedback("a", finding, 99, "resolved");
    f.time(new Date(f.clock().getTime() + 7200000));
    await delivery.tick();
    assert.equal(sends, 0);
    assert.equal(
      (
        await f.db.query(
          "SELECT state FROM responsibility_findings WHERE reason='owner_resolved'",
        )
      ).rows[0].state,
      "suppressed",
    );
    const another = randomUUID();
    await f.db.query(
      `INSERT INTO responsibility_findings(id,user_id,responsibility_id,revision,payload,decision,reason,fact_key,state,message_id) VALUES($1,'a',$2,1,'{"reply":"Earlier update"}','now','notify','earlier','sent',100)`,
      [another, id],
    );
    await delivery.feedback("a", another, 100, "later");
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_findings WHERE reason='owner_later' AND state='pending'",
        )
      ).rows[0].n,
      0,
    );
  } finally {
    await f.pg.close();
  }
});
test("all allowed owners receive expiry sweeps even beyond fifty unrelated active concerns", async () => {
  const f = await fixture();
  try {
    for (let i = 0; i < 50; i++)
      await f.create({
        parcelIds: [],
        gmail: undefined,
        schedule: "every 1h",
        end: "until_cancelled",
        title: "Long lived " + i,
      });
    const run = randomUUID();
    await f.db.query(
      "INSERT INTO work_turns(run_id,user_id,request) VALUES($1,'b','watch until tomorrow')",
      [run],
    );
    const proposal = await f.service.call("b", run, {
      operation: "responsibility_create",
      spec: {
        ...f.spec,
        parcelIds: [],
        gmail: undefined,
        schedule: "every 1h",
        end: "date",
        expiresAt: new Date(f.clock().getTime() + 60000).toISOString(),
      },
    });
    await f.service.confirm("b", proposal.approvalId, true);
    f.time(new Date(f.clock().getTime() + 120000));
    await new ResponsibilityWorker(f.service, () => true, {}, f.clock).tick();
    assert.equal((await f.service.list("b"))[0].status, "expired");
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibilities WHERE status='active'",
        )
      ).rows[0].n,
      50,
    );
  } finally {
    await f.pg.close();
  }
});
test("active concerns stay visible and completed concerns remain accessible through bounded pages", async () => {
  const f = await fixture();
  try {
    const active = await f.create({
      parcelIds: [],
      gmail: undefined,
      schedule: "every 1h",
      end: "until_cancelled",
    });
    for (let i = 0; i < 50; i++) {
      const id = await f.create({
        parcelIds: [],
        gmail: undefined,
        schedule: "every 1h",
        end: "until_cancelled",
        title: "Finished " + i,
      });
      await f.service.call("a", f.run, {
        operation: "responsibility_update",
        id,
        baseRevision: 1,
        status: "cancelled",
      });
    }
    const first = await f.service.list("a");
    assert.equal(first.length, 50);
    assert.equal(first[0].id, active);
    const last = await f.service.list("a", 50);
    assert.equal(last.length, 1);
    assert.equal(last[0].status, "cancelled");
    assert.ok((await f.service.history("a", last[0].id)).responsibility);
  } finally {
    await f.pg.close();
  }
});
test("expired scopes admit no new checks, launches or dispatch and stop an already queued investigation", async () => {
  const f = await fixture();
  try {
    const id = await f.create({
      parcelIds: [],
      end: "date",
      expiresAt: new Date(f.clock().getTime() + 60000).toISOString(),
    });
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    const task = (await f.db.query("SELECT id FROM work_tasks")).rows[0].id,
      run = randomUUID();
    await f.db.query(
      "INSERT INTO work_turns(run_id,user_id,request,task_id,background) VALUES($1,'a','investigate',$2,true)",
      [run, task],
    );
    const assistant = new Assistant(
      f.db,
      { run: async () => assert.fail("expired model execution") } as any,
      new JobTools(
        f.db,
        { call: async () => ({}) },
        f.gmail as any,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        f.service,
      ),
      { responsibilities: true, gmail: true },
    );
    f.service.onInactive = (user, concern) =>
      assistant.interruptResponsibility(user, concern);
    f.time(new Date(f.clock().getTime() + 120000));
    await assert.rejects(
      () =>
        f.service.authorize("a", run, {
          operation: "gmail_read",
          messageId: "abc",
        }),
      /expired/,
    );
    const before = f.polls();
    f.setHits([{ id: "abd", threadId: "def" }]);
    await f.due();
    await f.worker.tick();
    assert.equal(f.polls(), before);
    assert.equal((await f.service.list("a"))[0].status, "expired");
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks")).rows[0].status,
      "paused",
    );
    await f.worker.launch("a");
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_investigations",
        )
      ).rows[0].n,
      1,
    );
    await assert.rejects(() => assistant.grant("a", task));
  } finally {
    await f.pg.close();
  }
});
test("malformed Calendar collections and members cannot become healthy empty monitoring checks", async () => {
  const f = await fixture();
  try {
    let items: unknown = "malformed";
    const calendar = new CalendarTools(
      {
        owner: "a",
        email: "fixture@example.com",
        clientId: "fixture",
        clientSecret: "fixture",
        refreshToken: "fixture",
      },
      (async (input: unknown) => {
        const url = String(input);
        return Response.json(
          url.includes("oauth2.googleapis.com")
            ? { access_token: "fixture" }
            : url.includes("/userinfo")
              ? { email: "fixture@example.com" }
              : { items },
        );
      }) as typeof fetch,
    );
    const service = new Responsibilities(f.db, { calendar }, f.clock),
      worker = new ResponsibilityWorker(
        service,
        () => true,
        { calendar },
        f.clock,
      ),
      p = await service.call("a", f.run, {
        operation: "responsibility_create",
        spec: {
          ...f.spec,
          parcelIds: [],
          gmail: undefined,
          calendar: { leadHours: 2, internalDomains: [] },
          end: "until_cancelled",
        },
      });
    await service.confirm("a", p.approvalId, true);
    await worker.tick();
    let trigger = (await f.db.query("SELECT * FROM responsibility_triggers"))
      .rows[0];
    assert.equal(trigger.health, "degraded");
    assert.equal(trigger.last_success, null);
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM work_tasks")).rows[0].n,
      0,
    );
    items = [null];
    await f.due();
    await worker.tick();
    trigger = (await f.db.query("SELECT * FROM responsibility_triggers"))
      .rows[0];
    assert.equal(trigger.health, "degraded");
    assert.equal(trigger.last_success, null);
  } finally {
    await f.pg.close();
  }
});
test("resumed responsibility context keeps isolated background history but excludes a later foreground-bound run", async () => {
  const f = await fixture();
  try {
    await f.create({ parcelIds: [], end: "until_cancelled" });
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    const task = (await f.db.query("SELECT id FROM work_tasks")).rows[0].id,
      background = randomUUID(),
      foreground = randomUUID();
    for (const [run, bg, minutes, content] of [
      [background, true, 2, "ISOLATED_BACKGROUND_REFERENCE"],
      [foreground, false, 1, "UNRELATED_FOREGROUND_SECRET"],
    ] as const) {
      await f.db.query(
        "INSERT INTO runtime_runs(id,user_id,task_id,state,stop_reason,started_at) VALUES($1,'a',$2,'stopped','awaiting_user',now()-$3::int*interval '1 minute')",
        [run, task, minutes],
      );
      await f.db.query(
        "INSERT INTO work_turns(run_id,user_id,request,task_id,background) VALUES($1,'a','previous run',$2,$3)",
        [run, task, bg],
      );
      await new HistoryStore(f.db).append("a", run, 0, [
        { role: "user", content },
      ]);
    }
    const assistant = new Assistant(
      f.db,
      {
        run: async (req) => {
          assert.match(
            JSON.stringify(req.history),
            /ISOLATED_BACKGROUND_REFERENCE/,
          );
          assert.doesNotMatch(
            JSON.stringify(req.history),
            /UNRELATED_FOREGROUND_SECRET/,
          );
          return {
            reply: "Paused safely.",
            history: req.history,
            stopReason: "awaiting_user",
          };
        },
      },
      new JobTools(
        f.db,
        { call: async () => ({}) },
        f.gmail as any,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        f.service,
      ),
      { responsibilities: true, gmail: true },
    );
    await assistant.resumeDetailed("a", task);
  } finally {
    await f.pg.close();
  }
});
test("source checks revalidate expiry after waiting for an earlier source in the same tick", async () => {
  const f = await fixture();
  try {
    let calls = 0;
    const source = {
      ...f.gmail,
      poll: async () => {
        calls++;
        if (calls === 1) f.time(new Date(f.clock().getTime() + 120000));
        return { messages: [] };
      },
    } as any;
    const service = new Responsibilities(f.db, { gmail: source }, f.clock),
      worker = new ResponsibilityWorker(
        service,
        () => true,
        { gmail: source },
        f.clock,
      ),
      expiry = new Date(f.clock().getTime() + 60000).toISOString();
    for (let i = 0; i < 2; i++) {
      const p = await service.call("a", f.run, {
        operation: "responsibility_create",
        spec: {
          ...f.spec,
          parcelIds: [],
          end: "date",
          expiresAt: expiry,
          title: "Expiry " + i,
        },
      });
      await service.confirm("a", p.approvalId, true);
    }
    await worker.tick();
    assert.equal(calls, 1);
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibility_triggers WHERE health='degraded'",
        )
      ).rows[0].n,
      0,
    );
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM responsibilities WHERE status='expired'",
        )
      ).rows[0].n,
      2,
    );
  } finally {
    await f.pg.close();
  }
});
test("issue 507: a watch run that read no source records could not check, tells the owner once per streak, never unchanged", async () => {
  const f = await fixture();
  try {
    const id = await f.create({
      parcelIds: [],
      gmail: undefined,
      schedule: "every 1h",
      publicQuery: "synthetic product restock",
      end: "first_match",
    });
    let sends = 0;
    const texts: string[] = [];
    const delivery = new ResponsibilityDelivery(
      f.service,
      () => true,
      async (_u: string, finding: any) => {
        texts.push(JSON.stringify(finding));
        return { message_id: ++sends };
      },
      f.clock,
    );
    const next = async () => {
      f.time(new Date(f.clock().getTime() + 3600000));
      await f.due();
      await f.worker.tick();
    };
    await f.due();
    await f.worker.tick();
    // The model claims nothing changed, and even proposes resolution, but read nothing.
    await complete(
      f,
      { changed: "", proposedAttention: "quiet", resolved: true },
      true,
    );
    await delivery.tick();
    let history = await f.service.history("a", id);
    assert.equal(history.findings[0].reason, "could_not_check");
    assert.equal(history.findings[0].payload.couldNotCheck, true);
    assert.equal(history.findings[0].payload.changed, "");
    assert.equal(history.responsibility.status, "active");
    assert.equal(sends, 1);
    assert.match(texts[0] ?? "", /couldn’t check/);
    // A second run that also could not check stays quiet.
    await next();
    await complete(f, { changed: "", proposedAttention: "quiet" }, true);
    await delivery.tick();
    history = await f.service.history("a", id);
    assert.equal(history.findings[0].reason, "could_not_check");
    assert.equal(history.findings[0].decision, "quiet");
    assert.equal(sends, 1);
    // A run that searched and saw no change is unchanged again.
    await next();
    await complete(f, { changed: "", proposedAttention: "quiet" });
    history = await f.service.history("a", id);
    assert.equal(history.findings[0].reason, "not_actionable");
    // The model can say it could not see the thing even after a successful search,
    // and after a working check the next failure is a new streak and is told.
    await next();
    await complete(f, {
      changed: "",
      proposedAttention: "quiet",
      couldNotCheck: true,
    });
    await delivery.tick();
    history = await f.service.history("a", id);
    assert.equal(history.findings[0].reason, "could_not_check");
    assert.equal(sends, 2);
  } finally {
    await f.pg.close();
  }
});
test("issue 507: a watch may read the exact https links its confirmed outcome or publicQuery names", async () => {
  const f = await fixture();
  try {
    await f.create({
      parcelIds: [],
      gmail: undefined,
      schedule: "every 2h",
      outcome:
        "Tell me when the status on https://tracking.example.com/item/123. changes",
      publicQuery: "example item 123 status",
      end: "until_cancelled",
    });
    await f.due();
    await f.worker.tick();
    const task = (await f.db.query("SELECT id FROM work_tasks")).rows[0].id,
      run = randomUUID();
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id,task_id) VALUES($1,'a',$2)",
      [run, task],
    );
    await f.db.query(
      "INSERT INTO work_turns(run_id,user_id,request,task_id,background) VALUES($1,'a','research',$2,true)",
      [run, task],
    );
    // Trailing sentence punctuation is not part of the link.
    await f.service.authorize("a", run, {
      operation: "web_read",
      url: "https://tracking.example.com/item/123",
    });
    await assert.rejects(
      () =>
        f.service.authorize("a", run, {
          operation: "web_read",
          url: "https://tracking.example.com/item/456",
        }),
      /exact URLs/,
    );
  } finally {
    await f.pg.close();
  }
});
test("issue 507: the card words the end condition plainly and lists links it reads; the create description states a watch's reach", () => {
  const card = preview(
    responsibilitySpec.parse({
      title: "Synthetic parcel",
      outcome: "Follow https://carrier.example.com/track/ABC until delivered",
      schedule: "every 2h",
      notifyWhen: "A new scan",
      end: "first_match",
    }),
  );
  assert.match(card, /Ends: after the first finding that fulfils the outcome/);
  assert.doesNotMatch(card, /first_match/);
  assert.match(
    card,
    /Pages it may read directly: https:\/\/carrier\.example\.com\/track\/ABC/,
  );
  assert.match(
    preview(
      responsibilitySpec.parse({
        title: "x",
        outcome: "x",
        parcelIds: [randomUUID()],
        notifyWhen: "x",
        end: "all_parcels_terminal",
      }),
    ),
    /Ends: when every watched parcel is delivered, cancelled or archived/,
  );
  const create = runtimeContext({ responsibilities: true }, null).tools.find(
    (t) => t.name === "responsibility_create",
  )!;
  assert.match(create.description, /no browser/);
  assert.match(create.description, /routine_create/);
  assert.match(create.description, /parcelIds/);
  const end = (create.parameters as any).properties.spec.properties.end;
  assert.match(end.description, /all_parcels_terminal: .*until delivered/);
  assert.match(end.description, /first_match: /);
});
test("issue 507: responsibility_report takes the finding's fields flat, and a failed report stops a finish_turn in the same step", async () => {
  const f = await fixture();
  try {
    await f.create();
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    f.time(new Date(f.clock().getTime() + 60000));
    const task = (await f.db.query("SELECT * FROM work_tasks")).rows[0];
    const report = {
      changed: "",
      matters: "Nothing new",
      understanding: "Still in transit",
      reply: "No change to the parcel.",
      evidence: [],
      factKey: "in transit",
      proposedAttention: "quiet",
    };
    const steps: any[][] = [
      [{ operation: "gmail_read", messageId: "abc", account: "primary" }],
      // The incident's shape: a garbled report and a finish in one step.
      [
        {
          operation: "responsibility_report",
          ...report,
          finding: "<parameter",
        },
        { operation: "finish_turn", reply: "Done.", reason: "answer" },
      ],
      [
        { operation: "responsibility_report", ...report },
        { operation: "finish_turn", reply: "Done.", reason: "answer" },
      ],
    ];
    let index = 0;
    let reportTool: any;
    const results: string[] = [];
    const assistant = new Assistant(
      f.db,
      new CustomAgent({
        generate: async (input) => {
          reportTool = input.tools.find(
            (t) => t.name === "responsibility_report",
          );
          for (const m of input.messages)
            if (m.role === "tool") results.push(String(m.content));
          return {
            message: {
              role: "assistant",
              content: null,
              tool_calls: steps[index++].map(({ operation, ...args }) => ({
                id: randomUUID(),
                type: "function",
                function: { name: operation, arguments: JSON.stringify(args) },
              })),
            },
          };
        },
      }),
      new JobTools(
        f.db,
        {
          call: async () => {
            throw new Error("unwanted web");
          },
        },
        f.gmail as any,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        f.service,
      ),
      { responsibilities: true, gmail: true, parcels: true, mailIndex: true },
    );
    const work = new WorkWorker(
      f.db,
      (u, t) => assistant.resumeDetailed(u, t, async () => {}),
      async () => {
        throw new Error("generic send forbidden");
      },
      (u, t, p) => f.worker.capture(u, t, p),
    );
    await work.tick();
    assert.equal(index, 3, "the failed step's finish_turn did not end the run");
    assert.ok(reportTool.parameters.properties.factKey);
    assert.ok(!reportTool.parameters.properties.finding);
    assert.ok(
      results.some((r) => /Not finished: responsibility_report/.test(r)),
    );
    const row = (
      await f.db.query(
        "SELECT status,pause_reason FROM work_tasks WHERE id=$1",
        [task.id],
      )
    ).rows[0];
    assert.equal(row.status, "done");
    assert.equal(
      (
        await f.db.query(
          "SELECT finding->>'factKey' k FROM responsibility_investigations WHERE task_id=$1",
          [task.id],
        )
      ).rows[0].k,
      "in transit",
    );
  } finally {
    await f.pg.close();
  }
});

const scheduled = {
  parcelIds: [],
  gmail: undefined,
  schedule: "every 1h",
  end: "until_cancelled",
};
const candidates = async (f: Awaited<ReturnType<typeof fixture>>) =>
  (
    await f.db.query(
      "SELECT source_key,task_id FROM responsibility_candidates ORDER BY source_key",
    )
  ).rows;
const tasks = async (f: Awaited<ReturnType<typeof fixture>>) =>
  (await f.db.query("SELECT id,status FROM work_tasks ORDER BY created_at"))
    .rows;

test("a watch blocked by a paused investigation says so and queues no more schedule slots", async () => {
  const f = await fixture();
  try {
    const id = await f.create(scheduled);
    await f.due();
    await f.worker.tick();
    const [task] = await tasks(f);
    // A queued or running investigation finishes by itself: the watch is healthy.
    assert.equal((await f.service.list("a"))[0].health, "healthy");
    assert.deepEqual(await blockedWatches(f.db, "a"), []);
    const lastSuccess = async () =>
      (
        await f.db.query("SELECT last_success FROM responsibility_triggers")
      ).rows[0].last_success.toISOString();
    const succeeded = await lastSuccess();
    await f.db.query(
      "UPDATE work_tasks SET status='paused',pause_reason='finding_missing'",
    );
    for (let i = 0; i < 3; i++) {
      f.time(new Date(f.clock().getTime() + 3600000));
      await f.due();
      await f.worker.tick();
    }
    const history = await f.service.history("a", id);
    assert.deepEqual(
      history.checks.map((c: any) => [c.outcome, c.candidates]),
      [...Array(3).fill([`blocked_by:${task.id}`, 0]), ["success", 1]],
    );
    assert.equal(await lastSuccess(), succeeded);
    assert.equal((await candidates(f)).length, 1);
    // The paused task is the owner's: nothing resumed, cancelled or replaced it.
    assert.deepEqual(await tasks(f), [{ id: task.id, status: "paused" }]);
    const [listed] = await f.service.list("a");
    for (const row of [listed, history.responsibility]) {
      assert.equal(row.health, "blocked");
      assert.equal(row.degraded, false, "its sources are fine");
      assert.equal(row.blocked_by.taskId, task.id);
      assert.equal(row.blocked_by.pauseReason, "finding_missing");
    }
    const [blocked] = await blockedWatches(f.db, "a");
    assert.equal(blocked!.id, id);
    assert.equal(blocked!.title, "Synthetic delivery");
    assert.equal(blocked!.blockedBy.taskId, task.id);
    assert.deepEqual(await blockedWatches(f.db, "b"), []);
    // Cancelling the task clears the block; the next slot is checked normally.
    await f.db.query("UPDATE work_tasks SET status='cancelled'");
    assert.equal((await f.service.list("a"))[0].health, "healthy");
    assert.deepEqual(await blockedWatches(f.db, "a"), []);
    f.time(new Date(f.clock().getTime() + 3600000));
    await f.due();
    await f.worker.tick();
    assert.equal((await tasks(f)).length, 2);
  } finally {
    await f.pg.close();
  }
});

test("a backlog of schedule slots starts one investigation of the newest slot when the block clears", async () => {
  const f = await fixture();
  try {
    const id = await f.create(scheduled);
    await f.due();
    await f.worker.tick();
    await f.db.query("UPDATE work_tasks SET status='paused'");
    await f.db.query(
      `INSERT INTO responsibility_candidates(id,user_id,responsibility_id,revision,source_key,payload)
       SELECT gen_random_uuid(),'a',$1,1,'schedule:'||s,jsonb_build_object('kind','schedule','scheduledAt',s)
       FROM (SELECT to_char($2::timestamptz AT TIME ZONE 'UTC'+n*interval '2 hours','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') s FROM generate_series(1,60) n) x`,
      [id, f.clock()],
    );
    await f.worker.tick();
    assert.equal((await tasks(f)).length, 1, "still blocked");
    await f.db.query("UPDATE work_tasks SET status='cancelled'");
    await f.worker.tick();
    const launched = (await tasks(f)).find((t) => t.status === "queued")!;
    const all = await candidates(f);
    assert.deepEqual(
      all.filter((c) => c.task_id === launched.id),
      [all.at(-1)],
    );
    await complete(f, { changed: "" });
    await f.worker.tick();
    await f.worker.tick();
    assert.equal((await tasks(f)).length, 2, "older slots never launch");
  } finally {
    await f.pg.close();
  }
});

test("mail found while a watch is blocked is kept and the check still reports the block", async () => {
  const f = await fixture();
  try {
    await f.create({ parcelIds: [], end: "until_cancelled" });
    f.setHits([{ id: "abc", threadId: "def" }]);
    await f.worker.tick();
    const [task] = await tasks(f);
    await f.db.query("UPDATE work_tasks SET status='paused'");
    f.setHits([
      { id: "abd", threadId: "def" },
      { id: "abe", threadId: "def" },
    ]);
    await f.due();
    await f.worker.tick();
    const last = (
      await f.db.query(
        "SELECT outcome,candidates FROM responsibility_checks WHERE outcome<>'success'",
      )
    ).rows;
    assert.deepEqual(last, [
      { outcome: `blocked_by:${task.id}`, candidates: 2 },
    ]);
    await f.db.query("UPDATE work_tasks SET status='cancelled'");
    await f.worker.tick();
    const launched = (await tasks(f)).find((t) => t.status === "queued")!;
    assert.equal(
      (await candidates(f)).filter((c) => c.task_id === launched.id).length,
      2,
      "every message is investigated",
    );
  } finally {
    await f.pg.close();
  }
});
