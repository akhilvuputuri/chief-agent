import {
  type CalendarDraft,
  dayAfter,
  dayBefore,
  validateDraft,
} from "./calendar-draft.js";
import { boundedBytes } from "./providers.js";
import {
  GOOGLE_ACCOUNTS,
  type GoogleAccount,
  type GoogleConnections,
} from "./google-connect.js";
import { z } from "zod";
import { ToolValidationError } from "./tool-errors.js";
/** Pages of 100 events one calendar read follows before saying there are more. */
const CALENDAR_PAGES = 5;
const localDateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/;
const calendarTime = z
  .object({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    dateTime: z
      .union([
        z.string().datetime({ offset: true }),
        z.string().regex(localDateTime),
      ])
      .optional(),
    timeZone: z.string().optional(),
  })
  .passthrough()
  .refine(
    (t) => !!(t.date || t.dateTime),
    "Calendar time requires date or dateTime",
  )
  .transform((time, ctx) => {
    if (!time.dateTime) return time;
    if (!localDateTime.test(time.dateTime))
      return { ...time, dateTime: new Date(time.dateTime).toISOString() };
    try {
      if (!time.timeZone) throw new Error("Missing timezone");
      const formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: time.timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      });
      const wallAt = (ms: number) => {
        const parts = Object.fromEntries(
          formatter.formatToParts(new Date(ms)).map((p) => [p.type, p.value]),
        );
        return {
          text: `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`,
          epoch: Date.UTC(
            Number(parts.year),
            Number(parts.month) - 1,
            Number(parts.day),
            Number(parts.hour),
            Number(parts.minute),
            Number(parts.second),
          ),
        };
      };
      // Anchor offset discovery to the supplied wall date, never the current offset.
      // Adjacent days cover both sides of timezone transitions, including half-hour folds.
      const wallEpoch = Date.parse(time.dateTime + "Z"),
        offsets = new Set<number>();
      for (const hours of [-48, -24, 0, 24, 48]) {
        const sample = Math.floor((wallEpoch + hours * 3600000) / 1000) * 1000;
        offsets.add(wallAt(sample).epoch - sample);
      }
      const instants = [...offsets]
        .map((offset) => wallEpoch - offset)
        .filter((ms) => wallAt(ms).text === time.dateTime!.slice(0, 19));
      if (instants.length !== 1)
        throw new Error(
          "Ambiguous or nonexistent wall time; provide an explicit offset",
        );
      return { ...time, dateTime: new Date(instants[0]!).toISOString() };
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Local Calendar timestamps require a valid explicit timezone and unambiguous wall time; otherwise provide a numeric offset",
      });
      return z.NEVER;
    }
  });
