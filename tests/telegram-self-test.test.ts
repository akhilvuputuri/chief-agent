import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { scenarios } from "../evals/replay/scenarios.js";
import { OWNER, world } from "../evals/replay/world.js";
import { Gathering } from "../src/gathering/controller.js";
import { action } from "../src/gathering/schema.js";
import { GatheringBrowsers } from "../src/gathering/sessions.js";
import { FileVault } from "../src/gathering/vault.js";
import type { Database } from "../src/db.js";
import { sendBrowserSignIn } from "../src/telegram.js";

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

/** Fails if any row of any table holds the value. */
async function inNoTable(db: Database, value: string) {
  const tables = (
    await db.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'",
    )
  ).rows.map((r) => r.table_name as string);
  assert.ok(tables.includes("inbound_updates") && tables.includes("events"));
  for (const table of tables) {
    const rows = (await db.query(`SELECT t::text AS row FROM "${table}" t`))
      .rows;
    for (const row of rows)
      assert.ok(!row.row.includes(value), `the value is in ${table}`);
  }
}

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
    await inNoTable(w.db, VALUE);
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

test("self-test: a long reply reaches the owner whole, its last line included", async () => {
  const w = await world(
    scripted([
      say("Here is the plan. " + "step ".repeat(1500) + "Which day suits you?"),
    ]) as any,
    undefined,
    { telegram: true },
  );
  try {
    await w.ask("Plan it.");
    const shown = w.telegram!.owner.sees();
    assert.ok(shown.length > 1);
    assert.match(shown[0]!.text, /^Here is the plan\./);
    assert.match(shown.at(-1)!.text, /Which day suits you\?$/);
    for (const s of shown) assert.ok(s.text.length <= 4096);
    assert.equal(
      shown
        .map((s) => s.text)
        .join("")
        .match(/step/g)!.length,
      1500,
    );
    assert.deepEqual(
      shown.flatMap((s) => s.buttons),
      [],
    );
  } finally {
    await w.close();
  }
});

