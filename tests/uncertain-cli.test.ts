import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { migratedPGlite } from "./helpers/pglite.js";
import type { Database } from "../src/db.js";
import { ensureUser } from "../src/db.js";
import { listUncertain, settleUncertain } from "../src/uncertain-cli.js";
import { ScheduleParser } from "../src/schedule.js";
import { ToolValidationError, toolError } from "../src/tool-errors.js";
import { scrubTrace } from "../src/trace-scrub.js";
import {
  clearSecretValues,
  registerSecretValues,
} from "../src/secret-values.js";

async function fixture() {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  await ensureUser(db, "owner");
  const call = async (state: string, runState = "stopped") => {
    const run = randomUUID(),
      id = randomUUID();
    await db.query(
      "INSERT INTO runtime_runs(id,user_id,state,stop_reason) VALUES($1,'owner',$2,$3)",
      [run, runState, runState === "stopped" ? "failed" : null],
    );
    await db.query(
      `INSERT INTO runtime_calls(id,run_id,call_id,operation,arguments,is_write,state,result)
       VALUES($1,$2,'c','portfolio_disconnect','{"raw":"private"}',true,$3,'{"error":{"code":"TOOL_FAILED"}}')`,
      [id, run, state],
    );
    return { id, run };
  };
  return { pg, db, call };
}

test("the operator command lists uncertain calls without their arguments and settles one with a reconciliation record", async () => {
  const f = await fixture();
  try {
    const stuck = await f.call("uncertain");
    await f.call("failed");
    const listed = await listUncertain(f.db);
    assert.deepEqual(
      listed.map((c) => [c.id, c.operation, c.runState, c.errorCode]),
      [[stuck.id, "portfolio_disconnect", "stopped", "TOOL_FAILED"]],
    );
    assert.doesNotMatch(JSON.stringify(listed), /private/);
    assert.equal(
      await settleUncertain(
        f.db,
        stuck.id,
        "failed",
        "IBKR still shows the connection",
      ),
      true,
    );
    const row = (
      await f.db.query("SELECT state,result FROM runtime_calls WHERE id=$1", [
        stuck.id,
      ])
    ).rows[0];
    assert.equal(row.state, "failed");
    assert.equal(row.result.error.code, "TOOL_FAILED");
    assert.equal(row.result.reconciliation.from, "uncertain");
    assert.equal(row.result.reconciliation.to, "failed");
    assert.equal(row.result.reconciliation.by, "operator");
    assert.equal(
      row.result.reconciliation.basis,
      "IBKR still shows the connection",
    );
    const events = (
      await f.db.query(
        "SELECT run_id,data FROM events WHERE type='runtime.call_reconciled'",
      )
    ).rows;
    assert.equal(events.length, 1);
    assert.equal(events[0].run_id, stuck.run);
    assert.equal(events[0].data.id, stuck.id);
    assert.deepEqual(await listUncertain(f.db), []);
    // A second settle of the same call changes nothing.
    assert.equal(
      await settleUncertain(f.db, stuck.id, "success", "Checked it again"),
      false,
    );
  } finally {
    await f.pg.close();
  }
});

test("the operator command refuses a call whose run is still running, a bad id and an empty basis", async () => {
  const f = await fixture();
  try {
    const live = await f.call("uncertain", "running");
    assert.equal(
      await settleUncertain(f.db, live.id, "failed", "Nothing was written"),
      false,
    );
    assert.equal((await listUncertain(f.db)).length, 1);
    await assert.rejects(
      settleUncertain(f.db, "not-an-id", "failed", "Nothing was written"),
      /call id/,
    );
    await assert.rejects(
      settleUncertain(f.db, live.id, "failed", "ok"),
      /what you verified/,
    );
    await assert.rejects(
      settleUncertain(
        f.db,
        live.id,
        "maybe" as "failed",
        "Nothing was written",
      ),
      /failed or success/,
    );
  } finally {
    await f.pg.close();
  }
});

test("every schedule rejection is a validation error the model can read", async () => {
  const parser = new ScheduleParser(() => new Date("2026-11-30T06:00:00Z"));
  for (const [schedule, reason] of [
    ["every 0.5m", /one minute/],
    ["every 0m", /one minute/],
    ["0 * * *", /five-field cron/],
    ["whenever it lands", /five-field cron/],
    ["61 25 * * *", /Invalid cron expression/],
    ["daily at 13pm", /Invalid hour/],
    ["daily at 25:00", /Invalid time/],
    ["2026-13-45T99:00:00+08:00", /Invalid once schedule/],
  ] as const) {
    const error = await parser.next(schedule).then(
      () => undefined,
      (e: unknown) => e,
    );
    assert.ok(
      error instanceof ToolValidationError,
      `${schedule} should be a validation error`,
    );
    const shown = toolError(error);
    assert.equal(shown.code, "VALIDATION_FAILED");
    assert.match(shown.message, reason);
  }
  // A schedule that is accepted still parses as before.
  assert.equal(
    (await parser.next("every 2h")).next,
    "2026-11-30T08:00:00.000Z",
  );
});

test("a Telegram bot token inside an API URL is scrubbed", () => {
  const token = "123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw8";
  assert.equal(
    scrubTrace(`https://api.telegram.org/bot${token}/sendMessage failed`),
    "https://api.telegram.org/bot[REDACTED_CREDENTIAL]/sendMessage failed",
  );
  assert.equal(scrubTrace(`token ${token}`), "token [REDACTED_CREDENTIAL]");
});

test("a failure reason never carries the host's own secret values, and a receipt carries no reason", () => {
  clearSecretValues();
  try {
    const password = "p4ss/word with spaces",
      key = "0123456789abcdef0123456789abcdef",
      nested = "reader-opaque-value-123";
    registerSecretValues({
      DATABASE_URL: `postgres://companion:${encodeURIComponent(password)}@postgres:5432/companion`,
      GATHERING_ARTIFACT_KEY: key,
      MCP_CREDENTIALS_JSON: JSON.stringify({ reader: { token: nested } }),
      // Not secrets by name, or too short to be one: left alone.
      PUBLIC_HOST: "chief.example.com",
      SHORT_TOKEN: "abc",
    });
    const shown = toolError(
      new Error(
        `connect to postgres://companion:${encodeURIComponent(password)}@postgres failed; key ${key}; reader ${nested}; host chief.example.com; abc`,
      ),
    );
    assert.equal(shown.code, "TOOL_FAILED");
    for (const secret of [password, encodeURIComponent(password), key, nested])
      assert.equal(shown.message.includes(secret), false, secret);
    assert.match(shown.message, /chief\.example\.com/);
    assert.match(shown.message, /; abc\./);
    assert.match(shown.message, /\[REDACTED_CREDENTIAL\]/);
    // A receipt is a proof record: code only, none of the failing code's text.
    const receipt = toolError(new Error("upstream said something"), {
      reason: false,
    });
    assert.equal(receipt.code, "TOOL_FAILED");
    assert.doesNotMatch(receipt.message, /upstream/);
  } finally {
    clearSecretValues();
  }
});
