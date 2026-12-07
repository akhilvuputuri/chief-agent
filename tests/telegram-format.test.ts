import test from "node:test";
import assert from "node:assert/strict";
import {
  formatTelegram,
  hostText,
  sgtTime,
  withHostTimes,
} from "../src/telegram-format.js";
import { calendarCard, calendarPreview } from "../src/calendar-draft.js";
test("renders screenshot-style headings and emphasis without raw Markdown", () => {
  const [m] = formatTelegram(
    "### Summary\n\n- **Current Role:** TikTok\n- *In Progress:* PMO\n\n---\nNext question?",
  );
  assert.match(m!.text, /Summary\n\n• Current Role: TikTok/);
  assert.doesNotMatch(m!.text, /[#*]|---/);
  assert.equal(m!.entities.filter((e) => e.type === "bold").length, 2);
});
test("preserves code and literal HTML while rendering links", () => {
  const [m] = formatTelegram(
    '<script>x</script> & [Source](https://example.com)\n```ts\nconst x = "**literal**";\n```',
  );
  assert.match(m!.text, /<script>x<\/script>/);
  assert.match(m!.text, /\*\*literal\*\*/);
  assert.ok(m!.entities.some((e) => e.type === "pre"));
  assert.ok(m!.entities.some((e) => e.type === "text_link"));
});
test("chunks long formatted replies without losing text, splitting emoji or invalidating entities", () => {
  const input = "**" + "🙂 important ".repeat(1000) + "**";
  const chunks = formatTelegram(input, 128);
  assert.equal(
    chunks.map((c) => c.text).join(""),
    input.slice(2, -2).trimEnd(),
  );
  for (const c of chunks) {
    assert.ok(c.text.length <= 128);
    assert.ok(!/^[\uDC00-\uDFFF]/.test(c.text));
    for (const e of c.entities) {
      assert.ok(
        e.offset >= 0 && e.length > 0 && e.offset + e.length <= c.text.length,
      );
    }
  }
});
test("preserves approval commands exactly", () => {
  const cmd = "/approve 12345678-1234-1234-1234-123456789abc";
  assert.equal(formatTelegram(cmd)[0]!.text, cmd);
});
test("host times carry date_time entities over readable Singapore-time text", () => {
  const at = sgtTime("2026-12-08T01:05:00Z");
  assert.deepEqual(at, {
    text: "Tue, 8 Dec 2026, 09:05 SGT",
    unix: Date.parse("2026-12-08T01:05:00Z") / 1000,
    format: "wDt",
  });
  assert.equal(sgtTime("2026-12-08T01:05:00Z", "t").text, "09:05 SGT");
  assert.equal(sgtTime("2026-12-08T01:05:00Z", "D").text, "8 Dec 2026");
  assert.throws(() => sgtTime("not a date"));
  const message = hostText(["Next: 🙂 ", at, "."]);
  assert.equal(message.text, "Next: 🙂 Tue, 8 Dec 2026, 09:05 SGT.");
  // UTF-16 offsets: the emoji counts as two units.
  assert.deepEqual(message.entities, [
    {
      type: "date_time",
      offset: 9,
      length: at.text.length,
      unix_time: at.unix,
      date_time_format: "wDt",
    },
  ]);
  // Inside bold is allowed; inside code is not, so that occurrence is left alone.
  const [formatted] = formatTelegram(`**Due ${at.text}** and \`${at.text}\``);
  const tagged = withHostTimes(formatted!, [at]).entities.filter(
    (e) => e.type === "date_time",
  );
  assert.equal(tagged.length, 1);
  assert.equal(tagged[0]!.offset, formatted!.text.indexOf(at.text));
});
test("calendar approval cards mark a timed event's start and end, never an all-day date", () => {
  const timed = {
    title: "Dentist at 10:00",
    start: "2026-12-08T10:00:00+08:00",
    end: "2026-12-08T11:00:00+08:00",
  };
  const card = calendarCard(timed);
  assert.equal(card.text, calendarPreview(timed));
  const times = card.entities.filter((e) => e.type === "date_time");
  assert.deepEqual(
    times.map((e) => [
      card.text.slice(e.offset, e.offset + e.length),
      (e as { unix_time: number }).unix_time,
    ]),
    [
      [
        new Date("2026-12-08T02:00:00Z").toLocaleString("en-SG", {
          timeZone: "Asia/Singapore",
          dateStyle: "full",
          timeStyle: "short",
        }),
        Date.parse("2026-12-08T02:00:00Z") / 1000,
      ],
      [
        new Date("2026-12-08T03:00:00Z").toLocaleString("en-SG", {
          timeZone: "Asia/Singapore",
          dateStyle: "full",
          timeStyle: "short",
        }),
        Date.parse("2026-12-08T03:00:00Z") / 1000,
      ],
    ],
  );
  assert.match(card.text.slice(times[0]!.offset), /^Tuesday, 8 December 2026/);
  // The model-written title is untouched, even though it names a time.
  assert.ok(times.every((e) => e.offset > card.text.indexOf("\nStart: ")));
  const allDay = calendarCard({
    title: "Leave",
    start: "2026-12-08",
    end: "2026-12-09",
    allDay: true,
  });
  assert.deepEqual(allDay.entities, []);
});
