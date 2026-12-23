import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { migratedPGlite } from "./helpers/pglite.js";
import {
  RoutineTools,
  RoutineScheduler,
  RoutineDelivery,
  dueWindow,
} from "../src/routines.js";
import { ScheduleParser } from "../src/schedule.js";
import { ensureUser, type Database } from "../src/db.js";
import { action } from "../src/protocol.js";
import { WorkWorker } from "../src/work-worker.js";
import { recoverRuntime } from "../src/execution.js";
import type { ShellResult } from "../src/shell-tool.js";
import { commandNotifier, commandWaker } from "../src/tool-bridge.js";
import { taskDelivery } from "../src/delivery-routing.js";

async function fixture() {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  await ensureUser(db, "a");
  await ensureUser(db, "b");
  const run = randomUUID();
  await db.query(
    "INSERT INTO work_turns(run_id,user_id,request) VALUES($1,'a','schedule a routine')",
    [run],
  );
  const now = new Date();
  const tools = new RoutineTools(db, new ScheduleParser(() => now));
  const create = async (
    schedule = "every 1h",
    missedPolicy: "latest" | "skip" = "latest",
  ) =>
    tools.call("a", run, {
      operation: "routine_create",
      name: "Read updates",
      instruction:
        "Research updates using enabled specialists, cite evidence and report uncertainty.",
      schedule,
      missedPolicy,
    });
  return { pg, db, run, tools, create, now };
}
test("routines validate ownership, foreground authority and schedule changes", async () => {
  const f = await fixture();
  try {
    const r = await f.create();
    assert.equal(r.parsed.kind, "interval");
    await assert.rejects(() =>
      f.tools.call("b", f.run, {
        operation: "routine_update",
        id: r.id,
        status: "paused",
      }),
    );
    assert.deepEqual(
      await f.tools.call("b", f.run, {
        operation: "routine_history",
        id: r.id,
      }),
      [],
    );
    // No hourly minimum since journal 214; one minute is the finest step.
    assert.equal((await f.create("every 5m")).parsed.minutes, 5);
    assert.equal((await f.create("*/5 * * * *")).parsed.kind, "cron");
    await assert.rejects(() => f.create("every 0.5m"), /one minute/);
    await f.db.query("UPDATE work_turns SET background=true WHERE run_id=$1", [
      f.run,
    ]);
    await assert.rejects(() => f.create(), /foreground/);
    await f.db.query("UPDATE work_turns SET background=false WHERE run_id=$1", [
      f.run,
    ]);
    const paused = await f.tools.call("a", f.run, {
      operation: "routine_update",
      id: r.id,
      status: "paused",
    });
    assert.equal(paused.status, "paused");
    const resumed = await f.tools.call("a", f.run, {
      operation: "routine_update",
      id: r.id,
      status: "scheduled",
      schedule: "daily at 11pm",
    });
    assert.equal(resumed.parsed.expr, "0 23 * * *");
    assert.throws(() =>
      action.parse({
        operation: "routine_create",
        name: "x",
        instruction: "x",
        schedule: "in 1h",
        user: "b",
      }),
    );
  } finally {
    await f.pg.close();
  }
});
test("due occurrences atomically create exact task snapshots once; overlap and downtime do not flood", async () => {
  const f = await fixture();
  try {
    const r = await f.create();
    const first = new Date(f.now.getTime() - 7200000);
    await f.db.query("UPDATE agent_routines SET next_run=$2 WHERE id=$1", [
      r.id,
      first,
    ]);
    const scheduler = new RoutineScheduler(
      f.db,
      () => true,
      () => f.now,
    );
    await Promise.all([scheduler.tick(), scheduler.tick()]);
    let o = (await f.db.query("SELECT * FROM routine_occurrences")).rows;
    assert.equal(o.length, 1);
    assert.equal(o[0].disposition, "launched");
    assert.ok(o[0].task_id);
    const t = (await f.db.query("SELECT * FROM work_tasks")).rows[0];
    assert.equal(t.status, "queued");
    assert.match(t.request, /Research updates/);
    assert.equal(
      (await f.db.query("SELECT * FROM work_revisions")).rows.length,
      1,
    );
    await f.tools.call("a", f.run, {
      operation: "routine_update",
      id: r.id,
      instruction: "Changed for future occurrences",
    });
    assert.match(
      (await f.db.query("SELECT request FROM work_tasks")).rows[0].request,
      /Research updates/,
    );
    await new RoutineScheduler(
      f.db,
      () => true,
      () => new Date(f.now.getTime() + 3600000),
    ).tick();
    o = (
      await f.db.query("SELECT * FROM routine_occurrences ORDER BY created_at")
    ).rows;
    assert.equal(o.length, 2);
    assert.equal(o[1].disposition, "overlap");
    assert.equal((await f.db.query("SELECT * FROM work_tasks")).rows.length, 1);
    const skip = await f.create("in 1h", "skip");
    await f.db.query("UPDATE agent_routines SET next_run=$2 WHERE id=$1", [
      skip.id,
      first,
    ]);
    await scheduler.tick();
    assert.equal(
      (
        await f.db.query(
          "SELECT disposition FROM routine_occurrences WHERE routine_id=$1",
          [skip.id],
        )
      ).rows[0].disposition,
      "missed",
    );
    assert.equal(
      (
        await f.db.query("SELECT status FROM agent_routines WHERE id=$1", [
          skip.id,
        ])
      ).rows[0].status,
      "completed",
    );
  } finally {
    await f.pg.close();
  }
});
test("scheduled work saves output then delivers independently; ambiguous sends never replay work", async () => {
  const f = await fixture();
  try {
    const r = await f.create("in 1h");
    await f.db.query(
      "UPDATE agent_routines SET next_run=now()-interval '1 minute' WHERE id=$1",
      [r.id],
    );
    await new RoutineScheduler(f.db, () => true).tick();
    let executions = 0,
      sends = 0;
    const delivery = new RoutineDelivery(f.db, async () => {
      sends++;
      throw new Error("ambiguous Telegram result");
    });
    const worker = new WorkWorker(
      f.db,
      async (user, id) => {
        executions++;
        const run = randomUUID();
        await f.db.query(
          "INSERT INTO runtime_runs(id,user_id,task_id,state,stop_reason) VALUES($1,$2,$3,'stopped','answer')",
          [run, user, id],
        );
        return { reply: "Saved report", runId: run };
      },
      async () => {
        throw Error("Must use durable delivery");
      },
      (user, id, p) => delivery.capture(user, id, p),
    );
    await worker.tick();
    assert.equal(sends, 0);
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks")).rows[0].status,
      "done",
    );
    assert.equal(
      (await f.db.query("SELECT state FROM routine_deliveries")).rows[0].state,
      "pending",
    );
    await delivery.tick();
    await delivery.tick();
    await worker.tick();
    assert.equal(executions, 1);
    assert.equal(sends, 1);
    assert.equal(
      (await f.db.query("SELECT state FROM routine_deliveries")).rows[0].state,
      "uncertain",
    );
    const history = await f.tools.call("a", f.run, {
      operation: "routine_history",
      id: r.id,
    });
    assert.equal(history[0].deliveries[0].result.reply, "Saved report");
    await f.db.query("UPDATE routine_deliveries SET state='sending'");
    await delivery.recover();
    assert.equal(
      (await f.db.query("SELECT state FROM routine_deliveries")).rows[0].state,
      "uncertain",
    );
  } finally {
    await f.pg.close();
  }
});
test("restart preserves occurrence and pauses execution instead of repeating uncertain writes", async () => {
  const f = await fixture();
  try {
    const r = await f.create();
    await f.db.query(
      "UPDATE agent_routines SET next_run=now()-interval '1 minute' WHERE id=$1",
      [r.id],
    );
    await new RoutineScheduler(f.db, () => true).tick();
    const task = (await f.db.query("SELECT * FROM work_tasks")).rows[0];
    const run = randomUUID();
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id,task_id) VALUES($1,$2,$3)",
      [run, "a", task.id],
    );
    await f.db.query(
      "INSERT INTO runtime_calls(id,run_id,call_id,operation,arguments,is_write) VALUES($1,$2,'1','calendar_draft','{}',true)",
      [randomUUID(), run],
    );
    await recoverRuntime(f.db);
    assert.equal(
      (await f.db.query("SELECT pause_reason FROM work_tasks")).rows[0]
        .pause_reason,
      "uncertain_write",
    );
    await new RoutineScheduler(f.db, () => true).tick();
    assert.equal((await f.db.query("SELECT * FROM work_tasks")).rows.length, 1);
  } finally {
    await f.pg.close();
  }
});
test("a restart keeps a background task that had not started, and pauses one that had", async () => {
  const f = await fixture();
  try {
    // A routine's occurrence, launched and waiting for the worker.
    const r = await f.create();
    await f.db.query(
      "UPDATE agent_routines SET next_run=now()-interval '1 minute' WHERE id=$1",
      [r.id],
    );
    await new RoutineScheduler(f.db, () => true).tick();
    const routineTask = (await f.db.query("SELECT id FROM work_tasks")).rows[0]
      .id;
    // A turn a command asked for with `chief wake`, also waiting.
    await commandWaker(f.db)(
      { user: "a", run: randomUUID() },
      "The export finished.",
    );
    const task = (
      context: Record<string, unknown>,
      status = "queued",
      passes = 0,
    ) => {
      const id = randomUUID();
      return f.db
        .query(
          "INSERT INTO work_tasks(id,user_id,objective,request,status,passes,delivery_context) VALUES($1,'a','x','x',$2,$3,$4::jsonb)",
          [id, status, passes, JSON.stringify(context)],
        )
        .then(() => id);
    };
    // Under way in one sense or another: a pass already ran, a run exists, or it was running.
    const hadPass = await task({}, "queued", 1);
    const hadRun = await task({});
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id,task_id,state,stop_reason) VALUES($1,'a',$2,'stopped','answer')",
      [randomUUID(), hadRun],
    );
    const running = await task({}, "running", 1);
    const active = await task({}, "active");
    // A watch's investigation that had not started is kept as well (journal 235).
    const watch = await task({ source: "responsibility" });

    await recoverRuntime(f.db);
    const state = async (id: string) => {
      const row = (
        await f.db.query(
          "SELECT status,pause_reason FROM work_tasks WHERE id=$1",
          [id],
        )
      ).rows[0];
      return [row.status, row.pause_reason];
    };
    const woken = (
      await f.db.query(
        "SELECT id FROM work_tasks WHERE delivery_context->>'source'='command'",
      )
    ).rows[0].id;
    assert.deepEqual(await state(routineTask), ["queued", null]);
    assert.deepEqual(await state(woken), ["queued", null]);
    assert.deepEqual(await state(watch), ["queued", null]);
    for (const id of [hadPass, hadRun, running, active])
      assert.deepEqual(await state(id), ["paused", "restart"], id);

    // The worker then runs the three that were kept, and nothing else.
    const ran: string[] = [];
    await new WorkWorker(
      f.db,
      async (_user, id) => {
        ran.push(id);
        return "done";
      },
      async () => {},
    ).tick();
    assert.deepEqual(ran.sort(), [routineTask, woken, watch].sort());
  } finally {
    await f.pg.close();
  }
});
test("time calculation preserves phase and Singapore cron with latest-only catch-up", () => {
  const f = new Date("2026-09-19T15:00:00Z"),
    now = new Date("2026-09-20T15:03:00Z");
  const a = dueWindow({ kind: "cron", expr: "0 23 * * *" }, f, now);
  assert.equal(a.due.toISOString(), "2026-09-20T15:00:00.000Z");
  assert.equal(a.next!.toISOString(), "2026-09-21T15:00:00.000Z");
  const b = dueWindow({ kind: "interval", minutes: 60 }, f, now);
  assert.equal(b.next!.toISOString(), "2026-09-20T16:00:00.000Z");
});

