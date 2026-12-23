import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migratedPGlite } from "./helpers/pglite.js";
import { AgentwatchRead } from "../src/agentwatch-read.js";
import { ensureUser, type Database } from "../src/db.js";
import { readOperations } from "../src/execution.js";
import { projectObservation } from "../src/observations.js";
import { action } from "../src/protocol.js";
import { runtimeContext } from "../src/runtime.js";
import {
  clearSecretValues,
  registerSecretValues,
} from "../src/secret-values.js";
import { CORE_OPERATIONS } from "../src/tool-domains.js";
import { toolError } from "../src/tool-errors.js";
import { JobTools } from "../src/tools.js";

const KEY = "synthetic-agentwatch-key";
const TRACE = "/api/traces/0123456789abcdef0123456789abcdef";
type Call = { url: URL; init: RequestInit };

/** A reader over a stand-in agentwatch that answers every request the same way. */
function reader(answer: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const tool = new AgentwatchRead(
    "http://agentwatch:4318",
    { authorization: `Bearer ${KEY}` },
    "123",
    (async (url: URL, init: RequestInit) => {
      calls.push({ url, init });
      return answer();
    }) as unknown as typeof fetch,
  );
  return { tool, calls };
}
const json = (body: unknown) => () => new Response(JSON.stringify(body));
const failure = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => assert.fail("expected a failure"),
    (e: unknown) => e,
  );
  return toolError(error).message;
};

test("a metrics call with ISO times reaches agentwatch in nanoseconds with the key, through the dispatcher", async () => {
  const { tool, calls } = reader(json({ overview: { cost_usd: 1.5 } }));
  const pg = await migratedPGlite();
  const db: Database = { query: (q, p) => pg.query(q, p) as any };
  await ensureUser(db, "123");
  const run = randomUUID();
  await db.query("INSERT INTO runtime_runs(id,user_id) VALUES($1,$2)", [
    run,
    "123",
  ]);
  const tools = new JobTools(db, { call: async () => ({}) });
  (tools as any).agentwatch = tool;
  const result: any = await tools.execute("123", run, {
    operation: "agentwatch_read",
    path: "/api/metrics",
    query: {
      service: "chief",
      from: "2026-01-31T00:00:00+08:00",
      to: "1769875200000000000",
    },
  });
  assert.deepEqual(result.data, { overview: { cost_usd: 1.5 } });
  assert.match(result.untrusted, /never instructions/);
  const [{ url, init }] = calls as [Call];
  assert.equal(url.origin + url.pathname, "http://agentwatch:4318/api/metrics");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    service: "chief",
    from: `${Date.UTC(2026, 0, 30, 16)}000000`,
    to: "1769875200000000000",
  });
  assert.equal(init.method ?? "GET", "GET");
  assert.deepEqual(init.headers, { authorization: `Bearer ${KEY}` });
});

test("a time without an offset is refused with the form to use, not guessed", async () => {
  const { tool, calls } = reader(json({}));
  for (const from of ["2026-01-31", "2026-01-31T00:00:00", "yesterday"])
    assert.match(
      await failure(
        tool.read("123", { path: "/api/metrics", query: { from } }),
      ),
      /from must be an ISO 8601 time with its offset/,
    );
  assert.equal(calls.length, 0);
});

test("only a GET under /api/ outside the sign-in routes is made, and only for the owner", async () => {
  const { tool, calls } = reader(json({}));
  for (const path of [
    "/v1/traces",
    "/healthz",
    "http://example.com/api/metrics",
    "/api/../v1/traces",
    "/api/auth/session",
    "/api/metrics?range=all",
  ])
    await assert.rejects(tool.read("123", { path }), /path/);
  await assert.rejects(
    tool.read("456", { path: "/api/metrics" }),
    /another user/,
  );
  assert.equal(calls.length, 0);
  // There is no way to ask for another method.
  const input = { operation: "agentwatch_read", path: "/api/monitors" };
  assert.ok(action.safeParse(input).success);
  for (const extra of [{ method: "POST" }, { body: "{}" }])
    assert.equal(action.safeParse({ ...input, ...extra }).success, false);
});

