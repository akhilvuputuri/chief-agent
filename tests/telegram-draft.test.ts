import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Bot } from "grammy";
import {
  DRAFT_INTERVAL_MS,
  draftFrame,
  installLiveTyping,
  TelegramDrafts,
  type LiveDrafts,
} from "../src/telegram-draft.js";
import { migratedPGlite } from "./helpers/pglite.js";
import { Assistant } from "../src/agent.js";
import { CustomAgent } from "../src/custom-agent.js";
import { JobTools } from "../src/tools.js";
import type { Database } from "../src/db.js";
import type { Generation, ModelAdapter, ToolCall } from "../src/model.js";
import type { TelegramTopics } from "../src/telegram-topics.js";
import type { Delivery } from "../src/answer.js";
import { telegram } from "../src/telegram.js";
import { readConfig } from "../src/config.js";

const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
/** Lets promise callbacks run (setImmediate is not mocked). */
const settle = async () => {
  for (let i = 0; i < 5; i++)
    await new Promise((resolve) => setImmediate(resolve));
};
function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

type Sent = {
  chat: number;
  id: number;
  text: string;
  other: any;
  signal?: AbortSignal;
};
function drafts(
  options: {
    live?: () => boolean;
    send?: (sent: Sent) => Promise<true>;
    failures?: unknown[];
  } = {},
) {
  const sent: Sent[] = [];
  const value = new TelegramDrafts({
    api: {
      sendMessageDraft: (async (
        chat: number,
        id: number,
        text: string,
        other: any,
        signal?: AbortSignal,
      ) => {
        const s = { chat, id, text, other, signal };
        sent.push(s);
        return options.send ? options.send(s) : true;
      }) as any,
    },
    isLive: options.live ?? (() => true),
    thread: async () => 42,
    spokenReplies: false,
    onFailure: (_user, _run, error) => options.failures?.push(error),
  });
  return { value, sent };
}

test("drafts are paced to one call a second, one in flight, latest text wins", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const d = drafts();
    d.value.write("123", "run", "p1", "Hel", false);
    mock.timers.tick(0);
    await settle();
    assert.equal(d.sent.length, 1);
    const first = d.sent[0]!;
    assert.equal(first.chat, 123);
    assert.ok(Number.isInteger(first.id) && first.id > 0);
    assert.equal(first.text, "Hel");
    // Thread-correct, with the Stop button, never the record.
    assert.deepEqual(first.other, {
      message_thread_id: 42,
      entities: [],
      can_stop: true,
    });
    for (const text of ["Hello", "Hello wo", "Hello world"])
      d.value.write("123", "run", "p1", text, false);
    mock.timers.tick(DRAFT_INTERVAL_MS - 1);
    await settle();
    assert.equal(d.sent.length, 1);
    mock.timers.tick(1);
    await settle();
    assert.deepEqual(
      d.sent.map((s) => s.text),
      ["Hel", "Hello world"],
    );
    // Same draft id for the whole turn: Telegram animates the growth.
    assert.equal(d.sent[1]!.id, first.id);
    // Nothing new to show: no call.
    mock.timers.tick(5000);
    await settle();
    assert.equal(d.sent.length, 2);
    assert.equal(d.value.showing("123"), true);
    await d.value.end("run");
    assert.equal(d.value.showing("123"), false);
  } finally {
    mock.timers.reset();
  }
});

test("a slow draft call holds the next one; nothing is queued behind it", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const gate = deferred<true>();
    let calls = 0;
    const d = drafts({
      send: () => (++calls === 1 ? gate.promise : Promise.resolve(true)),
    });
    d.value.write("123", "run", "p1", "One", false);
    mock.timers.tick(0);
    await settle();
    for (const text of ["One two", "One two three"])
      d.value.write("123", "run", "p1", text, false);
    mock.timers.tick(3 * DRAFT_INTERVAL_MS);
    await settle();
    assert.equal(d.sent.length, 1);
    gate.resolve(true);
    await settle();
    mock.timers.tick(0);
    await settle();
    assert.deepEqual(
      d.sent.map((s) => s.text),
      ["One", "One two three"],
    );
  } finally {
    mock.timers.reset();
  }
});

