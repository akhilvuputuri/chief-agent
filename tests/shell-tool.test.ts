import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { migratedPGlite } from "./helpers/pglite.js";
import type { Database } from "../src/db.js";
import { Assistant } from "../src/agent.js";
import { CustomAgent } from "../src/custom-agent.js";
import type { ModelAdapter } from "../src/model.js";
import { JobTools } from "../src/tools.js";
import { action } from "../src/protocol.js";
import { runtimeContext } from "../src/runtime.js";
import { readOperations, externalWrites } from "../src/execution.js";
import {
  SHELL_HEAD_CHARS,
  SHELL_SAVED_BYTES,
  SHELL_TAIL_CHARS,
  Capture,
  ShellTool,
  shellEnvironment,
} from "../src/shell-tool.js";
import {
  clearSecretValues,
  isSecretName,
  registerSecretValues,
} from "../src/secret-values.js";
import { ToolValidationError } from "../src/tool-errors.js";

async function shell() {
  // The real path: on macOS the temporary directory is reached through a symlink.
  const home = await realpath(
    await mkdtemp(join(tmpdir(), "chief-shell-test-")),
  );
  return {
    home,
    tool: new ShellTool(home),
    close: () => rm(home, { recursive: true, force: true }),
  };
}

test("a command returns its exit code, stdout and stderr, and a non-zero exit is a result", async () => {
  const s = await shell();
  try {
    assert.equal(s.tool.supported(), true);
    const ok = await s.tool.run({
      command: "printf 'out'; printf 'err' >&2",
    });
    assert.deepEqual(
      [ok.exitCode, ok.stdout, ok.stderr, ok.timedOut, ok.cwd],
      [0, "out", "err", false, s.home],
    );
    assert.ok(!("stdoutFile" in ok));
    const failed = await s.tool.run({
      command: "echo before; exit 7",
    });
    assert.equal(failed.exitCode, 7);
    assert.equal(failed.stdout, "before\n");
    // Pipes and ordinary tools work as in any shell.
    const piped = await s.tool.run({
      command: "printf 'b\\na\\nc\\n' | sort | head -n 2 | tr '\\n' ','",
    });
    assert.equal(piped.stdout, "a,b,");
  } finally {
    await s.close();
  }
});

test("files persist between commands, variables do not, and cwd is honoured", async () => {
  const s = await shell();
  try {
    await s.tool.run({
      command: "mkdir -p work && echo saved > work/note.txt && X=1",
    });
    const next = await s.tool.run({
      command: 'cat note.txt; echo "X=${X:-unset}"; pwd',
      cwd: "work",
    });
    assert.equal(next.stdout, `saved\nX=unset\n${join(s.home, "work")}\n`);
    assert.equal(next.cwd, join(s.home, "work"));
    await assert.rejects(
      s.tool.run({ command: "true", cwd: "no-such-dir" }),
      (error: unknown) =>
        error instanceof ToolValidationError &&
        /does not exist/.test(error.message),
    );
  } finally {
    await s.close();
  }
});

test("a long output shows its start and end and is saved whole to a file the next command can read", async () => {
  const s = await shell();
  try {
    const total = SHELL_HEAD_CHARS + SHELL_TAIL_CHARS + 50000;
    const result = await s.tool.run({
      command: `printf 'START'; head -c ${total - 8} /dev/zero | tr '\\0' 'x'; printf 'END'`,
    });
    assert.equal(result.stdoutBytes, total);
    assert.ok(result.stdout.startsWith("START"));
    assert.ok(result.stdout.endsWith("END"));
    assert.match(result.stdout, /50000 characters not shown/);
    assert.ok(result.stdout.length < SHELL_HEAD_CHARS + SHELL_TAIL_CHARS + 300);
    assert.equal((await readFile(result.stdoutFile!, "utf8")).length, total);
    const read = await s.tool.run({
      command: `tail -c 3 '${result.stdoutFile}'; wc -c < '${result.stdoutFile}' | tr -d ' '`,
    });
    assert.equal(read.stdout, `END${total}\n`);
  } finally {
    await s.close();
  }
});

test("a binary output is saved byte for byte, and a runaway output is saved only up to the bound", async () => {
  const s = await shell();
  try {
    // 20,000 bytes that are not valid UTF-8: the file must hold them unchanged.
    const binary = await s.tool.run({
      command: "head -c 20000 /dev/zero | tr '\\0' '\\377'",
    });
    assert.equal(binary.stdoutBytes, 20000);
    const saved = await readFile(binary.stdoutFile!);
    assert.equal(saved.length, 20000);
    assert.ok(saved.every((byte) => byte === 0xff));
    // More than the bound: the count is the stream's, the file stops at the bound, and
    // the result says so. In production the scratch directory is memory.
    const total = SHELL_SAVED_BYTES + 1024 * 1024;
    const big = await s.tool.run({
      command: `head -c ${total} /dev/zero | tr '\\0' 'x'`,
    });
    assert.equal(big.exitCode, 0);
    assert.equal(big.stdoutBytes, total);
    assert.equal((await readFile(big.stdoutFile!)).length, SHELL_SAVED_BYTES);
    assert.match(big.stdout, /the first 20971520 of its 22020096 bytes are in/);
    assert.match(big.notice!, /Not all of the output was saved/);
  } finally {
    await s.close();
  }
});

