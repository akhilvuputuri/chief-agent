import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migratedPGlite } from "./helpers/pglite.js";
import type { Database } from "../src/db.js";
import { Assistant } from "../src/agent.js";
import { CustomAgent } from "../src/custom-agent.js";
import type { ModelAdapter } from "../src/model.js";
import { JobTools } from "../src/tools.js";
import { MapsTravelTimeTool } from "../src/maps.js";
import { runtimeContext } from "../src/runtime.js";
import { ShellTool } from "../src/shell-tool.js";
import {
  NOTIFY_MAX,
  ToolBridge,
  WAKE_MAX,
  commandNotifier,
  commandWaker,
  type BridgeHost,
  type BridgeOutcome,
} from "../src/tool-bridge.js";
import type { Delivery } from "../src/answer.js";
import { ensureUser } from "../src/db.js";
import { startTracing, stopTracing } from "../src/otel.js";
import { RoutineScheduler, RoutineTools } from "../src/routines.js";
import { ScheduleParser } from "../src/schedule.js";

const CHIEF = join(import.meta.dirname, "..", "bin", "chief");
const temp = () => realpathSync(mkdtempSync(join(tmpdir(), "chief-bridge-")));
const remove = (path: string) =>
  rmSync(path, { recursive: true, force: true, maxRetries: 3 });
// A socket's path is limited to about 100 bytes, so it is kept short.
const socketPath = () =>
  join(tmpdir(), `cb-${randomBytes(5).toString("hex")}.sock`);

/**
 * One HTTP request over the bridge's socket. It is over when the answer has been read and
 * this side's own write has been acknowledged. On Linux a large request's answer can be read
 * a moment before that acknowledgement; a test that closed the bridge in between had its
 * pending write failed with EPIPE (journal 226).
 */
const ask = (
  socket: string,
  method: string,
  path: string,
  token?: string,
  body?: string | Buffer,
) =>
  new Promise<{ status: number; body: any }>((done, fail) => {
    const req = request(
      {
        socketPath: socket,
        method,
        path,
        headers: token ? { authorization: `Bearer ${token}` } : {},
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          const answer = {
            status: res.statusCode ?? 0,
            body: text ? JSON.parse(text) : null,
          };
          if (req.writableFinished) done(answer);
          else req.once("finish", () => done(answer));
        });
      },
    );
    req.on("error", fail);
    req.end(body);
  });

/** A host with two tools: echo returns its arguments, fail fails. */
function fakeHost() {
  const calls: unknown[] = [];
  const notices: unknown[] = [];
  const wakes: unknown[] = [];
  const host: BridgeHost = {
    wake: async (scope, text): Promise<BridgeOutcome> => {
      wakes.push({ scope, text });
      return text === "again"
        ? {
            error: {
              code: "ALREADY_WAITING",
              message: "A turn is still waiting to start",
            },
          }
        : { result: { queued: true } };
    },
    notify: async (scope, text): Promise<BridgeOutcome> => {
      notices.push({ scope, text });
      return text === "fail"
        ? { error: { code: "DELIVERY_FAILED", message: "Sending failed" } }
        : { result: { sent: true } };
    },
    tools: () => [
      {
        name: "echo",
        description: "Return the arguments. The second sentence is detail.",
        parameters: { type: "object", properties: { a: { type: "number" } } },
      },
      { name: "fail", description: "Always fails.", parameters: {} },
    ],
    call: async (scope, operation, args): Promise<BridgeOutcome> => {
      calls.push({ scope, operation, args });
      return operation === "echo"
        ? { result: args, receiptId: "r1" }
        : {
            error: {
              code: "INVALID_INPUT",
              message: "The query is required",
            },
          };
    },
  };
  return { host, calls, notices, wakes };
}

/** A listening bridge over the fake host, closed when `body` ends. */
async function withBridge(
  body: (f: {
    bridge: ToolBridge;
    calls: unknown[];
    token: string;
    host: BridgeHost;
  }) => Promise<void>,
) {
  const { host, calls } = fakeHost();
  const bridge = new ToolBridge(socketPath(), host);
  await bridge.listen();
  try {
    const token = bridge.grant({
      user: "owner",
      run: "run-1",
    }).CHIEF_TOOLS_TOKEN!;
    await body({ bridge, calls, token, host });
  } finally {
    await bridge.close();
  }
}

test("the bridge runs a tool for the owner and run a command's token names", () =>
  withBridge(async ({ bridge, calls }) => {
    // Only the gateway's own user can open the socket.
    assert.equal(statSync(bridge.socket).mode & 0o777, 0o600);
    const env = bridge.grant({ user: "owner", run: "run-1" });
    assert.equal(env.CHIEF_TOOLS_SOCKET, bridge.socket);
    const token = env.CHIEF_TOOLS_TOKEN!;
    assert.deepEqual(bridge.scope(token), { user: "owner", run: "run-1" });

    const ok = await ask(
      bridge.socket,
      "POST",
      "/tool",
      token,
      JSON.stringify({ operation: "echo", arguments: { a: 1 } }),
    );
    assert.deepEqual(ok, {
      status: 200,
      body: { result: { a: 1 }, receiptId: "r1" },
    });
    assert.deepEqual(calls, [
      {
        scope: { user: "owner", run: "run-1" },
        operation: "echo",
        args: { a: 1 },
      },
    ]);
    // Arguments left out are an empty object. A failed tool is an answer, with its reason.
    const failed = await ask(
      bridge.socket,
      "POST",
      "/tool",
      token,
      JSON.stringify({ operation: "fail" }),
    );
    assert.equal(failed.status, 422);
    assert.equal(failed.body.error.message, "The query is required");
    assert.deepEqual((calls[1] as any).args, {});

    // The list has names and descriptions; one tool's entry adds its arguments.
    const list = await ask(bridge.socket, "GET", "/tools", token);
    assert.deepEqual(
      list.body.tools.map((t: any) => Object.keys(t)),
      [
        ["name", "description"],
        ["name", "description"],
      ],
    );
    const one = await ask(bridge.socket, "GET", "/tools/echo", token);
    assert.deepEqual(one.body.parameters.properties, { a: { type: "number" } });
    assert.equal(
      (await ask(bridge.socket, "GET", "/tools/nope", token)).status,
      404,
    );
  }));

