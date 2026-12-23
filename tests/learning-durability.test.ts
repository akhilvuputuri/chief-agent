import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import type { Database } from "../src/db.js";
import {
  bracketed,
  claimOf,
  contextFlags,
  contextProblem,
  durabilityFlags,
  fitted,
  Learner,
  LEARNER_PROMPT_VERSION,
  LEARNING_LIMITS,
  labelTurn,
  mergeSupport,
  placeContext,
} from "../src/learning.js";
import { isNote, MemoryStore } from "../src/memory.js";
import type { Generation, ModelAdapter } from "../src/model.js";
import { projectEventRecord } from "../src/ops-log.js";
import { closeAfter, migratedPGlite } from "./helpers/pglite.js";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
// 04:00 Singapore on 28 November 2026.
const NIGHT = new Date("2026-11-27T20:00:00Z");

async function setup(t: { after(fn: () => Promise<void>): void }) {
  const pg = await migratedPGlite();
  closeAfter(t, pg);
  const db = pg as unknown as Database;
  await db.query("INSERT INTO users(id) VALUES('owner')");
  await db.query("INSERT INTO conversations(user_id) VALUES('owner')");
  return db;
}

let ordinal = 0;
/** One ordinary conversation turn: what the owner wrote, when, and Chief's reply. */
async function turn(
  db: Database,
  o: {
    says: string;
    reply?: string;
    at: Date;
    /** Why the run stopped; only an answered turn is an item. */
    stop?: string;
    /** Store the pointer a long answer is followed by. */
    pointer?: boolean;
  },
) {
  const run = randomUUID();
  await db.query(
    "INSERT INTO runtime_runs(id,user_id,task_id,state,stop_reason,started_at) VALUES($1,'owner',NULL,'stopped',$3,$2)",
    [run, o.at, o.stop ?? "answer"],
  );
  await db.query(
    "INSERT INTO work_turns(run_id,user_id,request,task_id,background) VALUES($1,'owner',$2,NULL,false)",
    [run, o.says],
  );
  await db.query(
    "INSERT INTO conversation_inputs(id,user_id,run_id,message,state,received_at) VALUES($1,'owner',$2,$3,'completed',$4)",
    [randomUUID(), run, o.says, o.at],
  );
  for (const content of [
    o.reply ?? "Done.",
    ...(o.pointer
      ? [
          `[Saved answer details: observationId=${randomUUID()}. Use observation_read with offsets to retrieve the original answer envelope for follow-up questions.]`,
        ]
      : []),
  ]) {
    const payload = { role: "assistant", content };
    const hash = createHash("sha256")
      .update(JSON.stringify(payload) + ++ordinal)
      .digest("hex");
    await db.query(
      "INSERT INTO message_contents(user_id,hash,payload,characters) VALUES('owner',$1,$2::jsonb,$3)",
      [hash, JSON.stringify(payload), content.length],
    );
    await db.query(
      "INSERT INTO conversation_messages(user_id,ordinal,hash,run_id) VALUES('owner',$1,$2,$3)",
      [ordinal, hash, run],
    );
  }
  return run;
}

type Call = [string, Record<string, unknown>];
function model(script: (input: any, n: number) => Call[]) {
  const inputs: any[] = [];
  const adapter: ModelAdapter = {
    generate: async (input): Promise<Generation> => {
      inputs.push(JSON.parse(JSON.stringify(input)));
      return {
        message: {
          role: "assistant",
          content: null,
          tool_calls: script(input, inputs.length).map(([name, args]) => ({
            id: randomUUID(),
            type: "function" as const,
            function: { name, arguments: JSON.stringify(args) },
          })),
        },
      };
    },
  };
  return { adapter, inputs };
}

const run = (db: Database, adapter: ModelAdapter, now = NIGHT) =>
  new Learner(db, {
    model: adapter,
    modelName: "test/model",
    clock: () => now,
  }).run("owner", now) as Promise<Record<string, any>>;

const shown = (input: any) => JSON.parse(input.messages[1].content);
const results = (input: any) =>
  input.messages
    .filter((m: any) => m.role === "tool")
    .map((m: any) => JSON.parse(m.content));
const fact = (
  key: string,
  value: string,
  quote: string,
  durability: string,
  item: string,
  more: Record<string, unknown> = {},
): Call => [
  "learn_fact",
  { key, value, quote, durability, taskIds: [item], reason: "Test", ...more },
];
const head = async (db: Database, key: string) =>
  (await new MemoryStore(db).active("owner")).find((r) => r.key === key);