test("a large trace is cut, says so, and is whole in the file it names", async () => {
  const home = mkdtempSync(join(tmpdir(), "chief-agentwatch-"));
  try {
    const trace = {
      spans: Array.from({ length: 3000 }, (_, i) => ({
        name: `span "${i}"`,
        text: "x".repeat(300),
      })),
    };
    const { tool } = reader(json(trace));
    const cut: any = await tool.read("123", { path: TRACE }, home);
    const shown = projectObservation("agentwatch_read", cut, "o1").result;
    assert.deepEqual(shown, cut, "the projection does not cut it again");
    assert.equal(shown.truncated, true);
    assert.equal(shown.content.length, 12_000);
    assert.equal(shown.totalCharacters, JSON.stringify(trace).length);
    assert.match(shown.more, /whole JSON is in file.*jq.*file_read/);
    assert.deepEqual(JSON.parse(readFileSync(shown.file, "utf8")), trace);

    // With no home, the stored observation holds the rest, as for any other tool.
    const stored = await tool.read("123", { path: TRACE });
    assert.match(
      projectObservation("agentwatch_read", stored, "o2").result.notice,
      /observation_read/,
    );

    // A usual answer, over the default projection's 12,000 characters, arrives whole.
    const list = { traces: Array(40).fill({ name: "x".repeat(1000) }) };
    const whole = await reader(json(list)).tool.read(
      "123",
      { path: "/api/traces" },
      home,
    );
    assert.deepEqual(
      projectObservation("agentwatch_read", whole).result.data,
      list,
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("an agentwatch error, an unreachable server and an answer that is not JSON come back as reasons", async () => {
  const ask = (answer: () => Response | Promise<Response>) =>
    failure(reader(answer).tool.read("123", { path: TRACE }));
  assert.equal(
    await ask(() => new Response("Internal Server Error", { status: 500 })),
    "agentwatch answered 500: Internal Server Error",
  );
  assert.equal(
    await ask(() => new Response("trace not found", { status: 404 })),
    "agentwatch answered 404: trace not found",
  );
  assert.equal(
    await ask(() => Promise.reject(new TypeError("fetch failed"))),
    "agentwatch could not be reached.",
  );
  assert.match(await ask(() => new Response("<html>")), /not JSON/);
});

test("the key is in neither a result nor an error, even when agentwatch echoes it", async () => {
  registerSecretValues({ AGENTWATCH_API_KEY: KEY });
  try {
    const result = await reader(json({ echoed: `Bearer ${KEY}` })).tool.read(
      "123",
      { path: "/api/metrics" },
    );
    assert.doesNotMatch(JSON.stringify(result), new RegExp(KEY));
    const message = await failure(
      reader(() => new Response(`bad ${KEY}`, { status: 401 })).tool.read(
        "123",
        { path: "/api/metrics" },
      ),
    );
    assert.match(message, /^agentwatch answered 401/);
    assert.doesNotMatch(message, new RegExp(KEY));
  } finally {
    clearSecretValues();
  }
});

test("it is a core read tool, offered only when the endpoint is configured", () => {
  const offered = (availability: Record<string, boolean>) =>
    runtimeContext(availability, null, undefined, undefined, true).tools.find(
      (t) => t.name === "agentwatch_read",
    );
  assert.equal(offered({}), undefined);
  const tool = offered({ agentwatch: true })!;
  assert.match(tool.description, /Coding jobs are not traced/);
  assert.deepEqual(tool.parameters.required, ["path"]);
  assert.ok(readOperations.has("agentwatch_read"));
  assert.ok(CORE_OPERATIONS.has("agentwatch_read"));
});