const monitoringEvent = z
  .object({
    id: z.string().min(1).max(1024),
    status: z.enum(["confirmed", "tentative", "cancelled"]).optional(),
    recurringEventId: z.string().min(1).max(1024).optional(),
    originalStartTime: calendarTime.optional(),
    attendeesOmitted: z.boolean().optional(),
    summary: z.string().optional(),
    location: z.string().optional(),
    htmlLink: z.string().url().optional(),
    start: calendarTime.optional(),
    end: calendarTime.optional(),
    attendees: z
      .array(
        z
          .object({
            email: z.string().optional(),
            self: z.boolean().optional(),
            resource: z.boolean().optional(),
            responseStatus: z.string().optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough()
  .refine(
    (e) =>
      e.status === "cancelled" ||
      (!!(e.start?.date || e.start?.dateTime) &&
        !!(e.end?.date || e.end?.dateTime)),
    "Active Calendar events require start and end",
  );
const monitoringPage = z
  .object({
    items: z.array(monitoringEvent).max(100).default([]),
    nextPageToken: z.string().min(1).max(2000).optional(),
  })
  .passthrough();
/** Google answered with a non-success HTTP status. */
export class GoogleHttpError extends Error {
  constructor(readonly status: number) {
    super(`Google request failed (${status})`);
  }
}
export async function googleJson(r: Response) {
  if (!r.ok) throw new GoogleHttpError(r.status);
  return JSON.parse(new TextDecoder().decode(await boundedBytes(r, 2000000)));
}
/** Google rejected credentials: the owner must reconnect (authorization) or the operator must fix OAuth settings (configuration). */
export class GoogleAuthError extends Error {
  constructor(
    readonly kind: "authorization" | "configuration",
    message: string,
    /** The owner was already sent a reconnect button (src/google-connect.ts). */
    readonly reconnectSent = false,
  ) {
    super(message);
  }
}
/** Creation stopped before the insert request was sent, so no event can exist. */
export class CalendarNotSentError extends Error {
  constructor(
    message: string,
    readonly reason: "authorization" | "configuration" | "not_sent",
  ) {
    super(message);
  }
}
/** Reads the OAuth `error` code from a bounded failure body; undefined when absent or unreadable. */
async function oauthErrorCode(r: Response) {
  try {
    const reader = r.body?.getReader();
    if (!reader) return undefined;
    const decoder = new TextDecoder();
    let text = "";
    while (text.length < 4096) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    await reader.cancel().catch(() => {});
    const code = JSON.parse(text).error;
    return typeof code === "string" && /^[a-z_]{1,40}$/.test(code)
      ? code
      : undefined;
  } catch {
    return undefined;
  }
}
export type GoogleConfig = {
  owner: string;
  email: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** Which connection this is, and the chat-made connections (absent when that feature is off). */
  account?: GoogleAccount;
  connections?: GoogleConnections;
};
/**
 * An access token from the stored connection's refresh token when there is one (refreshed with
 * the web client), else from the .env token and its client, exactly as before. `email` is the
 * address the token must belong to.
 */
export async function googleGrant(
  c: GoogleConfig,
  request: typeof fetch = fetch,
): Promise<{ access: string; expiresIn: number; email: string }> {
  const connected = c.account && c.connections ? c : undefined;
  const stored = connected
    ? await connected.connections!.credential(connected.account!)
    : undefined;
  const source = stored ?? c;
  if (!source.refreshToken)
    throw new GoogleAuthError(
      "configuration",
      "Google connection is not configured",
    );
  const r = await request("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: source.clientId,
      client_secret: source.clientSecret,
      refresh_token: source.refreshToken,
      grant_type: "refresh_token",
    }),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (r.status === 400 || r.status === 401) {
    // Only invalid_grant (expired/revoked refresh token) is fixed by reconnecting; other codes are client settings.
    const code = await oauthErrorCode(r);
    if (code === "invalid_grant" && connected) {
      const label = GOOGLE_ACCOUNTS[connected.account!].label;
      try {
        await connected.connections!.broken(connected.account!);
      } catch {
        throw new GoogleAuthError(
          "authorization",
          `Google authorization for ${label} expired or was revoked (invalid_grant); the owner can send /google to reconnect`,
        );
      }
      throw new GoogleAuthError(
        "authorization",
        `Google authorization for ${label} expired or was revoked (invalid_grant). A reconnect button was sent to the owner in Telegram.`,
        true,
      );
    }
    throw code === "invalid_grant"
      ? new GoogleAuthError(
          "authorization",
          "Google authorization expired or was revoked (invalid_grant); reconnect required",
        )
      : new GoogleAuthError(
          "configuration",
          `Google OAuth client is not configured correctly (${code ?? r.status})`,
        );
  }
  const t = await googleJson(r);
  if (typeof t.access_token !== "string")
    throw new Error("Invalid access token");
  if (connected && !stored)
    await connected.connections!.working(connected.account!);
  return {
    access: t.access_token,
    expiresIn: Number(t.expires_in) > 0 ? Number(t.expires_in) : 3600,
    email: stored?.email ?? c.email,
  };
}
export async function googleToken(
  c: GoogleConfig,
  request: typeof fetch = fetch,
) {
  return (await googleGrant(c, request)).access;
}
export class CalendarTools {
  constructor(
    private c: GoogleConfig,
    private request: typeof fetch = fetch,
  ) {}
  private async headers(user: string) {
    if (!this.c.owner || user !== this.c.owner)
      throw new Error("Calendar is not connected for this user");
    const grant = await googleGrant(this.c, this.request);
    const headers = {
      Authorization: `Bearer ${grant.access}`,
      "Content-Type": "application/json",
    };
    const response = await this.request(
      "https://www.googleapis.com/oauth2/v2/userinfo",
      { headers, redirect: "error", signal: AbortSignal.timeout(15000) },
    );
    if (response.status === 401 || response.status === 403)
      throw new GoogleAuthError(
        "authorization",
        `Google authorization rejected (${response.status}); reconnect required`,
      );
    const profile = await googleJson(response);
    if (profile.email?.toLowerCase() !== grant.email.toLowerCase())
      throw new GoogleAuthError("authorization", "Wrong Google account");
    return headers;
  }
  /** sendBy: a performance.now() deadline; past it the insert is not sent. */
  async create(
    user: string,
    approval: string,
    input: CalendarDraft,
    sendBy = Infinity,
  ) {
    let draft: CalendarDraft, headers: Record<string, string>, id: string;
    try {
      draft = validateDraft(input);
      headers = await this.headers(user);
      id = approval.replaceAll("-", "");
      if (!/^[0-9a-f]{32}$/.test(id)) throw new Error("Invalid approval ID");
      if (performance.now() > sendBy)
        throw new Error("Approval attempt window passed before sending");
    } catch (e) {
      throw new CalendarNotSentError(
        e instanceof Error ? e.message : "Calendar request was not sent",
        e instanceof GoogleAuthError ? e.kind : "not_sent",
      );
    }
    return googleJson(
      await this.request(
        "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none",
        {
          method: "POST",
          headers,
          redirect: "error",
          signal: AbortSignal.timeout(20000),
          body: JSON.stringify({
            id,
            summary: draft.title,
            description: draft.description,
            location: draft.location,
            ...(draft.allDay
              ? {
                  start: { date: draft.start },
                  end: { date: dayAfter(draft.end) },
                }
              : {
                  start: { dateTime: draft.start, timeZone: "Asia/Singapore" },
                  end: { dateTime: draft.end, timeZone: "Asia/Singapore" },
                }),
            extendedProperties: { private: { companionApproval: approval } },
          }),
        },
      ),
    );
  }
  async findCreated(user: string, approval: string) {
    if (!/^[0-9a-f-]{36}$/.test(approval))
      throw new Error("Invalid approval ID");
    const headers = await this.headers(user);
    const response = await this.request(
      "https://www.googleapis.com/calendar/v3/calendars/primary/events/" +
        approval.replaceAll("-", ""),
      { headers, redirect: "error", signal: AbortSignal.timeout(15000) },
    );
    if (response.status === 404) return null;
    const result = await googleJson(response);
    const id = approval.replaceAll("-", "");
    // A deleted event keeps its ID but may lose its private properties.
    if (result.status === "cancelled" && result.id === id) return result;
    if (result.extendedProperties?.private?.companionApproval !== approval)
      throw new Error("Event identity mismatch");
    return result;
  }
  async list(user: string, start: string, end: string, monitoring = false) {
    if (!this.c.owner || user !== this.c.owner)
      throw new Error("Calendar is not connected for this user");
    // Any length of range: a 31-day ceiling here refused a long-range read with an
    // unclassified error, and an interview was missed (weekly review, 22 November 2026;
    // journal 212). A range with many events is paged below.
    const duration = Date.parse(end) - Date.parse(start);
    if (!Number.isFinite(duration) || duration <= 0)
      throw new ToolValidationError(
        "The calendar range needs an end after its start",
      );
    const headers = await this.headers(user);
    const url = new URL(
      "https://www.googleapis.com/calendar/v3/calendars/primary/events",
    );
    url.search = new URLSearchParams({
      timeMin: start,
      timeMax: end,
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "100",
      timeZone: "Asia/Singapore",
    }).toString();
    let r: any,
      items: any[] = [];
    for (let page = 0; page < CALENDAR_PAGES; page++) {
      r = await googleJson(
        await this.request(url, {
          headers,
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        }),
      );
      if (r.items !== undefined && !Array.isArray(r.items))
        throw new Error("Invalid Calendar event collection");
      if (monitoring) r = monitoringPage.parse(r);
      items.push(...(r.items ?? []).slice(0, 100));
      if (!r.nextPageToken) break;
      url.searchParams.set("pageToken", String(r.nextPageToken));
    }
    return {
      untrusted: true,
      calendar: "primary",
      truncated: !!r.nextPageToken,
      ...(r.nextPageToken
        ? {
            more: `More events exist than the first ${items.length}. Read the rest with a start at or after the last event shown.`,
          }
        : {}),
      events: items.map((e: any) => ({
        id: e.id,
        title: e.summary ?? "(Untitled)",
        start: e.start,
        end: e.end,
        // Google's all-day end date is exclusive; drafts use the inclusive last day.
        lastDay: e.end?.date ? dayBefore(e.end.date) : undefined,
        location: e.location,
        url: e.htmlLink,
        status: e.status,
        ...(monitoring
          ? {
              attendees: (e.attendees ?? []).slice(0, 100).map((a: any) => ({
                email: a.email,
                self: a.self === true,
                resource: a.resource === true,
                responseStatus: a.responseStatus,
              })),
              attendeesOmitted:
                !!e.attendeesOmitted || (e.attendees ?? []).length > 100,
              recurringEventId: e.recurringEventId,
              originalStartTime: e.originalStartTime,
              updated: e.updated,
            }
          : {}),
      })),
    };
  }
}
