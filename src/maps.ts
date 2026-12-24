// Travel times from Google's Routes API (docs/google-maps.md, journal 261): the first-party
// `maps_travel_time` tool. Read-only: one POST to computeRoutes per probe, with a minimal field
// mask. The key is the owner's GOOGLE_MAPS_API_KEY in ~/.secrets (set with /secret), read at
// call time, sent only in the X-Goog-Api-Key header, and never put in a result or an error.
// Without it the tool answers "key not set" and Chief works as before.
//
// Guards, all in memory (nothing is persisted, so a restart clears them): a cap on requests per
// day, and a 5-minute cache of identical requests.

import { z } from "zod";
import { registerSecretValue, redactSecretValues } from "./secret-values.js";
import { secret } from "./home-secrets.js";
import { ToolValidationError } from "./tool-errors.js";

export const MAPS_KEY_NAME = "GOOGLE_MAPS_API_KEY";
export const ROUTES_URL =
  "https://routes.googleapis.com/directions/v2:computeRoutes";
export const DEFAULT_DAILY_CAP = 200;
export const CACHE_MS = 5 * 60_000;
export const TIMEOUT_MS = 15_000;
/** The most requests one arriveBy search may make. About five departure times are tried. */
export const MAX_SEARCH_REQUESTS = 6;
const SEARCH_PROBES = 5;
/** A departure this close to now is sent as "now": Google refuses a time already past. */
const NOW_GRACE_MS = 60_000;
/** An arrival within this much before the deadline counts as on time. */
const ON_TIME_MS = 2 * 60_000;
const CACHE_ENTRIES = 300;
const TIME_ZONE = "Asia/Singapore";

const MODES = ["DRIVE", "TWO_WHEELER", "TRANSIT", "WALK"] as const;
type Mode = (typeof MODES)[number];