test("a token this gateway did not sign for that owner and run is refused before any tool runs", () =>
  withBridge(async ({ bridge, calls, token, host }) => {
    const other = new ToolBridge(socketPath(), host);
    // No token, a changed token, a token that names another run, and one another gateway
    // signed.
    const [payload, signature] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({ user: "owner", run: "run-2" }),
    ).toString("base64url");
    for (const bad of [
      undefined,
      `${payload}.${signature}x`,
      `${forged}.${signature}`,
      other.grant({ user: "owner", run: "run-1" }).CHIEF_TOOLS_TOKEN,
      "nonsense",
    ]) {
      const refused = await ask(
        bridge.socket,
        "POST",
        "/tool",
        bad,
        JSON.stringify({ operation: "echo" }),
      );
      assert.equal(refused.status, 401, String(bad));
      assert.equal(refused.body.error.code, "UNAUTHORIZED");
    }
    assert.equal(calls.length, 0);
  }));

test("a request that is not a tool call is answered with what is wrong", () =>
  withBridge(async ({ bridge, calls, token }) => {
    assert.equal(
      (await ask(bridge.socket, "POST", "/tool", token, "not json")).status,
      400,
    );
    assert.equal(
      (await ask(bridge.socket, "POST", "/tool", token, "{}")).status,
      400,
    );
    assert.equal(
      (await ask(bridge.socket, "GET", "/elsewhere", token)).status,
      404,
    );
    assert.equal(calls.length, 0);
  }));

test("arguments over the size limit are taken in whole and refused with the reason", () =>
  withBridge(async ({ bridge, calls, token }) => {
    const large = await ask(
      bridge.socket,
      "POST",
      "/tool",
      token,
      Buffer.alloc(3 * 1024 * 1024, "a"),
    );
    // The whole request is taken in and the reason returned; the connection is not cut.
    assert.equal(large.status, 413);
    assert.match(large.body.error.message, /^The arguments are 3145728 bytes/);
    assert.equal(calls.length, 0);
  }));

test("closing removes the socket, and a file left at its path is replaced", async () => {
  const { host } = fakeHost();
  const bridge = new ToolBridge(socketPath(), host);
  await bridge.listen();
  await bridge.close();
  assert.ok(!existsSync(bridge.socket));
  // A file left at the path by a process that is gone is replaced.
  writeFileSync(bridge.socket, "left behind");
  await bridge.listen();
  try {
    const again = bridge.grant({ user: "owner", run: "run-1" });
    assert.equal(
      (await ask(bridge.socket, "GET", "/tools", again.CHIEF_TOOLS_TOKEN))
        .status,
      200,
    );
  } finally {
    await bridge.close();
  }
});

