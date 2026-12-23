import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migratedPGlite } from "./helpers/pglite.js";
import type { Database } from "../src/db.js";
import { Assistant } from "../src/agent.js";
import { CustomAgent } from "../src/custom-agent.js";
import type { ModelAdapter } from "../src/model.js";
import { JobTools } from "../src/tools.js";
import { action } from "../src/protocol.js";
import { runtimeContext } from "../src/runtime.js";
import {
  externalWrites,
  machineWrites,
  readOperations,
} from "../src/execution.js";
import { NEVER_GRANTED } from "../src/plugins.js";
import { projectObservation } from "../src/observations.js";
import {
  READ_CHARS,
  READ_LINES,
  TEXT_FILE_MAX,
  editText,
  homePath,
  readText,
  writeText,
} from "../src/home-files.js";
import {
  DEFAULT_IGNORE,
  HISTORY_FILE_MAX,
  HomeHistory,
  STALE_LOCK_MS,
  historySubject,
} from "../src/home-history.js";
import {
  SHELL_HEAD_CHARS,
  SHELL_TAIL_CHARS,
  ShellTool,
  shellEnvironment,
} from "../src/shell-tool.js";
import {
  clearSecretValues,
  registerSecretValues,
} from "../src/secret-values.js";
import { ToolValidationError } from "../src/tool-errors.js";

// The real path: on macOS the temporary directory is reached through a symlink.
const temp = () => realpathSync(mkdtempSync(join(tmpdir(), "chief-home-")));
const remove = (home: string) => rmSync(home, { recursive: true, force: true });
const git = (home: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd: home,
    env: shellEnvironment(home),
    encoding: "utf8",
  });

test("a path is absolute, or relative to the home with or without ~/", () => {
  assert.equal(homePath("/home/chief", "notes/a.md"), "/home/chief/notes/a.md");
  assert.equal(
    homePath("/home/chief", "~/notes/a.md"),
    "/home/chief/notes/a.md",
  );
  assert.equal(homePath("/home/chief", "/etc/hosts"), "/etc/hosts");
  assert.equal(homePath("/home/chief", "~"), "/home/chief");
  assert.equal(homePath("/home/chief", "a/../b"), "/home/chief/b");
});

test("file_read returns a text file by line, in windows that join back to the file", () => {
  const home = temp();
  try {
    writeFileSync(join(home, "small.txt"), "one\ntwo\nthree\n");
    assert.deepEqual(readText(home, { path: "small.txt" }), {
      path: join(home, "small.txt"),
      startLine: 1,
      endLine: 3,
      totalLines: 3,
      bytes: 14,
      text: "one\ntwo\nthree",
    });
    // offset and limit choose the lines; nextOffset is where to go on.
    assert.deepEqual(
      readText(home, { path: "~/small.txt", offset: 2, limit: 1 }),
      {
        path: join(home, "small.txt"),
        startLine: 2,
        endLine: 2,
        totalLines: 3,
        bytes: 14,
        text: "two",
        nextOffset: 3,
      },
    );
    // No final line break: the last line is still a line.
    writeFileSync(join(home, "open.txt"), "a\nb");
    assert.equal(readText(home, { path: "open.txt" }).totalLines, 2);
    // An empty file is a result, not a refusal.
    writeFileSync(join(home, "empty.txt"), "");
    const empty = readText(home, { path: "empty.txt" });
    assert.deepEqual(
      [empty.text, empty.startLine, empty.endLine, empty.totalLines],
      ["", 1, 0, 0],
    );
    // A long file: at most READ_LINES lines a call, then the rest.
    const many = Array.from(
      { length: READ_LINES + 500 },
      (_, i) => `line ${i}`,
    );
    writeFileSync(join(home, "many.txt"), many.join("\n") + "\n");
    const first = readText(home, { path: "many.txt" });
    assert.equal(first.endLine, READ_LINES);
    assert.equal(first.nextOffset, READ_LINES + 1);
    const second = readText(home, {
      path: "many.txt",
      offset: first.nextOffset,
    });
    assert.equal(second.nextOffset, undefined);
    assert.equal(first.text + "\n" + second.text, many.join("\n"));
    // Wide lines: a window holds at most READ_CHARS as serialised, and every window passes
    // the model's projection whole.
    const wide = Array.from(
      { length: 300 },
      (_, i) => `${i}: ${'say "hi"\t'.repeat(60)}`,
    );
    writeFileSync(join(home, "wide.txt"), wide.join("\n"));
    const windows: string[] = [];
    for (let offset: number | undefined = 1; offset;) {
      const part = readText(home, { path: "wide.txt", offset });
      assert.ok(JSON.stringify(part.text).length <= READ_CHARS + 2);
      const seen = projectObservation("file_read", part, "id").result;
      assert.equal(seen.text, part.text);
      assert.equal(seen.truncated, undefined);
      windows.push(part.text);
      offset = part.nextOffset;
    }
    assert.ok(windows.length > 2);
    assert.equal(windows.join("\n"), wide.join("\n"));
  } finally {
    remove(home);
  }
});