test("a habit resting on one request is flagged, and a general statement or a repeat is not", () => {
  // The first judge run's most common failure: a request worded as a preference.
  assert.deepEqual(
    durabilityFlags(
      "Book me an aisle seat",
      "Prefers aisle seats",
      "standing",
      1,
    ),
    ["habitual_framing"],
  );
  assert.deepEqual(
    durabilityFlags(
      "Is it raining in Tanjong Pagar?",
      "Usually asks about weather in Tanjong Pagar",
      "standing",
      1,
    ),
    ["quoted_question", "habitual_framing"],
  );
  // The owner speaking generally is the basis a preference needs.
  for (const quote of [
    "I prefer aisle seats",
    "I always take the aisle",
    "Next time book the aisle",
    "From now on, aisle seats",
    "I'm an aisle person",
    "I don’t like window seats",
  ])
    assert.deepEqual(
      durabilityFlags(quote, "Prefers aisle seats", "standing", 1),
      [],
      quote,
    );
  // "Wants" and "needs" claim a habit too; "would like" is a request, not a liking.
  assert.deepEqual(
    durabilityFlags(
      "Book me an aisle seat",
      "Wants aisle seats",
      "standing",
      1,
    ),
    ["habitual_framing"],
  );
  assert.deepEqual(
    durabilityFlags(
      "I would like a refund for this order",
      "Would like a refund for the order",
      "standing",
      1,
    ),
    [],
  );
  // No habit wording, nothing to flag: a plain fact.
  assert.deepEqual(
    durabilityFlags(
      "my wife Priya is joining",
      "Wife is named Priya",
      "standing",
      1,
    ),
    [],
  );
  // Seen on a second day, the repeat is the basis; notes and dated facts claim no habit.
  assert.deepEqual(
    durabilityFlags(
      "Book me an aisle seat",
      "Prefers aisle seats",
      "standing",
      2,
    ),
    [],
  );
  assert.deepEqual(
    durabilityFlags("Book me an aisle seat?", "Always asked", "one_off", 1),
    [],
  );
  assert.deepEqual(
    durabilityFlags("aisle seats this week", "Prefers aisle", "time_bound", 1),
    [],
  );
});

test("support joins earlier evidence, counts separate days, and stays bounded", () => {
  // A revision from before support was recorded counts as one sighting on its work day.
  const first = mergeSupport({ messageIds: ["a"], workDate: "2026-11-01" }, [
    { id: "b", date: "2026-11-03" },
  ]);
  assert.deepEqual(first.support, [
    { id: "a", date: "2026-11-01" },
    { id: "b", date: "2026-11-03" },
  ]);
  assert.deepEqual(first.seenDays, ["2026-11-01", "2026-11-03"]);
  // The same message cited again adds nothing; the same day counts once.
  const again = mergeSupport(first, [
    { id: "b", date: "2026-11-03" },
    { id: "c", date: "2026-11-03" },
  ]);
  assert.equal(again.support.length, 3);
  assert.equal(again.seenDays.length, 2);
  // The newest messages are kept, and the days go on counting.
  let grown: ReturnType<typeof mergeSupport> = mergeSupport(undefined, []);
  for (let i = 1; i <= LEARNING_LIMITS.supportMessages + 3; i++)
    grown = mergeSupport(grown, [
      { id: `m${i}`, date: `2026-10-${String(i).padStart(2, "0")}` },
    ]);
  assert.equal(grown.support.length, LEARNING_LIMITS.supportMessages);
  assert.equal(
    grown.support.at(-1)!.id,
    `m${LEARNING_LIMITS.supportMessages + 3}`,
  );
  assert.equal(grown.seenDays.length, LEARNING_LIMITS.supportMessages + 3);
  assert.deepEqual(mergeSupport(undefined, []), { support: [], seenDays: [] });
});

test("one request is saved as a note outside every turn, and a repeat on another day makes it a preference", async (t) => {
  const db = await setup(t);
  const store = new MemoryStore(db);
  const tokyo = await turn(db, {
    says: "Get me an aisle seat on the Tokyo flight",
    reply: "Booked 14C.",
    at: new Date(NIGHT.getTime() - 50 * HOUR),
  });
  const first = await run(
    db,
    model(() => [
      fact(
        "aisle_seat",
        "Asked for an aisle seat on the Tokyo flight",
        "Get me an aisle seat on the Tokyo flight",
        "one_off",
        tokyo,
      ),
      ["learn_finish", {}],
    ]).adapter,
  );
  assert.deepEqual([first.notes, first.facts, first.flagged], [1, 0, 0]);
  const note = (await head(db, "aisle_seat"))!;
  assert.equal(isNote(note), true);
  assert.equal(note.source.durability, "one_off");
  assert.equal(note.source.quote, "Get me an aisle seat on the Tokyo flight");
  assert.deepEqual(note.source.seenDays, ["2026-11-25"]);
  assert.equal(note.source.promptVersion, LEARNER_PROMPT_VERSION);
  // It is memory (listed, recalled, rolled back) but no turn gets it as context.
  const before = await store.select("owner");
  assert.deepEqual(before.learned, []);
  assert.ok(!before.selected.includes(note.id));
  assert.ok(!before.omitted.includes(note.id));

  // Two nights later the owner has asked for the same thing on another trip.
  const later = new Date(NIGHT.getTime() + 2 * DAY);
  const osaka = await turn(db, {
    says: "Aisle seat again for the Osaka trip please",
    reply: "Booked 9D.",
    at: new Date(later.getTime() - 30 * HOUR),
  });
  const second = model((input) => {
    // The learner sees the note with its day, which is what lets it spot the repeat.
    const current = shown(input).current.find(
      (c: any) => c.key === "aisle_seat",
    );
    assert.equal(current.once, "2026-11-25");
    assert.equal(current.learned, true);
    return [
      fact(
        "aisle_seat",
        "Prefers aisle seats",
        "Aisle seat again for the Osaka trip",
        "standing",
        osaka,
      ),
      ["learn_finish", {}],
    ];
  });
  const promoted = await run(db, second.adapter, later);
  assert.deepEqual(
    [promoted.facts, promoted.notes, promoted.flagged],
    [1, 0, 0],
  );
  const preference = (await head(db, "aisle_seat"))!;
  assert.equal(isNote(preference), false);
  // Two days of evidence: no habit flag, and the judge will read both messages.
  assert.deepEqual(preference.flags, []);
  assert.deepEqual(preference.source.seenDays, ["2026-11-25", "2026-11-28"]);
  assert.equal((preference.source.messageIds as string[]).length, 2);
  assert.deepEqual(
    (await store.select("owner")).learned.map((l) => [l.key, l.value]),
    [["aisle_seat", "Prefers aisle seats"]],
  );
  // Undoing that night brings the note back as a note, still out of context.
  await store.rollback("owner", { learnerRun: promoted.learnerRun }, "test");
  const restored = (await head(db, "aisle_seat"))!;
  assert.equal(restored.value, "Asked for an aisle seat on the Tokyo flight");
  assert.equal(isNote(restored), true);
  assert.deepEqual((await store.select("owner")).learned, []);
});

