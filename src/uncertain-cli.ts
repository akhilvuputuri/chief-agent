// Operator command for uncertain writes (docs/reliable-execution.md#inspecting-uncertain-writes).
// It replaces hand-written SQL: on 30 November 2026 one uncertain call had to be settled by
// a typed UPDATE on the host (journal 209).
//
//   docker exec hermes-companion-gateway-1 node dist/uncertain-cli.js list
//   docker exec hermes-companion-gateway-1 node dist/uncertain-cli.js settle <call-id> failed "<what you verified>"
//   docker exec hermes-companion-gateway-1 node dist/uncertain-cli.js settle <call-id> success "<what you verified>"
//
// `list` prints no arguments or results, only what identifies each call. `settle` records the
// outcome the operator verified in the destination; it never retries the call.

import { connect, type Database } from "./db.js";

export type UncertainCall = {
  id: string;
  operation: string;
  startedAt: string;
  runId: string;
  runState: string;
  userId: string;
  errorCode: string | null;
};

/** Every uncertain call, oldest first, without its arguments or result. */
export async function listUncertain(db: Database): Promise<UncertainCall[]> {
  return (
    await db.query(
      `SELECT c.id, c.operation, c.started_at, c.run_id, r.state AS run_state, r.user_id,
              c.result->'error'->>'code' AS error_code
       FROM runtime_calls c JOIN runtime_runs r ON r.id=c.run_id
       WHERE c.state='uncertain' ORDER BY c.started_at, c.id`,
    )
  ).rows.map((r) => ({
    id: r.id,
    operation: r.operation,
    startedAt: new Date(r.started_at).toISOString(),
    runId: r.run_id,
    runState: r.run_state,
    userId: r.user_id,
    errorCode: r.error_code,
  }));
}

/**
 * Records the verified outcome of one uncertain call and its reconciliation event, in one
 * statement. Refuses while the call's run is still running, and changes nothing when the
 * call is not uncertain. Returns whether a call was settled.
 */
export async function settleUncertain(
  db: Database,
  id: string,
  to: "failed" | "success",
  basis: string,
) {
  if (!/^[0-9a-f-]{36}$/i.test(id))
    throw new Error("Give the call id (a UUID)");
  if (to !== "failed" && to !== "success")
    throw new Error("The outcome is failed or success");
  if (basis.trim().length < 10)
    throw new Error("Say what you verified (at least 10 characters)");
  const settled = await db.query(
    `WITH fixed AS (
       UPDATE runtime_calls c SET state=$2,
         result=COALESCE(c.result,'{}'::jsonb) || jsonb_build_object('reconciliation',
           jsonb_build_object('at',now(),'from','uncertain','to',$2::text,'by','operator','basis',$3::text))
       FROM runtime_runs r
       WHERE c.id=$1 AND r.id=c.run_id AND r.state<>'running' AND c.state='uncertain'
       RETURNING c.id, c.run_id, c.operation, r.user_id
     )
     INSERT INTO events(run_id,user_id,type,data)
     SELECT run_id,user_id,'runtime.call_reconciled',
            jsonb_build_object('id',id,'operation',operation,'to',$2::text,'by','operator')
     FROM fixed RETURNING run_id`,
    [id.toLowerCase(), to, basis.trim()],
  );
  return settled.rows.length === 1;
}

export async function main(argv: string[], db: Database) {
  const [command, id, to, ...rest] = argv;
  if (command === "list") {
    const calls = await listUncertain(db);
    if (!calls.length) console.log("No uncertain calls.");
    for (const c of calls) console.log(JSON.stringify(c));
    return 0;
  }
  if (command === "settle") {
    const done = await settleUncertain(
      db,
      id ?? "",
      to as "failed" | "success",
      rest.join(" "),
    );
    console.log(
      done
        ? `Settled ${id} as ${to}.`
        : `Nothing changed: ${id} is not uncertain, or its run is still running.`,
    );
    return done ? 0 : 1;
  }
  console.log(
    'Usage: uncertain-cli list | settle <call-id> failed|success "<what you verified>"',
  );
  return 2;
}

if (process.argv[1] && /uncertain-cli\.(ts|js)$/.test(process.argv[1])) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set");
    process.exit(2);
  }
  const pool = connect(url);
  main(process.argv.slice(2), pool)
    .then(async (code) => {
      await pool.end();
      process.exit(code);
    })
    .catch(async (error: unknown) => {
      console.error(error instanceof Error ? error.message : "Failed");
      await pool.end();
      process.exit(1);
    });
}