test("file_read shows the start of a line longer than a window and says where the rest is", () => {
  const home = temp();
  try {
    writeFileSync(join(home, "min.json"), `${"x".repeat(120_000)}\nnext\n`);
    const first = readText(home, { path: "min.json" });
    assert.equal(first.endLine, 1);
    assert.ok(first.text.length <= READ_CHARS);
    assert.ok(first.text.length > READ_CHARS / 2);
    assert.match(first.notice!, /Line 1 has 120000 characters/);
    assert.equal(first.nextOffset, 2);
    assert.equal(readText(home, { path: "min.json", offset: 2 }).text, "next");
  } finally {
    remove(home);
  }
});

test("file_read refuses what is not a text file to read, and says what to use", () => {
  const home = temp();
  try {
    const refused = (path: string, pattern: RegExp, offset?: number) =>
      assert.throws(
        () => readText(home, { path, offset }),
        (error) =>
          error instanceof ToolValidationError && pattern.test(error.message),
      );
    refused("nothing.txt", /No file at .*nothing\.txt/);
    mkdirSync(join(home, "folder"));
    refused("folder", /is a directory; list it with the shell/);
    writeFileSync(
      join(home, "image.png"),
      Buffer.from([137, 80, 78, 71, 0, 1]),
    );
    refused("image.png", /is not a text file/);
    writeFileSync(join(home, "big.log"), "x");
    truncateSync(join(home, "big.log"), TEXT_FILE_MAX + 1);
    refused("big.log", /more than the 20 MiB.*head, tail, sed -n, grep/);
    writeFileSync(join(home, "two.txt"), "a\nb\n");
    refused("two.txt", /offset 3 is past the end: .* has 2 lines/, 3);
  } finally {
    remove(home);
  }
});

test("file_read removes the host's own secrets from the text it returns", () => {
  const home = temp();
  try {
    registerSecretValues({ SOME_API_KEY: "s3cr3t-value-123456" });
    writeFileSync(join(home, "env.txt"), "key=s3cr3t-value-123456\nplain\n");
    const text = readText(home, { path: "env.txt" }).text;
    assert.doesNotMatch(text, /s3cr3t-value-123456/);
    assert.match(text, /plain/);
  } finally {
    clearSecretValues();
    remove(home);
  }
});

test("file_write creates a file with its folders, and replaces an existing one", () => {
  const home = temp();
  try {
    assert.deepEqual(
      writeText(home, { path: "scripts/check/run.sh", content: "echo hi\n" }),
      { path: join(home, "scripts/check/run.sh"), bytes: 8, created: true },
    );
    assert.equal(
      readFileSync(join(home, "scripts/check/run.sh"), "utf8"),
      "echo hi\n",
    );
    assert.deepEqual(
      writeText(home, { path: "~/scripts/check/run.sh", content: "é" }),
      { path: join(home, "scripts/check/run.sh"), bytes: 2, created: false },
    );
    // An empty file can be made.
    assert.equal(writeText(home, { path: "flag", content: "" }).bytes, 0);
    assert.equal(readFileSync(join(home, "flag"), "utf8"), "");
    assert.throws(
      () => writeText(home, { path: "scripts", content: "x" }),
      (error) =>
        error instanceof ToolValidationError &&
        /is a directory/.test(error.message),
    );
    // A path that cannot be written is a stated refusal, not an unexplained failure.
    assert.throws(
      () => writeText(home, { path: "flag/under-a-file.txt", content: "x" }),
      (error) =>
        error instanceof ToolValidationError &&
        /Could not write .*under-a-file\.txt: E/.test(error.message),
    );
  } finally {
    remove(home);
  }
});

