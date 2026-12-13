// Inbound batching: the items of an album, a long paste Telegram split into several
// messages, and forwards sent in a row reach Chief as one input instead of a turn each.
//
// Every part is claimed (inbound_updates) and recorded as its own pending input before it
// joins a batch, so the ordered inbox is fenced at it while the window is open, and a
// restart in the window leaves the same durable rows an unbatched message would (startup
// recovery fails queued inputs; nothing is replayed, and a redelivered update is ignored
// by its claim). When the window closes and every part is prepared, the earliest part in
// message order carries the joined message and the others are closed as merged into it.
// Commands, replies to a message and button taps never reach here: `batchKind` refuses
// them, and callback queries have their own handlers.
import { randomUUID } from "node:crypto";
import type { Database } from "./db.js";
import type { ImageAttachment } from "./protocol.js";

/**
 * Quiet windows, measured from the last part's arrival, and a hard cap from the first.
 * Album items have an exact key and are uploaded and sent together by the client, so they
 * arrive within one or two getUpdates answers; 1,000 ms sits between OpenClaw's 500 ms and
 * iva-agent's 1,500 ms for media, and every part's download waits anyway. Forwards: 1,000
 * ms, as OpenClaw measured bursts arriving 208-790 ms apart. Split pastes: 1,500 ms, as
 * OpenClaw and iva-agent use. At most 20 parts and 10 s, as iva-agent.
 */
export type BatchWindows = {
  albumMs: number;
  forwardMs: number;
  pasteMs: number;
  maxAgeMs: number;
};
export const BATCH_WINDOWS: BatchWindows = {
  albumMs: 1_000,
  forwardMs: 1_000,
  pasteMs: 1_500,
  maxAgeMs: 10_000,
};
export const BATCH_MAX_PARTS = 20;
/** Text known at arrival; a batch past it closes and the next part starts another. */
export const BATCH_MAX_TEXT = 50_000;
/**
 * Typed text this long may be the first piece of a paste Telegram split (at 4,096 UTF-16
 * units, earlier at a paragraph or word boundary). A false start costs one 1.5 s wait.
 */
export const PASTE_START = 3_000;
/** The turn's limit (MESSAGE_LENGTH in agent.ts). Parts past it are stored as a source. */
export const MESSAGE_LIMIT = 20_000;

export type BatchKind =
  | { kind: "album"; key: string }
  | {
      kind: "text";
      /** Whether this message may open a batch; any text-batch part may join one. */
      opens: boolean;
      quietMs: (w: BatchWindows) => number;
    };

type InboundMessage = {
  text?: string;
  caption?: string;
  media_group_id?: string;
  forward_origin?: unknown;
  reply_to_message?: { forum_topic_created?: unknown };
  external_reply?: unknown;
  quote?: unknown;
};

/** Which batch a message may join, or undefined when it must be its own input. */
export function batchKind(message: InboundMessage): BatchKind | undefined {
  // A reply is about one message ("first and only"); a topic's creation message is not a reply.
  if (
    (message.reply_to_message &&
      !message.reply_to_message.forum_topic_created) ||
    message.external_reply ||
    message.quote
  )
    return undefined;
  const forwarded = message.forward_origin !== undefined;
  // Typed slash text is a command or meant as one; a forwarded one is only data.
  if (!forwarded && message.text?.trimStart().startsWith("/")) return undefined;
  if (message.media_group_id)
    return { kind: "album", key: `album:${message.media_group_id}` };
  if (forwarded)
    return { kind: "text", opens: true, quietMs: (w) => w.forwardMs };
  if (message.text !== undefined) {
    const long = message.text.length >= PASTE_START;
    return {
      kind: "text",
      opens: long,
      quietMs: (w) => (long ? w.pasteMs : w.forwardMs),
    };
  }
  return undefined;
}

export type PartContent = {
  /** The part's own message, already marked (forwarded, attachment notes). */
  message: string;
  images?: ImageAttachment[];
};
export type BatchPart = {
  inputId: string;
  /** Downloads and reads the part. Undefined when it was refused and the owner told. */
  prepare(): Promise<PartContent | undefined>;
  /** The part's preparation threw: fail its input and tell the owner. */
  fail(error: unknown): Promise<void>;
  /** The part is settled (merged, refused or carried): close its update claim. */
  settled(failed: boolean): Promise<void>;
};
export type Carrier = PartContent & { inputId: string };
export interface BatchInputs {
  /** Mark an input ready with its message (Assistant.prepareInput plus intake event). */
  commit(
    inputId: string,
    message: string,
    images?: ImageAttachment[],
  ): Promise<void>;
  /** Close an input as merged into another (Assistant.mergeInput). */
  merge(inputId: string, message: string, into: string): Promise<void>;
  /** Fail an input that is still queued (Assistant.failInput). */
  fail(inputId: string): Promise<void>;
  /** Mark refused parts as answered by the carrier, for the delivery fence (Assistant.markBatch). */
  mark(inputIds: string[], into: string): Promise<void>;
}
export type Attached =
  { leader: false } | { leader: true; outcome: Promise<Carrier | undefined> };
