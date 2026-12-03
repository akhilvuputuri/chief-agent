import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import { ToolValidationError } from "./tool-errors.js";

/** One file a tool made or fetched during a conversation. */
export type SpaceFile = {
  fileId: string;
  name: string;
  mimeType: string;
  bytes: Buffer;
  /** Where it came from, for example `gmail:primary:<messageId>:<partId>` or `zip`. */
  source: string;
  createdAt: number;
  touchedAt: number;
};

// A file's bytes pass through the gateway's memory on a small server, wherever it is kept.
export const FILE_MAX = 20 * 1024 * 1024;
export const OWNER_MAX = 100 * 1024 * 1024;
/** A file is dropped this long after it was put there or last sent, saved or zipped. */
export const IDLE_MS = 60 * 60_000;

/** A filename safe for Telegram and a ZIP entry: no control, format or path characters. */
export function spaceName(name: string) {
  return (
    name
      .replace(/[\p{Cc}\p{Cf}]/gu, "")
      .replace(/[\\/:]/g, "_")
      .trim()
      .slice(0, 200) || "file"
  );
}

/** What a tool says about a file it has just written to the home. */
export const HOME_FILE_NOTE =
  "Written to ~/files in your home directory; fileId is its path (its bytes are not shown here). It is an ordinary file the shell can read, change and remove. file_send sends it to the owner, file_save keeps a PDF in the vault, file_merge joins PDFs, file_zip bundles files.";

const TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".csv": "text/csv",
  ".html": "text/html",
  ".htm": "text/html",
  ".json": "application/json",
  ".ics": "text/calendar",
};
const GENERIC = "application/octet-stream";
const typeOf = (name: string) => TYPES[extname(name).toLowerCase()] ?? GENERIC;
/** The type a tool gave the file, or the one its name suggests when the tool gave none. */
const typeFrom = (given: string | undefined, name: string) =>
  given && given !== GENERIC ? given : typeOf(name);