test("a note dated by its item's day is not warned for the date, but another number still is", async (t) => {
  const db = await setup(t);
  const tokyo = await turn(db, {
    says: "Get me an aisle seat on the Tokyo flight",
    at: new Date(NIGHT.getTime() - 50 * HOUR),
  });
  const osaka = await turn(db, {
    says: "Book seats on the Osaka train",
    at: new Date(NIGHT.getTime() - 50 * HOUR),
  });
  const result = await run(
    db,
    model(() => [
      fact(
        "tokyo_seat",
        "On 25 November asked for an aisle seat on the Tokyo flight",
        "Get me an aisle seat on the Tokyo flight",
        "one_off",
        tokyo,
      ),
      fact(
        "osaka_seats",
        "Asked on 2026-11-25 for 3 seats on the Osaka train",
        "Book seats on the Osaka train",
        "one_off",
        osaka,
      ),
      ["learn_finish", {}],
    ]).adapter,
  );
  assert.deepEqual([result.notes, result.flagged], [2, 2]);
  // The day is the item's, which the host showed the learner: reworded, not a warning.
  assert.deepEqual((await head(db, "tokyo_seat"))!.flags, ["paraphrased"]);
  // A number the owner never wrote still warns, dated or not.
  assert.deepEqual((await head(db, "osaka_seats"))!.flags, [
    "paraphrased",
    "unquoted_number",
  ]);
});

test("a preference claimed from one request or a question is saved with a flag that pruning can rank by", async (t) => {
  const db = await setup(t);
  const at = (hours: number) => new Date(NIGHT.getTime() - hours * HOUR);
  const seat = await turn(db, {
    says: "Book me an aisle seat please",
    at: at(50),
  });
  const meetings = await turn(db, {
    says: "I prefer morning meetings",
    at: at(49),
  });
  const rain = await turn(db, {
    says: "Is it raining in Tanjong Pagar?",
    at: at(48),
  });
  const result = await run(
    db,
    model(() => [
      fact(
        "seat",
        "Prefers aisle seats",
        "Book me an aisle seat",
        "standing",
        seat,
      ),
      fact(
        "meetings",
        "Prefers morning meetings",
        "I prefer morning meetings",
        "standing",
        meetings,
      ),
      fact(
        "rain",
        "Asks about rain in Tanjong Pagar",
        "Is it raining in Tanjong Pagar?",
        "standing",
        rain,
      ),
      ["learn_finish", {}],
    ]).adapter,
  );
  assert.equal(result.facts, 3);
  assert.deepEqual((await head(db, "seat"))!.flags, ["habitual_framing"]);
  assert.deepEqual((await head(db, "meetings"))!.flags, []);
  assert.ok((await head(db, "rain"))!.flags.includes("quoted_question"));
  // A doubt about scope, not a risk: a turn that carries them does not log a warning.
  assert.equal((await new MemoryStore(db).select("owner")).flagged, 0);
});

test("a fact seen again on another day gains support as a revision, and the same day adds nothing", async (t) => {
  const db = await setup(t);
  const store = new MemoryStore(db);
  const propose = (item: string, quote: string) =>
    model(() => [
      fact("diet", "Is vegetarian", quote, "standing", item),
      ["learn_finish", {}],
    ]).adapter;
  const first = await turn(db, {
    says: "I'm vegetarian, remember",
    at: new Date(NIGHT.getTime() - 50 * HOUR),
  });
  assert.equal((await run(db, propose(first, "I'm vegetarian"))).facts, 1);
  const night2 = new Date(NIGHT.getTime() + 2 * DAY);
  const second = await turn(db, {
    says: "No meat for me, I'm vegetarian",
    at: new Date(night2.getTime() - 30 * HOUR),
  });
  const again = await run(db, propose(second, "I'm vegetarian"), night2);
  assert.deepEqual([again.reinforced, again.facts, again.unchanged], [1, 0, 0]);
  const history = await store.history("owner", "diet");
  assert.equal(history.length, 2);
  assert.deepEqual(history[1]!.source.seenDays, ["2026-11-25", "2026-11-28"]);
  assert.equal(history[1]!.value, "Is vegetarian");
  // A second message on a day already counted is not a new sighting.
  const night3 = new Date(NIGHT.getTime() + 3 * DAY);
  const sameDay = await turn(db, {
    says: "As I said, I'm vegetarian",
    at: new Date(night2.getTime() - 29 * HOUR),
  });
  const third = await run(db, propose(sameDay, "I'm vegetarian"), night3);
  assert.deepEqual([third.reinforced, third.unchanged], [0, 1]);
  assert.equal((await store.history("owner", "diet")).length, 2);
});

