# Google Maps

Chief can read Google Maps: places, opening hours, weather and air quality at a place, and travel times with live traffic. It is read-only and works in chat and in scheduled routines. Built on [journal 261](journey/261-google-maps-read-only.md); the key is stored as [journal 244](journey/244-a-secret-store-in-chiefs-home.md) describes.

## What there is

| Need                                                                  | Tool                                                                                                                                                                               |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One trip's time, or when to leave to arrive by a time                 | `maps_travel_time` (first-party, Routes API `computeRoutes`; `src/maps.ts`)                                                                                                        |
| Places, opening hours, reviews, places along a route, weather and air | the `google-maps` connection in `config/mcp.json`: Google's [Maps Experience agent tools](https://developers.google.com/maps/ai/maps-experience-agent-tools), read with `mcp_read` |
| Turning a name, address or Google Maps link into a place ID           | `resolve_names`, `resolve_maps_urls` on the connection                                                                                                                             |

There is no separate geocoding tool: place search, place-ID resolution and the address inputs of `maps_travel_time` cover it. Step-by-step directions are out of scope, and Google's agent tools do not offer them either.

The connection grants exactly six tools, all `read`: `search_places`, `search_along_route`, `compute_routes`, `lookup_weather`, `resolve_names`, `resolve_maps_urls`. No write tool exists to grant. The model reads the `google-maps` skill ([`skills/google-maps/SKILL.md`](../skills/google-maps/SKILL.md)) for which to use when, cost habits and a leave-by routine.

## The key

Both read `~/.secrets/GOOGLE_MAPS_API_KEY`, which the owner sets with `/secret GOOGLE_MAPS_API_KEY value` in Telegram. There is no Compose, `.env` or deployment variable, so the change reaches production through the ordinary release path.

- It is read at call time (`secret()` in `src/home-secrets.ts`: the environment variable of that name if one is set, else the file), so a key sent with `/secret` works without a restart and removing it turns the feature off again.
- Without a key, `maps_travel_time` and the `google-maps` connection are not offered, a direct call says "the Google Maps key is not set" with the command that sets it, and everything else in Chief works as before. The `MCP_RUNTIME` switch is not consulted for this connection: it governs the Reader connections' credentials in `MCP_CREDENTIALS_JSON`.
- The key is registered for redaction when it is read. It is sent only in a header (`X-Goog-Api-Key`), never in a URL. Tool results, errors, the call journal and traces are scrubbed of its exact value (`src/secret-values.ts`); a `mcp_read` result has it removed as it does any connection's credential.
- The MCP connection names its key with `secret` and `authHeader` in `config/mcp.json` instead of a `credential`. A connection has one or the other. Only a key of 8 to 4096 printable characters without spaces is used; any other value counts as no key.

## maps_travel_time

Arguments: `origin` and `destination`, each exactly one of `address`, `placeId`, or `lat` with `lng`; `mode` (`DRIVE` default, `TWO_WHEELER`, `TRANSIT`, `WALK`); `departureTime` or `arriveBy` (ISO with offset, not both); optional `timeZone` (IANA name).

What is sent, from Google's [`computeRoutes` reference](https://developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRoutes) (read 24 December 2026):

| Mode                   | Sent                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `DRIVE`, `TWO_WHEELER` | `routingPreference: TRAFFIC_AWARE`; `departureTime` only when it is more than a minute ahead (otherwise "now")     |
| `TRANSIT`              | no routing preference; `departureTime`, or `arrivalTime` for `arriveBy`; a past departure is allowed (7 days back) |
| `WALK`                 | origin, destination and mode only                                                                                  |

`routingPreference` is accepted only for DRIVE and TWO_WHEELER, `arrivalTime` only for TRANSIT, and a past `departureTime` only for TRANSIT; the tool refuses a past driving time itself, before any request. Without a routing preference Google ignores traffic and `duration` equals `staticDuration`, which is why driving asks for `TRAFFIC_AWARE`. (`TRAFFIC_AWARE_OPTIMAL` is more exact but has the highest latency; a leave-by search would wait for several of them.) The field mask is minimal: `routes.duration`, `routes.staticDuration`, `routes.distanceMeters`, `routes.description`; walking drops `staticDuration`; transit adds the step times and their time zone.