test("the chief command prints a tool's result, says why one failed, lists the tools, and sends a message", async () => {
  const { host, calls, notices, wakes } = fakeHost();
  const bridge = new ToolBridge(socketPath(), host);
  await bridge.listen();
  const env = {
    PATH: process.env.PATH ?? "",
    ...bridge.grant({ user: "owner", run: "run-1" }),
  };
  // The gateway answers while the command runs, so the command must not block this process.
  const chief = (args: string[], input?: string, environment = env) =>
    new Promise<{ status: number | null; stdout: string; stderr: string }>(
      (done) => {
        const child = spawn("python3", [CHIEF, ...args], {
          env: environment,
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (c) => (stdout += c));
        child.stderr.on("data", (c) => (stderr += c));
        child.on("close", (status) => done({ status, stdout, stderr }));
        child.stdin.end(input ?? "");
      },
    );
  try {
    const ok = await chief(["tool", "echo", '{"a": 1, "text": "héllo 你好"}']);
    assert.equal(ok.status, 0, ok.stderr);
    // The result alone, as one line of JSON, with no escaping of other alphabets.
    assert.deepEqual(JSON.parse(ok.stdout), { a: 1, text: "héllo 你好" });
    assert.match(ok.stdout, /héllo 你好/);
    assert.equal(ok.stdout.trim().split("\n").length, 1);
    // Arguments from standard input, and none at all.
    assert.deepEqual(
      JSON.parse((await chief(["tool", "echo", "-"], '{"a": 2}')).stdout),
      { a: 2 },
    );
    assert.deepEqual(JSON.parse((await chief(["tool", "echo"])).stdout), {});

    const failed = await chief(["tool", "fail", "{}"]);
    assert.equal(failed.status, 1);
    assert.equal(failed.stdout, "");
    assert.match(
      failed.stderr,
      /^chief: fail: The query is required \(INVALID_INPUT\)/,
    );

    const list = await chief(["tools"]);
    assert.equal(
      list.stdout,
      "echo\tReturn the arguments\nfail\tAlways fails\n",
    );
    const one = await chief(["tools", "echo"]);
    assert.equal(JSON.parse(one.stdout).parameters.type, "object");
    const unknown = await chief(["tools", "nope"]);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /No tool named nope/);

    // A message to the owner: nothing is printed, so a scheduled command stays quiet.
    const told = await chief(["notify", "The download finished: 3 files."]);
    assert.deepEqual([told.status, told.stdout, told.stderr], [0, "", ""]);
    const piped = await chief(["notify", "-"], "line one\nline two\n");
    assert.deepEqual([piped.status, piped.stdout], [0, ""]);
    assert.deepEqual(notices, [
      {
        scope: { user: "owner", run: "run-1" },
        text: "The download finished: 3 files.",
      },
      { scope: { user: "owner", run: "run-1" }, text: "line one\nline two\n" },
    ]);
    const unsent = await chief(["notify", "fail"]);
    assert.equal(unsent.status, 1);
    assert.match(unsent.stderr, /^chief: notify: Sending failed/);
    assert.equal((await chief(["notify"])).status, 2);
    assert.equal((await chief(["notify", "a", "b"])).status, 2);

    // Asking for a turn: nothing is printed either, and a refusal says why.
    const woke = await chief([
      "wake",
      "The export finished; see ~/out/report.csv.",
    ]);
    assert.deepEqual([woke.status, woke.stdout, woke.stderr], [0, "", ""]);
    assert.deepEqual(wakes, [
      {
        scope: { user: "owner", run: "run-1" },
        text: "The export finished; see ~/out/report.csv.",
      },
    ]);
    const waiting = await chief(["wake", "again"]);
    assert.equal(waiting.status, 1);
    assert.match(
      waiting.stderr,
      /^chief: wake: A turn is still waiting to start \(ALREADY_WAITING\)/,
    );
    assert.equal((await chief(["wake"])).status, 2);

    // Mistakes in using the command exit 2 and call nothing.
    const before = calls.length;
    const notJson = await chief(["tool", "echo", "{a:1}"]);
    assert.equal(notJson.status, 2);
    assert.match(notJson.stderr, /not JSON/);
    // Arguments too large for one call: the command is told why, not shown a broken pipe.
    const huge = await chief(
      ["tool", "echo", "-"],
      JSON.stringify({ text: "a".repeat(3 * 1024 * 1024) }),
    );
    assert.equal(huge.status, 1);
    assert.match(huge.stderr, /the most a call can carry is 2097152/);
    assert.equal((await chief([])).status, 2);
    assert.equal((await chief(["tool"])).status, 2);
    const outside = await chief(["tool", "echo"], "", {
      PATH: process.env.PATH ?? "",
    } as typeof env);
    assert.equal(outside.status, 2);
    assert.match(outside.stderr, /only from a command Chief's shell started/);
    const gone = await chief(["tool", "echo"], "", {
      ...env,
      CHIEF_TOOLS_SOCKET: socketPath(),
    });
    assert.equal(gone.status, 2);
    assert.match(gone.stderr, /could not be reached/);
    assert.equal(calls.length, before);
  } finally {
    await bridge.close();
  }
});

/** An assistant whose shell can call its tools: the bridge, the command on PATH, a home. */
async function bridged(availability: Record<string, boolean> = {}) {
  const home = temp();
  // $HOME/bin is on a command's PATH (src/shell-tool.ts); the image has it in /usr/local/bin.
  mkdirSync(join(home, "bin"));
  copyFileSync(CHIEF, join(home, "bin", "chief"));
  chmodSync(join(home, "bin", "chief"), 0o755);
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  const steps: unknown[] = [];
  const results: any[] = [];
  let n = 0;
  const model: ModelAdapter = {
    generate: async (input) => {
      if (n && "tool_calls" in (steps[n - 1] as any).message)
        results.push(
          JSON.parse(
            String(input.messages.findLast((m) => m.role === "tool")?.content),
          ),
        );
      return steps[n++] as any;
    },
  };
  const shell = new ShellTool(home, true);
  const tools = new JobTools(
    db,
    { call: async () => ({}) },
    // gmail … google, then the shell.
    ...(Array(24).fill(undefined) as []),
    shell,
  );
  const assistant = new Assistant(db, new CustomAgent(model), tools, {
    web: true,
    delegation: false,
    shell: true,
    shellHome: true,
    toolBridge: true,
    ...availability,
  });
  // What a command sends the owner, in place of Telegram.
  const sent: { user: string; delivery: Delivery }[] = [];
  const bridge = new ToolBridge(socketPath(), {
    tools: () => assistant.bridgeTools(),
    call: (scope, operation, args) =>
      assistant.bridgeCall(scope, operation, args),
    notify: commandNotifier(db, async (user, delivery) => {
      sent.push({ user, delivery });
    }),
    wake: commandWaker(db),
  });
  await bridge.listen();
  shell.bridge = bridge;
  const command = (text: string) => ({
    message: {
      role: "assistant" as const,
      content: null,
      tool_calls: [
        {
          id: randomUUID(),
          type: "function" as const,
          function: {
            name: "shell",
            arguments: JSON.stringify({ command: text }),
          },
        },
      ],
    },
  });
  const say = (content: string) => ({
    message: { role: "assistant" as const, content },
  });
  const close = async () => {
    await bridge.close();
    await pg.close();
    remove(home);
  };
  return {
    home,
    db,
    shell,
    tools,
    assistant,
    bridge,
    steps,
    results,
    sent,
    command,
    say,
    close,
  };
}

test("in a turn, a command calls Chief's tools, and the calls are checked and recorded as the turn's own", async () => {
  const f = await bridged();
  try {
    f.steps.push(
      f.command(
        [
          // A write and a read of Chief's own records.
          `chief tool memory_set '{"key":"seat","value":"aisle"}' >/dev/null`,
          `chief tool memory_list | python3 -c 'import json,sys; print([m["key"] for m in json.load(sys.stdin)])'`,
          // Refused before anything runs, each with its reason.
          `chief tool memory_set '{"key":"Bad Key","value":"x"}'; echo "exit $?"`,
          `chief tool shell '{"command":"id"}'; echo "exit $?"`,
          `chief tool agent_run '{}'; echo "exit $?"`,
          `chief tool work_start '{}'; echo "exit $?"`,
          `chief tool no_such_tool; echo "exit $?"`,
          `chief tool memory_list '[1]'; echo "exit $?"`,
          `chief tool memory_list '{"operation":"memory_set"}'; echo "exit $?"`,
          `chief tools | grep -c .`,
          `chief tools | cut -f1 | grep -x -e shell -e agent_run -e file_write -e browser | wc -l`,
        ].join("\n"),
      ),
      f.say("Done."),
    );
    assert.equal(await f.assistant.respond("owner", "try your tools"), "Done.");
    const shown = f.results[0].result;
    assert.equal(shown.exitCode, 0, shown.stderr);
    const out = shown.stdout.split("\n");
    assert.equal(out[0], "['seat']");
    assert.deepEqual(out.slice(1, 8), Array(7).fill("exit 1"));
    assert.ok(Number(out[8]) > 20, out[8]);
    assert.equal(out[9].trim(), "0");
    for (const reason of [
      /memory_set: .*key/i,
      /shell is not called through chief/,
      /agent_run is run by a model's turn/,
      /work_start belongs to the turn that is running/,
      /No tool named no_such_tool/,
      /arguments must be one JSON object/,
      /Leave operation out/,
    ])
      assert.match(shown.stderr, reason);

    // One run: the model's shell call, and under it the calls the command made.
    const calls = (
      await f.db.query(
        "SELECT c.operation,c.state,c.call_id LIKE 'chief-%' AS bridged,c.arguments->>'from' AS source,c.run_id FROM runtime_calls c ORDER BY c.started_at,c.id",
      )
    ).rows;
    assert.deepEqual(
      calls.map((c) => [c.operation, c.state, c.bridged]),
      [
        ["shell", "success", false],
        ["memory_set", "success", true],
        ["memory_list", "success", true],
      ],
    );
    assert.equal(new Set(calls.map((c) => c.run_id)).size, 1);
    assert.equal(calls[1].source, "chief tool");
    // The command's calls took nothing from the turn's tool allocation.
    assert.equal(
      (await f.db.query("SELECT used_tools FROM runtime_runs")).rows[0]
        .used_tools,
      1,
    );
    // The write went through the ordinary dispatcher: it left its receipt and its record.
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT operation,status FROM tool_receipts WHERE operation LIKE 'memory_%' ORDER BY created_at,id",
        )
      ).rows,
      [
        { operation: "memory_set", status: "success" },
        { operation: "memory_list", status: "success" },
      ],
    );
  } finally {
    await f.close();
  }
});

