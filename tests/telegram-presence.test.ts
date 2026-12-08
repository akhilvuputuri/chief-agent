import test from "node:test";
import assert from "node:assert/strict";
import type { Api } from "grammy";
import { telegram } from "../src/telegram.js";
import { readConfig } from "../src/config.js";
import type { Database } from "../src/db.js";
import type { AgentRequest, AgentResponse } from "../src/protocol.js";
import { finishSchema } from "../src/answer.js";
import { currentNotifyKind } from "../src/telegram-notify.js";
import {
  keepTyping,
  TurnReactions,
  turnReaction,
  TYPING_EVERY_MS,
} from "../src/telegram-presence.js";

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("typing is renewed every 4 s, never overlaps, and stops on stop or the first error", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let calls = 0;
  let fail = false;
  let hold: (() => void) | undefined;
  const api = {
    sendChatAction: async (_chat: unknown, action: string, extra: any) => {
      assert.equal(action, "typing");
      assert.deepEqual(extra, { message_thread_id: 7 });
      calls++;
      if (fail) throw new Error("Bad Request");
      if (hold) await new Promise<void>((resolve) => (hold = resolve));
    },
  } as unknown as Pick<Api, "sendChatAction">;
  const stop = keepTyping(api, 123, { message_thread_id: 7 });
  assert.equal(calls, 1, "the first pulse goes at once");
  await settle();
  t.mock.timers.tick(TYPING_EVERY_MS);
  await settle();
  assert.equal(calls, 2);
  stop();
  t.mock.timers.tick(TYPING_EVERY_MS * 3);
  await settle();
  assert.equal(calls, 2, "nothing after stop");

  // A pulse still waiting for Telegram is not overlapped by the next tick.
  calls = 0;
  hold = () => {};
  const stopSlow = keepTyping(api, 123, { message_thread_id: 7 });
  t.mock.timers.tick(TYPING_EVERY_MS * 2);
  await settle();
  assert.equal(calls, 1);
  const release = hold;
  hold = undefined;
  release();
  await settle();
  t.mock.timers.tick(TYPING_EVERY_MS);
  await settle();
  assert.equal(calls, 2);
  stopSlow();

  // The first error ends the loop.
  calls = 0;
  fail = true;
  keepTyping(api, 123, { message_thread_id: 7 });
  await settle();
  t.mock.timers.tick(TYPING_EVERY_MS * 3);
  await settle();
  assert.equal(calls, 1);
});

test("the final reaction follows the turn's stop reason", () => {
  assert.equal(turnReaction("answer"), "👌");
  assert.equal(turnReaction(undefined), "👌");
  assert.equal(turnReaction("awaiting_user"), "🤔");
  assert.equal(turnReaction("awaiting_approval"), "🤔");
  for (const reason of ["failed", "budget_exhausted", "cancelled"])
    assert.equal(turnReaction(reason), "🤷");
});

test("reactions on one message stay in order and an earlier watched message gets the final one", async () => {
  const set: { message: number; emoji: string }[] = [];
  let slow: (() => void) | undefined;
  const api = {
    setMessageReaction: async (_chat: unknown, message: number, r: any[]) => {
      if (message === 1 && r[0].emoji === "👀")
        await new Promise<void>((resolve) => (slow = resolve));
      set.push({ message, emoji: r[0].emoji });
      return true as const;
    },
  } as unknown as Pick<Api, "setMessageReaction">;
  const reactions = new TurnReactions(api);
  void reactions.working(123, 1, 42);
  void reactions.working(123, 2, 42);
  void reactions.working(123, 3, 99);
  // Message 1's turn was taken over by the turn on message 2 (same thread).
  const done = reactions.finished(123, [2], 42, "👌");
  await settle();
  slow!();
  assert.equal(await done, true);
  await reactions.idle();
  const forOne = set.filter((s) => s.message === 1).map((s) => s.emoji);
  assert.deepEqual(forOne, ["👀", "👌"], "👀 can never land after the final");
  assert.deepEqual(
    set.filter((s) => s.message === 3).map((s) => s.emoji),
    ["👀"],
    "another thread keeps its own state",
  );
  // A refused reaction is reported, never thrown.
  const refusing = new TurnReactions({
    setMessageReaction: async () => {
      throw new Error("Bad Request: REACTION_INVALID");
    },
  } as unknown as Pick<Api, "setMessageReaction">);
  assert.equal(await refusing.finished(123, [5], undefined, "👍"), false);
  assert.equal(await refusing.failed(123, 5), false);
});

