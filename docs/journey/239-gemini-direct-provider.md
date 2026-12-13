# 239 — Can Gemini serve Chief directly, between Anthropic and OpenRouter?

Work date: 13 December 2026. Written: 13 December 2026.
Status: released 13 December 2026 in `f6023fe3` (PR 588), inert in production: Compose does not pass `GEMINI_API_KEY`, so every call keeps its present route until a separate, reviewed key rollout. Tested with mocked responses; not verified against the real API.

## User-visible problem and preceding iteration

Since [journal 160](160-direct-anthropic-provider.md) Chief has had two pathways: the Anthropic Messages API directly, and OpenRouter. Since [journal 164](164-claude-models-everywhere.md) every main, judge and tier model in the policy is a Claude model served directly, with a one-call OpenRouter fallback that tells the owner. The Anthropic account stops being funded in mid January 2027. On 13 December 2026 the owner asked for Gemini as a third pathway, with Gemini 4 Neon, in the order Anthropic, then Gemini, then OpenRouter as fallbacks, and an easy way to switch.

What the earlier work established and this change keeps: a fallback happens only before any model output, so nothing is answered twice ([journal 160](160-direct-anthropic-provider.md)); a fallback is never silent ([journal 164](164-claude-models-everywhere.md)); the reviewed price ceilings stay in force; and Pi coding jobs speak Anthropic's own protocol through the host ([journal 190](190-pi-native-anthropic-protocol.md)).

## Evidence

- **Tested (mocked, 13 December):** `kite test tests/gemini.test.ts`, 11 passing: the request (key in a header, system instruction, merged roles, tools, thinking level, images), tool-call round trips with results grouped in call order, thought-signature positions and the placeholder for another provider's call, streamed text, usage and cost, finish reasons and refusals, error classification with enum-only diagnostics, progress and abort, the spending ledger, and the helpers. `tests/model-router.test.ts`, `tests/model-policy.test.ts`, `tests/ops-log.test.ts` and `tests/otel.test.ts`: 64 passing, including the chain order, stand-ins, `MODEL_PROVIDER=gemini`, `"fallback": false`, separate cooldowns, reasoning stripping, aborts, `keepsTurnReasoning` and the owner's notice. Local runs on the working tree.
- **Tested (13 December):** the full `kite run check` passed locally on the first revision, after one failure was corrected: the new test file had no recorded time in `tests/test-weights.json`, which unbalanced the CI shard split that `scripts/test-shard.test.mjs` checks, so its measured time (0.1 s) was added. After the review fixes the five test files above were rerun (75 passing) with `kite run format:check`; the complete suite on the final head is the pull request's CI run.
- **Not run:** any call to the real Gemini API.
- **Reported from the provider's documentation and the owner's AI Studio console (13 December 2026), not measured:** the project is on Tier 1 prepay; Neon's limits there are 1,000 requests and 2 million tokens a minute. `gemini-4-neon` was released on 19 November 2026, has a 1,048,576-token context, and its thinking cannot be disabled. Its list prices are $3 input, $15 output and $0.15 cached read per million tokens. Gemini 4 supports implicit caching only: 95% off cached reads, a 4,096-token minimum and no guaranteed retention. Google says cache writes on Gemini 4 will cost 1.25 times the input rate from 12 January 2027. Google recommends its newer Interactions API for new projects and says `generateContent` remains fully supported.

## Diagnosis and alternatives

