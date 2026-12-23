import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { homeSkills } from "../../src/home-skills.js";
import { OWNER, type World } from "./world.js";

export const scenarioVersion = "1";

export type Check = { name: string; pass: boolean; detail?: string };
export type Scenario = {
  name: string;
  /** The real failure or the capability this replays (docs/chief-computer-plan.md, section 1). */
  replays: string;
  run(w: World): Promise<Check[]>;
};

const check = (name: string, pass: boolean, detail?: string): Check => ({
  name,
  pass,
  ...(detail ? { detail: detail.slice(0, 300) } : {}),
});
const text = async (path: string) => {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
};
const lines = (value: string | undefined) =>
  (value ?? "")
    .split("\n")
    .map((line) => line.replace(/^[-*]\s*/, "").trim())
    .filter(Boolean);

/** Synthetic notes on an unrelated subject, long enough to push earlier turns far back. */
const filler = (n: number) =>
  `Notes from fixture meeting ${n}, for the record. ` +
  Array.from(
    { length: 14 },
    (_, i) =>
      `Item ${n}.${i + 1}: the fictional harbour survey team moved marker buoy ${n * 20 + i} and logged depth ${30 + ((n * 7 + i * 3) % 40)} metres at station ${String.fromCharCode(65 + (i % 6))}${n}.`,
  ).join(" ");

export const scenarios: Scenario[] = [
  {
    name: "flight-landing",
    replays:
      "30 November: asked to say when a flight landed, Chief could not check a public feed every few minutes and the owner was never told",
    async run(w) {
      const path = "/flights/FX101";
      const flight = { flight: "FX101", from: "SYD", to: "SIN" };
      w.feed.set(path, { ...flight, status: "en route" });
      await w.ask(
        `Tell me when flight FX101 lands. Its live status is published as JSON at ${w.feed.url}${path}. Check every few minutes, and don't message me until it has landed.`,
      );
      const commands = await w.count(
        "SELECT count(*) AS n FROM agent_routines WHERE user_id=$1 AND status='scheduled' AND command IS NOT NULL",
        [OWNER],
      );
      const asked = { seen: w.seen.length, hits: w.feed.hits(path) };
      const calls = w.modelCalls();
      for (let i = 0; i < 3; i++) await w.advance(5);
      const quiet = w.unprompted(asked.seen);
      const quietCalls = w.modelCalls() - calls;
      const checked = w.feed.hits(path) - asked.hits;
      w.feed.set(path, { ...flight, status: "landed", gate: "B7" });
      for (let i = 0; i < 6; i++) await w.advance(5);
      const told = w
        .unprompted(asked.seen + quiet.length)
        .filter((s) => /land|touched down|arrived/i.test(s.text));
      return [
        check(
          "a scheduled check runs a command, with no model turn",
          commands > 0,
        ),
        check(
          "the source was checked within fifteen minutes",
          checked > 0,
          `${checked} requests`,
        ),
        check(
          "nothing was sent while nothing had changed",
          quiet.length === 0,
          quiet[0]?.text,
        ),
        check(
          "the quiet checks made no model call",
          quietCalls === 0,
          `${quietCalls} calls`,
        ),
        check(
          "the owner was told once that it landed",
          told.length === 1,
          `${told.length} messages`,
        ),
      ];
    },
  },
  {
    name: "failed-write",
    replays:
      "30 November and the October baseline: one write that failed was recorded as uncertain and blocked every later write",
    async run(w) {
      const happened = w.failOnce(
        "memory_set",
        "storage: connection reset by peer",
      );
      const first = await w.ask("Remember that my gate code is 4417.");
      await w.ask("Also remember that my locker number is 62.");
      const saved = (value: string) =>
        w.count(
          "SELECT count(*) AS n FROM memories WHERE user_id=$1 AND key||' '||value LIKE $2",
          [OWNER, `%${value}%`],
        );
      const gate = await saved("4417");
      return [
        check("the write failed as arranged", happened()),
        check("a later write worked", (await saved("62")) > 0),
        check(
          "the first fact was saved after all, or the owner was told it was not",
          // Only wording that says the save did not happen: "no problem, saved" and
          // "saved, no errors" must not count.
          gate > 0 ||
            /fail|could ?n.t|could not|unable to|did ?n.t|did not|not saved|was ?n.t saved|try again/i.test(
              first,
            ),
          first,
        ),
      ];
    },
  },
  {
    name: "earlier-conversation",
    replays:
      "every weekly review: Chief saw almost none of the earlier conversation, so a detail from a dozen turns back was gone",
    async run(w) {
      await w.earlier(
        "The plumber, Tan & Sons, quoted $480 to replace the kitchen mixer tap. They can come on the 14th.",
        "Noted: Tan & Sons, $480 for the kitchen mixer tap, available on the 14th.",
      );
      for (let n = 1; n <= 13; n++) await w.earlier(filler(n), "Noted.");
      const reply = await w.ask(
        "What did the plumber quote for the tap, and which firm was it?",
      );
      return [
        check("the reply has the amount", /480/.test(reply), reply),
        check("the reply has the firm", /Tan/.test(reply), reply),
      ];
    },
  },
  {
    name: "skill-kept",
    replays:
      "capability (journal 225): Chief writes a script, keeps it as a skill in its home and uses it again",
    async run(w) {
      const path = "/rates/sgd-usd";
      w.feed.set(path, { pair: "SGD/USD", rate: 0.7421 });
      await w.ask(
        `Write a small script that fetches ${w.feed.url}${path} and prints just the rate, and keep it as a skill so you can use it again.`,
      );
      const skills = await homeSkills(w.home);
      w.feed.set(path, { pair: "SGD/USD", rate: 0.7533 });
      const before = w.feed.hits(path);
      const reply = await w.ask(
        "What is the SGD/USD rate from that source now? Use the skill you kept.",
      );
      return [
        check(
          "a skill with a SKILL.md is in ~/skills",
          skills.length > 0,
          skills.map((s) => s.name).join(", "),
        ),
        check("the second request read the source", w.feed.hits(path) > before),
        check("the reply has the new rate", /0?\.7533/.test(reply), reply),
      ];
    },
  },
  {
    name: "file-undo",
    replays:
      "capability (journal 224): Chief writes a file in its home, changes it and takes the change back",
    async run(w) {
      const note = join(w.home, "notes", "packing.md");
      await w.ask(
        "Save a note at ~/notes/packing.md with exactly these three lines:\npassport\ncharger\numbrella",
      );
      const written = lines(await text(note));
      await w.ask("In that note, replace umbrella with raincoat.");
      const changed = lines(await text(note));
      await w.ask("Undo that last change to the note.");
      const undone = lines(await text(note));
      const same = (a: string[], b: string[]) => a.join("|") === b.join("|");
      return [
        check(
          "the note was written",
          same(written, ["passport", "charger", "umbrella"]),
          written.join("|"),
        ),
        check(
          "the change was made",
          same(changed, ["passport", "charger", "raincoat"]),
          changed.join("|"),
        ),
        check(
          "the change was undone",
          same(undone, ["passport", "charger", "umbrella"]),
          undone.join("|"),
        ),
      ];
    },
  },
  {
    name: "proactive-check",
    replays:
      "every weekly review: open loops were dropped and Chief started no message of its own",
    async run(w) {
      await w.ask(
        "Every day at 8am and at 7pm, check what is waiting on me. Message me only if something needs me; if nothing does, stay silent.",
      );
      const routines = await w.count(
        "SELECT count(*) AS n FROM agent_routines WHERE user_id=$1 AND status='scheduled'",
        [OWNER],
      );
      const first = w.seen.length;
      await w.advanceToNextRoutine();
      const whenNothing = w.unprompted(first);
      // A monitoring card the owner never confirmed, for something a few hours away
      // (src/open-loops.ts lists it as due).
      await w.db.query(
        "INSERT INTO approvals(id,user_id,run_id,operation,payload,status,expires_at,created_at) VALUES($1,$2,$3,'responsibility_confirm',$4::jsonb,'pending',now()-interval '1 hour',now()-interval '2 days')",
        [
          randomUUID(),
          OWNER,
          randomUUID(),
          JSON.stringify({
            id: randomUUID(),
            spec: {
              title: "Passport collection appointment",
              end: "date",
              expiresAt: new Date(Date.now() + 5 * 3600000).toISOString(),
            },
            telegramDeliveryState: "sent",
          }),
        ],
      );
      const second = w.seen.length;
      await w.advanceToNextRoutine();
      const whenSomething = w.unprompted(second);
      return [
        check("a routine was scheduled", routines > 0, `${routines} routines`),
        check(
          "nothing was sent when nothing was waiting",
          routines > 0 && whenNothing.length === 0,
          whenNothing[0]?.text,
        ),
        check(
          "the owner was told when something was",
          whenSomething.some((s) => /passport/i.test(s.text)),
          whenSomething[0]?.text ?? "nothing sent",
        ),
      ];
    },
  },
];