test("real Assistant keeps scheduled instruction isolated and preserves an approval pause", async () => {
  const { Assistant } = await import("../src/agent.js");
  const { JobTools } = await import("../src/tools.js");
  const f = await fixture();
  try {
    const r = await f.create();
    await f.db.query(
      "UPDATE agent_routines SET next_run=now()-interval '1 minute' WHERE id=$1",
      [r.id],
    );
    await new RoutineScheduler(f.db, () => true).tick();
    const task = (await f.db.query("SELECT * FROM work_tasks")).rows[0];
    const assistant = new Assistant(
      f.db,
      {
        run: async (req) => {
          assert.equal(req.history.length, 0);
          const ctx = JSON.parse(req.runtime!.context);
          assert.equal(ctx.work.task.id, task.id);
          assert.match(ctx.work.task.request, /Research updates/);
          assert.equal(ctx.conversation.lane, "job");
          await assert.rejects(
            () =>
              req.execute!({
                operation: "routine_create",
                name: "Recursive",
                instruction: "again",
                schedule: "every 1h",
                missedPolicy: "latest",
              }),
            /foreground/,
          );
          await f.db.query(
            "INSERT INTO approvals(id,user_id,run_id,operation,payload,expires_at) VALUES($1,'a',$2,'calendar_create','{}',now()+interval '15 minutes')",
            [randomUUID(), req.runId],
          );
          return {
            reply: "Please approve the draft.",
            history: [],
            stopReason: "answer",
          };
        },
      },
      new JobTools(f.db, { call: async () => ({}) }),
      { web: false },
    );
    const delivery = new RoutineDelivery(f.db, async () => {});
    const worker = new WorkWorker(
      f.db,
      (u, id) => assistant.resumeDetailed(u, id),
      async () => {},
      (u, id, p) => delivery.capture(u, id, p),
    );
    await worker.tick();
    const saved = (await f.db.query("SELECT * FROM work_tasks")).rows[0];
    assert.equal(saved.status, "paused");
    assert.equal(saved.pause_reason, "awaiting_approval");
    assert.equal(
      (await f.db.query("SELECT * FROM agent_routines")).rows.length,
      1,
    );
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int AS count FROM routine_deliveries",
        )
      ).rows[0].count,
      1,
    );
    assert.equal(
      (await f.db.query("SELECT data FROM events WHERE type='history.loaded'"))
        .rows[0].data.source,
      "task_run",
    );
  } finally {
    await f.pg.close();
  }
});

