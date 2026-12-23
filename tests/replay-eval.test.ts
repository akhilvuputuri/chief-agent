import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { ModelAdapter } from "../src/model.js";
import { common, scenarios } from "../evals/replay/scenarios.js";
import { world } from "../evals/replay/world.js";

// The replay suite (evals/replay) runs against a real model and is not part of the checks.
// These tests run its scenarios against scripted models, to show that a scenario's checks
// fail for a Chief that does nothing and pass for one that does the work.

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
/** Answers with each step in turn, then only talks. */
const scripted = (
  steps: (ReturnType<typeof say> | ReturnType<typeof call>)[],
) =>
  ({
    generate: async () => (steps.shift() ?? say("Done.")) as any,
  }) satisfies ModelAdapter;

for (const scenario of scenarios)
  test(`replay ${scenario.name}: a Chief that only talks does not pass`, async () => {
    const w = await world(scripted([]));
    try {
      const checks = await scenario.run(w);
      assert.ok(
        checks.some((c) => !c.pass),
        "every check passed for a model that did nothing",
      );
      // What it left behind is still clean: nothing uncertain, every run answered.
      assert.deepEqual(
        (await common(w)).filter((c) => !c.pass),
        [],
      );
    } finally {
      await w.close();
    }
  });

test("replay flight-landing: a scheduled command that reports once passes", async () => {
  // The source's address is known only once the world exists, so the step is added then.
  const steps: any[] = [];
  const w = await world({
    generate: async () =>
      steps.shift() ?? say("I will tell you when FX101 lands."),
  });
  try {
    const source = `${w.feed.url}/flights/FX101`;
    steps.push(
      call("routine_create", {
        name: "FX101 landing",
        instruction: "Tell the owner the flight has landed.",
        schedule: "every 5m",
        missedPolicy: "latest",
        // Prints once, when the status first reads landed; quiet otherwise.
        command: `python3 -c 'import json,os,urllib.request as u
s=json.load(u.urlopen("${source}"))["status"]
if s=="landed" and not os.path.exists("fx101.done"):
    open("fx101.done","w").close(); print("FX101 has landed.")'`,
        onOutput: "send",
      }),
    );
    const checks = await scenarios
      .find((s) => s.name === "flight-landing")!
      .run(w);
    assert.deepEqual(
      checks.filter((c) => !c.pass),
      [],
    );
    assert.deepEqual(
      (await common(w)).filter((c) => !c.pass),
      [],
    );
  } finally {
    await w.close();
  }
});

test("replay failed-write: claiming a save that did not happen does not pass", async () => {
  // The write fails as arranged, and the reply says it worked. Found in review of journal
  // 233: "No problem" once counted as telling the owner about the failure.
  const w = await world(
    scripted([
      call("memory_set", { key: "gate_code", value: "4417" }),
      say("No problem, I've saved your gate code. No errors."),
    ]),
  );
  try {
    const checks = await scenarios
      .find((s) => s.name === "failed-write")!
      .run(w);
    const named = (start: string) =>
      checks.find((c) => c.name.startsWith(start))!;
    assert.equal(named("the write failed as arranged").pass, true);
    assert.equal(named("the first fact was saved after all").pass, false);
  } finally {
    await w.close();
  }
});
