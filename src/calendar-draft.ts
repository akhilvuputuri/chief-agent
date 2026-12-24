import { z } from "zod";
import { ToolValidationError } from "./tool-errors.js";
// A YYYY-MM-DD date (all-day) or an ISO date-time with a UTC offset (timed);
// validateDraft checks which one each event needs.
const moment = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/,
    "Use a YYYY-MM-DD date (allDay) or a date-time with a UTC offset such as 2026-10-01T09:00:00+08:00",
  );
const dateTime = z.string().datetime({ offset: true });
const date = z.string().date();
export const calendarDraft = z
  .object({
    title: z.string().trim().min(1).max(200),
    start: moment,
    end: moment.describe(
      "A timed event's end. With allDay, the event's last day itself, not the day after: a one-day event has end equal to start.",
    ),
    allDay: z.boolean().optional(),
    description: z.string().max(1500).optional(),
    location: z.string().max(300).optional(),
  })
  .strict();
export type CalendarDraft = z.infer<typeof calendarDraft>;
// Every rejection here happens before anything is saved, so it is a definite non-mutation.
export function validateDraft(input: unknown): CalendarDraft {
  const draft = calendarDraft.parse(input);
  if (draft.allDay) {
    if (
      !date.safeParse(draft.start).success ||
      !date.safeParse(draft.end).success
    )
      throw new ToolValidationError(
        "An all-day event takes start and end as YYYY-MM-DD dates; end is its last day",
      );
    if (draft.end > "9999-12-30")
      throw new ToolValidationError(
        "An all-day event must end before 9999-12-31",
      );
    if (draft.end < draft.start)
      throw new ToolValidationError(
        "An all-day event's last day must be on or after its first day",
      );
    return draft;
  }
  if (
    !dateTime.safeParse(draft.start).success ||
    !dateTime.safeParse(draft.end).success
  )
    throw new ToolValidationError(
      "A timed event takes start and end with a UTC offset; set allDay for a date-only event",
    );
  // Negated so an unparseable offset (NaN) is rejected too.
  if (!(Date.parse(draft.end) > Date.parse(draft.start)))
    throw new ToolValidationError("Event must end after it starts");
  return draft;
}
/** The exclusive end date Google Calendar expects for an all-day event's inclusive last day. */
export function dayAfter(day: string) {
  const next = new Date(`${day}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}
/** The inclusive last day of an all-day event from Google's exclusive end date. */
export function dayBefore(day: string) {
  const previous = new Date(`${day}T00:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return previous.toISOString().slice(0, 10);
}
/** The event's own lines on its card: title, times and details. */
function eventLines(draft: CalendarDraft) {
  const when = draft.allDay
    ? (() => {
        const day = (s: string) =>
          new Date(`${s}T00:00:00Z`).toLocaleDateString("en-SG", {
            timeZone: "UTC",
            dateStyle: "full",
          });
        const days =
          (Date.parse(draft.end) - Date.parse(draft.start)) / 86400000 + 1;
        return `All day, ${days} day${days === 1 ? "" : "s"}\nFirst day: ${day(draft.start)}\nLast day: ${day(draft.end)}`;
      })()
    : (() => {
        const date = (s: string) =>
          new Date(s).toLocaleString("en-SG", {
            timeZone: "Asia/Singapore",
            dateStyle: "full",
            timeStyle: "short",
          });
        return `Start: ${date(draft.start)}\nEnd: ${date(draft.end)}`;
      })();
  return `${draft.title}\n${when}\nTimezone: Asia/Singapore\nCalendar: primary\n${draft.location ? `Location: ${draft.location}\n` : ""}${draft.description ? `Details: ${draft.description}\n` : ""}`;
}
export function calendarPreview(draft: CalendarDraft) {
  return `Create calendar event?\n\n${eventLines(draft)}\nNo guests or invitations. Approve these exact details within 15 minutes.`;
}
/** The same card once it is decided: the outcome in place of the question (journal 262). */
export function decidedCalendarCard(draft: CalendarDraft, outcome: string) {
  return `${outcome}\n\n${eventLines(draft)}`.trimEnd();
}
/** The event in two short lines, for the message that confirms what happened to it. */
export function calendarName(draft: CalendarDraft) {
  const day = {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  } as const;
  const when = draft.allDay
    ? `${new Intl.DateTimeFormat("en-SG", { ...day, timeZone: "UTC" }).formatRange(new Date(draft.start), new Date(draft.end))}, all day`
    : `${new Intl.DateTimeFormat("en-SG", { ...day, hour: "numeric", minute: "2-digit", timeZone: "Asia/Singapore" }).formatRange(new Date(draft.start), new Date(draft.end))} (Singapore time)`;
  return `${draft.title}\n${when}`;
}