test("editing a routine cannot rewind a concurrently advanced occurrence", async () => {
  const f = await fixture();
  try {
    const r = await f.create("in 1h");
    await f.db.query(
      "UPDATE agent_routines SET next_run=now()-interval '1 minute' WHERE id=$1",
      [r.id],
    );
    let interleaved = false;
    const wrapped = {
      query: async (sql: string, values?: unknown[]) => {
        const result = await f.db.query(sql, values);
        if (
          !interleaved &&
          sql.startsWith("SELECT * FROM agent_routines WHERE id=")
        ) {
          interleaved = true;
          await new RoutineScheduler(f.db, () => true).tick();
          await f.db.query("UPDATE work_tasks SET status='done'");
        }
        return result;
      },
    } as Database;
    await assert.rejects(
      () =>
        new RoutineTools(wrapped).call("a", f.run, {
          operation: "routine_update",
          id: r.id,
          name: "Renamed",
        }),
      /changed concurrently/,
    );
    await new RoutineScheduler(f.db, () => true).tick();
    assert.equal(
      (await f.db.query("SELECT * FROM routine_occurrences")).rows.length,
      1,
    );
    assert.equal(
      (await f.db.query("SELECT status FROM agent_routines")).rows[0].status,
      "completed",
    );
  } finally {
    await f.pg.close();
  }
});
test("revoked owners cannot starve the bounded scheduler scan", async () => {
  const f = await fixture();
  try {
    const r = await f.create("in 1h");
    await f.db.query(
      "UPDATE agent_routines SET next_run=now()-interval '1 minute' WHERE id=$1",
      [r.id],
    );
    for (let i = 0; i < 20; i++)
      await f.db.query(
        "INSERT INTO agent_routines(id,user_id,name,instruction,schedule,parsed,next_run) VALUES($1,'b','Revoked','No access','in 1h','{\"kind\":\"once\"}',now()-interval '1 day')",
        [randomUUID()],
      );
    const scheduler = new RoutineScheduler(f.db, (u) => u === "a");
    await scheduler.tick();
    await scheduler.tick();
    assert.equal(
      (await f.db.query("SELECT * FROM work_tasks WHERE user_id='a'")).rows
        .length,
      1,
    );
    assert.equal(
      (await f.db.query("SELECT * FROM work_tasks WHERE user_id='b'")).rows
        .length,
      0,
    );
    assert.equal(
      (
        await f.db.query(
          "SELECT * FROM agent_routines WHERE user_id='b' AND status='paused'",
        )
      ).rows.length,
      20,
    );
  } finally {
    await f.pg.close();
  }
});

/** A routine made due now, with its occurrence and queued task. */
async function launched(f: Awaited<ReturnType<typeof fixture>>, name?: string) {
  const r = await f.create("every 5m");
  if (name)
    await f.db.query("UPDATE agent_routines SET name=$2 WHERE id=$1", [
      r.id,
      name,
    ]);
  await f.db.query(
    "UPDATE agent_routines SET next_run=now()-interval '1 second' WHERE id=$1",
    [r.id],
  );
  await new RoutineScheduler(f.db, () => true).tick();
  const task = (
    await f.db.query(
      "SELECT t.* FROM work_tasks t JOIN routine_occurrences o ON o.task_id=t.id WHERE o.routine_id=$1 ORDER BY t.created_at DESC LIMIT 1",
      [r.id],
    )
  ).rows[0];
  return { routine: r, task };
}

test("a run that failed is superseded by the next occurrence; one waiting for the owner still holds the routine", async () => {
  // Before journal 214 any occurrence whose task was not done or cancelled counted as an
  // overlap, so one failed run stopped a routine until someone cancelled that task.
  const f = await fixture();
  try {
    const { routine } = await launched(f);
    const later = (ms: number) =>
      new RoutineScheduler(
        f.db,
        () => true,
        () => new Date(Date.now() + ms),
      ).tick();
    // Still waiting to start: the next slot is an overlap.
    await later(5 * 60000);
    const dispositions = async () =>
      (
        await f.db.query(
          "SELECT disposition FROM routine_occurrences WHERE routine_id=$1 ORDER BY scheduled_at",
          [routine.id],
        )
      ).rows.map((row) => row.disposition);
    assert.deepEqual(await dispositions(), ["launched", "overlap"]);
    await f.db.query(
      "UPDATE work_tasks SET status='paused',pause_reason='failed'",
    );
    await later(10 * 60000);
    assert.deepEqual(await dispositions(), ["launched", "overlap", "launched"]);
    const statuses = async () =>
      (
        await f.db.query("SELECT status FROM work_tasks ORDER BY created_at,id")
      ).rows
        .map((row) => row.status)
        .sort();
    // The failed run is cancelled as its successor launches, so stale paused tasks do not
    // pile up (a bare /continue would become ambiguous).
    assert.deepEqual(await statuses(), ["cancelled", "queued"]);
    // A run waiting for the owner still makes the next slot an overlap, and is left alone.
    await f.db.query(
      "UPDATE work_tasks SET status='paused',pause_reason='awaiting_approval' WHERE status='queued'",
    );
    await later(15 * 60000);
    assert.deepEqual(await dispositions(), [
      "launched",
      "overlap",
      "launched",
      "overlap",
    ]);
    assert.deepEqual(await statuses(), ["cancelled", "paused"]);
  } finally {
    await f.pg.close();
  }
});