/** A place in a batch, taken in arrival order before any await. */
export interface BatchSlot {
  /**
   * Hand over the recorded part. Undefined when the batch stopped waiting for it: the
   * caller handles it alone. The first part attached leads: its handler waits for the
   * joined input and runs the turn; the others' handlers return at once.
   */
  attach(part: BatchPart): Attached | undefined;
  /** The part will not be attached (a redelivered update, or intake failed first). */
  abandon(): void;
}

type Member = {
  order: number;
  state: "reserved" | "attached" | "abandoned";
  part?: BatchPart;
  result?: Promise<PartContent | undefined>;
  leader: boolean;
  threw: boolean;
  /** Settles when the member is attached or abandoned. */
  decided: Promise<void>;
  decide: () => void;
};
class Batch {
  members: Member[] = [];
  chars = 0;
  closed = false;
  led = false;
  private quiet?: ReturnType<typeof setTimeout>;
  private age: ReturnType<typeof setTimeout>;
  outcome: Promise<Carrier | undefined>;
  private resolve!: (carrier: Carrier | undefined) => void;
  private reject!: (error: unknown) => void;
  constructor(
    readonly kind: "album" | "text",
    maxAgeMs: number,
    private onClose: (batch: Batch) => void,
  ) {
    this.outcome = new Promise((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
    // The leader handles the outcome; never an unhandled rejection when none attached.
    this.outcome.catch(() => {});
    this.age = setTimeout(() => this.close(), maxAgeMs);
  }
  touch(quietMs: number) {
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.close(), quietMs);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.quiet);
    clearTimeout(this.age);
    this.onClose(this);
  }
  settle(run: () => Promise<Carrier | undefined>) {
    return run().then(this.resolve, this.reject);
  }
}

/**
 * Open batches per owner, thread and key. A part takes its place synchronously when its
 * handler starts, so a short paste piece handled a moment before the long piece that
 * precedes it still finds the batch. Members' handlers return as soon as their part is
 * attached, so a ten-item album does not hold the runner's handler slots while it waits.
 */