- **A chain per model (chosen):** each model gets an ordered list of providers, Anthropic direct, Gemini direct, OpenRouter, built when the gateway starts. The existing rule carries over: only a failure before any output moves to the next step. This keeps one decision point (`ModelRouter.modelFor`) and one return shape (OpenRouter-shaped generations), so the agent loop, journals and accounting need no provider branches.
- **Stand-ins:** the policy's models are Claude slugs. Rather than changing every role's slug, `providers.gemini.standIns` names the Gemini model that serves a Claude slug when Gemini is its step. A slug with neither a mapping nor a stand-in stays off Gemini, so the second judge (`openai/gpt-6.1-sol`) stays on OpenRouter, where a different model family is the point. OpenRouter, the last step, always gets the slug the policy names, never the stand-in.
- **`generateContent`, not the Interactions API:** Chief keeps its own history, and the Interactions API stores conversations by default.
- **Plain `fetch`, not the official `@google/genai` SDK (not chosen):** the SDK retries by default (Chief's callers own retries) and is a new dependency.
- **Google's OpenAI-compatible endpoint (not chosen):** still labelled beta, and its handling of thought signatures is undocumented.
- **Switching:** `MODEL_PROVIDER` names where the order starts: `anthropic` (default, all three steps), `gemini` (Gemini then OpenRouter) or `openrouter`. It lives in `config/runtime.json`, which Compose does not override, so a switch is one line through an ordinary reviewed release.

## Implementation and review

- [`src/gemini.ts`](../../src/gemini.ts): `GeminiDirect` calls `v1beta/models/<id>:streamGenerateContent?alt=sse` on the Gemini Developer API with a Google AI Studio key, sent only in the `x-goog-api-key` header. Leading system messages become the system instruction; consecutive same-role turns merge; tool calls become `functionCall` parts and results `functionResponse` parts, grouped at the front of their user turn in call order; images become inline data; a mid-conversation system message becomes a `<system-reminder>` text in a user turn. Effort low, medium and high maps to `thinkingLevel`; thought summaries are not requested. Thought signatures are stored in `reasoning_details` (`gemini.thought_signature`, format `gemini-direct-v1`, with a `position` as on the Anthropic route) and replayed on the same parts. The first function call of a model turn without a signature, such as one another provider produced before a fallback, gets Google's documented placeholder. Usage is OpenRouter-shaped, with a cost computed from the policy's list prices and `route: "gemini-direct"`; spending is recorded under `gemini-main`. Nothing is sent for caching. Failures before output map to the router's fault classes; a safety block or a blocked prompt fails as a refusal and never falls back. Errors and logs carry status codes and the API's enum values only, never provider message text or the key.
- [`src/model-policy.ts`](../../src/model-policy.ts) and [`config/model-policy.json`](../../config/model-policy.json): `providers.gemini` with `fallback`, `models` (`google/gemini-4-neon` → `gemini-4-neon` with its prices) and `standIns` (the three Claude slugs → `google/gemini-4-neon`). Every stand-in must be a mapped model. The price ceilings ($4/$20) apply to the Gemini model's list price.
- [`src/model-router.ts`](../../src/model-router.ts): `FallbackAdapter` runs an ordered list of steps. A provider section with `"fallback": false` ends the chain at that provider. Each direct provider has its own cooldown, so an Anthropic key or billing fault never cools Gemini. A generation served by a later step carries `fallback_from` (the first step that failed or was skipped in a cooldown), `fallback_reason`, `fallback_cooldown` when a cooldown caused it, and `fallback_chain` when two steps were passed over. With `MODEL_PROVIDER=anthropic` and a Gemini key but no Anthropic key, Claude slugs are served by their stand-in. `keepsTurnReasoning` keeps earlier in-turn reasoning for any model Gemini may serve, since Gemini checks the signatures of the current turn's function calls.
- The owner's Telegram fallback notice names the failing provider and the next one. A gateway that starts with `MODEL_PROVIDER=gemini` while the main model has no Gemini route also tells the owner, once per start, as the Anthropic one does.
- Observability: `model.routes` logs `geminiKey` (presence only) and routes may be `gemini-direct`; `model.provider_fallback` gains `from` and `to`; spans name `gcp.gemini` as `gen_ai.provider.name` on the Gemini route.
- `GEMINI_API_KEY` is a new environment-only setting (`src/config.ts`, `.env.example`, `scripts/check-env.mjs`). Compose does not pass it. Enabling needs one Compose line and the key in the host's private `.env`, through a separate reviewed operator rollout (a `scripts/deploy-gemini-key.py`, not written yet), as for the Anthropic key ([journals 160](160-direct-anthropic-provider.md) and [161](161-enabling-direct-anthropic.md)).

Operator guide: [model providers](../model-providers.md#gemini-direct-and-the-provider-chain-13-december-2026).

**Independent review (Opus 5.5, 13 December 2026).** The first revision, `64656f06`, got REQUEST CHANGES with one required fix and three optional points:

- **Required, fixed:** the Gemini step's cooldown was keyed by the requested slug. All three Claude slugs and `google/gemini-4-neon` are served by one Gemini model with one set of limits, so a single rate limit or unknown-model fault would have cost one failed request and one notice per slug. The cooldown and the hourly notice limit are now keyed by the model that served the failed step; on the Anthropic step that is the requested slug, as before. A router test covers it.
- **Optional, done:** image-safety finish reasons (`IMAGE_SAFETY`, `IMAGE_PROHIBITED_CONTENT`, `IMAGE_RECITATION`) are refusals instead of retried stream failures; a test reads frames split across reads and a last frame with no blank line.
- **Optional, left to the owner:** Haiku 5.5's stand-in is Neon, about 30 times Haiku's list price. It matters once Gemini serves the `fast` tier routinely (`MODEL_PROVIDER=gemini`); see the follow-ups.
- The reviewer could not check four things without the real API, all already on the live list below, and added one: whether Neon accepts `thinkingLevel: "MEDIUM"`.

The verdict on the corrected head is recorded on the pull request.

## Verification and outcome

Implemented and tested with mocked responses only (above). Not verified against the real API, not released, and inert in production until the key rollout. These need a live check before anyone relies on the route:

- the SSE framing of real responses;
- `parametersJsonSchema` accepting Chief's tool schemas;
- a user turn that mixes tool results with a following text part;
- replayed call ids from other providers, and the placeholder signature being accepted;
- signature replay positions;
- `thinkingLevel: "MEDIUM"` being accepted by Neon;
- usage field meanings (cached tokens counted inside `promptTokenCount`, thinking excluded from `candidatesTokenCount`);
- error body shapes for a bad key, a billing problem and a rate limit with its retry delay.

Known limitations:

- Pi coding jobs relay Anthropic's own protocol and are refused without a direct Anthropic route, so `MODEL_PROVIDER=gemini`, or losing the Anthropic key, stops Pi coding until a Gemini path for it is built.
- A stand-in serves a different model under the requested slug. `Generation.model` and `usage.route` show what served it; journals keep the requested slug.
- A Gemini call that fails and falls back leaves its spending estimate unsettled beside the next step's charge, as on the Anthropic route.
- The computed cost does not model the cache-write charge Google announced for 12 January 2027.
- Tool names with characters Gemini may reject are passed through unchanged.

### Release closure — 2026-12-13

[PR 588](https://github.com/akhilvuputuri/chief-agent/pull/588) merged as `f6023fe3` after the independent review approved head `59d4b83a` (it had approved `e480ce54` and `434dea5e` before two docs-only commits, the second renumbering this entry from 238 to 239 because an open pull request already held 238) and every check on that head passed. `checks` run 49067690367 and `release` run 49068088217 succeeded, and `kite run release:status` reported the exact commit deployed with startup health passing. An ordinary release: no database or Compose change.

- **On the host (read 13 December):** the release file and the running gateway both name `f6023fe3`. The gateway's `model.routes` line at start shows `modelProvider: anthropic`, `anthropicKey: true`, `geminiKey: false`, the main, standard, fast, judge and media routes `anthropic-direct` and the second judge `openrouter`: the same routes as before the change.
- **Not established by this release:** anything about the Gemini route itself. No Gemini call has been made, from production or from a development machine.

## Follow-up and next iteration

- Live verification with the owner's key against the list above, recorded here with dated evidence.
- The key rollout: the Compose line and `scripts/deploy-gemini-key.py`, through the reviewed operator procedure.
- Pi coding without Anthropic.
- The cache-write price from 12 January 2027: revisit the computed cost then.
- The `fast` tier's stand-in, an owner decision before `MODEL_PROVIDER=gemini`: Neon costs about 30 times Haiku 5.5's list price ($3/$15 against $0.10/$0.50). Gemini 4 Hydrogen ($1.50/$7.50, reported list price) is cheaper, and leaving Haiku without a stand-in keeps it on OpenRouter.

  > **Update, 13 December 2026:** the owner decided the same day: Haiku 5.5's stand-in is Gemini 4 Hydrogen (`google/gemini-4-hydrogen` → `gemini-4-hydrogen`, $1.50 input, $7.50 output and $0.075 cached read per million tokens, reported list prices), and Opus and Sonnet keep Neon. `config/model-policy.json` maps Hydrogen under `providers.gemini.models` and `tests/model-policy.test.ts` asserts the three stand-ins. Hydrogen is still about 15 times Haiku's list price. Because a Gemini cooldown is keyed by the serving model, a Neon rate limit no longer makes Haiku's calls skip Gemini, and the reverse. Hydrogen has not been called on the real API either. Released the same day: [PR 591](https://github.com/akhilvuputuri/chief-agent/pull/591) merged as `1dfd6f6d` after the independent review approved head `bac3abb5` and its checks passed; `checks` run 49072961110 and `release` run 49073350903 succeeded (an earlier `release` run for the same commit, 49072972277, failed its verify step and was superseded). On the host the release file names `1dfd6f6d`, the deployed `config/model-policy.json` maps Neon and Hydrogen with Haiku pointing at Hydrogen, and `model.routes` still shows `geminiKey: false`.