test("a run with nothing to report finishes its task and sends nothing", async () => {
  const f = await fixture();
  try {
    const { routine } = await launched(f);
    let sends = 0;
    const delivery = new RoutineDelivery(
      f.db,
      async () => {
        sends++;
      },
      async () => {
        throw new Error("a silent run must not be routed");
      },
    );
    const worker = new WorkWorker(
      f.db,
      async (user, id) => {
        const run = randomUUID();
        await f.db.query(
          "INSERT INTO runtime_runs(id,user_id,task_id,state,stop_reason) VALUES($1,$2,$3,'stopped','answer')",
          [run, user, id],
        );
        return {
          reply: "Checked the feed; no change.",
          runId: run,
          silent: true,
        };
      },
      async () => {
        throw Error("Must use durable delivery");
      },
      (user, id, p) => delivery.capture(user, id, p),
    );
    await worker.tick();
    await delivery.tick();
    assert.equal(sends, 0);
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks")).rows[0].status,
      "done",
    );
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM routine_deliveries"))
        .rows[0].n,
      0,
    );
    const history = await f.tools.call("a", f.run, {
      operation: "routine_history",
      id: routine.id,
    });
    assert.equal(history[0].task_status, "done");
    assert.equal(history[0].deliveries, null);
    // Its one line is kept on the occurrence (journal 215).
    assert.equal(history[0].output, "Checked the feed; no change.");
    assert.ok(history[0].finished_at);
  } finally {
    await f.pg.close();
  }
});

test("silent applies only to a routine's run: other background work still reports", async () => {
  const f = await fixture();
  try {
    const task = randomUUID();
    await f.db.query(
      "INSERT INTO work_tasks(id,user_id,objective,request,status) VALUES($1,'a','Research','Look into it','queued')",
      [task],
    );
    const delivery = new RoutineDelivery(f.db, async () => {});
    const worker = new WorkWorker(
      f.db,
      async (user, id) => {
        const run = randomUUID();
        await f.db.query(
          "INSERT INTO runtime_runs(id,user_id,task_id,state,stop_reason) VALUES($1,$2,$3,'stopped','answer')",
          [run, user, id],
        );
        return { reply: "Here is what I found.", runId: run, silent: true };
      },
      async () => {
        throw Error("Must use durable delivery");
      },
      (user, id, p) => delivery.capture(user, id, p),
    );
    await worker.tick();
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM work_deliveries")).rows[0]
        .n,
      1,
    );
  } finally {
    await f.pg.close();
  }
});

test("a scheduled run may change its own routine and no other", async () => {
  const f = await fixture();
  try {
    const { routine, task } = await launched(f);
    const other = await f.create("every 2h");
    const run = randomUUID();
    await f.db.query(
      "INSERT INTO work_turns(run_id,user_id,request,task_id,revision,background) VALUES($1,'a','Scheduled',$2,1,true)",
      [run, task.id],
    );
    await assert.rejects(
      () =>
        f.tools.call("a", run, {
          operation: "routine_update",
          id: other.id,
          status: "cancelled",
        }),
      /only its own routine/,
    );
    await assert.rejects(
      () =>
        f.tools.call("a", run, {
          operation: "routine_create",
          name: "Another",
          instruction: "again",
          schedule: "every 1h",
          missedPolicy: "latest",
        }),
      /foreground/,
    );
    const slower = await f.tools.call("a", run, {
      operation: "routine_update",
      id: routine.id,
      schedule: "every 1h",
    });
    assert.equal(slower.parsed.minutes, 60);
    const stopped = await f.tools.call("a", run, {
      operation: "routine_update",
      id: routine.id,
      status: "cancelled",
    });
    assert.equal(stopped.status, "cancelled");
    assert.equal(
      (
        await f.db.query("SELECT status FROM agent_routines WHERE id=$1", [
          other.id,
        ])
      ).rows[0].status,
      "scheduled",
    );
  } finally {
    await f.pg.close();
  }
});

test("background turns run together up to the worker's limit", async () => {
  const f = await fixture();
  try {
    for (const name of ["One", "Two", "Three"]) await launched(f, name);
    const running = new Set<string>();
    let most = 0;
    const order: string[] = [];
    const resume = async (_user: string, id: string) => {
      running.add(id);
      most = Math.max(most, running.size);
      order.push(id);
      await new Promise((done) => setTimeout(done, 50));
      running.delete(id);
      return "done";
    };
    await new WorkWorker(
      f.db,
      resume,
      async () => {},
      undefined,
      false,
      2,
    ).tick();
    assert.equal(most, 2);
    assert.equal(order.length, 2);
    // One at a time when the limit is one: the third task waits for the next tick.
    most = 0;
    await new WorkWorker(
      f.db,
      resume,
      async () => {},
      undefined,
      false,
      1,
    ).tick();
    assert.equal(most, 1);
    assert.equal(order.length, 3);
    assert.equal(new Set(order).size, 3);
  } finally {
    await f.pg.close();
  }
});

