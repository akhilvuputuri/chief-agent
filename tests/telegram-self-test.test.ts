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

test("self-test: /secret stores a key, deletes the message, and the value is in no table, log, call or model input", async () => {
  const { setOpsSink } = await import("../src/ops-log.js");
  const { clearSecretValues } = await import("../src/secret-values.js");
  const { execFileSync } = await import("node:child_process");
  const { readFileSync } = await import("node:fs");
  // Synthetic; long enough for the exact-match redaction.
  const VALUE = "synthetic-maps-key-0123456789abcdef";
  const ops: string[] = [];
  const previous = setOpsSink((line) => ops.push(line));
  const inputs: string[] = [];
  const steps: any[] = [
    call("shell", { command: "cat ~/.secrets/GOOGLE_MAPS_API_KEY" }),
    say("The maps key is there."),
  ];
  const model = {
    generate: async (input: unknown) => {
      inputs.push(JSON.stringify(input));
      return steps.shift() ?? say("Done.");
    },
  };
  const w = await world(model as any, undefined, { telegram: true });
  try {
    const tg = w.telegram!;
    const sent = tg.owner.send(`/secret GOOGLE_MAPS_API_KEY ${VALUE}`);
    await tg.quiet();
    assert.equal(
      tg.owner.sees().at(-1)!.text,
      "Saved GOOGLE_MAPS_API_KEY. Chief's tools and scripts can read it at ~/.secrets/GOOGLE_MAPS_API_KEY.",
    );
    // The owner's message is deleted, and no model turn ran for it.
    assert.ok(
      tg.fake.calls.some(
        (c) =>
          c.method === "deleteMessage" && Number(c.payload.message_id) === sent,
      ),
    );
    assert.deepEqual(inputs, []);
    assert.equal(
      readFileSync(join(w.home, ".secrets", "GOOGLE_MAPS_API_KEY"), "utf8"),
      VALUE,
    );
    // Listing shows the name only.
    tg.owner.send("/secret");
    await tg.quiet();
    assert.match(tg.owner.sees().at(-1)!.text, /- GOOGLE_MAPS_API_KEY, set /);

    // A turn: Chief knows the name, a command reads the file, and the result is redacted.
    const reply = await w.ask("Is the maps key set up?");
    assert.match(reply, /The maps key is there\./);
    assert.match(inputs[0]!, /homeSecrets.*GOOGLE_MAPS_API_KEY/);
    const shell = (
      await w.db.query(
        "SELECT result::text AS r FROM runtime_calls WHERE operation='shell'",
      )
    ).rows;
    assert.equal(shell.length, 1);
    assert.match(shell[0]!.r, /REDACTED_CREDENTIAL/);

    // The value is nowhere: no table, no Bot API call, no log line, no model input, no
    // commit in the home's history.
    const tables = (
      await w.db.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'",
      )
    ).rows.map((r) => r.table_name as string);
    assert.ok(tables.includes("inbound_updates") && tables.includes("events"));
    for (const table of tables) {
      const rows = (await w.db.query(`SELECT t::text AS row FROM "${table}" t`))
        .rows;
      for (const row of rows)
        assert.ok(!row.row.includes(VALUE), `the value is in ${table}`);
    }
    assert.ok(!JSON.stringify(tg.fake.calls).includes(VALUE));
    assert.ok(!ops.join("\n").includes(VALUE));
    assert.ok(!inputs.join("\n").includes(VALUE));
    assert.ok(
      !execFileSync("git", ["log", "-p", "--all"], {
        cwd: w.home,
        encoding: "utf8",
      }).includes(VALUE),
    );
    assert.deepEqual(tg.fake.unknown, []);

    // If Telegram refuses the delete, the reply says so.
    tg.fake.failing.add("deleteMessage");
    tg.owner.send(`/secret OTHER_API_KEY ${VALUE}-other`);
    await tg.quiet();
    assert.match(
      tg.owner.sees().at(-1)!.text,
      /^Saved OTHER_API_KEY\.[\s\S]*could not delete your message[\s\S]*delete it yourself/,
    );
  } finally {
    setOpsSink(previous);
    clearSecretValues();
    await w.close();
  }
});
