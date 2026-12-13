import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { scenarios } from "../evals/replay/scenarios.js";
import { OWNER, world } from "../evals/replay/world.js";

// Chief's own Telegram code against a stand-in Bot API (evals/replay/fake-telegram.ts): a
// scripted owner sends messages and files and taps buttons over HTTP, as Telegram would
// deliver them, and the tests read what the bot showed. The model is scripted, so these
// run in the ordinary checks. Journal 236.

const say = (content: string) => ({
  message: { role: "assistant" as const, content },
});
const call = (name: string, args: object) => ({
  message: {
    role: "assistant" as const,
    content: null,
    tool_calls: [
      {
        id: randomUUID(),
        type: "function" as const,
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
  },
});
/** Answers with each step in turn, then only talks. Counts how often it was asked. */
const scripted = (steps: any[] = []) => {
  const model = {
    asked: 0,
    steps,
    generate: async () => (model.asked++, steps.shift() ?? say("Done.")),
  };
  return model;
};

test("self-test: a message through Telegram is answered, and a stranger is ignored", async () => {
  const model = scripted([say("Hello from Chief.")]);
  const w = await world(model as any, undefined, { telegram: true });
  try {
    const reply = await w.ask("Are you there?");
    assert.match(reply, /Hello from Chief\./);
    const tg = w.telegram!;
    assert.equal(tg.owner.sees().at(-1)!.chat, Number(OWNER));
    // The owner's message was marked as seen while Chief worked, then as answered.
    const marks = tg.fake.reactions.map((r) => r.emoji);
    assert.equal(marks[0], "👀");
    assert.equal(marks.at(-1), "👌");
    // Someone who is not allowed gets no reply and costs no model call.
    const asked = model.asked;
    const stranger = tg.fake.owner(2002);
    stranger.send("Let me in");
    await tg.quiet();
    assert.deepEqual(stranger.sees(), []);
    assert.equal(model.asked, asked);
    // Every Bot API method Chief called exists in the stand-in.
    assert.deepEqual(tg.fake.unknown, []);
  } finally {
    await w.close();
  }
});

test("self-test: with topics, a reply goes to a topic and a routine's message arrives unasked", async () => {
  const steps: any[] = [];
  const w = await world(scripted(steps) as any, undefined, {
    telegram: true,
    topics: true,
  });
  try {
    const source = `${w.feed.url}/flights/FX101`;
    steps.push(
      call("routine_create", {
        name: "FX101 landing",
        instruction: "Tell the owner the flight has landed.",
        schedule: "every 5m",
        missedPolicy: "latest",
        command: `python3 -c 'import json,os,urllib.request as u
s=json.load(u.urlopen("${source}"))["status"]
if s=="landed" and not os.path.exists("fx101.done"):
    open("fx101.done","w").close(); print("FX101 has landed.")'`,
        onOutput: "send",
      }),
      say("I will tell you when FX101 lands."),
    );
    // The whole flight scenario, with every message read from the chat.
    const checks = await scenarios
      .find((s) => s.name === "flight-landing")!
      .run(w);
    assert.deepEqual(
      checks.filter((c) => !c.pass),
      [],
    );
    const shown = w.telegram!.owner.sees();
    // The reply and the routine's message were both sent in a topic of the owner's chat.
    assert.ok(shown.length >= 2);
    for (const s of shown) assert.ok(s.thread, `no topic: ${s.text}`);
    assert.match(shown.at(-1)!.text, /FX101 has landed\./);
    assert.deepEqual(w.telegram!.fake.unknown, []);
  } finally {
    await w.close();
  }
});

test("self-test: a file the owner sends is kept in the home's inbox", async () => {
  const w = await world(scripted([say("Got your file.")]) as any, undefined, {
    telegram: true,
  });
  try {
    const tg = w.telegram!;
    // The smallest PNG: one transparent pixel.
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      "base64",
    );
    tg.owner.sendDocument("pixel.png", "image/png", png, "Keep this picture");
    await tg.quiet();
    assert.match(tg.owner.sees().at(-1)!.text, /Got your file\./);
    const inbox = join(w.home, "inbox");
    assert.ok(existsSync(inbox), "no inbox in the home");
    assert.ok(
      readdirSync(inbox).some((name) => name.endsWith("pixel.png")),
      readdirSync(inbox).join(", "),
    );
    assert.deepEqual(tg.fake.unknown, []);
  } finally {
    await w.close();
  }
});

test("self-test: an approval card arrives with buttons, and a tap confirms it", async () => {
  const w = await world(
    scripted([
      call("responsibility_create", {
        spec: {
          title: "Synthetic flight",
          outcome: "Know when the flight lands",
          publicQuery: "synthetic flight status",
          schedule: "every 15m",
          notifyWhen: "Landed or diverted",
          end: "until_cancelled",
        },
      }),
      say("I have sent you a card to confirm."),
    ]) as any,
    undefined,
    { telegram: true, watches: true },
  );
  try {
    const tg = w.telegram!;
    await w.ask("Watch the synthetic flight for me.");
    const card = tg.owner
      .sees()
      .find((s) =>
        s.buttons.flat().some((b) => b.text === "Confirm monitoring"),
      );
    assert.ok(card, "no card with a Confirm button was shown");
    const status = async () =>
      (await w.db.query("SELECT status FROM approvals")).rows.map(
        (r) => r.status,
      );
    assert.deepEqual(await status(), ["pending"]);
    assert.equal(await tg.tap(card, "Confirm monitoring"), true);
    assert.deepEqual(await status(), ["approved"]);
    assert.equal(
      (await w.db.query("SELECT status FROM responsibilities")).rows[0]?.status,
      "active",
    );
    assert.deepEqual(tg.fake.unknown, []);
  } finally {
    await w.close();
  }
});