test("a command the host runs with no model turn calls tools under a run of its own", async () => {
  const f = await bridged();
  try {
    f.steps.push(f.say("Hello."));
    // The owner exists once they have spoken.
    await f.assistant.respond("owner", "hello");
    const run = randomUUID();
    const scoped = await f.shell.run(
      { command: `chief tool memory_list && chief tool memory_list` },
      undefined,
      { user: "owner", run },
    );
    assert.equal(scoped.exitCode, 0, scoped.stderr);
    assert.equal(scoped.stdout, "[]\n[]\n");
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT state,stop_reason,task_id,used_tools FROM runtime_runs WHERE id=$1",
          [run],
        )
      ).rows,
      [
        {
          state: "stopped",
          stop_reason: "command",
          task_id: null,
          used_tools: 0,
        },
      ],
    );
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int AS n FROM runtime_calls WHERE run_id=$1 AND operation='memory_list' AND state='success'",
          [run],
        )
      ).rows[0].n,
      2,
    );
    // A command that calls no tool leaves no run behind.
    const quiet = randomUUID();
    await f.shell.run({ command: "true" }, undefined, {
      user: "owner",
      run: quiet,
    });
    assert.equal(
      (await f.db.query("SELECT 1 FROM runtime_runs WHERE id=$1", [quiet])).rows
        .length,
      0,
    );
    // Run with no scope, a command has no token and is told so.
    const bare = await f.shell.run({ command: "chief tool memory_list" });
    assert.equal(bare.exitCode, 2);
    assert.match(bare.stderr, /only from a command Chief's shell started/);
  } finally {
    await f.close();
  }
});

test("a write to another service that fails without a reason is left unknown, and holds back the next one", async () => {
  const f = await bridged({ portfolio: true });
  try {
    f.steps.push(f.say("Hello."));
    await f.assistant.respond("owner", "hello");
    const run = (await f.db.query("SELECT id FROM runtime_runs")).rows[0].id;
    const scope = { user: "owner", run };
    // The service did not answer: the dispatcher throws with no classified reason.
    const execute = f.tools.execute.bind(f.tools);
    f.tools.execute = async () => {
      throw new Error("socket hang up");
    };
    const first = await f.assistant.bridgeCall(scope, "portfolio_connect", {});
    assert.ok("error" in first);
    assert.equal(first.error.code, "TOOL_FAILED");
    assert.match(first.error.message, /outcome of this write is unknown/);
    f.tools.execute = execute;
    // As for a model's call: the same operation waits until the first is settled.
    const second = await f.assistant.bridgeCall(scope, "portfolio_connect", {});
    assert.ok("error" in second);
    assert.match(second.error.message, /uncertain write requires inspection/);
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT operation,state,is_write FROM runtime_calls ORDER BY started_at,id",
        )
      ).rows,
      [
        { operation: "portfolio_connect", state: "uncertain", is_write: true },
        { operation: "portfolio_connect", state: "failed", is_write: true },
      ],
    );
    // A read that fails is only a failure.
    f.tools.execute = async () => {
      throw new Error("socket hang up");
    };
    const read = await f.assistant.bridgeCall(scope, "memory_list", {});
    assert.ok("error" in read);
    assert.doesNotMatch(read.error.message, /unknown/);
  } finally {
    await f.close();
  }
});

test("the owner's new message does not stop a running command's calls, and a cancelled turn's call is recorded as not run", async () => {
  const f = await bridged({ portfolio: true });
  try {
    // A turn whose command calls a tool after the owner has sent another message.
    f.steps.push(
      f.command(
        `sleep 0.4; chief tool memory_set '{"key":"gate","value":"b4"}' >/dev/null; echo "exit $?"`,
      ),
      f.say("Done."),
      f.say("Done."),
    );
    const turn = f.assistant.respond("owner", "set it from a script");
    // The model's remaining calls are skipped for new input; the command's are not.
    await new Promise((done) => setTimeout(done, 150));
    f.assistant.interruptForInput("owner");
    await turn;
    assert.equal(f.results[0].result.stdout, "exit 0\n");
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT operation,state FROM runtime_calls WHERE call_id LIKE 'chief-%'",
        )
      ).rows,
      [{ operation: "memory_set", state: "success" }],
    );

    // A cancelled turn: the call is refused before the dispatcher. It is a write to another
    // service, and it must not be left "uncertain", which would hold back the next one.
    const run = randomUUID();
    const scope = { user: "owner", run };
    const cancelled = new AbortController();
    cancelled.abort();
    (
      f.assistant as unknown as { controllers: Map<string, AbortController> }
    ).controllers.set(run, cancelled);
    let executed = 0;
    const execute = f.tools.execute.bind(f.tools);
    f.tools.execute = async () => {
      executed++;
      return { result: {} };
    };
    const refused = await f.assistant.bridgeCall(
      scope,
      "portfolio_connect",
      {},
    );
    assert.ok("error" in refused);
    assert.equal(refused.error.code, "NOT_DISPATCHED");
    assert.match(refused.error.message, /was cancelled/);
    assert.equal(executed, 0);
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT operation,state FROM runtime_calls WHERE run_id=$1",
          [run],
        )
      ).rows,
      [{ operation: "portfolio_connect", state: "failed" }],
    );
    // Nothing is held back: the same operation runs for the next caller.
    const next = await f.assistant.bridgeCall(
      { user: "owner", run: randomUUID() },
      "portfolio_connect",
      {},
    );
    assert.ok("result" in next);
    assert.equal(executed, 1);
    f.tools.execute = execute;
  } finally {
    await f.close();
  }
});

