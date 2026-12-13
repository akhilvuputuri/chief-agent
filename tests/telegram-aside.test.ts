import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { telegram } from "../src/telegram.js";
import type { Assistant } from "../src/agent.js";
import type { Delivery } from "../src/answer.js";
import type { Database } from "../src/db.js";
import { readConfig } from "../src/config.js";
import { currentNotifyKind } from "../src/telegram-notify.js";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
const update = (id: number, message: Record<string, unknown>, from = 123) =>
  ({
    update_id: id,
    message: {
      message_id: 1000 + id,
      date: 0,
      chat: { id: from, type: "private" },
      from: { id: from, is_bot: false, first_name: "Test" },
      ...message,
    },
  }) as any;

async function fixture() {
  const sent: { method: string; payload: any }[] = [];
  const statuses: string[] = [];
  const state = {
    asked: [] as { question: string; origin: unknown }[],
    finished: [] as { run: string; sent: boolean }[],
    recorded: 0,
    responds: 0,
    current: true,
    aside: async (question: string) => ({
      reply: `Answer to ${question}`,
      runId: randomUUID(),
    }),
    respond: async (): Promise<Delivery> => ({ reply: "" }),
  };
  const claims = new Set<number>();
  const db: Database = {
    query: async (sql, values = []) => {
      if (sql.startsWith("INSERT INTO inbound_updates")) {
        const id = values[0] as number;
        if (claims.has(id)) return { rows: [] };
        claims.add(id);
        return { rows: [{ update_id: id }] };
      }
      if (sql.startsWith("UPDATE inbound_updates SET status=$2"))
        statuses.push(values[1] as string);
      return { rows: [] };
    },
  };
  const assistant = {
    aside: async (_user: string, question: string, origin: unknown) => {
      state.asked.push({ question, origin });
      return state.aside(question);
    },
    isCurrentAside: async () => state.current,
    finishAside: async (_user: string, run: string, sent: boolean) => {
      state.finished.push({ run, sent });
    },
    recordInput: async () => {
      state.recorded++;
      return randomUUID();
    },
    prepareInput: async () => {},
    failInput: async () => {},
    respondDetailed: async () => {
      state.responds++;
      return state.respond();
    },
    finishDelivery: () => {},
    isCurrentRun: async () => true,
    isCurrentDelivery: async () => true,
    tools: {},
  } as unknown as Assistant;
  const bot = telegram(
    readConfig({
      DATABASE_URL: "postgres://x:x@localhost/x",
      TELEGRAM_BOT_TOKEN: "123:long-test-token",
      TELEGRAM_ALLOWED_USER_IDS: "123",
      TELEGRAM_TOPICS: "off",
    }),
    assistant,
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
      result: method === "sendChatAction" ? true : { message_id: sent.length },
    } as any;
  });
  await bot.init();
  const messages = () => sent.filter((s) => s.method === "sendMessage");
  return { bot, state, sent, messages, statuses };
}

test("/btw is answered as a reply to it, in its topic, without becoming conversation input", async () => {
  const f = await fixture();
  await f.bot.handleUpdate(
    update(1, {
      text: "/btw what time is it in London?",
      is_topic_message: true,
      message_thread_id: 42,
    }),
  );
  await f.bot.asidesIdle();
  assert.deepEqual(f.state.asked, [
    {
      question: "what time is it in London?",
      origin: { messageId: 1001, threadId: 42 },
    },
  ]);
  const [answer] = f.messages();
  assert.equal(answer!.payload.text, "Answer to what time is it in London?");
  assert.equal(answer!.payload.message_thread_id, 42);
  assert.deepEqual(answer!.payload.reply_parameters, {
    message_id: 1001,
    allow_sending_without_reply: true,
  });
  assert.equal(f.state.recorded, 0);
  assert.equal(f.state.responds, 0);
  assert.deepEqual(
    f.state.finished.map((x) => x.sent),
    [true],
  );
  assert.deepEqual(f.statuses, ["completed"]);
  // A repeated update is claimed once.
  await f.bot.handleUpdate(
    update(1, { text: "/btw what time is it in London?" }),
  );
  assert.equal(f.state.asked.length, 1);
});

