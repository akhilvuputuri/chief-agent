import test from "node:test";
import assert from "node:assert/strict";
import { runtimeContext } from "../src/runtime.js";

type Tool = { name: string; description: string; parameters: any };
/** Every integration on, those added later included. */
const everything = (shellHome: boolean) =>
  new Proxy({} as Record<string, boolean>, {
    get: (_, key) => (key === "shellHome" ? shellHome : true),
  });
const context = (shellHome = true) =>
  runtimeContext(everything(shellHome), null, undefined, undefined, true) as {
    tools: Tool[];
    allTools: Tool[];
  };
const tool = (name: string) => {
  const found = context().allTools.find((t) => t.name === name);
  assert.ok(found, name);
  return found;
};

test("every tool offered to the coordinator or an agent has a description", () => {
  // Until 23 December 2026 a tool missing from the table was shown as "Execute NAME" (journal 251).
  for (const home of [true, false]) {
    const { tools, allTools } = context(home);
    assert.ok(tools.length > 50 && allTools.length > tools.length);
    assert.deepEqual(
      allTools.filter((t) => t.description.length < 20).map((t) => t.name),
      [],
    );
  }
});

test("the coding tools say when a job shows a plan, as the coder is told", () => {
  assert.match(
    tool("coding_start").description,
    /builds without a plan step, unless the request asks to see a plan/,
  );
  for (const name of ["coding_start", "coding_status"])
    assert.doesNotMatch(tool(name).description, /no plan (to review|stage)/);
});

test("the calendar draft tells the model that an all-day end is the last day", () => {
  const draft = tool("calendar_draft");
  assert.match(draft.description, /end is the last day itself/);
  assert.match(
    draft.parameters.properties.end.description,
    /a one-day event has end equal to start/,
  );
});

test("Chief may schedule its own follow-up, only in a turn the owner started", () => {
  const { description } = tool("routine_create");
  assert.match(description, /something you have offered or promised/);
  assert.match(description, /only in a turn started by the owner's message/);
});
