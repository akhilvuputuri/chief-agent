import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { GrammyError, HttpError, type Api } from "grammy";
import { world } from "../evals/replay/world.js";
import { TypingIndicator, TYPING_EVERY_MS } from "../src/telegram-presence.js";

// Typing that stays on while a turn works (journal 262). The interval runs on the test
// clock, so nothing here waits for real seconds.

const settle = () => new Promise((resolve) => setImmediate(resolve));
const until = async (what: string, met: () => boolean) => {
  const deadline = Date.now() + 20000;
  while (!met()) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** Chief on the stand-in Telegram, with a model that answers only when told to. */
async function held(t: TestContext, topics = false) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let asked = 0;
  const waiting: (() => void)[] = [];
  const w = await world(
    {
      generate: async () => {
        asked++;
        await new Promise<void>((resolve) => waiting.push(resolve));
        return { message: { role: "assistant", content: "Here it is." } };
      },
    } as any,
    undefined,
    { telegram: true, topics },
  );
  const tg = w.telegram!;
  const typing = () =>
    tg.fake.calls.filter((c) => c.method === "sendChatAction");
  return {
    w,
    tg,
    typing,
    asked: () => asked,
    answer: () => waiting.splice(0).forEach((resolve) => resolve()),
    /** One renewal interval passes; returns how many chat actions it sent. */
    async interval() {
      const before = typing().length;
      t.mock.timers.tick(TYPING_EVERY_MS);
      // Real time for the calls to reach the stand-in over HTTP.
      await new Promise((resolve) => setTimeout(resolve, 100));
      return typing().length - before;
    },
  };
}

test("typing is renewed in the reply's topic while a turn works, and stops with the reply", async (t) => {
  const h = await held(t, true);
  try {
    h.tg.owner.send("A long question");
    await until("the model is asked", () => h.asked() === 1);
    await until("typing starts", () => h.typing().length === 1);
    for (let i = 0; i < 3; i++) assert.equal(await h.interval(), 1);
    h.answer();
    await h.tg.quiet();
    const reply = h.tg.owner.sees().at(-1)!;
    assert.match(reply.text, /Here it is\./);
    assert.ok(reply.thread);
    for (const c of h.typing())
      assert.equal(Number(c.payload.message_thread_id), reply.thread);
    assert.equal(await h.interval(), 0, "nothing after the reply");
    assert.deepEqual(h.tg.fake.unknown, []);
  } finally {
    h.answer();
    await h.w.close();
  }
});

test("a chat action Telegram refuses does not touch the turn", async (t) => {
  const h = await held(t);
  try {
    h.tg.fake.failing.add("sendChatAction");
    h.tg.owner.send("A question");
    await until("the model is asked", () => h.asked() === 1);
    h.answer();
    await h.tg.quiet();
    assert.deepEqual(
      h.tg.owner.sees().map((s) => s.text),
      ["Here it is."],
    );
  } finally {
    h.answer();
    await h.w.close();
  }
});

test("a turn that fails stops typing", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const w = await world(
    { generate: async () => Promise.reject(new Error("model down")) } as any,
    undefined,
    { telegram: true },
  );
  try {
    const tg = w.telegram!;
    tg.owner.send("A question");
    await tg.quiet();
    assert.equal(tg.owner.sees().length, 1);
    const typing = () =>
      tg.fake.calls.filter((c) => c.method === "sendChatAction").length;
    assert.equal(typing(), 1);
    t.mock.timers.tick(TYPING_EVERY_MS * 3);
    await tg.quiet();
    assert.equal(typing(), 1);
  } finally {
    await w.close();
  }
});

test("/cancel stops typing at once, even while a step is still finishing", async (t) => {
  const h = await held(t);
  try {
    h.tg.owner.send("A long question");
    await until("the model is asked", () => h.asked() === 1);
    assert.equal(await h.interval(), 1);
    h.tg.owner.send("/cancel");
    await until("the cancel is confirmed", () =>
      h.tg.owner.sees().some((s) => /^Cancelled/.test(s.text)),
    );
    assert.equal(await h.interval(), 0);
  } finally {
    h.answer();
    await h.w.close();
  }
});

test("a newer message takes the indicator over: never two at once, none after the answer", async (t) => {
  const h = await held(t);
  try {
    h.tg.owner.send("A long question");
    await until("the model is asked", () => h.asked() === 1);
    h.tg.owner.send("One more thing");
    await until("the second message is typing", () => h.typing().length === 2);
    assert.equal(await h.interval(), 1);
    // The turn takes the newer message up and is still working on it.
    h.answer();
    await until("the model is asked again", () => h.asked() === 2);
    assert.equal(await h.interval(), 1);
    h.answer();
    await h.tg.quiet();
    assert.equal(h.tg.owner.sees().length, 1);
    assert.equal(await h.interval(), 0);
  } finally {
    h.answer();
    await h.w.close();
  }
});

test("a network failure is tried again at the next pulse, a refusal is not, and calls never overlap", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let calls = 0;
  let next: () => Promise<true> = async () => true;
  const typing = new TypingIndicator({
    sendChatAction: () => (calls++, next()),
  } as unknown as Pick<Api, "sendChatAction">);
  const tick = async () => {
    t.mock.timers.tick(TYPING_EVERY_MS);
    await settle();
  };
  next = async () => {
    throw new HttpError("network", new Error("down"));
  };
  typing.start(1);
  await settle();
  let release!: () => void;
  next = () => new Promise((resolve) => (release = () => resolve(true)));
  await tick();
  assert.equal(calls, 2);
  await tick();
  assert.equal(calls, 2, "the slow call is still under way");
  release();
  await settle();
  next = async () => {
    throw new GrammyError(
      "refused",
      { ok: false, error_code: 400, description: "Bad Request" },
      "sendChatAction",
      {},
    );
  };
  await tick();
  assert.equal(calls, 3);
  await tick();
  assert.equal(calls, 3);
});
