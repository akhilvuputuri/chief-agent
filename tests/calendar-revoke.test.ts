import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { migratedPGlite } from "./helpers/pglite.js";
import { ensureUser, type Database } from "../src/db.js";
import {
  CalendarActions,
  recentCalendarApprovals,
} from "../src/calendar-actions.js";
import { ToolValidationError } from "../src/tool-errors.js";
import { JobTools } from "../src/tools.js";
import { action } from "../src/protocol.js";
import { telegram, sendCalendarApprovals } from "../src/telegram.js";
import { readConfig } from "../src/config.js";

const draft = {
  title: "Dinner",
  start: "2027-01-09",
  end: "2027-01-09",
  allDay: true,
};
async function fixture() {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  await ensureUser(db, "123");
  await ensureUser(db, "456");
  let writes = 0;
  const calendar = {
    create: async (_u: string, id: string) => {
      writes++;
      return { id: id.replaceAll("-", "") };
    },
    findCreated: async () => null,
  };
  const actions = new CalendarActions(db, calendar, "123");
  return { pg, db, actions, writes: () => writes };
}
const refused = (re: RegExp) => (e: unknown) =>
  e instanceof ToolValidationError && re.test(e.message);

test("revoking a pending draft withdraws it, shows as revoked and is repeatable", async () => {
  const { pg, db, actions, writes } = await fixture();
  try {
    const saved = await actions.draft("123", randomUUID(), draft);
    const done = await actions.revoke("123", saved.approvalId);
    assert.equal(done.status, "revoked");
    const row = (
      await db.query("SELECT status FROM approvals WHERE id=$1", [
        saved.approvalId,
      ])
    ).rows[0];
    assert.equal(row.status, "denied");
    const [shown] = await recentCalendarApprovals(db, "123");
    assert.equal(shown.status, "revoked");
    // A repeat reports the same outcome; nothing else changes.
    assert.equal(
      (await actions.revoke("123", saved.approvalId)).status,
      "revoked",
    );
    // Both approve and decline taps are refused and nothing is created.
    await assert.rejects(() => actions.decide("123", saved.approvalId, true));
    await assert.rejects(() => actions.decide("123", saved.approvalId, false));
    assert.equal(writes(), 0);
    // Two simultaneous revokes both settle on revoked.
    const other = await actions.draft("123", randomUUID(), draft);
    const both = await Promise.all([
      actions.revoke("123", other.approvalId),
      actions.revoke("123", other.approvalId),
    ]);
    assert.deepEqual(
      both.map((r) => r.status),
      ["revoked", "revoked"],
    );
  } finally {
    await pg.close();
  }
});

test("approved, created, declined, expiring and expired drafts are refused with a clear reason", async () => {
  const { pg, db, actions, writes } = await fixture();
  try {
    const created = await actions.draft("123", randomUUID(), draft);
    await actions.decide("123", created.approvalId, true);
    await assert.rejects(
      () => actions.revoke("123", created.approvalId),
      refused(
        /already approved \(the event was created\).*never deletes|no calendar event is ever deleted/s,
      ),
    );
    const declined = await actions.draft("123", randomUUID(), draft);
    await actions.decide("123", declined.approvalId, false).catch(() => {});
    await db.query(
      "UPDATE approvals SET status='denied' WHERE id=$1 AND status='pending'",
      [declined.approvalId],
    );
    await assert.rejects(
      () => actions.revoke("123", declined.approvalId),
      refused(/already declined/),
    );
    const expiring = await actions.draft("123", randomUUID(), draft);
    await db.query(
      "UPDATE approvals SET expires_at=now()+interval '10 seconds' WHERE id=$1",
      [expiring.approvalId],
    );
    await assert.rejects(
      () => actions.revoke("123", expiring.approvalId),
      refused(/about to expire/),
    );
    const expired = await actions.draft("123", randomUUID(), draft);
    await db.query(
      "UPDATE approvals SET expires_at=now()-interval '1 minute' WHERE id=$1",
      [expired.approvalId],
    );
    await assert.rejects(
      () => actions.revoke("123", expired.approvalId),
      refused(/has expired/),
    );
    const inFlight = await actions.draft("123", randomUUID(), draft);
    await db.query(
      "UPDATE approvals SET status='approved',payload=jsonb_set(payload,'{execution}','\"uncertain\"') WHERE id=$1",
      [inFlight.approvalId],
    );
    await assert.rejects(
      () => actions.revoke("123", inFlight.approvalId),
      refused(/already approved.*unconfirmed/),
    );
    // None of the refused rows changed.
    const statuses = (
      await db.query(
        "SELECT id,status FROM approvals WHERE id=ANY($1::uuid[])",
        [[created.approvalId, inFlight.approvalId, expiring.approvalId]],
      )
    ).rows;
    assert.deepEqual(statuses.map((r) => r.status).sort(), [
      "approved",
      "approved",
      "pending",
    ]);
    assert.equal(writes(), 1);
  } finally {
    await pg.close();
  }
});