export class InboundBatches {
  private open = new Map<string, Batch>();
  private work = new Set<Promise<unknown>>();
  constructor(
    private db: Database,
    private inputs: (user: string) => BatchInputs,
    private windows: BatchWindows = BATCH_WINDOWS,
  ) {}
  /** Settles when no batch is open or composing (tests). */
  async idle() {
    while (this.open.size || this.work.size)
      await Promise.all([...this.work, new Promise((r) => setTimeout(r, 5))]);
  }
  /**
   * Take a place for a message, before any await in its handler. Undefined when it is not
   * batched: short typed text with no open batch to join, which the caller handles alone.
   */
  reserve(
    user: string,
    thread: number | undefined,
    kind: BatchKind,
    order: number,
    chars: number,
  ): BatchSlot | undefined {
    const key = `${user}:${thread ?? 0}:${kind.kind === "album" ? kind.key : "text"}`;
    let batch = this.open.get(key);
    if (
      batch &&
      (batch.members.length >= BATCH_MAX_PARTS ||
        batch.chars + chars > BATCH_MAX_TEXT)
    ) {
      batch.close();
      batch = undefined;
    }
    if (!batch) {
      if (kind.kind === "text" && !kind.opens) return undefined;
      batch = new Batch(kind.kind, this.windows.maxAgeMs, (closed) => {
        if (this.open.get(key) === closed) this.open.delete(key);
        const done = closed
          .settle(() => this.compose(user, closed))
          .finally(() => this.work.delete(done));
        this.work.add(done);
      });
      this.open.set(key, batch);
    }
    const open = batch;
    let decide!: () => void;
    const decided = new Promise<void>((resolve) => (decide = resolve));
    const member: Member = {
      order,
      state: "reserved",
      leader: false,
      threw: false,
      decided,
      decide,
    };
    open.members.push(member);
    open.chars += chars;
    open.touch(
      kind.kind === "album" ? this.windows.albumMs : kind.quietMs(this.windows),
    );
    if (open.members.length >= BATCH_MAX_PARTS) open.close();
    return {
      attach: (part) => {
        if (member.state !== "reserved") return undefined;
        member.state = "attached";
        member.part = part;
        member.leader = !open.led;
        open.led = true;
        const leader = member.leader;
        // A part that throws is failed and settled at once; the rest after composing.
        member.result = part.prepare().catch(async (error) => {
          member.threw = true;
          await part.fail(error).catch(() => {});
          if (!leader) await part.settled(true).catch(() => {});
          return undefined;
        });
        member.decide();
        return leader
          ? { leader: true, outcome: open.outcome }
          : { leader: false };
      },
      abandon: () => {
        if (member.state !== "reserved") return;
        member.state = "abandoned";
        member.decide();
      },
    };
  }
  private async compose(
    user: string,
    batch: Batch,
  ): Promise<Carrier | undefined> {
    const inputs = this.inputs(user);
    // A place whose handler failed before attaching would otherwise hold the batch open.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(batch.members.map((m) => m.decided)),
      new Promise((r) => (timer = setTimeout(r, this.windows.maxAgeMs))),
    ]);
    clearTimeout(timer);
    // A part attached after this is handled alone (attach returns undefined).
    for (const m of batch.members)
      if (m.state === "reserved") m.state = "abandoned";
    const live = batch.members.filter((m) => m.state === "attached");
    const results = await Promise.all(live.map((m) => m.result!));
    const ready = live
      .map((member, i) => ({ member, content: results[i] }))
      .filter((x): x is { member: Member; content: PartContent } => !!x.content)
      .sort((a, b) => a.member.order - b.member.order);
    const settleMembers = async (failed: boolean) => {
      for (const m of live)
        if (!m.leader && !m.threw)
          await m.part!.settled(failed).catch(() => {});
    };
    try {
      if (!ready.length) {
        await settleMembers(false);
        return undefined;
      }
      const carrier = ready[0]!.member.part!.inputId;
      const images = ready.flatMap((x) => x.content.images ?? []);
      const message =
        ready.length === 1
          ? ready[0]!.content.message
          : await this.joined(
              user,
              batch.kind,
              ready.map((x) => x.content.message),
              carrier,
            );
      for (const x of ready.slice(1))
        await inputs.merge(x.member.part!.inputId, x.content.message, carrier);
      // A refused part was told so already; the answer to the rest is not stale because of it.
      await inputs.mark(
        live
          .filter((m) => !ready.some((x) => x.member === m))
          .map((m) => m.part!.inputId),
        carrier,
      );
      await inputs.commit(carrier, message, images.length ? images : undefined);
      await settleMembers(false);
      return {
        inputId: carrier,
        message,
        images: images.length ? images : undefined,
      };
    } catch (error) {
      // Never leave a pending part fencing the ordered inbox.
      for (const m of live) await inputs.fail(m.part!.inputId).catch(() => {});
      await settleMembers(true);
      throw error;
    }
  }
  /** The parts as one message, in the order sent, within the turn's limit. */
  private async joined(
    user: string,
    kind: "album" | "text",
    parts: string[],
    carrierId: string,
  ) {
    const paste = kind === "text" && parts.every((p) => !p.startsWith("["));
    const separator = paste ? "\n" : "\n\n";
    const what =
      kind === "album"
        ? `These ${parts.length} messages are one album, joined here as one input. Telegram puts an album's caption on one of its items; it applies to the whole album, and an item said to be "without a caption" simply has none of its own.`
        : `The owner sent these ${parts.length} messages together (a long message Telegram split, or forwards in a row); they are joined here, in the order sent, as one input.`;
    // Room for the note and the stored-source pointer.
    const room = MESSAGE_LIMIT - what.length - 400;
    let shown = 0;
    let length = 0;
    for (const part of parts) {
      if (shown && length + separator.length + part.length > room) break;
      length += (shown ? separator.length : 0) + part.length;
      shown++;
    }
    let stored = "";
    if (shown < parts.length) {
      const rest = parts.slice(shown).join(separator);
      const sourceId = randomUUID();
      await this.db.query(
        "INSERT INTO research_sources(id,user_id,url,content) VALUES($1,$2,$3,$4)",
        [sourceId, user, `telegram:batch/${carrierId}`, rest],
      );
      stored = ` Parts ${shown + 1}-${parts.length} (${rest.length} characters) did not fit and are stored as sourceId=${sourceId}: read them with source_read(id=sourceId, offset) before answering. Their content keeps its own labels; untrusted parts stay untrusted.`;
    }
    return `${parts.slice(0, shown).join(separator)}\n\n[${what}${stored}]`;
  }
}