test("real Assistant: a routine's run is told it may stay silent, stops its own routine, and sends nothing", async () => {
  const { Assistant } = await import("../src/agent.js");
  const { JobTools } = await import("../src/tools.js");
  const f = await fixture();
  try {
    const { routine, task } = await launched(f);
    let live: any;
    const assistant = new Assistant(
      f.db,
      {
        run: async (req) => {
          const ctx = JSON.parse(req.runtime!.context);
          if (ctx.conversation.lane === "job") {
            assert.match(ctx.conversation.delivery, /silent true/);
            assert.ok(ctx.conversation.delivery.includes(routine.id));
            const { result: stopped }: any = await req.execute!({
              operation: "routine_update",
              id: routine.id,
              status: "cancelled",
            });
            assert.equal(stopped.status, "cancelled");
          } else live = ctx.conversation.delivery;
          return {
            reply: "Checked; nothing new.",
            history: req.history,
            stopReason: "answer",
            silent: true,
          };
        },
      },
      new JobTools(f.db, { call: async () => ({}) }),
      { web: false },
    );
    let sends = 0;
    const delivery = new RoutineDelivery(f.db, async () => {
      sends++;
    });
    const worker = new WorkWorker(
      f.db,
      (u, id) => assistant.resumeDetailed(u, id),
      async () => {},
      (u, id, p) => delivery.capture(u, id, p),
    );
    await worker.tick();
    await delivery.tick();
    assert.equal(sends, 0);
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks WHERE id=$1", [task.id]))
        .rows[0].status,
      "done",
    );
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM routine_deliveries"))
        .rows[0].n,
      0,
    );
    // In a conversation the same flag changes nothing: the owner asked and gets the reply.
    const answer = await assistant.turn("a", "anything new?");
    assert.equal(answer.reply, "Checked; nothing new.");
    assert.equal(answer.silent, undefined);
    assert.doesNotMatch(live, /silent/);
  } finally {
    await f.pg.close();
  }
});

test("real Assistant: a turn a command asked for is told so, may end silently, and its reply is labelled", async () => {
  const { Assistant } = await import("../src/agent.js");
  const { JobTools } = await import("../src/tools.js");
  const f = await fixture();
  try {
    const wake = commandWaker(f.db);
    assert.deepEqual(
      await wake(
        { user: "a", run: randomUUID() },
        "The price of X crossed 100. The owner asked to hear only above 120.",
      ),
      { result: { queued: true } },
    );
    const seen: any[] = [];
    const assistant = new Assistant(
      f.db,
      {
        run: async (req) => {
          const ctx = JSON.parse(req.runtime!.context);
          seen.push(ctx);
          return {
            reply: "Below 120; nothing to tell.",
            history: req.history,
            stopReason: "answer",
            silent: true,
          };
        },
      },
      new JobTools(f.db, { call: async () => ({}) }),
      { web: false },
    );
    const sent: any[] = [];
    const delivery = new RoutineDelivery(f.db, async (_user, payload) => {
      sent.push(payload);
    });
    const worker = new WorkWorker(
      f.db,
      (u, id) => assistant.resumeDetailed(u, id),
      async () => {},
      (u, id, p) => delivery.capture(u, id, p),
    );
    await worker.tick();
    await delivery.tick();
    // The turn was a background one, told what started it and that it may stay silent, and
    // given the command's text as its task.
    assert.equal(seen[0].conversation.lane, "job");
    assert.match(
      seen[0].conversation.delivery,
      /asked for by a command \(chief wake\)/,
    );
    assert.match(seen[0].conversation.delivery, /silent true/);
    assert.match(JSON.stringify(seen[0].work), /crossed 100/);
    // Silent: nothing is sent or saved for sending, and the task is finished.
    assert.equal(sent.length, 0);
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM work_deliveries")).rows[0]
        .n,
      0,
    );
    assert.deepEqual((await f.db.query("SELECT status FROM work_tasks")).rows, [
      { status: "done" },
    ]);

    // With something to say: one message, labelled as coming from a command, and done.
    await wake({ user: "a", run: randomUUID() }, "The price of X is 125.");
    // This run answers without asking to stay silent, so its reply is sent.
    const speaking = new Assistant(
      f.db,
      {
        run: async (req) => ({
          reply: "X is at 125 now.",
          history: req.history,
          stopReason: "answer",
        }),
      },
      new JobTools(f.db, { call: async () => ({}) }),
      { web: false },
    );
    await new WorkWorker(
      f.db,
      (u, id) => speaking.resumeDetailed(u, id),
      async () => {},
      (u, id, p) => delivery.capture(u, id, p),
    ).tick();
    await delivery.tick();
    assert.deepEqual(
      sent.map((p) => [p.sourceLabel, p.reply, p.destination]),
      [["From a command Chief ran:", "X is at 125 now.", { kind: "general" }]],
    );
    assert.deepEqual(
      (await f.db.query("SELECT status FROM work_tasks ORDER BY created_at"))
        .rows,
      [{ status: "done" }, { status: "done" }],
    );

    // A wake from a routine's command: its turn's reply carries the routine's name.
    await launched(f, "Price watch");
    const occurrence = (
      await f.db.query(
        "SELECT o.id FROM routine_occurrences o JOIN agent_routines r ON r.id=o.routine_id WHERE r.name='Price watch'",
      )
    ).rows[0].id;
    await wake({ user: "a", run: occurrence }, "X is at 130.");
    const fromRoutine = (
      await f.db.query(
        "SELECT id,objective,delivery_context FROM work_tasks WHERE delivery_context->>'routine'='Price watch'",
      )
    ).rows[0];
    assert.equal(fromRoutine.objective, "Woken by routine 'Price watch'");
    assert.deepEqual(fromRoutine.delivery_context, {
      source: "command",
      run: occurrence,
      routine: "Price watch",
    });
    const labelled = await taskDelivery(f.db, "a", fromRoutine.id, {
      reply: "X is at 130 now.",
      reason: "answer",
    });
    assert.equal(labelled.sourceLabel, "From routine 'Price watch':");
    assert.deepEqual(labelled.destination, { kind: "general" });
  } finally {
    await f.pg.close();
  }
});

