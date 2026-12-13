import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { ModelAdapter } from "../../src/model.js";
import {
  resolveMainModel,
  resolvePriceCeilings,
} from "../../src/model-policy.js";
import { ModelRouter } from "../../src/model-router.js";
import {
  common,
  measures,
  scenarios,
  scenarioVersion,
  type Check,
} from "./scenarios.js";
import { world } from "./world.js";

// kite run eval:replay -- --live [--telegram] [--case=NAME] [--max-dollars=N]
// Without --live it lists the scenarios and makes no model call.
const flag = (name: string) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const live = process.argv.includes("--live");
// The owner's messages go through Chief's Telegram code and a stand-in Bot API.
const throughTelegram = process.argv.includes("--telegram");
const chosen = flag("case");
const selected = scenarios.filter((s) => !chosen || s.name === chosen);
if (!selected.length) throw new Error("Unknown case");
if (!live) {
  for (const s of selected) console.log(`${s.name}: ${s.replays}`);
  console.log("Nothing was run. Pass --live to run these against the model.");
  process.exit(0);
}
const key = process.env.OPENROUTER_API_KEY;
if (!key) throw new Error("Configure OPENROUTER_API_KEY privately");
const maxDollars = Number(flag("max-dollars") ?? 5);
if (!(maxDollars > 0)) throw new Error("--max-dollars must be positive");

// The models and price ceilings the gateway would use (config/model-policy.json), reached
// through the same router. Without ANTHROPIC_API_KEY or GEMINI_API_KEY every call goes
// through OpenRouter; "anthropic" with only the Gemini key starts the chain at Gemini.
const mainModel = resolveMainModel(process.env.AGENT_MODEL ?? "");
const ceilings = resolvePriceCeilings({ input: 4, output: 20 });
const router = new ModelRouter({
  provider:
    process.env.ANTHROPIC_API_KEY || process.env.GEMINI_API_KEY
      ? "anthropic"
      : "openrouter",
  openRouterKey: key,
  anthropicKey: process.env.ANTHROPIC_API_KEY ?? "",
  geminiKey: process.env.GEMINI_API_KEY ?? "",
  ceilings,
});

// Spending: a call is admitted only while what has been spent, plus the most this call
// could cost at the ceiling prices, stays within the limit. The provider's reported cost
// replaces that reservation when it is known; an unknown cost stays at the upper bound.
let charged = 0;
let unknownCost = 0;
// Calls the ceiling refused. Chief sees a failed model call and ends the turn with an
// error, which reads like a fault of Chief's unless the runner says what happened.
let refused = 0;
const metered = (inner: ModelAdapter): ModelAdapter => ({
  model: inner.model,
  generate: async (input) => {
    const reserve =
      (Buffer.byteLength(
        JSON.stringify(input.messages) + JSON.stringify(input.tools),
      ) *
        ceilings.input) /
        1e6 +
      ((input.maxOutputTokens ?? 8000) * ceilings.output) / 1e6;
    if (charged + reserve > maxDollars) {
      refused++;
      throw new Error("Replay spending ceiling reached");
    }
    charged += reserve;
    const result = await inner.generate(input);
    const actual = result.usage?.cost;
    if (typeof actual === "number" && Number.isFinite(actual) && actual >= 0)
      charged += actual - reserve;
    else unknownCost++;
    return result;
  },
});

const revision = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const dirty =
  execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim()
    .length > 0;
const out = new URL(
  `../../eval-results/replay-${new Date().toISOString().replace(/[:.]/g, "-")}/`,
  import.meta.url,
);
await mkdir(out, { recursive: true, mode: 0o700 });
// The gateway's operational log lines (src/ops-log.ts) go to a file beside the results, so
// a turn that stopped on an error can be explained afterwards; the screen keeps the summary.
const ops = createWriteStream(new URL("ops.jsonl", out), { mode: 0o600 });
const print = process.stdout.write.bind(process.stdout);
process.stdout.write = ((chunk: any, ...rest: any[]) =>
  typeof chunk === "string" && chunk.startsWith('{"schema":"chief.ops')
    ? ops.write(chunk)
    : print(chunk, ...rest)) as typeof process.stdout.write;