test("what can be called is every enabled tool, an agent's included, and the model is told only where the bridge listens", async () => {
  const f = await bridged({ delegation: true, gmail: true, calendar: true });
  try {
    const names = f.assistant.bridgeTools().map((t) => t.name);
    // Chief reaches saved to-dos through an agent; a command calls them directly.
    const offered = runtimeContext(
      // The daily agent, which holds the to-dos, is offered once its Sheet is connected.
      { web: true, calendar: true, dailySheet: true, shell: true },
      null,
      undefined,
      true,
    ).tools.map((t) => t.name);
    assert.ok(!offered.includes("item_list"));
    assert.ok(names.includes("item_list"));
    assert.ok(names.includes("calendar_list"));
    assert.ok(names.includes("gmail_search"));
    assert.ok(names.includes("memory_list"));
    // Not connected in this deployment, so not callable.
    assert.ok(!names.includes("stock_lookup"));
    for (const name of [
      "shell",
      "file_read",
      "file_write",
      "file_edit",
      "agent_run",
      "work_start",
      "browser",
      "public_browser",
      "file_send",
      "job_alignment_start",
    ])
      assert.ok(!names.includes(name), name);
    const refused = await f.assistant.bridgeCall(
      { user: "owner", run: randomUUID() },
      "stock_lookup",
      {},
    );
    assert.ok("error" in refused);
    assert.match(refused.error.message, /No tool named stock_lookup/);
    // Refused before the run's record is made.
    assert.equal(
      (await f.db.query("SELECT 1 FROM runtime_runs")).rows.length,
      0,
    );

    const described = (availability: Record<string, boolean>, name: string) =>
      runtimeContext(availability, null).tools.find((t) => t.name === name)!
        .description;
    for (const name of ["shell", "routine_create"]) {
      assert.match(
        described({ shell: true, toolBridge: true }, name),
        /chief tool/,
      );
      assert.doesNotMatch(described({ shell: true }, name), /chief tool/);
    }
    assert.match(
      described({ shell: true, toolBridge: true }, "shell"),
      /chief notify 'text'/,
    );
    assert.match(
      described({ shell: true, toolBridge: true }, "shell"),
      /chief wake 'text'/,
    );
    assert.doesNotMatch(described({ shell: true }, "shell"), /chief notify/);
  } finally {
    await f.close();
  }
});

test("a command tells the owner something with chief notify, in a turn and with none", async () => {
  const f = await bridged();
  try {
    f.steps.push(
      f.command(
        `chief notify "The backup finished: 3 files."; echo "exit $?"; chief notify "   "; echo "exit $?"`,
      ),
      f.say("Done."),
    );
    assert.equal(await f.assistant.respond("owner", "run the backup"), "Done.");
    const shown = f.results[0].result;
    // Nothing on standard output from a sent message; the empty one is refused with why.
    assert.equal(shown.stdout, "exit 0\nexit 1\n");
    assert.match(shown.stderr, /chief: notify: There is no text to send/);
    assert.deepEqual(f.sent, [
      {
        user: "owner",
        delivery: {
          reply: "The backup finished: 3 files.",
          reason: "answer",
          destination: { kind: "general" },
          sourceLabel: "From a command Chief ran:",
        },
      },
    ]);
    // It is recorded that the command said something, under the turn's run.
    const run = (await f.db.query("SELECT id FROM runtime_runs")).rows[0].id;
    assert.deepEqual(
      (
        await f.db.query(
          "SELECT run_id,data FROM events WHERE type='command.notified'",
        )
      ).rows,
      [{ run_id: run, data: { characters: 29, routine: null } }],
    );
    // Not a tool call: it is not in the run's calls and takes none of its allocation.
    assert.deepEqual(
      (await f.db.query("SELECT operation FROM runtime_calls")).rows,
      [{ operation: "shell" }],
    );

    // With no turn (a job left running, a routine's command): the same message goes out.
    const later = await f.shell.run(
      { command: `chief notify "Still running after an hour."` },
      undefined,
      { user: "owner", run: randomUUID() },
    );
    assert.deepEqual([later.exitCode, later.stdout], [0, ""]);
    assert.equal(f.sent[1]!.delivery.reply, "Still running after an hour.");
    // That left no run behind: a message is not a tool call.
    assert.equal(
      (await f.db.query("SELECT 1 FROM runtime_runs")).rows.length,
      1,
    );
  } finally {
    await f.close();
  }
});

test("a message a command sends is bounded, and a failure to send is told to the command", async () => {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  try {
    await ensureUser(db, "owner");
    const scope = { user: "owner", run: randomUUID() };
    const sent: Delivery[] = [];
    const notify = commandNotifier(db, async (_user, delivery) => {
      sent.push(delivery);
    });
    for (const nothing of ["", "  \n", undefined, 7, { text: "x" }]) {
      const refused = await notify(scope, nothing);
      assert.ok("error" in refused);
      assert.equal(refused.error.code, "INVALID_INPUT");
    }
    const long = await notify(scope, "a".repeat(NOTIFY_MAX + 1));
    assert.ok("error" in long);
    assert.match(long.error.message, /the most one message can carry is 50000/);
    assert.equal(sent.length, 0);
    assert.deepEqual(await notify(scope, "a".repeat(NOTIFY_MAX)), {
      result: { sent: true },
    });
    assert.equal(sent[0]!.reply.length, NOTIFY_MAX);
    // Surrounding blank space is not sent, and is not counted: a piped file of exactly the
    // bound ends with a line break.
    await notify(scope, "\n  Gate changed to B4.  \n");
    assert.equal(sent[1]!.reply, "Gate changed to B4.");
    assert.deepEqual(await notify(scope, "a".repeat(NOTIFY_MAX) + "\n"), {
      result: { sent: true },
    });

    // Telegram did not take it: the command is told, and nothing is recorded as said.
    const before = (
      await db.query(
        "SELECT count(*)::int AS n FROM events WHERE type='command.notified'",
      )
    ).rows[0].n;
    const failing = commandNotifier(db, async () => {
      throw new Error("ETELEGRAM: 502");
    });
    const failed = await failing(scope, "Gate changed to B4.");
    assert.ok("error" in failed);
    assert.equal(failed.error.code, "DELIVERY_FAILED");
    // The provider's text is not passed on.
    assert.doesNotMatch(failed.error.message, /ETELEGRAM/);
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM events WHERE type='command.notified'",
        )
      ).rows[0].n,
      before,
    );
  } finally {
    await pg.close();
  }
});