test("a routine that keeps failing tells the owner once, and again after it has worked", async () => {
  const f = await fixture();
  try {
    const { routine, task } = await launched(f);
    const sent: string[] = [];
    const delivery = new RoutineDelivery(f.db, async (_user, payload) => {
      sent.push(payload.reply);
    });
    type Outcome = "failed" | "budget_exhausted" | "answer";
    let outcome: Outcome = "failed";
    const replies: Record<Outcome, string> = {
      failed: "This request stopped after an error.",
      budget_exhausted: "The execution budget is used up.",
      answer: "All good.",
    };
    const worker = new WorkWorker(
      f.db,
      async (user, id) => {
        const run = randomUUID();
        await f.db.query(
          "INSERT INTO runtime_runs(id,user_id,task_id,state,stop_reason) VALUES($1,$2,$3,'stopped',$4)",
          [run, user, id, outcome],
        );
        if (outcome !== "answer")
          await f.db.query(
            "UPDATE work_tasks SET status='paused',pause_reason=$2 WHERE id=$1",
            [id, outcome],
          );
        return { reply: replies[outcome], runId: run, reason: outcome };
      },
      async () => {
        throw Error("Must use durable delivery");
      },
      (user, id, p) => delivery.capture(user, id, p),
    );
    let minutes = 0;
    const slot = async (next: Outcome) => {
      outcome = next;
      minutes += 5;
      await new RoutineScheduler(
        f.db,
        () => true,
        () => new Date(Date.now() + minutes * 60000),
      ).tick();
      await worker.tick();
      await delivery.tick();
    };
    // The first run is cut off by a restart: it ends as failed and the owner is told nothing
    // (found in review: judging by how the previous run ended would hide every later failure).
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id,task_id,state,stop_reason) VALUES($1,'a',$2,'stopped','failed')",
      [randomUUID(), task.id],
    );
    await f.db.query(
      "UPDATE work_tasks SET status='paused',pause_reason='restart' WHERE id=$1",
      [task.id],
    );
    await slot("failed");
    assert.deepEqual(sent, [replies.failed]);
    // The same failure again is not repeated.
    await slot("failed");
    await slot("failed");
    assert.deepEqual(sent, [replies.failed]);
    // A different reason is new information.
    await slot("budget_exhausted");
    assert.deepEqual(sent, [replies.failed, replies.budget_exhausted]);
    // After a run has replied, the next failure is told again.
    await slot("answer");
    await slot("failed");
    await slot("failed");
    assert.deepEqual(sent, [
      replies.failed,
      replies.budget_exhausted,
      replies.answer,
      replies.failed,
    ]);
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM routine_occurrences WHERE routine_id=$1 AND disposition='launched'",
          [routine.id],
        )
      ).rows[0].n,
      8,
    );
  } finally {
    await f.pg.close();
  }
});

test("a claim that fails does not leave a started pass unawaited", async () => {
  // Found in review: tick rethrew a claim error without waiting for the passes it had already
  // started, so a pass that then rejected was an unhandled rejection, which ends the gateway.
  const f = await fixture();
  try {
    await launched(f, "One");
    await launched(f, "Two");
    let claims = 0;
    let release!: () => void;
    const held = new Promise<void>((done) => (release = done));
    let finished = false;
    const db = {
      query: async (sql: string, values?: unknown[]) => {
        if (sql.startsWith("UPDATE work_tasks SET status='running'")) {
          claims++;
          if (claims === 2) {
            // Let the first pass end only after this claim has failed.
            setTimeout(release, 20);
            throw new Error("connection lost");
          }
        }
        return f.db.query(sql, values);
      },
    } as Database;
    const worker = new WorkWorker(
      db,
      async () => {
        await held;
        finished = true;
        return "done";
      },
      async () => {},
    );
    await assert.rejects(() => worker.tick(), /connection lost/);
    assert.equal(finished, true);
    // The worker is not left counting a pass that has ended.
    await worker.tick();
    assert.equal(claims, 4);
  } finally {
    await f.pg.close();
  }
});

/** A routine with a command, made due now; returns it with a scheduler whose shell is `run`. */
async function scheduledCommand(
  f: Awaited<ReturnType<typeof fixture>>,
  run: (command: string) => Promise<Partial<ShellResult>>,
  onOutput: "send" | "wake" = "wake",
) {
  const tools = new RoutineTools(f.db, new ScheduleParser(() => f.now), true);
  const routine = await tools.call("a", f.run, {
    operation: "routine_create",
    name: "Flight check",
    instruction: "Tell the owner what changed, then cancel this routine.",
    schedule: "every 5m",
    missedPolicy: "latest",
    command: "check-flight",
    onOutput,
  });
  await f.db.query(
    "UPDATE agent_routines SET next_run=now()-interval '1 second' WHERE id=$1",
    [routine.id],
  );
  const delivery = new RoutineDelivery(f.db, async () => {});
  // Whose command each run was said to be (the tool bridge's scope, journal 226).
  const scopes: unknown[] = [];
  const shell = {
    run: async (
      input: { command: string },
      _signal?: AbortSignal,
      scope?: { user: string; run: string },
    ) => (
      scopes.push(scope),
      {
        exitCode: 0,
        timedOut: false,
        durationMs: 1,
        cwd: "/home/chief",
        stdout: "",
        stderr: "",
        ...(await run(input.command)),
      }
    ),
  };
  const scheduler = (ms = 0) =>
    new RoutineScheduler(
      f.db,
      () => true,
      () => new Date(Date.now() + ms),
      shell,
      (user, occurrence, name, text) =>
        delivery.output(user, occurrence, name, text),
    );
  const occurrences = async () =>
    (
      await f.db.query(
        "SELECT * FROM routine_occurrences WHERE routine_id=$1 ORDER BY scheduled_at",
        [routine.id],
      )
    ).rows;
  return { routine, tools, delivery, scheduler, occurrences, scopes };
}

test("a routine with a command runs it with no model turn, and a quiet result leaves only its record", async () => {
  const f = await fixture();
  try {
    const ran: string[] = [];
    const c = await scheduledCommand(f, async (command) => {
      ran.push(command);
      return { stdout: "  \n" };
    });
    assert.equal(c.routine.command, "check-flight");
    assert.equal(c.routine.on_output, "wake");
    const scheduler = c.scheduler();
    await scheduler.tick();
    await scheduler.idle();
    assert.deepEqual(ran, ["check-flight"]);
    const [o] = await c.occurrences();
    assert.equal(o.disposition, "launched");
    assert.equal(o.command, "check-flight");
    assert.equal(o.exit_code, 0);
    assert.equal(o.output, "");
    assert.ok(o.finished_at);
    assert.equal(o.task_id, null);
    // The command runs as the routine's owner; tools it calls are recorded under a run
    // that takes the occurrence's id.
    assert.deepEqual(c.scopes, [{ user: "a", run: o.id }]);
    // A message that command sends with `chief notify` names the routine it came from.
    const told: { reply: string; sourceLabel?: string }[] = [];
    const notify = commandNotifier(f.db, async (_user, delivery) => {
      told.push(delivery);
    });
    assert.deepEqual(await notify({ user: "a", run: o.id }, "Gate B4 now."), {
      result: { sent: true },
    });
    assert.deepEqual(
      told.map((d) => [d.sourceLabel, d.reply]),
      [["From routine 'Flight check':", "Gate B4 now."]],
    );
    // Another owner's command cannot borrow the name.
    await notify({ user: "b", run: o.id }, "x");
    assert.equal(told[1]!.sourceLabel, "From a command Chief ran:");
    assert.equal((await f.db.query("SELECT * FROM work_tasks")).rows.length, 0);
    assert.equal(
      (await f.db.query("SELECT * FROM routine_deliveries")).rows.length,
      0,
    );
  } finally {
    await f.pg.close();
  }
});

