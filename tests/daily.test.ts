import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { migratedPGlite } from "./helpers/pglite.js";
import { DailyTools, DailyWorker, ScheduleParser } from "../src/daily.js";
import { projectObservation } from "../src/observations.js";
import { CalendarTools } from "../src/calendar.js";
import { ensureUser, type Database } from "../src/db.js";
import { action } from "../src/protocol.js";
test("daily items and schedules are owner-scoped; due delivery survives worker recreation, cancellation and errors", async () => {
  const pg = await migratedPGlite(["001_initial.sql", "004_daily.sql"]);
  try {
    const db = pg as unknown as Database;
    await ensureUser(db, "a");
    await ensureUser(db, "b");
    const parser = {
      next: async (schedule: string, parsed?: any) => ({
        parsed: parsed ?? { kind: schedule === "daily" ? "cron" : "once" },
        next: new Date(Date.now() + 3600000).toISOString(),
      }),
    };
    const tools = new DailyTools(
      db,
      parser,
      { list: async () => ({ events: [] }) },
      { sync: async () => ({ synced: true }) },
    );
    const a: any = await tools.call("a", {
      operation: "item_save",
      kind: "task",
      title: "Renew passport",
      content: "",
    });
    await assert.rejects(() =>
      tools.call("b", { operation: "item_update", id: a.id, status: "done" }),
    );
    await tools.call("a", {
      operation: "item_update",
      id: a.id,
      status: "done",
    });
    assert.equal(
      (
        (await tools.call("a", { operation: "item_list", kind: "task" })) as any
      )[0].status,
      "done",
    );
    assert.deepEqual(await tools.call("b", { operation: "item_list" }), []);
    const create = async (schedule = "once") =>
      (await tools.call("a", {
        operation: "schedule_create",
        kind: "reminder",
        content: "Test",
        schedule,
        includeEmail: false,
        includeCalendar: false,
      })) as any;
    const one = await create(),
      cancelled = await create(),
      recurring = await create("daily");
    await assert.rejects(() =>
      tools.call("b", {
        operation: "schedule_update",
        id: one.id,
        status: "cancelled",
      }),
    );
    await tools.call("a", {
      operation: "schedule_update",
      id: cancelled.id,
      status: "cancelled",
    });
    await db.query(
      "UPDATE daily_schedules SET next_run=now()-interval '1 minute'",
    );
    const sent: string[] = [];
    const factory = () =>
      new DailyWorker(
        db,
        parser,
        async (_u, t) => {
          sent.push(t);
        },
        async () => "",
        async () => {},
      );
    await factory().tick();
    await factory().tick();
    assert.equal(sent.length, 2);
    const rows: any = await tools.call("a", {
      operation: "schedule_list",
      includeFinished: true,
    });
    assert.equal(rows.find((x: any) => x.id === one.id).status, "completed");
    assert.equal(
      rows.find((x: any) => x.id === recurring.id).status,
      "scheduled",
    );
    const fail = await create();
    await db.query(
      "UPDATE daily_schedules SET next_run=now()-interval '1 minute' WHERE id=$1",
      [fail.id],
    );
    await new DailyWorker(
      db,
      parser,
      async () => {
        throw Error("ambiguous send");
      },
      async () => "",
      async () => {},
    ).tick();
    assert.equal(
      (
        await db.query("SELECT status FROM daily_schedules WHERE id=$1", [
          fail.id,
        ])
      ).rows[0].status,
      "failed",
    );
    const crash = await create();
    await db.query(
      "UPDATE daily_schedules SET status='processing',started_at=now()-interval '11 minutes',lease=$2 WHERE id=$1",
      [crash.id, randomUUID()],
    );
    await factory().tick();
    assert.equal(sent.length, 2);
    assert.equal(
      (
        await db.query("SELECT status FROM daily_schedules WHERE id=$1", [
          crash.id,
        ])
      ).rows[0].status,
      "failed",
    );
    assert.throws(() =>
      action.parse({
        operation: "schedule_create",
        kind: "reminder",
        schedule: "in 1h",
        content: "x",
        user: "b",
      }),
    );
  } finally {
    await pg.close();
  }
});
test("calendar is read-only, refuses a backwards range and verifies owner/account before event reads", async () => {
  const calls: { url: string; method: string }[] = [];
  const request = (async (input: any, init: any) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET" });
    return Response.json(
      url.includes("/token")
        ? { access_token: "test" }
        : url.includes("userinfo")
          ? { email: "a@example.com" }
          : {
              items: [
                { id: "1", summary: "Lunch", start: { date: "2026-09-07" } },
              ],
            },
    );
  }) as typeof fetch;
  const c = new CalendarTools(
    {
      owner: "a",
      email: "a@example.com",
      clientId: "id",
      clientSecret: "secret",
      refreshToken: "test",
    },
    request,
  );
  await assert.rejects(() =>
    c.list("b", "2026-09-06T00:00:00Z", "2026-09-07T00:00:00Z"),
  );
  assert.equal(calls.length, 0);
  // A range is refused only when its end is not after its start; a year-long range is
  // read (journal 212: the 31-day ceiling is gone).
  await assert.rejects(
    () => c.list("a", "2026-09-07T00:00:00Z", "2026-09-06T00:00:00Z"),
    /end after its start/,
  );
  assert.equal(calls.length, 0);
  const r = await c.list("a", "2026-09-06T00:00:00Z", "2026-09-07T00:00:00Z");
  assert.equal(r.events[0].title, "Lunch");
  assert.equal(calls[2].method, "GET");
  assert.match(calls[2].url, /calendars\/primary\/events/);
  const wrong = new CalendarTools(
    {
      owner: "a",
      email: "wrong@example.com",
      clientId: "id",
      clientSecret: "secret",
      refreshToken: "test",
    },
    request,
  );
  await assert.rejects(
    () => wrong.list("a", "2026-09-06T00:00:00Z", "2026-09-07T00:00:00Z"),
    /Wrong/,
  );
});
test("the schedule_create text and daily agent describe when to use a live briefing", async () => {
  // Two generic to-do reminders on 7 October drew "what was this?": reminder text is fixed at creation.
  const { runtimeContext } = await import("../src/runtime.js");
  const { readFile } = await import("node:fs/promises");
  const tool = runtimeContext({}, null).tools.find(
    (t: { name: string }) => t.name === "schedule_create",
  )!;
  assert.match(
    tool.description,
    /kind reminder sends its content exactly as written now; use it for a specific action or a checklist kept in a note/,
  );
  assert.match(
    tool.description,
    /Use briefing when the owner wants to be reminded to review or work through their to-do list/,
  );
  const daily = await readFile(
    new URL("../plugins/core/agents/daily.md", import.meta.url),
    "utf8",
  );
  assert.match(
    daily,
    /use it for a specific action or a checklist kept in a note/,
  );
  assert.match(
    daily,
    /use it when the owner wants to be reminded to review or work through their to-do list/,
  );
});

