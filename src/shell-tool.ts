// The coordinator's shell (docs/shell.md, journal 213): a command run with bash on the
// machine Chief runs on. The owner's direction of 30 November 2026 is that Chief owns its
// always-on machine and can run anything there, so nothing here restricts the command or
// the network. What this module does is practical: it keeps the host's secrets out of the
// child's environment and out of the returned text, returns a failed command as a result,
// keeps a long output readable, and makes sure a command's output cannot take the gateway
// down with it.

import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, type WriteStream } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { HomeHistory, historySubject } from "./home-history.js";
import { isSecretName, redactSecretValues } from "./secret-values.js";
import { ToolValidationError } from "./tool-errors.js";
import { scrubTrace } from "./trace-scrub.js";

/** Characters of each stream returned in the result: the start and the end of the output. */
export const SHELL_HEAD_CHARS = 12000;
export const SHELL_TAIL_CHARS = 4000;
export const SHELL_DEFAULT_TIMEOUT_S = 120;
/**
 * Bytes of each stream this tool saves to its file. A runaway output saved whole would take
 * what the gateway and Postgres share with it: memory when the home is the scratch directory
 * (the gateway's /tmp is a tmpfs of half the host's RAM, 954 MB on 2 December 2026), the
 * host's one disk when the home is the persistent volume. A command that needs more than
 * this kept redirects its own output to a file.
 */
export const SHELL_SAVED_BYTES = 20 * 1024 * 1024;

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
  /** Present when a stream was longer than what is shown: where it was saved, and its size. */
  stdoutFile?: string;
  stdoutBytes?: number;
  stderrFile?: string;
  stderrBytes?: number;
  notice?: string;
};

/**
 * One stream. Its bytes go to a file as they arrive, up to SHELL_SAVED_BYTES, and the
 * start and end of its text are kept for the result. A failure to write the file (a full
 * disk, say) is recorded and never thrown: an unhandled stream error would end the gateway
 * process (src/process-guard.ts).
 */
