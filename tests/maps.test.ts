import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MapsTravelTimeTool,
  ROUTES_URL,
  DEFAULT_DAILY_CAP,
} from "../src/maps.js";
import { action } from "../src/protocol.js";
import { runtimeContext } from "../src/runtime.js";
import { readOperations } from "../src/execution.js";
import { domainOf } from "../src/tool-domains.js";
import { toolError } from "../src/tool-errors.js";
import { clearSecretValues, redactSecretValues } from "../src/secret-values.js";
import { baselineSkills } from "../src/baseline-skills.js";

const KEY = "AIzaSyTestKeyForMapsOnly-0123456789";
const T0 = Date.parse("2027-01-04T01:00:00Z");
type Seen = { body: any; headers: Headers; url: string; init: RequestInit };

/** A tool over a stand-in Routes API; `answer` builds each reply from the request body. */
function setup(
  answer: (body: any, n: number) => Response | Promise<Response> = () =>
    route({ duration: "1200s", staticDuration: "900s", distanceMeters: 12345 }),
  options: ConstructorParameters<typeof MapsTravelTimeTool>[0] = {},
) {
  const seen: Seen[] = [];
  let clock = T0;
  const tool = new MapsTravelTimeTool({
    key: () => KEY,
    now: () => clock,
    fetcher: (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      seen.push({
        body,
        headers: new Headers(init.headers),
        url: String(url),
        init,
      });
      return answer(body, seen.length);
    }) as unknown as typeof fetch,
    ...options,
  });
  return {
    tool,
    seen,
    advance: (ms: number) => (clock += ms),
    call: (input: Record<string, unknown>) =>
      tool.call(
        "1",
        action.parse({ operation: "maps_travel_time", ...input }) as any,
      ) as Promise<any>,
  };
}
const route = (r: Record<string, unknown>) =>
  new Response(JSON.stringify({ routes: [r] }));
const here = { address: "1 Raffles Place, Singapore" };
const there = { placeId: "ChIJdd4hrwug2EcRmSrV3Vo6llI" };
const message = async (work: Promise<unknown>) =>
  toolError(
    await work.then(
      () => assert.fail("expected a failure"),
      (e: unknown) => e,
    ),
  ).message;

test("a drive is traffic-aware, with a minimal field mask and the key only in its header", async () => {
  const f = setup();
  const r = await f.call({ origin: here, destination: there });
  assert.equal(f.seen.length, 1);
  const s = f.seen[0]!;
  assert.equal(s.url, ROUTES_URL);
  assert.equal(s.init.method, "POST");
  assert.equal(s.headers.get("x-goog-api-key"), KEY);
  assert.equal(
    s.headers.get("x-goog-fieldmask"),
    "routes.duration,routes.staticDuration,routes.distanceMeters,routes.description",
  );
  assert.deepEqual(s.body, {
    origin: { address: "1 Raffles Place, Singapore" },
    destination: { placeId: "ChIJdd4hrwug2EcRmSrV3Vo6llI" },
    travelMode: "DRIVE",
    routingPreference: "TRAFFIC_AWARE",
  });
  assert.ok(!JSON.stringify(s.body).includes(KEY));
  assert.ok(!s.url.includes(KEY));
  assert.equal(r.durationSeconds, 1200);
  assert.equal(r.duration, "20 min");
  assert.equal(r.durationWithoutTrafficSeconds, 900);
  assert.equal(r.trafficDelaySeconds, 300);
  assert.equal(r.distanceMeters, 12345);
  assert.equal(r.distance, "12 km");
  assert.equal(r.trafficAware, true);
  assert.equal(r.mode, "DRIVE");
  assert.equal(r.timeZone, null);
});

test("the three place forms become Routes waypoints; a place ID may carry places/", async () => {
  const f = setup();
  await f.call({
    origin: { lat: 1.2834, lng: 103.8607 },
    destination: { placeId: "places/ChIJdd4hrwug2EcRmSrV3Vo6llI" },
  });
  assert.deepEqual(f.seen[0]!.body.origin, {
    location: { latLng: { latitude: 1.2834, longitude: 103.8607 } },
  });
  assert.deepEqual(f.seen[0]!.body.destination, {
    placeId: "ChIJdd4hrwug2EcRmSrV3Vo6llI",
  });
  for (const bad of [
    { address: "x", placeId: "ChIJdd4hrwug2EcRmSrV3Vo6llI" },
    { lat: 1 },
    {},
    { lat: 91, lng: 0 },
  ])
    assert.equal(
      action.safeParse({
        operation: "maps_travel_time",
        origin: bad,
        destination: here,
      }).success,
      false,
      JSON.stringify(bad),
    );
});

