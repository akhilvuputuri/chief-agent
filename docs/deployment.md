# Deployment

Production runs on one AWS Lightsail VM in Singapore. It moved from DigitalOcean on 26 September 2026; see [Lightsail host and private logs](lightsail.md). The source lives at `/opt/hermes-companion`; private root-readable `.env` supplies existing credentials. Production Compose runs only the Node gateway and Postgres, plus a one-shot schema job.

The Hermes-to-custom migration was a historical cutover; do not rerun its reset or migration procedure to change a model. Current releases follow [cloud development](cloud-development.md), with reviewed operator procedures for Compose and database changes.

The code defaults are `AGENT_MODEL=openai/gpt-5.6-sol`, medium reasoning and provider price ceilings of $2/M input and $10/M output. The reviewed `config/model-policy.json` overrides the model and, through `priceCeilings`, the ceilings (now Opus 5.5 at $4/$20). `SEARCH_MODEL` is the separate Gemini research helper. Existing speech and Google credentials remain unchanged. `HERMES_URL`, `HERMES_MODEL`, and `INTERNAL_API_TOKEN` are not used by the custom production path.

## Changing the production model through a release

[`config/model-policy.json`](../config/model-policy.json) is the versioned, non-secret choice for the main OpenRouter model. It is bundled into the gateway image. The checked-in `main: null` deliberately preserves today's behavior: the gateway uses `AGENT_MODEL` injected by Compose from the private server `.env`, or Compose's 5.6 fallback. Once a reviewed PR sets `main` to an OpenRouter model ID, the bundled choice takes precedence over that injected value. Changing only a TypeScript default, `.env.example`, or the server `.env` then cannot override the bundled choice. No Compose or database change is needed to select a model through the repo.

For future model changes, a coding agent should:

1. Verify the exact OpenRouter model ID, tool/reasoning support and provider prices. The runtime requests medium reasoning and OpenRouter's default outage-aware provider routing (no price sort). It applies the provider price ceilings from the policy's `priceCeilings` when set ($4/M input and $20/M output since the owner-approved Opus 5.5 switch on 19 October 2026), otherwise `OPENROUTER_MAX_INPUT_PRICE`/`OPENROUTER_MAX_OUTPUT_PRICE` ($2/$10 by default). It fails explicitly when no provider meets those filters. The ceilings apply to every OpenRouter caller, including agents and coding models. Change them only on an explicit owner request, in the same reviewed file; never loosen them silently.
2. Edit **only** `config/model-policy.json` to set `main` to that ID. `null` reverts to the existing `AGENT_MODEL` environment behavior. No API keys or account data belong in this file. Run the normal checks and open a PR for independent review.
3. Merge the reviewed PR. The ordinary main-branch checks and release rebuild the gateway image, wait for idle work, recreate the gateway, check startup health and preserve a rollback image. A PR branch or passing CI is not a production model change; verify the exact release receipt.
4. Make a small owner-initiated Telegram request and confirm its `model.started`/`model.completed` record names the new model and reports an eligible provider outcome. Startup health alone cannot prove OpenRouter accepted the model. If that check fails, revert the policy change by PR and follow the normal release path; do not change the server `.env` to override a pinned policy.

The release SHA plus the policy file at that SHA identifies the intended model. The first `null` policy is intentionally different: its effective model still depends on the private server environment, which can be checked only through authorized runtime evidence. The normal release pipeline refuses Compose/database changes, but a policy-file edit is an ordinary application release. Cloud coding tasks therefore need repository and release permissions, not server SSH, to make a reviewed model change. There is no Telegram model-switch command or hot reload. Record the exact deployed SHA, policy value and smoke result without private prompts or credentials.

**Prompt caching.** `cacheHints` in `src/model.ts` adds provider-specific cache markers.

- **Anthropic models:** a top-level marker, plus markers on the opening system message, the owner's current message and the last message before the per-call state line (four breakpoints, the maximum; [journal 104](journey/104-opus-cache-misses-in-production.md)).
- **Google models:** a marker on the opening system message.