async function fixture(run: (request: AgentRequest) => Promise<AgentResponse>) {
  const { migratedPGlite } = await import("./helpers/pglite.js");
  const { Assistant } = await import("../src/agent.js");
  const { JobTools } = await import("../src/tools.js");
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  const assistant = new Assistant(
    db,
    { run },
    new JobTools(db, { call: async () => ({}) }),
  );
  const bot = telegram(
    readConfig({
      DATABASE_URL: "postgres://x:x@localhost/x",
      TELEGRAM_BOT_TOKEN: "123:long-test-token",
      TELEGRAM_ALLOWED_USER_IDS: "123",
    }),
    assistant,
    db,
  );
  const calls: { method: string; payload: any; kind: string }[] = [];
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
    // The notification kind the send was made under (src/telegram-notify.ts).
    calls.push({ method, payload, kind: currentNotifyKind() });
    if (method === "sendMessage")
      return { ok: true, result: { message_id: 1000 + calls.length } } as any;
    return { ok: true, result: true } as any;
  });
  await bot.init();
  let id = 0;
  const send = (text: string) => {
    id++;
    return bot.handleUpdate({
      update_id: id,
      message: {
        message_id: id,
        date: 0,
        chat: { id: 123, type: "private" },
        from: { id: 123, is_bot: false, first_name: "Owner" },
        text,
      },
    } as any);
  };
  return {
    pg,
    bot,
    calls,
    send,
    of: (method: string) => calls.filter((c) => c.method === method),
    reactions: () =>
      calls
        .filter((c) => c.method === "setMessageReaction")
        .map((c) => `${c.payload.message_id}:${c.payload.reaction[0].emoji}`),
  };
}

const answer =
  (reply: string, extra: Partial<AgentResponse> = {}) =>
  async (request: AgentRequest): Promise<AgentResponse> => ({
    reply,
    stopReason: "answer",
    history: [
      ...request.history,
      { role: "user", content: request.message },
      { role: "assistant", content: reply },
    ],
    ...extra,
  });

test("a foreground turn reacts 👀 then 👌, 🤔 or 🤷, and commands get no reaction", async () => {
  let next: (request: AgentRequest) => Promise<AgentResponse> = answer("Done.");
  const f = await fixture((request) => next(request));
  try {
    await f.send("Book the usual table");
    await f.bot.reactionsIdle();
    assert.deepEqual(f.reactions(), ["1:👀", "1:👌"]);
    // The reaction is set before the reply and does not wait for it.
    assert.ok(
      f.calls.findIndex((c) => c.method === "setMessageReaction") <
        f.calls.findIndex((c) => c.method === "sendMessage"),
    );

    next = answer("Which day?", { stopReason: "awaiting_user" });
    await f.send("Book a table");
    await f.bot.reactionsIdle();
    assert.deepEqual(f.reactions().slice(2), ["2:👀", "2:🤔"]);

    next = async () => {
      throw new Error("model down");
    };
    await f.send("Try again");
    await f.bot.reactionsIdle();
    assert.deepEqual(f.reactions().slice(4), ["3:👀", "3:🤷"]);
    assert.match(
      f.of("sendMessage").at(-1)!.payload.text,
      /I could not finish that request/,
    );

    const before = f.reactions().length;
    await f.send("/status");
    await f.bot.reactionsIdle();
    assert.equal(f.reactions().length, before, "a command is not a turn");
  } finally {
    await f.pg.close();
  }
});

test("a reaction error never affects the turn", async () => {
  const f = await fixture(answer("Still answered."));
  f.bot.api.config.use(async (previous, method, payload, signal) => {
    if (method === "setMessageReaction" || method === "sendChatAction")
      throw new Error("network down");
    return previous(method, payload, signal);
  });
  try {
    await f.send("Hello");
    await f.bot.reactionsIdle();
    assert.deepEqual(
      f.of("sendMessage").map((c) => c.payload.text),
      ["Still answered."],
    );
  } finally {
    await f.pg.close();
  }
});

test("typing keeps going while the turn works and stops when it ends or fails", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let entered!: () => void;
  let release!: () => void;
  let fail = false;
  const f = await fixture(async (request) => {
    entered();
    await new Promise<void>((resolve) => (release = resolve));
    if (fail) throw new Error("model down");
    return answer("Here it is.")(request);
  });
  try {
    for (const failing of [false, true]) {
      fail = failing;
      const started = new Promise<void>((resolve) => (entered = resolve));
      const turn = f.send(failing ? "Will fail" : "Will answer");
      await started;
      const typing = () => f.of("sendChatAction").length;
      const first = typing();
      assert.ok(first >= 1, "typing starts with the turn");
      t.mock.timers.tick(TYPING_EVERY_MS);
      await settle();
      t.mock.timers.tick(TYPING_EVERY_MS);
      await settle();
      assert.equal(typing(), first + 2, "renewed every 4 s while working");
      release();
      await turn;
      const after = typing();
      t.mock.timers.tick(TYPING_EVERY_MS * 5);
      await settle();
      assert.equal(typing(), after, "no typing after the turn ended");
    }
  } finally {
    await f.pg.close();
  }
});

