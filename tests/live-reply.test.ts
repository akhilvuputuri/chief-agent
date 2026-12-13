import { test } from "node:test";
import assert from "node:assert/strict";
import {
  JsonStringField,
  liveReplyTracker,
  LIVE_REPLY_CHARS,
  type LiveReplySink,
} from "../src/live-reply.js";

/** Feeds `json` in pieces cut at `cuts` and returns each text seen, then the field. */
function feed(json: string, cuts: number[]) {
  const field = new JsonStringField("reply");
  const seen: string[] = [];
  let at = 0;
  for (const cut of [...cuts, json.length]) {
    field.push(json.slice(at, cut));
    at = cut;
    seen.push(field.text);
  }
  return { field, seen };
}

const tricky = {
  reason: "answer",
  sections: [{ title: "reply", body: 'nested "reply": "not this"' }],
  reply:
    'Line one\nTab\there, quote " and backslash \\ and slash /, café, 東京, emoji 😀 and \u0001 end',
  sources: [{ label: "x", url: "https://example.com/?a=1&b=2" }],
};

test("every chunk boundary, escapes and unicode included, reads the exact reply", () => {
  // JSON.stringify writes literal unicode; the escaped form writes \uXXXX and surrogate pairs.
  const literal = JSON.stringify(tricky);
  const escaped = literal.replace(
    /[\u007f-￿]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  assert.ok(escaped.includes("\\ud83d\\ude00"));
  for (const json of [literal, escaped]) {
    for (let cut = 0; cut <= json.length; cut++) {
      const { field, seen } = feed(json, [cut]);
      assert.equal(field.text, tricky.reply, `cut at ${cut}`);
      assert.equal(field.complete, true);
      // The text only grows, and never holds half an escape or half a surrogate pair.
      assert.ok(tricky.reply.startsWith(seen[0]!), `prefix at ${cut}`);
      assert.doesNotMatch(seen[0]!, /[\ud800-\udbff]$/);
    }
    // One character at a time.
    const { field, seen } = feed(
      json,
      [...json].map((_, i) => i + 1),
    );
    assert.equal(field.text, tricky.reply);
    for (let i = 1; i < seen.length; i++)
      assert.ok(seen[i]!.startsWith(seen[i - 1]!));
  }
});

test("only the top-level reply is read, wherever it sits, and a repeated key restarts", () => {
  const nestedOnly = feed(
    '{"reason":"answer","sections":[{"reply":"no"}],"x":{"reply":"no"}}',
    [],
  );
  assert.equal(nestedOnly.field.text, "");
  assert.equal(nestedOnly.field.complete, false);
  const notString = feed('{"reply":null,"reason":"answer"}', []);
  assert.equal(notString.field.text, "");
  const later = feed('{"reason":"answer","silent":false,"reply":"Hi"}', [30]);
  assert.equal(later.field.text, "Hi");
  const twice = feed('{"reply":"first","reply":"second"}', []);
  assert.equal(twice.field.text, "second");
  // A key that only starts with "reply" is not it.
  assert.equal(feed('{"replyTo":"no"}', []).field.text, "");
  // Lone surrogates and bad escapes become a replacement character, never invalid UTF-16.
  assert.equal(
    feed('{"reply":"a\\ud83d b \\ude00 c \\uZZZZ"}', []).field.text,
    "a� b � c �",
  );
});

test("the kept reply is bounded and says when it was cut", () => {
  const long = "x".repeat(LIVE_REPLY_CHARS + 10);
  const { field } = feed(JSON.stringify({ reply: long }), [100, 5000]);
  assert.equal(field.text.length, LIVE_REPLY_CHARS);
  assert.equal(field.truncated, true);
  assert.equal(field.complete, true);
});

function sink() {
  const events: string[] = [];
  const value: LiveReplySink = {
    write: (part, text) => events.push(`${part}:${text}`),
    halt: (part) => events.push(`${part}:halt`),
  };
  return { events, value };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the tracker drafts finish_turn's reply only when it is the first tool call and allowed", async () => {
  const yes = async () => true;
  {
    const s = sink();
    const on = liveReplyTracker(s.value, "p1", yes);
    on({ index: 1, name: "finish_turn" });
    on({ index: 1, name: "finish_turn", delta: '{"reply":"Hel' });
    on({ index: 1, name: "finish_turn", delta: 'lo","reason":"answer"}' });
    await settle();
    assert.deepEqual(s.events, ["p1:Hel", "p1:Hello"]);
  }
  {
    // Another tool first: the answer may end in a card, so nothing is drafted.
    const s = sink();
    const on = liveReplyTracker(s.value, "p2", yes);
    on({ index: 0, name: "calendar_create" });
    on({ index: 0, name: "calendar_create", delta: '{"title":"x"}' });
    on({ index: 1, name: "finish_turn" });
    on({ index: 1, name: "finish_turn", delta: '{"reply":"Booked"}' });
    await settle();
    assert.deepEqual(s.events, []);
  }
  {
    // A tool after finish_turn halts the draft; nothing more is written.
    const s = sink();
    const on = liveReplyTracker(s.value, "p3", yes);
    on({ index: 0, name: "finish_turn" });
    on({ index: 0, name: "finish_turn", delta: '{"reply":"Done' });
    await settle();
    on({ index: 1, name: "library_hold" });
    on({ index: 0, name: "finish_turn", delta: ' and more"}' });
    await settle();
    assert.deepEqual(s.events, ["p3:Done", "p3:halt"]);
  }
  {
    // An approval card is waiting: the reply is never drafted, and the part is halted.
    const s = sink();
    const on = liveReplyTracker(s.value, "p4", async () => false);
    on({ index: 0, name: "finish_turn" });
    on({ index: 0, name: "finish_turn", delta: '{"reply":"Tap Approve"}' });
    await settle();
    assert.deepEqual(s.events, ["p4:halt"]);
  }
  {
    // A failing approval check counts as "not allowed".
    const s = sink();
    const on = liveReplyTracker(s.value, "p5", async () => {
      throw new Error("db down");
    });
    on({ index: 0, name: "finish_turn" });
    on({ index: 0, name: "finish_turn", delta: '{"reply":"x"}' });
    await settle();
    assert.deepEqual(s.events, ["p5:halt"]);
  }
});