The opening system message holds the instructions, memories and the unchanging runtime configuration (agent and skill catalogues, domain guidance, availability; [journal 113](journey/113-bigger-context-and-cached-state.md)). The changing state stays in the final message.

In synthetic probes, Anthropic cached nothing unmarked, and Gemini's implicit cache missed whenever the request tail changed, which happens on every Chief call. After a model change, compare `cachedTokens` and `cost` across the calls of one turn in `model.completed`. Cached tokens alone do not show cache-write premiums. See [journal 100](journey/100-opus-main-model-and-caching.md).

**Agent models.** The same file maps subagent model tiers under `agents`: `default` names the tier an agent uses when neither the call nor its definition picks one, and `tiers` maps `fast`, `standard` and `strong` to OpenRouter model IDs. A tier left out is refused if requested. Change it the same way as `main`: verify the model's tools, reasoning and image support and its prices against the ceilings, edit only this file, and release through a reviewed PR. See [coordinator and agents](agents.md#models-and-effort).

**Provider.** A model ID is an OpenRouter slug either way. The same file's `providers.anthropic` lists the Anthropic models that go directly to the Anthropic API instead, when `MODEL_PROVIDER` is `anthropic` (the default in `config/runtime.json`) and the gateway has `ANTHROPIC_API_KEY`, and only while their listed prices fit `priceCeilings`. Without the key, which production does not yet have, every call uses OpenRouter. A direct failure before any output falls back to OpenRouter for that call. After a model change on the direct route, check `route` as well as the model and cached tokens in `model.completed`. Enabling, switching back and adding a mapped model are in [model providers](model-providers.md).

> **Update, 13 December 2026 ([journal 239](journey/239-gemini-direct-provider.md)):** a third provider, Gemini direct, sits between Anthropic direct and OpenRouter. `providers.gemini` in the same file maps `google/` models and names the Gemini model that stands in for the Claude slugs; `MODEL_PROVIDER` can be `gemini` to start there. After a change, `route` in `model.completed` may be `gemini-direct`; a stand-in's generation names the Gemini model that served it, while journals keep the requested slug. Not released, and inert in production until `GEMINI_API_KEY` is rolled out ([model providers](model-providers.md#gemini-direct-and-the-provider-chain-13-december-2026)).

`SEARCH_MODEL` is a separate research helper. The media specialist falls back to the main model when `MEDIA_MODEL` is empty. `MEDIA_MODEL` now lives in `config/runtime.json`, and production Compose does not pass it, so a reviewed PR that sets it there takes effect on the next release ([configuration](configuration.md)).

For application releases, verify `/healthz`, Compose health, runtime traces and a small bounded model smoke. Do not drop schemas or delete volumes. The automatic release tags the previous gateway image for application rollback; database rollback is separate and not automatic.

> **Update, 15 November 2026 ([journal 196](journey/196-chief-stopped-listening.md)):** `/healthz` now also reports Telegram intake under `telegram` (`state`, `lastPollAgeS`, `pollFailures`, `handlersRunning`). It stays 200 while Telegram cannot be reached or polling is stale, so a Telegram-side outage cannot fail a release; it answers 503 only when Telegram rejects the bot token (401), which no wait or restart fixes. Read `telegram.state` after a release: `polling` within about a minute of start is the intake check that health alone did not give before.

Run only one Telegram poller for the token. Keep Postgres and health ports bound to loopback. Never run an unfiltered command that prints rendered Compose secrets into logs.

> **Update, 15 November 2026 ([journal 196](journey/196-chief-stopped-listening.md)):** a second poller no longer stops the gateway's polling for good. The gateway retries every 5 seconds through a 409, logs `telegram.polling_stopped` with `kind: conflict`, and after 10 minutes tells the owner that another program is using the token. Any `getUpdates` call made by hand, including a diagnostic one, is such a poller while it runs, and one made with an `offset` confirms (removes) the updates before it.