test("a time-bound fact needs a sound end date, shows it to turns, and is retired the night after it ends", async (t) => {
  const db = await setup(t);
  const store = new MemoryStore(db);
  const briefings = await turn(db, {
    says: "Until Saturday, send my briefings at 7am",
    at: new Date(NIGHT.getTime() - 50 * HOUR),
  });
  const quote = "Until Saturday, send my briefings at 7am";
  const { adapter, inputs } = model((_input, n) =>
    n === 1
      ? [
          fact("a", "Wants briefings at 7am", quote, "time_bound", briefings),
          fact("b", "Wants briefings at 7am", quote, "standing", briefings, {
            until: "2026-11-28",
          }),
          fact("c", "Wants briefings at 7am", quote, "time_bound", briefings, {
            until: "2026-11-24",
          }),
          fact("d", "Wants briefings at 7am", quote, "time_bound", briefings, {
            until: "2026-11-27",
          }),
          fact("e", "Wants briefings at 7am", quote, "time_bound", briefings, {
            until: "2028-01-01",
          }),
          fact("f", "Wants briefings at 7am", quote, "time_bound", briefings, {
            until: "2026-02-30",
          }),
          fact(
            "briefing_time",
            "Wants briefings at 7am until Saturday",
            quote,
            "time_bound",
            briefings,
            { until: "2026-11-28" },
          ),
          ["learn_finish", {}],
        ]
      : [["learn_finish", {}]],
  );
  const result = await run(db, adapter);
  assert.deepEqual(
    results(inputs[1])
      .map((r: any) => r.refused ?? "accepted")
      .slice(0, 7),
    [
      "until goes with time_bound, and only with it",
      "until goes with time_bound, and only with it",
      "until is before the cited work; nothing is left to hold",
      // Saturday 28 November is today in Singapore; Friday has already gone.
      "That has already ended; save a one_off note of it if it is worth keeping",
      "until is more than a year away; save it as standing or leave it",
      "until is not a real date",
      "accepted",
    ],
  );
  assert.equal(result.facts, 1);
  assert.deepEqual(
    (await store.select("owner")).learned.map((l) => [l.key, l.until]),
    [["briefing_time", "2026-11-28"]],
  );
  // Still in force on its last day's night; gone the night after.
  const sunday = await run(
    db,
    model(() => [["learn_finish", {}]]).adapter,
    new Date(NIGHT.getTime() + DAY),
  );
  assert.equal(sunday.expired, 1);
  assert.equal(await head(db, "briefing_time"), undefined);
  assert.deepEqual((await store.select("owner")).learned, []);
  const last = (await store.history("owner", "briefing_time")).at(-1)!;
  assert.deepEqual(
    [last.status, last.reason, last.learner_run],
    ["retired", "Held until 2026-11-28", sunday.learnerRun],
  );
  // The learner's own retirement leaves the key open. Undoing that night brings the fact
  // back without its end date, so it is not retired again the night after.
  assert.deepEqual(await store.removed("owner"), []);
  await store.rollback("owner", { learnerRun: sunday.learnerRun }, "test");
  const back = (await head(db, "briefing_time"))!;
  assert.equal(back.value, "Wants briefings at 7am until Saturday");
  assert.equal(back.source.until, undefined);
  const monday = await run(
    db,
    model(() => [["learn_finish", {}]]).adapter,
    new Date(NIGHT.getTime() + 2 * DAY),
  );
  assert.equal(monday.expired, undefined);
  assert.ok(await head(db, "briefing_time"));
  const line: any = projectEventRecord("learner.finished", "run", {
    state: "completed",
    notes: 2,
    reinforced: 1,
    ...sunday,
  });
  assert.deepEqual(
    [line.expiredCount, line.noteCount, line.reinforcedCount],
    [1, 2, 1],
  );
});

test("a redirected answer is a pitfall, and the owner's next message is shown beside the turn", async (t) => {
  const db = await setup(t);
  const at = (hours: number) => new Date(NIGHT.getTime() - hours * HOUR);
  const calendar = await turn(db, {
    says: "What's on my calendar tomorrow?",
    reply: "You have three meetings: standup, design review and a 1:1.",
    at: at(50),
  });
  const reaction = await turn(db, {
    says: "Next time just list the times",
    reply: "Will do.",
    at: at(49.9),
  });
  const news = await turn(db, {
    says: "Summarise today's tech news for me",
    reply: "Here is a long summary.",
    at: at(40),
  });
  await turn(db, {
    says: "Summarise the tech news for me today",
    reply: "Three bullets.",
    at: at(39.9),
  });
  // What the turn loop stored when the owner asked again in other words.
  await db.query(
    "INSERT INTO events(run_id,user_id,type,data) VALUES($1,'owner','turn.redirect',$2::jsonb)",
    [news, JSON.stringify({ kind: "rephrase", by: randomUUID() })],
  );
  const { adapter, inputs } = model(() => [["learn_finish", {}]]);
  const result = await run(db, adapter);
  const items = new Map<string, any>(
    shown(inputs[0]).tasks.map((x: any) => [x.id, x]),
  );
  assert.deepEqual(
    [items.get(calendar).label, items.get(calendar).ownerNext],
    ["success", "Next time just list the times"],
  );
  assert.deepEqual(
    [items.get(news).label, items.get(news).reasons],
    ["pitfall", ["turn", "owner_redirected", "redirect_rephrase"]],
  );
  // The reaction is also its own item, where its words can be quoted.
  assert.equal(items.get(reaction).request, "Next time just list the times");
  assert.equal(result.pitfall, 1);
  assert.deepEqual(
    labelTurn({
      stopReason: "answer",
      failedCalls: 0,
      uncertainCalls: 0,
      ownerChars: 40,
      calls: 0,
      corrected: false,
      redirected: "pushback",
    }),
    {
      label: "pitfall",
      reasons: ["turn", "owner_redirected", "redirect_pushback"],
    },
  );
});

