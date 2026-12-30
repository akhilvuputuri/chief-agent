# 241 — Can a Pi coding job run on Gemini when Anthropic is gone?

Work date: 13 December 2026. Written: 13 December 2026.
Status: built and tested against stand-in servers on branch `feat/pi-coding-on-gemini`, begun from `e191b88e` and rebased onto `1ae5b7d9`; not released. No coding request has reached the real Gemini API. The adapter that serves Chief's other calls was verified live the same day (journal 239's [live verification](239-gemini-direct-provider.md#live-verification--2026-12-13)), which covers part of what the two share. A Gemini coding call needs four things that have not happened: this change released on the gateway, a worker image built from it and pinned, a Gemini key on the host (draft PR 590), and either `MODEL_PROVIDER` set to `gemini` or no Anthropic key.

> **Update, 30 December 2026:** one real Pi coder session has now run through this route to the real Gemini API, on Gemini 4 Neon: five calls, all accepted. See the [live check](#live-check--2026-12-30) for what it covers and what is still not run.

## User-visible problem and preceding iteration

Since [journal 190](190-pi-native-anthropic-protocol.md) a Pi coding job reaches its model in one way: the worker runs Pi's own Anthropic Messages client against the host, and the host adds the Anthropic key and relays Anthropic's stream. A job whose model has no direct Anthropic route is refused. [Journal 239](239-gemini-direct-provider.md) added Gemini as a direct provider for everything else Chief does and listed the gap: with `MODEL_PROVIDER=gemini`, or without the Anthropic key, Pi coding stops. The Anthropic account stops being funded in mid January 2027, so coding would stop with it.

The same day's work also moves the runtime from Pi 1.5.2 ([journal 203](203-pi-1-5-2.md)) to 1.10.0, because Pi's catalogue lists `gemini-4-neon` and `gemini-4-hydrogen` only from that version.

## Evidence

- **Read in source (pi-ai 1.10.0, `dist/api/google-generative-ai.js` and `google-shared.js`):** Pi's `google-generative-ai` client calls Google through the `@google/genai` SDK (3.6.1) with the model's `baseUrl` and an empty API version, so the base URL must already end in the version. It asks for thought summaries (`includeThoughts: true`), sends the session's thinking level as `thinkingLevel`, replays each earlier response's parts with their `thoughtSignature` when the earlier turn came from the same provider and model, sends tool results as `functionResponse` parts under the call's id with images inside them, and collapses every system message into `systemInstruction`. Its cache warmer runs only for a model whose catalogue entry has a prompt-cache lifetime (`cache-warming.js`, `getPromptCacheTtlMs`), which no Google entry has.
- **Measured, 13 December, a Mac on Node 22.23.4, against a local stand-in:** with a base URL of `{gateway}/v1beta`, Pi posts to `{gateway}/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse`, sends its API key as `x-goog-api-key`, and passes caller headers through. The body of a real coder session holds exactly `contents`, `systemInstruction`, `tools` (one entry of `functionDeclarations`, each with `name`, `description` and `parametersJsonSchema`), `toolConfig` (`functionCallingConfig.mode` of `AUTO` or `VALIDATED`) and `generationConfig` (`maxOutputTokens` and `thinkingConfig`). This is now a permanent test (`coding_runtime_pi/tests/native-protocol.test.ts`).
- **Read in the catalogues:** Pi 1.5.2 lists `gemini-4-argon` alone under `google`; 1.10.0 adds Neon, Hydrogen and Carbon. Neon and Hydrogen have a 1,048,576-token window, a 65,536-token output limit and levels low to xhigh. Their prices there ($3/$15/$0.15 and $1.50/$7.50/$0.075) equal the policy's.
- **Measured, same day: a session begun on Claude and continued on Gemini.** Pi leaves the Claude turn's thinking out, and sends its tool call without a signature and its text as text. Whether Google accepts that request is not known (see the live list).
- **Measured, same day: a session started on Pi 1.5.2 continues on 1.10.0.** A coder ran one turn on the runtime built from main (a read, a grep and a find, then an ask), and the same stored task was continued by this branch's runtime, both against a stand-in for the Messages API. It finished `completed`. Both continuation requests passed the host's `messagesRequest` and `piBetas` checks and replayed the two earlier thinking signatures and all four tool results. Pi announced what had changed in one mid-conversation system message: the `docs` and `model` sections of its prompt, and `grep` and `find` defined again. Run once; the scripts are not committed, because they need both versions installed side by side.
- **Read: the release notes of every Pi version from 1.6.0 to 1.10.0** (`pi-coding-agent` from the package, `pi-ai` and `pi-agent-core` from the upstream repository), by a subagent whose two flagged items and the Anthropic client's diff were then checked by hand. The table is under [Pi 1.10.0](#pi-1100).
- **Not run:** any call to the real Gemini API through the Pi route. The stand-ins return what Google's documentation and Pi's own parser say a response looks like.
- **Measured elsewhere, the same day (journal 239's [live verification](239-gemini-direct-provider.md#live-verification--2026-12-13), with the owner's key from a development machine):** on the adapter Chief's other calls use, Neon accepted `thinkingLevel` `LOW`, `MEDIUM` and `HIGH`, tool schemas through `parametersJsonSchema`, and tool results under their call ids; `promptTokenCount` included the cached tokens and thinking was reported apart from `candidatesTokenCount`, which is what `geminiUsage` assumes when it prices a Pi call too. A step made by another provider in the current turn was accepted with Google's placeholder signature, which that adapter adds and Pi's client does not. That run asked for no thought summaries, did not use `VALIDATED` function calling and sent Chief's tool schemas, not Pi's.

## Diagnosis and alternatives

The design repeats journal 190's with Google's protocol: Pi already speaks it, so the host relays it instead of converting anything.

- **Relay Pi's own Google requests (chosen).** The worker registers Pi's catalogue entry for the Gemini model under the `runtime` provider with a base URL on the host. The attempt capability is Pi's API key, so it arrives in `x-goog-api-key` where the Anthropic route gets it in `x-api-key`. The box holds no provider key.
- **Convert Pi's Anthropic requests to Gemini's on the host (not chosen).** It would let the worker stay unchanged, but it is the kind of conversion journal 190 removed: thinking blocks and thought signatures do not map onto each other, so the model would see an edited history.
- **How the worker knows which client to run.** The assignment already carries `nativeModels`, the provider's own id for each of the job's models. The worker looks that id up in Pi's catalogue: an Anthropic entry gets the Messages client, a Google entry the Google client. No assignment field was added, so the worker image pinned today is unaffected by the gateway release, and the host stays the only place that decides a route.
- **Model choice.** A job's models stay slugs. Each role's route is the first direct step the model router gives the slug ([model providers](../model-providers.md#the-chain)): Anthropic direct when `MODEL_PROVIDER` is `anthropic`, the key is set and the slug is mapped; otherwise Gemini direct when the Gemini key is set and the slug has its own mapping or a stand-in. With the committed policy the coder (`anthropic/claude-sonnet-5.5`) and the reviewer (`anthropic/claude-opus-5.5`) both become Neon; a job that named `anthropic/claude-haiku-5.5` would get Hydrogen. A slug with neither route is refused as before.
- **Fallback: none, decided.** A Pi job uses the provider `MODEL_PROVIDER` selects and does not move to another inside a call or a session. Thinking and thought signatures belong to the provider that made them and Pi drops them when the model changes (measured above), and the worker registers one client per role when it starts. Pi's own retry still handles a transient error from the provider it is on. The consequence: with `MODEL_PROVIDER=anthropic` and an Anthropic key that is set but no longer funded, Pi jobs fail with Anthropic's error until `MODEL_PROVIDER` is changed to `gemini`, which is one line in `config/runtime.json` through an ordinary release. With no Anthropic key at all, the Claude slugs go to their stand-ins without a change.
- **What the host changes in a request.** Two values, as on the Anthropic route: `maxOutputTokens` is capped at the role's allowance, and `thinkingLevel` is set to the job's effort. Pi sends its session's level there, and the lowest level for a call it wants made without thinking; the job's effort replaces either.
- **What the host refuses.** The box is untrusted on this route as on the other, so the request must hold only what Pi sends. A part with a file URI would make Google fetch an address the box chose; Google-run tools (search, URL context, code execution), cached content and response schemas turn on paid or server-side features; a forced function call (`ANY`, or a list of allowed functions) is the cheap way to make a reviewer emit an approval. All are refused by name before any call. This is a difference from stock Pi's freedom, with journal 190's reason.
- **Output limit.** The worker sets Pi's output limit for the model to the job's allowance, which is 128,000 for the coder. Google refuses a request for more than a model's 65,536, so for a Google model the worker takes the smaller of the two. The Anthropic path is unchanged.
- **The record keeps Google's shape.** `coding_model_calls.result` and the sealed copy hold the response as Google streamed it (candidates, parts, usage), with consecutive pieces of the same text joined as Pi joins them. Converting it to Anthropic's shape would be a second copy of the conversion not chosen above. The reviewer proof reads the `report` call from whichever shape the sealed reply has.

## Implementation and review

Worker (`coding_runtime_pi`):

- `src/model.ts`: `nativeModel(config)` looks the id up under Pi's `anthropic` and `google` catalogues and registers that entry with Pi's own client for its API. For Google it adds `/v1beta` to a gateway base URL and limits the output to the model's own. `anthropicModel` remains, for the standalone CLI and its tests, and is the same code with the family fixed.
- `src/tools.ts`: `find` matches a pattern without a slash against file names at any depth and drops a leading `./`, as Pi's description of the tool now says ([Pi 1.10.0](#pi-1100)).
- `package.json` and both lockfiles: `@earendil-works/pi-ai` and `@earendil-works/pi-coding-agent` 1.5.2 → 1.10.0, changed with `kite install … -E`.

Host:

- [`src/coding/pi-gemini.ts`](../../src/coding/pi-gemini.ts) (new): `generateRequest` (the checks and the two pinned values), Google-shaped refusals and relayed errors, `assembleGenerateStream` (the host's copy of the stream, read into one response) and `geminiReport`.
- [`src/coding/controller.ts`](../../src/coding/controller.ts): `piMessages` is split. The queue for the job's model slot, the claim, cancellation, the deadline, the relay and the record are one private `piCall`, used by `piMessages` (Anthropic, unchanged checks and send) and the new `piGenerate` (Gemini). `piRoute` gives a model's route, Anthropic first; `assertDirectPiModels` and the assignment's `nativeModels` use it. A route serves only the models routed to it: the Messages route refuses a model Gemini serves, and the Gemini route one that Anthropic serves. `hasPiReviewerProof` also reads a Google response. `model_usage` and `model_progress` name the provider (`Anthropic` or `Gemini`), and a Gemini usage record carries `servedModel` and `usage.route: "gemini-direct"`.
- [`src/coding/api.ts`](../../src/coding/api.ts): `POST /coding/worker/:id/pi/{coder,reviewer}/v1beta/models/<id>:streamGenerateContent`, authenticated before the body is parsed by the capability in `x-goog-api-key`, with the Messages route's body limit.
- [`src/gemini.ts`](../../src/gemini.ts): `GeminiGenerateGateway` sends a request as given with the host's key and returns Google's raw response; `geminiUsage` is exported and prices the call from the policy's list prices, as it does for the rest of Chief. [`src/model-router.ts`](../../src/model-router.ts): `geminiRoute`, the Gemini step for a model only when no Anthropic step comes first. [`src/main.ts`](../../src/main.ts) builds the gateway when `GEMINI_API_KEY` is set.
- `src/coding/rejection-reason.ts`: "Pi coding model has no Gemini route" is `model_not_direct`. The refusal of an unroutable model now reads "Coding jobs call their models directly at Anthropic or Gemini, and … is not a model Chief calls directly".

Tests:

- `coding_runtime_pi/tests/native-protocol.test.ts`: a real Pi session against a Gemini stand-in (URL, key header, body fields, the 65,536 cap under a 128,000 allowance, the first response replayed with its thought summary and signature); the catalogue choosing the client; a Claude session continued on Gemini. `tests/gemini-sse.ts` is the stand-in's stream. `tests/runtime.test.ts`: `find`'s contract.
- `tests/coding-pi-gemini.test.ts` (new, 10 tests): the relay byte for byte with only the two pinned values changed, and the record with its cost; 18 refused request shapes, a wrong model in the URL and a cache-warming purpose; each route refusing the other's models; a job accepted with only a Gemini route and refused with none; a relayed 429 with `retry-after`, a 503 and a failed connection; a cut stream and an error inside a stream; the stream reader on split frames; a reviewer approval from Gemini as proof for its candidate only; a real Pi session through the real route and `GeminiGenerateGateway` to a stand-in (the host's key upstream, never the capability); and Pi's own compaction call.
- `tests/model-router.test.ts`: `geminiRoute`. The three assertions on the refusal text were updated.

No database, Compose or configuration change.

**Independent review (Claude Opus 5.5, 13 December 2026).** The first head, `0d8411d9`, was approved with no required fix. The reviewer read the diff and Pi 1.10.0's source, compared the old and new call paths line by line and both lockfiles entry by entry, and ran no test suite. Its optional notes, and what was done with each:

- **A request with no `maxOutputTokens` was given the role's allowance**, which can be more than the model allows. Pi always sends the field, so the host now refuses a request without it. Done, with a test.
- **The profile script's limitation was understated** in this entry. Corrected under the known limitations.
- **Google's error bodies are relayed as they are**, and Google's error details can name the project number, though never the key. Accepted, as Anthropic's error bodies are (journal 190): Pi reads the error text. Added to the known limitations.
- **The worker's `find` differs from stock in two more ways** (dotfiles and letter case). They predate this change; added to the follow-ups.
- **The live list lacked the way back**, a session begun on Gemini and continued on Claude, and a long silent thinking phase under the gateway's default fetch timeouts. Added.

The verdict on the corrected head is recorded on the pull request and copied here at release closure.

## Pi 1.10.0

Read from the release notes and checked in the built source. Nothing here needed a change on the Anthropic route.

| Upstream change                                                                                                                                                                                                                                     | What it meets in the runtime                                                                                                                                     | Outcome                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| The Anthropic client's request building is unchanged; its stream reader moved to a shared decoder (1.6.1). Message threads are on for any provider whose base URL is on `api.anthropic.com` (1.6.0)                                                 | The host's allowlist ([journal 190](190-pi-native-anthropic-protocol.md)). The worker's base URL is the host, so threads stay off                                | No change; the allowlist's comment was updated                        |
| `find`: the pattern is relative to the search directory, one without a slash matches file names at any depth, and a leading `./` is dropped (1.6.0)                                                                                                 | The worker's own `glob` (the box has no `fd`) matched the pattern against the whole relative path, so `*.ts` found only files at the top of the search directory | Changed, with a test. The same kind of drift as `grep` in journal 203 |
| The system prompt names the model in a `model` section (1.9.1)                                                                                                                                                                                      | It reads "You are powered by the model Claude Opus 5.5 (id: claude-opus-5-5, provider: runtime)"; the host passes system text through                            | No change. The prompt text differs                                    |
| More errors count as retryable: a closed connection, bare socket codes, Anthropic `api_error` stream events, HTTP 525 (1.6.0 to 1.8.0)                                                                                                              | The worker's eight retries through the host                                                                                                                      | No change; more failures are retried                                  |
| Tool calls skipped by an abort mid-batch get an "Operation aborted" result (agent-core 1.6.0); a second `prompt()` in the same tick queues (1.8.0)                                                                                                  | The runtime aborts to pause or cancel and keeps the session; its prompts are sequential                                                                          | No change                                                             |
| `SessionManager.open(path)` without a session directory uses the default one (1.8.0); `SettingsManager` notice and telemetry accessors removed (1.6.1, 1.7.0)                                                                                       | The runtime passes the directory and uses none of the accessors                                                                                                  | No change                                                             |
| Cache warming and compaction: same requests; only notices and the size estimate changed                                                                                                                                                             | The `cache_warm` label and the host's replay check                                                                                                               | No change                                                             |
| Google client: `@google/genai` 2.21.0 → 3.6.1, `xhigh` sent as `XHIGH`, URL-safe thought signatures kept, a blocked prompt no longer retried                                                                                                        | The new Gemini route                                                                                                                                             | Built against this version                                            |
| Dependencies: undici 8.12.3 → 8.12.4, minimatch 11.0.3 → 11.0.9, cross-spawn 7.0.6 → 7.1.2, openai 7.19.0 → 7.59.0, ws 8.22.0 → 8.23.2 where Pi resolves it, `@aws-sdk/credential-provider-node` added under `pi-ai`; Node engine still `>=22.19.0` | Both lockfiles, compared entry by entry with main by script: nothing else changed                                                                                | undici 8.12.4 closes the six advisories journal 203 left open         |

**Measured, 13 December: OSV**, every package version of each lockfile sent to `https://api.osv.dev/v1/querybatch`. `coding_runtime_pi/package-lock.json`: one, minimatch 11.0.9, GHSA-3924-r96c-gp9w (low, published 4 December, fixed in 11.0.10). Pi 1.10.0 pins 11.0.9 exactly and Kite has no overrides. Pi uses minimatch for package filters and model-scope patterns, and for `find` on Windows only ([journal 203](203-pi-1-5-2.md)). `package-lock.json` also returns the hono and zod findings of journal 203 and one that this change did not bring: ws 8.22.0, GHSA-37g9-w4hg-h9qr (high, published 1 December, fixed in 8.23.0), which comes from the gateway's own dependencies.

Pi 1.10.0 was published on 11 December 2026, two days before this change.

## Verification and outcome

Run on 13 December 2026 on a Mac with Node 22.23.4, before the branch was rebased onto `1ae5b7d9` (which changed documents only):

- **The whole check.** After a clean `kite ci` from both lockfiles, `kite run check` exited 0 in 2 min 55 s: 2,151 TypeScript tests with one skipped, 85 script tests, the Python tests (62 in the coding runtime) and the Pi runtime's own check (59 tests, four of them new). `kite run format:check` passed.
- **An earlier run of the same check failed** in `evals/coding/test_benchmark.py`. It had been started with Homebrew's Python, which cannot run the Python fixtures on this Mac; with the project's Python environment first on `PATH` it passed. Not related to the change.
- **The new host tests failed on their first run**, four of ten, because the tests read events in the order of a random id. They read them in time order now, and three runs in a row passed.
- **Pi 1.10.0 before any change of ours:** the runtime's 55 tests and the host's 61 Pi tests (`coding-pi-messages`, `coding-one-session`, `coding-pi-bridge`), which run real Pi sessions through the host's Anthropic allowlists, passed unchanged.
- **Not run locally:** the Linux process guard and the container smoke; CI's container job runs them on the pull request. The one skipped test is `tests/box-docker.test.ts`, skipped on main too.

**Tested with stand-in servers only. These need a run with a real Gemini key before anyone relies on the route:**

- Google accepting Pi's request as the host relays it: Pi's own tool declarations, `VALIDATED` function calling, thought summaries (`includeThoughts: true`) beside the thinking level, and 32,000 to 65,536 output tokens, on Neon and on Hydrogen.
- The real stream through the relay: its framing, where thought signatures arrive, whether a function call carries an id, and the last frame's usage. The host's reader and Pi's must both finish it.
- Thought-signature replay over several tool turns, and after Pi compacts a session.
- A session begun on Claude and continued on Gemini. Pi sends the earlier calls without signatures and without the placeholder that Chief's adapter adds. Google checks the signatures of the current turn's calls, so a job that changes provider in the middle of a tool loop may be refused; one that changes between turns should not be. Neither is known.
- The way back: a session begun on Gemini and continued on Claude. Not measured even against a stand-in.
- Real error replies through the relay and Pi's retry of them: a 429 and its delay, a 503, a bad key, an unfunded account.
- A long thinking phase. `GeminiGenerateGateway` uses Node's built-in fetch, which gives up after 300 seconds without a byte ([journal 190](190-pi-native-anthropic-protocol.md)). Anthropic sends pings while it thinks; whether Google sends anything during a long silent phase is not known.
- One whole coding job on Neon: its quality, time and cost are unmeasured.
- A reviewer on Neon is the same model as the coder. The owner chose the stand-ins in journal 239 for Chief's own calls; whether a Neon coder reviewed by Neon is acceptable for owner-merge jobs is a decision this change does not make.

> **Update, 30 December 2026:** the first three items were run once, on Neon only, at 32,000 output tokens and without compaction; the rest were not. See the [live check](#live-check--2026-12-30).

Known limitations:

- A job opened on a worker image built before this change cannot run on Gemini: its worker knows only the Anthropic client and stops with "Pi's catalogue has no Anthropic model gemini-4-neon". Such a job must be moved to the new image (`upgradeWorker`, or by dropping the old image from `previousImages`, [boxes](../boxes.md#phase-6-codebuild-removed)) before the provider changes.
- A release that changes `MODEL_PROVIDER` while a Pi job is running ends that attempt's model calls: the worker keeps calling the route it started on and the host now refuses it (`model_not_direct`). The job's next attempt gets the new route.
- `scripts/coding-job-profile.sql` reads Anthropic's shapes, so for calls Gemini served it shows nothing or the wrong thing in its tool sections (`tool_use` blocks), its per-call context and 1-hour cache-write columns (Anthropic `usage` fields in the stored response), the cache-warming `shape` flag and the inbox ids it finds in `request.messages`. Its cost and token section reads `model_usage`, which has the same shape on both routes.
- Google's error replies reach the box as Google sent them, because Pi reads the error text to decide what to do. Google's error details can name the project number; they do not carry the key.
- The computed cost does not model the cache-write charge Google announced for 12 January 2027 (journal 239).

### Release closure — 2026-12-23

[PR 596](https://github.com/akhilvuputuri/chief-agent/pull/596) merged as `cb0d8dd0` on 23 December 2026 at 14:30 UTC, at the head the independent reviewer (Claude Opus 5.5) approved, `9df3ce2d`, with CI green on that head (run 49131218043). Main's `checks` run 51356685045 and `release` run 51357772335 succeeded, and `kite run release:status` reports the exact commit deployed with startup health passing at release time. An ordinary release: no database or Compose change.

- **What the release changed in production:** the gateway has the Gemini route for Pi jobs and the shared call path. Until the key rollout it had no Gemini key, so every Pi model kept its Anthropic route. The key rollout (PR 590, `355f3c27`, `release` run 51360864697) followed the same day; `MODEL_PROVIDER` is still `anthropic`, so the Claude slugs still go to Anthropic.
- **Not done by this release:** the worker image. New jobs still start on `sha256:5c55ed31…` with Pi 1.5.2, whose worker knows only the Anthropic client. The image pin is delivered with the Pi 1.11.0 image of [journal 246](246-pi-1-11-and-the-5-6-coding-models.md).

  > **Update, 24 December 2026 ([journal 246](246-pi-1-11-and-the-5-6-coding-models.md)):** the image built from `5bd1a7ed`, `sha256:b6d3fa25…`, carries this change's worker with Pi 1.11.0, and is pinned by the second step of that entry; tested, not yet released.

  > **Update, 24 December 2026 ([journal 246](246-pi-1-11-and-the-5-6-coding-models.md#update-24-december-2026-the-second-step-is-live)):** the pin is live in `9f29830c`. A new job's worker can now run Pi's Google client, so the image no longer stands between a Pi job and the Gemini route; `MODEL_PROVIDER` is still `anthropic`, and the live checks of that route are still not run.

- **Not read:** the host, in the session that wrote this closure. No coding job has used the new call path's Gemini half, and none of the live checks above has been run.

### Live check — 2026-12-30

One real Pi coder session ran through the host's Gemini route to the real Gemini API on 30 December 2026 at 16:13 UTC, with the owner's AI Studio key and on the owner's approval. It is one session of five model calls, so every statement below has n = 1.

How it was run:

- From a development Mac at `802fa0e2`. `main` was eight commits ahead. None of them changes the Pi call path, the Gemini gateway, the model policy, the Pi runtime or a lockfile; their one change to `src/coding/controller.ts` is in the statements that return a parked pull request to its checks.
- A test of the same shape as the stand-in test "a real Pi session runs through the host to Gemini" in `tests/coding-pi-gemini.test.ts`, with two main differences: `GeminiGenerateGateway` called `generativelanguage.googleapis.com` with the real key, and the route came from `resolveGeminiModel("google/gemini-4-neon")` on the reviewed policy. The host route, its checks, the shared call path and the recording were the real ones; Pi was 1.11.0; effort was medium and the output cap 32,000 tokens.
- The workspace was a synthetic repository of two files, `sum.js` with a subtraction where an addition belongs and `check.js` that fails because of it. The prompt said that `node check.js` fails, named `sum.js` as where to find the cause, and asked the coder to fix it, run `node check.js` and report. The test would have stopped itself after 15 calls to Google.
- The worker was a local process on the Mac running the model's commands with the local executor, not the pinned worker image in a box. The test file was not committed; the key was read from its file inside the test process and appears in neither the run's summary nor any recorded call (the test asserts both).

Measured:

- **Accepted.** Five requests, five HTTP 200 replies, whose response headers arrived after 2.1 to 4.6 seconds (the time to the end of each stream was not measured); the session took 17.9 seconds and ended `completed`. The host refused nothing (no `worker_request_rejected` event) and recorded all five calls as `complete`.
- **What Google accepted, as the host relays it:** Pi's eight tool declarations (`read`, `grep`, `find`, `ls`, `edit`, `write`, `bash`, `report`), `functionCallingConfig.mode` `VALIDATED`, `thinkingConfig` with `thinkingLevel` `MEDIUM` and `includeThoughts: true`, and `maxOutputTokens` 32,000.
- **Served by** `modelVersion` `gemini-4-neon` on every response, `serviceTier` `standard`.
- **Tool calls over five steps:** `ls`; two `read` calls in one response; `edit` of the one line; `bash` with `node check.js`, which printed `ok`; `report` with kind `done`. Every function call carried an id (`call_` and digits). Optional parameters the model did not use arrived as `null` (`limit`, `offset`, `timeout`), and Pi's tools ran with them.
- **Thought signatures:** each response carried one, 340 to 444 characters, on its first function call; the second of the two parallel `read` calls had none. Every later request replayed the earlier signatures unchanged and in order, four of them by the fifth request, and Google accepted each.
- **No thought summary came back**, although `includeThoughts` was true. Thinking was 15 to 35 tokens a call, so this says nothing about a long thinking phase. Each response ended with an empty text part, which Pi does not send back.
- **Usage:** the prompt grew from 2,923 to 3,364 tokens. From the second call Google reported cached prompt tokens (824, 945, 1,139 and 1,251) with no cache request from Chief or Pi. Output with thinking was 44 to 121 tokens a call.
- **Cost by Chief's own record:** $0.0408 for the five calls (`model_usage` events, route `gemini-direct`, provider `Gemini`, at the policy's $3, $15 and $0.15 per million tokens). Not compared with Google's bill.
- **Result:** the workspace's diff is the one-line fix, `return a + b;`.

What this covers of the list under "Verification and outcome", and what it does not:

- **Covered, on Neon at 32,000 output tokens:** Google accepting Pi's request as relayed; the real stream through the relay, read to its end by the host's reader and by Pi's; where signatures arrive, that function calls carry ids, and the last frame's usage, which came on all five calls; signature replay over four tool turns.
- **Still not run:** Hydrogen and Helium; an output cap above 32,000, where a real coder on Neon asks for 65,536 (the configured 128,000, lowered to the model's limit); replay after Pi compacts a session; a session that changes provider, in either direction; real error replies and Pi's retry of them; a long thinking phase; a reviewer call; a whole coding job in a worker box on the pinned image, with its quality, time and cost.

The summary of the run, the raw recorded rows and the test file are in the session's notes folder, not in the repository. The summary's request fields are empty, because the test read the wrong field of a recorded row. What is said above about the requests (the tool declarations, the function calling mode, the thinking and output settings, the replayed signatures), the function call ids, the empty text part not being sent back and the `ok` that `node check.js` printed was read from the raw rows.

## Deployment status

Not released. In order:

1. Release this change on the gateway (an ordinary release: no database or Compose change). The image pinned today still works, because the assignment is unchanged and the Anthropic route behaves as before.
2. Build the worker image from that commit and pin it in `config/coding-pi.json` and `config/boxes.json` by the procedure in [boxes](../boxes.md#phase-6-codebuild-removed) ("Re-pinning the Pi worker image"), keeping the present image in `previousImages` while a job is open on it. From then new jobs run Pi 1.10.0, on Anthropic.
3. The Gemini key rollout (draft PR 590, which holds journal 240 on its branch) and the live checks above.
4. The switch: `MODEL_PROVIDER` to `gemini` in `config/runtime.json`, with no Pi job running.

## Coding-harness learning record

Recorded in [coding-agent lessons](coding-agent-lessons.md) under "A second provider for Pi jobs".

## Follow-up and next iteration

- Steps 1 to 4 above, and the live list.
- An owner decision before the switch: the reviewer's model when the coder is Neon.
- `scripts/coding-job-profile.sql`: read Google's response shape as well as Anthropic's (tool calls, usage columns, inbox ids).
- ws 8.22.0 in the gateway's lockfile is flagged by GHSA-37g9-w4hg-h9qr; whether the gateway's WebSocket use is reachable by it has not been checked. Not part of this change.
- Upgrade Pi again when a release pins minimatch 11.0.10 or later.

  > **Update, 23 December 2026 ([journal 246](246-pi-1-11-and-the-5-6-coding-models.md)):** Pi 1.11.0 pins minimatch 11.0.13 and the runtime moves to it; tested, not yet released.

- The worker's `find` and `grep` are copies of part of stock Pi and will drift again (journal 203's follow-up stands). Two differences in `find` found in review and left: stock matches dotfiles with `*` and matches an all-lowercase pattern without regard to case; the worker's does neither, so `*rc` misses `.npmrc`.