test("file_edit replaces an exact piece of text once, or everywhere when asked", () => {
  const home = temp();
  try {
    const path = join(home, "config.ini");
    writeFileSync(path, "name = old\nmode = old\n# end\n");
    const refused = (input: object, pattern: RegExp) =>
      assert.throws(
        () => editText(home, { path: "config.ini", ...input } as any),
        (error) =>
          error instanceof ToolValidationError && pattern.test(error.message),
      );
    refused({ oldText: "absent", newText: "x" }, /was not found.*exactly/);
    refused({ oldText: "old", newText: "new" }, /occurs 2 times.*replaceAll/);
    refused({ oldText: "old", newText: "old" }, /are the same/);
    // A refusal changes nothing.
    assert.equal(readFileSync(path, "utf8"), "name = old\nmode = old\n# end\n");
    assert.deepEqual(
      editText(home, {
        path: "config.ini",
        oldText: "name = old",
        newText: "name = new",
      }),
      { path, replacements: 1, bytes: 28 },
    );
    assert.equal(
      editText(home, {
        path: "config.ini",
        oldText: "old",
        newText: "$& and $1",
        replaceAll: true,
      }).replacements,
      1,
    );
    // The new text is taken as it is: no replacement patterns.
    assert.equal(
      readFileSync(path, "utf8"),
      "name = new\nmode = $& and $1\n# end\n",
    );
    writeFileSync(path, "a b a b a\n");
    assert.equal(
      editText(home, {
        path: "config.ini",
        oldText: "a",
        newText: "c",
        replaceAll: true,
      }).replacements,
      3,
    );
    // An empty newText removes the text.
    editText(home, {
      path: "config.ini",
      oldText: " b",
      newText: "",
      replaceAll: true,
    });
    assert.equal(readFileSync(path, "utf8"), "c c c\n");
    assert.throws(
      () => editText(home, { path: "none.ini", oldText: "a", newText: "b" }),
      /No file at/,
    );
    // Text that is not UTF-8 (a bank's CSV in Latin-1) can be read, and is never written
    // back: the write would replace every such character in the file.
    const latin = Buffer.from("name;caf\xe9\nrow;na\xefve\n", "latin1");
    writeFileSync(join(home, "bank.csv"), latin);
    assert.match(readText(home, { path: "bank.csv" }).text, /^name;caf\ufffd/);
    assert.throws(
      () => editText(home, { path: "bank.csv", oldText: "row", newText: "r" }),
      (error) =>
        error instanceof ToolValidationError &&
        /is not UTF-8 text.*iconv/.test(error.message),
    );
    assert.deepEqual(readFileSync(join(home, "bank.csv")), latin);
    // A byte order mark at the start of a file stays there.
    writeFileSync(join(home, "bom.csv"), "\ufeffa,b\r\n1,2\r\n");
    editText(home, { path: "bom.csv", oldText: "1,2", newText: "3,4" });
    assert.equal(
      readFileSync(join(home, "bom.csv"), "utf8"),
      "\ufeffa,b\r\n3,4\r\n",
    );
    // Windows line endings are named when they may be why the text did not match.
    assert.throws(
      () =>
        editText(home, { path: "bom.csv", oldText: "a,b\n3", newText: "x" }),
      /Windows line endings/,
    );
  } finally {
    remove(home);
  }
});

