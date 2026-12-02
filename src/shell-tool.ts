// The coordinator's shell (docs/shell.md, journal 213): a command run with bash on the
// machine Chief runs on. The owner's direction of 30 November 2026 is that Chief owns its
// always-on machine and can run anything there, so nothing here restricts the command or
// the network. What this module does is practical: it keeps the host's secrets out of the
// child's environment and out of the returned text, returns a failed command as a result,
// and keeps a long output readable.

import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, type WriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { isSecretName, redactSecretValues } from "./secret-values.js";
import { ToolValidationError } from "./tool-errors.js";
import { scrubTrace } from "./trace-scrub.js";

/** Characters of each stream returned in the result: the start and the end of the output. */
export const SHELL_HEAD_CHARS = 12000;
export const SHELL_TAIL_CHARS = 4000;
export const SHELL_DEFAULT_TIMEOUT_S = 120;

export type ShellInput = {
  command: string;
  cwd?: string;
  timeoutSeconds?: number;
};

export type ShellResult = {
  exitCode: number | null;
  /** Set when the command was ended by a signal, including this tool's own timeout. */
  signal?: string;
  timedOut: boolean;
  durationMs: number;
  cwd: string;
  stdout: string;
  stderr: string;
  /** Present when a stream was longer than what is shown: where all of it is, and its length. */
  stdoutFile?: string;
  stdoutChars?: number;
  stderrFile?: string;
  stderrChars?: number;
  notice?: string;
};

/** One stream: everything goes to a file, and its start and end are kept for the result. */
class Capture {
  head = "";
  tail = "";
  total = 0;
  private file: WriteStream;
  constructor(readonly path: string) {
    this.file = createWriteStream(path);
  }
  add(chunk: string) {
    this.total += chunk.length;
    this.file.write(chunk);
    if (this.head.length < SHELL_HEAD_CHARS) {
      const room = SHELL_HEAD_CHARS - this.head.length;
      this.head += chunk.slice(0, room);
      chunk = chunk.slice(room);
    }
    if (chunk) this.tail = (this.tail + chunk).slice(-SHELL_TAIL_CHARS);
  }
  get truncated() {
    return this.total > this.head.length + this.tail.length;
  }
  /** What the model is shown, with the host's secrets and credential shapes removed. */
  shown() {
    const clean = (text: string) =>
      scrubTrace(redactSecretValues(text)) as string;
    if (!this.truncated) return clean(this.head + this.tail);
    const omitted = this.total - this.head.length - this.tail.length;
    return (
      clean(this.head) +
      `\n[... ${omitted} characters not shown; the whole output is in ${this.path} ...]\n` +
      clean(this.tail)
    );
  }
  close() {
    return new Promise<void>((done) => this.file.end(done));
  }
}

/** The environment a command gets: the gateway's own, without anything named as a secret. */
export function shellEnvironment(
  home: string,
  env: Record<string, string | undefined> = process.env,
) {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env))
    if (value !== undefined && !isSecretName(name)) out[name] = value;
  return { ...out, HOME: home, CHIEF_SHELL: "1" };
}

export class ShellTool {
  /** The command's home and default working directory. */
  readonly home: string;
  constructor(home = join(tmpdir(), "chief")) {
    this.home = home;
  }
  /** Whether bash can be started here. */
  supported() {
    return spawnSync("bash", ["-c", "true"]).status === 0;
  }
  async run(input: ShellInput, signal?: AbortSignal): Promise<ShellResult> {
    await mkdir(join(this.home, ".outputs"), { recursive: true });
    const cwd = input.cwd
      ? isAbsolute(input.cwd)
        ? input.cwd
        : resolve(this.home, input.cwd)
      : this.home;
    if (!(await stat(cwd).catch(() => undefined))?.isDirectory())
      throw new ToolValidationError(
        `The working directory ${cwd} does not exist; create it first or omit cwd`,
      );
    const id = randomUUID().slice(0, 8);
    const out = new Capture(join(this.home, ".outputs", `${id}.out`));
    const err = new Capture(join(this.home, ".outputs", `${id}.err`));
    const timeoutMs = (input.timeoutSeconds ?? SHELL_DEFAULT_TIMEOUT_S) * 1000;
    const started = Date.now();
    // Its own process group, so a timeout or a cancelled turn ends everything it started.
    const child = spawn("bash", ["-lc", input.command], {
      cwd,
      env: shellEnvironment(this.home),
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => out.add(chunk));
    child.stderr.on("data", (chunk: string) => err.add(chunk));
    let timedOut = false;
    const stop = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    signal?.addEventListener("abort", stop, { once: true });
    try {
      const ended = await new Promise<{
        code: number | null;
        signal: string | null;
      }>((done, fail) => {
        child.on("error", fail);
        // "exit", not "close": a process the command left running in the background keeps
        // the pipes open, and the command itself has finished.
        child.on("exit", (code, sig) => {
          const finish = () => done({ code, signal: sig });
          child.on("close", finish);
          setTimeout(finish, 250);
        });
      });
      await Promise.all([out.close(), err.close()]);
      const result: ShellResult = {
        exitCode: ended.code,
        ...(ended.signal ? { signal: ended.signal } : {}),
        timedOut,
        durationMs: Date.now() - started,
        cwd,
        stdout: out.shown(),
        stderr: err.shown(),
        ...(out.truncated
          ? { stdoutFile: out.path, stdoutChars: out.total }
          : {}),
        ...(err.truncated
          ? { stderrFile: err.path, stderrChars: err.total }
          : {}),
        ...(timedOut
          ? {
              notice: `Stopped after ${timeoutMs / 1000} s. Set timeoutSeconds for longer work, or start it in the background and check on it.`,
            }
          : {}),
      };
      // A short output needs no file.
      if (!out.truncated) await rm(out.path, { force: true });
      if (!err.truncated) await rm(err.path, { force: true });
      return result;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    }
  }
}
