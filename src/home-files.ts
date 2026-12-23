// The file tools beside the shell (docs/shell.md, journal 224): read, write and edit a text
// file on Chief's own machine by its path. They are the three small tools every comparable
// agent has, in the shape models are trained on. Nothing here restricts which path: the
// shell already reaches every file the gateway's user can, and these do no more than it.
//
// What they add to `cat`, a heredoc and `sed`: a file's text arrives without shell quoting,
// a long file is read in windows by line, and an edit is an exact replacement that says
// plainly when the text was not found or was found more than once.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { redactSecretValues } from "./secret-values.js";
import { ToolValidationError } from "./tool-errors.js";
import { scrubTrace } from "./trace-scrub.js";

/**
 * The largest file read or edited here. Its bytes pass through the gateway's memory, on a
 * host with 2 GB, as with the other file tools (src/file-space.ts). The shell reads any size.
 */
export const TEXT_FILE_MAX = 20 * 1024 * 1024;
/** Lines one read shows when limit is omitted, and the most it may ask for. */
export const READ_LINES = 2000;
/**
 * Characters of text one read shows, counted as they are serialised for the model, so that
 * the result always fits its projection (src/observations.ts) and is never cut a second time.
 */
export const READ_CHARS = 50_000;

/** A path as the model gives it: absolute, or relative to the home, with or without ~/. */
export function homePath(home: string, path: string) {
  if (path === "~") return resolve(home);
  return isAbsolute(path)
    ? resolve(path)
    : resolve(home, path.replace(/^~\//, ""));
}

const code = (error: unknown) =>
  (error as NodeJS.ErrnoException)?.code ?? "failed";
/** Characters a line takes in the serialised result, its line break included. */
const cost = (line: string) => JSON.stringify(line).length;

/**
 * The text of an existing file, or a refusal that says what to use instead. `exact` is for a
 * file that will be written back: text that is not UTF-8 is then refused, because decoding
 * it replaces each such byte and the write would damage the whole file, not only the part
 * edited. A read shows such a file with the replacement character.
 */
function load(path: string, exact = false) {
  let size: number;
  try {
    const info = statSync(path);
    if (info.isDirectory())
      throw new ToolValidationError(
        `${path} is a directory; list it with the shell (ls).`,
      );
    if (!info.isFile())
      throw new ToolValidationError(`${path} is not an ordinary file.`);
    size = info.size;
  } catch (error) {
    if (error instanceof ToolValidationError) throw error;
    throw new ToolValidationError(
      code(error) === "ENOENT"
        ? `No file at ${path}. A path is absolute, or relative to your home.`
        : `Could not read ${path}: ${code(error)}.`,
    );
  }
  if (size > TEXT_FILE_MAX)
    throw new ToolValidationError(
      `${path} is ${size} bytes, more than the 20 MiB this tool takes. Use the shell on it: head, tail, sed -n, grep.`,
    );
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    throw new ToolValidationError(`Could not read ${path}: ${code(error)}.`);
  }
  if (bytes.subarray(0, 8192).includes(0))
    throw new ToolValidationError(
      `${path} is not a text file. Inspect it with the shell (file, xxd, python3).`,
    );
  if (!exact) return { text: bytes.toString("utf8"), bytes: size };
  try {
    // ignoreBOM keeps a leading byte order mark in the text, so it is written back.
    const text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
    return { text, bytes: size };
  } catch {
    throw new ToolValidationError(
      `${path} is not UTF-8 text, so an edit here would damage its other characters. Change it with the shell (iconv, sed, python3).`,
    );
  }
}

function save(path: string, text: string) {
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  } catch (error) {
    throw new ToolValidationError(`Could not write ${path}: ${code(error)}.`);
  }
}

export type ReadInput = { path: string; offset?: number; limit?: number };

/** A window of a text file by line. */
export function readText(home: string, input: ReadInput) {
  const path = homePath(home, input.path);
  const file = load(path);
  const lines = file.text.split("\n");
  // A final line break ends the last line; it does not begin another.
  if (lines.at(-1) === "") lines.pop();
  const start = input.offset ?? 1;
  if (start > Math.max(lines.length, 1))
    throw new ToolValidationError(
      `offset ${start} is past the end: ${path} has ${lines.length} lines.`,
    );
  const limit = input.limit ?? READ_LINES;
  const shown: string[] = [];
  let used = 0;
  let notice: string | undefined;
  for (let i = start - 1; i < lines.length && shown.length < limit; i++) {
    const line = lines[i]!;
    if (used + cost(line) > READ_CHARS) {
      if (shown.length) break;
      // One line longer than a whole window (a minified file, a long JSON document).
      let part = line.slice(0, READ_CHARS);
      while (cost(part) > READ_CHARS)
        part = part.slice(0, Math.floor(part.length * 0.8));
      shown.push(part);
      notice = `Line ${i + 1} has ${line.length} characters and only its first ${part.length} are shown. Read the rest with the shell (cut -c, or jq or python3 for JSON).`;
      break;
    }
    used += cost(line);
    shown.push(line);
  }
  const end = start - 1 + shown.length;
  return {
    path,
    startLine: start,
    endLine: end,
    totalLines: lines.length,
    bytes: file.bytes,
    // The host's own secrets and credential shapes are removed, as from a command's output.
    text: scrubTrace(redactSecretValues(shown.join("\n"))) as string,
    ...(end < lines.length ? { nextOffset: end + 1 } : {}),
    ...(notice ? { notice } : {}),
  };
}

export type WriteInput = { path: string; content: string };

/** Creates a file, or replaces all of an existing one. Missing folders are made. */
export function writeText(home: string, input: WriteInput) {
  const path = homePath(home, input.path);
  let created = true;
  if (existsSync(path)) {
    if (statSync(path).isDirectory())
      throw new ToolValidationError(`${path} is a directory.`);
    created = false;
  }
  save(path, input.content);
  return { path, bytes: Buffer.byteLength(input.content), created };
}

export type EditInput = {
  path: string;
  oldText: string;
  newText: string;
  replaceAll?: boolean;
};

/** Replaces an exact piece of text in a file: once, or everywhere with replaceAll. */
export function editText(home: string, input: EditInput) {
  const path = homePath(home, input.path);
  const { text } = load(path, true);
  if (input.oldText === input.newText)
    throw new ToolValidationError("oldText and newText are the same.");
  const parts = text.split(input.oldText);
  const found = parts.length - 1;
  if (!found)
    throw new ToolValidationError(
      `oldText was not found in ${path}. It must match the file exactly, spaces and line breaks included: read the file and copy the text from it.${text.includes("\r\n") ? " This file has Windows line endings: each line ends with \\r\\n." : ""}`,
    );
  if (found > 1 && !input.replaceAll)
    throw new ToolValidationError(
      `oldText occurs ${found} times in ${path}. Add surrounding lines so that it matches once, or set replaceAll to change every one.`,
    );
  const next = parts.join(input.newText);
  save(path, next);
  return { path, replacements: found, bytes: Buffer.byteLength(next) };
}
