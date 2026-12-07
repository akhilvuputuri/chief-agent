import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeAfter, migratedPGlite } from "./helpers/pglite.js";
import { ensureUser, type Database } from "../src/db.js";
import { StatusLine } from "../src/telegram-status-line.js";

type Call = { method: string; args: any[] };
async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const pg = await migratedPGlite();
  closeAfter(t, pg);
  const db = pg as unknown as Database;
  await ensureUser(db, "123");
  await ensureUser(db, "456");
  const calls: Call[] = [];
  let nextId = 500;
  const failures: Partial<Record<string, unknown>> = {};
  const api = new Proxy(
    {},
    {
      get:
        (_target, method: string) =>
        async (...args: any[]) => {
          calls.push({ method, args });
          const failure = failures[method];
          if (failure) {
            delete failures[method];
            throw failure;
          }
          if (method === "sendMessage")
            return {
              message_id: ++nextId,
              message_thread_id: args[2]?.message_thread_id,
              chat: { id: Number(args[0]), type: "private" },
              date: 0,
              text: args[1],
            };
          return true;
        },
    },
  ) as any;
  const topics = {
    send: async (_user: string, key: string, send: (extra: any) => any) => {
      assert.equal(key, "main");
      return send({ message_thread_id: 77 });
    },
  } as any;
  let now = Date.parse("2026-12-07T02:00:00Z");
  const line = new StatusLine(db, api, topics, { coding: false }, () => now);
  return {
    db,
    calls,
    failures,
    line,
    advance: (ms: number) => (now += ms),
    of: (method: string) => calls.filter((c) => c.method === method),
    stored: async (user = "123") =>
      (
        await db.query(
          "SELECT data FROM events WHERE user_id=$1 AND type='telegram.status_line' ORDER BY id DESC",
          [user],
        )
      ).rows.map((r) => r.data),
  };
}

test("the status line says what runs, what waits on the owner and what is next, with a date_time entity", async (t) => {
  const f = await fixture(t);
  const empty = await f.line.compose("123");
  assert.equal(
    empty.text,
    "Chief status\nRunning: nothing\nWaiting on you: nothing\nNext: nothing scheduled",
  );
  assert.deepEqual(empty.entities, []);
  await f.db.query(
    "INSERT INTO work_tasks(id,user_id,objective,request,status) VALUES($1,'123','Compare three\nflight options to Tokyo','x','running')",
    [randomUUID()],
  );
  for (const [operation, state] of [
    ["calendar_create", "sent"],
    ["library_link", "sent"],
    ["calendar_create", "sending"],
  ])
    await f.db.query(
      "INSERT INTO approvals(id,user_id,run_id,operation,payload) VALUES($1,'123',$2,$3,$4::jsonb)",
      [
        randomUUID(),
        randomUUID(),
        operation,
        JSON.stringify({ telegramDeliveryState: state }),
      ],
    );
  // Another owner's records never appear.
  await f.db.query(
    "INSERT INTO approvals(id,user_id,run_id,operation,payload) VALUES($1,'456',$2,'calendar_create','{\"telegramDeliveryState\":\"sent\"}'::jsonb)",
    [randomUUID(), randomUUID()],
  );
  await f.db.query(
    "INSERT INTO daily_schedules(id,user_id,kind,content,schedule,parsed,next_run) VALUES($1,'123','reminder','Pay the rent','tomorrow 9am','{}'::jsonb,'2026-12-08T01:00:00Z')",
    [randomUUID()],
  );
  await f.db.query(
    "INSERT INTO agent_routines(id,user_id,name,instruction,schedule,parsed,next_run) VALUES($1,'123','Weekly review','x','sundays','{}'::jsonb,'2026-12-09T01:00:00Z')",
    [randomUUID()],
  );
  const full = await f.line.compose("123");
  assert.equal(
    full.text,
    'Chief status\nRunning: Compare three flight options to Tokyo\nWaiting on you: 2 cards (calendar, library)\nNext: reminder "Pay the rent", Tue, 8 Dec 2026, 09:00 SGT',
  );
  const [when] = full.entities;
  assert.deepEqual(when, {
    type: "date_time",
    offset: full.text.indexOf("Tue, 8 Dec"),
    length: "Tue, 8 Dec 2026, 09:00 SGT".length,
    unix_time: Date.parse("2026-12-08T01:00:00Z") / 1000,
    date_time_format: "wDt",
  });
  // An earlier routine wins.
  await f.db.query(
    "UPDATE agent_routines SET next_run='2026-12-07T23:30:00Z' WHERE user_id='123'",
  );
  assert.match(
    (await f.line.compose("123")).text,
    /Next: routine "Weekly review", Tue, 8 Dec 2026, 07:30 SGT$/,
  );
});