test("the home's history commits what changed, and a change can be undone from it", async () => {
  const home = temp();
  try {
    const history = new HomeHistory(home, shellEnvironment(home));
    writeFileSync(join(home, "notes.md"), "first\n");
    const first = await history.snapshot("file_write: notes.md");
    assert.match(first!, /^[a-f0-9]{7,}$/);
    // The host wrote the first .gitignore, and it is in the history with the file.
    assert.equal(
      readFileSync(join(home, ".gitignore"), "utf8"),
      DEFAULT_IGNORE,
    );
    assert.deepEqual(git(home, "ls-files").trim().split("\n").sort(), [
      ".gitignore",
      "notes.md",
    ]);
    assert.equal(
      git(home, "log", "--format=%an <%ae> %s").trim(),
      "Chief <chief@localhost> file_write: notes.md",
    );
    // Nothing changed: no commit, and a file rewritten with the same content is no change.
    assert.equal(await history.snapshot("shell: ls"), undefined);
    writeFileSync(join(home, "notes.md"), "first\n");
    assert.equal(await history.snapshot("shell: touch"), undefined);
    // A change, then the undo Chief has: the earlier version from the earlier commit.
    writeFileSync(join(home, "notes.md"), "second\n");
    const second = await history.snapshot("file_edit: notes.md");
    assert.notEqual(second, first);
    git(home, "checkout", first!, "--", "notes.md");
    assert.equal(readFileSync(join(home, "notes.md"), "utf8"), "first\n");
    // A removed file is recorded as removed, and is still in the earlier commit.
    rmSync(join(home, "notes.md"));
    assert.ok(await history.snapshot("shell: rm notes.md"));
    assert.deepEqual(git(home, "ls-files").trim().split("\n"), [".gitignore"]);
    assert.equal(git(home, "show", `${second}:notes.md`), "second\n");
    // Chief's own .gitignore is kept, not replaced; it gains only the secrets line (journal 244).
    writeFileSync(join(home, ".gitignore"), "/private/\n");
    mkdirSync(join(home, "private"));
    writeFileSync(join(home, "private/x"), "x");
    await new HomeHistory(home, shellEnvironment(home)).snapshot("shell: edit");
    assert.equal(
      readFileSync(join(home, ".gitignore"), "utf8"),
      "/private/\n# Keys the owner set with /secret.\n/.secrets/\n",
    );
    assert.deepEqual(git(home, "ls-files").trim().split("\n"), [".gitignore"]);
  } finally {
    remove(home);
  }
});

test("history leaves out what the ignore file lists, large files and other repositories", async () => {
  const home = temp();
  try {
    const history = new HomeHistory(home, shellEnvironment(home));
    for (const folder of [
      "files",
      "inbox",
      ".outputs",
      ".local/lib",
      "app/node_modules/x",
      "work",
    ])
      mkdirSync(join(home, folder), { recursive: true });
    writeFileSync(join(home, "files/report.pdf"), "pdf");
    writeFileSync(join(home, "inbox/photo.jpg"), "jpg");
    writeFileSync(join(home, ".outputs/ab.out"), "out");
    writeFileSync(join(home, ".local/lib/package.py"), "code");
    writeFileSync(join(home, "app/node_modules/x/index.js"), "code");
    writeFileSync(join(home, "app/main.js"), "code");
    // A downloaded program beside a script: the script is recorded, the program is not.
    writeFileSync(join(home, "work/tool.bin"), "x");
    truncateSync(join(home, "work/tool.bin"), HISTORY_FILE_MAX + 1);
    writeFileSync(join(home, "work/at-the-limit.dat"), "x");
    truncateSync(join(home, "work/at-the-limit.dat"), HISTORY_FILE_MAX);
    // Names are taken as they are, whatever characters they hold.
    const odd = [
      "work/a*b [x].txt",
      "work/-dash",
      "work/sp ace.md",
      "work/ünï.txt",
    ];
    for (const name of odd) writeFileSync(join(home, name), "text");
    // A repository Chief cloned has its own history, with or without a commit in it.
    mkdirSync(join(home, "src/cloned"), { recursive: true });
    git(join(home, "src/cloned"), "init", "-q");
    writeFileSync(join(home, "src/cloned/readme"), "theirs");
    assert.ok(await history.snapshot("shell: set up"));
    assert.deepEqual(
      git(home, "-c", "core.quotepath=off", "ls-files")
        .trim()
        .split("\n")
        .sort(),
      [".gitignore", "app/main.js", "work/at-the-limit.dat", ...odd].sort(),
    );
    // What was left out is still on the disk, and stays out on the next snapshot.
    assert.ok(existsSync(join(home, "work/tool.bin")));
    assert.equal(await history.snapshot("shell: again"), undefined);
  } finally {
    remove(home);
  }
});