test("each mode sends only the options it supports", async () => {
  const future = "2027-01-04T03:00:00+08:00";
  const f = setup(() =>
    route({ duration: "600s", staticDuration: "600s", distanceMeters: 800 }),
  );
  await f.call({
    origin: here,
    destination: there,
    mode: "WALK",
    departureTime: future,
  });
  const walk = f.seen.at(-1)!;
  assert.deepEqual(walk.body, {
    origin: { address: "1 Raffles Place, Singapore" },
    destination: { placeId: "ChIJdd4hrwug2EcRmSrV3Vo6llI" },
    travelMode: "WALK",
  });
  assert.equal(
    walk.headers.get("x-goog-fieldmask"),
    "routes.duration,routes.distanceMeters,routes.description",
  );
  const w = await f.call({ origin: here, destination: there, mode: "WALK" });
  assert.equal(w.durationWithoutTrafficSeconds, null);
  assert.equal(w.trafficAware, false);
  assert.match(w.warning, /beta/);

  await f.call({
    origin: here,
    destination: there,
    mode: "TWO_WHEELER",
    departureTime: "2027-01-04T10:00:00+08:00",
  });
  const two = f.seen.at(-1)!.body;
  assert.equal(two.travelMode, "TWO_WHEELER");
  assert.equal(two.routingPreference, "TRAFFIC_AWARE");
  assert.equal(two.departureTime, "2027-01-04T02:00:00.000Z");
  assert.equal(two.arrivalTime, undefined);

  // Transit has no routing preference; a past time is allowed for it, never for driving.
  await f.call({
    origin: here,
    destination: there,
    mode: "TRANSIT",
    departureTime: "2027-01-03T20:00:00Z",
  });
  const transit = f.seen.at(-1)!;
  assert.equal(transit.body.routingPreference, undefined);
  assert.equal(transit.body.departureTime, "2027-01-03T20:00:00.000Z");
  assert.match(transit.headers.get("x-goog-fieldmask")!, /transitDetails/);
  const before = f.seen.length;
  assert.match(
    await message(
      f.call({
        origin: here,
        destination: there,
        departureTime: "2027-01-03T20:00:00Z",
      }),
    ),
    /in the past/,
  );
  assert.equal(f.seen.length, before);

  // "Now" is sent as no time at all, since a time already past is refused by Google.
  await f.call({
    origin: here,
    destination: there,
    departureTime: "2027-01-04T01:00:10Z",
  });
  assert.equal(f.seen.at(-1)!.body.departureTime, undefined);
});

test("transit answers carry Google's time zone and its stop times", async () => {
  const f = setup(() =>
    route({
      duration: "1800s",
      distanceMeters: 9000,
      description: "East West Line",
      legs: [
        {
          steps: [
            { staticDuration: "300s" },
            {
              transitDetails: {
                stopDetails: {
                  departureTime: "2027-01-04T01:10:00Z",
                  arrivalTime: "2027-01-04T01:30:00Z",
                },
                localizedValues: {
                  departureTime: { timeZone: "Asia/Singapore" },
                },
              },
            },
            { staticDuration: "900s" },
          ],
        },
      ],
    }),
  );
  const r = await f.call({
    origin: here,
    destination: there,
    mode: "TRANSIT",
    arriveBy: "2027-01-04T09:40:00+08:00",
  });
  assert.equal(f.seen.length, 1);
  assert.equal(f.seen[0]!.body.arrivalTime, "2027-01-04T01:40:00.000Z");
  assert.equal(f.seen[0]!.body.departureTime, undefined);
  assert.equal(r.timeZone, "Asia/Singapore");
  assert.equal(r.timeZoneSource, "google");
  assert.equal(r.summary, "East West Line");
  // The walk before the first vehicle counts: board at 01:10, walk 5 minutes.
  assert.equal(r.leaveBy, "2027-01-04T01:05:00.000Z");
  // The 15-minute walk after the last vehicle counts: 01:30 + 15 min is past 01:40.
  assert.equal(r.expectedArrival, "2027-01-04T01:45:00.000Z");
  assert.equal(r.onTime, false);
  assert.match(r.leaveByLocal, /09:05/);
});