test("an output file that cannot be written never throws: the output is still shown and the failure is said", async () => {
  // An unhandled stream error would end the gateway process (src/process-guard.ts).
  const s = await shell();
  try {
    const capture = new Capture(join(s.home, "no-such-directory", "x.out"));
    for (let i = 0; i < 5; i++)
      capture.add(Buffer.from("line " + "y".repeat(8000) + "\n"));
    // Let the open fail and its error event arrive.
    await new Promise((done) => setTimeout(done, 50));
    capture.add(Buffer.from("after the failure\n"));
    await capture.close();
    // A second close, and data after it, are harmless.
    await capture.close();
    capture.add(Buffer.from("late\n"));
    assert.equal(capture.failed, "ENOENT");
    assert.ok(capture.truncated);
    assert.match(capture.shown(), /could not be saved to a file \(ENOENT\)/);
    assert.ok(capture.shown().startsWith("line yyyy"));
  } finally {
    await s.close();
  }
});

test("the command keeps the PATH it was given, with the home's own bin directories first, and secret names match in any case", async () => {
  const s = await shell();
  const before = process.env.PATH;
  try {
    process.env.PATH = `/chief-test-marker:${before}`;
    const result = await s.tool.run({ command: 'printf "%s" "$PATH"' });
    // Not a login shell: /etc/profile would have replaced the PATH on Debian.
    assert.ok(
      result.stdout.startsWith(
        `${s.home}/.local/bin:${s.home}/bin:/chief-test-marker:`,
      ),
      result.stdout,
    );
    for (const name of [
      "npm_config__authToken",
      "database_url",
      "Some_Api_Key",
      "AWS_SESSION_TOKEN",
    ])
      assert.ok(isSecretName(name), name);
    for (const name of ["PATH", "HOME", "TZ", "LANG", "NODE_ENV", "PORT"])
      assert.ok(!isSecretName(name), name);
  } finally {
    process.env.PATH = before;
    await s.close();
  }
});

test("a command past its timeout is stopped with everything it started, and a cancelled turn stops it too", async () => {
  const s = await shell();
  try {
    const marker = join(s.home, "survivor");
    const started = Date.now();
    const result = await s.tool.run({
      command: `(sleep 3; touch '${marker}') & sleep 30`,
      timeoutSeconds: 1,
    });
    assert.equal(result.timedOut, true);
    assert.equal(result.signal, "SIGKILL");
    assert.match(result.notice!, /Stopped after 1 s/);
    assert.ok(Date.now() - started < 5000);
    await new Promise((done) => setTimeout(done, 3500));
    await assert.rejects(readFile(marker), /ENOENT/);
    // A cancelled turn.
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const cancelled = await s.tool.run(
      { command: "sleep 30" },
      controller.signal,
    );
    assert.equal(cancelled.signal, "SIGKILL");
    assert.equal(cancelled.timedOut, false);
  } finally {
    await s.close();
  }
});

test("a command that leaves a background process returns when the command itself ends", async () => {
  const s = await shell();
  try {
    const started = Date.now();
    const marker = join(s.home, "job-finished");
    const result = await s.tool.run({
      // The job prints after the call has returned, then leaves its marker.
      command: `(sleep 1; echo late; echo later >&2; touch '${marker}') & echo started`,
    });
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, "started\n");
    assert.ok(Date.now() - started < 900);
    // The job is still alive after the call: its output pipes were kept open and drained.
    // Closing them would have killed it with SIGPIPE at its first echo, before the marker.
    await new Promise((done) => setTimeout(done, 1800));
    assert.ok((await readFile(marker)).length === 0);
    // What it printed after the call is not in the result and was not saved.
    assert.equal(result.stdout, "started\n");
    assert.ok(!("stdoutFile" in result));
  } finally {
    await s.close();
  }
});