test("a superseded turn stops at once, and a failed draft stops drafting for the turn", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    let live = true;
    const d = drafts({ live: () => live });
    d.value.write("123", "run", "p1", "Draft", false);
    mock.timers.tick(0);
    await settle();
    d.value.write("123", "run", "p1", "Draft grows", false);
    live = false; // newer owner input: the turn yields
    mock.timers.tick(DRAFT_INTERVAL_MS);
    await settle();
    d.value.write("123", "run", "p1", "Draft grows more", false);
    mock.timers.tick(DRAFT_INTERVAL_MS);
    await settle();
    assert.deepEqual(
      d.sent.map((s) => s.text),
      ["Draft"],
    );

    const failures: unknown[] = [];
    const f = drafts({
      failures,
      send: async () => {
        throw Object.assign(new Error("Too Many Requests"), {
          error_code: 429,
        });
      },
    });
    f.value.write("123", "run2", "p1", "A", false);
    mock.timers.tick(0);
    await settle();
    for (const text of ["AB", "ABC"]) {
      f.value.write("123", "run2", "p1", text, false);
      mock.timers.tick(DRAFT_INTERVAL_MS);
      await settle();
    }
    assert.equal(f.sent.length, 1);
    assert.equal(failures.length, 1);
  } finally {
    mock.timers.reset();
  }
});

test("halt stops a part, a new part starts fresh, and end aborts what is in flight", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const hang = deferred<true>();
    let calls = 0;
    const d = drafts({
      send: (s) =>
        ++calls < 3
          ? Promise.resolve(true)
          : new Promise((_, reject) =>
              s.signal!.addEventListener("abort", () =>
                reject(new Error("aborted")),
              ),
            ),
    });
    d.value.write("123", "run", "p1", "First answer", false);
    mock.timers.tick(0);
    await settle();
    d.value.halt("run", "p1");
    d.value.write("123", "run", "p1", "First answer, more", false);
    mock.timers.tick(DRAFT_INTERVAL_MS);
    await settle();
    assert.equal(d.sent.length, 1);
    // A retried model call is a new part: its text replaces the old one.
    d.value.write("123", "run", "p2", "Second", false);
    mock.timers.tick(DRAFT_INTERVAL_MS);
    await settle();
    d.value.write("123", "run", "p2", "Second answer", false);
    mock.timers.tick(DRAFT_INTERVAL_MS);
    await settle();
    assert.deepEqual(
      d.sent.map((s) => s.text),
      ["First answer", "Second", "Second answer"],
    );
    // The answer is about to be sent: the hanging draft call is aborted and settled first.
    await d.value.end("run");
    assert.equal(d.sent[2]!.signal!.aborted, true);
    d.value.write("123", "run", "p2", "Second answer late", false);
    mock.timers.tick(DRAFT_INTERVAL_MS);
    await settle();
    assert.equal(d.sent.length, 3);
    hang.resolve(true);
  } finally {
    mock.timers.reset();
  }
});

test("a draft frame is the first view page, formatted, with a mark when there is more", () => {
  assert.equal(draftFrame("   "), undefined);
  const bold = draftFrame("Hello **world**")!;
  assert.equal(bold.text, "Hello world");
  assert.deepEqual(bold.entities, [{ type: "bold", offset: 6, length: 5 }]);
  const long = draftFrame("word ".repeat(600))!;
  assert.ok(long.text.length <= 1802);
  assert.ok(long.text.endsWith(" …"));
  assert.ok(draftFrame("Short", true)!.text.endsWith(" …"));
});

// --- The Stop button -------------------------------------------------------------------