test("self-test: a browser sign-in reaches the owner as a button that opens the sign-in view, from a turn and from background work", async () => {
  let during = async () => {};
  const w = await world(
    { generate: async () => (await during(), say("Done.")) } as any,
    undefined,
    { telegram: true, topics: true },
  );
  try {
    const tg = w.telegram!;
    const key = Buffer.alloc(32, 7);
    let fail = false;
    const browsers = new GatheringBrowsers(
      w.db,
      key,
      {
        call: async (_user, id, command) =>
          command.kind === "open"
            ? {
                sessionId: id,
                snapshotId: randomUUID(),
                origin: "https://billing.example.com",
                path: "/",
                needsOwner: true,
                links: [],
                invoiceDates: [],
                notice: "Login page",
              }
            : {},
      },
      async (user, session) => {
        if (fail) throw new Error("synthetic Telegram failure");
        await sendBrowserSignIn(
          tg.bot,
          w.db,
          "https://chief.example.com",
          user,
          session,
        );
      },
    );
    const gather = new Gathering(
      w.db,
      new FileVault(w.db, key),
      undefined,
      browsers,
    );
    const call = async (run: string, input: object) =>
      (await gather.call(OWNER, run, action.parse(input))) as any;
    const run = randomUUID();
    await w.db.query(
      "INSERT INTO work_turns(run_id,user_id,request) VALUES($1,$2,'Get my invoice')",
      [run, OWNER],
    );
    const c = await call(run, {
      operation: "gather_start",
      requestKey: randomUUID(),
      objective: "Get the invoice",
      targets: [
        {
          key: "one",
          label: "Example Billing",
          month: "2026-09",
          browserOrigins: ["https://billing.example.com"],
        },
      ],
      sources: ["browser"],
    });
    assert.doesNotMatch(JSON.stringify(c), /\/miniapp\//);
    const browser = (from: string, command: object) =>
      call(from, {
        operation: "gather_browser",
        id: c.id,
        targetKey: "one",
        command,
      });
    const { sessionId } = await browser(run, {
      kind: "open",
      url: "https://billing.example.com/",
    });
    // The same collection's later pass, with no owner message behind it.
    const pass = randomUUID();
    await w.db.query(
      "INSERT INTO work_turns(run_id,user_id,request,task_id,revision,background) VALUES($1,$2,'Get my invoice',$3,1,true)",
      [pass, OWNER, c.taskId],
    );
    for (const from of [run, pass]) {
      const before = tg.owner.sees().length;
      const result = await browser(from, { kind: "handoff", sessionId });
      const [sent, ...more] = tg.owner.sees().slice(before);
      assert.deepEqual(more, []);
      assert.ok(sent!.thread, "not in a topic");
      assert.deepEqual(sent!.buttons, [
        [
          {
            text: "Sign in to billing.example.com",
            url: `https://chief.example.com/miniapp/?view=gathering&browser=${sessionId}`,
          },
        ],
      ]);
      // Telegram adds initData only for a web_app button; a url button opens a plain page.
      const markup = tg.fake.calls.at(-1)!.payload.reply_markup;
      assert.ok(
        (typeof markup === "string" ? JSON.parse(markup) : markup)
          .inline_keyboard[0][0].web_app,
      );
      // The model is told of the button and is given no link to paste.
      assert.equal(result.signInButtonSent, true);
      assert.match(result.notice, /Sign in to billing\.example\.com/);
      assert.doesNotMatch(JSON.stringify(result), /\/miniapp\//);
    }
    // A turn on this collection offers "Open invoices", but not beside a waiting sign-in.
    Object.assign(w.tools, { gathering: gather });
    during = async () => {
      await w.db.query(
        "UPDATE work_turns SET task_id=$1,revision=1 WHERE user_id=$2 AND task_id IS NULL",
        [c.taskId, OWNER],
      );
    };
    const offered = async () => {
      const before = tg.owner.sees().length;
      await w.ask("How is it going?");
      return tg.owner
        .sees()
        .slice(before)
        .flatMap((s) => s.buttons.flat().map((b) => b.text));
    };
    assert.deepEqual(await offered(), []);
    const state = (value: string) =>
      w.db.query("UPDATE gather_browser_sessions SET state=$2 WHERE id=$1", [
        sessionId,
        value,
      ]);
    await state("readonly");
    assert.deepEqual(await offered(), ["Open invoices"]);
    await state("owner");
    // A button that could not be sent is not reported as sent.
    fail = true;
    await assert.rejects(
      browser(run, { kind: "handoff", sessionId }),
      /could not be confirmed that the sign-in button reached them/,
    );
    assert.deepEqual(tg.fake.unknown, []);
  } finally {
    await w.close();
  }
});

test("self-test: what a script sent the owner is in the next turn's conversation, with its source and time", async () => {
  const asked: any[][] = [];
  const steps = [
    call("shell", { command: `chief notify "The backup finished."` }),
    say("Started."),
    call("routine_create", {
      name: "Gate watch",
      instruction: "Tell the owner about gate changes.",
      schedule: "every 5m",
      missedPolicy: "latest",
      command: "echo 'Gate changed to B4.'",
      onOutput: "send",
    }),
    say("Watching."),
    say("Yes, that was the gate."),
  ];
  const w = await world(
    {
      generate: async (input: any) => (
        asked.push(input.messages),
        steps.shift() ?? say("Done.")
      ),
    } as any,
    undefined,
    { telegram: true },
  );
  try {
    await w.earlier("Hello.", "Hello, what do you need?");
    await w.ask("Back up my files.");
    await w.ask("Watch the gate.");
    await w.advanceToNextRoutine();
    const reply = await w.ask("What was that?");
    assert.match(reply, /Yes, that was the gate\./);
    const seen = asked
      .at(-1)!
      .filter((m) => m.role === "assistant")
      .map((m) =>
        typeof m.content === "string" ? m.content : JSON.stringify(m.content),
      );
    const one = (text: RegExp) => {
      const found = seen.filter((m) => text.test(m));
      assert.equal(found.length, 1, `${text}: ${found.length}`);
      return found[0]!;
    };
    assert.match(
      one(/The backup finished\./),
      /^\[Already sent to the owner on .+ SGT\. From a command Chief ran\]/,
    );
    assert.match(
      one(/Gate changed to B4\./),
      /^\[Already sent to the owner on .+ SGT\. From routine 'Gate watch'\]/,
    );
    // The turn whose command sent a message kept its own reply too.
    one(/Started\./);
  } finally {
    await w.close();
  }
});

test("self-test: a secret in what a command sends, wakes Chief with or prints is redacted everywhere", async () => {
  const { setOpsSink } = await import("../src/ops-log.js");
  const { clearSecretValues } = await import("../src/secret-values.js");
  const VALUE = "synthetic-notify-key-0123456789abcdef";
  const ops: string[] = [];
  const previous = setOpsSink((line) => ops.push(line));
  const inputs: string[] = [];
  const key = "$(cat ~/.secrets/MAPS_API_KEY)";
  const steps: any[] = [
    call("shell", {
      command: `chief notify "Request failed for key=${key}" && chief wake "Look into key=${key}"`,
    }),
    call("routine_create", {
      name: "Key check",
      instruction: "Tell the owner about failures.",
      schedule: "every 5m",
      missedPolicy: "latest",
      command: `echo "Check failed for key=${key}"`,
      onOutput: "send",
    }),
    say("Started."),
  ];
  const w = await world(
    {
      generate: async (input: unknown) => {
        inputs.push(JSON.stringify(input));
        return steps.shift() ?? say("Done.");
      },
    } as any,
    undefined,
    { telegram: true },
  );
  try {
    const tg = w.telegram!;
    await w.earlier("Hello.", "Hello, what do you need?");
    tg.owner.send(`/secret MAPS_API_KEY ${VALUE}`);
    await tg.quiet();
    await w.ask("Check the maps key.");
    // The woken turn and the routine's command both run.
    await w.advanceToNextRoutine();
    await w.ask("What failed?");

    const shown = tg.owner.sees().map((s) => s.text);
    const last = inputs.at(-1)!;
    for (const text of [
      "Request failed for key=[REDACTED_CREDENTIAL]",
      "Check failed for key=[REDACTED_CREDENTIAL]",
    ]) {
      assert.ok(
        shown.some((s) => s.includes(text)),
        `not sent: ${text}`,
      );
      assert.ok(last.includes(text), `not in the conversation: ${text}`);
    }
    assert.ok(
      inputs.some((i) => i.includes("Look into key=[REDACTED_CREDENTIAL]")),
      "the woken turn did not get its text",
    );
    await inNoTable(w.db, VALUE);
    assert.ok(!JSON.stringify(tg.fake.calls).includes(VALUE));
    assert.ok(!inputs.join("\n").includes(VALUE));
    assert.ok(!ops.join("\n").includes(VALUE));
  } finally {
    setOpsSink(previous);
    clearSecretValues();
    await w.close();
  }
});

test("self-test: Chief drafts a calendar event itself, and only the owner's tap creates it", async () => {
  // Owner decision, 23 December 2026 (journal 251): no helper between Chief and the calendar.
  const w = await world(
    scripted([
      call("calendar_draft", {
        title: "Synthetic day off",
        start: "2031-03-04",
        end: "2031-03-04",
        allDay: true,
      }),
      say("The draft is waiting for your approval."),
    ]) as any,
    undefined,
    { telegram: true, calendar: true },
  );
  try {
    const tg = w.telegram!;
    await w.ask("Block 4 March 2031 as a day off.");
    const cards = tg.owner
      .sees()
      .filter((s) => s.buttons.flat().some((b) => b.text === "Approve event"));
    assert.equal(cards.length, 1);
    assert.match(cards[0]!.text, /All day, 1 day\n/);
    assert.deepEqual(w.created, []);
    assert.equal(
      await w.count(
        "SELECT count(*) AS n FROM events WHERE type='agent.child_started'",
      ),
      0,
    );
    assert.equal(await tg.tap(cards[0]!, "Approve event"), true);
    assert.deepEqual(
      w.created.map((e) => e.title),
      ["Synthetic day off"],
    );
    assert.match(
      tg.owner.sees().at(-1)!.text,
      /^Calendar event created\.\n\nSynthetic day off\nTue, 4 Mar 2031, all day/,
    );
    assert.deepEqual(tg.fake.unknown, []);
  } finally {
    await w.close();
  }
});

test("self-test: a decided calendar card says what was decided and can no longer be tapped", async () => {
  const titles = ["Synthetic lunch", "Synthetic call", "Synthetic walk"];
  const w = await world(
    scripted([
      ...titles.map((title) =>
        call("calendar_draft", {
          title,
          start: "2031-03-04T12:00:00+08:00",
          end: "2031-03-04T13:00:00+08:00",
        }),
      ),
      say("Three drafts are waiting for your approval."),
    ]) as any,
    undefined,
    { telegram: true, calendar: true },
  );
  try {
    const tg = w.telegram!;
    await w.ask("Draft lunch, a call and a walk on 4 March 2031.");
    const card = (title: string) =>
      tg.owner
        .sees()
        .find((s) => s.text.includes(title) && /Timezone:/.test(s.text))!;
    for (const [title, button, outcome, confirmation] of [
      [
        titles[0]!,
        "Approve event",
        /^Approved\. Event created\.\n\nSynthetic lunch\nStart: /,
        /^Calendar event created\./,
      ],
      [
        titles[1]!,
        "Decline",
        /^Declined\. No event was created\.\n\nSynthetic call\nStart: /,
        /^Draft declined\. No event was created\./,
      ],
      [
        titles[2]!,
        "Approve event",
        /^Expired\. No event was created\.\n\nSynthetic walk\nStart: /,
        /^This card expired before you decided, so no event was created\./,
      ],
    ] as const) {
      if (title === titles[2])
        await w.db.query(
          "UPDATE approvals SET expires_at=now()-interval '1 minute' WHERE payload->'draft'->>'title'=$1",
          [title],
        );
      const before = { ...card(title) };
      assert.match(before.text, /^Create calendar event\?/);
      await tg.tap(before, button);
      const after = { ...card(title) };
      assert.equal(after.messageId, before.messageId);
      assert.match(after.text, outcome);
      assert.doesNotMatch(after.text, /\?|Approve these exact details/);
      assert.deepEqual(after.buttons, []);
      const said = tg.owner.sees().at(-1)!.text;
      assert.match(said, confirmation);
      assert.ok(said.includes(`\n\n${title}\nTue, 4 Mar 2031, 12:00`), said);
      // A tap from a phone still showing the old card changes nothing.
      const created = w.created.length;
      for (const label of ["Approve event", "Decline"])
        await tg.tap(before, label);
      assert.deepEqual(card(title).text, after.text);
      assert.deepEqual(card(title).buttons, []);
      assert.equal(w.created.length, created);
    }
    assert.deepEqual(
      w.created.map((e) => e.title),
      [titles[0]],
    );
    assert.deepEqual(tg.fake.unknown, []);
  } finally {
    await w.close();
  }
});