test("a time zone from the request is used and labelled when Google gives none", async () => {
  const f = setup();
  const r = await f.call({
    origin: here,
    destination: there,
    timeZone: "Asia/Singapore",
  });
  assert.equal(r.timeZone, "Asia/Singapore");
  assert.equal(r.timeZoneSource, "request");
  assert.match(
    await message(
      f.call({ origin: here, destination: there, timeZone: "Mars/Base" }),
    ),
    /IANA/,
  );
});

/** Traffic that adds time to leaving later: 20 minutes at T0, then 1 more per 5 minutes. */
const trafficDuration = (departMs: number) =>
  (20 + Math.max(0, (departMs - T0) / 300_000)) * 60;
const trafficAnswer = (body: any) => {
  const at = body.departureTime ? Date.parse(body.departureTime) : T0;
  const d = trafficDuration(at);
  return route({
    duration: `${d}s`,
    staticDuration: "900s",
    distanceMeters: 9000,
  });
};

test("arriveBy finds a leave-by time that arrives on time, within the request limit", async () => {
  const f = setup(trafficAnswer);
  const arriveBy = "2027-01-04T10:00:00+08:00"; // 02:00Z, an hour after T0
  const r = await f.call({ origin: here, destination: there, arriveBy });
  assert.ok(f.seen.length >= 2 && f.seen.length <= 6, String(f.seen.length));
  assert.equal(r.requests.sent, f.seen.length);
  assert.equal(r.searched, f.seen.length);
  assert.equal(r.onTime, true);
  const leave = Date.parse(r.leaveBy);
  const arrive = Date.parse(r.expectedArrival);
  assert.equal(arrive, leave + trafficDuration(leave) * 1000);
  assert.ok(arrive <= Date.parse(arriveBy));
  assert.ok(
    Date.parse(arriveBy) - arrive < 3 * 60_000,
    "within a few minutes of the deadline",
  );
  // The reported time is one that was itself asked about.
  assert.ok(
    f.seen.some(
      (s) =>
        !s.body.departureTime || Date.parse(s.body.departureTime) === leave,
    ),
  );
  assert.ok(f.seen.every((s) => !s.body.arrivalTime));
});

test("arriveBy never makes more than 6 requests, even when traffic keeps moving the answer", async () => {
  // Every later departure is far slower, so the search cannot settle.
  const f = setup((body) => {
    const at = body.departureTime ? Date.parse(body.departureTime) : T0;
    const d = 600 + ((at - T0) / 60_000) * 40;
    return route({
      duration: `${d}s`,
      staticDuration: "600s",
      distanceMeters: 5000,
    });
  });
  const r = await f.call({
    origin: here,
    destination: there,
    arriveBy: "2027-01-04T12:00:00+08:00",
  });
  assert.ok(f.seen.length <= 6);
  assert.equal(r.requests.sent, f.seen.length);
});

test("arriveBy says so when even leaving now is too late, and rejects a past deadline", async () => {
  const f = setup(() =>
    route({
      duration: "3600s",
      staticDuration: "3000s",
      distanceMeters: 40000,
    }),
  );
  const r = await f.call({
    origin: here,
    destination: there,
    arriveBy: "2027-01-04T09:30:00+08:00",
  });
  assert.equal(r.onTime, false);
  assert.match(r.note, /Even leaving now/);
  assert.equal(r.leaveBy, "2027-01-04T01:00:00.000Z");
  assert.match(
    await message(
      f.call({
        origin: here,
        destination: there,
        arriveBy: "2027-01-03T00:00:00Z",
      }),
    ),
    /past/,
  );
  assert.match(
    await message(
      f.call({
        origin: here,
        destination: there,
        arriveBy: "2027-01-05T00:00:00Z",
        departureTime: "2027-01-04T05:00:00Z",
      }),
    ),
    /not both/,
  );
});