test("reactOnly acknowledges an FYI with one reaction, sends no message and keeps the reply in history", async () => {
  const reply = "Noted that the parcel arrived.";
  let extra: Partial<AgentResponse> = { reactOnly: "👍" };
  const f = await fixture((request) => answer(reply, extra)(request));
  try {
    await f.send("The parcel arrived, fyi");
    await f.bot.reactionsIdle();
    assert.equal(f.of("sendMessage").length, 0, "no text message");
    assert.deepEqual(f.reactions(), ["1:👀", "1:👍"]);
    const stored = (
      await f.pg.query<{ content: string; delivery_state: string }>(
        `SELECT c.payload->>'content' AS content,m.delivery_state FROM conversation_messages m
         JOIN message_contents c USING(user_id,hash) WHERE m.user_id='123' AND c.payload->>'role'='assistant'`,
      )
    ).rows;
    assert.deepEqual(stored, [{ content: reply, delivery_state: "sent" }]);
    assert.equal(
      (
        await f.pg.query(
          "SELECT 1 FROM events WHERE type='telegram.reacted' AND data->>'emoji'='👍'",
        )
      ).rows.length,
      1,
    );

    // The host ignores it when the turn did not end with a plain answer.
    extra = { reactOnly: "👍", stopReason: "awaiting_user" };
    await f.send("Can you check it?");
    await f.bot.reactionsIdle();
    assert.deepEqual(
      f.of("sendMessage").map((c) => c.payload.text),
      [reply],
    );
    assert.deepEqual(f.reactions().slice(2), ["2:👀", "2:🤔"]);

    // A refused reaction falls back to the text reply.
    extra = { reactOnly: "👍" };
    f.bot.api.config.use(async (previous, method, payload, signal) => {
      if (
        method === "setMessageReaction" &&
        (payload as any).reaction[0].emoji === "👍"
      )
        return {
          ok: false,
          error_code: 400,
          description: "Bad Request: REACTION_INVALID",
        } as any;
      return previous(method, payload, signal);
    });
    await f.send("Paid the bill");
    await f.bot.reactionsIdle();
    assert.equal(f.of("sendMessage").length, 2);
  } finally {
    await f.pg.close();
  }
});

test("finish_turn reactOnly accepts only allowed acknowledgement emoji", () => {
  const base = { reply: "Noted.", reason: "answer" as const };
  assert.equal(
    finishSchema.parse({ ...base, reactOnly: "👍" }).reactOnly,
    "👍",
  );
  for (const emoji of ["👀", "🤷", "❤️", "hello", "👍👍"])
    assert.equal(
      finishSchema.safeParse({ ...base, reactOnly: emoji }).success,
      false,
      emoji,
    );
  assert.equal(finishSchema.parse(base).reactOnly, undefined);
});

test("a foreground turn's progress is one silent message and its answer rings as a reply", async () => {
  const f = await fixture(async (request) => {
    await request.progress?.("Checking your calendar.");
    await request.progress?.("Checking Tuesday.");
    return answer("Tuesday is free.")(request);
  });
  try {
    await f.send("Am I free on Tuesday?");
    const sends = f.of("sendMessage");
    assert.deepEqual(
      sends.map((c) => [c.payload.text, c.payload.disable_notification]),
      [
        ["Checking your calendar.", true],
        ["Tuesday is free.", undefined],
      ],
      "the second progress line waits to edit the first; it never becomes a message",
    );
    assert.equal(sends[1]!.kind, "reply");
    assert.equal(f.of("editMessageText").length, 0, "no edit inside 10 s");
  } finally {
    await f.pg.close();
  }
});

test("typing rests while a live draft shows the answer, and resumes after it", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let calls = 0;
  let showing = false;
  const api = {
    sendChatAction: async () => {
      calls++;
    },
  } as unknown as Pick<Api, "sendChatAction">;
  const stop = keepTyping(api, 123, {}, TYPING_EVERY_MS, () => showing);
  assert.equal(calls, 1);
  await settle();
  showing = true;
  t.mock.timers.tick(TYPING_EVERY_MS * 3);
  await settle();
  assert.equal(calls, 1, "no typing pulse over a live draft");
  showing = false;
  t.mock.timers.tick(TYPING_EVERY_MS);
  await settle();
  assert.equal(calls, 2, "typing resumes once the draft is gone");
  stop();
});
