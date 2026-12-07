/**
 * Live typing, model side: reads the `reply` string of a finish_turn call while its input JSON
 * streams (Telegram live typing, journal pending). Only the text the owner would read is taken;
 * tool calls, narration and the other answer fields are never drafted.
 */

/** Longest reply prefix kept: a draft shows at most the first view page (1,800 characters). */
export const LIVE_REPLY_CHARS = 4096;

/**
 * Incremental reader of one top-level string field of a streamed JSON object. Chunks may split
 * anywhere, including inside an escape (`\` then `u00e9`) or a surrogate pair; `text` only ever
 * holds decoded characters that are complete. Strings nested deeper than the top-level object are
 * skipped, so `sections[].body` or a key named `reply` inside them is never read. A repeated key
 * restarts the text, as JSON.parse keeps the last one.
 */
export class JsonStringField {
  private depth = 0;
  private inString = false;
  /** Pending escape after a backslash: "" just after it, "u", "u0", ... for \uXXXX. */
  private escape: string | undefined;
  /** A decoded high surrogate waiting for its low half. */
  private high: string | undefined;
  private expectKey = false;
  private stringIsKey = false;
  private key = "";
  private currentKey: string | undefined;
  private capturing = false;
  private out = "";
  /** Set once the field's closing quote has been read. */
  complete = false;
  /** Set when the value was longer than the kept prefix. */
  truncated = false;
  constructor(
    private readonly field: string,
    private readonly limit = LIVE_REPLY_CHARS,
  ) {}

  /** The decoded value so far (a high surrogate waits outside it for its low half). */
  get text() {
    return this.out;
  }

  push(chunk: string) {
    for (const c of chunk) {
      if (this.inString) this.stringChar(c);
      else this.structural(c);
    }
  }

  private structural(c: string) {
    if (c === '"') {
      this.inString = true;
      if (this.depth !== 1) return;
      this.stringIsKey = this.expectKey;
      if (this.stringIsKey) this.key = "";
      else if (this.currentKey === this.field) {
        this.capturing = true;
        this.complete = false;
        this.truncated = false;
        this.out = "";
      }
    } else if (c === "{" || c === "[") {
      this.depth++;
      if (this.depth === 1) this.expectKey = c === "{";
    } else if (c === "}" || c === "]") {
      this.depth = Math.max(0, this.depth - 1);
    } else if (this.depth === 1 && c === ":") {
      this.expectKey = false;
    } else if (this.depth === 1 && c === ",") {
      this.expectKey = true;
      this.currentKey = undefined;
    }
  }

  private stringChar(c: string) {
    if (this.escape !== undefined) {
      if (this.escape === "") {
        if (c === "u") {
          this.escape = "u";
          return;
        }
        this.escape = undefined;
        const simple: Record<string, string> = {
          '"': '"',
          "\\": "\\",
          "/": "/",
          b: "\b",
          f: "\f",
          n: "\n",
          r: "\r",
          t: "\t",
        };
        // An invalid escape cannot survive JSON.parse; keep the character rather than guess.
        this.decoded(simple[c] ?? c);
        return;
      }
      this.escape += c;
      if (this.escape.length < 5) return;
      const code = /^u[0-9a-fA-F]{4}$/.test(this.escape)
        ? parseInt(this.escape.slice(1), 16)
        : 0xfffd;
      this.escape = undefined;
      this.decoded(String.fromCharCode(code));
      return;
    }
    if (c === "\\") {
      this.escape = "";
      return;
    }
    if (c === '"') {
      this.flushHigh();
      this.inString = false;
      if (this.capturing) {
        this.capturing = false;
        this.complete = true;
      } else if (this.depth === 1 && this.stringIsKey) {
        this.currentKey = this.key;
      }
      return;
    }
    this.decoded(c);
  }

  /** One decoded character (or a whole literal code point from the chunk). */
  private decoded(s: string) {
    const code = s.length === 1 ? s.charCodeAt(0) : -1;
    if (code >= 0xd800 && code <= 0xdbff) {
      this.flushHigh();
      this.high = s;
      return;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      if (this.high) {
        const pair = this.high + s;
        this.high = undefined;
        this.append(pair);
      } else this.append("�");
      return;
    }
    this.flushHigh();
    this.append(s);
  }

  private flushHigh() {
    if (!this.high) return;
    this.high = undefined;
    this.append("�");
  }

  private append(s: string) {
    if (this.inString && this.depth === 1 && this.stringIsKey) {
      if (this.key.length < 64) this.key += s;
      return;
    }
    if (!this.capturing) return;
    if (this.out.length + s.length > this.limit) {
      this.truncated = true;
      return;
    }
    this.out += s;
  }
}

/** A streamed tool call's input: `delta` absent marks the start of the block. */
export type ToolInputEvent = { index: number; name: string; delta?: string };

/** Where the reply being written goes: the host's live draft for this run. */
export type LiveReplySink = {
  /** The reply so far for one part (a model call's finish_turn); synchronous, never throws. */
  write(part: string, text: string, truncated: boolean): void;
  /** Nothing more is drafted for this part. */
  halt(part: string): void;
};

/**
 * Follows one model call's stream and drafts its finish_turn reply. The draft starts only when
 * finish_turn is the first tool call of the response and `allowed` says yes (no approval card is
 * waiting: cards are sent before the answer, so a draft would flash and vanish). Any later tool
 * call in the same response halts it: the answer may then end in a card, or not be the one kept.
 */
export function liveReplyTracker(
  sink: LiveReplySink,
  part: string,
  allowed: () => Promise<boolean>,
) {
  let target: number | undefined;
  let otherFirst = false;
  let halted = false;
  let field: JsonStringField | undefined;
  let gate: Promise<boolean> | undefined;
  let last = "";
  const halt = () => {
    if (halted) return;
    halted = true;
    sink.halt(part);
  };
  return (event: ToolInputEvent) => {
    if (halted || otherFirst) return;
    if (event.delta === undefined) {
      if (target !== undefined) halt();
      else if (event.name === "finish_turn") {
        target = event.index;
        field = new JsonStringField("reply");
        gate = allowed().catch(() => false);
      } else otherFirst = true;
      return;
    }
    if (event.index !== target || !field || !gate) return;
    field.push(event.delta);
    const text = field.text;
    if (text === last) return;
    last = text;
    const truncated = field.truncated;
    void gate.then((ok) => {
      if (ok && !halted) sink.write(part, text, truncated);
      else if (!ok) halt();
    });
  };
}