test("the host's secrets are not in the command's environment or in what it prints back", async () => {
  const s = await shell();
  const secret = "s3cr3t-value-0123456789";
  const names = [
    "TELEGRAM_BOT_TOKEN",
    "ANTHROPIC_API_KEY",
    "GOOGLE_CLIENT_SECRET",
    "DATABASE_URL",
    "MCP_CREDENTIALS_JSON",
  ];
  const before = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  try {
    for (const name of names) process.env[name] = secret;
    process.env.CHIEF_TEST_PLAIN = "visible";
    clearSecretValues();
    registerSecretValues({ GATHERING_ARTIFACT_KEY: secret });
    const env = shellEnvironment(s.home);
    for (const name of names) assert.ok(!(name in env), name);
    assert.equal(env.CHIEF_TEST_PLAIN, "visible");
    assert.equal(env.HOME, s.home);
    const printed = await s.tool.run({
      command: `env | grep -c -E 'TOKEN|API_KEY|SECRET|DATABASE_URL|CREDENTIALS' ; echo "home=$HOME plain=$CHIEF_TEST_PLAIN"`,
    });
    assert.equal(printed.stdout, `0\nhome=${s.home} plain=visible\n`);
    // A secret that a command does print (read from a file, say) is removed from the result.
    await writeFile(join(s.home, "leak.txt"), `key=${secret}\n`);
    const leaked = await s.tool.run({ command: "cat leak.txt" });
    assert.equal(leaked.stdout, "key=[REDACTED_CREDENTIAL]\n");
  } finally {
    for (const name of names)
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
    delete process.env.CHIEF_TEST_PLAIN;
    clearSecretValues();
    await s.close();
  }
});

test("shell is a core tool offered only where it is available, outside the write lock, and never granted to a plugin agent", async () => {
  assert.ok(readOperations.has("shell"));
  assert.ok(!externalWrites.has("shell"));
  const names = (availability: Record<string, boolean>) =>
    runtimeContext(availability, null, undefined, undefined, true).tools.map(
      (t) => t.name,
    );
  assert.ok(names({ web: true, shell: true }).includes("shell"));
  assert.ok(!names({ web: true }).includes("shell"));
  const description = runtimeContext(
    { shell: true },
    null,
    undefined,
    undefined,
    true,
  ).tools.find((t) => t.name === "shell")!.description;
  assert.match(description, /your own always-on machine/);
  assert.match(description, /exits non-zero is a result/);
  // The model is told which kind of home it has (journal 215).
  assert.match(description, /scratch directory held in memory/);
  assert.doesNotMatch(description, /stays across restarts/);
  const withHome = runtimeContext(
    { shell: true, shellHome: true },
    null,
    undefined,
    undefined,
    true,
  ).tools.find((t) => t.name === "shell")!.description;
  assert.match(withHome, /stays across restarts and releases/);
  assert.doesNotMatch(withHome, /scratch directory held in memory/);
  assert.match(withHome, /exits non-zero is a result/);
  assert.equal(new ShellTool().persistent, false);
  assert.equal(new ShellTool("/home/chief", true).persistent, true);
  assert.throws(() =>
    action.parse({ operation: "shell", command: "true", timeoutSeconds: 601 }),
  );
  assert.throws(() => action.parse({ operation: "shell", command: "" }));
});

test("in a turn, the model runs a command, reads a failing exit code as a result and carries on", async () => {
  const s = await shell();
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  const call = (name: string, args: unknown) => ({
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
  const seen: any[] = [];
  let n = 0;
  const model: ModelAdapter = {
    generate: async (input) => {
      n++;
      if (n > 1)
        seen.push(
          JSON.parse(
            String(input.messages.findLast((m) => m.role === "tool")?.content),
          ),
        );
      if (n === 1)
        return call("shell", { command: 'echo \'{"status":"Landed"}\'' });
      if (n === 2) return call("shell", { command: "ls /no/such/place" });
      return {
        message: { role: "assistant" as const, content: "It has landed." },
      };
    },
  };
  const tools = new JobTools(
    db,
    { call: async () => ({}) },
    // gmail … google, then the shell.
    ...(Array(24).fill(undefined) as []),
    s.tool,
  );
  const assistant = new Assistant(db, new CustomAgent(model), tools, {
    web: true,
    delegation: false,
    shell: true,
  });
  try {
    assert.equal(
      await assistant.respond("owner", "has it landed?"),
      "It has landed.",
    );
    assert.equal(seen[0].result.exitCode, 0);
    assert.equal(seen[0].result.stdout, '{"status":"Landed"}\n');
    // A failing command is a successful tool call with a non-zero exit code.
    assert.notEqual(seen[1].result.exitCode, 0);
    assert.match(seen[1].result.stderr, /No such file or directory/);
    assert.deepEqual(
      (
        await db.query(
          "SELECT operation,state,is_write FROM runtime_calls ORDER BY started_at,id",
        )
      ).rows,
      [
        { operation: "shell", state: "success", is_write: false },
        { operation: "shell", state: "success", is_write: false },
      ],
    );
  } finally {
    await pg.close();
    await s.close();
  }
});