test("snapshots run one at a time, and a failure is never thrown", async () => {
  const home = temp();
  try {
    const history = new HomeHistory(home, shellEnvironment(home));
    // Three turns writing at once: each snapshot commits what it finds, none collides.
    const made = await Promise.all(
      [1, 2, 3].map((n) => {
        writeFileSync(join(home, `turn-${n}.txt`), String(n));
        return history.snapshot(`file_write: turn-${n}.txt`);
      }),
    );
    assert.equal(made.filter(Boolean).length, 1);
    assert.equal(git(home, "ls-files").trim().split("\n").length, 4);
    assert.equal(git(home, "status", "--porcelain").trim(), "");
    // A lock another git holds now refuses the snapshot, which is not thrown; the change
    // is recorded by the next one.
    const lock = join(home, ".git/index.lock");
    writeFileSync(join(home, "later.txt"), "x");
    writeFileSync(lock, "");
    assert.equal(await history.snapshot("shell: while locked"), undefined);
    assert.ok(existsSync(lock));
    // A lock left by a git that was stopped mid-write (a restart) is removed once it is old.
    const old = new Date(Date.now() - STALE_LOCK_MS - 1000);
    utimesSync(lock, old, old);
    assert.ok(await history.snapshot("shell: after a restart"));
    assert.equal(existsSync(lock), false);
    assert.equal(git(home, "status", "--porcelain").trim(), "");
    // A new file that vanishes while the snapshot runs (a job's temporary file) is left
    // out, and what else changed is still committed.
    writeFileSync(join(home, "kept.txt"), "x");
    writeFileSync(join(home, "job.tmp"), "x");
    const real = (history as any).git.bind(history);
    (history as any).git = async (args: string[], input?: string) => {
      const out = await real(args, input);
      if (args.includes("--others")) rmSync(join(home, "job.tmp"));
      return out;
    };
    assert.ok(await history.snapshot("shell: a job finished meanwhile"));
    (history as any).git = real;
    assert.ok(git(home, "ls-files").includes("kept.txt"));
    assert.ok(!git(home, "ls-files").includes("job.tmp"));
    // Without git on the machine a snapshot is simply not made.
    const none = new HomeHistory(home, { PATH: "/nonexistent" });
    assert.equal(await none.snapshot("shell: x"), undefined);
    assert.equal(await none.snapshot("shell: y"), undefined);
    // A subject is one line, without the host's secrets.
    registerSecretValues({ SOME_API_KEY: "s3cr3t-value-123456" });
    assert.equal(
      historySubject("shell", "  curl -H 'x: s3cr3t-value-123456' u\necho two"),
      "shell: curl -H 'x: [REDACTED_CREDENTIAL]' u",
    );
    assert.ok(historySubject("shell", "x".repeat(500)).length <= 127);
  } finally {
    clearSecretValues();
    remove(home);
  }
});

