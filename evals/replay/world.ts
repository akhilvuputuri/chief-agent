import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { realpathSync } from "node:fs";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Assistant } from "../../src/agent.js";
import type { Delivery } from "../../src/answer.js";
import { CustomAgent } from "../../src/custom-agent.js";
import { ensureUser, type Database } from "../../src/db.js";
import { FileSpace } from "../../src/file-space.js";
import type { ModelAdapter } from "../../src/model.js";
import { RoutineDelivery, RoutineScheduler } from "../../src/routines.js";
import { ShellTool } from "../../src/shell-tool.js";
import {
  ToolBridge,
  commandNotifier,
  commandWaker,
} from "../../src/tool-bridge.js";
import { JobTools } from "../../src/tools.js";
import { WorkWorker } from "../../src/work-worker.js";
import { migratedPGlite } from "../../tests/helpers/pglite.js";

/** The synthetic owner every scenario talks as. */
export const OWNER = "1001";

/** One thing the owner would have seen in Telegram. */
export type Seen = {
  /** A reply to the owner's own message, or a message Chief started. */
  kind: "reply" | "unprompted";
  text: string;
};

export type World = Awaited<ReturnType<typeof world>>;

/**
 * A whole Chief on synthetic ground: a migrated database, a home directory, the shell, the
 * tool bridge, the routine scheduler and the background worker, wired as src/main.ts wires
 * them. Telegram is a list (`seen`), the web is a small HTTP server on this machine
 * (`feed`), and time moves only when a scenario says so (`advance`).
 *
 * `model` answers every model call. `modelFor` answers a helper agent's calls when given,
 * as the gateway's model router does.
 */