test("another owner's approval, an unknown id and a non-owner caller are refused", async () => {
  const { pg, db, actions } = await fixture();
  try {
    const theirs = randomUUID();
    await db.query(
      "INSERT INTO approvals(id,user_id,run_id,operation,payload) VALUES($1,'456',$2,'calendar_create',$3::jsonb)",
      [
        theirs,
        randomUUID(),
        JSON.stringify({ draft, execution: "not_started" }),
      ],
    );
    await assert.rejects(
      () => actions.revoke("123", theirs),
      refused(/No calendar draft/),
    );
    await assert.rejects(
      () => actions.revoke("123", randomUUID()),
      refused(/No calendar draft/),
    );
    await assert.rejects(() => actions.revoke("456", theirs), /not connected/);
    const row = (
      await db.query("SELECT status FROM approvals WHERE id=$1", [theirs])
    ).rows[0];
    assert.equal(row.status, "pending");
    // Only calendar drafts: another approval kind with the same owner is not touched.
    const other = randomUUID();
    await db.query(
      "INSERT INTO approvals(id,user_id,run_id,operation,payload) VALUES($1,'123',$2,'library_hold','{}'::jsonb)",
      [other, randomUUID()],
    );
    await assert.rejects(
      () => actions.revoke("123", other),
      refused(/No calendar draft/),
    );
  } finally {
    await pg.close();
  }
});

test("the calendar_revoke tool validates its arguments and runs through JobTools", async () => {
  const { pg, db, actions } = await fixture();
  try {
    assert.throws(() =>
      action.parse({ operation: "calendar_revoke", approvalId: "nope" }),
    );
    assert.throws(() =>
      action.parse({
        operation: "calendar_revoke",
        approvalId: randomUUID(),
        x: 1,
      }),
    );
    const saved = await actions.draft("123", randomUUID(), draft);
    const tools = new JobTools(
      db,
      { call: async () => ({}) },
      undefined,
      undefined,
      undefined,
      actions,
    );
    const parsed = action.parse({
      operation: "calendar_revoke",
      approvalId: saved.approvalId,
    });
    const result: any = await tools.execute("123", randomUUID(), parsed);
    assert.equal(result.status, "revoked");
  } finally {
    await pg.close();
  }
});

test("a revoked card's button cannot create the event, and the card is edited to say withdrawn", async () => {
  const { pg, db, actions, writes } = await fixture();
  const tools = new JobTools(
    db,
    { call: async () => ({}) },
    undefined,
    undefined,
    undefined,
    actions,
  );
  try {
    const saved = await actions.draft("123", randomUUID(), draft);
    const bot = telegram(
      readConfig({
        DATABASE_URL: "postgres://x:x@localhost/x",
        TELEGRAM_BOT_TOKEN: "123:test-token",
        TELEGRAM_ALLOWED_USER_IDS: "123",
      }),
      { tools } as any,
      db,
    );
    const calls: { method: string; payload: any }[] = [];
    let failEdit = true;
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === "getMe")
        return {
          ok: true,
          result: { id: 999, is_bot: true, first_name: "T", username: "t_bot" },
        };
      calls.push({ method, payload });
      if (method === "editMessageText" && failEdit)
        throw new Error("telegram down");
      return { ok: true, result: { message_id: 11 } } as any;
    });
    await bot.init();
    await sendCalendarApprovals(bot, db, "123");
    assert.equal(calls.filter((c) => c.method === "sendMessage").length, 1);
    await actions.revoke("123", saved.approvalId);
    // The edit fails first: the card stays unmarked so the next delivery retries it.
    await sendCalendarApprovals(bot, db, "123");
    let row = (
      await db.query("SELECT payload FROM approvals WHERE id=$1", [
        saved.approvalId,
      ])
    ).rows[0];
    assert.equal(row.payload.cardWithdrawn, undefined);
    failEdit = false;
    await sendCalendarApprovals(bot, db, "123");
    await sendCalendarApprovals(bot, db, "123");
    const edits = calls.filter(
      (c) => c.method === "editMessageText" && c.payload.message_id === 11,
    );
    assert.equal(edits.length, 2, "one failed attempt, one success, no repeat");
    assert.match(edits[1]!.payload.text, /^Withdrawn by Chief\./);
    assert.doesNotMatch(edits[1]!.payload.text, /Create calendar event/);
    assert.deepEqual(edits[1]!.payload.reply_markup.inline_keyboard, []);
    row = (
      await db.query("SELECT payload FROM approvals WHERE id=$1", [
        saved.approvalId,
      ])
    ).rows[0];
    assert.equal(row.payload.cardWithdrawn, true);
    // A late tap on the old card creates nothing.
    for (const verb of ["yes", "no"])
      await bot.handleUpdate({
        update_id: 2,
        callback_query: {
          id: "q",
          chat_instance: "x",
          from: { id: 123, is_bot: false, first_name: "T" },
          data: `cal:${verb}:${saved.approvalId}`,
          message: {
            message_id: 11,
            date: 0,
            chat: { id: 123, type: "private" },
          },
        },
      } as any);
    assert.equal(writes(), 0);
    assert.equal(
      (
        await db.query("SELECT status FROM approvals WHERE id=$1", [
          saved.approvalId,
        ])
      ).rows[0].status,
      "denied",
    );
    // A draft revoked before its card was ever sent is never sent.
    const unsent = await actions.draft("123", randomUUID(), draft);
    await actions.revoke("123", unsent.approvalId);
    const before = calls.filter((c) => c.method === "sendMessage").length;
    await sendCalendarApprovals(bot, db, "123");
    assert.equal(
      calls.filter((c) => c.method === "sendMessage").length,
      before,
    );
  } finally {
    await pg.close();
  }
});