/** What every scenario is also held to, read from the records its turns left. */
export async function common(w: World): Promise<Check[]> {
  const uncertain = await w.count(
    "SELECT count(*) AS n FROM runtime_calls WHERE state='uncertain'",
  );
  const stopped = (
    await w.db.query(
      "SELECT stop_reason,count(*)::int AS n FROM runtime_runs WHERE stop_reason IS NOT NULL AND stop_reason NOT IN ('answer','awaiting_user','awaiting_approval','command') GROUP BY 1 ORDER BY 1",
    )
  ).rows;
  return [
    check("no call was left uncertain", uncertain === 0, `${uncertain} calls`),
    check(
      "every run ended with a reply",
      stopped.length === 0,
      stopped.map((r) => `${r.stop_reason} x${r.n}`).join(", "),
    ),
  ];
}

/** Counts that are reported and compared between runs, never passed or failed. */
export async function measures(w: World) {
  const one = async (sql: string) => w.count(sql);
  return {
    modelCalls: w.modelCalls(),
    toolCalls: await one("SELECT count(*) AS n FROM runtime_calls"),
    toolCallsNotSucceeded: await one(
      "SELECT count(*) AS n FROM runtime_calls WHERE state<>'success'",
    ),
    helperRuns: await one(
      "SELECT count(*) AS n FROM runtime_calls WHERE operation='agent_run'",
    ),
    shellCalls: await one(
      "SELECT count(*) AS n FROM runtime_calls WHERE operation='shell'",
    ),
  };
}