export class Capture {
  head = "";
  tail = "";
  /** Decoded characters seen, for the count of what is not shown. */
  chars = 0;
  bytes = 0;
  savedBytes = 0;
  /** Why the file stopped being written, when it did. */
  failed?: string;
  private open = true;
  private decoder = new StringDecoder("utf8");
  private file: WriteStream;
  constructor(readonly path: string) {
    this.file = createWriteStream(path);
    this.file.on("error", (error: NodeJS.ErrnoException) => {
      this.open = false;
      this.failed = error.code ?? "write failed";
    });
  }
  add(chunk: Buffer) {
    this.bytes += chunk.length;
    const room = SHELL_SAVED_BYTES - this.savedBytes;
    if (this.open && room > 0) {
      // The file gets the bytes as they are, so a binary output is saved exactly.
      const part = chunk.length <= room ? chunk : chunk.subarray(0, room);
      this.savedBytes += part.length;
      this.file.write(part);
    }
    let text = this.decoder.write(chunk);
    this.chars += text.length;
    if (this.head.length < SHELL_HEAD_CHARS) {
      const space = SHELL_HEAD_CHARS - this.head.length;
      this.head += text.slice(0, space);
      text = text.slice(space);
    }
    if (text) this.tail = (this.tail + text).slice(-SHELL_TAIL_CHARS);
  }
  /** Whether the result shows less than the stream held. */
  get truncated() {
    return this.chars > this.head.length + this.tail.length;
  }
  /** Whether the file holds every byte of the stream. */
  get savedWhole() {
    return !this.failed && this.savedBytes === this.bytes;
  }
  /** Where the rest is, in words, for the result. */
  private where() {
    if (this.failed)
      return `it could not be saved to a file (${this.failed}); run the command again with its output redirected to a file`;
    if (!this.savedWhole)
      return `the first ${this.savedBytes} of its ${this.bytes} bytes are in ${this.path}; redirect the command's output to a file to keep all of it`;
    return `the whole output is in ${this.path}`;
  }
  /** What the model is shown, with the host's secrets and credential shapes removed. */
  shown() {
    const clean = (text: string) =>
      scrubTrace(redactSecretValues(text)) as string;
    if (!this.truncated) return clean(this.head + this.tail);
    const omitted = this.chars - this.head.length - this.tail.length;
    return (
      clean(this.head) +
      `\n[... ${omitted} characters not shown; ${this.where()} ...]\n` +
      clean(this.tail)
    );
  }
  /** Ends the file. Later data is counted and shown but no longer written. */
  close() {
    if (!this.open) return Promise.resolve();
    this.open = false;
    return new Promise<void>((done) => {
      this.file.once("error", () => done());
      this.file.end(() => done());
    });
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
  return {
    ...out,
    HOME: home,
    // Where pip --user and a command's own tools put executables.
    PATH: `${home}/.local/bin:${home}/bin:${out.PATH ?? "/usr/local/bin:/usr/bin:/bin"}`,
    CHIEF_SHELL: "1",
  };
}

export class ShellTool {
  /** The command's home and default working directory. */
  readonly home: string;
  /**
   * Whether the home outlasts a restart. False for the scratch directory under the system
   * temporary directory; true for the volume Compose mounts at CHIEF_HOME (journal 215).
   */
  readonly persistent: boolean;
  /**
   * The home's history (src/home-history.ts), kept only for a home that lasts: the scratch
   * home is memory and is emptied on restart.
   */
  readonly history?: HomeHistory;
  /**
   * The tool bridge (src/tool-bridge.ts), set once it listens: what a command's environment
   * gains so that `chief tool` can call Chief's tools as the owner and run it belongs to.
   */
  bridge?: {
    grant(scope: { user: string; run: string }): Record<string, string>;
  };
  constructor(home = join(tmpdir(), "chief"), persistent = false) {
    this.home = home;
    this.persistent = persistent;
    if (persistent)
      this.history = new HomeHistory(home, shellEnvironment(home));
  }
  /** Whether bash can be started here. */
  supported() {
    return spawnSync("bash", ["-c", "true"]).status === 0;
  }
  /** Saved outputs older than an hour are removed: they occupy memory or the host's disk. */
  private async prune() {
    const directory = join(this.home, ".outputs");
    const cutoff = Date.now() - 3600_000;
    for (const name of await readdir(directory).catch(() => [])) {
      const path = join(directory, name);
      const info = await stat(path).catch(() => undefined);
      if (info && info.mtimeMs < cutoff)
        await rm(path, { force: true }).catch(() => {});
    }
  }
  /**
   * `scope` is whose command this is: the owner, and the run that tool calls the command
   * makes through the bridge are recorded under. Without it the command cannot call tools.
   */
  async run(
    input: ShellInput,
    signal?: AbortSignal,
    scope?: { user: string; run: string },
  ): Promise<ShellResult> {
    await mkdir(join(this.home, ".outputs"), { recursive: true });
    await this.prune();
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
    let timedOut = false;
    let timer: NodeJS.Timeout | undefined;
    let stop = () => {};
    let keep = false;
    try {
      // Not a login shell: /etc/profile would replace the PATH this process was given.
      // Its own process group, so a timeout or a cancelled turn ends everything it started.
      const child = spawn("bash", ["-c", input.command], {
        cwd,
        env: {
          ...shellEnvironment(this.home),
          ...(scope ? this.bridge?.grant(scope) : {}),
        },
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.on("data", (chunk: Buffer) => out.add(chunk));
      child.stderr.on("data", (chunk: Buffer) => err.add(chunk));
      // A read error on a pipe, during the call or after it, must not end the gateway: an
      // unhandled stream error does (src/process-guard.ts). The output simply stops there.
      for (const pipe of [child.stdout, child.stderr])
        pipe.on("error", () => {});
      stop = () => {
        try {
          if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch {
          // Already gone.
        }
      };
      timer = setTimeout(() => {
        timedOut = true;
        stop();
      }, timeoutMs);
      signal?.addEventListener("abort", stop, { once: true });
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
      // Whatever a background process prints from here on is not this call's output. The
      // pipes are kept open and drained, not closed: closing the read end would kill that
      // process with SIGPIPE the next time it printed.
      for (const pipe of [child.stdout, child.stderr]) {
        pipe.removeAllListeners("data");
        pipe.resume();
        // Not a reason to keep this process alive.
        (pipe as unknown as { unref?: () => void }).unref?.();
      }
      child.unref();
      await Promise.all([out.close(), err.close()]);
      const unsaved = [out, err].filter((c) => c.truncated && !c.savedWhole);
      const notices = [
        ...(timedOut
          ? [
              `Stopped after ${timeoutMs / 1000} s. Set timeoutSeconds for longer work, or start it in the background with its output redirected to a file (cmd > file 2>&1 &) and check on it.`,
            ]
          : []),
        ...(unsaved.length
          ? [
              "Not all of the output was saved; the text above says how much. Redirect a large output to a file in the command itself.",
            ]
          : []),
      ];
      keep = true;
      const result: ShellResult = {
        exitCode: ended.code,
        ...(ended.signal ? { signal: ended.signal } : {}),
        timedOut,
        durationMs: Date.now() - started,
        cwd,
        stdout: out.shown(),
        stderr: err.shown(),
        ...(out.truncated && !out.failed
          ? { stdoutFile: out.path, stdoutBytes: out.bytes }
          : {}),
        ...(err.truncated && !err.failed
          ? { stderrFile: err.path, stderrBytes: err.bytes }
          : {}),
        ...(notices.length ? { notice: notices.join(" ") } : {}),
      };
      // The command has ended: its timeout and the turn's cancel must not fire during the
      // snapshot, where they would kill a job the command left running in the background.
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      // Whatever the command changed in the home is committed, however it ended.
      await this.history?.snapshot(historySubject("shell", input.command));
      return result;
    } finally {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      // On any path, the files are closed; one is kept only when the result points to it.
      await Promise.all([out.close(), err.close()]);
      for (const capture of [out, err])
        if (!keep || !capture.truncated || capture.failed)
          await rm(capture.path, { force: true }).catch(() => {});
    }
  }
}