test("a standing fact is never demoted to a note, and a note is not promoted on the day it was written", async (t) => {
  const db = await setup(t);
  const store = new MemoryStore(db);
  const at = (hours: number) => new Date(NIGHT.getTime() - hours * HOUR);
  const general = await turn(db, {
    says: "I always want an aisle seat",
    at: at(50),
  });
  const tokyo = await turn(db, {
    says: "Get me an early flight to Tokyo",
    at: at(49),
  });
  await run(
    db,
    model(() => [
      fact(
        "seat",
        "Prefers aisle seats",
        "I always want an aisle seat",
        "standing",
        general,
      ),
      fact(
        "early",
        "Asked for an early flight to Tokyo",
        "Get me an early flight to Tokyo",
        "one_off",
        tokyo,
      ),
      ["learn_finish", {}],
    ]).adapter,
  );
  // The same night's second batch: later messages of the same two days.
  const night2 = new Date(NIGHT.getTime() + 2 * DAY);
  const osaka = await turn(db, {
    says: "Aisle seat for the Osaka trip",
    at: new Date(night2.getTime() - 30 * HOUR),
  });
  const sameDay = await turn(db, {
    says: "Early flight please, as before",
    at: at(48),
  });
  const generalLater = await turn(db, {
    says: "I prefer early flights in general",
    at: at(47),
  });
  const { adapter, inputs } = model((_input, n) =>
    n === 1
      ? [
          // One more occasion of a standing fact, wrongly sent as a note under its key.
          fact(
            "seat",
            "Asked for an aisle seat for Osaka",
            "Aisle seat for the Osaka trip",
            "one_off",
            osaka,
          ),
          fact(
            "seat",
            "Prefers aisle seats",
            "Aisle seat for the Osaka trip",
            "one_off",
            osaka,
          ),
          // An exception with an end date would expire and leave the key with nothing.
          fact(
            "seat",
            "Wants a window seat for the Osaka trip",
            "Aisle seat for the Osaka trip",
            "time_bound",
            osaka,
            { until: "2026-12-05" },
          ),
          // A second message on the note's own day is still one occasion.
          fact(
            "early",
            "Prefers early flights",
            "Early flight please",
            "standing",
            sameDay,
          ),
          ["learn_finish", {}],
        ]
      : [
          // Said generally, even on the same day, it is a preference.
          fact(
            "early",
            "Prefers early flights",
            "I prefer early flights in general",
            "standing",
            generalLater,
          ),
          ["learn_finish", {}],
        ],
  );
  const result = await run(db, adapter, night2);
  const refusals = results(inputs[1]).map((r: any) => r.refused ?? "accepted");
  assert.match(refusals[0], /holds a standing fact/);
  assert.match(refusals[1], /holds a standing fact/);
  assert.match(refusals[2], /time-bound exception its own key/);
  assert.match(
    refusals[3],
    /only when another day repeats it or the owner says it generally/,
  );
  assert.equal(result.facts, 1);
  // The preference is still a preference, in context, and the note became one properly.
  assert.deepEqual(
    (await store.select("owner")).learned.map((l) => [l.key, l.value]),
    [
      ["early", "Prefers early flights"],
      ["seat", "Prefers aisle seats"],
    ],
  );
  assert.equal(isNote((await head(db, "seat"))!), false);
  assert.deepEqual((await head(db, "early"))!.flags, []);
});

test("a changed mind starts its own evidence, so the old claim's days do not vouch for the new one", async (t) => {
  const db = await setup(t);
  const window = await turn(db, {
    says: "Book me a window seat",
    at: new Date(NIGHT.getTime() - 50 * HOUR),
  });
  await run(
    db,
    model(() => [
      fact(
        "seat",
        "Prefers window seats",
        "Book me a window seat",
        "standing",
        window,
      ),
      ["learn_finish", {}],
    ]).adapter,
  );
  const night2 = new Date(NIGHT.getTime() + 2 * DAY);
  const aisle = await turn(db, {
    says: "Book me an aisle seat",
    at: new Date(night2.getTime() - 30 * HOUR),
  });
  await run(
    db,
    model(() => [
      fact(
        "seat",
        "Prefers aisle seats",
        "Book me an aisle seat",
        "standing",
        aisle,
        { changed: true },
      ),
      ["learn_finish", {}],
    ]).adapter,
    night2,
  );
  const changed = (await head(db, "seat"))!;
  assert.equal(changed.value, "Prefers aisle seats");
  // One day behind the new claim, so it is still a habit on one day's evidence, and the
  // judge is shown only the message that says it.
  assert.deepEqual(changed.source.seenDays, ["2026-11-28"]);
  assert.equal((changed.source.messageIds as string[]).length, 1);
  assert.deepEqual(changed.flags, ["habitual_framing"]);
});

const ASKED = "Can you check if this opens on the tablet";
const REPLIED =
  "I opened the library renewal form for the two overdue books on the tablet and it loaded.";

