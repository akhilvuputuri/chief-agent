import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { migratedPGlite } from "./helpers/pglite.js";
import { ensureUser, type Database } from "../src/db.js";

/** Every row of scripts/weekly-signals.sql, as text, without its week column. */
async function report(db: Database) {
  const queries = (await readFile("scripts/weekly-signals.sql", "utf8"))
    .replace(/^--.*$/gm, "")
    .split(";")
    .filter((sql) => sql.trim());
  // The script says it is eight SELECTs.
  assert.equal(queries.length, 8);
  const rows: string[][] = [];
  for (const sql of queries) {
    assert.match(sql.trim(), /^(WITH|SELECT)\b/);
    for (const row of (await db.query(sql)).rows) {
      const [name, _week, ...rest] = Object.values(row);
      rows.push([String(name), ...rest.map(String)]);
    }
  }
  return rows;
}

test("the weekly signals report counts how turns ended, what failed, what the owner's messages signal and what was used", async () => {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  try {
    await ensureUser(db, "owner");
    // Turns: three conversation turns that answered, one that failed, one that ran out of
    // its allocation, and one background turn. A helper's run has no turn and is not counted.
    const run = async (
      ended: string,
      background: boolean,
      usedMs: number,
      turn = true,
    ) => {
      const id = randomUUID();
      await db.query(
        "INSERT INTO runtime_runs(id,user_id,state,stop_reason,used_ms) VALUES($1,'owner','stopped',$2,$3)",
        [id, ended, usedMs],
      );
      if (turn)
        await db.query(
          "INSERT INTO work_turns(run_id,user_id,request,background) VALUES($1,'owner','PRIVATE request',$2)",
          [id, background],
        );
      return id;
    };
    const answered = [
      await run("answer", false, 10_000),
      await run("answer", false, 20_000),
      await run("answer", false, 30_000),
    ];
    const failed = await run("failed", false, 40_000);
    await run("budget_exhausted", false, 900_000);
    const background = await run("answer", true, 5_000);
    await run("answer", false, 1_000, false);

    // Tool calls: by state, with a failure code, one made by a command, and one whose name
    // the model made up.
    const call = (
      runId: string,
      operation: string,
      state: string,
      code?: string,
      callId: string = randomUUID(),
    ) =>
      db.query(
        `INSERT INTO runtime_calls(id,run_id,call_id,operation,arguments,is_write,state,result) VALUES($1,$2,$3,$4,'{"raw":"PRIVATE arguments"}',false,$5,$6::jsonb)`,
        [
          randomUUID(),
          runId,
          callId,
          operation,
          state,
          JSON.stringify(
            code
              ? { error: { code, message: "PRIVATE reason" } }
              : { result: "PRIVATE result" },
          ),
        ],
      );
    await call(answered[0]!, "shell", "success");
    await call(answered[0]!, "file_write", "success");
    await call(answered[0]!, "gmail_search", "success");
    await call(answered[0]!, "gmail_search", "success", undefined, "chief-1");
    await call(
      answered[1]!,
      "gmail_search",
      "failed",
      "AUTHORIZATION_REQUIRED",
    );
    await call(
      answered[1]!,
      "gmail_search",
      "failed",
      "AUTHORIZATION_REQUIRED",
    );
    await call(answered[1]!, "link_save", "uncertain", "TOOL_FAILED");
    await call(failed, "summon_the_answer", "failed", "TOOL_FAILED");

    // The owner's messages: a bare question mark, the same request twice within minutes,
    // an ordinary one, and one whose turn failed.
    // In the first hour of a Singapore week the seeded minutes would straddle two weeks,
    // so the messages are then placed just ahead of now instead of just behind it.
    const intoWeek = Number(
      (
        await db.query(
          "SELECT extract(epoch FROM (now() AT TIME ZONE 'Asia/Singapore') - date_trunc('week', now() AT TIME ZONE 'Asia/Singapore'))/60 AS minutes",
        )
      ).rows[0].minutes,
    );
    const shift = intoWeek < 60 ? 60 : 0;
    const input = (message: string, minutesAgo: number, state = "completed") =>
      db.query(
        "INSERT INTO conversation_inputs(id,user_id,message,state,received_at) VALUES($1,'owner',$2,$3,now()-make_interval(mins => $4))",
        [randomUUID(), message, state, minutesAgo - shift],
      );
    await input("is my flight on time", 50);
    await input("?", 45);
    await input("book the table", 30);
    await input("book the table", 27);
    await input("what is on today", 5, "failed");

    // Final replies: the last assistant text of each conversation turn.
    const said = async (runId: string, ordinal: number, payload: object) => {
      const hash = randomUUID();
      await db.query(
        "INSERT INTO message_contents(user_id,hash,payload,characters) VALUES('owner',$1,$2::jsonb,1)",
        [hash, JSON.stringify(payload)],
      );
      await db.query(
        "INSERT INTO run_messages(user_id,run_id,ordinal,hash) VALUES('owner',$1,$2,$3)",
        [runId, ordinal, hash],
      );
    };
    // A run's stored messages begin with the earlier conversation, then this turn's
    // message from the owner, then what this turn said.
    const earlier = [
      { role: "user", content: "PRIVATE earlier question" },
      { role: "assistant", content: "I can't do that until Monday." },
    ];
    const turn = async (runId: string, spoken: object[]) => {
      const all = [
        ...earlier,
        { role: "user", content: "PRIVATE question" },
        ...spoken,
      ];
      for (const [ordinal, payload] of all.entries())
        await said(runId, ordinal, payload);
      return all.length - 1;
    };
    // An earlier line of the same turn is not its final reply.
    await turn(answered[0]!, [
      { role: "assistant", content: "I can't find it yet; looking further." },
      { role: "assistant", content: "It is on time." },
    ]);
    await turn(answered[1]!, [
      {
        role: "assistant",
        content: "I couldn't reach the booking site. Please try again later.",
      },
    ]);
    // A reply replaced before it was sent is not the final one.
    const replaced = await turn(answered[2]!, [
      { role: "assistant", content: "I don't have access to that calendar." },
      { role: "assistant", content: "I cannot open it at all." },
    ]);
    await db.query(
      "INSERT INTO run_message_context_exclusions(user_id,run_id,message_index,reason) VALUES('owner',$1,$2,'superseded')",
      [answered[2], replaced],
    );
    // A turn that failed before replying has no final reply: the earlier turn's "I can't"
    // at the start of its messages is not counted again.
    await turn(failed, [
      {
        role: "assistant",
        content: null,
        tool_calls: [{ function: { name: "gmail_search" } }],
      },
    ]);
    // A background turn's reply is not a conversation reply.
    await turn(background, [
      { role: "assistant", content: "I cannot do that." },
    ]);

    // The machine: a message a command sent, a turn a command asked for, and a message
    // Chief started itself.
    await db.query(
      "INSERT INTO events(run_id,user_id,type,data) VALUES($1,'owner','command.notified','{}')",
      [answered[0]],
    );
    const task = randomUUID();
    await db.query(
      `INSERT INTO work_tasks(id,user_id,objective,request,status,delivery_context) VALUES($1,'owner','Woken by a command','x','done','{"source":"command"}')`,
      [task],
    );
    await db.query("UPDATE runtime_runs SET task_id=$2 WHERE id=$1", [
      background,
      task,
    ]);
    await db.query(
      "INSERT INTO work_deliveries(id,user_id,task_id,run_id,payload,state,sent_at) VALUES($1,'owner',$2,$3,'{}','sent',now())",
      [randomUUID(), task, background],
    );

    const rows = await report(db);
    const of = (name: string) =>
      rows.filter((r) => r[0] === name).map((r) => r.slice(1));
    assert.deepEqual(of("turns"), [
      ["background", "answer", "1"],
      ["conversation", "answer", "3"],
      ["conversation", "budget_exhausted", "1"],
      ["conversation", "failed", "1"],
    ]);
    // Five conversation turns, two of which failed or ran out; median and 90th percentile
    // of the time charged, in seconds.
    assert.deepEqual(of("conversation"), [["5", "2", "40.0", "30", "556"]]);
    assert.deepEqual(of("calls"), [["8", "3", "1", "0", "50.0"]]);
    // A tool that never succeeded is still named, and so is one the model made up.
    assert.deepEqual(of("failures"), [
      ["gmail_search", "AUTHORIZATION_REQUIRED", "2"],
      ["link_save", "TOOL_FAILED", "1"],
      ["summon_the_answer", "TOOL_FAILED", "1"],
    ]);
    assert.deepEqual(of("owner"), [["5", "1", "1", "1"]]);
    // Three turns replied; the failed one did not. One says to try again later, and two
    // say something could not be done (one of them also says to try again).
    assert.deepEqual(of("replies"), [["3", "1", "2"]]);
    // The current week is the last row; shell, file tools, chief tool, notify, wake, commands.
    assert.deepEqual(of("machine").at(-1), ["1", "1", "1", "1", "1", "0"]);
    assert.equal(of("machine").length, 9);
    assert.deepEqual(of("background_sent"), [["1"]]);

    // No text of the owner's or the model's is printed: not a message, a request, a reply,
    // an argument or an error's wording.
    const printed = JSON.stringify(rows);
    for (const text of [
      "flight",
      "book the table",
      "on time",
      "booking site",
      "calendar",
      "PRIVATE",
    ])
      assert.ok(!printed.includes(text), text);
  } finally {
    await pg.close();
  }
});
