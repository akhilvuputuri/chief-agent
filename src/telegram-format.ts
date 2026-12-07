import type { MessageEntity } from "grammy/types";
export interface FormattedMessage {
  text: string;
  entities: MessageEntity[];
}

/** A Telegram `date_time` entity format (Bot API 9.5): "r", or w? then d|D? then t|T?. */
export type DateTimeFormat =
  MessageEntity.DateTimeMessageEntity["date_time_format"];
/**
 * A time Chief's host code writes itself (never model prose). `text` is the readable
 * Singapore-time fallback for clients that do not render the entity; clients that do
 * render `date_time` show the same instant in the reader's own time zone and locale.
 */
export interface HostTime {
  text: string;
  unix: number;
  format: DateTimeFormat;
}
const sgtParts: Record<string, Intl.DateTimeFormatOptions> = {
  w: { weekday: "short" },
  d: { day: "numeric", month: "short" },
  D: { day: "numeric", month: "short", year: "numeric" },
  t: { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  T: {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  },
};
/** A host time in Singapore time, e.g. "Tue, 8 Dec 2026, 09:05 SGT" for "wDt". */
export function sgtTime(
  at: Date | string | number,
  format: DateTimeFormat = "wDt",
): HostTime {
  const date = new Date(at);
  const ms = date.getTime();
  if (!Number.isFinite(ms)) throw new Error("Invalid host time");
  const options = Object.assign(
    { timeZone: "Asia/Singapore" },
    ...[...(format === "r" ? "wDt" : format)].map((c) => sgtParts[c]),
  ) as Intl.DateTimeFormatOptions;
  // ICU may put a narrow no-break space before am/pm or between parts; keep plain spaces.
  const text =
    date.toLocaleString("en-SG", options).replace(/[  ]/g, " ") +
    (/[tT]/.test(format) || format === "r" || format === "" ? " SGT" : "");
  return { text, unix: Math.floor(ms / 1000), format };
}
/**
 * Joins host-written text and host times into one message with `date_time` entities.
 * The plain text stays readable on clients that ignore the entity.
 */
export function hostText(parts: (string | HostTime)[]): FormattedMessage {
  let text = "";
  const entities: MessageEntity[] = [];
  for (const part of parts) {
    if (typeof part === "string") {
      text += part;
      continue;
    }
    entities.push(dateTimeEntity(text.length, part));
    text += part.text;
  }
  return { text, entities };
}
const dateTimeEntity = (offset: number, time: HostTime): MessageEntity => ({
  type: "date_time",
  offset,
  length: time.text.length,
  unix_time: time.unix,
  date_time_format: time.format,
});
/**
 * Adds `date_time` entities where the exact text of a host time occurs in an already
 * formatted message. An occurrence that overlaps an existing entity other than bold or
 * italic is left alone: Telegram does not nest date_time inside code, pre or links.
 */
export function withHostTimes(
  message: FormattedMessage,
  times: readonly HostTime[],
): FormattedMessage {
  const entities = [...message.entities];
  for (const time of times) {
    if (!time.text) continue;
    for (
      let at = message.text.indexOf(time.text);
      at >= 0;
      at = message.text.indexOf(time.text, at + time.text.length)
    ) {
      const end = at + time.text.length;
      const clash = entities.some(
        (e) =>
          e.offset < end &&
          e.offset + e.length > at &&
          !(
            (e.type === "bold" || e.type === "italic") &&
            e.offset <= at &&
            e.offset + e.length >= end
          ),
      );
      if (!clash) entities.push(dateTimeEntity(at, time));
    }
  }
  entities.sort((a, b) => a.offset - b.offset || b.length - a.length);
  return { text: message.text, entities };
}
/** Render a deliberately small Markdown subset as text + explicit Telegram entities.
 * Raw HTML stays literal. Offsets use UTF-16, as required by Telegram. */
export function formatTelegram(
  input: string,
  limit = 3500,
): FormattedMessage[] {
  if (limit < 32 || limit > 4096) throw new Error("Invalid message limit");
  let text = "";
  const entities: MessageEntity[] = [];
  const inline = (s: string) => {
    const pattern =
      /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;
    let cursor = 0;
    for (const m of s.matchAll(pattern)) {
      text += s.slice(cursor, m.index);
      const raw = m[0];
      const offset = text.length;
      if (raw.startsWith("[")) {
        const split = raw.indexOf("](");
        text += raw.slice(1, split);
        entities.push({
          type: "text_link",
          offset,
          length: text.length - offset,
          url: raw.slice(split + 2, -1),
        });
      } else {
        const size = raw.startsWith("**") ? 2 : 1;
        text += raw.slice(size, -size);
        entities.push({
          type: raw.startsWith("`") ? "code" : size === 2 ? "bold" : "italic",
          offset,
          length: text.length - offset,
        });
      }
      cursor = m.index! + raw.length;
    }
    text += s.slice(cursor);
  };
  let codeStart: number | undefined;
  for (const line of input.replace(/\r\n/g, "\n").split("\n")) {
    if (/^\s*```/.test(line)) {
      if (codeStart === undefined) codeStart = text.length;
      else {
        if (text.length > codeStart)
          entities.push({
            type: "pre",
            offset: codeStart,
            length: text.length - codeStart,
          });
        codeStart = undefined;
      }
      continue;
    }
    if (codeStart !== undefined) {
      text += line + "\n";
      continue;
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      if (!text.endsWith("\n\n")) text += "\n";
      continue;
    }
    const heading = /^\s*#{1,6}\s+(.+)$/.exec(line);
    if (heading) {
      const start = text.length;
      const before = entities.length;
      inline(heading[1]!);
      entities.splice(before);
      if (text.length > start)
        entities.push({
          type: "bold",
          offset: start,
          length: text.length - start,
        });
    } else inline(line.replace(/^\s*[-*+]\s+/, "• "));
    text += "\n";
  }
  if (codeStart !== undefined && text.length > codeStart)
    entities.push({
      type: "pre",
      offset: codeStart,
      length: text.length - codeStart,
    });
  // Do not trim the start: it would invalidate entity offsets.
  text = text.trimEnd();
  const chunks: FormattedMessage[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + limit, text.length);
    if (end < text.length) {
      const paragraph = text.lastIndexOf("\n\n", end);
      const line = text.lastIndexOf("\n", end);
      const space = text.lastIndexOf(" ", end);
      const boundary =
        paragraph > start + limit / 2
          ? paragraph + 2
          : line > start + limit / 2
            ? line + 1
            : space > start + limit / 2
              ? space + 1
              : end;
      end = Math.min(end, boundary);
      if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
    }
    const scoped = entities
      .filter((e) => e.offset < end && e.offset + e.length > start)
      .map((e) => ({
        ...e,
        offset: Math.max(e.offset, start) - start,
        length: Math.min(e.offset + e.length, end) - Math.max(e.offset, start),
      }));
    chunks.push({ text: text.slice(start, end), entities: scoped });
    start = end;
  }
  return chunks;
}