test("many finished reminders never hide a live one from the model", async () => {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  try {
    await ensureUser(db, "a");
    const tools = new DailyTools(
      db,
      new ScheduleParser(),
      { list: async () => [] },
      { sync: async () => ({}) },
    );
    const add = (content: string, status: string, days: number) =>
      db.query(
        "INSERT INTO daily_schedules(id,user_id,kind,content,schedule,parsed,next_run,status) VALUES($1,'a','reminder',$2,'in 1d','{}',now()+$3*interval '1 day',$4)",
        [randomUUID(), content, days, status],
      );
    for (let i = 1; i <= 60; i++)
      await add(
        `Finished ${i} ${"x".repeat(150)}`,
        i % 2 ? "completed" : "cancelled",
        -i,
      );
    await add("Live later", "scheduled", 2);
    await add("Live sooner", "scheduled", 1);
    await add("Paused", "paused", 3);
    await add("Failed", "failed", -90);
    const list = async (input: object) =>
      (await tools.call("a", {
        operation: "schedule_list",
        ...input,
      } as any)) as { content: string }[];
    const live = ["Failed", "Live sooner", "Live later", "Paused"];
    const rows = await list({});
    assert.deepEqual(
      rows.map((r) => r.content),
      live,
    );
    // Asked for, the finished ones follow, latest first. The whole result is longer than the
    // model is shown, and every live reminder is still in the part it sees.
    const all = await list({ includeFinished: true });
    assert.equal(all.length, 64);
    assert.deepEqual(
      all.slice(0, 5).map((r) => r.content.slice(0, 11)),
      [...live, "Finished 1 "],
    );
    const shown = projectObservation("schedule_list", { result: all });
    assert.equal(shown.result.truncated, true);
    for (const content of live)
      assert.ok(shown.result.excerpt.includes(content));
  } finally {
    await pg.close();
  }
});