test("a command's changes are committed in a home that lasts, and never in the scratch home", async () => {
  const home = temp();
  const scratch = temp();
  try {
    const shell = new ShellTool(home, true);
    await shell.run({ command: "mkdir -p bin && echo 'echo hi' > bin/hi.sh" });
    assert.equal(
      git(home, "log", "--format=%s").trim(),
      "shell: mkdir -p bin && echo 'echo hi' > bin/hi.sh",
    );
    assert.deepEqual(git(home, "ls-files").trim().split("\n").sort(), [
      ".gitignore",
      "bin/hi.sh",
    ]);
    // A command that fails still has its changes recorded; one that changes nothing adds none.
    const failed = await shell.run({
      command: "echo more >> bin/hi.sh; exit 3",
    });
    assert.equal(failed.exitCode, 3);
    await shell.run({ command: "ls" });
    assert.equal(git(home, "log", "--format=%s").trim().split("\n").length, 2);
    // Chief undoes a change with git itself, and that is recorded as a change too.
    await shell.run({ command: "git checkout HEAD~1 -- bin/hi.sh" });
    assert.equal(readFileSync(join(home, "bin/hi.sh"), "utf8"), "echo hi\n");
    assert.equal(git(home, "log", "--format=%s").trim().split("\n").length, 3);
    assert.equal(git(home, "status", "--porcelain").trim(), "");
    // A job the command left in the background outlives a slow snapshot: the command's
    // timeout no longer applies once the command has ended.
    const take = shell.history!.snapshot.bind(shell.history);
    (shell.history as any).snapshot = async (subject: string) => {
      await new Promise((done) => setTimeout(done, 1500));
      return take(subject);
    };
    const quick = await shell.run({
      command: "(sleep 2; echo done > background.txt) > /dev/null 2>&1 &",
      timeoutSeconds: 1,
    });
    assert.equal(quick.timedOut, false);
    await new Promise((done) => setTimeout(done, 1200));
    assert.equal(readFileSync(join(home, "background.txt"), "utf8"), "done\n");
    const plain = new ShellTool(scratch);
    assert.equal(plain.history, undefined);
    await plain.run({ command: "echo x > file" });
    assert.equal(existsSync(join(scratch, ".git")), false);
  } finally {
    remove(home);
    remove(scratch);
  }
});

test("a long shell output reaches the model with its end and the file that holds the rest", () => {
  // Each stream at the most the shell shows, in text that doubles when serialised.
  const stream = (file: string) =>
    '"\n'.repeat(SHELL_HEAD_CHARS / 2) +
    `\n[... 5000 characters not shown; the whole output is in ${file} ...]\n` +
    '"\n'.repeat(SHELL_TAIL_CHARS / 2 - 3) +
    "\nEND\n";
  const result = {
    exitCode: 0,
    timedOut: false,
    durationMs: 12,
    cwd: "/home/chief",
    stdout: stream("/home/chief/.outputs/ab.out"),
    stderr: stream("/home/chief/.outputs/ab.err"),
    stdoutFile: "/home/chief/.outputs/ab.out",
    stdoutBytes: 21000,
    stderrFile: "/home/chief/.outputs/ab.err",
    stderrBytes: 21000,
  };
  assert.deepEqual(projectObservation("shell", result, "id").result, result);
  // Under the default limits the same result is an excerpt without its end or the files.
  const cut = projectObservation("memory_read", result, "id").result;
  assert.equal(cut.truncated, true);
  assert.equal(cut.stdoutFile, undefined);
});

