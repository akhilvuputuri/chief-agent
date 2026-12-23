# 245 — Can Chief move to Claude Opus 5.6 and Gemini Helium, with Gemini live as the fallback?

Work date: 23 December 2026. Written: 23 December 2026.
Status: released 23 December 2026 in `c55ff340` (PR 598): the main, judge and standard roles are Claude Opus 5.6, and Helium is Haiku's Gemini stand-in. Gemini has been live as the fallback since PR 590's rollout (`355f3c27`). Opus 5.6 has not yet served a Chief call through the adapter. Earlier: Gemini is live as the fallback behind Claude since 23 December 2026 (PR 590's rollout, `355f3c27`). A real fallback was tested from a development machine. The move to Opus 5.6 and Helium is in this change (not yet merged). Opus 5.6 and Sonnet 5.6 have not yet served a Chief call through the adapter.

## User-visible problem and preceding iteration

[Journal 239](239-gemini-direct-provider.md) added Gemini as a direct pathway between Anthropic direct and OpenRouter; [journal 240](240-enabling-the-gemini-route.md) prepared the Compose line that lets production use it; [journal 241](241-pi-coding-on-gemini.md) let Pi coding jobs run on Gemini. Until today production had no Gemini key, so a Claude failure still went straight to OpenRouter.

On 23 December 2026 the owner asked for three things:

- put Gemini behind Claude as the fallback once it is tested, because the Claude usage quota lasts until mid January;
- switch to Gemini as the main provider later, gradually, on request;
- move both providers to the models they have released since.

The owner also said the agent may place secrets itself. Earlier entries had left the host key to the owner.

## Evidence

**Key and rollout (measured on the host, 23 December):**

- **Key placed.** The agent put the owner's Google AI Studio key in `/opt/hermes-companion/.env` over SSH standard input. It is one 39-character `GEMINI_API_KEY` line; the file is still root-owned with mode 600, its other 91 non-empty lines are unchanged, and a backup is kept as `.env.bak-20261223-gemini`. The value was never printed.
- **Rollout.** [PR 590](https://github.com/akhilvuputuri/chief-agent/pull/590) merged as `355f3c27`. Its `BASE` was `cb0d8dd0`, the live release after PR 596. The uploaded `scripts/deploy-gemini-key.py` had the same SHA-256 as the merged file. The script printed `{"deployed": "355f3c27…", "healthy": true, "geminiKey": "configured"}`.
- **Gateway after the rollout.** `RELEASE` is `355f3c27`, `/healthz` is ok, and the gateway container has a non-empty `GEMINI_API_KEY` (checked as presence only). The startup `model.routes` line shows `geminiKey: true`, with the main, standard, fast, judge and media routes on `anthropic-direct` and the second judge on `openrouter`. There were no warn or error lines after the start.
- **The next automatic release.** The `checks` run for `355f3c27` (51359897374) and the automatic `release` run (51360864697) succeeded, so later releases accept the installed Compose file.

**A real fallback (measured once, from a development machine, about a cent):**

The script used the real router and the bundled policy with a deliberately invalid Anthropic key, the owner's Gemini key and a local OpenRouter key. Each case was a tool call and its result.

| Case                                     | What served it                                                                                             | Fault and log line                                                                                                                        | Owner notice                                                                                                                                       |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opus 5.5 slug                            | `google/gemini-4-neon`, `route: gemini-direct`, `fallback_from: anthropic-direct`, `fallback_reason: auth` | Anthropic HTTP 401 `authentication_error`; `model.provider_fallback` with `from: anthropic-direct`, `to: gemini-direct`, `cooldownS: 600` | "A direct Claude call failed: the API key was refused (HTTP 401) … Chief is retrying it on Gemini (google/gemini-4-neon) with your Gemini credit." |
| Opus 5.5 slug, its second call           | Neon, marked `fallback_cooldown: true`                                                                     | none: Claude was skipped for the cooldown                                                                                                 | none                                                                                                                                               |
| Haiku 5.5 slug                           | `google/gemini-4-hydrogen`, `fallback_cooldown: true` (an auth fault cools every Anthropic model)          | none                                                                                                                                      | none                                                                                                                                               |
| Sonnet 5.5 slug, Gemini key also invalid | OpenRouter, `fallback_chain: ["anthropic-direct","gemini-direct"]`                                         | Gemini HTTP 400 `INVALID_ARGUMENT`, `api_key_invalid`, classified `auth`                                                                  | "A direct Gemini call failed … retrying it through OpenRouter"                                                                                     |

**What Anthropic returns when the quota is spent (reported from Anthropic's documentation, 23 December):** a monthly spend cap returns HTTP 429 `rate_limit_error` with `error_code: enforced_spend_limit_reached`. `src/anthropic.ts` classifies that code as `billing` before it looks at the 429, so every Anthropic model cools for 600 s and calls go to Gemini, with one notice an hour per model. The page on API credits that come with a Claude plan gives the message for an exhausted balance ("Your credit balance is too low …") but not its status code. If that is the 402 `billing_error` in Anthropic's error table, it is classified the same way. If it is a plain 400, it is `rejected`: each call fails once at Anthropic, before any output and without a cooldown, then goes to Gemini. Either way the call is served. Not measured: the credit has not run out.

**The new models (reported, checked 23 December 2026):**

- **Anthropic, from its models overview and model pages:** Claude Opus 5.6 (`claude-opus-5-6`) and Claude Sonnet 5.6 (`claude-sonnet-5-6`) were released on 21 December 2026 at the 5.5 prices:
  - Opus: $4 input and $20 output, cache read $0.20, five-minute cache write $5;
  - Sonnet: $2 and $10, cache read $0.10, cache write $2.50.

  Both have a 1M context, 128K output and adaptive thinking that is always on. Claude Haiku 5.5 is still the newest Haiku. OpenRouter lists the same models and prices as `anthropic/claude-opus-5.6` and `anthropic/claude-sonnet-5.6`.

- **Google, from the AI Studio models page and the live `models` list for the owner's key:** `gemini-helium` (Gemini Helium) was released on 18 December 2026, under the Gemini 4 heading, "for high-volume workloads". It costs $1.50 input and $7.50 output, cache read $0.075 (OpenRouter's `google/gemini-helium`), the same as Hydrogen, with a 1M context and 64K output. Neon and Carbon are unchanged; `gemini-4-argon` has routed to Carbon since 15 December. The docs do not say whether Helium replaces Hydrogen.

**Compatibility with the direct Anthropic adapter (reported from Anthropic's "What's new" pages and the Opus 5.6 migration guide):** both 5.6 models accept the settings the adapter sends:

- adaptive thinking (Sonnet 5.6 rejects `between_tools`, which the adapter never sends);
- `output_config.effort` from low to max;
- mid-conversation system messages.

Both now enforce the history check on replayed thinking by default. The guide documents `thinking-binding-controls-2026-08-01` with `block_binding.prefix_mismatch_behavior: "drop_block"` as the way to drop failing blocks instead, and the adapter already sends both. The other breaking changes do not touch the adapter: it uses no strict tools or structured outputs, computer use, MCP connector, fast mode or batch output. Thinking blocks from Opus 5.5 carry over to Opus 5.6, so running conversations keep their reasoning.

**The 5.6 models on the owner's account (measured once, 23 December, a fraction of a cent):** one tiny request each, sent from the production gateway container with its own key. The key was read from the container's environment and never printed. Each request used the adapter's settings: adaptive thinking with `block_binding.prefix_mismatch_behavior: "drop_block"`, the `thinking-binding-controls-2026-08-01` beta, a system block and effort `low`. `claude-opus-5-6`, `claude-sonnet-5-6` and `claude-opus-5-5` each returned HTTP 200 with `end_turn`. Opus 5.6 needs 30-day data retention unless an organisation is eligible for zero retention, so this also shows the account meets that requirement. Checked before release because the session moving Pi coding to 5.6 pointed it out.

**The 5.6 slugs on OpenRouter, the chain's last step (measured once, 23 December, a fraction of a cent):** `anthropic/claude-opus-5.6` and `anthropic/claude-sonnet-5.6` each answered a tiny request with `finish_reason: stop`. The serving provider was "Claude Platform on AWS". The reviewer had pointed out that the fallback test above used only the 5.5 slugs.

**Helium through Chief's adapter (measured once, half a cent):** these all completed:

- low, medium and high thinking;
- two parallel calls with one signature on the first, and their results followed by a state message;
- a step from another provider with a Claude-style call id and no signature;
- Chief's own coordinator tool schemas.

## Diagnosis and alternatives

- **Fallback first, switch later.** The chain from journal 239 already does what the owner asked once the key is there: Claude serves while it can, and a key, billing or spend-cap fault sends calls to Gemini. `MODEL_PROVIDER` stays `anthropic`. The full switch is `"MODEL_PROVIDER": "gemini"` in `config/runtime.json`, an ordinary release, when the owner asks.
- **Opus 5.6 for the main, judge and standard roles.** It is the model Anthropic now recommends for most workloads, at the same price as Opus 5.5. The Opus 5.5 and Sonnet 5.5 mappings stay, because the coding configuration still names them until Pi moves to a version that knows 5.6 (below), and so that a model choice stored before the change still routes.
- **Helium as Haiku's stand-in, in place of Hydrogen.** This is the agent's reading of "latest versions of each model". Helium is the newer Gemini 4 model at Hydrogen's price and listed for high-volume work, which is what the `fast` tier does. Hydrogen stays mapped. Moving back is one line under `providers.gemini.standIns`.
- **Not changed:** Haiku 5.5, which is still the newest Haiku; Neon as the stand-in for Opus and Sonnet; the second judge (`openai/gpt-6.1-sol`, another family on purpose); and the search helper (`google/gemini-3.8-flash` on OpenRouter, still Google's newest Flash).
- **Pi coding.** Pi 1.10.0's catalogue has neither 5.6 model nor Helium. Pi 1.11.0 (published 21 December) lists all three. Moving the coding runtime and `config/coding-pi.json` to them is handed to the session that built [journal 241](241-pi-coding-on-gemini.md), and depends on this change for the policy mappings.

## Implementation and review

- `config/model-policy.json`:
  - `main`, `judge` and the `standard` tier move to `anthropic/claude-opus-5.6`;
  - `providers.anthropic.models` gains `anthropic/claude-opus-5.6` and `anthropic/claude-sonnet-5.6` with the prices above;
  - `providers.gemini.models` gains `google/gemini-helium`;
  - `standIns` maps both 5.6 slugs to Neon, keeps the two 5.5 slugs on Neon, and points Haiku 5.5 at Helium.
- `src/anthropic.ts`: `PROFILES` accepts `claude-opus-5-6` and `claude-sonnet-5-6`, with a comment saying why they fit.
- `tests/model-policy.test.ts`: the bundled main and judge models, the two new Anthropic mappings, Helium's mapping and every stand-in.
- Independent review: pending.

## Verification and outcome

- **Tested:** `kite test tests/model-policy.test.ts tests/model-router.test.ts tests/anthropic.test.ts tests/gemini.test.ts`, 68 passing. The first full `kite run check` failed two tests in `tests/agents.test.ts` that pin the bundled `standard` tier to Opus 5.5. They now expect Opus 5.6.
- **Measured:** the rollout, the fallback and Helium, as above.
- **Not verified:**
  - a whole Chief turn on Opus 5.6 through the direct adapter: tools, replayed thinking and cache reads. AGENTS.md keeps production keys out of development checkouts, so the first such turn is the first production call after release; the probe above showed the request settings are accepted. If the API refuses something before any output, the chain serves the call on Gemini and the owner is told.
  - the status code of an exhausted plan-credit balance;
  - a turn that starts on Claude and continues on Gemini with real Claude thinking blocks.

### Release closure — 2026-12-23

[PR 598](https://github.com/akhilvuputuri/chief-agent/pull/598) merged as `c55ff340` after the independent review approved head `86ac87e5` and every check on that head passed. That head was a merge of main plus the renumbering of this entry from 243 to 245. The review had approved the code at `91fe6692`. The `checks` run (51366140216) and the `release` run (51367706472) succeeded, and `kite run release:status` reported the exact commit deployed with startup health passing. An ordinary release: no database or Compose change.

- **On the host:** `RELEASE` is `c55ff340`. The gateway is healthy with no warn or error lines after the start. Its bundled policy has `main`, `judge` and the `standard` tier on `anthropic/claude-opus-5.6`, the `fast` tier on Haiku 5.5, and the stand-ins as above. `model.routes` shows `geminiKey: true` and every Claude role on `anthropic-direct`.
- **Not yet seen:** a model call since the restart. The first owner message or scheduled run will be the first Opus 5.6 call through the adapter.

## Follow-up and next iteration

- After release: read the first `model.completed` lines for `anthropic/claude-opus-5.6` on `anthropic-direct`, with `thinking_dropped` and cache reads, and any `model.provider_fallback`.
- Pi on 5.6 and Helium (Pi 1.11.0), the worker image pin owed since PR 596, and the owner's answer on a live check of the Pi route.
- The full switch to Gemini when the owner asks, and Google's 1.25× cache-write charge from 12 January 2027, which the computed cost does not model.
