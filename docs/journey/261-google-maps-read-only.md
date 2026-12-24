# 261 — Google Maps, read-only

Work date(s): 2026-12-24. Written/revised: 2026-12-24.
Status: tested against mocked HTTP, not yet released, not run against Google.

## User-visible problem and preceding iteration

On 17 December the owner asked for first-class, read-only Google Maps abilities, places and live-traffic travel times, in chat and in scheduled routines (reported). A first coding job planned them with a new Compose variable for the key; the owner cancelled it on 24 December after being shown the plan and the suggested change to how the key is stored, and asked for a new job (reported). [Journal 244](244-a-secret-store-in-chiefs-home.md) had since given Chief a store for keys in its home, which is how this one is read.

## Evidence

- Tested: the new and changed tests pass with all HTTP mocked (`tests/maps.test.ts`, `tests/mcp.test.ts`, `tests/tool-bridge.test.ts`). No Google request was made: there was no key.
- Read from Google's documentation on 24 December 2026, not run: the agent tools' endpoint (`https://mapstools.googleapis.com/mcp`, Streamable HTTP, key in `X-Goog-Api-Key`), their six tools, the allowances and prices, the Demo Key's supported services, and which `computeRoutes` options each travel mode accepts. [Google Maps](../google-maps.md) lists the figures and the pages.
- Read in this repository: a connection's credential came only from `MCP_CREDENTIALS_JSON` (a Compose variable), as a bearer token, so it could not read `~/.secrets` or send Google's header.
- Not verified: that the Demo Key works with these two services (documented as supported, untested); whether transit routing bills as Essentials, Pro or Enterprise (not stated on Google's usage page).

## Diagnosis and alternatives

The old plan's claims, checked against current `main` and Google: the 10,000 and 5,000 free requests are right but belong to separate SKUs (Essentials and Pro), and two-wheeler routing is a third SKU with 1,000; the agent tools are the product formerly called Maps Grounding Lite; the plan's `~/skills/google-maps/SKILL.md` is the model's own folder in the home volume, which a pull request cannot write to.

Choices:

- **MCP key.** Smallest safe support for a home secret: a connection names `secret` instead of `credential`, optionally with `authHeader`. The key is read at call time, so `/secret` needs no restart. Alternative rejected: putting it in `MCP_CREDENTIALS_JSON`, which is Compose. The `MCP_RUNTIME` switch does not gate this connection, because it governs the Reader credentials and, if it is off in production, the owner could not enable Maps without a Compose change.
- **Skill location.** `skills/google-maps/SKILL.md`, added to the baseline skills (`src/baseline-skills.ts`), which ship in the image (the Dockerfile already copies `skills/`) and are read with `skill_read google-maps`. A plugin skill would need its package hash changed; a home skill cannot be shipped at all.
- **Tool domain.** `maps_travel_time` shares the `mcp` domain with the connection's tools, so they are ordered and offered together.
- **Driving preference.** `TRAFFIC_AWARE`, not `TRAFFIC_AWARE_OPTIMAL`: both are traffic-aware, the second has the highest latency, and a leave-by search makes several calls.
- **Limits in memory.** A cap of 200 requests a day and a 5-minute cache, with no migration. They reset on restart, so they are a guard against a loop, not an account of what Google bills.

## Implementation and review

`src/maps.ts` (tool and guards), `src/mcp.ts` and `src/mcp-client.ts` (home-secret connections, `X-Goog-Api-Key`), `config/mcp.json`, and the wiring in `src/protocol.ts`, `src/tools.ts`, `src/runtime.ts`, `src/execution.ts`, `src/tool-domains.ts` and `src/main.ts`. Availability of the `mcp` and `maps` tools is read when a turn asks, from the secret. Review: pending (independent review by Chief's reviewer on the published head).

## Verification and outcome

Tested with mocked HTTP: request building for each mode, parsing, the leave-by search and its limit of 6 requests, a missing key, 429, 403, a rejected key, 5xx, timeout, the daily cap and its reset, the cache and a double call, redaction of the key from results and errors, a call through the tool bridge, the MCP configuration and header, and the skill. Not done: any call to Google, the Demo Key check.

## Follow-up and next iteration

Owner steps are in [Google Maps](../google-maps.md#owner-steps-in-order). After the first live call: confirm the Demo Key or a project key works with both services, read the SKU a transit request bills under in the Cloud console, check that the 200-a-day cap suits real use.