/** Writes bytes under dir as name, adding " (2)", " (3)" before the ending while one exists. */
export function writeUnique(dir: string, name: string, bytes: Uint8Array) {
  mkdirSync(dir, { recursive: true });
  const safe = spaceName(name);
  for (let n = 1; ; n++) {
    const path = join(
      dir,
      n === 1 ? safe : safe.replace(/(\.[^.]*)?$/, ` (${n})$1`),
    );
    try {
      writeFileSync(path, bytes, { flag: "wx" });
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

/** Saves a file the owner sent under ~/inbox and returns its path. */
export function saveInbound(home: string, name: string, bytes: Uint8Array) {
  return writeUnique(join(home, "inbox"), name, bytes);
}

/**
 * Where tools put files they make or fetch, and where the file tools find them.
 *
 * With a home (Chief's persistent directory, journal 215) it is the directory `files` there:
 * a file's fileId is its path, it stays until removed, the shell sees the same files, and any
 * other file on the machine can be named by its path too.
 *
 * Without one it is a scratch space per owner in memory, so a restart empties it: files
 * expire an hour after they were last touched, and the oldest are dropped when an owner's
 * files pass OWNER_MAX.
 *
 * Bytes never go to the model either way; tools return a file's handle and facts.
 */
export class FileSpace {
  private readonly owners = new Map<string, Map<string, SpaceFile>>();
  /** Where a file written here came from and its type, by path. Forgotten on restart. */
  private readonly sources = new Map<
    string,
    { source: string; mimeType: string }
  >();
  constructor(
    private readonly now: () => number = Date.now,
    readonly home?: string,
  ) {}

  put(
    user: string,
    file: { name: string; mimeType: string; bytes: Buffer; source: string },
  ) {
    if (!file.bytes.length) throw new ToolValidationError("The file is empty");
    if (file.bytes.length > FILE_MAX)
      throw new ToolValidationError(
        this.home
          ? "The file tools carry files of at most 20 MiB each"
          : "Files in the file space are at most 20 MiB each",
      );
    if (this.home) {
      const path = writeUnique(join(this.home, "files"), file.name, file.bytes);
      this.sources.set(path, { source: file.source, mimeType: file.mimeType });
      return {
        fileId: path,
        name: basename(path),
        mimeType: file.mimeType,
        bytes: file.bytes.length,
        source: file.source,
        ageMinutes: 0,
      };
    }
    this.prune();
    const files = this.owners.get(user) ?? new Map<string, SpaceFile>();
    this.owners.set(user, files);
    let total =
      file.bytes.length +
      [...files.values()].reduce((sum, f) => sum + f.bytes.length, 0);
    // Least recently touched first; Map order is insertion order, refreshed on touch.
    for (const [id, old] of files) {
      if (total <= OWNER_MAX) break;
      files.delete(id);
      total -= old.bytes.length;
    }
    const at = this.now();
    const entry: SpaceFile = {
      fileId: `f-${randomBytes(6).toString("hex")}`,
      name: spaceName(file.name),
      mimeType: file.mimeType,
      bytes: file.bytes,
      source: file.source,
      createdAt: at,
      touchedAt: at,
    };
    files.set(entry.fileId, entry);
    return describe(entry, at);
  }

  /** A file on disk by its path: absolute, or relative to the home (with or without ~/). */
  private read(home: string, id: string): SpaceFile {
    const path = isAbsolute(id)
      ? resolve(id)
      : resolve(home, id.replace(/^~\//, ""));
    let size: number;
    let at: number;
    try {
      const stat = statSync(path);
      if (!stat.isFile()) throw new Error("not a file");
      size = stat.size;
      at = stat.mtimeMs;
    } catch {
      throw new ToolValidationError(
        `No file at ${path}. A fileId is a file's path, absolute or relative to your home; file_list shows ~/files, and the shell shows the rest.`,
      );
    }
    if (!size) throw new ToolValidationError(`${path} is empty`);
    if (size > FILE_MAX)
      throw new ToolValidationError(
        `${path} is larger than 20 MiB, the most the file tools carry. Split or compress it with the shell.`,
      );
    return {
      fileId: path,
      name: spaceName(basename(path)),
      mimeType: typeFrom(this.sources.get(path)?.mimeType, path),
      bytes: readFileSync(path),
      source: this.sources.get(path)?.source ?? `file:${path}`,
      createdAt: at,
      touchedAt: at,
    };
  }

  /**
   * The file. In memory it is touched so it stays another hour, and refused when it is gone;
   * with a home the id is a path and the file is read from disk.
   */
  get(user: string, fileId: string) {
    if (this.home) return this.read(this.home, fileId);
    this.prune();
    const files = this.owners.get(user);
    const file = files?.get(fileId);
    if (!files || !file)
      throw new ToolValidationError(
        `No file ${fileId} in the file space: files expire an hour after last use and are gone after a restart. file_list shows what is there.`,
      );
    file.touchedAt = this.now();
    files.delete(fileId);
    files.set(fileId, file);
    return file;
  }

  /** Several files, each once: two ids that name the same file give it one time. */
  getAll(user: string, fileIds: string[]) {
    const files = new Map<string, SpaceFile>();
    for (const id of fileIds) {
      const file = this.get(user, id);
      if (!files.has(file.fileId)) files.set(file.fileId, file);
    }
    return [...files.values()];
  }

  list(user: string) {
    if (this.home) {
      const dir = join(this.home, "files");
      const at = this.now();
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        return [];
      }
      return names
        .flatMap((name) => {
          const path = join(dir, name);
          try {
            const stat = statSync(path);
            return stat.isFile() ? [{ path, name, stat }] : [];
          } catch {
            return [];
          }
        })
        .sort(
          (a, b) =>
            a.stat.mtimeMs - b.stat.mtimeMs || a.name.localeCompare(b.name),
        )
        .map(({ path, name, stat }) => ({
          fileId: path,
          name,
          mimeType: typeFrom(this.sources.get(path)?.mimeType, name),
          bytes: stat.size,
          source: this.sources.get(path)?.source ?? `file:${path}`,
          ageMinutes: Math.max(0, Math.floor((at - stat.mtimeMs) / 60_000)),
        }));
    }
    this.prune();
    const at = this.now();
    return [...(this.owners.get(user)?.values() ?? [])].map((f) =>
      describe(f, at),
    );
  }

  private prune() {
    const cutoff = this.now() - IDLE_MS;
    for (const [user, files] of this.owners) {
      for (const [id, file] of files)
        if (file.touchedAt < cutoff) files.delete(id);
      if (!files.size) this.owners.delete(user);
    }
  }
}

/** What a tool returns about a file: its handle and facts, never its bytes. */
export function describe(file: SpaceFile, now = Date.now()) {
  return {
    fileId: file.fileId,
    name: file.name,
    mimeType: file.mimeType,
    bytes: file.bytes.length,
    source: file.source,
    ageMinutes: Math.floor((now - file.createdAt) / 60_000),
  };
}
