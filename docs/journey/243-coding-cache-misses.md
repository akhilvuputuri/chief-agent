# 243 — Why does a coding job write its whole session to the cache again?

Work date: 23 December 2026. Written: 23 December 2026.
Status: tested, not yet released, and not yet decided. Built on branch `fix/coding-cache-misses` from `cb0d8dd0`. One change is in the worker image (a new image and a pin are needed after the merge); two are host only. Nothing here has reached the real Anthropic API: every check ran against stand-in servers. Whether the 1-hour lifetime saves money on real jobs depends on a number this entry does not have (see [the arithmetic](#cost-arithmetic)), so it should be checked against the per-call record before the merge.

> **Update, 23 December 2026 ([release closure](#release-closure--host-side--2026-12-23)):** the host side is released (`692ddbc6`, live in `e1caa2f8`); the worker side waits for the image build and pin.

> **Update, 23 December 2026 ([measured split](#measured-split-of-the-misses--2026-12-23)):** the per-call record settles the open question: 18 of the 22 misses, $6.45, began within the hour, above the break-even. By back-calculation on the past jobs (not a result under the change) the 1-hour lifetime would have cut their write-side spend by about $3.81. The worker change is kept.

## User-visible problem and preceding iteration

Since [journal 190](190-pi-native-anthropic-protocol.md) a Pi coding job's box calls the model through the host with Pi's own Anthropic client, and since [journal 192](192-one-session-per-job.md) each job has one coder session and one reviewer session, which alternate inside a box and are resumed in a new box for each feedback round. Pi marks its requests for Anthropic's prompt cache and runs its own cache warmer. [Journal 234](234-older-conversation-from-the-cache.md) found a cache miss in Chief's own conversation requests caused by something Chief put early in the prompt; this entry asks the same question of coding jobs.

## Evidence

**Measured (supplied by the requesting session from production call records, 6 coding jobs, 16 November to 17 December 2026, $18.67 in all; not re-read here, as this task had no production access):**

- Cache writes were 56% of coding spend: $10.41 for 2.92 million tokens. 22 calls re-wrote a whole session after a miss: about 2.07 million tokens and about $7.2, 38% of all coding spend. The remaining writes, about 0.85 million tokens and $3.21, are the ordinary growth of each session.
- Every call made 310 seconds or more after the same role's previous call missed; no call with a shorter gap did. That is the 5-minute lifetime.
- Misses inside one box when the roles alternate: the coder idle while the reviewer worked, or the reverse, for more than five minutes. Examples: job ea667364's coder after 658 s (178k tokens, $0.45) and its reviewer after 394 s ($0.56); job 8966bd0f's reviewer after 394 s; job 477702af both roles.
- Misses at the start of each feedback round, a new attempt in a new box: job cd6b97b4's coder (87–99k tokens) at gaps from 1,387 s to 36,226 s ($0.22–0.25 each) and its reviewer ($0.25–0.31 each); job ea667364's coder (194k and 205k tokens, $0.49 and $0.51); job 8966bd0f's reviewer (98–114k tokens, $0.50–0.57 each).
- Pi's warmer fired 16 times, always 263–269 s after the role's last call, never in the gap before one of these misses. Refused warm calls were not recorded anywhere.
- Fitted prices: Sonnet 5.5 cache read $0.10 and write $2.50 per million tokens; Opus 5.5 read $0.20 and write $5.

**Read in source (Pi 1.10.0, the version pinned since [journal 241](241-pi-coding-on-gemini.md)):**

- The warmer runs only while a Pi session object exists. `coding_runtime_pi/src/runtime.ts` calls `session?.dispose()` when every run ends (line 376), and `AgentSession.dispose` cancels the session's warmer (`pi-coding-agent/dist/core/agent-session.js`, lines 1087–1103). A role's run ends when it reports, so its session has no warmer while the other role works, and nothing in a box survives the box.
- In Pi 1.5.2, which ran every measured job, the default warming mode was `streaming` (recorded in journal 192 from that version's source; 1.5.2 is no longer installed here), and in Pi 1.10.0 that mode still stops when the run settles (`core/cache-warmer.js`, `onAgentSettled`: "agent run settled"). Pi 1.10.0's default is `idle` (`core/settings-defaults.js`, line 64), which keeps warming for 30 minutes after a run, but only with the session open, and only when a refresh is expected to save $0.05 with a continuation probability of 0.15 (`pi-ai/dist/cache-warming.js`).
- The host does not refuse a warm call for one role because the other role's call is in flight: the replay check compares the warm request with the same role's previous call in the attempt (`src/coding/controller.ts`, the `role=$3` query), and requests queue for the job's model slot rather than being refused. The host was not the reason the warmer was silent.
- Pi asks for the default lifetime: `getCacheControl` in `pi-ai/dist/api/anthropic-messages.js` (lines 29–47) writes `{ "type": "ephemeral" }` on the last tool, the system prompt and the newest message, and adds `"ttl": "1h"` on every breakpoint only when its retention is `long`. Retention comes from the request's `cacheRetention` option, which Chief's runtime does not set, or Pi's documented `PI_CACHE_RETENTION=long` environment variable (`pi-coding-agent/docs/environment-variables.md`). The warmer reads the same setting (`getPromptCacheTtlMs`): with `long` it plans its refresh at 54 minutes instead of 4.5. The catalogue entries for both models list `promptCache: { short: 300, long: 3600 }`.
- The host passed `cache_control` through without looking inside it (`src/coding/pi-messages.ts`: the key was allowed on blocks, its value never checked).

**Read in Anthropic's documentation (prompt caching page, fetched 23 December 2026):** a 1-hour write costs 2 times the base input price and a 5-minute write 1.25 times; for Opus 5.5 and Sonnet 5.5, $8 and $4 per million for a 1-hour write against $5 and $2.50, and reads at 0.05 times input ($0.20 and $0.10). A read refreshes an entry for no extra cost. The lifetime runs from the start of the request. Entries with the longer lifetime must come before shorter ones in one request. A request that reads a 5-minute entry does not turn it into a 1-hour one. `usage.cache_creation` splits written tokens into `ephemeral_5m_input_tokens` and `ephemeral_1h_input_tokens`; the host's `anthropicUsage` already prices the 1-hour part at twice input.

**Tested (stand-in servers):** a session run in one runtime and resumed from its stored entries in a second runtime with a new task id, as a new box resumes it, sends the same system prompt and tools and repeats every earlier message before adding new ones. Nothing per attempt or per box sits in the cached prefix. The fixed working path ([journal 192](192-one-session-per-job.md)) and Pi 1.10.0 replaying its system prompt from the transcript keep it stable; the per-task private directory never reaches the prompt.

## Diagnosis and alternatives

Two mechanisms, one per kind of miss:

1. **Inside a box**, the idle role's session is closed at the end of its run, so Pi's warmer cannot keep it warm, and under Pi 1.5.2 the warmer stopped at the end of a run anyway. The cache entry expires after five minutes and the next round of that role writes the whole session again.
2. **Between boxes**, nothing can warm a session: the box that held it is gone. With the 5-minute lifetime, any round that starts more than five minutes after the role's last call misses.

Both are our difference from how the cache can be asked to behave, not a fault in Pi or the host: the requests ask for 5 minutes and our loop leaves gaps of 6 minutes to 10 hours.

Alternatives considered:

- **(chosen) Pi's long retention, `PI_CACHE_RETENTION=long`, set in the worker's environment.** Pi's own documented option: every breakpoint asks for one hour, and the warmer plans from the same lifetime. It covers both kinds of miss when the gap is under an hour, and changes nothing else in Pi.
- **The host rewriting each breakpoint to `ttl: "1h"`.** Host only, so no image, but Pi's warmer would still plan for five minutes and keep sending refreshes every 4.5 minutes of a long tool run that the 1-hour entry no longer needs, and the request would no longer be the one Pi built. Not taken while Pi has its own option.
- **Keeping the idle role's session open so Pi 1.10.0's idle warmer serves it.** Cheaper than the 1-hour lifetime for the in-box gaps (a refresh is a read, 4% of a 5-minute write), but: it covers nothing between boxes; Pi's idle rule (continuation probability 0.15) would decline most of our refreshes, so it needs an extension to override the decision; and every refresh appends a usage entry to the idle session's file, which lies under the attempt's root, where the review seal (`src/coding/pi-worker.ts`, `workspaceSeal`) treats any change during a review as tampering and ends the attempt. Changing the seal is a safety boundary, so this is deferred, not built.
- **A replay at the end of a run that asks for one hour.** Does not work: reading a 5-minute entry does not extend it to an hour.

## Cost arithmetic

**Hypothesis, from the measured totals above; the per-call gaps needed to settle it were not available to this task.**

Under the change, every write costs 1.6 times what it did (2 × input against 1.25 × input, for both models), and a call that would have missed reads instead when it starts within the hour of the role's previous call, costing 4% of the 5-minute write it replaced (0.05 × input against 1.25 × input).

- Ordinary writes: $3.21 becomes $5.14, **$1.93 more**.
- The 22 misses: let _x_ be the dollars of those that started within an hour of the role's previous call. They become reads costing 0.04 _x_. The rest, $7.2 − _x_, are still misses and cost 1.6 times as much.
- Net change in spend = 1.93 + 0.6 (7.2 − _x_) − 0.96 _x_ = **6.25 − 1.56 _x_ dollars**. The change pays for itself when _x_ exceeds about **$4.0**, 56% of the miss dollars.
- What the brief lists as inside the hour: job ea667364's coder (658 s, $0.45 → about $0.02) and reviewer (394 s, $0.56 → about $0.02), job 8966bd0f's reviewer (394 s, about $0.5), job cd6b97b4's coder round at 1,387 s (about $0.23), and job 477702af's two in-box misses (dollars not given). Known: at least about $1.7. Whether *x* reaches $4.0 depends on how many of the other round-start misses (CI-failure rounds and continuations in a new box are often minutes; owner replies are often hours) started within the hour.
- Not addressed: a round that starts more than an hour after the role's last call (job cd6b97b4's rounds at up to 36,226 s), which still misses and costs 60% more. A compaction call writes its prompt at the higher price too.
- The 16 refreshes Pi's warmer made during long tool runs stop (it plans at 54 minutes); each was a cache read of a session, a few cents.

The query to settle it: for each of the 22 misses, the gap since the same role's previous call and the call's cost (`scripts/coding-job-profile.sql` has the per-call context and cost columns). If _x_ is under $4.0, do not merge the worker change; the two host changes stand alone.

## Measured split of the misses — 2026-12-23

**Measured** by the requesting session on 23 December 2026 from a read-only export of the 446 calls of the six jobs. This is a back-calculation on past jobs, not a result under the change.

- Definitions: a miss is an agent call that is not the role's first in the job, with a cache read under half the prompt and more than 20,000 cache-write tokens. The gap is the seconds since the same role's previous call in that job, warm calls included. Write prices: $2.50 per million for Sonnet 5.5, $5 for Opus 5.5.
- All cache writes: $10.41. Ordinary writes: $2.87. The 22 misses: $7.54. (The estimate above, $3.21 and $7.2, came from rounded totals.)
- 18 misses, $6.45, began within 3,600 s of the role's previous call. Gaps: 31, 365, 371, 398, 398, 427, 442, 515, 664, 717, 750, 853, 866, 1,185, 1,381, 1,391, 2,223 and 2,519 s. By job: ea667364 5, 8966bd0f 5, 477702af 3, cd6b97b4 5 (two of them at 2,223 s and 2,519 s).
- 4 misses, $1.09, began later (4,153 s, 4,164 s, 36,226 s and 36,230 s, all cd6b97b4) and would still miss.
- With every write at 1.6 times and the 18 as reads: write-side cost $10.41 becomes $6.61 (2.87 × 1.6 + 6.45 × 0.04 + 1.09 × 1.6), a change of −$3.81 on the $18.67 total, about 20%. So x = $6.45, above the break-even of about $4.0, and the worker change is kept.
- One miss had a 31 s gap (job ea667364's reviewer, 20,294 tokens, $0.10). That is not a lifetime expiry, and its cause is not known.

## Implementation and review

- **Worker image** (`src/boxes/coding-task.ts`, `workerEnvironment`): the box's task program starts the Pi worker with `PI_CACHE_RETENTION=long`. That function builds the worker's whole environment, so an `ENV` line in the image would not reach the worker. Gemini models are unaffected: Pi's Google client does not read the setting and their catalogue entries have no prompt-cache lifetime, so no warmer runs for them. Needs a worker image built from the merge and a pin PR.
- **Host** (`src/coding/pi-messages.ts`): a `cache_control` value must be `{ "type": "ephemeral" }` with at most `ttl` `"5m"` or `"1h"`, on a tool, a system block or a message block; anything else is refused before any call with the reason `cache_control_refused`. Before this the host allowed the key and never read its value. Pi sends one lifetime on all its breakpoints, so the ordering rule is never at risk from Pi.
- **Host** (`src/coding/controller.ts`): a refused warm call writes an ops-log line `coding.cache_warm_refused` with `taskId`, `kind` (the role) and `reason`: `warm_output_cap`, `warm_no_previous_call`, `warm_not_replay` or `warm_queue_full`. It is still not recorded as a job rejection (journal 192).
- Tests: `tests/box-coding-task.test.ts` (the worker's environment holds the setting), `tests/coding-pi-messages.test.ts` (a real Pi session through the host with the setting puts `ttl: "1h"` on every breakpoint and the host relays it; a session resumed in a new runtime repeats its cached prefix; the host's `cache_control` check; the refused-warm log lines). Three of these fail on `cb0d8dd0` and pass with the change; the 1-hour and prefix test passes on both, because it sets the variable itself and the prefix was already stable.
- Independent review: not yet run.

## Verification and outcome

Tested only. Not measured: any real call with a 1-hour breakpoint, Anthropic's `ephemeral_1h_input_tokens` on a real response, a real job's spend under the change, and whether a refused warm call ever happens in production. The first job after the release and pin should be read for 1-hour writes, reads after gaps of 5–60 minutes, and any `coding.cache_warm_refused` line.

## Coding-harness learning record

Updated in [coding-agent lessons](coding-agent-lessons.md).

## Follow-up and next iteration

- Before the merge: compute _x_ from the per-call record.
- Release the host, build the worker image from the merge, pin it.
- If round-start gaps are mostly over an hour, the in-box misses alone may be better served by warming the idle session, which first needs a way for the warmer's usage entry not to touch the sealed attempt root.

## Release closure — host side — 2026-12-23

- **Merge.** [PR 599](https://github.com/akhilvuputuri/chief-agent/pull/599) was merged as `692ddbc6`, a squash of the reviewed head `09bd8248`.
- **Review.** Independent review (Claude Opus) gave APPROVE on that exact head. CI passed.
- **Host side, live.** The `cache_control` validation and the `coding.cache_warm_refused` log line are live. By about 15:36 UTC on 23 December 2026 the host's `RELEASE` was `e1caa2f8`, which contains `692ddbc6`, and the gateway was healthy.
- **Worker side, not live.** `PI_CACHE_RETENTION=long` needs a worker image build and a pin. The session that owns PR 601 (Pi 1.11.0) will do that once, for both changes. No pin had landed when this was written.
- **Not verified.** Any real 1-hour cache write or read. No coding job has run since the release.