Output: `durationSeconds` and `duration` (with traffic for driving), `durationWithoutTrafficSeconds` and `trafficDelaySeconds` (DRIVE and TWO_WHEELER; null otherwise), `distanceMeters` and `distance`, `summary` (Google's route description), `timeZone` with `timeZoneSource`, `requests` (sent, cached, today, dailyCap) and a source line.

**Time zone.** The Routes API returns a time zone only inside transit step details. For transit it is reported with `timeZoneSource: "google"`. For other modes it is the `timeZone` the caller gave (`"request"`), or null. This is a limit of what the API returns, not something the tool works out.

**`arriveBy`.** For DRIVE and TWO_WHEELER traffic depends on the hour, so the tool tries departure times and moves each next one by how far the last missed the deadline. It stops at an arrival 0 to 2 minutes before the deadline, at a time it already tried, or after 5 departures, and never makes more than 6 requests. It reports the latest tried departure that arrives in time (`leaveBy`, `expectedArrival`, `onTime`, `searched`); when none does, `onTime` is false and it says so. A reported time is always one that was itself asked about. For TRANSIT, Google searches by arrival time, so one request gives the answer, and `leaveBy` is the first vehicle's departure less the walk before it. For WALK it is the deadline less the walk.

### Guards

- **Daily cap.** 200 route requests a day by default, counted in memory per Singapore calendar day and reset by a restart. It is Chief's own stop, set in code (`DEFAULT_DAILY_CAP`); no environment variable controls it. A request that would pass it is refused before it is sent, with a message that names the cap. A cached answer costs nothing.
- **Cache.** 5 minutes, in memory, per exact request; nothing is stored on disk or in the database. Two identical calls at once send one request. A failure is never cached.
- **Errors.** Each is a plain message: key not set; Chief's own cap; Google's quota or rate limit (429); a refused key (403, 401, or Google's "API key not valid"); no answer within 15 seconds; Google unreachable or failing (5xx); no route; an answer without a duration (nothing is assumed). None contains the key.
- **A repeat is safe.** It is a read, so a repeated or double-tapped call can only cost one more request, and the cache usually absorbs that.

### From a script or a routine

A scheduled command or a script calls it as `chief tool maps_travel_time '{json}'` (the [tool bridge](shell.md)): the JSON is printed on success, and a failure exits 1 with the reason on stderr. The skill has a complete leave-by routine.

## Cost and allowances

Read on Google's [pricing list](https://developers.google.com/maps/billing-and-pricing/pricing) and usage pages on 24 December 2026; Google changes these, so check them before relying on a figure. Prices are the first volume tier, per 1,000 requests, global pricing.

| What                                                         | SKU                                      | Free each month | Then   |
| ------------------------------------------------------------ | ---------------------------------------- | --------------- | ------ |
| `maps_travel_time`: walking, or driving without live traffic | Routes: Compute Routes Essentials        | 10,000          | $5.00  |
| `maps_travel_time`: driving, or transit, with live traffic   | Routes: Compute Routes Pro               | 5,000           | $10.00 |
| `maps_travel_time`: `TWO_WHEELER`                            | Routes: Compute Routes Enterprise        | 1,000           | $15.00 |
| MCP tools with no Pro option                                 | Maps Grounding Essentials                | 10,000          | $7.00  |
| MCP `search_along_route`, and any Pro option                 | Maps Grounding Pro                       | 5,000           | $14.00 |
| `resolve_names`, `resolve_maps_urls`                         | Places Text Search Essentials (IDs Only) | no charge       | $0     |

The earlier figures of 10,000 basic and 5,000 live-traffic free requests a month are therefore right for these SKUs, but each SKU has its own allowance, and two-wheeler routing is a third SKU with 1,000. Which SKU a Routes request falls in is set by its features: Google's usage page says traffic-aware routing makes it Pro and two-wheel routing makes it Enterprise. Whether transit routing is Essentials, Pro or Enterprise is not stated there and was not verified, so budget transit as Pro. A search with `arriveBy` makes up to 6 requests, each billed. Pro options of the MCP tools are `search_along_route`, `page_size` above 5, `include_extended_details`, traffic-aware `compute_routes`, more than 10 intermediate waypoints, pollen, and past air quality. Both products allow 300 queries a minute per project for each MCP tool and 3,000 for `computeRoutes`.

Set a budget alert in the Google Cloud project; Chief's cap is per process and cannot see usage from elsewhere.

## The Maps Demo Key

Google's [Maps Demo Key page](https://developers.google.com/maps/demo-key) (read 24 December 2026) lists Maps Experience agent tools and Compute Routes among the services a Demo Key supports, with 100 requests a day to each at no charge and a pause (not a bill) at the limit. It needs a personal Google Account, so a Workspace account is not eligible, and it is "not designed for production use". So by Google's documentation it should work with both pieces, and the cap of 200 a day is above its limit.

This was **not tested live**: no key was available to this work. Whether the Demo Key works with these two services here is unverified until someone sends one with `/secret GOOGLE_MAPS_API_KEY value` and tries the short check below.

## Terms to keep

From Google's agent-tools page: use the tools only with a model that does not train on or store Maps content, and present Google Maps sources with the results (a link to the place's `googleMapsLinks.placeUrl`, attributed to Google Maps). The skill tells Chief to name Google Maps as the source. Whether the configured model providers meet Google's model condition is the owner's to confirm; this work did not check it.

## Owner steps, in order

1. Create or choose a Google Cloud project.
2. Enable billing and these services on it: **Routes API** and **Maps Experience agent tools** (the MCP server). Skip billing only if trying a Demo Key.
3. Create an API key restricted to those two APIs (add an IP restriction if the server's address is fixed).
4. Set a budget alert on the project, with a low threshold.
5. Send `/secret GOOGLE_MAPS_API_KEY value` in Telegram. Chief deletes the message from the chat.
6. Try: "How long to drive from Marina Bay Sands to Changi Airport right now?" (expect a time with and without traffic), then "Find a coffee shop near Raffles Place and say if it is open" (expect Google Maps links), then "When should I leave to be at the airport by 6pm tomorrow?" (expect a leave-by time).

If a call says the key was refused, check steps 2 and 3 first.

## Testing

`tests/maps.test.ts` (tool, with HTTP mocked), the Google Maps tests in `tests/mcp.test.ts` (configuration, home secret, header, redaction) and the bridge tests in `tests/tool-bridge.test.ts`. All HTTP is mocked; nothing has been run against Google.