test("walking arriveBy is one request: the deadline minus the walk", async () => {
  const f = setup(() => route({ duration: "900s", distanceMeters: 1100 }));
  const r = await f.call({
    origin: here,
    destination: there,
    mode: "WALK",
    arriveBy: "2027-01-04T10:00:00+08:00",
  });
  assert.equal(f.seen.length, 1);
  assert.equal(r.leaveBy, "2027-01-04T01:45:00.000Z");
  assert.equal(r.onTime, true);
});

test("a missing key says so, sends nothing and leaves the tool unoffered", async () => {
  const f = setup(undefined, { key: () => undefined });
  assert.equal(f.tool.configured, false);
  const text = await message(f.call({ origin: here, destination: there }));
  assert.match(text, /key is not set/);
  assert.match(text, /\/secret GOOGLE_MAPS_API_KEY value/);
  assert.equal(f.seen.length, 0);
  const offered = (maps: boolean) =>
    runtimeContext({ maps }, null, undefined, undefined, true).tools.some(
      (t) => t.name === "maps_travel_time",
    );
  assert.equal(offered(false), false);
  assert.equal(offered(true), true);
});

test("429, 403, a rejected key, 5xx and an odd refusal each get a clear message without the key", async () => {
  const reply = (status: number, error: unknown) => () =>
    new Response(JSON.stringify({ error }), { status });
  const cases: [number, unknown, RegExp][] = [
    [429, { message: `quota for ${KEY}` }, /quota or rate limit.*429/],
    [403, { message: `denied ${KEY}` }, /refused the key \(403\)/],
    [401, { message: "nope" }, /refused the key \(401\)/],
    [400, { message: `API key not valid: ${KEY}` }, /refused the key \(400\)/],
    [503, { message: "down" }, /unavailable \(503\)/],
    [
      400,
      { message: `Invalid waypoint ${KEY}` },
      /refused the request \(400\): Invalid waypoint \[(key|REDACTED_CREDENTIAL)\]/,
    ],
  ];
  for (const [status, error, pattern] of cases) {
    const f = setup(reply(status, error));
    const text = await message(f.call({ origin: here, destination: there }));
    assert.match(text, pattern);
    assert.ok(!text.includes(KEY), text);
  }
});

test("a timeout and an unreachable Google are reported, and neither is cached", async () => {
  // The stand-in never answers; the abort signal on the request is what ends the call.
  const slow = new MapsTravelTimeTool({
    key: () => KEY,
    timeoutMs: 30,
    fetcher: ((_u: string, init: RequestInit) =>
      new Promise((_r, reject) =>
        init.signal!.addEventListener("abort", () =>
          reject(new Error("aborted")),
        ),
      )) as unknown as typeof fetch,
  });
  const input = action.parse({
    operation: "maps_travel_time",
    origin: here,
    destination: there,
  }) as any;
  assert.match(
    await message(slow.call("1", input)),
    /did not answer within 0.03 seconds/,
  );
  const down = new MapsTravelTimeTool({
    key: () => KEY,
    fetcher: (async () => {
      throw new Error(`socket hang up ${KEY}`);
    }) as unknown as typeof fetch,
  });
  const text = await message(down.call("1", input));
  assert.match(text, /could not be reached/);
  assert.ok(!text.includes(KEY));
  // The attempts still count against the day.
  assert.equal(slow.usage().requestsToday, 1);
  assert.equal(down.usage().requestsToday, 1);
});

test("no route and an answer without a duration are errors, never a made-up time", async () => {
  const none = setup(() => new Response("{}"));
  assert.match(
    await message(none.call({ origin: here, destination: there })),
    /no route/,
  );
  const bad = setup(() => route({ distanceMeters: 5 }));
  assert.match(
    await message(bad.call({ origin: here, destination: there })),
    /no duration/,
  );
  const html = setup(() => new Response("<html>", { status: 200 }));
  assert.match(
    await message(html.call({ origin: here, destination: there })),
    /not JSON/,
  );
});