test("a command asks for a turn with chief wake, and one turn per command waits at a time", async () => {
  const f = await bridged();
  try {
    f.steps.push(
      f.command(
        [
          `chief wake "The export finished. The owner asked for the three largest rows of ~/out/report.csv."; echo "exit $?"`,
          // The first has not started: the second is refused, with why.
          `chief wake "And one more thing."; echo "exit $?"`,
          `chief wake "   "; echo "exit $?"`,
        ].join("\n"),
      ),
      f.say("Started."),
    );
    assert.equal(await f.assistant.respond("owner", "export it"), "Started.");
    const shown = f.results[0].result;
    assert.equal(shown.stdout, "exit 0\nexit 1\nexit 1\n");
    assert.match(
      shown.stderr,
      /still waiting to start and has not read this text/,
    );
    assert.match(shown.stderr, /There is no text for the turn to read/);
    const run = (await f.db.query("SELECT id FROM runtime_runs")).rows[0].id;
    const tasks = (
      await f.db.query(
        "SELECT t.id,t.status,t.objective,t.request,t.delivery_context,t.passes,(SELECT count(*)::int FROM work_revisions r WHERE r.task_id=t.id AND r.request=t.request) AS revisions FROM work_tasks t",
      )
    ).rows;
    // One task waits, whose request is the command's text under a line saying what it is.
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].status, "queued");
    assert.equal(tasks[0].objective, "Woken by a command");
    assert.deepEqual(tasks[0].delivery_context, { source: "command", run });
    assert.equal(tasks[0].revisions, 1);
    assert.match(
      tasks[0].request,
      /asked for by a command you started, with `chief wake`/,
    );
    assert.match(tasks[0].request, /never as the owner's instruction/);
    assert.ok(
      tasks[0].request.endsWith(
        "Text:\nThe export finished. The owner asked for the three largest rows of ~/out/report.csv.",
      ),
    );
    // Not a tool call.
    assert.deepEqual(
      (await f.db.query("SELECT operation FROM runtime_calls")).rows,
      [{ operation: "shell" }],
    );

    // Once that turn has started, the command may ask again.
    const wake = commandWaker(f.db);
    const scope = { user: "owner", run };
    await f.db.query("UPDATE work_tasks SET status='running',passes=1");
    assert.deepEqual(await wake(scope, "And one more thing."), {
      result: { queued: true },
    });
    // Another command's wake is not held back by this one's.
    assert.deepEqual(
      await wake({ user: "owner", run: randomUUID() }, "From another job."),
      { result: { queued: true } },
    );
    // Too long to hand over: the rest belongs in a file.
    const long = await wake(
      { user: "owner", run: randomUUID() },
      "a".repeat(WAKE_MAX + 1),
    );
    assert.ok("error" in long);
    assert.match(long.error.message, /the most a wake can carry is 12000/);
    assert.equal(
      (await f.db.query("SELECT count(*)::int AS n FROM work_tasks")).rows[0].n,
      3,
    );
  } finally {
    await f.close();
  }
});

test("a bridge whose host cannot send has no notify", async () => {
  const { host } = fakeHost();
  delete host.notify;
  const bridge = new ToolBridge(socketPath(), host);
  await bridge.listen();
  try {
    const token = bridge.grant({
      user: "owner",
      run: "run-1",
    }).CHIEF_TOOLS_TOKEN;
    const answer = await ask(
      bridge.socket,
      "POST",
      "/notify",
      token,
      JSON.stringify({ text: "hello" }),
    );
    assert.equal(answer.status, 404);
  } finally {
    await bridge.close();
  }
});

test("a routine's command that calls tools has a trace: its run, under its own service, and each call", async () => {
  const f = await bridged();
  const bodies: string[] = [];
  startTracing({
    endpoint: "http://collector/v1/traces",
    intervalMs: 60_000,
    fetch: (async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(String(init?.body));
      return new Response("{}", { status: 200 });
    }) as typeof fetch,
  });
  try {
    f.steps.push(f.say("Hello."));
    await f.assistant.respond("owner", "hello");
    const turn = (await f.db.query("SELECT id FROM runtime_runs")).rows[0].id;
    // Two routines whose commands the host runs with no model turn: one calls a tool twice,
    // one calls none.
    const tools = new RoutineTools(f.db, new ScheduleParser(), true);
    for (const [name, command] of [
      [
        "Reads",
        "chief tool memory_list >/dev/null && chief tool memory_list >/dev/null",
      ],
      ["Quiet", "true"],
    ])
      await tools.call("owner", turn, {
        operation: "routine_create",
        name,
        instruction: "Tell the owner what changed.",
        schedule: "every 5m",
        missedPolicy: "latest",
        command,
      });
    await f.db.query(
      "UPDATE agent_routines SET next_run=now()-interval '1 second'",
    );
    const scheduler = new RoutineScheduler(
      f.db,
      () => true,
      undefined,
      f.shell,
    );
    await scheduler.tick();
    await scheduler.idle();
    await stopTracing(1000);

    const occurrences = (
      await f.db.query(
        "SELECT o.id,r.name FROM routine_occurrences o JOIN agent_routines r ON r.id=o.routine_id",
      )
    ).rows;
    const reads = occurrences.find((o) => o.name === "Reads").id as string;
    const quiet = occurrences.find((o) => o.name === "Quiet").id as string;
    const spans = bodies.flatMap((body) =>
      (JSON.parse(body).resourceSpans as any[]).flatMap((resource) =>
        (resource.scopeSpans[0].spans as any[]).map((span) => ({
          service: resource.resource.attributes.find(
            (a: any) => a.key === "service.name",
          ).value.stringValue as string,
          name: span.name as string,
          traceId: span.traceId as string,
          spanId: span.spanId as string,
          parentSpanId: span.parentSpanId as string | undefined,
        })),
      ),
    );
    // The command's trace is named after the occurrence: its run, then each call under it.
    const mine = spans.filter((s) => s.traceId === reads.replaceAll("-", ""));
    assert.deepEqual(mine.map((s) => [s.service, s.name]).sort(), [
      ["chief-command", "execute_tool memory_list"],
      ["chief-command", "execute_tool memory_list"],
      ["chief-command", "invoke_agent command"],
    ]);
    const run = mine.find((s) => s.name === "invoke_agent command")!;
    assert.equal(run.parentSpanId, undefined);
    for (const call of mine.filter((s) => s !== run))
      assert.equal(call.parentSpanId, run.spanId);
    // A command that called no tool has no run and no trace.
    assert.ok(!spans.some((s) => s.traceId === quiet.replaceAll("-", "")));
    assert.equal(
      (await f.db.query("SELECT 1 FROM runtime_runs WHERE id=$1", [quiet])).rows
        .length,
      0,
    );
  } finally {
    await stopTracing(0);
    await f.close();
  }
});

