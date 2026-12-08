# Configuration and secrets

Issue [#143](https://github.com/akhilvuputuri/chief-agent/issues/143) separates three kinds of configuration that used to share the production `.env`:

| Kind                 | Where it lives                                                        | Examples                                                                                             |
| -------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Behaviour settings   | `config/runtime.json`, reviewed in PRs and shipped by normal releases | models, budgets, price caps, feature switches, voice providers and models                            |
| Personal identifiers | Private environment (the repository is public)                        | allowed Telegram IDs, owner IDs, email addresses, spreadsheet IDs, Mini App origin                   |
| Secrets              | Private environment today; a secret store is planned (#143)           | bot token, API keys, Google client secret and refresh tokens, `LIBRARY_IDENTITY_KEY`, `DATABASE_URL` |

A secret or identifier reaches the production gateway only if `compose.yaml` passes it. `ANTHROPIC_API_KEY` and the optional `ANTHROPIC_WORKSPACE_ID` (the Console workspace, `wrkspc_…`, that a key not scoped to a workspace needs; an identifier, not a secret) are passed by `compose.yaml` from the enabling change ([journal 161](journey/161-enabling-direct-anthropic.md)), but reach production only through its reviewed operator rollout in [model providers](model-providers.md#enabling-it); until that has run, values in the server `.env` have no effect. Both default to empty, which keeps every call on OpenRouter. The workspace ID is an environment value, not a `config/runtime.json` setting, because that file refuses identifiers.

Other reviewed policy files already in the repo:

- `config/model-policy.json`: main and agent models, the nightly judge's model (`judge`, [learning](learning.md#nightly-judge)) and the model that cross-checks a sample of its verdicts (`judgeSecond`, since 13 November 2026), optional `priceCeilings` and optional `providers.anthropic`, the models that may go directly to Anthropic with their native IDs and list prices ([model providers](model-providers.md)). A pinned main model wins over `AGENT_MODEL`. When `priceCeilings` is set, it wins over `OPENROUTER_MAX_INPUT_PRICE`/`OPENROUTER_MAX_OUTPUT_PRICE` from both the environment and `config/runtime.json`, which keeps mirroring the code defaults.
- `config/tool-picker.json`: the Jev domain picker.
- `config/decisions.json`: the shadow decisions.
- `config/reasoning-effort.json`: Jev's reasoning-effort question, thresholds and escalation schedule ([reasoning effort](reasoning-effort.md)).

## `config/runtime.json`

```json
{ "schemaVersion": 1, "settings": { "MEDIA_MODEL": "", "VOICE_REPLIES": "false", … } }
```

- **Only behaviour settings are accepted.** `settings` takes only the names in `RUNTIME_SETTINGS` (`src/config.ts`). Any other name is rejected when the file is read, so a secret or identifier cannot be committed through this file. Examples: `TELEGRAM_BOT_TOKEN`, `OPENROUTER_API_KEY`, `GMAIL_EMAIL`, or a typo.
- **Same validation as the environment.** Values go through the same schema as environment values, so an invalid value fails startup. The release health check then restores the previous image. A test checks the committed file.
- **The committed file mirrors the code defaults** and lists every setting, so it is the full record.

### Precedence during the move

An environment value still wins over the file.

- **Passed by Compose (20 names):** production's Compose file passes these with Compose defaults, so the file cannot change them in production until Compose stops passing them. That step is part of the operator rollout in #143.
- **Not passed (`MEDIA_MODEL`, `TOOL_PICKER`, `MAIL_INDEX`, `SHADOW_DECISIONS`, `EFFORT_PICKER`, `TELEGRAM_TOPICS`, `CODING_QUIET_HOURS`, `MODEL_PROVIDER`):** the file is already authoritative in production. Editing them in a PR changes production on the next release, with no operator step, and a server `.env` line for them has no effect. `MODEL_PROVIDER` (`anthropic`, the default, or `openrouter`) chooses whether policy-mapped Anthropic models go direct; it does nothing until the gateway has `ANTHROPIC_API_KEY` ([model providers](model-providers.md)). `CODING_QUIET_HOURS` (`HH:MM-HH:MM`, Asia/Singapore, empty for off) holds coding progress that would start a new message ([journal 115](journey/115-fewer-coding-notices.md)).

> **Update, 7 December 2026 ([journal 237](journey/237-telegram-features.md)):** three more settings are not passed by Compose, so the file is authoritative for them:
>
> - `TELEGRAM_LIVE_TYPING` (`on`, the default, or `off`). On, the final answer is typed into a Telegram draft with a Stop button, and the direct Anthropic route streams `finish_turn`'s input (`eager_input_streaming` on that tool only). Off, model requests are exactly as before and no Stop handler is registered.
> - `TELEGRAM_JOB_TOPICS` (`on`, the default, or `off`) turns the topic per coding job on or off. Jobs that already have a topic keep it.
> - `QUIET_HOURS` (`HH:MM-HH:MM`, Asia/Singapore, default `23:00-07:00`, empty for off). Inside the window only replies and reminders ring; everything else Chief sends arrives silently. It is separate from `CODING_QUIET_HOURS`, which still holds coding progress back.

To make the switch safe:

- At startup the gateway logs `config.loaded` with `envSettings`: the names, never the values, of settings whose environment value differs from the file.
- Before Compose stops passing these names, update `config/runtime.json` to production's current values for exactly those names. Then the switch changes nothing.
- When `envSettings` is empty after the switch, the file is authoritative.

To change a behaviour setting today, edit `config/runtime.json` in a PR. It takes effect in production on the next release for the five names above. `TOOL_PICKER` (`jev`, `off` or `all`), `SHADOW_DECISIONS` and `EFFORT_PICKER` all send messages to Jev; stopping that traffic needs `TOOL_PICKER` set to `off` or `all` and the other two set to `off`. Since [journal 107](journey/107-stable-tools-and-effort.md), `TOOL_PICKER` is `all`: every available tool domain on every call, with no Jev pick. For the others, it takes effect once Compose stops passing them; until then the production `.env` value wins.

Locally, a `.env` line that sets a behaviour name, even to an empty value, overrides the file. Delete such lines rather than leaving them empty. `config.loaded` lists them.

```sh
AWS_PROFILE=chief-logs kite run logs:cloudwatch -- config --since 2h
```

## Next steps (#143)

1. **Done in this PR:** `config/runtime.json` and the override log.
2. **Align and shrink Compose:** align the file with production's overridden values, then remove the behaviour names from `compose.yaml`. This is a reviewed operator rollout.
3. **Secret store:** secrets and identifiers move to AWS SSM Parameter Store under `/chief/prod/`. The host renders `.env` from it at start, using a read-only IAM user. The old `.env` stays as a fallback for one verified release.

> **Update, 8 December 2026 ([journal 236](journey/236-a-stand-in-for-telegram.md)):** `TELEGRAM_API_ROOT` is a new optional environment setting, used only by the self-test. It is not a behaviour setting and is not in `compose.yaml`. The address it names receives the bot token with every call, so set it only to a stand-in on the same machine.