function stopFixture() {
  const claims = new Set<number>();
  const queries: string[] = [];
  const db = {
    query: async (sql: string, values: unknown[] = []) => {
      queries.push(sql);
      if (sql.startsWith("INSERT INTO inbound_updates")) {
        const id = values[0] as number;
        if (claims.has(id)) return { rows: [] };
        claims.add(id);
        return { rows: [{ update_id: id }] };
      }
      return { rows: [] };
    },
  } as unknown as Database;
  const cancelled: string[] = [];
  const assistant = {
    isForegroundLive: () => true,
    deliveryThread: async () => undefined,
    cancelRun: async (_user: string, run: string) => {
      cancelled.push(run);
      return true;
    },
  } as unknown as Assistant;
  const bot = new Bot("123:long-test-token", {
    botInfo: {
      id: 999,
      is_bot: true,
      first_name: "Test",
      username: "test_bot",
    } as any,
  });
  const calls: { method: string; payload: any }[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    return {
      ok: true,
      result:
        method === "sendMessage"
          ? { message_id: 1, date: 0, chat: { id: 123, type: "private" } }
          : true,
    } as any;
  });
  const topics = { thread: async () => 7 } as unknown as TelegramTopics;
  const live = installLiveTyping({
    bot,
    db,
    assistant,
    topics,
    owners: new Set(["123"]),
    spokenReplies: false,
    intervalMs: 0,
  });
  const stop = (update: number, chat: number, draft: number) =>
    bot.handleUpdate({
      update_id: update,
      stopped_message_generation: {
        chat: { id: chat, type: "private", first_name: "X" },
        message_thread_id: 7,
        draft_id: draft,
      },
    } as any);
  return { bot, db, assistant, live, calls, queries, cancelled, stop };
}

test("Stop from the owner cancels that draft's turn once; from anyone else it is ignored", async () => {
  const f = stopFixture();
  assert.equal(f.assistant.liveDrafts, f.live);
  f.live.write("123", "run-1", "p1", "Writing the answer", false);
  await pause();
  const draft = f.calls.find((c) => c.method === "sendMessageDraft")!;
  assert.equal(draft.payload.message_thread_id, 7);
  assert.equal(draft.payload.can_stop, true);
  const id = draft.payload.draft_id as number;

  // Another chat pressing Stop with the same id: no claim, no cancel, no reply.
  await f.stop(1, 456, id);
  assert.deepEqual(f.cancelled, []);
  assert.equal(f.queries.length, 0);

  await f.stop(2, 123, id);
  assert.deepEqual(f.cancelled, ["run-1"]);
  // The stopped turn delivers its own "Cancelled." notice, as after /cancel; Stop adds none.
  assert.equal(f.calls.filter((c) => c.method === "sendMessage").length, 0);
  assert.ok(
    f.queries.some((q) => q.startsWith("UPDATE inbound_updates SET status")),
  );
  // A Stop never reaches approvals.
  assert.ok(!f.queries.some((q) => /approvals/i.test(q)));
  // The same update delivered again does nothing; no more draft frames follow the Stop.
  await f.stop(2, 123, id);
  f.live.write("123", "run-1", "p1", "Writing the answer, more", false);
  await pause();
  assert.deepEqual(f.cancelled, ["run-1"]);
  assert.equal(
    f.calls.filter((c) => c.method === "sendMessageDraft").length,
    1,
  );
  assert.equal(f.calls.filter((c) => c.method === "sendMessage").length, 0);

  // An unknown or ended draft: claimed (so a redelivery is ignored), nothing cancelled.
  await f.stop(3, 123, 777);
  assert.deepEqual(f.cancelled, ["run-1"]);
  assert.equal(f.calls.filter((c) => c.method === "sendMessage").length, 0);
});

// --- The turn path (Assistant with the real loop) --------------------------------------

