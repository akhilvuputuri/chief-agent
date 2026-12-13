// Owner messages that arrive as a Bot API 10.1 `rich_message` instead of `text`.
//
// A client may send a long or formatted message as a tree of rich blocks with no `text`
// (reported in another agent's changelog; not yet seen from the owner's own device). Chief
// answered such a message with "Please send text…". Here the tree becomes plain text, in
// order, so Chief reads it like typed text. Formatting is dropped. Media blocks are named
// but not downloaded. The walk is bounded in depth and length and never throws on an
// unknown node: it reads `text`, `blocks` and `caption` where they are present.
import type { RichMessage } from "grammy/types";

const MAX_DEPTH = 32;
/** Longer text still reaches the turn's own 20,000-character limit and its reply. */
const MAX_CHARS = 100_000;

const mediaLabels: Record<string, string> = {
  photo: "photo",
  video: "video",
  animation: "animation",
  audio: "audio file",
  voice_note: "voice note",
  document: "document",
  map: "map",
};

export type RichReading = {
  /** Plain text in block order; empty when the message held none. */
  text: string;
  /** Media named in the message, in order ("photo", "document: plan.pdf"); none are downloaded. */
  media: string[];
  truncated: boolean;
};

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Read a Telegram rich message as plain text. */
export function readRichMessage(message: RichMessage): RichReading {
  const media: string[] = [];
  let length = 0;
  let truncated = false;
  const inline = (value: unknown, depth: number): string => {
    if (depth > MAX_DEPTH) return "";
    if (typeof value === "string") return value;
    if (Array.isArray(value))
      return value.map((part) => inline(part, depth + 1)).join("");
    if (!record(value)) return "";
    switch (value.type) {
      case "custom_emoji":
        return typeof value.alternative_text === "string"
          ? value.alternative_text
          : "";
      case "mathematical_expression":
        return typeof value.expression === "string" ? value.expression : "";
      case "anchor":
        return "";
      case "button":
        return record(value.button) && typeof value.button.text === "string"
          ? `[${value.button.text}]`
          : "";
    }
    const text = inline(value.text, depth + 1);
    // A link whose address is not its visible text keeps the address.
    if (
      value.type === "url" &&
      typeof value.url === "string" &&
      !text.includes(value.url)
    )
      return `${text} (${value.url})`;
    return text;
  };
  const caption = (value: unknown, depth: number) =>
    record(value)
      ? [inline(value.text, depth), inline(value.credit, depth)]
          .filter(Boolean)
          .join(" — ")
      : inline(value, depth);
  const lines: string[] = [];
  const push = (line: string, prefix: string) => {
    if (truncated || !line.trim()) return;
    const text = line
      .split("\n")
      .map((l) => prefix + l)
      .join("\n");
    if (length + text.length > MAX_CHARS) {
      lines.push(text.slice(0, MAX_CHARS - length));
      truncated = true;
      return;
    }
    lines.push(text);
    length += text.length + 2;
  };
  const block = (value: unknown, depth: number, prefix: string): void => {
    if (truncated || depth > MAX_DEPTH || !record(value)) return;
    const type = typeof value.type === "string" ? value.type : "";
    if (type in mediaLabels) {
      const file = record(value[type]) ? value[type] : undefined;
      const name =
        file && typeof file.file_name === "string" ? `: ${file.file_name}` : "";
      media.push(mediaLabels[type] + name);
      push(`[${mediaLabels[type]}${name}]`, prefix);
      push(caption(value.caption, depth + 1), prefix);
      return;
    }
    switch (type) {
      case "divider":
        push("---", prefix);
        return;
      case "anchor":
        return;
      case "mathematical_expression":
        push(
          typeof value.expression === "string" ? value.expression : "",
          prefix,
        );
        return;
      case "list":
        for (const item of Array.isArray(value.items) ? value.items : []) {
          if (!record(item)) continue;
          const mark =
            item.has_checkbox === true
              ? item.is_checked === true
                ? "[x]"
                : "[ ]"
              : typeof item.label === "string" && item.label
                ? item.label
                : "-";
          const before = lines.length;
          for (const child of Array.isArray(item.blocks) ? item.blocks : [])
            block(child, depth + 1, prefix + "   ");
          // The first line of the item carries its mark.
          if (lines[before] !== undefined)
            lines[before] =
              `${prefix}${mark} ${lines[before].slice(prefix.length + 3)}`;
          else push(mark, prefix);
        }
        return;
      case "table":
        for (const row of Array.isArray(value.cells) ? value.cells : [])
          push(
            (Array.isArray(row) ? row : [])
              .map((cell) => (record(cell) ? inline(cell.text, depth + 1) : ""))
              .join(" | "),
            prefix,
          );
        push(inline(value.caption, depth + 1), prefix);
        return;
      case "details":
        push(inline(value.summary, depth + 1), prefix);
        break;
      case "buttons":
        push(
          (Array.isArray(value.buttons) ? value.buttons : [])
            .map((b) =>
              record(b) && typeof b.text === "string" ? `[${b.text}]` : "",
            )
            .filter(Boolean)
            .join(" "),
          prefix,
        );
        return;
    }
    const quote = ["blockquote", "expandable_blockquote", "pullquote"].includes(
      type,
    );
    const inner = quote ? prefix + "> " : prefix;
    if (value.text !== undefined) push(inline(value.text, depth + 1), inner);
    // Bot API 10.5 gave expandable quotations `blocks` in place of `text`.
    for (const child of Array.isArray(value.blocks) ? value.blocks : [])
      block(child, depth + 1, inner);
    if (value.caption !== undefined)
      push(caption(value.caption, depth + 1), prefix);
    if (value.credit !== undefined)
      push(`— ${inline(value.credit, depth + 1)}`, inner);
  };
  for (const child of Array.isArray(message.blocks) ? message.blocks : [])
    block(child, 0, "");
  return { text: lines.join("\n\n").trim(), media, truncated };
}

/** The owner's rich message as the text Chief receives, with a note for what it could not carry. */
export function richMessageText(message: RichMessage) {
  const reading = readRichMessage(message);
  const notes = [
    reading.media.length
      ? `The owner's formatted message also held ${reading.media.join(", ")}, marked in place; those files were not received.`
      : "",
    reading.truncated
      ? `The message was longer than ${MAX_CHARS} characters; the rest was cut.`
      : "",
  ].filter(Boolean);
  return `${reading.text}${notes.length ? `\n\n[${notes.join(" ")}]` : ""}`;
}