test("a value's bracketed details must each rest on words of the exchange that name a thing, not a want", () => {
  const said = {
    owner: [ASKED, "It is the blue pair from Uniqlo"],
    chief: [REPLIED],
  };
  const page = {
    detail: "the library renewal form",
    quote: "the library renewal form for the two overdue books",
  };
  const pair = { detail: "the blue pair", quote: "the blue pair from Uniqlo" };
  const value = `Asked for a tablet check of [${page.detail}]`;
  assert.deepEqual(bracketed(value), [page.detail]);
  assert.equal(claimOf(value), "Asked for a tablet check of");
  assert.equal(claimOf("Asked for [the form], twice"), "Asked for, twice");
  // Nothing in brackets and no context is the ordinary case.
  assert.equal(
    contextProblem("Prefers aisle seats", undefined, said, "one_off"),
    undefined,
  );
  assert.equal(contextProblem(value, [page], said, "one_off"), undefined);
  // Brackets and entries pair up one to one.
  assert.match(
    contextProblem(value, undefined, said, "one_off")!,
    /exactly one context/,
  );
  assert.match(
    contextProblem("Asked for a tablet check", [page], said, "one_off")!,
    /exactly one context/,
  );
  assert.match(
    contextProblem(value, [page, page], said, "one_off")!,
    /exactly one context/,
  );
  assert.match(
    contextProblem("Asked for [a [nested] check", undefined, said, "one_off")!,
    /pair up/,
  );
  // The quote must be in the exchange, and the detail's own words in the quote.
  assert.match(
    contextProblem(
      value,
      [{ ...page, quote: "the renewal page of your library" }],
      said,
      "one_off",
    )!,
    /exact words of Chief's reply/,
  );
  assert.match(
    contextProblem(
      "Asked for a tablet check of [the gym booking]",
      [{ detail: "the gym booking", quote: page.quote }],
      said,
      "one_off",
    )!,
    /words taken from its context quote/,
  );
  assert.match(
    contextProblem(
      "Asked for a tablet check of [the one]",
      [{ detail: "the one", quote: page.quote }],
      said,
      "one_off",
    )!,
    /must name something/,
  );
  // A want, a habit, a refusal or what the owner did is never context, whoever's words carry
  // it: framing words that are fine in a claim ("wanted", "uses", "only") are not in a detail.
  for (const detail of [
    "and prefers the tablet",
    "always on the tablet",
    "not the renewal form",
    "wanted the library renewal form",
    "requested the library renewal form",
    "uses the library renewal form",
    "only the library renewal form",
  ])
    assert.match(
      contextProblem(
        `Asked for a tablet check [${detail}]`,
        [{ detail, quote: REPLIED }],
        said,
        "one_off",
      )!,
      /only names what the owner was referring to/,
    );
  // Whose words a detail rests on is recorded, the owner's first.
  assert.deepEqual(placeContext([page, pair], said, "one_off"), [
    { ...page, from: "chief" },
    { ...pair, from: "owner" },
  ]);
  assert.deepEqual(
    placeContext([{ detail: "x", quote: "nowhere said" }], said, "one_off"),
    [],
  );
  // Only a note, which no turn is shown, may rest on Chief's words.
  for (const durability of ["standing", "time_bound"] as const)
    assert.match(
      contextProblem(
        `Checks [${page.detail}] on the tablet`,
        [page],
        said,
        durability,
      )!,
      /Only a one_off note may carry a detail taken from Chief's words/,
    );
  assert.equal(
    contextProblem("Wears [the blue pair] to work", [pair], said, "standing"),
    undefined,
  );
  // A detail from Chief's words is marked for pruning, and a number or an address in it is a
  // warning, as it is in a value.
  assert.deepEqual(
    contextFlags([{ detail: "card 4471-2290", quote: "q", from: "chief" }]),
    ["chief_context", "unquoted_number"],
  );
  assert.deepEqual(
    contextFlags([{ detail: "card 4471-2290", quote: "q", from: "owner" }]),
    [],
  );
  assert.deepEqual(contextFlags(placeContext([pair], said, "one_off")), []);
  assert.deepEqual(contextFlags(placeContext([page], said, "one_off")), [
    "chief_context",
  ]);
  assert.deepEqual(
    contextFlags([
      { detail: "the page at track.example.com", quote: "q", from: "chief" },
      { detail: "the bank transfer", quote: "q", from: "chief" },
    ]),
    ["chief_context", "unquoted_contact", "unquoted_payment"],
  );
});