test("a tap that wins the race makes the revoke refuse; a revoke that wins makes the tap fail", async () => {
  const { pg, actions, writes } = await fixture();
  try {
    const a = await actions.draft("123", randomUUID(), draft);
    const results = await Promise.allSettled([
      actions.decide("123", a.approvalId, true),
      actions.revoke("123", a.approvalId),
    ]);
    const approved = results[0].status === "fulfilled";
    const revoked = results[1].status === "fulfilled";
    assert.notEqual(approved, revoked, "exactly one wins");
    assert.equal(writes(), approved ? 1 : 0);
  } finally {
    await pg.close();
  }
});

test("a card whose edit always fails is given up on at expiry and never blocks a newer one", async () => {
  const { pg, db, actions } = await fixture();
  const tools = new JobTools(
    db,
    { call: async () => ({}) },
    undefined,
    undefined,
    undefined,
    actions,
  );
  try {
    const bot = telegram(
      readConfig({
        DATABASE_URL: "postgres://x:x@localhost/x",
        TELEGRAM_BOT_TOKEN: "123:test-token",
        TELEGRAM_ALLOWED_USER_IDS: "123",
      }),
      { tools } as any,
      db,
    );
    const edits: number[] = [];
    let next = 20;
    bot.api.config.use(async (_prev, method, payload: any) => {
      if (method === "getMe")
        return {
          ok: true,
          result: { id: 999, is_bot: true, first_name: "T", username: "t_bot" },
        };
      if (method === "editMessageText") {
        edits.push(payload.message_id);
        // The first ten cards' messages are gone; Telegram refuses every edit.
        if (payload.message_id < 100)
          throw new Error("message to edit not found");
        return { ok: true, result: true } as any;
      }
      return { ok: true, result: { message_id: next++ } } as any;
    });
    await bot.init();
    const old: string[] = [];
    for (let i = 0; i < 11; i++) {
      const d = await actions.draft("123", randomUUID(), draft);
      old.push(d.approvalId);
      await sendCalendarApprovals(bot, db, "123");
      await actions.revoke("123", d.approvalId);
    }
    await sendCalendarApprovals(bot, db, "123");
    assert.ok(edits.length > 0);
    // They expire: no further attempts.
    await db.query(
      "UPDATE approvals SET expires_at=now()-interval '1 minute' WHERE id=ANY($1::uuid[])",
      [old],
    );
    edits.length = 0;
    await sendCalendarApprovals(bot, db, "123");
    assert.deepEqual(edits, []);
    // A newer revoked card is still edited.
    const fresh = await actions.draft("123", randomUUID(), draft);
    await sendCalendarApprovals(bot, db, "123");
    await db.query(
      "UPDATE approvals SET payload=jsonb_set(payload,'{telegramMessageId}','100') WHERE id=$1",
      [fresh.approvalId],
    );
    await actions.revoke("123", fresh.approvalId);
    await sendCalendarApprovals(bot, db, "123");
    assert.deepEqual(edits, [100]);
  } finally {
    await pg.close();
  }
});