const summaries: any[] = [];
for (const scenario of selected) {
  const started = Date.now();
  const before = charged;
  const refusedBefore = refused;
  const w = await world(
    metered(router.modelFor(mainModel)),
    (id) => metered(router.modelFor(id)),
    throughTelegram ? { telegram: true, topics: true } : {},
  );
  let checks: Check[] = [];
  let error: string | undefined;
  try {
    checks = await scenario.run(w);
  } catch (e) {
    error = e instanceof Error ? e.message : "Scenario failed";
  }
  // The reservation for one call is its worst case (every input byte a token, the whole
  // output allowance), which can be most of a dollar, so a low ceiling refuses early.
  if (refused > refusedBefore)
    error = `stopped by the spending ceiling of $${maxDollars} after ${refused - refusedBefore} refused model call(s), not by Chief; raise --max-dollars`;
  try {
    checks.push(...(await common(w)));
    // A Bot API method Chief called that the stand-in lacks is a gap in the stand-in.
    if (w.telegram)
      checks.push({
        name: "every Bot API method Chief called is in the stand-in",
        pass: w.telegram.fake.unknown.length === 0,
        ...(w.telegram.fake.unknown.length
          ? { detail: w.telegram.fake.unknown.join(", ") }
          : {}),
      });
    const summary = {
      name: scenario.name,
      pass: !error && checks.every((c) => c.pass),
      ...(error ? { error } : {}),
      checks,
      measures: await measures(w),
      elapsedMs: Date.now() - started,
      dollars: Number((charged - before).toFixed(4)),
    };
    summaries.push(summary);
    // The full record: what the owner would have seen and every tool call. Synthetic, but
    // it stays in the ignored results directory.
    await writeFile(
      new URL(`${scenario.name}.json`, out),
      JSON.stringify(
        {
          ...summary,
          seen: w.seen,
          ...(w.telegram ? { shown: w.telegram.fake.shown } : {}),
          calls: (
            await w.db.query(
              "SELECT operation,state,arguments,result FROM runtime_calls ORDER BY started_at",
            )
          ).rows,
          routines: (
            await w.db.query(
              "SELECT name,schedule,status,command,instruction FROM agent_routines",
            )
          ).rows,
          runs: (
            await w.db.query(
              "SELECT state,stop_reason,used_models,used_tools,used_ms FROM runtime_runs ORDER BY started_at",
            )
          ).rows,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    console.log(
      `${summary.pass ? "PASS" : "FAIL"} ${scenario.name} ($${summary.dollars}, ${summary.measures.modelCalls} model calls)`,
    );
    for (const c of checks.filter((c) => !c.pass))
      console.log(`  failed: ${c.name}${c.detail ? ` (${c.detail})` : ""}`);
    if (error) console.log(`  error: ${error}`);
  } finally {
    await w.close();
  }
}

const fingerprint = createHash("sha256")
  .update(await readFile(new URL("./scenarios.ts", import.meta.url)))
  .update(await readFile(new URL("./world.ts", import.meta.url)))
  .digest("hex");
const report = {
  revision,
  dirty,
  scenarioVersion,
  fingerprint,
  model: mainModel,
  through: throughTelegram ? "telegram" : "direct",
  ceilings,
  maxDollars,
  chargedDollars: Number(charged.toFixed(4)),
  callsWithUnknownCost: unknownCost,
  passed: summaries.filter((s) => s.pass).length,
  total: summaries.length,
  summaries,
};
await writeFile(new URL("report.json", out), JSON.stringify(report, null, 2), {
  mode: 0o600,
});
await new Promise<void>((done) => ops.end(() => done()));
console.log(
  `${report.passed} of ${report.total} passed; about $${report.chargedDollars} charged (${unknownCost} calls with unknown cost counted at the upper bound). Report: ${out.pathname}report.json`,
);
process.exit(0);