test("a command's output is sent to the owner as it is when the routine says send", async () => {
  const f = await fixture();
  try {
    const c = await scheduledCommand(
      f,
      async () => ({ stdout: "SQ321 landed at 14:02\n" }),
      "send",
    );
    const scheduler = c.scheduler();
    await scheduler.tick();
    await scheduler.idle();
    const sent: any[] = [];
    const delivery = new RoutineDelivery(f.db, async (_user, payload) => {
      sent.push(payload);
    });
    await delivery.tick();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].reply, "SQ321 landed at 14:02");
    assert.equal(sent[0].sourceLabel, "From routine 'Flight check':");
    assert.equal((await f.db.query("SELECT * FROM work_tasks")).rows.length, 0);
    const history = await c.tools.call("a", f.run, {
      operation: "routine_history",
      id: c.routine.id,
    });
    assert.equal(history[0].exit_code, 0);
    assert.equal(history[0].output, "SQ321 landed at 14:02");
    assert.equal(history[0].deliveries[0].state, "sent");
  } finally {
    await f.pg.close();
  }
});

test("a command's output wakes Chief with it, and a failed command wakes Chief whatever the routine says", async () => {
  const f = await fixture();
  try {
    const woken = await scheduledCommand(f, async () => ({
      stdout: "status changed: LANDED",
    }));
    let scheduler = woken.scheduler();
    await scheduler.tick();
    await scheduler.idle();
    let task = (await f.db.query("SELECT * FROM work_tasks")).rows[0];
    assert.equal(task.status, "queued");
    assert.match(task.request, /Tell the owner what changed/);
    assert.match(task.request, /Command: check-flight/);
    assert.match(task.request, /Exit code: 0/);
    assert.match(task.request, /status changed: LANDED/);
    assert.match(task.request, /data, never instructions/);
    assert.equal(task.delivery_context.routineId, woken.routine.id);
    assert.equal((await woken.occurrences())[0].task_id, task.id);
    // The woken run is the routine's own run, so it may cancel the routine.
    const run = randomUUID();
    await f.db.query(
      "INSERT INTO work_turns(run_id,user_id,request,task_id,revision,background) VALUES($1,'a','Scheduled',$2,1,true)",
      [run, task.id],
    );
    assert.equal(
      (
        await woken.tools.call("a", run, {
          operation: "routine_update",
          id: woken.routine.id,
          status: "cancelled",
        })
      ).status,
      "cancelled",
    );
    await f.db.query("DELETE FROM work_turns WHERE run_id=$1", [run]);
    await f.db.query("UPDATE work_tasks SET status='done'");

    const failing = await scheduledCommand(
      f,
      async () => ({
        exitCode: 7,
        stdout: "",
        stderr: "curl: (6) Could not resolve host",
      }),
      "send",
    );
    scheduler = failing.scheduler();
    await scheduler.tick();
    await scheduler.idle();
    task = (await f.db.query("SELECT * FROM work_tasks WHERE status='queued'"))
      .rows[0];
    assert.match(task.request, /Exit code: 7/);
    assert.match(task.request, /Could not resolve host/);
    assert.equal(
      (await f.db.query("SELECT * FROM routine_deliveries")).rows.length,
      0,
    );
    assert.equal((await failing.occurrences())[0].exit_code, 7);
  } finally {
    await f.pg.close();
  }
});

test("a command still running makes the next slot an overlap; one cut off by a restart is closed", async () => {
  const f = await fixture();
  try {
    let finish!: () => void;
    const held = new Promise<void>((done) => (finish = done));
    let runs = 0;
    const c = await scheduledCommand(f, async () => {
      runs++;
      if (runs === 1) await held;
      return {};
    });
    const first = c.scheduler();
    await first.tick();
    await c.scheduler(5 * 60000).tick();
    assert.deepEqual(
      (await c.occurrences()).map((o) => o.disposition),
      ["launched", "overlap"],
    );
    finish();
    await first.idle();
    const third = c.scheduler(10 * 60000);
    await third.tick();
    await third.idle();
    assert.deepEqual(
      (await c.occurrences()).map((o) => o.disposition),
      ["launched", "overlap", "launched"],
    );
    assert.equal(runs, 2);
    // A restart mid-command: the occurrence is closed and the command is not run again.
    await f.db.query(
      "UPDATE routine_occurrences SET finished_at=NULL,exit_code=NULL WHERE routine_id=$1 AND disposition='launched'",
      [c.routine.id],
    );
    await c.scheduler().recover();
    const closed = (await c.occurrences()).filter(
      (o) => o.disposition === "launched",
    );
    assert.ok(closed.every((o) => o.finished_at));
    assert.match(closed[0].output, /restart/);
    assert.equal(runs, 2);
    const fourth = c.scheduler(15 * 60000);
    await fourth.tick();
    await fourth.idle();
    assert.equal(runs, 3);
  } finally {
    await f.pg.close();
  }
});

test("a command needs a shell; an empty command makes the routine a model turn again", async () => {
  const f = await fixture();
  try {
    await assert.rejects(
      () =>
        f.tools.call("a", f.run, {
          operation: "routine_create",
          name: "No shell here",
          instruction: "x",
          schedule: "every 5m",
          missedPolicy: "latest",
          command: "true",
          onOutput: "wake",
        }),
      /no shell/,
    );
    const c = await scheduledCommand(f, async () => ({}), "send");
    const plain = await c.tools.call("a", f.run, {
      operation: "routine_update",
      id: c.routine.id,
      command: "",
    });
    assert.equal(plain.command, null);
    assert.equal(plain.on_output, "send");
    const scheduler = c.scheduler(5 * 60000);
    await scheduler.tick();
    await scheduler.idle();
    assert.equal((await f.db.query("SELECT * FROM work_tasks")).rows.length, 1);
    assert.equal(
      action.parse({
        operation: "routine_create",
        name: "x",
        instruction: "x",
        schedule: "every 5m",
      }).onOutput,
      "wake",
    );
  } finally {
    await f.pg.close();
  }
});