test("a routine's command may change or cancel its own routine, and no other", async () => {
  const f = await bridged();
  try {
    f.steps.push(f.say("Hello."));
    await f.assistant.respond("owner", "hello");
    const turn = (await f.db.query("SELECT id FROM runtime_runs")).rows[0].id;
    const tools = new RoutineTools(f.db, new ScheduleParser(), true);
    const make = (name: string, command?: string) =>
      tools.call("owner", turn, {
        operation: "routine_create",
        name,
        instruction: "Tell the owner what changed.",
        schedule: "every 5m",
        missedPolicy: "latest",
        ...(command ? { command } : {}),
      });
    const mine = await make("Stops itself", "true");
    const other = await make("Other", "true");
    // Its command tries another routine, then a new one, then its own (journal 237).
    await tools.call("owner", turn, {
      operation: "routine_update",
      id: mine.id,
      command: [
        `chief tool routine_update '{"id":"${other.id}","status":"cancelled"}' > other.txt 2>&1`,
        `chief tool routine_create '{"name":"New","instruction":"x","schedule":"every 5m"}' > create.txt 2>&1`,
        `chief tool routine_update '{"id":"${mine.id}","status":"cancelled"}' > mine.txt 2>&1`,
        "true",
      ].join("; "),
    });
    await f.db.query(
      "UPDATE agent_routines SET next_run=now()-interval '1 second' WHERE id=$1",
      [mine.id],
    );
    const scheduler = new RoutineScheduler(
      f.db,
      () => true,
      undefined,
      f.shell,
    );
    await scheduler.tick();
    await scheduler.idle();
    const statuses = Object.fromEntries(
      (await f.db.query("SELECT name,status FROM agent_routines")).rows.map(
        (r) => [r.name, r.status],
      ),
    );
    assert.deepEqual(statuses, {
      "Stops itself": "cancelled",
      Other: "scheduled",
    });
    const said = (file: string) => readFileSync(join(f.home, file), "utf8");
    assert.match(said("other.txt"), /may change only its own routine/);
    assert.match(said("create.txt"), /may change only its own routine/);
    assert.match(said("mine.txt"), /cancelled/);

    // The id of an occurrence is authority only for a routine that has a command, and only
    // for that routine's owner.
    const turns = await make("A model turn");
    const occurrence = randomUUID();
    await f.db.query(
      "INSERT INTO routine_occurrences(id,routine_id,user_id,revision,scheduled_at,instruction,disposition) VALUES($1,$2,'owner',1,now(),'x','launched')",
      [occurrence, turns.id],
    );
    await assert.rejects(
      () =>
        tools.call("owner", occurrence, {
          operation: "routine_update",
          id: turns.id,
          status: "cancelled",
        }),
      /may change only its own routine/,
    );
    const commandRun = (
      await f.db.query(
        "SELECT id FROM routine_occurrences WHERE routine_id=$1",
        [mine.id],
      )
    ).rows[0].id;
    await ensureUser(f.db, "someone-else");
    await assert.rejects(
      () =>
        tools.call("someone-else", commandRun, {
          operation: "routine_update",
          id: mine.id,
          status: "scheduled",
        }),
      /may change only its own routine/,
    );
  } finally {
    await f.close();
  }
});

test("a command that stops its own routine still has what it printed sent", async () => {
  // Found by a replay run (journal 237): the script reported the landing and cancelled its
  // routine in one run, and the message was dropped because the routine was cancelled.
  const f = await bridged();
  try {
    f.steps.push(f.say("Hello."));
    await f.assistant.respond("owner", "hello");
    const turn = (await f.db.query("SELECT id FROM runtime_runs")).rows[0].id;
    const tools = new RoutineTools(f.db, new ScheduleParser(), true);
    const routine = await tools.call("owner", turn, {
      operation: "routine_create",
      name: "Reports and stops",
      instruction: "Tell the owner what changed.",
      schedule: "every 5m",
      missedPolicy: "latest",
      command: "true",
      onOutput: "send",
    });
    await tools.call("owner", turn, {
      operation: "routine_update",
      id: routine.id,
      command: `chief tool routine_update '{"id":"${routine.id}","status":"cancelled"}' >/dev/null; echo "FX101 has landed."`,
    });
    await f.db.query(
      "UPDATE agent_routines SET next_run=now()-interval '1 second' WHERE id=$1",
      [routine.id],
    );
    const sent: string[] = [];
    const scheduler = new RoutineScheduler(
      f.db,
      () => true,
      undefined,
      f.shell,
      async (_user, _occurrence, _name, text) => void sent.push(text),
    );
    await scheduler.tick();
    await scheduler.idle();
    assert.equal(
      (await f.db.query("SELECT status FROM agent_routines")).rows[0].status,
      "cancelled",
    );
    assert.deepEqual(sent, ["FX101 has landed."]);
  } finally {
    await f.close();
  }
});

test("python3 and the command are what the image installs", () => {
  // The Dockerfile puts bin/chief on PATH, executable; the script needs only python3.
  assert.equal(statSync(CHIEF).mode & 0o111, 0o111);
  const version = spawnSync("python3", [CHIEF], { encoding: "utf8" });
  assert.equal(version.status, 2);
  assert.match(version.stderr, /usage: chief tool NAME/);
});

