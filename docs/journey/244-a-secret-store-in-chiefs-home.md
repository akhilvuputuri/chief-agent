# 244 — A secret store in Chief's home

Work date(s): 2026-12-23. Written/revised: 2026-12-23.
Status: tested, not yet released. A credential-handling change: it waits for the owner's explicit decision before merge. No real key and no real Telegram chat has been used.

> **Update, 23 December 2026 ([release closure](#release-closure--2026-12-23)):** approved by the owner and released in `b08e702a`; a real `/secret` in Telegram is not yet verified.

## User-visible problem and preceding iteration

On 17 December the owner asked Chief for Google Maps abilities, built by a coding job. The job's plan put the Maps API key in a new environment variable in `compose.yaml` (reported, from the job's plan in production). That plan cannot reach production by Chief's own path:

- Chief never merges a PR that touches Compose (`hardStopMergePath` in `src/coding/merge-policy.ts`).
- The release guard refuses Compose changes; each one needs a hand-written operator rollout ([cloud development](../cloud-development.md)).
- The Gemini key has waited ten days on exactly this rollout (draft PR 590).

So any new tool that needs a new API key could not be released by coding job, review, Merge card and automatic release, although that path works for ordinary changes. The cause: the only place a credential could live was a per-variable line in Compose.

This builds on the shell and the persistent home ([journal 213](213-chief-gets-a-shell.md), [journal 215](215-a-home-that-lasts-and-scheduled-commands.md)), the home's history ([journal 224](224-file-tools-and-history-for-the-home.md)) and the owner's position of 30 November that Chief owns its machine ([the shell](../shell.md)).

## Evidence

- Reported: the coding job's Compose plan (17 December), and the Gemini key waiting on PR 590.
- Code read on `cb0d8dd0`: `hardStopMergePath` stops on `compose*.yml` and `.env*`; the release guard refuses Compose changes; credentials are read from `process.env` (`src/config.ts`) or, for MCP connections, from the JSON in `MCP_CREDENTIALS_JSON` (`src/mcp.ts`).
- Code read: the path of an incoming Telegram message (below).

## Diagnosis and alternatives

The store belongs where Chief already keeps what lasts: its home, the `chief-home` volume at `/home/chief`. A new key then needs no Compose line, no restart and no rollout; the owner sends it once in Telegram.

Alternatives considered:

- A database table, encrypted. Needs a migration (an operator rollout again) and an encryption key that is itself a new environment variable. Files in the home need neither.
- A general `.env` file in the home read at start-up. Needs a restart after each change and changes how every existing credential is read.

## Implementation and review

`src/home-secrets.ts`:

- **Store.** One file per secret at `~/.secrets/NAME`: folder mode 0700, files 0600, written whole and renamed. A name is `^[A-Z][A-Z0-9_]{1,63}$`. Without a persistent home the feature is off and `/secret` says so.
- **`secret(name)`** for gateway code: the environment variable of that name if set, else the stored file under `CHIEF_HOME`, else undefined. Read at call time, so no restart is needed after the owner sets one. How existing credentials are read is unchanged.
- **`/secret`**, handled in `src/telegram.ts` before any other handling of the message, only from the allowed owner in a private chat (`allowedChat`, as every owner command):
  - `/secret NAME value` stores it (the rest of the message, trimmed; refused when longer than 8 KiB), deletes the owner's message, and replies with the name and the path. If the delete fails, the reply says so and asks the owner to delete it.
  - `/secret` lists the names with the time each was set. `/secret NAME` says whether it is set and how to set or remove it. `/secret NAME remove` deletes it.
  - Every `/secret` message is deleted unless it is a valid name alone or a valid name followed by `remove`. That covers a bad name, a value over 8 KiB, a server with no home, and a key sent without its name (which is parsed as the name). The reply then says how to send it properly.

**Redaction.** Every stored value is registered with the exact-match redaction of `src/secret-values.ts` when set, at start-up (`src/main.ts`) and as each turn starts (which also covers a key Chief wrote into `~/.secrets` itself). Shell output, file reads, tool failure text and commit subjects already pass through that redaction. A value shorter than 12 characters is not registered: that is the existing rule of `secret-values.ts`, kept as it is. For such a value the "Saved" reply says it is too short for Chief to hide automatically if a script prints it.

**History.** `.secrets/` is in the first `~/.gitignore`, and a home whose `.gitignore` already exists gains the line once, after its other lines, which are kept. The snapshot also leaves out any path under `.secrets/`, so a key is not committed even if the line is later taken out.

**What Chief is told.** Each turn's context gains `homeSecrets`: the names only, and one sentence: a script reads a key from `~/.secrets/NAME`; never print or send a value; ask the owner to send `/secret NAME value` and never to paste a key into ordinary chat. It is with the stable context keys, beside `homeSkills`.

**Coding jobs.** `AGENTS.md` gains a rule: a new integration's key is read with `secret(NAME)` or from `~/.secrets/NAME`, never a new Compose or `.env` variable. The `coding_start` description says the same in one sentence, so the coordinator stops writing "put the key in Compose" into job requests. The worker image is unchanged.

**MCP connections** are not changed. Their credential is an object of owner and token parsed once from `MCP_CREDENTIALS_JSON` when `McpTools` is built, and `configured` is read from it; using the file lookup would change that shape and when it is read, which is not a small change.

Independent review of `bd6c4c32` (23 December): REQUEST CHANGES. A key sent without its name (`/secret` followed by the key alone) was parsed as the name, so the message was not deleted and the key stayed in the chat. Fixed by deleting every message except a valid name alone or a valid name followed by `remove`, with a test that fails on `bd6c4c32`. The reviewer also noted that values under 12 characters are not redacted; the reply now says so.

### Where an incoming Telegram message goes, and the value in each

| Place                                                                                  | What happens to a `/secret` message                                                                                                   |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Polling (`src/telegram-polling.ts`)                                                    | Logs only the outcome of each `getUpdates`, never an update's content.                                                                |
| `inbound_updates`                                                                      | The update id, the owner and a status; no text (`db/001_initial.sql`). The `/secret` handler claims the row like every owner command. |
| Conversation history and its tables                                                    | Not reached: the handler returns before the conversation code.                                                                        |
| Runs, `runtime_calls`, `events` (and the traces and agentwatch export built from them) | Not reached: no model turn runs for it. A later shell command that prints the value has its result redacted before it is stored.      |
| Memory learning                                                                        | Reads conversation history and runs, which never hold it.                                                                             |
| Ops log                                                                                | A failure logs `secret.command_failed` with the error's type only.                                                                    |
| The reply and the Bot API calls                                                        | Name and path only; `deleteMessage` sends the message id.                                                                             |
| The home's git history                                                                 | `.secrets/` is ignored and left out of every snapshot.                                                                                |
| The chat                                                                               | The owner's message is deleted; if Telegram refuses, the owner is asked to delete it.                                                 |

## What this protects against, and what it does not

- **It protects against accidents:** a key committed to the home's history, printed in a shell result, written to a log or trace, carried in the conversation, or left in the chat.
- **It does not protect a value from Chief's own commands.** Any command the shell runs can read `~/.secrets`, as it can already read the gateway's environment from `/proc`. This is the position the owner accepted on 30 November ([the shell](../shell.md)): Chief owns its machine, and the measures around secrets are against accidents, not a wall.
- **Not covered:** `/secret` in a photo caption or in a forwarded message is not treated as the command and reaches the conversation like any other text.
- **Not in the nightly backup.** The backup is of the database; the store lives in the home volume. A rebuilt host, or a lost `chief-home` volume, needs each key set again with `/secret`.

## Verification and outcome

Tested on a development machine, 23 December 2026:

- `tests/home-secrets.test.ts` (7 tests): the store's modes, names, listing, removal and the line end of a file Chief wrote; redaction on set and on `registerAll`; `secret()` preferring the environment and reading the home at call time; a secret not committed in a new home, in a home with its own `.gitignore` (whose lines are kept), and after the ignore line is removed; a shell command reading `~/.secrets/NAME` with the value redacted from stdout and stderr; every `/secret` form and its replies; the context key and the `coding_start` sentence.
- `tests/telegram-self-test.test.ts`, through the Telegram stand-in of [journal 236](236-a-stand-in-for-telegram.md): `/secret NAME value` stores the file, deletes the owner's message, replies with the name, and starts no model turn; `/secret` lists the name; a later turn sees the name in `homeSecrets`, runs `cat ~/.secrets/NAME` and gets the value redacted; then the synthetic value is absent from every table in the database, every Bot API call, every ops log line, every model input and the home's git log. A refused delete is said in the reply.
- `kite run check` and `kite run format:check`: see the PR.

Not verified: the real Telegram delete of an incoming message in a private chat (the Bot API documents it; the stand-in only records the call), a real key, and a real tool reading one.

## Owner decision — 23 December 2026

Asked: "May Chief have the secret store in draft PR 600?" The owner answered: "Yes, merge it." The credential-handling change is approved; it is tested and not yet released.

## Follow-up and next iteration

- The owner's decision on this credential-handling change, then an ordinary release (no Compose or database change).
  > **Update, 23 December 2026:** the owner gave the decision on 23 December 2026 (see above), and the release followed (see the release closure below).
- After release, the Maps work can store its key with `/secret GOOGLE_MAPS_API_KEY value` and read it with `secret()`.
- The Gemini key could move to the store too, which would make PR 590's rollout unnecessary; that is the owner's choice and is not part of this change.

## Release closure — 2026-12-23

- **Merge.** [PR 600](https://github.com/akhilvuputuri/chief-agent/pull/600) was merged as `b08e702a`, a squash of the reviewed head `1603b85d`.
- **Review.** Independent review (Claude Opus) gave REQUEST CHANGES on `bd6c4c32`: a key sent without its name was left in the chat. After the fix it gave APPROVE on the exact head `1603b85d`. CI passed on that head.
- **Release.** An ordinary release; no Compose or database change. The release workflow released it. The host's `RELEASE` file read `b08e702a` at about 16:12 UTC on 23 December 2026 (00:12 on 24 December, Singapore time). The gateway container was healthy about a minute after the restart, and `dist/home-secrets.js` is in the running image.
- **On the host.**
  - `~/.secrets` does not exist yet; the first `/secret` creates it.
  - The home's `.gitignore` does not have the `/.secrets/` line yet; the next home snapshot adds it. The snapshot skips `.secrets/` either way.
- **Not verified:**
  - a real `/secret` message in Telegram, so neither the delete of the owner's message nor a real key;
  - a tool reading a stored key.
- **Next, with the owner:** they will start a new Google Maps coding job and send the key with `/secret GOOGLE_MAPS_API_KEY`.

> **Update, 24 December 2026 (Singapore time; 23 December, about 16:12–16:14 UTC):** the store holds its first secret, and its read path is verified on production.
>
> - **The key.** At the owner's request, a Google Maps Platform API key was created in the owner's existing Google Cloud project. The owner first approved linking a billing account to that project.
>   - Google's Maps onboarding created the key and limits it to the Google Maps Platform APIs: 32 of them, including the Routes API and Places API (New).
>   - It was not narrowed further and has no application (IP) restriction.
> - **A live request.** One request from a development machine succeeded: Routes API `computeRoutes` with `TRAFFIC_AWARE` returned HTTP 200 with a duration and a traffic-free duration.
> - **Placed by an operator, not with `/secret`.** At 16:14 UTC the key was written into the store as `GOOGLE_MAPS_API_KEY` over SSH from standard input; the owner had allowed placing keys on 23 December.
>   - The folder is 0700 and the file 0600, both owned by the gateway's user.
>   - In the running gateway, `SecretStore.list()` returns that one name and `secret("GOOGLE_MAPS_API_KEY")` returns a 39-character value.
> - **Ignore line.** `/.secrets/` was added to the home's `.gitignore` by hand in the same step (the host would have added it at the next snapshot). `git check-ignore` confirms the file is ignored.
> - **Still not verified:** `/secret` in real Telegram. No tool uses the key yet.
> - **Next.** The line above is corrected: the owner does not need to send the key. They start a new Google Maps coding job, and nothing in Chief reads the key until that job's change is merged.

## Follow-up — 24 December 2026

- **Found** by the independent reviewer of PR 607, and confirmed on `91719cc1`:
  - A call a command makes through the tool bridge (`chief tool NAME '{…}'`, `bridgeCall` in `src/agent.ts`) stored its arguments in `runtime_calls`, and from there in the trace export, with no redaction.
  - A script that read a key from `~/.secrets` and passed it in an argument (say, a URL with `?key=…` given to a web tool) put the value in the database.
  - The stored result could echo it back the same way.
  - A key the script had written into `~/.secrets` itself was not yet registered for redaction, because registration happened only at start-up and as each turn starts.
- **Fix.** Only the stored copies change; the tool still gets the real arguments and the command the real result.
  - A bridge call first registers every value in the store (`registerAll`).
  - Its stored arguments then pass through `scrubTrace(redactSecretValues(…))`, as shell output does.
  - Its stored result has every registered value replaced (`redactSecretValuesIn`).
  - Failure text already went through `toolError`, which redacts.
  - The trace export gets the same redacted copies, because `beginCall` and `endCall` pass them on.
- **Test.** `tests/tool-bridge.test.ts`: a command writes a synthetic key into `~/.secrets`, then passes it in a `chief tool web_search` argument to a tool that echoes it. The tool receives the real value; no table holds it. The test fails on `91719cc1`.
- **Review of this fix (PR 616), same day.** The first version rebuilt a stored result key by key, which turned a date into an empty object: a tool whose result holds database timestamps (`job_list`, for one) would have stored `created_at: {}`. The result is now put through JSON first, so a date is stored as its ISO string as before and only a secret value is replaced; a test covers a date and a buffer.
- **Not covered.** The model's own calls (`src/custom-agent.ts`) are stored as before: the model never sees a value, because shell output is redacted. A value under 12 characters is still not redacted.
- **Status.** Tested, not yet released.