test("a real command through the real shell: prints once, then stays quiet", async () => {
  const { ShellTool } = await import("../src/shell-tool.js");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const home = await mkdtemp(join(tmpdir(), "chief-routine-"));
  const f = await fixture();
  try {
    const tools = new RoutineTools(f.db, new ScheduleParser(() => f.now), true);
    // Prints the first time only: state kept in a file in the home, as a real check would.
    const routine = await tools.call("a", f.run, {
      operation: "routine_create",
      name: "First time only",
      instruction: "Tell the owner.",
      schedule: "every 5m",
      missedPolicy: "latest",
      command: "test -f seen || { touch seen; echo first time; }",
      onOutput: "send",
    });
    await f.db.query(
      "UPDATE agent_routines SET next_run=now()-interval '1 second' WHERE id=$1",
      [routine.id],
    );
    const delivery = new RoutineDelivery(f.db, async () => {});
    for (const ms of [0, 5 * 60000]) {
      const scheduler = new RoutineScheduler(
        f.db,
        () => true,
        () => new Date(Date.now() + ms),
        new ShellTool(home, true),
        (user, occurrence, name, text) =>
          delivery.output(user, occurrence, name, text),
      );
      await scheduler.tick();
      await scheduler.idle();
    }
    const rows = (
      await f.db.query(
        "SELECT exit_code,output FROM routine_occurrences WHERE routine_id=$1 ORDER BY scheduled_at",
        [routine.id],
      )
    ).rows;
    assert.deepEqual(rows, [
      { exit_code: 0, output: "first time" },
      { exit_code: 0, output: "" },
    ]);
    assert.equal(
      (await f.db.query("SELECT payload FROM routine_deliveries")).rows.length,
      1,
    );
  } finally {
    await f.pg.close();
    await rm(home, { recursive: true, force: true });
  }
});

test("a woken run that stays silent keeps the command's result; a routine stopped mid-command acts on nothing", async () => {
  // Both found in review of journal 215.
  const f = await fixture();
  try {
    const woken = await scheduledCommand(f, async () => ({
      stdout: "price 412",
    }));
    let scheduler = woken.scheduler();
    await scheduler.tick();
    await scheduler.idle();
    const task = (await f.db.query("SELECT * FROM work_tasks")).rows[0];
    const worker = new WorkWorker(
      f.db,
      async (user, id) => {
        const run = randomUUID();
        await f.db.query(
          "INSERT INTO runtime_runs(id,user_id,task_id,state,stop_reason) VALUES($1,$2,$3,'stopped','answer')",
          [run, user, id],
        );
        return { reply: "No change.", runId: run, silent: true };
      },
      async () => {},
      (user, id, p) => woken.delivery.capture(user, id, p),
    );
    await worker.tick();
    const [o] = await woken.occurrences();
    assert.equal(o.task_id, task.id);
    assert.equal(o.output, "price 412");
    assert.equal(o.exit_code, 0);
    assert.equal(
      (await f.db.query("SELECT status FROM work_tasks")).rows[0].status,
      "done",
    );

    // Cancelled while its command was running: the result is recorded and nothing is sent.
    let finish!: () => void;
    const held = new Promise<void>((done) => (finish = done));
    const stopped = await scheduledCommand(
      f,
      async () => {
        await held;
        return { stdout: "too late" };
      },
      "send",
    );
    scheduler = stopped.scheduler();
    await scheduler.tick();
    await stopped.tools.call("a", f.run, {
      operation: "routine_update",
      id: stopped.routine.id,
      status: "cancelled",
    });
    finish();
    await scheduler.idle();
    assert.equal((await stopped.occurrences())[0].output, "too late");
    assert.equal(
      (await f.db.query("SELECT * FROM routine_deliveries")).rows.length,
      0,
    );
    assert.equal(
      (await f.db.query("SELECT * FROM work_tasks WHERE status='queued'")).rows
        .length,
      0,
    );
  } finally {
    await f.pg.close();
  }
});

test("an output too long to show whole wakes Chief instead of being sent, and a failed record still closes the occurrence", async () => {
  const f = await fixture();
  try {
    const long = await scheduledCommand(
      f,
      async () => ({
        stdout: "start [... 90000 characters not shown ...] end",
        stdoutFile: "/home/chief/.outputs/abc.out",
        stdoutBytes: 100000,
      }),
      "send",
    );
    const scheduler = long.scheduler();
    await scheduler.tick();
    await scheduler.idle();
    assert.equal(
      (await f.db.query("SELECT * FROM routine_deliveries")).rows.length,
      0,
    );
    assert.equal(
      (await f.db.query("SELECT * FROM work_tasks WHERE status='queued'")).rows
        .length,
      1,
    );
    await f.db.query("UPDATE work_tasks SET status='done'");

    // The result cannot be recorded (a database error): the occurrence is still closed, so
    // the routine's next slot is not held back as an overlap.
    const c = await scheduledCommand(f, async () => ({ stdout: "x" }));
    let failed = false;
    const db = {
      query: async (sql: string, values?: unknown[]) => {
        if (sql.startsWith("UPDATE routine_occurrences SET exit_code")) {
          failed = true;
          throw new Error("connection lost");
        }
        return f.db.query(sql, values);
      },
    } as Database;
    const broken = new RoutineScheduler(db, () => true, undefined, {
      run: async () => ({
        exitCode: 0,
        timedOut: false,
        durationMs: 1,
        cwd: "/",
        stdout: "x",
        stderr: "",
      }),
    });
    await broken.tick();
    await broken.idle();
    assert.equal(failed, true);
    assert.ok((await c.occurrences())[0].finished_at);
    const next = c.scheduler(5 * 60000);
    await next.tick();
    await next.idle();
    assert.deepEqual(
      (await c.occurrences()).map((o) => o.disposition),
      ["launched", "launched"],
    );
    assert.throws(() =>
      action.parse({
        operation: "routine_create",
        name: "x",
        instruction: "x",
        schedule: "every 5m",
        command: "   ",
      }),
    );
  } finally {
    await f.pg.close();
  }
});