test("the daily cap stops requests before they are sent, and resets at midnight in Singapore", async () => {
  const f = setup(undefined, { dailyCap: 3 });
  for (let i = 0; i < 3; i++)
    await f.call({ origin: { address: `Place ${i}` }, destination: there });
  assert.equal(f.seen.length, 3);
  const text = await message(
    f.call({ origin: { address: "Place 9" }, destination: there }),
  );
  assert.match(text, /limit of 3 Google Maps route requests a day/);
  assert.equal(f.seen.length, 3);
  // A repeat of an answered request is still served from the cache, which costs nothing.
  const repeat = await f.call({
    origin: { address: "Place 0" },
    destination: there,
  });
  assert.equal(repeat.requests.cached, 1);
  // 01:00Z is 09:00 Singapore; 16:30Z is 00:30 the next day there.
  f.advance(15.5 * 3600_000);
  await f.call({ origin: { address: "Place 9" }, destination: there });
  assert.equal(f.seen.length, 4);
  assert.equal(f.tool.usage().requestsToday, 1);
  assert.equal(new MapsTravelTimeTool().dailyCap, DEFAULT_DAILY_CAP);
  assert.equal(DEFAULT_DAILY_CAP, 200);
});

test("a search cannot overshoot the daily cap", async () => {
  const f = setup(trafficAnswer, { dailyCap: 2 });
  const text = await message(
    f.call({
      origin: here,
      destination: there,
      arriveBy: "2027-01-04T10:00:00+08:00",
    }),
  );
  assert.match(text, /limit of 2/);
  assert.ok(f.seen.length <= 2);
});

test("identical requests share a 5-minute cache; a failure is not cached; a double tap sends once", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let fail = true;
  const f = setup(async (_b, n) => {
    if (n === 1) {
      await gate;
    }
    if (n === 2 && fail) return new Response("{}", { status: 503 });
    return route({
      duration: "600s",
      staticDuration: "500s",
      distanceMeters: 1000,
    });
  });
  const input = { origin: here, destination: there };
  // Two taps at once: one request, both answered.
  const a = f.call(input);
  const b = f.call(input);
  release();
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(f.seen.length, 1);
  assert.equal(ra.durationSeconds, rb.durationSeconds);
  assert.equal(rb.requests.cached, 1);
  assert.equal(f.tool.usage().requestsToday, 1);
  // Four minutes on: still cached. Six minutes on: asked again, and that failure is not kept.
  f.advance(4 * 60_000);
  await f.call(input);
  assert.equal(f.seen.length, 1);
  f.advance(2 * 60_000);
  await assert.rejects(f.call(input), /unavailable \(503\)/);
  assert.equal(f.seen.length, 2);
  fail = false;
  await f.call(input);
  assert.equal(f.seen.length, 3);
  // A different mode is a different request.
  await f.call({ ...input, mode: "WALK" });
  assert.equal(f.seen.length, 4);
});

test("the key never reaches a result, even when Google echoes it", async () => {
  clearSecretValues();
  const f = setup(() =>
    route({
      duration: "60s",
      staticDuration: "60s",
      distanceMeters: 10,
      description: `via ${KEY} road`,
    }),
  );
  const r = await f.call({ origin: here, destination: there });
  assert.ok(!JSON.stringify(r).includes(KEY));
  assert.match(r.summary, /REDACTED_CREDENTIAL|\[key\]/);
  // Reading the key registered it for redaction wherever else its text turns up.
  assert.ok(!redactSecretValues(`x ${KEY} y`).includes(KEY));
  clearSecretValues();
});

test("another user is refused", async () => {
  const f = setup(undefined, { owners: new Set(["1"]) });
  assert.match(
    await message(
      f.tool.call(
        "2",
        action.parse({
          operation: "maps_travel_time",
          origin: here,
          destination: there,
        }) as any,
      ),
    ),
    /not set up for this user/,
  );
  assert.equal(f.seen.length, 0);
});

test("it is a read tool in the mcp domain, and the skill ships", () => {
  assert.ok(readOperations.has("maps_travel_time"));
  assert.equal(domainOf("maps_travel_time"), "mcp");
  const skill = baselineSkills.find((s) => s.key === "google-maps");
  assert.ok(skill, "the google-maps skill is a shipped baseline skill");
  assert.match(skill!.content, /^---\nname: google-maps\n/);
  assert.match(skill!.content, /chief tool maps_travel_time/);
  assert.match(
    readFileSync("skills/google-maps/SKILL.md", "utf8"),
    /leave-by/i,
  );
});
