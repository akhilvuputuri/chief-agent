// History for Chief's home (docs/shell.md, journal 224): the home directory is a git
// repository, and the host commits what changed after every shell command and file write.
// It is the undo for what Chief writes there: `git log`, `git diff` and
// `git checkout <commit> -- <path>` in the home, with the shell.
//
// What is recorded: every file git does not ignore, up to HISTORY_FILE_MAX each. The host
// writes a first ~/.gitignore (DEFAULT_IGNORE) and Chief may change it.
//
// A snapshot never fails or delays the call it follows by more than git takes: any error is
// logged and the call's own result is returned unchanged.

import { execFile } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { errorFields, opsLog } from "./ops-log.js";
import { redactSecretValues } from "./secret-values.js";
import { scrubTrace } from "./trace-scrub.js";

/**
 * The largest file recorded. Git keeps every version of a file for good, so a deleted file
 * that was once committed still occupies the disk, and this disk is shared with Postgres
 * (58 GB, 62% used on 3 December 2026). History is for what Chief writes (scripts, notes,
 * state), which is far smaller; a large downloaded program or dataset is not recorded.
 */
export const HISTORY_FILE_MAX = 5 * 1024 * 1024;

/**
 * How old git's index lock must be before a snapshot removes it. Git leaves the lock behind
 * when it is stopped mid-write, which a release does to the gateway several times a day,
 * and with the lock in place every later snapshot would be refused. A snapshot's own git
 * calls are stopped after a minute, so a lock this old belongs to no running snapshot.
 */
export const STALE_LOCK_MS = 5 * 60_000;

/** The first ~/.gitignore. Folders that hold what other things made, not what Chief wrote. */
export const DEFAULT_IGNORE = `# Written once by the host; yours to change. What matches is left out of the home's history.
# Files received and made by tools: transport, often private, often large.
/files/
/inbox/
# Saved command outputs, caches and installed packages.
/.outputs/
/.cache/
/.local/
/.npm/
node_modules/
__pycache__/
*.pyc
venv/
.venv/
# Keys the owner set with /secret.
/.secrets/
`;

/** The line that keeps the owner's secrets (src/home-secrets.ts) out of the history. */
const SECRETS_IGNORE = "/.secrets/";

/** A commit subject: the operation and one line of what it acted on, without secrets. */
export function historySubject(operation: string, detail: string) {
  const line = (scrubTrace(redactSecretValues(detail)) as string)
    .trim()
    .split("\n")[0]!
    .slice(0, 120);
  return `${operation}: ${line}`;
}

export class HomeHistory {
  /** Snapshots run one at a time: git allows one writer of the index. */
  private queue: Promise<unknown> = Promise.resolve();
  private ready = false;
  /** Set when git cannot be started here, so it is not tried again on every call. */
  private unavailable = false;
  constructor(
    readonly home: string,
    private readonly env: Record<string, string>,
  ) {}

  private git(args: string[], input?: string) {
    return new Promise<string>((done, fail) => {
      const child = execFile(
        "git",
        [
          "-c",
          "user.name=Chief",
          "-c",
          "user.email=chief@localhost",
          "-c",
          "commit.gpgsign=false",
          // A file's name is its name, whatever characters it holds.
          "--literal-pathspecs",
          ...args,
        ],
        {
          cwd: this.home,
          env: this.env,
          timeout: 60_000,
          maxBuffer: 64 * 1024 * 1024,
        },
        (error, stdout) => (error ? fail(error) : done(stdout)),
      );
      // A git that could not start has no pipe to write to.
      child.stdin?.on("error", () => {});
      child.stdin?.end(input ?? "");
    });
  }

  /**
   * Commits what changed in the home since the last snapshot. Returns the new commit's
   * short id, or undefined when nothing changed or the snapshot could not be made.
   */
  snapshot(subject: string): Promise<string | undefined> {
    const next = this.queue
      .then(() => this.take(subject))
      .catch((error) => {
        if ((error as NodeJS.ErrnoException)?.code === "ENOENT")
          this.unavailable = true;
        opsLog("home.snapshot_failed", "warn", errorFields(error));
        return undefined;
      });
    this.queue = next;
    return next;
  }

  private async take(subject: string) {
    if (this.unavailable) return undefined;
    if (!this.ready) {
      if (!existsSync(join(this.home, ".git")))
        await this.git(["init", "-q", "-b", "main"]);
      const ignore = join(this.home, ".gitignore");
      if (!existsSync(ignore)) writeFileSync(ignore, DEFAULT_IGNORE);
      else {
        // An ignore file made before the secret store gains the line; its others are kept.
        const text = readFileSync(ignore, "utf8");
        if (!/^\/?\.secrets\/?\s*$/m.test(text))
          appendFileSync(
            ignore,
            `${text.endsWith("\n") || !text ? "" : "\n"}# Keys the owner set with /secret.\n${SECRETS_IGNORE}\n`,
          );
      }
      this.ready = true;
    }
    const lock = join(this.home, ".git", "index.lock");
    try {
      if (Date.now() - statSync(lock).mtimeMs > STALE_LOCK_MS) rmSync(lock);
    } catch {
      // No lock, which is the ordinary case.
    }
    // New, changed and removed files that git does not ignore, each by name.
    const list = async (...kinds: string[]) =>
      (await this.git(["ls-files", "-z", ...kinds, "--exclude-standard"]))
        .split("\0")
        .filter(Boolean);
    const removed = new Set(await list("--deleted"));
    const changed = await list("--others", "--modified");
    const paths = [...new Set([...changed, ...removed])].filter((path) => {
      // A folder here is another git repository; it has its own history.
      if (path.endsWith("/")) return false;
      // Never a secret, even if the ignore line was taken out during this process.
      if (path.startsWith(".secrets/")) return false;
      try {
        return lstatSync(join(this.home, path)).size <= HISTORY_FILE_MAX;
      } catch {
        // Gone. A recorded file's removal is recorded. A new file that has already
        // vanished (a temporary file of a job still running) is left out: naming it would
        // make git refuse the whole snapshot.
        return removed.has(path);
      }
    });
    if (paths.length)
      await this.git(
        ["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"],
        paths.join("\0"),
      );
    // What is staged is what is committed. That is nothing when a file was rewritten with
    // the same content, and it includes what a command staged itself: a
    // `git checkout <commit> -- <path>` changes the file and the index together.
    if (!(await this.git(["diff", "--cached", "--name-only", "-z"])))
      return undefined;
    await this.git(["commit", "-q", "--no-verify", "-m", subject]);
    return (await this.git(["rev-parse", "--short", "HEAD"])).trim();
  }
}
