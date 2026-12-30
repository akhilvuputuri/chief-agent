# Model providers

Chief has two model pathways: OpenRouter, which every call used until November 2026, and the Anthropic Messages API called directly with a Claude Console key. Both stay supported. Which one serves a call is decided per model when the gateway starts, from reviewed configuration and the presence of a key. See [journal 160](journey/160-direct-anthropic-provider.md) for why and what is still unverified.

> **Update, 13 December 2026 ([journal 239](journey/239-gemini-direct-provider.md)):** a third pathway exists: the Gemini Developer API called directly with a Google AI Studio key. Each model now has an ordered chain, Anthropic direct, Gemini direct, OpenRouter, and `MODEL_PROVIDER` chooses where it starts. Tested with mocked responses; not yet verified against the real API; not released. See [Gemini direct and the provider chain](#gemini-direct-and-the-provider-chain-13-december-2026).

**State (11 November 2026):** the adapter merged as `a7c1993` (PR #441), tested with mocked requests and verified live against the real API with a temporary key on 11 November 2026 ([live verification](#live-verification-11-november-2026)); it is inert in production. The owner decided on 11 November 2026 to switch to the direct route, and the enabling change is prepared ([journal 161](journey/161-enabling-direct-anthropic.md)): the two Compose lines, `BASE` set in the rollout script, Chief's 32,000-token output allowance (also for the nightly learner and the judge), and Opus 5.5 for every Pi coding role with a 64,000-token reviewer. Not merged or rolled out yet: production has no `ANTHROPIC_API_KEY`, so every call still goes through OpenRouter. The live runs used a stand-in for OpenRouter and no Docker sandbox, so the real OpenRouter fallback and the production role mix remain unverified.

> **Update, 11 November 2026, live:** the direct route is on in production from `ef825c4` (PR 442), and a live Opus 5.5 call went direct with no fallback. Details in [journal 161](journey/161-enabling-direct-anthropic.md).

## How a model is routed

> **Update, 11 November 2026 ([journal 164](journey/164-claude-models-everywhere.md)):** Sonnet 5.5 and Haiku 5.5 are mapped as well. The `fast` agent tier (the default) is `anthropic/claude-haiku-5.5` and the judge is `anthropic/claude-opus-5.5`, so with a key every model in the policy goes direct. The search helper (`SEARCH_MODEL`, set by Compose) and the Python squad stay on OpenRouter. Text below this note describes the state before it.

Every model the gateway builds goes through `ModelRouter.modelFor(slug)` in [`src/model-router.ts`](../src/model-router.ts): the main model, the media model, agents and research specialists, the nightly learner and judge, and the coding controller's model factory. The coding factory is the whole coding pathway: Pi and the Python squad sandboxes never hold a provider key and send every model call to the host proxy, which uses that factory.

> **Update, 13 November 2026 ([journal 190](journey/190-pi-native-anthropic-protocol.md)):** Pi coding jobs no longer go through `modelFor` or its OpenRouter fallback. The host relays Pi's own Anthropic Messages requests with the direct route's key and prices (`ModelRouter.anthropicRoute`), and a Pi job or coding model choice without a direct Anthropic route is refused. The legacy coding workers keep the routing described here.

> **Update, 13 December 2026 ([journal 241](journey/241-pi-coding-on-gemini.md)):** a Pi coding job's model may also be served by Gemini. The host relays Pi's own Google `generateContent` requests with the Gemini key when Gemini is the first direct step for the job's model, still without `modelFor` and without a fallback. See [Pi coding on Gemini](#pi-coding-on-gemini-13-december-2026). Tested against stand-in servers; not released and not verified against the real API.

> **Update, 30 December 2026 ([journal 241](journey/241-pi-coding-on-gemini.md#live-check--2026-12-30)):** one real Pi coder session ran through this route to Gemini 4 Neon. Google accepted all five calls as the host relays them, thought signatures were replayed over four tool turns, and the calls cost $0.04 by Chief's record. Still not verified: Hydrogen and Helium, an output cap above 32,000 tokens (a real coder on Neon asks for 65,536), compaction, a change of provider in a session, error replies, a long thinking phase, a reviewer call and a whole job in a worker box.

> **Update, 13 December 2026 ([journal 239](journey/239-gemini-direct-provider.md)):** there are three pathways, not two. After the Anthropic step a model may have a Gemini direct step (a mapped `google/` model, or a slug with a Gemini stand-in, with `GEMINI_API_KEY` set), then OpenRouter. `MODEL_PROVIDER` also accepts `gemini`. The conditions below still decide the Anthropic step; the Gemini step's are in [Gemini direct and the provider chain](#gemini-direct-and-the-provider-chain-13-december-2026). Not released.

A slug goes **direct** only when all of these hold:

1. `MODEL_PROVIDER` is `anthropic`. The code default and `config/runtime.json` are both `anthropic`, so this is inert until a key arrives.
2. `ANTHROPIC_API_KEY` is set in the gateway's environment. A Console key that is not scoped to a workspace also needs `ANTHROPIC_WORKSPACE_ID` (below); without it every direct call is rejected and falls back.
3. The slug is listed in `config/model-policy.json` under `providers.anthropic.models`.
4. Its listed input and output prices are within the effective price ceilings (`priceCeilings` in the same file, $4/$20 today).

Otherwise the slug uses the OpenRouter adapter exactly as before, with the same `max_price` ceilings. Today only `anthropic/claude-opus-5.5` is mapped. With a key it would serve the main model, the `standard` agent tier (which the learner uses) and the coding reviewer (`reviewerModel` in `config/coding.json` and `config/coding-pi.json`); from the enabling change, also the Pi planner and coder (`leaderModel` and `model` in `config/coding-pi.json`). The `fast` tier (Gemini), the judge (GPT-6.1 Sol) and the Python squad's DeepSeek leader and coder (`config/coding.json`, not used by new jobs) stay on OpenRouter.

These always stay on OpenRouter, whatever the setting: other vendors' models, web search and the search helper, embeddings (recall and mail recall), the Jev pickers and shadow decisions, the coding model catalogue check, and agentwatch's judges. `OPENROUTER_API_KEY` therefore remains required.

> **Update, 24 December 2026 ([journal 259](journey/259-remove-shadow-and-picker.md)):** the Jev picker and shadow decisions are removed. Jev still answers the pushback question and classifies links, on OpenRouter.

The adapter keeps the OpenRouter slug as the model name, so journals, settings, coding jobs and logs see the same `model` either way. Conversations can move between pathways and models: thinking blocks produced on the direct route are stored in `reasoning_details` under their own tag (`anthropic.thinking`, format `anthropic-direct-v1`), replayed only on the direct route, and removed before every OpenRouter request, whatever the model's vendor (a conversation can continue on Gemini or GPT after a model switch). A request with no such entries reaches OpenRouter unchanged: the same message array and objects.

## The direct adapter

`AnthropicDirect` in [`src/anthropic.ts`](../src/anthropic.ts) uses the official `@anthropic-ai/sdk` against `https://api.anthropic.com`, always streamed, with SDK retries off (callers own retries, as with OpenRouter) and SDK logging and telemetry off. The SDK also reads `ANTHROPIC_CUSTOM_HEADERS` (one `Name: value` per line) from the process environment and adds those headers to every request; the gateway does not set it, and Compose does not pass it.

- **Request:** Chief's OpenAI-style messages become an Anthropic request: leading system messages become `system` blocks, tool results become `tool_result` blocks (an empty or whitespace-only result is sent without `content`, which the API allows), a mid-conversation system message that the API would reject becomes a `<system-reminder>` in a user turn, and consecutive same-role turns merge. It sends adaptive thinking, `output_config.effort` from Chief's per-message effort, `prefix_mismatch_behavior: "drop_block"` (beta `thinking-binding-controls-2026-08-01`, the only beta sent) and three explicit cache marks: the first leading system block, the owner's current message and the last block before the per-call state message (the last block when there is no state message). Chief opens every request with two system messages, the stable instructions and memories and then a per-turn summary ([context](../src/context.ts)); only the first is marked, so its cache entry survives a changed summary. Unlike `cacheHints` on OpenRouter, no top-level automatic mark is sent: it would land on the trailing state message, which changes every call, and pay a cache write on it each time (reported from live measurement by another session; not repeated here).
- **Tool-call ids:** the API accepts only `tool_use` ids matching `^[a-zA-Z0-9_-]+$` (measured: HTTP 400 for `functions.memory_set:0` and `call_abc|fc_68f0`, ids other providers return through OpenRouter that stay in history for about 20 turns). Such an id is mapped deterministically, the same way in `tool_use.id` and `tool_result.tool_use_id`, to its sanitized form plus a 16-character hash (at most 57 characters). Valid ids, including every id this API returns, are sent unchanged, and the ids returned to Chief are always the API's own. A per-turn id that recurs in later assistant turns (such as `functions.memory_set:0`) therefore appears more than once in one request; that is accepted (measured 11 November 2026: the same `tool_use` id in two assistant turns, mapped-style or native-style `call_1`, got HTTP 200, while the same id twice within one assistant turn got HTTP 400 `tool_use ids must be unique`, which a mapping cannot introduce), so ids are not renumbered.
- **Workspace:** with `ANTHROPIC_WORKSPACE_ID` set (`wrkspc_` followed by letters and digits, checked at startup), every request carries the `anthropic-workspace-id` header. A key that is not scoped to a workspace needs it; a workspace-scoped key does not. It is an identifier, not a secret, but lives in the private environment beside the key, not in `config/runtime.json` ([configuration](configuration.md)).
- **No server-side refusal fallback:** the request never sets `fallbacks` or the `server-side-fallback-2026-07-01` beta. That opt-in can serve a refused call on Opus 5 or Opus 4.8 at $5/$25 per million tokens, above the owner-approved $4/$20 ceilings, keeps routing later turns there, and this adapter would price those tokens at Opus 5.5's rates. `fallback` blocks stored by earlier test data in `reasoning_details` are ignored and never replayed.
- **Response:** an OpenRouter-shaped generation. Finish reasons map to OpenRouter's values (`refusal` to `content_filter`). Usage reports input as uncached + cache reads + cache writes, with `cached_tokens`, `cache_write_tokens`, `reasoning_tokens`, a `cost` computed from the policy's prices, `route: "anthropic-direct"` and `thinking_dropped` (how many earlier thinking blocks the API dropped).
- **Rejected thinking replay:** if a request that replayed stored thinking gets an HTTP 400 before any output (a corrupted block, or a key that now belongs to an account the blocks are not bound to), the adapter retries once on the direct route without the thinking blocks, keeping text and tool calls. The decision is structural (the status, the error being classified `rejected`, and whether thinking was replayed), never the provider's message; the beta-enrollment 400 is not retried. A successful retry marks usage `replay_dropped: true` (logged as `replayDropped`); a failed one carries `replayDropped` in its diagnostics and surfaces as `rejected`, so the router falls back. After a successful retry, the blocks replayed in the rejected request are remembered in process (by the call's scope, below, and a hash of each signature; at most 1,000, least recently used first; calls without a scope share one separate namespace) and are not replayed again, so a permanently rejected block costs one failed request rather than one on every later call. Since later requests then leave out exactly what the retry left out, the blocks the retry returned keep their state message (below).
- **Progress:** with streaming progress on (coding calls), every received chunk reports progress, including the `ping` events the API sends during a long thinking phase, which the SDK itself drops. Without that, the coding controller's 90-second idle timer could abort a call that is only thinking. A failing progress report on that path is ignored; progress on model output is reported as before. Pings never count as model output, so fallback safety is unchanged. (OpenRouter's stream reader, by contrast, does not count its SSE keepalive comments as progress.)
- **Refusal:** `stop_reason: "refusal"` fails the call as non-transient `refusal`, discarding partial output. It is not a provider fault, so it never falls back to OpenRouter.
- **Failed but billed:** a refusal, an incomplete (`length`) response under `requireComplete`, an empty response or a response without a stop reason fails after a complete response was received and billed. Its error diagnostics carry the normalized `usage` (tokens, cost, `route`), its spending charge is settled as for a success, `model.failed` log lines and failed spans carry its tokens and cost, and a coding job records it as a `model_usage` event marked `incomplete: true`.
- **Truncated tool call:** when a response stops at its output allowance (`max_tokens`) inside a tool call, the SDK's tolerant partial-JSON parse yields valid-looking but truncated input (measured: `{"key":"poem"}` with the long `value` silently dropped), which Chief's ordinary loop would run. The adapter instead returns that last call's raw streamed input text, as OpenRouter does; it fails `JSON.parse`, so the loop reports a tool error to the model and never runs it (text that happens to parse loses its last character). Earlier, complete calls in the same response keep their parsed input. Coding calls (`requireComplete`) reject a `length` response outright, as before.
- **Wire size:** complete-response (coding) calls bound the stream at the larger of 1.6 MB and 1 KB per allowed output token, as OpenRouter's stream reader does; beyond that the call fails as non-transient `malformed`.
- **Thinking continuity:** the API binds each thinking block to the exact request prefix it was generated after, and drops a replayed block whose prefix differs (`drop_block`, reported as `thinking_dropped`). Chief ends every request with a per-call state message ([context](../src/context.ts)) and rebuilds it on the next call, so the state message that preceded a block was gone on the next call: measured 11 November, 73 of 73 replayed in-turn blocks were dropped with `prefix_binding_mismatch`. The adapter now remembers, per returned thinking block, the exact state message its request ended with, and when that block is replayed it puts that state message back where it was, as a mid-conversation system message between the preceding user turn (the tool results, or the owner's message on a turn's first call) and the assistant turn, so the prefix is rebuilt byte for byte. A state message still in place is not duplicated; the memory is per process (at most 2,000 entries and 8 million characters, least recently used first, never logged), so after a restart blocks are dropped as before; a replay retried without thinking re-inserts nothing; and requests without a trailing state message (the coding loop, the learner) remember nothing.
- **State scoping:** each remembered state is keyed by a hash of the call's scope and the block's signature (or data). The scope is the host's spending scope (`src/spending.ts`): the owner and the run, which every owner run, agent and research child run and learner run sets and every call of one run shares. A state recorded in one owner's run is therefore never inserted into another owner's or another run's request, even one carrying a copy of the block (the coding worker API accepts arbitrary `reasoning_details` from sandboxes). Calls without a spending scope, which includes every coding call, record and insert nothing; their requests have no trailing state message from Chief anyway (the Pi and Python squad loops send only leading system messages). Previous turns' thinking is not lost by this: a new owner message is a new run, and Chief's history projection drops older turns' reasoning.
- **Thinking order:** Opus 5.5 can return thinking between visible blocks, such as a short thinking block before each tool call. Each stored entry records `position`, the index of the visible block it preceded in the list Chief stores, `[text (when non-empty), tool_calls[0], tool_calls[1], …]` (the list's length when it came last; text counts as preceding it when any text block came before it in the response). Replay rebuilds the assistant turn in that order. Entries stored before the field existed, or with an invalid value, replay before every visible block, as before; a position past the end is clamped to the end. The entry keeps its tag and format, and still passes the coding API's `reasoning_details` shape. Chief keeps one joined text and the tool calls after it, so a response with text after a tool call cannot be rebuilt exactly; the text then goes first. In 15 live high- and max-effort responses with parallel tool calls on 11 November 2026, the API never interleaved: every response was one thinking block, then text, then the calls. Measured result in [live verification](#live-verification-11-november-2026): no drops, with cache reads unchanged or better. A tool list that changes within a turn (a child's final call offers only its report tool) still drops every block on that call, because the tools are part of the prefix.

## Fallback and cooldowns

> **Update, 11 November 2026 ([journal 164](journey/164-claude-models-everywhere.md)):** a fallback is no longer silent. Each direct failure that falls back sends the owner a Telegram message naming the fault, the model and when Chief tries Claude directly again; at most one message per fault an hour, the next counting the fallbacks it held back. Calls skipped during a cooldown send nothing. A rate limit now cools only the model that hit it, since Anthropic limits each model separately; the table's "every model" for `rate_limit` is out of date. To fail instead of falling back, set `"fallback": false` under `providers.anthropic`. A gateway that starts with `MODEL_PROVIDER=anthropic` while the main model is not direct (no key, or a price above the ceilings) also tells the owner, once per start.

> **Update, 13 December 2026 ([journal 239](journey/239-gemini-direct-provider.md)):** with a Gemini key the next step after a failed Anthropic call may be Gemini, serving the Claude slug through its stand-in, rather than OpenRouter. Gemini has its own cooldown, and the owner's notice names the failing provider and the next one. Not released.

With `fallback: true` in the policy (the committed value), a direct failure classified **before any output** retries once on OpenRouter for the same slug. A failure after output has started, any other error, or a call the caller has aborted surfaces as the direct error, and the caller's normal retry rules apply. If `OPENROUTER_API_KEY` were empty there would be nothing to fall back to.

| Fault         | Classified from                                                                                      | Cooldown                                             | Applies to      |
| ------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | --------------- |
| `auth`        | HTTP 401, `authentication_error`                                                                     | 600 s                                                | every model     |
| `permission`  | HTTP 403, `permission_error`                                                                         | 600 s                                                | that model only |
| `billing`     | HTTP 402, `billing_error`, `enforced_spend_limit_reached`                                            | 600 s                                                | every model     |
| `rate_limit`  | HTTP 429, `rate_limit_error`                                                                         | `retry-after`, clamped to 5–120 s (30 s without one) | every model     |
| `unavailable` | HTTP 5xx, `api_error`, `overloaded_error`, `timeout_error`, a transport failure with nothing emitted | none: each failing call falls back on its own        | that call       |
| `not_found`   | HTTP 404, `not_found_error`                                                                          | 600 s                                                | that model only |
| `rejected`    | HTTP 400, `invalid_request_error`                                                                    | none: each failing call falls back on its own        | that call       |
| `rejected`    | HTTP 400 with error code `organization_not_enrolled_in_beta` (it would fail every call)              | 600 s                                                | every model     |

A 413 (`request_too_large`) is deliberately unclassified: OpenRouter would send the same oversized request to the same model's limits, so it surfaces as the direct error. A beta value the account is not enabled for can also return a plain 400 without that error code; it is then an ordinary `rejected` fault, falling back on every call without a cooldown, and the `model.provider_fallback` lines show it. A prompt longer than the model's context window is a plain 400 too (measured 11 November 2026: HTTP 400 `invalid_request_error` with no `error_code` and no `details`, only message text, which is never matched), so it is classified `rejected` and falls back to OpenRouter, where it fails again; the SDK has no error class or code for it. During a cooldown the direct pathway is skipped and calls go straight to OpenRouter. Cooldowns are per gateway process and reset on restart. A fallback generation's usage carries `fallback_from: "anthropic-direct"`, `fallback_reason` and, when a cooldown caused it, `fallback_cooldown: true`.

## Observability

- **Startup:** `model.routes` (info) logs `modelProvider`, `anthropicKey` (presence only, never the key) and the route of each role: `mainRoute`, `standardRoute`, `fastRoute`, `judgeRoute`, `mediaRoute`.

> **Update, 13 November 2026 ([journal 183](journey/183-can-the-judge-be-trusted.md)):** `model.routes` also logs `judgeSecondRoute`, the route of the model that cross-checks a nightly sample of the memory judge's verdicts. With `openai/gpt-6.1-sol` it is `openrouter`: a deliberate, logged use of OpenRouter, not a fallback, so no fallback alert is sent for it. That model is sent learned facts and the owner messages they cite, not tool calls or replies.

> **Update, 13 December 2026 ([journal 239](journey/239-gemini-direct-provider.md)):** `model.routes` also logs `geminiKey` (presence only), and any route may be `gemini-direct`; `model.provider_fallback` gains `from` and `to`; `gen_ai.provider.name` is `gcp.gemini` on the Gemini route; Gemini charges are labelled `gemini-main`. Not released.

- **Failures:** direct `model.failed` lines carry `route`, `errorType` and `errorCode`, and, for a complete response refused after it was billed, `inputTokens`, `outputTokens`, `cachedTokens`, `cacheWriteTokens`, `reasoningTokens` and `costUsd` (numbers only). An aborted direct call logs the abort reason only, with no route: the adapter rethrows the caller's `signal.reason` unchanged, so the logging site cannot tell which pathway it was.
- **Fallback:** `model.provider_fallback` (warn) with `model`, `reason` (the fault), `cooldownS`, `httpStatus`, and the API's `errorType` (one of its fixed error types, such as `invalid_request_error`) and `errorCode` (a stable snake_case code such as `organization_not_enrolled_in_beta`) when present. Never provider message text. It is logged only when a direct attempt fails, not for calls skipped during a cooldown. Direct `model.failed` lines carry `errorType` and `errorCode` too.
- **Each call:** `model.completed` carries `route: "anthropic-direct"` on direct calls and `fallbackFrom: "anthropic-direct"` on a fallback; OpenRouter calls carry neither. Direct `model.failed` lines carry `route` too. `provider` is `anthropic` on the direct route. `thinking_dropped` and the fallback fields stay in the usage recorded in Postgres, not in the log line.
- **Traces:** `gen_ai.provider.name` is `anthropic` on direct spans (completed or failed) and `openrouter` otherwise, including fallbacks. A failed span carries token and cost attributes when its diagnostics carry usage (a refused, billed response).
- **Spending:** direct calls record their charge under `anthropic-main` (OpenRouter's is `openrouter-main`). See [cost controls](cost-controls.md#direct-anthropic-route).

```sh
AWS_PROFILE=chief-logs kite run logs:cloudwatch -- models --since 2h
AWS_PROFILE=chief-logs kite run logs:cloudwatch -- event --event model.provider_fallback --since 1d
```

The `models` query groups by provider, so direct calls appear under `anthropic`. The `event`, `run` and `errors` queries show `route`, `fallbackFrom`, `reason`, `cooldownS` and `errorType`; the `model.routes` fields still need a Logs Insights query that names them.

## Enabling it

Enabling needs two Compose lines in the gateway's environment, `ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY:-}` and then `ANTHROPIC_WORKSPACE_ID: ${ANTHROPIC_WORKSPACE_ID:-}`, plus the key (and, for an unscoped key, the workspace ID) in the private server `.env`. The automatic release refuses Compose changes, so this ships in its own PR through a reviewed operator procedure, modelled on the [Singapore keys rollout](singapore-open-data.md#key-rollout-procedure). It is deliberately not in the change that added the adapter.

The enabling PR ([journal 161](journey/161-enabling-direct-anthropic.md)) carries the two lines, `BASE`, and the owner's settings for the switch: `CHIEF_MAX_OUTPUT_TOKENS` (32,000) on every call of Chief's agent loop, 32,000 for the nightly learner's two passes and the judge (`LEARNING_LIMITS.reviewOutputTokens` and `procedureOutputTokens`, `JUDGE_LIMITS.outputTokens`), and Opus 5.5 planner and coder with `reviewerMaxOutputTokens: 64000` in `config/coding-pi.json`. The rollout script permits those `config/` and `src/` changes, as an ordinary release would; it refuses any `db/` change, any change to `scripts/cloud-release.py` and any Compose change beyond the two lines.

The key must be a long-lived Claude Console key for the account that will pay for production. The keys used for the 11 November tests were temporary; they are not for production and should be revoked in the Console.

### Key rollout procedure

`scripts/deploy-anthropic-key.py` is the one-time reviewed operator rollout, with offline tests in `scripts/test-deploy-anthropic-key.py`. Its `BASE` is `a7c199386c75ff8ac084d7a0e9462ca4fe810917`, the merge commit of PR #441 (the adapter). The rollout is valid only while the host's `RELEASE` equals that SHA; the script refuses any other. If any other release lands before the rollout, `BASE` must be changed to that live SHA in a reviewed PR. The script refuses to run while `BASE` is unset, and the offline test fails if `compose.yaml` carries the lines while `BASE` is unset.

**What the script checks and does:**

1. **Before anything changes:**
   - `BASE` is set and the server's `RELEASE` matches it exactly;
   - the private `.env` sets `ANTHROPIC_API_KEY` to a non-empty value, using the last assignment as Compose does and counting `KEY=""` or a comment as empty, and `ANTHROPIC_WORKSPACE_ID`, which is optional, is either empty or well formed (`wrkspc_` followed by letters and digits, as the gateway requires). It checks presence and format only; no value is ever printed, logged or written;
   - the archive matches the exact requested commit and contains no unsafe entries (no `.env*` other than `.env.example`, `.git` or `RELEASE`);
   - `db/` is unchanged, the trusted release handler (`scripts/cloud-release.py`) is unchanged, and `compose.yaml` differs from the live file only by the two lines `ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY:-}` and `ANTHROPIC_WORKSPACE_ID: ${ANTHROPIC_WORKSPACE_ID:-}`, in that order, directly after the gateway's `OPENROUTER_API_KEY` line.
2. **Then:**
   - builds the candidate image first, and checks the baseline is healthy;
   - refuses, without cancelling anything, while a run, pending conversation input, active coding job or pending coding cleanup exists; rerun it when idle;
   - tags the previous image `:rollback`, stops the gateway, switches `compose.yaml` and the image, starts the gateway, checks health, then publishes the source and writes `RELEASE`.
3. **On failure:** restores the previous application, source and Compose file and checks health; if that fails too, it stops and asks for operator inspection. It neither cancels nor replays owner work, and leaves the database alone.

**Steps.** `HOST` is the pinned Lightsail operator SSH alias ([lightsail.md](lightsail.md)) and `MERGE_SHA` the full merge commit of the enabling PR. Run from an up-to-date local checkout, except where marked "on the host".

1. **Before merging the enabling PR,** confirm that the PR #441 release is live and healthy. Once the enabling PR is merged, no other release can land until the rollout has run, so a missing baseline cannot be fixed by an ordinary release afterwards.

   ```sh
   kite run release:status -- a7c199386c75ff8ac084d7a0e9462ca4fe810917
   ssh HOST 'sudo cat /opt/hermes-companion/RELEASE'   # must print a7c199386c75ff8ac084d7a0e9462ca4fe810917
   ```

2. Run `python3 scripts/test-deploy-anthropic-key.py`, get the PR independently approved, and merge it. Its automatic release refuses the Compose change; that is expected and changes nothing.
3. Add the key to `/opt/hermes-companion/.env` (root, mode 600) from a local private file holding `ANTHROPIC_API_KEY=…` and, for a key not scoped to a workspace, `ANTHROPIC_WORKSPACE_ID=wrkspc_…`. The value travels over SSH standard input, never on a command line, in a log or in the chat. The leading newline guards against a `.env` without a final newline; Compose takes the last assignment, so remove any older `ANTHROPIC_*` lines first if there are any.

   ```sh
   { printf '\n'; cat ~/private/anthropic.env; } | ssh HOST 'sudo sh -c "umask 077; cat >> /opt/hermes-companion/.env"'
   ssh HOST 'sudo stat -c "%U %a" /opt/hermes-companion/.env'   # root 600
   ```

4. Archive the exact merge commit and transfer it with the reviewed script:

   ```sh
   git fetch origin
   git archive --format=tar -o /tmp/anthropic-release.tar MERGE_SHA
   git show MERGE_SHA:scripts/deploy-anthropic-key.py > /tmp/deploy-anthropic-key.py
   scp /tmp/anthropic-release.tar /tmp/deploy-anthropic-key.py HOST:/tmp/
   ```

5. Run it when Chief is idle (it refuses, without cancelling anything, during a run, pending input or an active coding job; rerun it later):

   ```sh
   ssh HOST 'sudo python3 /tmp/deploy-anthropic-key.py /tmp/anthropic-release.tar MERGE_SHA'
   ```

   On success it prints `{"deployed": "<sha>", "healthy": true, "anthropicKey": "configured"}`.

6. Verify the exact `RELEASE`, health, and that the key reached the gateway, printing only the word "present". On the host (`ssh HOST`):

   ```sh
   sudo cat /opt/hermes-companion/RELEASE
   curl -fsS http://127.0.0.1:3000/healthz
   sudo docker compose --project-directory /opt/hermes-companion -p hermes-companion exec -T gateway sh -c 'test -n "$ANTHROPIC_API_KEY" && echo present'
   sudo rm /tmp/anthropic-release.tar /tmp/deploy-anthropic-key.py
   ```

7. Dispatch the normal release for the same commit, which should be a no-op redeploy. That confirms later automatic releases accept the installed Compose file.

   ```sh
   gh workflow run deploy.yml --ref main
   kite run release:status -- MERGE_SHA
   ```

8. Run the [first live run](#first-live-run) checks, and revoke the temporary test keys in the Console.

**Until the script runs:** a merged `compose.yaml` change makes the automatic release refuse every later merge. Run it immediately after the merge.

**Rollback:** the script's own failure path restores the previous state. To turn the direct route off afterwards, see [switching back](#switching-back); the Compose lines can stay, since an empty key keeps every call on OpenRouter.

Never paste the key into a chat, a PR, a command line or a log. It belongs only in `/opt/hermes-companion/.env` on the host, as for every other secret ([configuration](configuration.md)).

### First live run

> **Update, 11 November 2026 ([journal 164](journey/164-claude-models-everywhere.md)):** expect `fastRoute` and `judgeRoute` to be `anthropic-direct` too, the `fast`-tier agent call in item 9 to run on Haiku 5.5 direct, and the judge in item 10 to run on Opus 5.5 direct. A fallback in any item also arrives as a Telegram message.

None of this has been verified on the enabled production gateway; the [live verification](#live-verification-11-november-2026) ran the same code locally against the real API. After enabling, confirm:

1. **Startup:** `model.routes` shows `anthropicKey: true` and `mainRoute`/`standardRoute: anthropic-direct`, and `fastRoute`/`judgeRoute: openrouter`.
2. **Auth and effective model:** a small owner turn logs `model.completed` with `route: anthropic-direct`, `provider: anthropic` and model `anthropic/claude-opus-5.5`, and no `model.provider_fallback`.
3. **Caching:** `cachedTokens` and `cacheWriteTokens` across the calls of one turn, compared with recent OpenRouter turns ([deployment](deployment.md#changing-the-production-model-through-a-release)).
4. **Thinking:** `thinking_dropped` in the recorded usage should be 0 on later calls of a turn; expect drops only on the first calls after a gateway restart and on a child's final, report-only call.
5. **Beta and workspace:** that the API accepts the thinking-binding beta on this account and, for an unscoped key, the workspace header. Either failing shows as `model.provider_fallback` with `reason: rejected` on every call (with `errorCode: organization_not_enrolled_in_beta` and a 600 s cooldown in the enrollment case).
6. **Coding:** `coding_models` shows `anthropic/claude-opus-5.5` for the planner, coder and reviewer. A role the owner once set with `coding_model_set` keeps that stored choice over `config/coding-pi.json`; reset it with `coding_model_set` if it differs. Then one Pi coding job with every role direct, through to a completed review; record its cost from its `model_usage` events.
7. **Rate limits:** a new Console account starts on a low tier. Watch for `rate_limit` fallbacks during busy turns and coding reviews.
8. **Fallback:** that a fault actually falls back, for example by observing the first naturally occurring one, and that `model.provider_fallback` and `fallbackFrom` appear as described.
9. **Output allowance:** a hard owner turn at high effort completes without an empty-response failure, and a `fast`-tier agent call (Gemini, on OpenRouter) completes with the 32,000 allowance.
10. **Learner and judge at 32,000:** the first night's learner and judge runs complete. They keep a 5-minute call limit, so a call slower than about 107 tokens a second cannot use its whole allowance and is lost at 300 s; look for `model.failed` near 300 s in `learner.failed`. The judge (`openai/gpt-6.1-sol`) is a non-streamed OpenRouter request with `require_parameters`; whether a provider accepts `max_tokens` 32,000 for it was not checked, and a refusal fails every judge run ([journal 161](journey/161-enabling-direct-anthropic.md)).
11. **Reasoning budget on OpenRouter:** a larger `max_tokens` may enlarge the reasoning budget OpenRouter derives from the effort level, so `fast`-tier agents (and any fallback call) with short time budgets may run slower or end `budget_exhausted`. Compare `fast`-tier agent latency with the days before (independent reviewer, non-blocking).
12. **Long calls:** a non-streamed OpenRouter call can reach Node's 300 s header wait at the larger allowance; Chief's loop retries it once and the provider may bill both attempts. One 32,000-token call can use much of a 900 s owner turn. Opus is slower per token than the previous coder while the coding job's time limit (150 minutes) is unchanged, so watch coding jobs for time-limit pauses (independent reviewer, non-blocking).

    > **Update, 12 November 2026 ([journal 169](journey/169-three-hour-coding-attempts.md)):** the first Opus job, `9600af57`, paused on the time limit during its first review; new jobs now get 180 minutes.

> **Update, 13 November 2026 ([journal 191](journey/191-go-gate-no-planner.md)):** for item 6, Pi coding jobs have no planner. `config/coding-pi.json` selects `anthropic/claude-sonnet-5.5` as coder and `anthropic/claude-opus-5.5` as reviewer, both with a direct route.

## Switching back

> **Update, 13 December 2026 ([journal 239](journey/239-gemini-direct-provider.md)):** `MODEL_PROVIDER` can also be `gemini`, which skips direct Anthropic and starts at Gemini. Removing the Anthropic key with a Gemini key present sends the Claude slugs to their Gemini stand-in instead of OpenRouter. Either stops Pi coding, which needs a direct Anthropic route. See [switching](#switching-between-providers). Not released.

- **Through a release (preferred):** set `"MODEL_PROVIDER": "openrouter"` in `config/runtime.json` in an ordinary reviewed PR. Compose does not pass `MODEL_PROVIDER`, so the file is authoritative and the next release applies it. A `MODEL_PROVIDER` line in the server `.env` has no effect for the same reason.
- **Without a release:** remove `ANTHROPIC_API_KEY` from the server `.env` and recreate the gateway through the operator connection.
- **One model only:** remove its entry from `providers.anthropic.models` in a reviewed PR.

Each leaves the OpenRouter pathway exactly as it was. Conversations that used the direct route continue on OpenRouter with the direct thinking blocks removed.

## Adding another Anthropic model

1. **Policy entry:** add the OpenRouter slug under `providers.anthropic.models` in `config/model-policy.json`, with the native `id` (`claude-…`) and the first-party list prices in $ per million tokens: `input`, `output`, `cacheRead`, `cacheWrite` (5-minute writes). Write the prices out from Anthropic's price list; they are not derived from the slug.
2. **Adapter profile:** add the native ID to `PROFILES` in `src/anthropic.ts`. The adapter refuses unlisted models, because models differ in thinking, effort and system-message support. The request always sends adaptive thinking, `output_config.effort` and the thinking-binding beta, so a model without those needs adapter changes, not just a profile line. Server-side refusal fallbacks stay off for every model (above).
3. **Ceilings:** a model priced above `priceCeilings` is valid but stays on OpenRouter. Do not raise the ceilings without an explicit owner request.
4. **Checks:** `tests/model-policy.test.ts` builds an adapter for every mapped entry and asserts its prices fit the ceilings, so a missing profile or an over-ceiling entry fails CI. Release through the normal reviewed path; this is an application release, with no Compose change once the key is live.

## Limitations

- Thinking survives between calls of a turn only within one gateway process (above), and Pi's OpenAI-completions client keeps only OpenAI-style reasoning entries (`reasoning.text`, `reasoning.summary`, `reasoning.encrypted`), so it drops the direct route's `anthropic.thinking` entries between tool turns. The Python squad copies `reasoning_details` back unchanged.
- Cooldowns are in memory and per process.
- An ordinary rejected request (400) has no cooldown, so a request shape the API always rejects costs one failed direct request on every call before its OpenRouter fallback; the warn lines make that visible.
- Per-call `cacheKey` and `sessionId` have no native equivalent and are not sent.
- A prompt over the context window falls back to OpenRouter pointlessly, because the API gives it no structural discriminator (above). If it replayed thinking, it is first retried without thinking, which may then fit.
- Thinking continuity and remembered rejections are per run: a state or rejection recorded in one run does not carry to the next run, even of the same owner, and coding calls get neither.
- The pre-call spending estimate of a direct call that then falls back stays unsettled, beside the OpenRouter charge that settles.
- Not measured: latency, cache hit rates and cost against OpenRouter on the same workload (no OpenRouter key was available for the live runs).

## Live verification (11 November 2026)

Measured on 11 November 2026 with a temporary Claude Console key, running the code locally (the adapter and Chief's real runtime on PGlite, and Pi coding jobs through the real coding controller). Not production. What was faked: there was no OpenRouter key, so the fallback target was a stand-in (an Opus call through a separate adapter instance returning an OpenRouter-shaped result); there was no Docker daemon, so the sandbox image and the native process guard were not used; Telegram, Gmail, calendar, parcels and the other integrations were fakes; the `fast` tier and the judge (OpenRouter models) were stand-ins.

- **Adapter scenarios:** text and streaming; a tool loop with parallel calls; images; caching (95% of input read from cache on a stable 10.5k-token prefix); abort; a bad key giving HTTP 401 and the `auth` fallback; routing through `ModelRouter`.
- **Chief's real loop:** all 158 tool schemas accepted in one live call of 111 KB (48.9k tokens); multi-turn conversations; agents on the `standard` tier; an approval card; a learner tick; an image through the media path; cancellation; a conversation moving direct, then to the fallback, then direct again, with history replayed each way. Across 68 calls, 76% of prompt tokens were read from cache.
- **Pi coding on head `da1eb07`,** with the job's roles on Opus 5.5 direct: plan, code and review jobs reached `pr_ready` with an APPROVE at about $0.25 each; a deliberately flawed candidate was rejected; a 690-second thinking call survived thanks to progress on the 30-second pings (before that fix the idle timeout fired at 90.5 s); a compaction call was accepted; injected 429 and 503 faults recovered; cancellation took 1.4 s; the worker's environment never contained the key; Opus 5 was refused by the price filter.
- **Account:** the rate-limit headers showed 4,000 requests, 2M input tokens and 400k output tokens per minute. An unscoped `sk-ant-usr-` key needed the `anthropic-workspace-id` header (HTTP 400 without, 200 with).
- **Fixes from these runs, verified live after the change:** a truncated tool call at a 120-token allowance came back as raw text that does not parse (`{"key": "poem"`), where the previous head returned `{"key":"poem"}`, which parses; a history with the ids `functions.memory_set:0` and `call_abc|fc_68f0` got HTTP 400 on the previous head and HTTP 200 with the mapped ids. Thinking continuity, on a Chief-shaped tool loop (two leading system messages, a state message rebuilt every call, parallel tool calls, 6 calls at high effort): the previous head dropped 10 of 10 and 8 of 8 replayed blocks; with the fix, 0 of 9, 0 of 9 and 0 of 2 were dropped, at 97% cache reads either way and $0.060–0.068 per loop against $0.077–0.134. On Chief's real runtime (the `tools` scenario: email and parcels agents in parallel, a calendar approval and a stocks agent, 21–22 direct calls), the previous head dropped 16 of 16 replayed blocks on its 22 direct calls; with the fix 0 of 6 (cold cache) and 0 of 7 (warm) were dropped, with 85.8% of prompt tokens read from cache against 84.7% and $0.38 against $0.45 for the direct calls. The cold run read nothing on each agent's first call because the 5-minute cache had expired, unrelated to the change; its later calls read 85.5%.
- **Review follow-up (measured 11 November 2026, temporary key, local runs, US$0.91 in all):** the API accepts the same `tool_use` id in different assistant turns (mapped-style `dup_1` and native-style `call_1`, HTTP 200) and rejects it twice within one assistant turn (HTTP 400); a prompt of 5.2M tokens got HTTP 400 `invalid_request_error` with no `error_code`. With the scoped state memory, the Chief-shaped loop run inside a spending scope dropped 0 of 9 replayed blocks over 6 calls at high effort ($0.12, cold cache), and Chief's real runtime (the `tools` scenario, 22 direct calls, owner and child agent runs) dropped 0 of 11, with 11 states re-inserted, 70.9% of prompt tokens read from cache ($0.56, starting from a cold cache). Interleaved thinking could not be elicited: 9 dedicated parallel-tool prompts at high and max effort and the loop's 6 calls each returned one thinking block before all visible blocks (two prompts that asked the model to think before each call were refused with `reasoning_extraction`); replaying those responses dropped nothing.
- **Still unverified:** the real OpenRouter fallback; interleaved thinking on the live API (its ordering is tested with mocks only); live 429, 5xx, 402 and 403 responses (the coding faults above were injected); the beta-not-enrolled 400; and the production role mix and workload.

## Owner decisions

- **Decided 11 November 2026 ([journal 161](journey/161-enabling-direct-anthropic.md)):** switch to the direct route; Chief's output allowance 32,000 tokens (it was 8,000, which in the live runs failed 3 of 6 deliberately hard prompts as an empty response, every token spent thinking); the coding reviewer 64,000 (was 16,000); Opus 5.5 for the Pi planner and coder too (the coder's 128,000 allowance is unchanged; in the live runs one trivial call under it spent 91k output tokens, $1.82). Later that day the owner asked for 32,000 for the nightly learner's review pass (was 8,000), its procedure pass (was 16,000) and the judge (was 8,000) too; their 5-minute call limit is unchanged and may make the full allowance unreachable. The Python squad profile is unchanged.
- **Pending: two cache-cost behaviours in the runtime, found during the live run and deferred** (they predate the direct route and affect OpenRouter too): a host notice appended to the turn as a user message invalidates the cache from that point; and a child's final call, which offers only its report tool, changes the tool list and so misses the cache (and drops every thinking block) on that call.

## Gemini direct and the provider chain (13 December 2026)

Added in this change (not yet merged); see [journal 239](journey/239-gemini-direct-provider.md). The owner asked on 13 December 2026 for Gemini as a third pathway, in the order Anthropic, Gemini, OpenRouter, with an easy way to switch. **State:** tested with mocked responses; not yet verified against the real API; not released. Inert in production even once released, because Compose does not pass `GEMINI_API_KEY` ([enabling](#enabling-gemini)).

> **Update, 13 December 2026, released:** merged as `f6023fe3` (PR 588) and live, inert: the host has no Gemini key, and `model.routes` there shows `geminiKey: false` with the routes unchanged. Still not verified against the real API.

### The chain

`ModelRouter.modelFor(slug)` in [`src/model-router.ts`](../src/model-router.ts) builds an ordered list of steps for each model when the gateway starts:

1. **Anthropic direct**, under the conditions in [How a model is routed](#how-a-model-is-routed).
2. **Gemini direct**, when `MODEL_PROVIDER` is `anthropic` or `gemini`, `GEMINI_API_KEY` is set, the slug is mapped under `providers.gemini.models` or has a stand-in under `providers.gemini.standIns`, and the Gemini model's list prices fit the price ceilings.
3. **OpenRouter**, for the slug the policy names (never the stand-in), when the previous step's provider section has `"fallback": true` and `OPENROUTER_API_KEY` is set.

Each step is tried once. Only a failure before any model output (a classified provider fault) moves the call to the next step, and never once the caller has aborted, so no output is repeated. A refusal, a failure after output started, or any other error surfaces from the step that produced it. A provider section with `"fallback": false` ends the chain at that provider: with it under `providers.anthropic`, the Gemini and OpenRouter steps are left out. A model with no direct step is the plain OpenRouter adapter, as before; a model with one step and nothing after it is that step's adapter alone.

A generation served by a later step carries in its usage `fallback_from` (the first step that failed or was skipped during a cooldown), `fallback_reason`, `fallback_cooldown: true` when a cooldown caused it, and `fallback_chain` (the steps passed over) when there were two.

### Switching between providers

`MODEL_PROVIDER` names where the fixed order starts:

| Value                 | Steps                                         |
| --------------------- | --------------------------------------------- |
| `anthropic` (default) | Anthropic direct, Gemini direct, OpenRouter   |
| `gemini`              | Gemini direct, OpenRouter (Anthropic skipped) |
| `openrouter`          | OpenRouter only                               |

A direct step is inert without its key and its policy entry. With `anthropic` and a Gemini key but no Anthropic key, the Claude slugs are served by their Gemini stand-in.

To switch, change one line in `config/runtime.json` (`"MODEL_PROVIDER": "gemini"`, for example) through an ordinary reviewed release. Compose does not pass `MODEL_PROVIDER`, so the file is authoritative and a server `.env` line has no effect. Starting with `MODEL_PROVIDER=gemini` while the main model has no Gemini route (no key, or a price above the ceilings) tells the owner once per start, as the Anthropic case does. Pi coding needs a direct Anthropic route ([journal 190](journey/190-pi-native-anthropic-protocol.md)), so `gemini`, `openrouter` or a missing Anthropic key stops Pi coding jobs.

> **Update, 13 December 2026 ([journal 241](journey/241-pi-coding-on-gemini.md)):** the last sentence no longer holds once that change is released and its worker image pinned. With `gemini`, or without an Anthropic key, a Pi job's Claude slugs are served by their Gemini stand-ins ([Pi coding on Gemini](#pi-coding-on-gemini-13-december-2026)). `openrouter`, or neither key, still stops Pi coding.

### Policy and stand-ins

> **Update, 23 December 2026 ([journal 245](journey/245-latest-models-and-gemini-fallback.md)):** the main, judge and `standard` roles are Claude Opus 5.6 (`anthropic/claude-opus-5.6` → `claude-opus-5-6`), and Sonnet 5.6 is mapped. Both have the 5.5 prices. Gemini Helium (`google/gemini-helium` → `gemini-helium`, $1.50 / $7.50 / $0.075) is Haiku 5.5's stand-in in place of Hydrogen. Both 5.6 slugs and the two 5.5 slugs that the coding configuration still names stand in on Neon.

`providers.gemini` in [`config/model-policy.json`](../config/model-policy.json):

- `fallback`: whether a Gemini failure before output moves on to OpenRouter (`true` as committed).
- `models`: a `google/` slug mapped to the native `id` and the list prices in $ per million tokens. Today `google/gemini-4-neon` → `gemini-4-neon`, $3 input, $15 output, $0.15 cached read. There is no cache-write price, because implicit caching has none today.
- `standIns`: the Gemini model that serves another vendor's slug when Gemini is a step in its chain. Today the three Claude slugs (`anthropic/claude-opus-5.5`, `-sonnet-5.5`, `-haiku-5.5`) → `google/gemini-4-neon`. Every stand-in must be a mapped model; the policy refuses one that is not.

  > **Update, 13 December 2026 ([journal 239](journey/239-gemini-direct-provider.md#follow-up-and-next-iteration)):** the owner chose Gemini 4 Hydrogen as Haiku 5.5's stand-in; Opus and Sonnet keep Neon. `models` now also maps `google/gemini-4-hydrogen` → `gemini-4-hydrogen` ($1.50 input, $7.50 output, $0.075 cached read per million tokens), so the `fast` tier's Gemini step is Hydrogen, with its own cooldown.

A slug with neither a mapping nor a stand-in never goes to Gemini: the second judge (`openai/gpt-6.1-sol`) stays on OpenRouter. The price ceilings ($4/$20) are checked against the Gemini model's list price, not the requested slug's. A stand-in serves a different model under the requested slug: `Generation.model` is the Gemini slug and `usage.route` is `gemini-direct`, while journals and settings keep the requested slug.

### The Gemini adapter

`GeminiDirect` in [`src/gemini.ts`](../src/gemini.ts) uses plain `fetch` (no new dependency) against `https://generativelanguage.googleapis.com/v1beta/models/<id>:streamGenerateContent?alt=sse`, with the key only in the `x-goog-api-key` header.

- **Request:** leading system messages become `systemInstruction`; consecutive same-role turns merge, because roles must alternate; assistant tool calls become `functionCall` parts (with their ids) and tool results `functionResponse` parts, grouped at the front of their user turn in call order; images in `data:` URLs become `inlineData` (any other image form becomes a short text note); a mid-conversation system message becomes a `<system-reminder>` text in a user turn. Tools are sent as `functionDeclarations` with `parametersJsonSchema`, names unchanged. Effort low, medium and high maps to `thinkingLevel` LOW, MEDIUM and HIGH, with `includeThoughts: false`. Nothing is sent for caching: `cacheBreaks`, `sessionId` and `cacheKey` are ignored, and Gemini's implicit caching applies on its own.
- **Thought signatures:** Gemini 4 returns signatures on parts and expects them back. They are stored in `reasoning_details` as `gemini.thought_signature` entries, format `gemini-direct-v1`, with a `position` in Chief's stored order (`[text when non-empty, tool_calls…]`, as on the Anthropic route), and replayed on the same parts. The first function call of a model turn that has no signature, such as one another provider produced before a fallback, gets Google's documented placeholder. Gemini's entries are removed before every OpenRouter request, as Anthropic's are; the Anthropic adapter ignores them.
- **Usage and cost:** OpenRouter-shaped. Prompt tokens are `promptTokenCount` plus `toolUsePromptTokenCount`; cached tokens are `cachedContentTokenCount`, counted inside the prompt; completion tokens are `candidatesTokenCount` plus `thoughtsTokenCount`. `cost` is computed from the policy's prices (uncached input, cached reads, output), and `route` is `gemini-direct`. It is a priced estimate, not a provider-reported amount. Spending is recorded under `gemini-main` ([cost controls](cost-controls.md#direct-anthropic-route)).
- **Refusals:** a blocked prompt (`promptFeedback.blockReason`) or a finish reason of `SAFETY`, `RECITATION`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `SPII`, `LANGUAGE`, `IMAGE_SAFETY`, `IMAGE_PROHIBITED_CONTENT` or `IMAGE_RECITATION` fails the call as non-transient `refusal`, discarding partial output. It is not a provider fault, so it never falls back.
- **Other outcomes:** `MAX_TOKENS` is `length` (rejected under `requireComplete`); a stream that ends with no finish reason fails as transient `disconnected`; other finish reasons (such as `MALFORMED_FUNCTION_CALL`) fail as transient `malformed`, which the agent loop retries once; none of these falls back. A response that was billed is settled even when it fails.
- **Errors:** status codes and the API's enum values (`errorType` from `error.status`, `errorCode` from a detail's `reason`, lower-cased) only; never provider message text or the key. Before any output a failure is classified as follows; an error event inside the stream is classified the same way by its code.

| Fault         | Classified from                                         | Cooldown (Gemini's own)                                                                             | Applies to      |
| ------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------- |
| `auth`        | HTTP 401, or HTTP 400 with reason `API_KEY_INVALID`     | 600 s                                                                                               | every model     |
| `billing`     | HTTP 402, or HTTP 400 with status `FAILED_PRECONDITION` | 600 s                                                                                               | every model     |
| `permission`  | HTTP 403                                                | 600 s                                                                                               | that model only |
| `not_found`   | HTTP 404                                                | 600 s                                                                                               | that model only |
| `rate_limit`  | HTTP 429                                                | `retry-after`, else the `retryDelay` in the error details, clamped to 5–120 s (30 s without either) | that model only |
| `unavailable` | HTTP 5xx, or a transport failure with nothing emitted   | none: each failing call moves on by itself                                                          | that call       |
| `rejected`    | any other HTTP 400                                      | none: each failing call moves on by itself                                                          | that call       |

### Cooldowns

Each direct provider has its own per-process cooldown, with the rules in [Fallback and cooldowns](#fallback-and-cooldowns) and the journal 164 update there. An Anthropic key or billing fault never cools Gemini, and the reverse. A model-only fault on the Gemini step (a rate limit, an unknown or refused model) is recorded against the Gemini model that served it, not the requested slug: every Claude slug with the same stand-in shares that model's limits, so one fault makes them all skip Gemini for the window. During a cooldown that step is skipped and the call goes to the next step; skipped calls log nothing and send no notice. The owner's Telegram notice names the failing provider and the next one (for example "retrying it on Gemini (google/gemini-4-neon)"), at most once an hour per fault, serving model and failing provider.

### Observability

- **Startup:** `model.routes` adds `geminiKey` (presence only); each role's route may be `gemini-direct`.
- **Fallback:** `model.provider_fallback` adds `from` and `to`, the step that failed and the step that serves the retry.
- **Each call:** `model.completed` carries `route: "gemini-direct"` on Gemini calls and `fallbackFrom` with the first step that failed; `provider` is `Google AI Studio`.
- **Traces:** `gen_ai.provider.name` is `gcp.gemini` on the Gemini route, completed or failed.
- **Context:** earlier in-turn steps keep their reasoning for any model Gemini direct may serve (`keepsTurnReasoning`), because Gemini checks the signatures of the current turn's function calls.

### Enabling Gemini

Not yet possible in production. Like the Anthropic key ([Enabling it](#enabling-it)), it needs one Compose line in the gateway's environment, `GEMINI_API_KEY: ${GEMINI_API_KEY:-}`, and the key in the host's private `.env`. The automatic release refuses Compose changes, so this needs its own PR and a reviewed operator rollout script (`scripts/deploy-gemini-key.py`, not written yet). For local runs, set `GEMINI_API_KEY` in `.env`.

Reported from the provider's documentation and the owner's AI Studio console on 13 December 2026, not measured: the project is on Tier 1 prepay, where Neon's limits are 1,000 requests and 2 million tokens a minute.

> **Update, 13 December 2026 ([journal 240](journey/240-enabling-the-gemini-route.md)):** the enabling change is prepared on branch `ops/gemini-key-rollout`: the Compose line `GEMINI_API_KEY: ${GEMINI_API_KEY:-}` directly after the gateway's `ANTHROPIC_WORKSPACE_ID` line, and `scripts/deploy-gemini-key.py` with offline tests in `scripts/test-deploy-gemini-key.py`, following the [procedure below](#gemini-key-rollout-procedure). Prepared, not merged, not rolled out; `BASE` is still unset.

### Gemini key rollout procedure

`scripts/deploy-gemini-key.py` is the one-time reviewed operator rollout, modelled on the Anthropic [key rollout procedure](#key-rollout-procedure) (`scripts/deploy-anthropic-key.py`), with offline tests in `scripts/test-deploy-gemini-key.py`. Its `BASE` is the live release SHA, set in a reviewed commit before merging. The rollout is valid only while the host's `RELEASE` equals that SHA; the script refuses any other. If any other release lands before the rollout, `BASE` must be changed to that live SHA in a reviewed commit. The script refuses to run while `BASE` is unset, and the offline test fails if `compose.yaml` carries the line while `BASE` is unset.

The release that `BASE` names must already contain the Gemini provider (journal 239). The Gemini route has not been verified against the real API ([limitations](#limitations-1)); that live check should come before the key reaches production.

> **Update, 23 December 2026 ([journal 240](journey/240-enabling-the-gemini-route.md#release-closure--2026-12-23)):** rolled out: PR 590 merged as `355f3c27`, the script ran on the host, and the gateway has had the key since then (`geminiKey: true`). The sentence above about the route not being verified was out of date when written: journal 239 had verified it against the real API on 13 December.

**What the script checks and does:**

1. **Before anything changes:**
   - `BASE` is set and the server's `RELEASE` matches it exactly;
   - the private `.env` sets `GEMINI_API_KEY` to a non-empty value, using the last assignment as Compose does and counting `KEY=""` or a comment as empty. It checks presence only, with no format check; no value is ever printed, logged or written;
   - the archive matches the exact requested commit and contains no unsafe entries (no `.env*` other than `.env.example`, `.git` or `RELEASE`);
   - `db/` is unchanged, the trusted release handler (`scripts/cloud-release.py`) is unchanged, and `compose.yaml` differs from the live file only by the one line `GEMINI_API_KEY: ${GEMINI_API_KEY:-}`, directly after the gateway's `ANTHROPIC_WORKSPACE_ID` line. The live file must contain that line exactly once and no `GEMINI_API_KEY`.
2. **Then:**
   - builds the candidate image first, and checks the baseline is healthy;
   - refuses, without cancelling anything, while a run, pending conversation input, active coding job or pending coding cleanup exists; rerun it when idle;
   - tags the previous image `:rollback`, stops the gateway, switches `compose.yaml` and the image, starts the gateway, checks health, then publishes the source and writes `RELEASE`.
3. **On failure:** restores the previous application, source and Compose file and checks health; if that fails too, it stops and asks for operator inspection. It neither cancels nor replays owner work, and leaves the database alone.

**Steps.** `HOST` is the pinned Lightsail operator SSH alias ([lightsail.md](lightsail.md)), `BASE_SHA` the live release SHA recorded in `BASE`, and `MERGE_SHA` the full merge commit of the enabling PR. Run from an up-to-date local checkout, except where marked "on the host".

1. **Before merging the enabling PR,** confirm that the `BASE_SHA` release is live and healthy. Once the enabling PR is merged, no other release can land until the rollout has run, so a missing baseline cannot be fixed by an ordinary release afterwards.

   ```sh
   kite run release:status -- BASE_SHA
   ssh HOST 'sudo cat /opt/hermes-companion/RELEASE'   # must print BASE_SHA
   ```

2. **Before merging,** the owner adds the key to `/opt/hermes-companion/.env` (root, mode 600) from a local private file holding `GEMINI_API_KEY=…`. The value travels over SSH standard input, never on a command line, in a log or in the chat. The leading newline guards against a `.env` without a final newline; Compose takes the last assignment, so remove any older `GEMINI_API_KEY` lines first if there are any. Until the rollout runs, the gateway does not receive it.

   > **Update, 23 December 2026 ([journal 240](journey/240-enabling-the-gemini-route.md)):** done by the agent on the owner's instruction, with the command below; a backup of the previous file is kept as `.env.bak-20261223-gemini`. `BASE` is set to `cb0d8dd0`.

   ```sh
   { printf '\n'; cat ~/private/gemini.env; } | ssh HOST 'sudo sh -c "umask 077; cat >> /opt/hermes-companion/.env"'
   ssh HOST 'sudo stat -c "%U %a" /opt/hermes-companion/.env'   # root 600
   ```

3. Run `python3 scripts/test-deploy-gemini-key.py`, get the PR independently approved, and merge it. Its automatic release refuses the Compose change; that is expected and changes nothing.
4. Archive the exact merge commit and transfer it with the reviewed script:

   ```sh
   git fetch origin
   git archive --format=tar -o /tmp/gemini-release.tar MERGE_SHA
   git show MERGE_SHA:scripts/deploy-gemini-key.py > /tmp/deploy-gemini-key.py
   scp /tmp/gemini-release.tar /tmp/deploy-gemini-key.py HOST:/tmp/
   ```

5. Check that the uploaded script is the merged file; the two digests must match:

   ```sh
   git show MERGE_SHA:scripts/deploy-gemini-key.py | shasum -a 256
   ssh HOST 'sha256sum /tmp/deploy-gemini-key.py'
   ```

6. Run it when Chief is idle (it refuses, without cancelling anything, during a run, pending input or an active coding job; rerun it later):

   ```sh
   ssh HOST 'sudo python3 /tmp/deploy-gemini-key.py /tmp/gemini-release.tar MERGE_SHA'
   ```

   On success it prints `{"deployed": "<sha>", "healthy": true, "geminiKey": "configured"}`.

7. Verify the exact `RELEASE`, health, and that the key reached the gateway, printing only the word "present". On the host (`ssh HOST`):

   ```sh
   sudo cat /opt/hermes-companion/RELEASE
   curl -fsS http://127.0.0.1:3000/healthz
   sudo docker compose --project-directory /opt/hermes-companion -p hermes-companion exec -T gateway sh -c 'test -n "$GEMINI_API_KEY" && echo present'
   sudo rm /tmp/gemini-release.tar /tmp/deploy-gemini-key.py
   ```

   Then dispatch the normal release for the same commit, which should be a no-op redeploy. That confirms later automatic releases accept the installed Compose file.

   ```sh
   gh workflow run deploy.yml --ref main
   kite run release:status -- MERGE_SHA
   ```

8. **First live checks:**
   - **Startup:** `model.routes` shows `geminiKey: true`. With `MODEL_PROVIDER` `anthropic` and the Anthropic key present, every role's route stays `anthropic-direct` (`judgeSecondRoute` `openrouter`): a route names the first step of a model's chain, and Gemini is the second.
   - **A Gemini-served call:** with that setting Gemini serves a call only after the Anthropic step fails before any output. It shows as `model.provider_fallback` with `from: anthropic-direct` and `to: gemini-direct`, followed by `model.completed` with `route: gemini-direct`, `fallbackFrom: anthropic-direct` and `provider` `Google AI Studio`, and a Telegram notice naming Gemini. The [observability](#observability) queries find them (fields in [Gemini observability](#observability-1)); the `models` query groups them under `Google AI Studio`:

     ```sh
     AWS_PROFILE=chief-logs kite run logs:cloudwatch -- event --event model.provider_fallback --since 1d
     AWS_PROFILE=chief-logs kite run logs:cloudwatch -- models --since 2h
     ```

   - Every call on Gemini, rather than only fallbacks, needs `MODEL_PROVIDER` `gemini` in `config/runtime.json`, an ordinary reviewed release ([switching between providers](#switching-between-providers)); that stops Pi coding.

**Until the script runs:** a merged `compose.yaml` change makes the automatic release refuse every later merge. Run it immediately after the merge.

**Rollback:** the script's own failure path restores the previous state. To take Gemini out of every chain afterwards, remove `GEMINI_API_KEY` from the server `.env` and recreate the gateway through the operator connection, or, for the Claude slugs, remove their entries under `providers.gemini.standIns` in a reviewed PR. `MODEL_PROVIDER` `openrouter` also does it, but turns off direct Anthropic and Pi coding with it ([switching back](#switching-back)). The Compose line can stay, since an empty key keeps Gemini out of every chain.

Never paste the key into a chat, a PR, a command line or a log. It belongs only in `/opt/hermes-companion/.env` on the host, as for every other secret ([configuration](configuration.md)).

### Adding another Gemini model

1. Add the `google/` slug under `providers.gemini.models` with its native `id` (`gemini-…`) and list prices `input`, `output` and `cacheRead`, written out from Google's price list.
2. To make it serve another vendor's slug, point that slug at it in `standIns`.
3. A model priced above the ceilings is valid but never goes to Gemini. Do not raise the ceilings without an explicit owner request.
4. Run `tests/model-policy.test.ts`, which pins the bundled map, and release through the normal reviewed path.

### Pi coding on Gemini (13 December 2026)

Built in [journal 241](journey/241-pi-coding-on-gemini.md); tested against stand-in servers, not released, and this route is not verified against the real API ([journal 239's live verification](journey/239-gemini-direct-provider.md#live-verification--2026-12-13) covered the adapter, not Pi's client).

- **Route.** Each role's model is called through the first direct step the router gives its slug: Anthropic direct (`anthropicRoute`), else Gemini direct (`geminiRoute`: the slug's own mapping or its stand-in, with the same conditions as step 2 of [the chain](#the-chain)). With the committed policy and no Anthropic step, the coder (`anthropic/claude-sonnet-5.5`) and the reviewer (`anthropic/claude-opus-5.5`) are both Neon. A slug with neither route is refused when the job is created or its model is set.

  > **Update, 24 December 2026 ([journal 246](journey/246-pi-1-11-and-the-5-6-coding-models.md)):** the coder is `anthropic/claude-sonnet-5.6` and the reviewer `anthropic/claude-opus-5.6`; with no Anthropic step both are still Neon, their stand-in in the policy.

- **No fallback.** A Pi job stays on the provider that route names. It does not move to the next step when a call fails; Pi's own retry repeats a transient failure on the same provider. With `MODEL_PROVIDER=anthropic` and an Anthropic key that no longer works, Pi jobs fail with Anthropic's error until `MODEL_PROVIDER` is `gemini`.
- **Protocol.** The worker runs Pi's own Google client against `/coding/worker/:id/pi/{coder,reviewer}/v1beta/models/<id>:streamGenerateContent` on the host, with its attempt capability as the API key (`x-goog-api-key`). The host checks the request against what Pi sends, caps `maxOutputTokens` at the role's allowance, sets `thinkingLevel` to the job's effort, sends it with `GEMINI_API_KEY` through `GeminiGenerateGateway` in [`src/gemini.ts`](../src/gemini.ts) and relays Google's stream unchanged ([`src/coding/pi-gemini.ts`](../src/coding/pi-gemini.ts)). The worker learns which client to run from the provider's own id in its assignment, looked up in Pi's catalogue (`gemini-4-neon` and `gemini-4-hydrogen` are listed from Pi 1.10.0).
- **Record.** `coding_model_calls` keeps the request and Google's response; `model_usage` carries `provider: "Gemini"`, the requested slug as `model`, the Gemini slug as `servedModel`, and usage priced from `providers.gemini.models` with `route: "gemini-direct"`, computed by the same `geminiUsage` as the adapter above. It is a priced estimate. These calls are not part of the router's cooldowns, fallback notices or the `gemini-main` spending record.
- **Switching with jobs open.** A job keeps the route its attempt started with. A release that changes `MODEL_PROVIDER` during an attempt makes the host refuse that attempt's remaining calls; the next attempt uses the new route. A job on a worker image older than this change cannot run on Gemini until it is moved to the current image.

### Limitations

- Not verified against the real API. A live check is needed for: the SSE framing; `parametersJsonSchema` accepting Chief's tool schemas; `thinkingLevel: "MEDIUM"` being accepted by Neon; a user turn mixing tool results with a following text part; replayed call ids from other providers; the placeholder signature being accepted; signature replay positions; the usage field meanings (cached tokens inside `promptTokenCount`, thinking excluded from `candidatesTokenCount`); and the error body shapes for a bad key, a billing problem and a rate limit's retry delay.

  > **Update, 13 December 2026 ([journal 239](journey/239-gemini-direct-provider.md#live-verification--2026-12-13)):** verified against the real API from a development machine with the owner's key. The framing, Chief's tool schemas, the three thinking levels, tool results followed by text in one user turn, other providers' call ids, the placeholder signature, signature replay, the usage fields and the bad-key and unknown-model errors all behaved as built, and two replay scenarios passed with Gemini as the only working provider. Not checked: a rate limit's retry delay, the billing errors, refusals, failed finish reasons, images, a real fallback between steps of the chain, and production. Implicit caching read more than 80% of the prompt on a later owner message in Chief's own request shape; it missed when only the system text was shared and the first message differed. The journal has the table.

- Pi coding has no Gemini path (above).

  > **Update, 13 December 2026 ([journal 241](journey/241-pi-coding-on-gemini.md)):** built, with its own list of what needs a live check; see [Pi coding on Gemini](#pi-coding-on-gemini-13-december-2026).

> **Update, 23 December 2026 ([journal 245](journey/245-latest-models-and-gemini-fallback.md)):** a real fallback between steps was tested from a development machine: a refused Anthropic key moved calls to Gemini with the cooldown and the owner's notice, and a refused Gemini key moved them on to OpenRouter. Since PR 590's rollout the chain is live in production behind Claude.

- A Gemini call that fails and moves on leaves its spending estimate unsettled beside the next step's charge, as on the Anthropic route.
- Google says cache writes on Gemini 4 will cost 1.25 times the input rate from 12 January 2027 (reported); the computed cost does not model it.
- Tool names with characters Gemini may reject are passed through unchanged.
- Google recommends its newer Interactions API for new projects (reported); `generateContent` was chosen because Chief keeps its own history and the Interactions API stores conversations by default.