type Input = Parameters<ModelAdapter["generate"]>[0];
const tool = (name: string, args: unknown): ToolCall => ({
  id: randomUUID(),
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});
const finish = (reply: string): Generation => ({
  message: {
    role: "assistant",
    content: null,
    tool_calls: [tool("finish_turn", { reply, reason: "answer" })],
  },
});
/** Streams finish_turn's input to the observer the way the direct adapter does. */
function stream(input: Input, reply: string) {
  const json = JSON.stringify({ reply, reason: "answer" });
  input.onToolInput?.({ index: 0, name: "finish_turn" });
  for (let i = 0; i < json.length; i += 7)
    input.onToolInput?.({
      index: 0,
      name: "finish_turn",
      delta: json.slice(i, i + 7),
    });
}
function recorder() {
  const log: string[] = [];
  const writes: { user: string; run: string; text: string }[] = [];
  const value: LiveDrafts = {
    spokenReplies: false,
    write: (user, run, _part, text) => {
      writes.push({ user, run, text });
    },
    halt: () => {},
    end: async (run) => {
      log.push(`end:${run}`);
    },
  };
  return { log, writes, value };
}
async function turnFixture(model: ModelAdapter) {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  await db.query("INSERT INTO users(id) VALUES('owner')");
  const tools = new JobTools(db, { call: async () => ({ content: "x" }) });
  const assistant = new Assistant(db, new CustomAgent(model), tools, {
    web: true,
    delegation: false,
    preparationSheet: false,
  });
  return { pg, db, assistant };
}

test("a foreground turn drafts its reply, and drafting ends before the answer is returned", async () => {
  const reply = 'The café opens at 9. "Bring cash."';
  const f = await turnFixture({
    generate: async (input) => {
      stream(input, reply);
      await settle();
      return finish(reply);
    },
  });
  try {
    const r = recorder();
    f.assistant.liveDrafts = r.value;
    const response = await f.assistant.respondDetailed("owner", "When?");
    r.log.push("returned");
    assert.equal(response.reply, reply);
    assert.ok(r.writes.length > 2);
    assert.equal(r.writes.at(-1)!.text, reply);
    assert.ok(r.writes.every((w) => reply.startsWith(w.text)));
    assert.ok(
      r.writes.every((w) => w.user === "owner" && w.run === response.runId),
    );
    assert.deepEqual(r.log, [`end:${response.runId}`, "returned"]);
    assert.equal(f.assistant.isForegroundLive("owner", response.runId!), false);
  } finally {
    await f.pg.close();
  }
});

test("background runs get no draft", async () => {
  const seen: boolean[] = [];
  const f = await turnFixture({
    generate: async (input) => {
      seen.push(typeof input.onToolInput === "function");
      return finish("Background done.");
    },
  });
  try {
    const r = recorder();
    f.assistant.liveDrafts = r.value;
    const task = randomUUID();
    await f.db.query(
      "INSERT INTO work_tasks(id,user_id,objective,request,status,budget_initialized,used_models,budget_models) VALUES($1,'owner','Check','Check','paused',true,0,9)",
      [task],
    );
    await f.db.query(
      "INSERT INTO work_steps(task_id,key,title,verification) VALUES($1,'source','Check sources','evidence')",
      [task],
    );
    await f.assistant.resumeDetailed("owner", task);
    assert.deepEqual(seen, [false]);
    assert.equal(r.writes.length, 0);
  } finally {
    await f.pg.close();
  }
});

test("Stop cancels exactly the live turn it belongs to", async () => {
  const started = deferred<void>();
  const f = await turnFixture({
    generate: (input) => {
      stream(input, "Partial answer");
      started.resolve();
      return new Promise<Generation>((_, reject) =>
        input.signal.addEventListener("abort", () =>
          reject(input.signal.reason ?? new Error("aborted")),
        ),
      );
    },
  });
  try {
    const r = recorder();
    f.assistant.liveDrafts = r.value;
    const pending = f.assistant.respondDetailed("owner", "Write a lot");
    await started.promise;
    await settle();
    const run = r.writes[0]!.run;
    assert.equal(f.assistant.isForegroundLive("owner", run), true);
    assert.equal(await f.assistant.cancelRun("owner", randomUUID()), false);
    assert.equal(await f.assistant.cancelRun("other", run), false);
    assert.equal(await f.assistant.cancelRun("owner", run), true);
    const response = await pending;
    assert.equal(response.reason, "cancelled");
    // The same notice a /cancel produces, delivered by the normal guarded path.
    assert.equal(
      response.reply,
      "Cancelled. Completed actions remain recorded.",
    );
    assert.equal(await f.assistant.isCurrentDelivery("owner", response), true);
    assert.equal(await f.assistant.cancelRun("owner", run), false);
  } finally {
    await f.pg.close();
  }
});

