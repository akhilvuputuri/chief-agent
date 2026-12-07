import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Api } from "grammy";
import { migratedPGlite } from "./helpers/pglite.js";
import { ensureUser, type Database } from "../src/db.js";
import { PROGRESS_EDIT_MS, TelegramViews } from "../src/telegram-views.js";

const settle = async () => {
  for (let i = 0; i < 5; i++)
    await new Promise((resolve) => setImmediate(resolve));
};

async function fixture() {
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
  await ensureUser(db, "123");
  let time = 1_000_000;
  const sent: any[] = [];
  const edited: any[] = [];
  let editError: unknown;
  const api = {
    sendMessage: async (chat: string, text: string, options: any) => {
      sent.push({ chat, text, ...options });
      return { message_id: 100 + sent.length };
    },
    editMessageText: async (
      chat: string,
      message: number,
      text: string,
      options: any,
    ) => {
      if (editError) throw editError;
      edited.push({ chat, message, text, ...options });
      return true;
    },
  } as unknown as Pick<Api, "sendMessage" | "editMessageText">;
  const views = new TelegramViews(db, api, () => time);
  return {
    pg,
    views,
    sent,
    edited,
    failEdits: (error: unknown) => {
      editError = error;
    },
    advance: (ms: number) => {
      time += ms;
    },
  };
}

test("progress for one run is one silent message, edited at most every 10 s with the latest line", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await fixture();
  const run = randomUUID();
  const progress = (text: string) =>
    f.views.deliver(
      "123",
      { id: "123", thread: 42 },
      { reply: text, runId: run },
      "progress",
    );
  try {
    await progress("Looking at your calendar.");
    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0].disable_notification, true, "sent silently");
    assert.equal(f.sent[0].message_thread_id, 42);
    assert.equal(f.sent[0].text, "Looking at your calendar.");
    const receipts = (
      await f.pg.query<{ data: any }>(
        "SELECT data FROM events WHERE run_id=$1 AND type='telegram.message_sent'",
        [run],
      )
    ).rows;
    assert.deepEqual(
      receipts.map((r) => r.data),
      [{ messageId: 101, threadId: 42, kind: "progress" }],
    );

    // Lines inside the 10 s window wait, coalesced to the latest.
    f.advance(1000);
    await progress("Checking Tuesday.");
    f.advance(1000);
    await progress("Checking Wednesday.");
    await settle();
    assert.equal(f.sent.length, 1, "never a second message");
    assert.equal(f.edited.length, 0, "no edit before 10 s");
    // The timer was set by the line at +1 s, for the end of the window at +10 s.
    f.advance(PROGRESS_EDIT_MS - 2000);
    t.mock.timers.tick(PROGRESS_EDIT_MS - 1000 - 1);
    await settle();
    assert.equal(f.edited.length, 0);
    t.mock.timers.tick(1);
    await settle();
    assert.equal(f.edited.length, 1);
    assert.equal(f.edited[0].message, 101);
    assert.equal(f.edited[0].text, "Checking Wednesday.");

    // The next edit is again at least 10 s after the last one.
    f.advance(4000);
    await progress("Drafting the event.");
    await settle();
    assert.equal(f.edited.length, 1);
    f.advance(6000);
    t.mock.timers.tick(6000);
    await settle();
    assert.equal(f.edited.length, 2);
    assert.equal(f.edited[1].text, "Drafting the event.");

    // A line after a quiet stretch longer than 10 s edits at once.
    f.advance(30_000);
    await progress("Almost done.");
    assert.equal(f.edited.length, 3);

    // The answer supersedes a waiting edit, and the status message is kept.
    f.advance(1000);
    await progress("This line is never shown.");
    await f.views.deliver(
      "123",
      { id: "123", thread: 42 },
      {
        reply: "Booked for Wednesday.",
        runId: run,
      },
    );
    t.mock.timers.tick(PROGRESS_EDIT_MS * 2);
    await settle();
    assert.equal(f.edited.length, 3, "the waiting edit was dropped");
    assert.deepEqual(
      f.sent.map((s) => s.text),
      ["Looking at your calendar.", "Booked for Wednesday."],
    );
    assert.equal(
      f.sent[1].disable_notification,
      undefined,
      "the answer itself is not marked silent here",
    );
  } finally {
    await f.pg.close();
  }
});

test("a refused status edit starts a new status message, and separate runs get separate messages", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await fixture();
  const one = randomUUID();
  const two = randomUUID();
  const progress = (run: string, text: string) =>
    f.views.deliver("123", "123", { reply: text, runId: run }, "progress");
  try {
    await progress(one, "First run working.");
    await progress(two, "Second run working.");
    assert.equal(f.sent.length, 2);
    f.failEdits(
      Object.assign(new Error("Bad Request: message to edit not found"), {
        error_code: 400,
        description: "Bad Request: message to edit not found",
      }),
    );
    f.advance(PROGRESS_EDIT_MS);
    await progress(one, "First run, later.");
    assert.equal(f.edited.length, 0);
    f.failEdits(undefined);
    await progress(one, "First run, a new status message.");
    assert.equal(f.sent.length, 3);
    assert.equal(f.sent[2].disable_notification, true);
    // A guard that says the run is no longer current stops a waiting edit.
    const three = randomUUID();
    let current = true;
    const guarded = (text: string) =>
      f.views.deliver(
        "123",
        "123",
        { reply: text, runId: three },
        "progress",
        async () => current,
      );
    await guarded("Third run working.");
    f.advance(1000);
    await guarded("Third run, stale.");
    current = false;
    f.advance(PROGRESS_EDIT_MS);
    t.mock.timers.tick(PROGRESS_EDIT_MS);
    await settle();
    assert.equal(f.edited.length, 0);
  } finally {
    await f.pg.close();
  }
});

test("a live draft is never cleared by a new progress message; edits to an existing one go on", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await fixture();
  let showing = true;
  f.views.liveDraftShowing = (user) => user === "123" && showing;
  const progress = (run: string, text: string) =>
    f.views.deliver(
      "123",
      { id: "123", thread: 42 },
      { reply: text, runId: run },
      "progress",
    );
  try {
    // The draft shows the answer being written: no new status message is sent.
    const drafted = randomUUID();
    await progress(drafted, "Checking one more thing.");
    assert.equal(f.sent.length, 0);
    // A run that already has its status message keeps editing it under a draft.
    showing = false;
    const run = randomUUID();
    await progress(run, "Looking at your calendar.");
    assert.equal(f.sent.length, 1);
    showing = true;
    f.advance(PROGRESS_EDIT_MS);
    await progress(run, "Found two events.");
    await settle();
    assert.equal(f.sent.length, 1);
    assert.equal(f.edited.at(-1)?.text, "Found two events.");
  } finally {
    await f.pg.close();
  }
});