test("the status line is sent silently in Main, pinned, and edited only when its text changes, at most once a minute", async (t) => {
  const f = await fixture(t);
  await f.line.refresh("123");
  const [send] = f.of("sendMessage");
  assert.equal(send!.args[0], "123");
  assert.equal(send!.args[2].message_thread_id, 77);
  assert.equal(send!.args[2].disable_notification, true);
  assert.deepEqual(f.of("pinChatMessage")[0]!.args, [
    "123",
    501,
    { disable_notification: true },
  ]);
  const [state] = await f.stored();
  assert.equal(state.messageId, 501);
  assert.equal(state.threadId, 77);
  assert.equal(state.pinned, true);
  // A change within the minute of the last send waits for the interval.
  await f.db.query(
    "INSERT INTO daily_schedules(id,user_id,kind,content,schedule,parsed,next_run) VALUES($1,'123','briefing','Morning','daily 8am','{}'::jsonb,'2026-12-08T00:00:00Z')",
    [randomUUID()],
  );
  f.advance(1_000);
  await f.line.refresh("123");
  assert.equal(f.of("editMessageText").length, 0);
  f.advance(60_000);
  await f.line.refresh("123");
  const edits = f.of("editMessageText");
  assert.equal(edits.length, 1);
  assert.deepEqual(edits[0]!.args.slice(0, 2), ["123", 501]);
  assert.match(edits[0]!.args[2], /Next: briefing, Tue, 8 Dec 2026, 08:00 SGT/);
  assert.equal(edits[0]!.args[3].entities[0].type, "date_time");
  // Unchanged text: nothing is edited, however often it is checked.
  for (let i = 0; i < 3; i++) {
    f.advance(61_000);
    await f.line.refresh("123");
  }
  assert.equal(f.of("editMessageText").length, 1);
  assert.equal(f.of("sendMessage").length, 1);
  assert.equal((await f.stored()).length, 1, "one stored row per owner");
});

test("a deleted status message is replaced by a new pinned one", async (t) => {
  const f = await fixture(t);
  await f.line.refresh("123");
  await f.db.query(
    "INSERT INTO daily_schedules(id,user_id,kind,content,schedule,parsed,next_run) VALUES($1,'123','reminder','Call mum','sunday','{}'::jsonb,'2026-12-13T10:00:00Z')",
    [randomUUID()],
  );
  f.failures.editMessageText = Object.assign(new Error("gone"), {
    error_code: 400,
    description: "Bad Request: message to edit not found",
  });
  f.advance(61_000);
  await f.line.refresh("123");
  assert.equal(f.of("sendMessage").length, 2);
  assert.deepEqual(
    f.of("pinChatMessage").map((c) => c.args[1]),
    [501, 502],
  );
  const [state] = await f.stored();
  assert.equal(state.messageId, 502);
  assert.match(state.text, /Call mum/);
});