// --- The Telegram client: the answer is still the normal guarded send -----------------

async function clientFixture(liveTyping: "on" | "off") {
  const claims = new Set<number>();
  const sent: { method: string; payload: any }[] = [];
  const db = {
    query: async (sql: string, values: unknown[] = []) => {
      if (sql.startsWith("INSERT INTO inbound_updates")) {
        const id = values[0] as number;
        if (claims.has(id)) return { rows: [] };
        claims.add(id);
        return { rows: [{ update_id: id }] };
      }
      return { rows: [] };
    },
  } as unknown as Database;
  const runId = randomUUID();
  let revision = 0;
  const assistant: any = {
    recordInput: async () => {
      revision++;
      return randomUUID();
    },
    prepareInput: async () => {},
    failInput: async () => {},
    finishDelivery: () => {},
    isCurrentRun: async () => true,
    isForegroundLive: () => true,
    isCurrentDelivery: async (_user: string, delivery: Delivery) =>
      delivery.inputRevision === revision,
    respondDetailed: async () => {
      // What the loop does while finish_turn streams, then agent.turn's finally.
      assistant.liveDrafts?.write("123", runId, "p1", "Final", false);
      await pause();
      assistant.liveDrafts?.write("123", runId, "p1", "Final answer", false);
      await pause();
      await assistant.liveDrafts?.end(runId);
      return { reply: "Final answer", runId, inputRevision: revision };
    },
    tools: {},
  };
  const bot = telegram(
    readConfig({
      DATABASE_URL: "postgres://x:x@localhost/x",
      TELEGRAM_BOT_TOKEN: "123:long-test-token",
      TELEGRAM_ALLOWED_USER_IDS: "123",
      TELEGRAM_TOPICS: "off",
      TELEGRAM_LIVE_TYPING: liveTyping,
    }),
    assistant as Assistant,
    db,
  );
  bot.api.config.use(async (_previous, method, payload) => {
    if (method === "getMe")
      return {
        ok: true,
        result: { id: 999, is_bot: true, first_name: "T", username: "t_bot" },
      } as any;
    sent.push({ method, payload });
    return {
      ok: true,
      result:
        method === "sendMessageDraft" ? true : { message_id: sent.length },
    } as any;
  });
  await bot.init();
  const message = (id: number, text: string) =>
    bot.handleUpdate({
      update_id: id,
      message: {
        message_id: id,
        date: 0,
        chat: { id: 123, type: "private" },
        from: { id: 123, is_bot: false, first_name: "Test" },
        text,
      },
    } as any);
  return { assistant, sent, message };
}

test("the draft is replaced by the normal answer send, and nothing is drafted after it", async () => {
  const f = await clientFixture("on");
  await f.message(1, "Tell me");
  // Presence calls (typing, the turn's reactions on the owner's message) are not sends.
  const presence = new Set(["sendChatAction", "setMessageReaction"]);
  const methods = f.sent.map((s) => s.method).filter((m) => !presence.has(m));
  const answer = methods.indexOf("sendMessage");
  assert.ok(answer > 0, methods.join());
  assert.ok(methods.slice(0, answer).every((m) => m === "sendMessageDraft"));
  assert.ok(!methods.slice(answer).includes("sendMessageDraft"));
  const final = f.sent.find((s) => s.method === "sendMessage")!;
  assert.equal(final.payload.text, "Final answer");
  assert.equal(final.payload.can_stop, undefined);
  // Live typing off: no drafts and no Stop handler.
  const off = await clientFixture("off");
  assert.equal(off.assistant.liveDrafts, undefined);
  await off.message(1, "Tell me");
  assert.deepEqual(
    off.sent.map((s) => s.method).filter((m) => !presence.has(m)),
    ["sendMessage"],
  );
});