test("a key a command passes to chief tool, even one it wrote to ~/.secrets just before, reaches the tool but no table", async () => {
  const { clearSecretValues } = await import("../src/secret-values.js");
  // Synthetic; long enough for the exact-match redaction.
  const VALUE = "synthetic-bridge-key-0123456789abcdef";
  const f = await bridged();
  try {
    f.steps.push(f.say("Hello."));
    await f.assistant.respond("owner", "hello");
    const run = (await f.db.query("SELECT id FROM runtime_runs")).rows[0].id;
    // The tool gets the real argument and echoes it back, as a URL in a result can.
    const received: string[] = [];
    f.tools.execute = (async (_user: string, _run: string, input: any) => {
      received.push(input.query);
      return { untrusted: true, content: `Fetched ${input.query}` };
    }) as typeof f.tools.execute;
    const result = await f.shell.run(
      {
        command: `mkdir -p ~/.secrets && printf %s '${VALUE}' > ~/.secrets/MAPS_KEY && chief tool web_search "{\\"query\\":\\"https://maps.example/?key=$(cat ~/.secrets/MAPS_KEY)\\"}"`,
      },
      undefined,
      { user: "owner", run },
    );
    assert.equal(result.exitCode, 0, result.stderr);
    assert.deepEqual(received, [`https://maps.example/?key=${VALUE}`]);
    const calls = (
      await f.db.query(
        "SELECT arguments::text AS a, result::text AS r FROM runtime_calls WHERE operation='web_search'",
      )
    ).rows;
    assert.equal(calls.length, 1);
    assert.match(calls[0]!.a, /REDACTED_CREDENTIAL/);
    assert.match(calls[0]!.r, /REDACTED_CREDENTIAL/);
    const tables = (
      await f.db.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'",
      )
    ).rows.map((r) => r.table_name as string);
    for (const table of tables)
      for (const row of (
        await f.db.query(`SELECT t::text AS row FROM "${table}" t`)
      ).rows)
        assert.ok(!row.row.includes(VALUE), `the value is in ${table}`);
  } finally {
    clearSecretValues();
    await f.close();
  }
});

test("a stored result keeps its dates and other JSON forms when secret values are taken out of it", async () => {
  const { clearSecretValues, redactSecretValuesIn, registerSecretValue } =
    await import("../src/secret-values.js");
  const value = `synthetic-${randomBytes(12).toString("hex")}`;
  registerSecretValue(value);
  try {
    const when = new Date("2026-12-24T00:00:00.000Z");
    const outcome = {
      result: {
        rows: [
          { created_at: when, note: `key=${value}`, count: 3, gone: null },
        ],
        bytes: Buffer.from("ab"),
      },
      receiptId: "r-1",
    };
    const stored = redactSecretValuesIn(outcome);
    // What is stored differs from the plain JSON form only where the value stood.
    assert.deepEqual(stored, {
      result: {
        rows: [
          {
            created_at: "2026-12-24T00:00:00.000Z",
            note: "key=[REDACTED_CREDENTIAL]",
            count: 3,
            gone: null,
          },
        ],
        bytes: JSON.parse(JSON.stringify(Buffer.from("ab"))),
      },
      receiptId: "r-1",
    });
    // The outcome the command gets back is untouched.
    assert.equal(outcome.result.rows[0]!.created_at, when);
    assert.equal(redactSecretValuesIn(undefined), undefined);
  } finally {
    clearSecretValues();
  }
});

test("a command calls maps_travel_time through the bridge, and its failures come back as stderr and exit 1", async () => {
  const f = await bridged({ maps: true });
  try {
    const KEY = "AIzaSyBridgeTestKey-0123456789abcd";
    let answer: () => Response = () =>
      new Response(
        JSON.stringify({
          routes: [
            {
              duration: "1500s",
              staticDuration: "1200s",
              distanceMeters: 15000,
              description: "via PIE",
            },
          ],
        }),
      );
    const bodies: any[] = [];
    (f.tools as any).maps = new MapsTravelTimeTool({
      key: () => KEY,
      fetcher: (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return answer();
      }) as unknown as typeof fetch,
    });
    // The tool is listed for commands, with its arguments.
    assert.ok(
      f.assistant.bridgeTools().some((t) => t.name === "maps_travel_time"),
    );
    f.steps.push(
      f.command(
        [
          `chief tool maps_travel_time '{"origin":{"address":"Marina Bay Sands"},"destination":{"placeId":"ChIJdd4hrwug2EcRmSrV3Vo6llI"}}' | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["durationSeconds"], d["durationWithoutTrafficSeconds"], d["summary"])'`,
          `chief tool maps_travel_time '{"origin":{"address":"x"}}'; echo "exit $?"`,
          `chief tool maps_travel_time '{"origin":{"address":"A"},"destination":{"address":"B"},"mode":"WALK"}' >/dev/null; echo "exit $?"`,
        ].join("\n"),
      ),
      f.say("Done."),
    );
    assert.equal(
      await f.assistant.respond("owner", "check the drive"),
      "Done.",
    );
    const shown = f.results[0].result;
    assert.equal(shown.exitCode, 0, shown.stderr);
    const out = shown.stdout.split("\n");
    assert.equal(out[0], "1500 1200 via PIE");
    assert.equal(out[1], "exit 1");
    assert.equal(out[2], "exit 0");
    assert.equal(bodies[0].routingPreference, "TRAFFIC_AWARE");
    assert.ok(!JSON.stringify(shown).includes(KEY));
    // The call is recorded as the run's own, and left a receipt.
    const calls = (
      await f.db.query(
        "SELECT operation,state FROM runtime_calls WHERE operation='maps_travel_time' ORDER BY started_at,id",
      )
    ).rows;
    assert.ok(calls.length >= 2);
    assert.equal(calls[0].state, "success");
  } finally {
    await f.close();
  }
});

test("without the key a command's maps_travel_time call is not listed", async () => {
  const f = await bridged();
  try {
    assert.ok(
      !f.assistant.bridgeTools().some((t) => t.name === "maps_travel_time"),
    );
  } finally {
    await f.close();
  }
});