test("a refused pin waits like a refused edit, while edits go on", async (t) => {
  const f = await fixture(t);
  const refused = () =>
    Object.assign(new Error("refused"), {
      error_code: 400,
      description: "Bad Request: not enough rights to pin a message",
    });
  f.failures.pinChatMessage = refused();
  await f.line.refresh("123");
  assert.equal(f.of("pinChatMessage").length, 1);
  let [state] = await f.stored();
  assert.equal(state.pinned, false);
  assert.equal(state.pinRetryAt, Date.parse("2026-12-07T02:10:00Z"));
  // Every minute for the ten minutes: no pin is tried, but a changed text is still edited.
  for (let i = 0; i < 4; i++) {
    f.advance(61_000);
    await f.line.refresh("123");
  }
  assert.equal(f.of("pinChatMessage").length, 1);
  await f.db.query(
    "INSERT INTO daily_schedules(id,user_id,kind,content,schedule,parsed,next_run) VALUES($1,'123','reminder','Call mum','sunday','{}'::jsonb,'2026-12-13T10:00:00Z')",
    [randomUUID()],
  );
  f.advance(61_000);
  await f.line.refresh("123");
  assert.equal(f.of("editMessageText").length, 1);
  assert.equal(f.of("pinChatMessage").length, 1);
  // After the backoff the pin is tried again; refused again, it waits again.
  f.failures.pinChatMessage = refused();
  f.advance(6 * 60_000);
  await f.line.refresh("123");
  assert.equal(f.of("pinChatMessage").length, 2);
  [state] = await f.stored();
  assert.equal(state.pinned, false);
  assert.ok(state.pinRetryAt > Date.parse("2026-12-07T02:10:00Z"));
  f.advance(10 * 60_000);
  await f.line.refresh("123");
  assert.equal(f.of("pinChatMessage").length, 3);
  [state] = await f.stored();
  assert.equal(state.pinned, true);
  assert.equal(state.pinRetryAt, undefined);
});

test("a network error on an edit is retried later; on a send it is never repeated until the owner turns the line on", async (t) => {
  const f = await fixture(t);
  f.failures.sendMessage = new Error("socket hang up");
  await f.line.refresh("123");
  f.advance(10 * 60_000);
  await f.line.refresh("123");
  assert.equal(f.of("sendMessage").length, 1, "uncertain send not repeated");
  assert.equal((await f.stored())[0].uncertain, true);
  assert.match(await f.line.setEnabled("123", true), /pinned in Main/);
  assert.equal(f.of("sendMessage").length, 2);
  // A failed edit keeps the message and edits again after the interval.
  await f.db.query(
    "INSERT INTO daily_schedules(id,user_id,kind,content,schedule,parsed,next_run) VALUES($1,'123','reminder','Water plants','daily','{}'::jsonb,'2026-12-08T03:00:00Z')",
    [randomUUID()],
  );
  f.failures.editMessageText = new Error("socket hang up");
  f.advance(61_000);
  await f.line.refresh("123");
  f.advance(61_000);
  await f.line.refresh("123");
  assert.equal(f.of("editMessageText").length, 2);
  assert.equal(f.of("sendMessage").length, 2);
  assert.match((await f.stored())[0].text, /Water plants/);
});

test("the owner's switch turns the status line off and on; off by default is never assumed", async (t) => {
  const f = await fixture(t);
  assert.equal(await f.line.enabled("123"), true);
  await f.line.refresh("123");
  assert.match(await f.line.setEnabled("123", false), /Status line off/);
  assert.deepEqual(f.of("unpinChatMessage")[0]!.args, ["123", 501]);
  assert.deepEqual(f.of("deleteMessage")[0]!.args, ["123", 501]);
  assert.equal(await f.line.enabled("123"), false);
  f.advance(10 * 60_000);
  await f.line.refresh("123");
  assert.equal(f.of("sendMessage").length, 1, "off sends nothing");
  await f.line.setEnabled("123", true);
  assert.equal(f.of("sendMessage").length, 2);
  assert.equal((await f.stored())[0].messageId, 502);
  // Another owner's switch is separate.
  assert.equal(await f.line.enabled("456"), true);
});