test("/btw is answered while a turn is held, and the turn is neither steered nor delayed", async () => {
  const f = await fixture();
  const entered = deferred();
  const release = deferred();
  f.state.respond = async () => {
    entered.resolve();
    await release.promise;
    return { reply: "" };
  };
  const turn = f.bot.handleUpdate(update(1, { text: "A long task" }));
  await entered.promise;
  await f.bot.handleUpdate(update(2, { text: "/btw quick one" }));
  await f.bot.asidesIdle();
  assert.equal(f.messages().at(-1)!.payload.text, "Answer to quick one");
  // Only the first message became input; the aside reached neither intake nor the turn.
  assert.equal(f.state.recorded, 1);
  assert.equal(f.state.responds, 1);
  release.resolve();
  await turn;
});

test("/btw holds no update slot: the handler returns before the answer, and shutdown waits for it", async () => {
  const f = await fixture();
  const release = deferred<{ reply: string; runId: string }>();
  f.state.aside = () => release.promise;
  await f.bot.handleUpdate(update(1, { text: "/btw slow one" }));
  await new Promise((done) => setTimeout(done, 10));
  // The handler has returned; the model call is still running outside it.
  assert.equal(f.state.asked.length, 1);
  assert.equal(f.messages().length, 0);
  assert.equal(f.bot.backgroundRunning(), 1);
  release.resolve({ reply: "Slow answer", runId: randomUUID() });
  await f.bot.asidesIdle();
  assert.equal(f.messages().at(-1)!.payload.text, "Slow answer");
  assert.deepEqual(f.statuses, ["completed"]);
  assert.equal(f.bot.backgroundRunning(), 0);
});

test("a /btw answer rings like a reply although it finishes after the handler returns", async () => {
  const f = await fixture();
  const release = deferred();
  let kind: string | undefined;
  f.state.aside = async (question) => {
    await release.promise;
    // The handler's own reply scope has closed by now; the answer is sent in this scope.
    kind = currentNotifyKind();
    return { reply: `Answer to ${question}`, runId: randomUUID() };
  };
  await f.bot.handleUpdate(update(1, { text: "/btw quick one" }));
  await new Promise((done) => setTimeout(done, 10));
  // Outside any handler, a send is an unlabelled notice (silent).
  assert.equal(currentNotifyKind(), "notice");
  release.resolve();
  await f.bot.asidesIdle();
  assert.equal(kind, "reply");
  assert.equal(f.messages().at(-1)!.payload.text, "Answer to quick one");
});

test("a /btw from anyone but the owner is ignored without a reply", async () => {
  const f = await fixture();
  await f.bot.handleUpdate(update(1, { text: "/btw who are you?" }, 555));
  assert.equal(f.state.asked.length, 0);
  assert.equal(f.sent.length, 0);
});

test("a bare /btw explains itself; a forwarded one is only conversation", async () => {
  const f = await fixture();
  await f.bot.handleUpdate(update(1, { text: "/btw" }));
  await f.bot.asidesIdle();
  assert.equal(f.state.asked.length, 0);
  assert.match(f.messages()[0]!.payload.text, /Put the question after \/btw/);
  assert.equal(f.messages()[0]!.payload.reply_parameters.message_id, 1001);
  await f.bot.handleUpdate(
    update(2, {
      text: "/btw hello",
      forward_origin: { type: "hidden_user", sender_user_name: "X", date: 0 },
    }),
  );
  assert.equal(f.state.asked.length, 0);
  assert.equal(f.state.recorded, 1);
});

test("a failed aside says so; a withheld answer is not sent or remembered", async () => {
  const f = await fixture();
  f.state.aside = async () => {
    throw new Error("provider down");
  };
  await f.bot.handleUpdate(update(1, { text: "/btw are you there?" }));
  await f.bot.asidesIdle();
  assert.match(
    f.messages()[0]!.payload.text,
    /couldn't answer that side question/,
  );
  assert.deepEqual(f.statuses, ["failed"]);
  assert.equal(f.state.finished.length, 0);

  const g = await fixture();
  g.state.current = false;
  await g.bot.handleUpdate(update(1, { text: "/btw are you there?" }));
  await g.bot.asidesIdle();
  assert.equal(g.messages().length, 0);
  assert.deepEqual(
    g.state.finished.map((x) => x.sent),
    [false],
  );
});