export async function world(
  model: ModelAdapter,
  modelFor?: (id: string) => ModelAdapter,
) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "chief-replay-")));
  // $HOME/bin is on a command's PATH (src/shell-tool.ts); the image has `chief` in /usr/local/bin.
  mkdirSync(join(home, "bin"));
  copyFileSync(
    join(import.meta.dirname, "..", "..", "bin", "chief"),
    join(home, "bin", "chief"),
  );
  chmodSync(join(home, "bin", "chief"), 0o755);
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  await ensureUser(db, OWNER);

  // The public source a scenario's request is about. Paths answer with whatever the
  // scenario last set; `hits` counts requests, so a check can tell that a script ran.
  const pages = new Map<string, { status: number; body: string }>();
  const hits = new Map<string, number>();
  const server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    hits.set(path, (hits.get(path) ?? 0) + 1);
    const page = pages.get(path);
    res.writeHead(page?.status ?? 404, { "content-type": "application/json" });
    res.end(page?.body ?? JSON.stringify({ error: "not found" }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const feed = {
    url,
    set: (path: string, body: unknown, status = 200) =>
      void pages.set(path, { status, body: JSON.stringify(body) }),
    hits: (path: string) => hits.get(path) ?? 0,
  };

  // The search and reader tools know only this world's own source.
  const web = {
    call: async (operation: string, value: string) => {
      if (operation === "web_search")
        return {
          untrusted: true,
          content: JSON.stringify(
            [...pages.keys()].map((path) => ({ url: url + path, title: path })),
          ),
        };
      if (!value.startsWith(url))
        throw new Error("Synthetic source unavailable");
      const response = await fetch(value);
      return { untrusted: true, content: await response.text() };
    },
  };

  const shell = new ShellTool(home, true);
  const tools = new JobTools(
    db,
    web,
    // gmail … media: collaborators the scenarios do not use (the order is src/main.ts's).
    ...([undefined, undefined, undefined, undefined, undefined] as const),
    ...([undefined, undefined, undefined, undefined, undefined] as const),
    ...([undefined, undefined, undefined, undefined, undefined] as const),
    ...([undefined, undefined, undefined, undefined, undefined] as const),
    undefined,
    new FileSpace(undefined, home),
    undefined,
    undefined,
    shell,
  );
  // A scenario can make one tool fail once, as an outside service does.
  const faults = new Map<string, Error>();
  const execute = tools.execute.bind(tools);
  tools.execute = (async (
    user: string,
    run: string,
    input: any,
    ...rest: []
  ) => {
    const fault = faults.get(input?.operation);
    if (fault) {
      faults.delete(input.operation);
      throw fault;
    }
    return execute(user, run, input, ...rest);
  }) as typeof tools.execute;

  // Every model call is counted. A scenario can also queue plain replies (`canned`), which
  // are returned in place of a call: earlier conversation is laid down that way, at no cost.
  let calls = 0;
  const canned: string[] = [];
  const counted = (inner: ModelAdapter): ModelAdapter => ({
    model: inner.model,
    generate: async (input) => {
      const reply = canned.shift();
      if (reply !== undefined)
        return { message: { role: "assistant", content: reply } };
      calls++;
      return inner.generate(input);
    },
  });

  const assistant = new Assistant(
    db,
    new CustomAgent(
      counted(model),
      {},
      modelFor && ((id) => counted(modelFor(id))),
    ),
    tools,
    { web: true, shell: true, shellHome: true, toolBridge: true },
    // The gateway's defaults (src/config.ts).
    { ms: 900000, models: 40, tools: 100 },
    undefined,
    undefined,
    undefined,
    // TOOL_PICKER "all", as in production.
    true,
  );

  const seen: Seen[] = [];
  const send = async (user: string, delivery: Delivery | string) => {
    const d: Delivery =
      typeof delivery === "string" ? { reply: delivery } : delivery;
    seen.push({
      kind: "unprompted",
      text: [d.sourceLabel, d.reply].filter(Boolean).join("\n\n"),
    });
    if (d.runId) await assistant.recordDelivery(user, d.runId, d.reply);
  };

  // A socket's path is limited to about 100 bytes, so it is kept short.
  const bridge = new ToolBridge(
    join(tmpdir(), `cr-${randomBytes(5).toString("hex")}.sock`),
    {
      tools: () => assistant.bridgeTools(),
      call: (scope, operation, args) =>
        assistant.bridgeCall(scope, operation, args),
      notify: commandNotifier(db, send),
      wake: commandWaker(db),
    },
  );
  await bridge.listen();
  shell.bridge = bridge;

  // Time: the scheduler sees the real clock plus what the scenario has advanced.
  let ahead = 0;
  const delivery = new RoutineDelivery(db, send);
  const scheduler = new RoutineScheduler(
    db,
    () => true,
    () => new Date(Date.now() + ahead),
    shell,
    (user, occurrence, routine, text) =>
      delivery.output(user, occurrence, routine, text),
  );
  const worker = new WorkWorker<Delivery>(
    db,
    (user, id) => assistant.resumeDetailed(user, id),
    send,
    (user, task, d) => delivery.capture(user, task, d),
  );
  const count = async (sql: string, params: unknown[] = []) =>
    Number((await db.query(sql, params)).rows[0]?.n ?? 0);

  /** Runs whatever is due now: routines, their commands, background turns, saved sends. */
  const settle = async () => {
    await scheduler.tick();
    await scheduler.idle();
    for (let round = 0; round < 6; round++) {
      // A finished pass re-queues its task fifteen seconds ahead; bring that forward too.
      await db.query(
        "UPDATE work_tasks SET next_run=now() WHERE user_id=$1 AND status='queued'",
        [OWNER],
      );
      await worker.tick();
      for (
        let pending = 1;
        pending;
        pending = await count(
          "SELECT (SELECT count(*) FROM routine_deliveries WHERE state='pending')+(SELECT count(*) FROM work_deliveries WHERE state='pending') AS n",
        )
      )
        await delivery.tick();
      if (
        !(await count(
          "SELECT count(*) AS n FROM work_tasks WHERE user_id=$1 AND status IN ('queued','running')",
          [OWNER],
        ))
      )
        break;
    }
  };

  return {
    db,
    home,
    feed,
    seen,
    count,
    /** Model calls made so far, by Chief and its helpers. */
    modelCalls: () => calls,
    /** An earlier exchange, with Chief's reply given instead of asked of the model. */
    async earlier(message: string, reply: string) {
      canned.push(reply);
      await assistant.respond(OWNER, message);
    },
    /** The owner sends a message and reads the reply. */
    async ask(text: string) {
      const reply = await assistant.respond(OWNER, text);
      seen.push({ kind: "reply", text: reply });
      return reply;
    },
    /** Moves time forward and runs everything that became due. */
    async advance(minutes: number) {
      ahead += minutes * 60000 + 1000;
      await settle();
    },
    /** Moves time to just after the next routine is due and runs it; false if none is. */
    async advanceToNextRoutine() {
      const next = (
        await db.query(
          "SELECT min(next_run) AS at FROM agent_routines WHERE user_id=$1 AND status='scheduled'",
          [OWNER],
        )
      ).rows[0]?.at;
      if (!next) return false;
      ahead = Math.max(ahead, new Date(next).getTime() - Date.now() + 1000);
      await settle();
      return true;
    },
    /** The named tool fails once with this error, as if an outside service had. */
    failOnce(operation: string, message: string) {
      faults.set(operation, new Error(message));
      /** Whether that failure has happened yet. */
      return () => !faults.has(operation);
    },
    /** What Chief started saying by itself since `from` (an index into `seen`). */
    unprompted: (from = 0) =>
      seen.slice(from).filter((s) => s.kind === "unprompted"),
    async close() {
      await scheduler.idle();
      await bridge.close();
      await new Promise<void>((done) => server.close(() => done()));
      await pg.close();
      rmSync(home, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}