test("the file tools are core tools offered with the shell, outside the write lock, and never granted to a plugin agent", () => {
  const tools = (availability: Record<string, boolean>) =>
    runtimeContext(availability, null, undefined, undefined, true).tools;
  const names = (availability: Record<string, boolean>) =>
    tools(availability)
      .map((t) => t.name)
      .filter((n) => ["file_read", "file_write", "file_edit"].includes(n))
      .sort();
  assert.deepEqual(names({ web: true, shell: true }), [
    "file_edit",
    "file_read",
    "file_write",
  ]);
  assert.deepEqual(names({ web: true }), []);
  for (const op of ["file_read", "file_write", "file_edit"]) {
    assert.ok(readOperations.has(op), op);
    assert.ok(!externalWrites.has(op), op);
    assert.ok(NEVER_GRANTED.has(op), op);
  }
  assert.deepEqual([...machineWrites].sort(), [
    "file_edit",
    "file_write",
    "shell",
  ]);
  const described = (availability: Record<string, boolean>, name: string) =>
    tools(availability).find((t) => t.name === name)!.description;
  // The model is told about the history only where there is one.
  for (const name of ["file_write", "file_edit", "shell"]) {
    assert.match(
      described({ shell: true, shellHome: true }, name),
      /history|git repository/,
    );
    assert.doesNotMatch(
      described({ shell: true }, name),
      /history|git repository/,
    );
  }
  assert.match(described({ shell: true }, "file_read"), /nextOffset/);
  assert.match(
    described({ shell: true, shellHome: true }, "shell"),
    /git checkout <commit> -- <path>/,
  );
  action.parse({ operation: "file_read", path: "a", offset: 1, limit: 2000 });
  action.parse({ operation: "file_write", path: "a", content: "" });
  action.parse({
    operation: "file_edit",
    path: "a",
    oldText: "x",
    newText: "",
  });
  assert.throws(() => action.parse({ operation: "file_read", path: "" }));
  assert.throws(() =>
    action.parse({ operation: "file_read", path: "a", offset: 0 }),
  );
  assert.throws(() =>
    action.parse({ operation: "file_read", path: "a", limit: 2001 }),
  );
  assert.throws(() =>
    action.parse({
      operation: "file_edit",
      path: "a",
      oldText: "",
      newText: "x",
    }),
  );
});

test("in a turn, the model writes a file, edits it, reads it back and learns why an edit was refused", async () => {
  const home = temp();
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
  const steps = [
    call("file_write", { path: "watch/flight.py", content: "GATE = 'A1'\n" }),
    call("file_edit", {
      path: "watch/flight.py",
      oldText: "B7",
      newText: "C3",
    }),
    call("file_edit", {
      path: "watch/flight.py",
      oldText: "A1",
      newText: "C3",
    }),
    call("file_read", { path: "~/watch/flight.py" }),
  ];
  const seen: any[] = [];
  let n = 0;
  const model: ModelAdapter = {
    generate: async (input) => {
      if (n)
        seen.push(
          JSON.parse(
            String(input.messages.findLast((m) => m.role === "tool")?.content),
          ),
        );
      return (
        steps[n++] ?? {
          message: { role: "assistant" as const, content: "Saved." },
        }
      );
    },
  };
  const tools = new JobTools(
    db,
    { call: async () => ({}) },
    // gmail … google, then the shell.
    ...(Array(24).fill(undefined) as []),
    new ShellTool(home, true),
  );
  const assistant = new Assistant(db, new CustomAgent(model), tools, {
    web: true,
    delegation: false,
    shell: true,
    shellHome: true,
  });
  try {
    assert.equal(await assistant.respond("owner", "save the script"), "Saved.");
    const path = join(home, "watch/flight.py");
    assert.equal(seen[0].result.path, path);
    assert.equal(seen[0].result.created, true);
    assert.match(seen[0].result.commit, /^[a-f0-9]{7,}$/);
    // The refusal reaches the model with its reason.
    assert.match(seen[1].error.message, /oldText was not found/);
    assert.equal(seen[2].result.replacements, 1);
    assert.notEqual(seen[2].result.commit, seen[0].result.commit);
    assert.equal(seen[3].result.text, "GATE = 'C3'");
    assert.equal(readFileSync(path, "utf8"), "GATE = 'C3'\n");
    assert.deepEqual(git(home, "log", "--format=%s").trim().split("\n"), [
      `file_edit: ${path}`,
      `file_write: ${path}`,
    ]);
    assert.deepEqual(
      (
        await db.query(
          "SELECT operation,state,is_write FROM runtime_calls ORDER BY started_at,id",
        )
      ).rows,
      [
        { operation: "file_write", state: "success", is_write: false },
        { operation: "file_edit", state: "failed", is_write: false },
        { operation: "file_edit", state: "success", is_write: false },
        { operation: "file_read", state: "success", is_write: false },
      ],
    );
  } finally {
    await pg.close();
    remove(home);
  }
});