test("a note may name what the owner pointed at, backed by Chief's reply, and the learner is told one request is no trait", async (t) => {
  const db = await setup(t);
  const item = await turn(db, {
    says: ASKED,
    reply: REPLIED,
    at: new Date(NIGHT.getTime() - 50 * HOUR),
  });
  const quote = "check if this opens on the tablet";
  const page = {
    detail: "the library renewal form",
    quote: "the library renewal form for the two overdue books",
  };
  const { adapter, inputs } = model((_input, n) =>
    n === 1
      ? [
          // Brackets with nothing behind them.
          fact(
            "no_entry",
            "Asked for a tablet check of [the renewal form]",
            quote,
            "one_off",
            item,
          ),
          // Words Chief never said.
          fact(
            "not_said",
            "Asked for a tablet check of [the renewal form]",
            quote,
            "one_off",
            item,
            {
              context: [
                {
                  detail: "the renewal form",
                  quote: "the renewal form was sent",
                },
              ],
            },
          ),
          // A preference smuggled in as context.
          fact(
            "a_want",
            "Asked for a tablet check [and prefers the tablet]",
            quote,
            "one_off",
            item,
            {
              context: [
                {
                  detail: "and prefers the tablet",
                  quote: "on the tablet and it loaded",
                },
              ],
            },
          ),
          fact(
            "browser_check",
            `Asked for a tablet check of [${page.detail}]`,
            quote,
            "one_off",
            item,
            { context: [page] },
          ),
          ["learn_finish", {}],
        ]
      : [["learn_finish", {}]],
  );
  const result = await run(db, adapter);
  assert.deepEqual([result.notes, result.facts], [1, 0]);
  const answers = results(inputs[1]);
  assert.match(answers[0].refused, /exactly one context/);
  assert.match(answers[1].refused, /exact words of Chief's reply/);
  assert.match(
    answers[2].refused,
    /only names what the owner was referring to/,
  );
  assert.deepEqual(answers[3], { accepted: true });
  const note = (await head(db, "browser_check"))!;
  assert.equal(isNote(note), true);
  assert.deepEqual(note.source.context, [{ ...page, from: "chief" }]);
  // The owner's claim is all in the owner's words, so only the context is marked.
  assert.deepEqual(note.flags, ["chief_context"]);
  assert.equal(note.source.promptVersion, LEARNER_PROMPT_VERSION);
  // The wording that stopped one request becoming a preference elsewhere, and the brackets rule.
  const instructions = inputs[0].messages[0].content as string;
  assert.match(
    instructions,
    /Never infer a trait, skill, mood, habit or preference/,
  );
  assert.match(
    instructions,
    /What the owner asked, wants, likes, uses or usually does is never context/,
  );
  assert.match(
    instructions,
    /Only a one_off note may take a detail from Chief's words/,
  );
  // The tool takes the context, and a fact without brackets needs none.
  const tool = inputs[0].tools.find((x: any) => x.name === "learn_fact");
  assert.deepEqual(tool.parameters.properties.context.items.required, [
    "detail",
    "quote",
  ]);
  assert.ok(!tool.parameters.required.includes("context"));
});

test("the learner reads what Chief said just before a turn, and a note may bracket what the owner then called it", async (t) => {
  const db = await setup(t);
  const offer =
    "Two of your library books are overdue. Want me to open the renewal form on the tablet?";
  const earlier = await turn(db, {
    says: "Are my library books overdue?",
    reply: offer,
    at: new Date(NIGHT.getTime() - 51 * HOUR),
  });
  const item = await turn(db, {
    says: "Yes, check if it opens there",
    reply: "Done, it loaded.",
    at: new Date(NIGHT.getTime() - 50 * HOUR),
  });
  const { adapter, inputs } = model(() => [
    fact(
      "tablet_check",
      "Asked to check that [the renewal form] opens on the tablet",
      "check if it opens there",
      "one_off",
      item,
      {
        context: [
          {
            detail: "the renewal form",
            quote: "open the renewal form on the tablet",
          },
        ],
      },
    ),
    ["learn_finish", {}],
  ]);
  const result = await run(db, adapter);
  assert.deepEqual([result.notes, result.facts], [1, 0]);
  // The turn shows the end of Chief's earlier reply; the first turn of the day has none.
  const items = new Map<string, any>(
    shown(inputs[0]).tasks.map((x: any) => [x.id, x]),
  );
  assert.equal(items.get(item).chiefBefore, offer);
  assert.equal(items.get(earlier).chiefBefore, undefined);
  assert.match(
    inputs[0].messages[0].content,
    /chiefBefore, when present, is the end of what Chief had said/,
  );
  const note = (await head(db, "tablet_check"))!;
  assert.equal(isNote(note), true);
  assert.deepEqual(note.source.context, [
    {
      detail: "the renewal form",
      quote: "open the renewal form on the tablet",
      from: "chief",
    },
  ]);
  assert.ok(note.flags.includes("chief_context"));
  assert.equal(LEARNER_PROMPT_VERSION, "learner-v9");
});

test("a period read for procedures leaves out what Chief said before each turn", () => {
  const { items } = fitted([
    {
      id: "a",
      kind: "turn",
      label: "success",
      reasons: [],
      date: "2026-11-20",
      request: "Yes, check if it opens there",
      steps: [],
      operations: {},
      ownerMessages: [{ id: "m", text: "Yes, check if it opens there" }],
      reply: "Done, it loaded.",
      chiefBefore: "Want me to open the renewal form on the tablet?",
      untrusted: [],
      runIds: ["a"],
    },
  ]);
  assert.equal(items.length, 1);
  assert.equal("chiefBefore" in items[0]!, false);
  assert.equal(items[0]!.reply, "Done, it loaded.");
});

test("the learner reads the reply the owner received, not the pointer stored after a long answer", async (t) => {
  const db = await setup(t);
  const answer = "The ferry leaves at nine. Shall I add it to your calendar?";
  const asked = await turn(db, {
    says: "When does the ferry leave?",
    reply: answer,
    pointer: true,
    at: new Date(NIGHT.getTime() - 51 * HOUR),
  });
  const next = await turn(db, {
    says: "No, just the time is enough",
    at: new Date(NIGHT.getTime() - 50 * HOUR),
  });
  const { adapter, inputs } = model(() => [["learn_finish", {}]]);
  await run(db, adapter);
  const items = new Map<string, any>(
    shown(inputs[0]).tasks.map((x: any) => [x.id, x]),
  );
  assert.equal(items.get(asked).reply, answer);
  assert.equal(items.get(next).chiefBefore, answer);
  // "No" answers the question the reply really ended with, so it is not a correction.
  assert.equal(items.get(asked).label, "success");
  assert.doesNotMatch(JSON.stringify(inputs[0]), /Saved answer details/);
});

test("a quote from the owner's next message is accepted and bound to the turn that holds it", async (t) => {
  const db = await setup(t);
  const at = (hours: number) => new Date(NIGHT.getTime() - hours * HOUR);
  const asked = await turn(db, {
    says: "Which museum opens first tomorrow?",
    reply: "I sent you a voice note with the list.",
    at: at(50),
  });
  // This turn failed, so it is never an item: the words are only ever shown as ownerNext.
  const failed = await turn(db, {
    says: "Please never send voice notes, always write it out",
    at: at(49.9),
    stop: "failed",
  });
  const later = await turn(db, {
    says: "I prefer matinees to evening shows",
    at: at(40),
  });
  const { adapter, inputs } = model((_input, n) =>
    n === 1
      ? [
          fact(
            "voice_notes",
            "Never wants voice notes; wants answers written out",
            "Please never send voice notes, always write it out",
            "standing",
            asked,
          ),
          // In the batch, but in another item than the one cited.
          fact(
            "theatre",
            "Prefers matinees to evening shows",
            "I prefer matinees to evening shows",
            "standing",
            asked,
          ),
          fact(
            "invented",
            "Always wants balcony seats",
            "I always want balcony seats",
            "standing",
            asked,
          ),
          ["learn_finish", {}],
        ]
      : [["learn_finish", {}]],
  );
  const result = await run(db, adapter);
  const items = shown(inputs[0]).tasks;
  assert.ok(!items.some((x: any) => x.id === failed));
  assert.equal(items.find((x: any) => x.id === asked).next, undefined);
  // An invented quote is refused as before.
  assert.deepEqual([result.facts, result.refused], [2, 1]);
  assert.equal(await head(db, "invented"), undefined);
  const saved = (await head(db, "voice_notes"))!;
  const input = (
    await db.query("SELECT id FROM conversation_inputs WHERE run_id=$1", [
      failed,
    ])
  ).rows[0].id;
  assert.deepEqual(saved.source.turnRunIds, [failed]);
  assert.deepEqual(saved.source.messageIds, [input]);
  assert.deepEqual((await head(db, "theatre"))!.source.turnRunIds, [later]);
});

test("a standing fact restated in new words keeps the days it was seen on", async (t) => {
  const db = await setup(t);
  const first = await turn(db, {
    says: "I always water the ferns on Sundays",
    at: new Date(NIGHT.getTime() - 50 * HOUR),
  });
  await run(
    db,
    model(() => [
      fact(
        "fern_watering",
        "Waters the ferns on Sundays",
        "I always water the ferns on Sundays",
        "standing",
        first,
      ),
      ["learn_finish", {}],
    ]).adapter,
  );
  const night2 = new Date(NIGHT.getTime() + 2 * DAY);
  const second = await turn(db, {
    says: "Sunday again, so I watered the ferns",
    at: new Date(night2.getTime() - 30 * HOUR),
  });
  await run(
    db,
    model(() => [
      fact(
        "fern_watering",
        "Waters their ferns every Sunday",
        "Sunday again, so I watered the ferns",
        "standing",
        second,
      ),
      ["learn_finish", {}],
    ]).adapter,
    night2,
  );
  const restated = (await head(db, "fern_watering"))!;
  assert.equal(restated.value, "Waters their ferns every Sunday");
  assert.deepEqual(restated.source.seenDays, ["2026-11-25", "2026-11-28"]);
  assert.equal((restated.source.messageIds as string[]).length, 2);
  assert.ok(!restated.flags.includes("habitual_framing"));
});

test("a note the repair made of an old fact shows the day of its work, and a repeat on another day promotes it", async (t) => {
  const db = await setup(t);
  const store = new MemoryStore(db);
  const old = await turn(db, {
    says: "Use a large font on this poster",
    at: new Date("2026-11-10T04:00:00Z"),
  });
  const input = (
    await db.query("SELECT id FROM conversation_inputs WHERE run_id=$1", [old])
  ).rows[0].id;
  // As the repair writes one from before days were recorded: no support, no seenDays.
  await store.write("owner", {
    key: "font_size",
    value: "Asked for a large font on a poster",
    kind: "fact",
    origin: "learned",
    reason: "Rewritten",
    source: {
      messageIds: [input],
      workDate: "2026-11-10",
      durability: "one_off",
    },
  });
  const again = await turn(db, {
    says: "Large font on the menu as well please",
    at: new Date(NIGHT.getTime() - 30 * HOUR),
  });
  const { adapter } = model((asked) => {
    const note = shown(asked).current.find((c: any) => c.key === "font_size");
    assert.equal(note.once, "2026-11-10");
    return [
      fact(
        "font_size",
        "Prefers a large font on printed things",
        "Large font on the menu as well",
        "standing",
        again,
      ),
      ["learn_finish", {}],
    ];
  });
  assert.equal((await run(db, adapter)).facts, 1);
  const promoted = (await head(db, "font_size"))!;
  assert.equal(isNote(promoted), false);
  assert.deepEqual(promoted.source.seenDays, ["2026-11-10", "2026-11-26"]);
  assert.ok(
    (await store.select("owner")).learned.some((l) => l.key === "font_size"),
  );
});