const placeSchema = z
  .object({
    address: z.string().trim().min(1).max(300).optional(),
    placeId: z
      .string()
      .trim()
      .regex(/^(places\/)?[A-Za-z0-9_-]{10,200}$/)
      .optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .strict()
  .describe(
    "Exactly one of: address (free text), placeId (a Google place ID, from search or resolve_names), or lat and lng together.",
  )
  .superRefine((p, ctx) => {
    const forms =
      Number(p.address !== undefined) +
      Number(p.placeId !== undefined) +
      Number(p.lat !== undefined || p.lng !== undefined);
    if (forms !== 1)
      ctx.addIssue({
        code: "custom",
        message: "Give exactly one of address, placeId, or lat with lng",
      });
    else if ((p.lat === undefined) !== (p.lng === undefined))
      ctx.addIssue({ code: "custom", message: "lat and lng go together" });
  });

const instant = z.string().datetime({ offset: true });

export const mapsTravelTime = z
  .object({
    operation: z.literal("maps_travel_time"),
    origin: placeSchema,
    destination: placeSchema,
    mode: z.enum(MODES).optional(),
    departureTime: instant.optional(),
    arriveBy: instant.optional(),
    timeZone: z.string().trim().min(1).max(60).optional(),
  })
  .strict();
export type MapsTravelTimeInput = z.infer<typeof mapsTravelTime>;

export type RoutesFetch = typeof fetch;

type Waypoint = Record<string, unknown>;
type Step = {
  staticDuration?: string;
  transitDetails?: {
    stopDetails?: { departureTime?: string; arrivalTime?: string };
    localizedValues?: {
      departureTime?: { timeZone?: string };
      arrivalTime?: { timeZone?: string };
    };
  };
};
type Route = {
  duration?: string;
  staticDuration?: string;
  distanceMeters?: number;
  description?: string;
  legs?: { steps?: Step[] }[];
};
type Probe = {
  /** The time the route was asked to leave, ms; now when no time was sent. */
  departAt: number;
  durationMs: number;
  staticMs: number | undefined;
  distanceMeters: number | undefined;
  summary: string | undefined;
  zone: string | undefined;
  /** For transit: when the trip starts and ends, from its stops. */
  tripStartMs?: number;
  tripEndMs?: number;
};

const seconds = (value: unknown) => {
  const m = typeof value === "string" ? /^(\d+(?:\.\d+)?)s$/.exec(value) : null;
  return m ? Math.round(Number(m[1]) * 1000) : undefined;
};
const iso = (ms: number) => new Date(ms).toISOString();
const dayOf = (ms: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(ms);
const minutes = (ms: number) => Math.max(1, Math.round(ms / 60_000));
function durationText(ms: number) {
  const m = minutes(ms);
  return m < 60
    ? `${m} min`
    : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
const distanceText = (m: number) =>
  m < 1000 ? `${m} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
function local(ms: number, zone: string | undefined) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      dateStyle: "medium",
      timeStyle: "short",
    }).format(ms);
  } catch {
    return undefined;
  }
}
const validZone = (zone: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

const FIELDS = {
  base: "routes.duration,routes.staticDuration,routes.distanceMeters,routes.description",
  transit:
    "routes.duration,routes.distanceMeters,routes.description,routes.legs.steps.staticDuration,routes.legs.steps.transitDetails.stopDetails.departureTime,routes.legs.steps.transitDetails.stopDetails.arrivalTime,routes.legs.steps.transitDetails.localizedValues",
  walk: "routes.duration,routes.distanceMeters,routes.description",
} as const;

export class MapsTravelTimeTool {
  private requestDay = "";
  private requestsToday = 0;
  private cache = new Map<
    string,
    { at: number; probe: Promise<Omit<Probe, "departAt">> }
  >();
  constructor(
    private options: {
      /** The key, read at call time; the default is ~/.secrets/GOOGLE_MAPS_API_KEY. */
      key?: () => string | undefined;
      fetcher?: RoutesFetch;
      now?: () => number;
      dailyCap?: number;
      timeoutMs?: number;
      /** Telegram user IDs allowed to use it; unset means any caller the gateway serves. */
      owners?: ReadonlySet<string>;
    } = {},
  ) {}
  private now() {
    return (this.options.now ?? Date.now)();
  }
  get dailyCap() {
    return this.options.dailyCap ?? DEFAULT_DAILY_CAP;
  }
  /** The key, registered for redaction as it is read. */
  private key() {
    const value = (this.options.key ?? (() => secret(MAPS_KEY_NAME)))();
    if (value) registerSecretValue(value);
    return value;
  }
  /** True when the key is stored, so the tool is offered. */
  get configured() {
    return !!this.key();
  }
  usage() {
    this.rollDay();
    return { requestsToday: this.requestsToday, dailyCap: this.dailyCap };
  }
  private rollDay() {
    const day = dayOf(this.now());
    if (day !== this.requestDay) {
      this.requestDay = day;
      this.requestsToday = 0;
    }
  }

  async call(user: string, input: MapsTravelTimeInput, signal?: AbortSignal) {
    if (this.options.owners && !this.options.owners.has(user))
      throw new ToolValidationError("Google Maps is not set up for this user.");
    const a = mapsTravelTime.parse(input);
    if (a.departureTime && a.arriveBy)
      throw new ToolValidationError(
        "Give departureTime or arriveBy, not both.",
      );
    if (a.timeZone && !validZone(a.timeZone))
      throw new ToolValidationError(
        "timeZone must be an IANA name such as Asia/Singapore.",
      );
    if (!this.key())
      throw new ToolValidationError(
        `The Google Maps key is not set. Ask the owner to send /secret ${MAPS_KEY_NAME} value in Telegram; until then maps_travel_time is unavailable.`,
      );
    const mode: Mode = a.mode ?? "DRIVE";
    const origin = waypoint(a.origin, "origin");
    const destination = waypoint(a.destination, "destination");
    const stats = { requests: 0, cached: 0 };
    const probe = (departAt: number | undefined, arrival?: number) =>
      this.probe(mode, origin, destination, departAt, arrival, stats, signal);
    const now = this.now();
    const result: Record<string, unknown> = { mode };
    let main: Probe;
    if (a.arriveBy) {
      const arriveBy = Date.parse(a.arriveBy);
      if (arriveBy <= now)
        throw new ToolValidationError("arriveBy is already past.");
      const found = await this.leaveBy(mode, arriveBy, probe, now);
      main = found.probe;
      Object.assign(result, found.summary);
    } else {
      const departAt = a.departureTime
        ? Date.parse(a.departureTime)
        : undefined;
      main = await probe(departAt);
      result.departure = iso(departAt ?? now);
    }
    const trafficAware = mode === "DRIVE" || mode === "TWO_WHEELER";
    const zone = main.zone ?? a.timeZone;
    Object.assign(result, {
      durationSeconds: Math.round(main.durationMs / 1000),
      duration: durationText(main.durationMs),
      durationWithoutTrafficSeconds:
        trafficAware && main.staticMs !== undefined
          ? Math.round(main.staticMs / 1000)
          : null,
      trafficDelaySeconds:
        trafficAware && main.staticMs !== undefined
          ? Math.max(0, Math.round((main.durationMs - main.staticMs) / 1000))
          : null,
      trafficAware,
      distanceMeters: main.distanceMeters ?? null,
      distance:
        main.distanceMeters === undefined
          ? null
          : distanceText(main.distanceMeters),
      summary: main.summary ?? null,
      timeZone: zone ?? null,
      timeZoneSource: main.zone ? "google" : a.timeZone ? "request" : null,
      ...(mode === "WALK" || mode === "TWO_WHEELER"
        ? {
            warning:
              "Google marks walking and two-wheeler routes as beta: paths may be missing, so tell the owner to check them.",
          }
        : {}),
      requests: {
        sent: stats.requests,
        cached: stats.cached,
        today: this.usage().requestsToday,
        dailyCap: this.dailyCap,
      },
      source: "Route data from Google Maps",
    });
    if (zone && typeof result.leaveBy === "string")
      result.leaveByLocal = local(Date.parse(result.leaveBy), zone);
    return JSON.parse(redactSecretValues(JSON.stringify(result)));
  }

  /** Finds when to leave to arrive by a deadline, in at most MAX_SEARCH_REQUESTS requests. */
  private async leaveBy(
    mode: Mode,
    arriveBy: number,
    probe: (departAt: number | undefined, arrival?: number) => Promise<Probe>,
    now: number,
  ) {
    const base = { arriveBy: iso(arriveBy) };
    if (mode === "TRANSIT") {
      // Transit timetables are searched by Google for an arrival, so one request answers it.
      const p = await probe(undefined, arriveBy);
      const end = p.tripEndMs ?? arriveBy;
      const start = p.tripStartMs ?? end - p.durationMs;
      return {
        probe: p,
        summary: {
          ...base,
          leaveBy: iso(start),
          expectedArrival: iso(end),
          onTime: end <= arriveBy,
          searched: 1,
          departure: iso(start),
        },
      };
    }
    if (mode === "WALK") {
      const p = await probe(undefined);
      const leave = arriveBy - p.durationMs;
      return {
        probe: p,
        summary: {
          ...base,
          leaveBy: iso(Math.max(leave, now)),
          expectedArrival: iso(Math.max(leave, now) + p.durationMs),
          onTime: leave >= now,
          searched: 1,
          departure: iso(Math.max(leave, now)),
        },
      };
    }
    // DRIVE and TWO_WHEELER: traffic changes with the hour, so try departures until one's
    // arrival lands just before the deadline. Each next time is the last one moved by how
    // far it missed. Only a time that was itself asked about is reported.
    const tried: Probe[] = [];
    let at = Math.max(now, arriveBy - 45 * 60_000);
    for (let i = 0; i < SEARCH_PROBES; i++) {
      const p = await probe(at);
      tried.push(p);
      const miss = p.departAt + p.durationMs - arriveBy;
      if (miss <= 0 && miss > -ON_TIME_MS) break;
      const next = Math.max(now, p.departAt - miss);
      // Not a time that was already asked about (leaving now is the earliest there is).
      if (tried.some((t) => Math.abs(t.departAt - next) < 30_000)) break;
      at = next;
    }
    const arrives = (p: Probe) => p.departAt + p.durationMs;
    const early = tried.filter((p) => arrives(p) <= arriveBy);
    const best = early.length
      ? early.reduce((x, y) => (y.departAt > x.departAt ? y : x))
      : tried.reduce((x, y) => (arrives(y) < arrives(x) ? y : x));
    const onTime = early.length > 0;
    return {
      probe: best,
      summary: {
        ...base,
        leaveBy: iso(best.departAt),
        expectedArrival: iso(arrives(best)),
        onTime,
        searched: tried.length,
        departure: iso(best.departAt),
        ...(onTime
          ? {}
          : {
              note: "Even leaving now would not arrive by the deadline; leaveBy is the best (earliest-arriving) time tried.",
            }),
      },
    };
  }

  /** One computeRoutes request, or its cached answer. */
  private probe(
    mode: Mode,
    origin: Waypoint,
    destination: Waypoint,
    departAt: number | undefined,
    arrival: number | undefined,
    stats: { requests: number; cached: number },
    signal?: AbortSignal,
  ): Promise<Probe> {
    const now = this.now();
    const body: Record<string, unknown> = {
      origin,
      destination,
      travelMode: mode,
    };
    // Only the options a mode supports (docs/google-maps.md): live traffic for DRIVE and
    // TWO_WHEELER; timestamps for TRANSIT, DRIVE and TWO_WHEELER; arrivalTime for TRANSIT only.
    if (mode === "DRIVE" || mode === "TWO_WHEELER")
      body.routingPreference = "TRAFFIC_AWARE";
    // A request without a time is for now, whenever its cached answer was made.
    const withDeparture = (p: Omit<Probe, "departAt">): Probe => ({
      ...p,
      departAt: departAt ?? now,
    });
    if (mode !== "WALK" && departAt !== undefined) {
      const ahead = departAt - now;
      if (mode !== "TRANSIT" && ahead < -NOW_GRACE_MS)
        throw new ToolValidationError(
          "departureTime is in the past; driving and two-wheeler routes can only be asked for now or later.",
        );
      if (mode === "TRANSIT" || ahead > NOW_GRACE_MS) {
        body.departureTime = iso(departAt);
      }
    }
    if (mode === "TRANSIT" && arrival !== undefined)
      body.arrivalTime = iso(arrival);
    const mask =
      mode === "TRANSIT"
        ? FIELDS.transit
        : mode === "WALK"
          ? FIELDS.walk
          : FIELDS.base;
    const key = JSON.stringify([body, mask]);
    const hit = this.cache.get(key);
    if (hit && now - hit.at < CACHE_MS) {
      stats.cached++;
      return hit.probe.then(withDeparture);
    }
    if (stats.requests >= MAX_SEARCH_REQUESTS)
      throw new ToolValidationError(
        `A search is limited to ${MAX_SEARCH_REQUESTS} Google requests.`,
      );
    this.rollDay();
    if (this.requestsToday >= this.dailyCap)
      throw new ToolValidationError(
        `Chief's own limit of ${this.dailyCap} Google Maps route requests a day is used up. It starts again at midnight Singapore time, or when Chief restarts.`,
      );
    this.requestsToday++;
    stats.requests++;
    const pending = this.send(body, mask, signal);
    this.cache.set(key, { at: now, probe: pending });
    // A failure is never kept, so the next try asks Google again.
    pending.catch(() => {
      if (this.cache.get(key)?.probe === pending) this.cache.delete(key);
    });
    for (const [k, v] of this.cache) {
      if (this.cache.size <= CACHE_ENTRIES && now - v.at < CACHE_MS) break;
      this.cache.delete(k);
    }
    return pending.then(withDeparture);
  }

  private async send(
    body: Record<string, unknown>,
    mask: string,
    signal?: AbortSignal,
  ): Promise<Omit<Probe, "departAt">> {
    const key = this.key();
    if (!key)
      throw new ToolValidationError(
        `The Google Maps key is not set. Ask the owner to send /secret ${MAPS_KEY_NAME} value in Telegram.`,
      );
    const limit = this.options.timeoutMs ?? TIMEOUT_MS;
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), limit);
    let response: Response;
    let text: string;
    try {
      response = await (this.options.fetcher ?? fetch)(ROUTES_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": key,
          "x-goog-fieldmask": mask,
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal: signal
          ? AbortSignal.any([signal, timeout.signal])
          : timeout.signal,
      });
      text = await response.text();
      clearTimeout(timer);
    } catch (error) {
      clearTimeout(timer);
      if (signal?.aborted) throw error;
      throw new ToolValidationError(
        timeout.signal.aborted
          ? `Google Routes did not answer within ${limit / 1000} seconds. Nothing is lost; try again shortly.`
          : "Google Routes could not be reached. Try again shortly.",
      );
    }
    const clean = (s: string) => redactSecretValues(s).split(key).join("[key]");
    if (!response.ok) {
      let reason = "";
      try {
        reason = String(JSON.parse(text)?.error?.message ?? "");
      } catch {
        // Not JSON: the status alone is the answer.
      }
      const status = response.status;
      if (status === 429)
        throw new ToolValidationError(
          "Google's Routes quota or rate limit is used up (429). Wait and try again, or raise the quota in the Google Cloud console.",
        );
      if (
        status === 401 ||
        status === 403 ||
        (status === 400 && /api key/i.test(reason))
      )
        throw new ToolValidationError(
          `Google refused the key (${status}). The key may be wrong or restricted away from the Routes API, the Routes API may not be enabled on its project, or billing may be off. Ask the owner to check it and send /secret ${MAPS_KEY_NAME} value again.`,
        );
      if (status >= 500)
        throw new ToolValidationError(
          `Google Routes is unavailable (${status}). Try again shortly.`,
        );
      throw new ToolValidationError(
        `Google Routes refused the request (${status}): ${clean(reason).slice(0, 300) || "no reason given"}`,
      );
    }
    let data: { routes?: Route[] };
    try {
      data = JSON.parse(text);
    } catch {
      throw new ToolValidationError("Google Routes' answer was not JSON.");
    }
    const route = data.routes?.[0];
    if (!route)
      throw new ToolValidationError(
        "Google found no route between those places for this mode and time.",
      );
    const durationMs = seconds(route.duration);
    if (durationMs === undefined)
      throw new ToolValidationError(
        "Google Routes' answer had no duration; nothing was assumed.",
      );
    const steps = (route.legs ?? []).flatMap((l) => l.steps ?? []);
    const transit = steps.filter((s) => s.transitDetails);
    const first = transit[0]?.transitDetails?.stopDetails?.departureTime;
    const last = transit.at(-1)?.transitDetails?.stopDetails?.arrivalTime;
    // The walk before the first vehicle counts toward when to leave.
    let walkBefore = 0;
    for (const s of steps) {
      if (s.transitDetails) break;
      walkBefore += seconds(s.staticDuration) ?? 0;
    }
    // The walk after the last vehicle counts toward when the trip ends.
    let walkAfter = 0;
    for (const s of [...steps].reverse()) {
      if (s.transitDetails) break;
      walkAfter += seconds(s.staticDuration) ?? 0;
    }
    const zone = transit
      .flatMap((s) => [
        s.transitDetails?.localizedValues?.departureTime?.timeZone,
        s.transitDetails?.localizedValues?.arrivalTime?.timeZone,
      ])
      .find(Boolean);
    const tripStartMs = first ? Date.parse(first) - walkBefore : undefined;
    return {
      durationMs,
      staticMs: seconds(route.staticDuration),
      distanceMeters: route.distanceMeters,
      summary: route.description ? clean(route.description) : undefined,
      zone,
      tripStartMs: Number.isFinite(tripStartMs) ? tripStartMs : undefined,
      tripEndMs:
        last && Number.isFinite(Date.parse(last))
          ? Date.parse(last) + walkAfter
          : undefined,
    };
  }
}

function waypoint(p: z.infer<typeof placeSchema>, name: string): Waypoint {
  if (p.address !== undefined) return { address: p.address };
  if (p.placeId !== undefined)
    return { placeId: p.placeId.replace(/^places\//, "") };
  if (p.lat === undefined || p.lng === undefined)
    throw new ToolValidationError(`${name} needs lat and lng together`);
  return { location: { latLng: { latitude: p.lat, longitude: p.lng } } };
}
