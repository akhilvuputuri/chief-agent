# The 5.6 coding models and the Pi 1.11.0 worker image — tested, not yet released, 24 December 2026

- **What ([journal 246](docs/journey/246-pi-1-11-and-the-5-6-coding-models.md#release-closure--2026-12-24)):** `config/coding-pi.json` and `config/boxes.json` pin the worker image `sha256:b6d3fa25…`, built from `5bd1a7ed` with Pi 1.11.0 and the 1-hour prompt cache setting; the Pi coder is `anthropic/claude-sonnet-5.6`, the Pi reviewer and the legacy squad's reviewer `anthropic/claude-opus-5.6`.
- **State:** branch `chore/pin-pi-1-11-image-and-5-6-coding-models`. Tested against stand-in servers. PR 601 (Pi 1.11.0) is live in `5bd1a7ed`.
- **Next:** review and release; then the first real job on the 5.6 models is the first evidence of any of this against the real API.
- **Kept:** `previousImages` lists `5c55ed31`, `537f6c79` and `90cb1dcc`; open jobs were on each on 23 December. Drop one only when the host shows no open job on it.

> **Update, 24 December 2026 (released):** live in `9f29830c` (PR 613); the host shows the new image and the 5.6 models in the gateway's configuration and a healthy start. No job has started on the new image yet. Do not roll back with a plain revert; the forward steps are under "Rolling back" in [journal 246](docs/journey/246-pi-1-11-and-the-5-6-coding-models.md#update-24-december-2026-the-pin-and-the-56-models-second-step-tested-not-yet-released).

# Pi 1.11.0 and the 5.6 coding models — first step tested, not yet released, 23 December 2026

- **What ([journal 246](docs/journey/246-pi-1-11-and-the-5-6-coding-models.md)):** the coding runtime pins Pi 1.11.0, whose catalogue lists `claude-opus-5-6`, `claude-sonnet-5-6` and `gemini-helium`. No host behaviour changes.
- **State:** branch `chore/pi-1-11-and-5-6-coding-models`. Tested against stand-in servers. PR 596 (Pi coding on Gemini) is live in `cb0d8dd0`, without a worker image built from it.
- **Next:** release; build the worker image; then pin it together with the Claude models of the coding configuration moving to 5.6 (the coder and reviewer in `config/coding-pi.json`, the reviewer alone in `config/coding.json`), once the gateway's model policy maps the new slugs.
- **To confirm with the owner:** Opus 5.6 needs 30-day data retention on the Anthropic account unless the account is eligible for zero retention.

# Gemini live behind Claude; moving to Opus 5.6 and Helium — 23 December 2026

- **What ([journal 245](docs/journey/245-latest-models-and-gemini-fallback.md)):** Gemini is the live fallback behind Claude since PR 590's rollout (`355f3c27`); `model.routes` shows `geminiKey: true`. A real fallback was tested. This change moves the main, judge and standard roles to Claude Opus 5.6, maps Sonnet 5.6, and makes Gemini Helium Haiku's stand-in.
- **Switching:** the full switch to Gemini is `"MODEL_PROVIDER": "gemini"` in `config/runtime.json` through an ordinary release, when the owner asks. When the Claude quota runs out first, a spend cap (429 `enforced_spend_limit_reached`) is classified `billing`, so calls go to Gemini for ten-minute windows with one notice an hour per model.
- **Owed:** Pi coding on 5.6 and Helium (Pi 1.11.0) and the worker image pin, in a Pi change.

> **Update, 23 December 2026 (released):** live in `c55ff340` (PR 598). The deployed policy has Opus 5.6 for the main, judge and standard roles and Helium as Haiku's stand-in. The first Opus 5.6 call had not happened at release time. The owner's key is in the host `.env`, with the previous file kept as `.env.bak-20261223-gemini`.

# Pi coding on Gemini — tested, not yet released, 13 December 2026

- **What ([journal 241](docs/journey/241-pi-coding-on-gemini.md), [model providers](docs/model-providers.md#pi-coding-on-gemini-13-december-2026)):** a Pi coding job's model can be served by Gemini. The worker runs Pi's own Google client against `/coding/worker/:id/pi/{coder,reviewer}/v1beta/models/<id>:streamGenerateContent`; the host checks the request, sets the thinking level and output cap, adds `GEMINI_API_KEY` and relays the stream (`src/coding/pi-gemini.ts`, `piGenerate` in `src/coding/controller.ts`). A model uses Anthropic when that is its first direct step, else its Gemini mapping or stand-in; no fallback between them. The runtime pins Pi 1.10.0.
- **State:** branch `feat/pi-coding-on-gemini`. Tested against stand-in servers; no coding request has reached the real Gemini API. Anthropic Pi jobs behave as before.
- **Next:** review and release; build and pin the worker image; the key rollout (draft PR 590) and the journal's live checks; then `MODEL_PROVIDER` to `gemini`.
- **Limitation:** a job on a worker image older than this change cannot run on Gemini until it is moved to the current image.

# Gemini key rollout — prepared, not merged, 13 December 2026

- **What ([journal 240](docs/journey/240-enabling-the-gemini-route.md), [procedure](docs/model-providers.md#gemini-key-rollout-procedure)):** one Compose line, `GEMINI_API_KEY: ${GEMINI_API_KEY:-}` after the gateway's `ANTHROPIC_WORKSPACE_ID`, and the one-time reviewed operator rollout `scripts/deploy-gemini-key.py` (tests in `scripts/test-deploy-gemini-key.py`), a copy of the Anthropic key rollout with the names changed.
- **State:** branch `ops/gemini-key-rollout`; offline tests only; not merged, not rolled out. `BASE` is unset, so the script refuses to run and one offline test fails until it is set.
- **Preconditions before merging:** PR 588 (the Gemini provider) released; a live check of the adapter against the real API; the owner's key in the host `.env`; `BASE` set to the live release SHA in a reviewed commit; independent review. Once merged, no other release can land until the rollout runs.

  > **Update, 13 December 2026:** the live check is done ([journal 239](docs/journey/239-gemini-direct-provider.md#live-verification--2026-12-13)); the key in the host `.env`, `BASE` and review remain.

# Gemini direct provider — tested, not yet released, 13 December 2026

- **What ([journal 239](docs/journey/239-gemini-direct-provider.md), [model providers](docs/model-providers.md#gemini-direct-and-the-provider-chain-13-december-2026)):** a third model pathway, the Gemini Developer API with a Google AI Studio key (`GEMINI_API_KEY`), in `src/gemini.ts`. `ModelRouter` builds an ordered chain per model: Anthropic direct, Gemini direct, OpenRouter. Only a failure before any output moves on; `"fallback": false` ends the chain; each direct provider has its own cooldown. `providers.gemini` in `config/model-policy.json` maps `google/gemini-4-neon` and makes it the stand-in for the three Claude slugs. `MODEL_PROVIDER` (`config/runtime.json`) is `anthropic` (all three), `gemini` (skips Anthropic) or `openrouter`. The owner asked for this on 13 December because the Anthropic account stops being funded in mid January 2027.
- **State:** branch `feat/gemini-provider`. Tested with mocked responses (`tests/gemini.test.ts` and the router, policy, log and trace tests); not yet verified against the real API; not released. Inert in production even once released: Compose does not pass `GEMINI_API_KEY`.
- **Next:** a live check with the owner's key (the list in the journal), the full local check, independent review and release; then the key rollout, one Compose line and a reviewed `scripts/deploy-gemini-key.py` (not written yet).
- **Limitation:** Pi coding jobs need a direct Anthropic route, so `MODEL_PROVIDER=gemini` or losing the Anthropic key stops Pi coding until a Gemini path is built.

> **Update, 13 December 2026 (released):** live in `f6023fe3` (PR 588) and inert: the host's `model.routes` shows `geminiKey: false` and unchanged routes. Still to do: a live check of the adapter with the owner's key, then the key rollout on branch `ops/gemini-key-rollout`.

> **Update, 13 December 2026 (verified live):** the live check is done, from a development machine with the owner's key ([journal 239](docs/journey/239-gemini-direct-provider.md#live-verification--2026-12-13)); no code change was needed. Haiku's stand-in is now Hydrogen (PR 591). What remains is the key in the host's `.env` and the rollout in draft PR 590.

# Upgrade plan and Phase 0 — in progress, 2 December 2026

- **Direction (owner, 30 November 2026):** Chief owns the always-on machine it runs on and should be able to run anything there; coding boxes are extra compute, not an isolation layer. [The upgrade plan](docs/chief-computer-plan.md) turns that into phases and lists the decisions that are the owner's. This supersedes "No automatic shell execution" further down this file for the shell described in the plan; self-deployment is unchanged. No shell is built yet.
- **Phase 0, first change ([journal 209](docs/journey/209-failed-writes-reach-the-model.md)):** a failed tool returns its own reason to the model and the turn continues; only writes to another service can be uncertain; an uncertain call holds back only its own operation. Tested, not yet released.
- **Operator:** settle an uncertain call with `docker exec hermes-companion-gateway-1 node dist/uncertain-cli.js list` and `... settle <call-id> failed|success "<basis>"` ([durable execution](docs/reliable-execution.md#inspecting-uncertain-writes)).
- **Pending:** the rest of Phase 0 (conversation history budget, helper allocations and direct web tools, calendar read range, host hygiene), then the shell.

> **Update, 2 December 2026:** the first change is live in `495a2cc2` (PR 537). The conversation history allowance ([journal 211](docs/journey/211-older-conversation-reaches-the-model.md), PR 538) is merged as `0925c1e6`. Helper allocations, direct web tools, the calendar range and the long-message reply ([journal 212](docs/journey/212-helpers-work-within-the-parents-allocation.md)) are tested, not yet released. Host hygiene and the shell are not started.

> **Update, 3 December 2026:** Phase 0 is live apart from host hygiene (item 0.11), which waits for the owner: journal 212 in `2927a00b` (PR 539). The shell ([journal 213](docs/journey/213-chief-gets-a-shell.md), [design](docs/shell.md)) is live in `baa8f5e2` (PR 540); the model has not used it in production yet. Quiet, frequent scheduled runs ([journal 214](docs/journey/214-quiet-frequent-scheduled-runs.md)) are tested, not yet released. After that the plan needs one operator rollout for a database and a Compose change (scheduled commands with no model turn, a persistent home).

> **Update, 3 December 2026 (later):** that change is built ([journal 215](docs/journey/215-a-home-that-lasts-and-scheduled-commands.md)): branch `feat/home-and-script-routines`, rollout script `scripts/deploy-chief-home.py`. Do not merge it without running the rollout straight after; until the rollout runs, the release refuses every later merge.

> **Update, 3 December 2026 (rolled out):** merged as `4ce7d90b` (PR 543) and rolled out the same day with the owner's approval; migration 038 is installed and the `chief-home` volume is mounted at `/home/chief`. The warning above no longer applies. Quiet, frequent routines ([journal 214](docs/journey/214-quiet-frequent-scheduled-runs.md)) are live too. No real request has used the shell, the home or a scheduled command yet. Host hygiene (plan item 0.11) still waits for the owner; the disk is at 84%.

> **Update, 3 December 2026 (host disk):** the unused images on the host were removed with the owner's approval: 62% of the disk used, 22 GB free. What was removed and kept is in [the plan](docs/chief-computer-plan.md), under item 0.11; the backup and `coding_model_calls` parts of that item still wait for the owner.

> **Update, 3 December 2026 (files):** the next part of Phase 3 is built on branch `feat/home-files` ([journal 222](docs/journey/222-files-in-and-out-of-the-home.md)): files the owner sends are kept in `~/inbox`, tools write to `~/files`, and a `fileId` is a path. Tested, not yet released; an ordinary release.

> **Update, 3 December 2026 (files, released):** live in `8b2fb408` (PR 554). Not yet used by a real message.

> **Update, 3 December 2026 (backup):** the nightly backup held the whole dump in memory and stalled the host for 12 to 16 minutes every morning ([journal 223](docs/journey/223-the-backup-held-the-dump-in-memory.md)). The fix, one flag in `deploy/backup-database.sh`, is on branch `fix/backup-streams`: tested, not yet released. After its release, read the next run with `journalctl -u hermes-backup.service`.

> **Update, 3 December 2026 (backup, released):** live in `988ad100` (PR 555). To do: after 4 December 03:17 UTC, read `journalctl -u hermes-backup.service` on the host and record the memory peak and duration in [journal 223](docs/journey/223-the-backup-held-the-dump-in-memory.md).

> **Update, 3 December 2026 (file tools and history):** the next part of Phase 3 is built on branch `feat/home-file-tools` ([journal 224](docs/journey/224-file-tools-and-history-for-the-home.md)): `file_read`, `file_write` and `file_edit` beside the shell, and the home as a git repository the host commits to after every command and file write. Tested, not yet released; an ordinary release.

> **Update, 3 December 2026 (file tools and history, released):** live in `123796e7` (PR 557). Not yet used by a real request. One test, `tests/calendar-approval.test.ts` ("a draft carries its deadline…"), has failed once in each of the last two full local runs and passes alone; not diagnosed.

> **Update, 3 December 2026 (skills in the home):** Phase 4 is built on branch `feat/home-skills` ([journal 225](docs/journey/225-skills-chief-writes-itself.md)). The owner answered decision D6 with "Yes, no approval": Chief writes its own skills as folders in `~/skills` (a `SKILL.md` and its scripts), each turn's context lists them, and with a home the draft-and-approve skill tools are not offered. Tested, not yet released; an ordinary release. No first skills are shipped.

> **Update, 3 December 2026 (skills in the home, released):** live in `76dc0c62` (PR 559). Chief has not written a skill yet; the first real request that makes it keep a method is the test. The full local check passed on this change, calendar test included.

> **Update, 3 December 2026 (a command calls Chief's tools):** the first step of Phase 5 is built on branch `feat/tool-bridge` ([journal 226](docs/journey/226-a-command-calls-chiefs-tools.md)): `chief tool NAME 'JSON'` in a shell command or a routine's command asks the gateway, over a Unix socket in its own container, to run one of Chief's tools with the checks a model's call gets. Tested, not yet released; an ordinary release that adds `bin/chief` to the image. `chief notify` is not built.

> **Update, 3 December 2026 (a command calls Chief's tools, released):** live in `45499884` (PR 561). No command has called a tool in production yet. Next: `chief notify`; retiring any tool waits for the owner's decisions D7 and D8.

> **Update, 3 December 2026 (a command tells the owner something):** `chief notify 'text'` is built on branch `feat/chief-notify` ([journal 227](docs/journey/227-a-command-tells-the-owner.md)): a command sends the owner one message through the bridge, labelled with where it came from, and prints nothing. Tested, not yet released; an ordinary release.

> **Update, 3 December 2026 (a command tells the owner something, released):** live in `dfef56eb` (PR 563). Neither bridge command (`chief tool`, `chief notify`) has been used in production yet; a real request is the test. Retiring any tool waits for the owner's decisions D7 and D8.

> **Update, 3 December 2026 (a command asks for a turn):** `chief wake 'text'` is built on branch `feat/chief-wake` ([journal 228](docs/journey/228-a-command-asks-for-a-turn.md)): a command queues a background turn of Chief's own, which runs as a routine's run does and may end silently. One such turn per command waits at a time. Tested, not yet released; an ordinary release.

> **Update, 3 December 2026 (a command asks for a turn, released):** live in `a6c420d8` (PR 565). None of the three bridge commands (`chief tool`, `chief notify`, `chief wake`) has been used in production yet. Known limits: a restart pauses queued and running background tasks, and a woken turn that does not end with an answer stays paused.

> **Update, 3 December 2026 (weekly signals):** `scripts/weekly-signals.sql` ([journal 229](docs/journey/229-weekly-signals.md)) prints, per week and with no text, how turns ended, failed tool calls by code, owner messages that signal a miss, replies that push work back, and use of the shell, file tools and `chief` commands. Run it read-only with `psql -At -F ' | '`; keep its output off the repository. Its first run showed a helper's report refused by validation as the most common call that did not succeed over eight weeks; that is the fault journal 216 fixed the same day, so later weeks should show it fall.

> **Update, 3 December 2026 (what is waiting, as a tool):** `open_loops` is built on branch `feat/open-loops-tool` ([journal 230](docs/journey/230-what-is-waiting-as-a-tool.md)): a read tool returning what is waiting on the owner, so a routine's run or a routine's command (`chief tool open_loops`) can check it. Tested, not yet released; an ordinary release.

> **Update, 3 December 2026 (what is waiting, as a tool, released):** live in `f1b272cd` (PR 568). Nothing shipped on 3 December (shell use, file tools, skills, `chief tool`, `chief notify`, `chief wake`, `open_loops`) has been used by a real request yet. What waits for the owner: a real request; decisions D7 and D8 (retiring tools), D9 (how often a proactive check runs, webhooks), D10 (a paid replay suite); whether a restart should resume background tasks it paused.

> **Update, 3 December 2026 (a command's calls in the traces):** built on branch `feat/command-traces` ([journal 231](docs/journey/231-a-commands-calls-in-the-traces.md)): the tool calls a routine's command makes are exported to the traces under the service `chief-command`. Tested, not yet released; an ordinary release.

> **Update, 4 December 2026 (a command's calls in the traces, released):** live in `d482a618` (PR 570). Still to do after 4 December 03:17 UTC: read the first nightly backup on the streaming script (see the backup note above). Besides D7 to D10 above, D11 (a bigger host) also waits for the owner.

> **Update, 4 December 2026 (backup, first streamed run):** the nightly backup of 4 December ran in 4 minutes 14 seconds with a 188 MB memory peak and no swap; the four runs before it took 12 to 16 minutes with about 1 GB of each ([journal 223](docs/journey/223-the-backup-held-the-dump-in-memory.md#the-first-nightly-run--2026-12-04)). The file is the same size. Not done: a restore of a streamed backup with the real key, which only the owner can do.

> **Update, 5 December 2026 (restart keeps unstarted work):** on branch `fix/restart-keeps-unstarted-tasks` ([journal 232](docs/journey/232-a-restart-keeps-work-that-had-not-begun.md)): at a restart a background task that had not started stays queued instead of being paused; the owner decided this on 5 December. Tested, not yet released. The owner also answered the other open points that day: the proactive check runs morning and evening (Chief sets it up when asked), a paid replay suite may be built (D10), and the host is not upgraded (D11).

> **Update, 5 December 2026 (released):** the restart change is live in `81d7ff13` (PR 573). On branch `fix/restart-log-field`: the start-up log line's count of kept tasks, which the log's field list had dropped. Still to put to the owner: a release pauses a watch's investigation and that watch waits for `/continue` or a cancel; whether an unstarted one should stay queued too.

> **Update, 5 December 2026 (replay suite):** on branch `feat/replay-suite` ([journal 233](docs/journey/233-a-replay-suite.md)): `evals/replay`, six synthetic scenarios that run whole requests against a complete Chief; `kite run eval:replay -- --live` runs them for about $0.65. Two full runs passed 6 of 6. Run it by hand after a change to how Chief behaves and record the result; the owner has not set a standing budget.

> **Update, 5 December 2026 (merged):** the replay suite is on main in `0d67a927` (PR 575). What comes next on the upgrade plan waits for the owner: real requests to Chief, a budget for replay runs, the watch question above, and D7/D8. Two small items need no decision and are not started: pruning old routine occurrences (the plan has it wait for real numbers), and the capacity report in the heartbeat log.

> **Update, 8 December 2026 (watches at a restart):** on branch `fix/restart-keeps-unstarted-watch-checks` ([journal 235](docs/journey/235-a-restart-keeps-a-watchs-check.md)): the watch question from 5 December is answered. The owner said watches should keep working, so a watch's investigation that had not started is kept queued at a restart. Tested, not yet released.

> **Update, 8 December 2026 (released):** the watch change is live in `797064a2` (PR 580). The owner also asked for a way to test Chief through Telegram without testing by hand. Options were researched that day and none is built: a fake Bot API behind grammY's `apiRoot`, Telegram's test environment, bot-to-bot messages, or a second user account.

> **Update, 8 December 2026 (stand-in for Telegram):** the owner chose the first. On branch `feat/telegram-self-test` ([journal 236](docs/journey/236-a-stand-in-for-telegram.md)): `evals/replay/fake-telegram.ts` and the replay world's `telegram` option run Chief's real Telegram code against a stand-in Bot API; `tests/telegram-self-test.test.ts` covers a message, topics, a file and an approval card in the ordinary checks. Use it before asking the owner to test something in Telegram. Tested, not yet released.

> **Update, 8 December 2026 (released):** the stand-in for Telegram is live in `57eb610e` (PR 582); the setting is unset in production. Open with the owner: a routine's command cannot change or cancel its own routine (`RoutineTools.call` in `src/routines.ts` refuses it), which the live run found; and Telegram's test servers, which need an API id and hash from the owner.

> **Update, 13 December 2026 (a script stops its own routine):** the owner said yes. On branch `fix/command-changes-own-routine` ([journal 237](docs/journey/237-a-command-stops-its-own-routine.md)): a routine's command may change or cancel its own routine, and what it printed is still sent when it stops itself. Tested, not yet released. Still open with the owner: an API id and hash for Telegram's test servers.

> **Update, 13 December 2026 (released):** live in `f6eca1bd` (PR 585). When running the replay suite, give `--max-dollars` 3 or more: a ceiling near 1 refuses a call by its worst case and the scenario stops (the runner now says so).

> **Update, 13 December 2026 (coding loop, [journal 238](docs/journey/238-what-a-coding-job-could-not-say-or-do.md)):** on branch `fix/coding-loop-retrospective`, from a review of coding job cd6b97b4 (PR 584): a coder may show a plan when the owner asks for one, answers and resolves review threads through its report, and its summary reaches the owner whole; Devin's status is out of the merge gate by the owner's decision. Host and worker change together, so the release needs a worker image and pin with no coding job open. Still unread: that job's traces on the host.

> **Update, 13 December 2026 (coding loop, released):** live in `e191b88e`: host change `8c519aad` (PR 586), worker image `sha256:5c55ed31…` pinned by `5f8fe019` (PR 592) with `537f6c79` and `90cb1dcc` both kept in `previousImages` (the earlier note to remove `90cb1dcc` still stands, once the host shows no open job on it). Not yet used by a real job, and the host was not read: check `coding.thread_answer_failed` in the logs after the first job that answers a review thread. Still unread: job cd6b97b4's traces.

# Dependency advisories — live in `1335f6d`, 11 November 2026

- **Changed:** lockfile updates within declared ranges (body-parser, qs, ip-address, fast-uri, fastify) and the Pi runtime's `undici` pin, 8.10.2 to 8.12.4. No source change. See [journal 164](docs/journey/162-advisories-in-the-dependency-tree.md) for which advisory reaches what.
- **Still flagged by OSV, deliberately:** zod 3.25.76 (no 3.x fix), minimatch 10.2.6 (fixed in 11.0.1) and `pi-coding-agent` 1.1.0's own undici 8.10.2. Kite refuses `overrides`, so the last two change only with `pi-coding-agent` 1.5.x (minimatch 11.0.3, undici 8.12.3). In a worker that pinned copy loads first and is the default dispatcher of built-in `fetch` (measured), so only the model calls, through `patientFetch`, use 8.12.4.
- **Measured exposure:** zod keeps one issue per failing array element even past `.max()`: 22 MB of heap for a 120 kB body, 1.1 GB for an 8 MB worker request. Bodies over 400 kB are allowed only on coding worker routes, and zod parses them only after the job's token is checked.
- **Pending:** a worker image built from this change, then its pin; the owner's decisions on `pi-coding-agent` 1.5.x or setting the worker's default dispatcher from the 8.12.4 copy, and on zod 4 or a length check ahead of zod on worker routes.

> **Update, 16 November 2026 ([journal 198](docs/journey/198-worker-arrays-check-length-first.md)):** the owner chose the length check. Arrays in the schemas a coding worker's request reaches check their length before their elements (`src/bounded-array.ts`); the 8 MB case went from 1.1 GB of heap to none. Tested, release pending. zod 3.25.76 is unchanged and still flagged, and other schemas keep zod's array.

> **Update, 16 November 2026 ([journal 198](docs/journey/198-worker-arrays-check-length-first.md#release-closure--2026-11-16)):** live in `0013525` (PR 494); the gateway is healthy and the deployed schema refuses a million bad elements with one issue. No coding job has gone through it yet.

> **Update, 17 November 2026 ([journal 203](docs/journey/203-pi-1-5-2.md)):** the owner chose the Pi upgrade. The coding runtime pins `pi-coding-agent` and `pi-ai` 1.5.2, with undici 8.12.3 and minimatch 11.0.3; OSV flags nothing in the Pi runtime's lockfile. The runtime's own undici dependency mentioned above was removed on 13 November (PR 479), so the copy Pi pins is the only undici 8 a worker loads. Tested, release and worker image pending. Still open: six undici advisories fixed in 8.12.4 that OSV records by Git range only (no published Pi pins 8.12.4), and zod 3.25.76.

> **Update, 17 November 2026 ([journal 203](docs/journey/203-pi-1-5-2.md#release-closure--2026-11-17)):** released in `3e1e314` (PR 514); the gateway is healthy on it. The worker image built from it, `sha256:537f6c79…`, is pinned for new coding jobs; the pin is not yet recorded as live, and no coding job has run on Pi 1.5.2. `sha256:90cb1dcc…` (Pi 1.1.0) stays in `previousImages` for the two jobs open on it; remove it at a later pin once they have closed.

> **Update, 17 November 2026:** the pin is live in `07f8118` (PR 516); the gateway is healthy on it. No coding job has run on Pi 1.5.2 yet.

# Direct Anthropic route — adapter released (`a7c1993`), enabling change prepared, 11 November 2026

- **Update, 11 November 2026, live:** PR 442 merged as `ef825c4` and rolled out; Opus 5.5 calls go direct in production, verified with a live call ([journal 161](docs/journey/161-enabling-direct-anthropic.md)).

- **Update, 11 November 2026 ([journal 164](docs/journey/164-claude-models-everywhere.md)):** a follow-up moves every model to Claude: the `fast` agent tier to Haiku 5.5, the judge to Opus 5.5, both direct; Jev, the search helper, embeddings and speech stay. A fallback to OpenRouter now sends the owner a Telegram message (at most one per fault an hour), and a rate limit cools only the model that hit it. Releases after the PR 442 rollout. The Gemini and GPT-6.1 Sol risks listed below no longer apply once it is live.

- **What:** a second model pathway, the Anthropic Messages API with a Claude Console key, alongside OpenRouter. `ModelRouter` (`src/model-router.ts`) sends a model direct only with `MODEL_PROVIDER=anthropic` (default), `ANTHROPIC_API_KEY` set, an entry in `config/model-policy.json` `providers.anthropic` (today only Opus 5.5) and listed prices within `priceCeilings`; otherwise OpenRouter exactly as before. A direct failure before any output (auth, permission, billing, rate limit, outage, unknown model, or a rejected 400) retries once on OpenRouter, with cooldowns; a refusal never falls back. Server-side refusal fallbacks are deliberately off. Optional `ANTHROPIC_WORKSPACE_ID` serves keys not scoped to a workspace. See [model providers](docs/model-providers.md) and [journal 160](docs/journey/160-direct-anthropic-provider.md).
- **State:** the adapter merged as `a7c1993` (PR #441) and was deployed on 11 November 2026 ([release run 43004943097](https://github.com/akhilvuputuri/chief-agent/actions/runs/43004943097), `release:status` success at 10:37 UTC, startup health passed); inert in production because the host has no `ANTHROPIC_API_KEY`, so the direct route has not run there. Verified live locally with a temporary key on 11 November 2026 ([live verification](docs/model-providers.md#live-verification-11-november-2026)).
- **Owner decisions (11 November 2026):** switch to the direct route; Chief's output allowance 32,000 tokens (was 8,000, which failed 3 of 6 hard prompts as empty responses); coding reviewer 64,000 (was 16,000); Opus 5.5 for the Pi planner and coder too. Cost is acceptable to the owner. Later the same day: 32,000 for the nightly learner's review pass (was 8,000), its procedure pass (was 16,000) and the judge (was 8,000) too.
- **Enabling change ([journal 161](docs/journey/161-enabling-direct-anthropic.md)), prepared on branch `claude/gifted-mccarthy-gond93`, awaiting review:** the two Compose lines; `BASE = a7c1993…` in `scripts/deploy-anthropic-key.py`; `CHIEF_MAX_OUTPUT_TOKENS` (32,000) on every call of Chief's agent loop; 32,000 sent explicitly by the learner's review pass (`LEARNING_LIMITS.reviewOutputTokens`), its procedure pass (`procedureOutputTokens`) and the judge (`JUDGE_LIMITS.outputTokens`), with their 5-minute call limit unchanged; `config/coding-pi.json` with Opus planner and coder and `reviewerMaxOutputTokens: 64000`. `config/coding.json` (Python squad) is unchanged.
- **Rollout:** only while the host's `RELEASE` is `a7c1993…`; confirm that before merging, because a merged Compose change blocks every later automatic release until the rollout runs. Then a long-lived Console key in `/opt/hermes-companion/.env`, the reviewed script, and a no-op release ([exact steps](docs/model-providers.md#key-rollout-procedure)). If another release lands first, `BASE` must change through review. Revoke the temporary 11 November test keys.
- **After enabling:** the [first live run checklist](docs/model-providers.md#first-live-run), including `coding_models` showing Opus 5.5 for every role (a role set with `coding_model_set` keeps its stored choice over the file).
- **Risks:** Chief's non-streamed OpenRouter calls could reach Node's 300-second header limit at 32,000 tokens (on fallback or after switching back; not observed), and a retry bills twice; one 32,000-token call can use much of a 900 s owner turn; on OpenRouter a larger allowance may enlarge the reasoning budget, so `fast`-tier (Gemini) agents may run slower or end `budget_exhausted`, and Gemini's acceptance of 32,000 is unchecked live; the learner and judge keep a 5-minute call limit, so a call slower than about 107 tokens a second cannot use 32,000 and is lost, and whether a GPT-6.1 Sol provider accepts `max_tokens` 32,000 under `require_parameters` (the judge) is unchecked; Opus is slower per token than the previous coder with the coding time limit unchanged; all coding roles now share one account's rate limits.
- **Still unverified:** the real OpenRouter fallback, live 429/5xx/402/403, the beta-not-enrolled 400 and the production role mix.
- **Switching back:** `"MODEL_PROVIDER": "openrouter"` in `config/runtime.json` through an ordinary release (a server `.env` line has no effect), or remove the key and recreate the gateway.

# Learning from completed work (#326) — phases 1 and 2 live (`e6f75f7`, `d7df9aa`), 28 October 2026

- **Owner decisions (28 October):** the recommended defaults for the issue's open questions: a 24-hour success window with no reaction required, a nightly learner run at 03:30 Singapore on the `standard` tier with fixed allocations and no dollar cap, and the first cut-back analysis four weeks after it goes live. Recorded in [learning from completed work](docs/learning.md#decisions).
- **Phase 1, revisioned memory ([journal 129](docs/journey/129-revisioned-memory.md)):** live in `e6f75f7` after the operator rollout of migration 010 on 28 October; 7 memories imported as legacy revisions. [Release record](docs/releases.md).
- **Pending:** compare cached tokens and `memory.selected` on the next owner turns with earlier days.
- **Phase 2, the nightly learner ([journal 130](docs/journey/130-nightly-learner.md)):** live in `d7df9aa` since 16:04 UTC on 28 October. Forwarded Telegram messages are now marked as someone else's words and never parsed as commands or approvals.
- **First night (29 October):** 7 tasks reviewed, all skipped (six routines, one cancelled), no model call. Most owner requests never become a tracked task.
- **Live:** learning from ordinary conversation turns (owner's choice), merged as `260c94c`, live since `b6e1071` (now `845595e`), prompt `learner-v2`.
- **Results so far:** on 30 and 31 October the learner reviewed 55 turns, saved nothing and refused one proposal a night, at about $0.07 a night. Why is unknown, because proposals were not recorded.
- **Live:** a private per-run record of input, model calls, proposals and outcomes (`ea9943c`, [journal 130](docs/journey/130-nightly-learner.md#no-record-of-what-the-learner-decided--2026-10-31)).
- **Live (owner, 1 November):** save more and prune later: prompt `learner-v3` (`c54ddcb`). Pruning goes through a coding session for now; a Telegram tool waits until the core works.
- **Step 2, recall (1 November):** `memory_recall` with pgvector ([recall](docs/recall.md)), live in `48d22d1`, fusion fix live in `40e9a6f`. First evaluation done. Next: see whether Chief actually calls it (`recall.searched`).
- **First night of saving more (1 November):** 1 fact and 5 lessons saved, 5 facts refused, $0.17. Two wrong lessons retired and three facts added in production. Fixes live in `58a921a`. Next feature: RAG with pgvector over conversations and learned memories (owner's choice: Postgres, not a separate store).
- **The learner looks further back (1 November), live in `ffca692`:** prompt `learner-v4` reviews up to 90 days back in batches of 10, and mines `learner-v3`'s items again ([journal 130](docs/journey/130-nightly-learner.md#looking-further-back--2026-11-01)). `learner-v4` never ran: `learner-v5` replaced it first, so the first night under `385e0d7` is also the first production test of the 90-day batches.
- **Procedures (1 November), live in `385e0d7`:** `learner-v5` saves facts only and `procedures-v1` revises one procedure per kind of work from two-week windows ([journal 130](docs/journey/130-nightly-learner.md#procedures-replace-one-item-lessons--2026-11-01)). The first two nights ran cleanly; procedures are now allowed 2,000 characters and the facts' word-matching refusals became flags, live in `c8f00dc` from 5 November ([journal 130](docs/journey/130-nightly-learner.md#first-two-nights-of-procedures-and-refusals-become-flags--2026-11-03)). After an owner-approved rewind, the procedure pass re-ran its 20 October to 2 November window on 9 November under the new limit and lengthened coding (1,320 characters) and calendar (969) ([journal 130](docs/journey/130-nightly-learner.md#re-running-one-procedure-window-under-the-new-limit--2026-11-08)). The first new weekly window ran on 11 November and lengthened coding (1,932 characters, near the limit), links and parcels ([journal 130](docs/journey/130-nightly-learner.md)).
- **The judge is tested on its own verdicts, every night (22 November), live in `dfcbadd` (PR 521) from 15:32 SGT:** controls and the repair gate's record use only facts the current judge prompt has judged, a new prompt reads every fact again, the judge's self-test runs on quiet nights too, and `learner-v8` is shown what Chief said before a turn ([journal 205](docs/journey/205-whose-supported-is-it.md), [learning](docs/learning.md#nightly-judge)). Measured before it: 6 of 16 controls faulted, all 6 on facts only `judge-v1` had passed; the repair ran once, on 18 November. No night measured after it. Next: the first nights; the owner's decision on the repair gate.
- **A fact names what the owner pointed at (13 November), live in `b8fe585` (PR 491) from 20:20 SGT:** a fact may bracket a detail the owner did not spell out, backed by words of the exchange and, when those are Chief's, on a note only; `judge-v4` and `repair-v2` read Chief's side of each exchange at high effort; `learner-v7` is told one request is no trait ([journal 195](docs/journey/195-what-the-owner-pointed-at.md), [learning](docs/learning.md#host-checks)). No night measured. Next: the first nights; the owner's decision on the repair gate.
- **Verdicts repair memory (13 November), not yet released:** a fourth nightly pass (`repair-v1`) rewrites facts the judge faulted within the owner's words, behind a gate on the judge's planted-error record; Chief has `memory_forget` and corrects memory in the turn when told; `scripts/memory-ledger.sql` ranks what to prune ([journal 185](docs/journey/185-verdicts-repair-memory.md), [learning](docs/learning.md#nightly-repair)). Next: the gate opening, then the repair's first nights.
  > **Update, 13 November 2026:** live in `a869463` (PR 478) from 02:32 SGT on 13 November.
- **The judge checks itself (13 November), not yet released:** `judge-v3` needs a host-checked quote for "followed" and "contradicted", sees call inputs and results and the exchange around a turn, and is tested each night with planted errors, a decoy memory, two repeats, and a second model on the sampled facts ([journal 183](docs/journey/183-can-the-judge-be-trusted.md)). Next: read a week of those counts with `scripts/judge-report.sql`.
  > **Update, 13 November 2026:** live in `8127632` (PR 475) from 01:47 SGT on 13 November.
- **One request is not a preference (13 November), not yet released:** `learner-v6` labels each fact standing, a note of one occasion or time-bound; notes stay out of turns until a repeat on another day; a habit on one day's evidence is flagged; redirects count as pitfalls; `judge-v2` reads a fact's kind and all its supporting messages ([journal 181](docs/journey/181-one-request-is-not-a-preference.md)). The judge's first run had found 12 of 26 facts overstated. Next: the overstated share among new facts.
  > **Update, 13 November 2026:** live in `e65e13e` (PR 473) from 01:17 SGT on 13 November.
- **Nightly judge (10 November), live in `fdff479` from 11 November:** a third pass on `openai/gpt-6.1-sol` checks each new fact against the owner's message and each turn against the memory in its context, and records verdicts without changing memory ([journal 157](docs/journey/157-nightly-memory-judge.md), [learning](docs/learning.md#nightly-judge)). Next: read the first nights with `scripts/judge-report.sql`.
- **Next:** read the judge's first verdicts (from 12 November) with `scripts/judge-report.sql`, and watch whether the coding procedure's next revision is refused for length; then phase 3 (weekly digest with undo, learner-drafted skills). No reaction signals: the owner does not want to label anything (29 October).

# Dependency hardening (#329, closed) — live in `211b2a2`, `9ab96c2`, `c4ba246` and `da2a5ff`, 27 October 2026

- **Postgres drops and shutdown ([journal 125](docs/journey/125-db-drops-and-shutdown.md)).**
  - A terminated or restarted Postgres session logs `db.idle_client_error` or `db.client_error` instead of stopping the gateway (tested on a local Postgres 16; not yet observed in production).
  - Shutdown is bounded at 8 s and drains Telegram handlers first. Its first production stop completed in 160 ms.
- **Fetch hygiene and Node 22.23.4 ([journal 126](docs/journey/126-fetch-hygiene-and-node.md)).**
  - The gateway runs Node v22.23.4, which fixes a fetch hang on corrupt gzip bodies.
  - Fetch failures log the cause's code.
  - `kite run logs:cloudwatch -- heartbeat` shows `nodeVersion` and the shutdown fields.
- **Closing #329 ([journal 127](docs/journey/127-closing-dependency-hardening.md)), live in `da2a5ff`:** Upgrade sockets close on every route and at shutdown, one shared bounded body reader, a Postgres session-drop smoke test in CI and a corrupt-gzip regression test. Its first stop through `closeServer()` completed in 162 ms.
- **Pending:**
  - confirm the next new coding job runs on the Pi image re-pinned to Node 22.23.4 (live in `c4ba246`);
  - the Caddy root redirect needs the operator's one-line host install ([journal 124](docs/journey/124-caddy-root-redirect.md));
  - upstream contributions for node-postgres docs and the `@fastify/websocket` socket fix (owner's choice; not needed to close [#329](https://github.com/akhilvuputuri/chief-agent/issues/329)).

[Release record](docs/releases.md).

# Faster checks — live in `8ea6263`, 27 October 2026

`checks` takes about 3½ to 5 minutes instead of about 26, and merge to production about 11 minutes instead of about 32. Tests, CI and docs only. [Journal 123](docs/journey/123-faster-checks.md), [release record](docs/releases.md).

- Tests create databases with `migratedPGlite()` and close hooked ones with `closeAfter(t, pg)` from `tests/helpers/pglite.ts`; see [the development guide](docs/portable-development.md#test-databases-and-parallel-tests).
- CI runs four shards at four test files at a time; everywhere else runs serially by default. Four at a time lost a test process to SIGSEGV once, cause not established ([journal 141](docs/journey/141-parallel-test-files.md)).
- Next: type-check test files, TypeScript 7, a cross-process snapshot cache, duration-balanced shards, measuring a coding box's check time.

# Review fixes 114–119 — live as v0.3.103, 23 October 2026

Seven PRs from the weekly review of 14–21 October, plus a reported double reply, are deployed with exact release receipts. CloudWatch showed no warn or error lines in the seven hours after the first. Live acceptance is pending for all. [Release record](docs/releases.md).

- Telemetry: token sums in the `models` query, finish reasons, cache writes, provider slugs, older-history size. PR 310, `fac557b`. [Journal 118](docs/journey/118-telemetry-gaps.md).
- Open loops keep dated monitoring and Chief's own unanswered questions; memory is offered, saved only on a yes. PR 311, `fdb88c7`. [Journal 117](docs/journey/117-open-loops-and-memory-offers.md).
- Coding cancel and resume: truthful index errors, no false "cancelled", identical-refusal cap, stale resumes need owner confirmation. PR 312, `79933ce`. [Journal 114](docs/journey/114-coding-cancel-correctness.md).
- Web and research reports: tolerant, word-bounded quote and short-ref checks, last-call warning, partial results. PR 313, `a39f8eb`; follow-up PR 317, `56e34cc`. [Journal 116](docs/journey/116-tolerant-agent-reports.md).
- A reply repeated beside `finish_turn` is sent once. PR 315, `7084064`. [Journal 119](docs/journey/119-double-reply.md).
- Coding notices: one edited status message per job, quiet hours, bulk-cancel summary; identical rebases logged only. PR 314, `3130950`. [Journal 115](docs/journey/115-fewer-coding-notices.md).

Owner decisions open: a proactive reminder when a monitored date arrives; whether failures and outcomes also wait for morning; whether cancel may retire a job whose PR was closed on GitHub; reusing review for byte-identical rebases once `coding.rebase_candidate` counts exist.

# Opus 5.5, a leaner prompt and replies for any model — live as v0.3.91, 20 October 2026

Three P1 changes from the two-week review are deployed with exact release receipts. Live measurement is pending for all three. [Release record](docs/releases.md).

- Claude Opus 5.5 is the main model and `standard` agent tier. The owner-approved $4/$20 ceilings live in `config/model-policy.json`, and provider-specific prompt-cache markers are added. Probes showed why Argon never cached: Chief's request tail changes on every call. PR 273, `f94e699`. [Journal 100](docs/journey/100-opus-main-model-and-caching.md).
- The fixed coordinator prompt is smaller. Coding tools get their own domain, domain guidance travels with its tools, and older history keeps a capped 6,000-character floor. PR 274, `11c3bad`, first deployed in `7e648f9`. [Journal 101](docs/journey/101-lean-coordinator-prompt.md).
- Model-written replies follow sharper style rules. A host filter turns Chief's internal names into plain words and shortens long IDs, while code, links, paths and command IDs stay exact. PR 278, `57cfa9a`, first deployed in `becf234`. [Journal 102](docs/journey/102-reply-style-for-any-model.md).

A weekly private review on the operator's Mac measures these against a fixes ledger.

# Bills and subscriptions: price alerts and monthly summary — live, 19 October 2026

- **Price-change alerts** (v0.3.84, first deployed with `c1d556b`):
  - saved future prices with a notice 3 days ahead;
  - every invoice match compared with its tracked item;
  - one alert per item and invoice from background passes;
  - a `priceAlerts` setting per item.
- **Monthly summary** (v0.3.88, `293bb0d`): opt-in, model-free, covering totals, the previous month's changes and the next 30 days.
- **Next.** Owner acceptance of both. [Journal 97](docs/journey/97-price-change-alerts.md), [journal 98](docs/journey/98-monthly-subscription-summary.md).

# Reliability fixes from the two-week review — live, 19 October 2026

Four fixes from the review of two weeks of logs and conversations are deployed, each with an exact release receipt; live acceptance is pending for all four. [Release record](docs/releases.md).

- A refused coding request can no longer block every owner write: provably empty coding calls settle themselves, pre-write refusals are validation errors and a blocked write stops the turn. PR 249, `9437d86`, in v0.3.83. [Journal 92](docs/journey/92-uncertain-coding-write-lock.md).
- Requirements and monitoring cards stay valid for 24 hours, and each foreground turn lists coding jobs and expired cards that wait on the owner. PR 251, `11d13c6`. [Journal 94](docs/journey/94-open-loops-context.md).
- Briefings lead with their own text and list live open to-dos; to-do review reminders become briefings. PR 252, `3b93fa7`. [Journal 95](docs/journey/95-live-todo-reminders.md).
- A coding job paused by a transient fault (stopped sandbox, lost heartbeat, provider 429/5xx) is retried once automatically, with a notice; a second pause waits for the owner. Owner-approved exception. PR 257, `496fd50`, first deployed in `c1d556b`. [Journal 96](docs/journey/96-coding-transient-retry.md).

# Invoices linked to the subscription tracker — live as v0.3.83, 19 October 2026

A new `core/bills` agent gathers an exact invoice collection, then updates the subscription tracker from the matched invoices when the owner asks. Tracker updates can cite one matched invoice, and the host checks its amount and invoice date against the PDF's recorded clues. Gathering, subscriptions and bills share the core `invoice-gathering`, `subscription-ledger` and `invoice-ledger` skills. Released as v0.3.83 (`1733d48`), with no migration. Next: owner acceptance with one real invoice. [Journal 93](docs/journey/93-invoice-backed-tracker.md).

# Boxed sub-agents — enabled, phase 3 measured on EC2, 19 October 2026

Heavy delegated work moves to sub-agents with their own on-demand boxes that Chief can steer and close (issue #245). The owner decided that coding moves first, boxes stop after about 15 idle minutes, and self-managed EC2 replaces CodeBuild. Coding keeps its current CodeBuild path until it moves.

**Live in production, with boxes on (`BOXES_RUNTIME=on` since 14:35 UTC on 19 October):**

- the box layer, the box agent, the EC2 provider and the gateway wiring (v0.3.85–v0.3.87);
- migration 032 and the `/boxes/*` Caddy route;
- the `chief-boxes-prod` AWS stack, applied by the owner;
- only the `echo` profile, pinned to worker image `sha256:3963041…`.

**Measured on EC2 (phase 3):**

- IAM dry-run check with no failures;
- cold boot to first report in 113–161 s, and warm start in about 24–28 s;
- tasks run as uid 1000 with no capabilities and a read-only root;
- nothing a hostile task leaves behind reaches the next task, including after a warm start;
- steering works across a gateway restart, with no duplicated task;
- an orphan instance was swept;
- idle stop, and verified termination on close.

Retention termination (24 hours after the stop) is being watched.

**Next:**

1. Record retention on the phase 3 box.
2. Phase 4: coding on EC2 boxes, with no CodeBuild fallback and CodeBuild removed once coding runs on boxes (owner confirmed 20 October). Phase 4a, one box per attempt behind the sandbox interface, merged as `7e648f9`. The go-live change re-pins the Pi image (`sha256:ba99d955…`), adds the `coding` box profile and switches `sandbox` to `box`. Live since 20:13 UTC on 19 October (`becf234`). A smoke test on 20 October confirmed a real coding box boots in 84 s and its task program's token boundary holds. On 20 October a real job ran entirely on EC2:

- plan, implementation (all checks passed in the box) and an automatic retry after provider 504s, each in its own box;
- the review passed and Chief published PR 285;
- every box was terminated after its attempt.

The cancel fix (`53a2cdb`, live in `97776fa`) let the ten old paused jobs be cancelled on 20 October. Phase 6 is done: CodeBuild is removed from the code (`bd2ce04`, live) and from AWS (stack, worker role and controller policy deleted on 20 October). Coding runs only in EC2 boxes. Next: a medium-sized canary coding job, then phases 4b (warm reuse) and 4c (box view and steering).

[Design](docs/boxes.md), [journal 91](docs/journey/91-boxed-subagents.md), [release records](docs/releases.md).

# Reasoning effort chosen per message — 17 October 2026

v0.3.82 (PR 246, deployed as `be3647e`) lets Jev pick the main model's reasoning effort for each foreground message and raise it mid-turn; every decision is logged as `effort.decided`. Next: after a week, report the effort distribution, escalation rate, Jev latency and reasoning tokens per effort, then tune `config/reasoning-effort.json`. [Journal 90](docs/journey/90-jev-reasoning-effort.md).

# Owner "continue" for parked coding PRs — live as v0.3.81, 17 October 2026

When an owner-merge coding PR stops for owner attention (manual review or Keep open), the owner can now tell Chief to continue: `coding_resume` returns the PR to the automatic checks, rebase and Merge card, and holds that still apply (protected files, exhausted allocation, two rebases) come back with their reason. Released as v0.3.81 (`9fae411`). [Journal 87](docs/journey/87-pi-owner-merge-feedback.md#owner-continue-for-parked-prs--17-october-2026).

# Automatic rebases for owner-merge jobs — live as v0.3.80, 17 October 2026

When main moves before a coding PR is merged, Chief now rebases on its own: it re-implements the approved plan on current main, re-runs checks and Argon review, updates the same PR and returns to the Merge card, with the plan approval carried over (owner decision). Chief's coding tool text now matches the workflow, and a no-op revise/resume no longer stops the turn. Released as v0.3.80 (`69805d7`). [Journal 87](docs/journey/87-pi-owner-merge-feedback.md#resume-moved-main-and-chiefs-guidance--1617-october-2026).

# Coding feedback rounds fixed — in review, 16 October 2026

The first live owner-merge job paused after a spurious feedback round: Devin's "No Issues Found" summary was treated as feedback, and the round ran out of leftover time before the Argon re-review. Candidate v0.3.79 ignores Devin summary bodies (all-clear verdicts and unposted-flag notes; its inline findings still count), gives each feedback round a fresh 40-minute window (owner decision; totals stay shared, three rounds max), and closes stage 1's two review follow-ups. [Journal 87](docs/journey/87-pi-owner-merge-feedback.md#first-live-owner-merge-job--1516-october-2026).

# Agentic coding subagent stage 1 — in review, 15 October 2026

Stage 1 of the [agentic coding design](docs/coding-subagent.md): the coding agent commits its own work, and after the Argon review the sandbox pushes its branch and opens the draft PR with a just-in-time, single-repository token from a separate minimal App; Chief verifies the PR is exactly the reviewed artifact. Dormant until the owner installs the `chief-coding-agent` App and a worker built from this release is pinned. [Journal 89](docs/journey/89-agentic-coding-subagent.md).

# Shadow decisions measure Jev's accuracy — 15 October 2026

v0.3.77 (PR 234, deployed in `1ec8c4d`) keeps Jev's own routing pick on every shadowed turn and gives shadow mode its own switch, `SHADOW_DECISIONS`. The two-week review found the tool picker adding about 0.6 s per reply with little use, and routing accuracy unmeasurable until now. Next: confirm the first `version: 2` records, backfill the 38 earlier turns privately once the owner allows database access, then trial `TOOL_PICKER=off`. Superseded on 20 October: `TOOL_PICKER=all` offers a fixed tool list for caching ([journal 107](docs/journey/107-stable-tools-and-effort.md)). [Journal 88](docs/journey/88-shadow-accuracy.md).

# Pi owner-confirmed merge enablement — 15 October 2026

v0.3.75 (PR 233) shipped the owner-merge loop and Coding-topic routing. The verified worker with the feedback entry is published; candidate v0.3.76 pins it and enables `prWorkflow` for new Pi jobs. Next: review, release, then a live job showing Devin feedback handled and a merge only after the owner's tap. [Journal 87](docs/journey/87-pi-owner-merge-feedback.md).

# Pi owner-confirmed merge and Coding routing — in review, 15 October 2026

Candidate v0.3.75 carries the squad's PR feedback loop to Pi: ready for Devin, bounded untrusted-feedback repair rounds with fresh checks and independent review, then a Merge / Keep open card bound to the exact head; Chief merges only on the owner's tap after re-verifying every gate. All coding messages now go to the Coding topic. The loop stays disabled until a worker image with the feedback entry is published and pinned with `prWorkflow` enabled. [Journal 87](docs/journey/87-pi-owner-merge-feedback.md).

# Argon coding reviewer candidate — 15 October 2026

v0.3.72 (outage-aware routing; Gemini 4 Argon as main/standard model) and the v0.3.73 context-window host are released and healthy. Worker 0.1.5 is published and verified. Candidate v0.3.74 pins it and moves the coding reviewer to Argon. Remaining: review, CI, release, an owner canary showing an Argon review verdict, and observing the effective main model. [Journal 85](docs/journey/85-provider-routing-stability.md).

# Provider routing stability and Gemini 4 Argon — 15 October 2026

The v0.3.71 canary paused when OpenRouter provider OpenInference stalled and disconnected mid-plan. Every provider-attributed coding pause in the prior 14 days came from small DeepSeek hosts selected by the forced `sort: "price"` routing. Candidate v0.3.72 removes that sort while keeping price ceilings, and, at the owner's direction, moves the main model and standard agent tier from GPT-6.1 Sol to Gemini 4 Argon (same $2/$10 per million ceiling). The coding reviewer stays on Sol until the worker passes Argon's real context window (Pi's catalog lacks Argon and would assume 32k). DeepSeek coding/planning and the Gemini 3.8 Flash fast tier are unchanged. Review, release, effective-model verification and a canary remain. [Journal 85](docs/journey/85-provider-routing-stability.md).

# Pi worker 0.1.4 pin candidate — 14 October 2026

[PR222](https://github.com/akhilvuputuri/chief-agent/pull/222) is released as v0.3.70 at `ee2c3a13e87f12a14eee4d2d0250a368cb558d35` with exact release receipt, startup health and a separate production heartbeat. The published worker index `sha256:d8d28eb24ad20cb5481147c73ce2cd5f33c9ce62bcab0e076b51d8d99ffb0546` passed anonymous verification (194 compiled files match main, linux/amd64, non-root worker, Pi 1.1.0, root-owned native guard). Candidate v0.3.71 pins it for new Pi jobs. Remaining: exact review, CI, guarded release and one released-artifact canary with a passing pairing. Paused owner jobs stay unchanged. [Evidence](docs/journey/83-pi-context-verification.md#v0370-release-worker-publication-and-pin-candidate--14-october-2026).

# Owner-requested verification checkpoint — 14 October 2026

Work is checkpointed at the owner's request. PR222 remains a draft, with no deployment: production is v0.3.69/e4b71ad. Product recovery source `38d62bb` and corrected control `7b25047` have independent approval, 1,175 local checks/build/format, hosted Linux/image checks and the passing actual worker-restart/recovery control. The paid matrix, immutable worker publication/activation and released-artifact canary remain incomplete.

The Gemini status rerun on `7b25047` was stopped by the operator at this checkpoint after 284 complete provider calls (eight compactions), USD 2.0119824 and no missing bills. It had not submitted a done report or reached checks/review/oracle; only the planning artifact was exported before stopping. No provider failure occurred, so this run does not establish paid recovery benefit. The interrupted result is retained separately from earlier failures. All temporary relays are removed with 404/original proxy hash verified, and no paid test is active. Existing owner jobs remain untouched.

The owner chose a lean release on existing evidence (14 October). The retained Gemini trace shows non-converging model behavior (one tool call per generation, 175 generations before editing, repeated re-verification without a done report) and no harness error; Gemini is not recommended as coder and no runtime change is made for it. Next: exact-head independent review, merge/release, worker image verification and pin, then one released-artifact canary with a passing pairing. Remaining matrix repeats are not run, so no repeated-trial or paid recovery-benefit claim is made. [Evidence](docs/journey/83-pi-context-verification.md#gemini-convergence-diagnosis-and-owner-selected-lean-release--14-october-2026).

# Bounded provider recovery candidate — 13 October 2026

The first status workload passed with OpenAI/Claude, Claude/OpenAI and DeepSeek/OpenAI. Gemini failed a terminal HTTP 504 after 101 completed generations; its two-file candidate did not reach checks/review. All results remain recorded. Earlier wave relays were removed and verified. The candidate now implements a narrowly bounded independently reviewed recovery policy: one new generation only after a trusted terminal HTTP failure, fresh worker/host admissions, unchanged scope/budgets and no tool replay, paused-job resumption or unknown-transport retry. This changes the intentional stop policy; observed 504s do not prove retry success. The retained native-SDK red regression now passes with the candidate; focused native build/compaction and host/API tests plus the full fixture workflow pass. All 1,175 local checks/build/format and exact Astra implementation review pass. The retained first Linux control failed at the pre-resume assertion boundary. Corrected 7b25047 is independently approved and passed hosted CI plus the actual Linux recovery/restart control: three recovery children, ten scripted calls, two edits, full checks/oracle and restored history. Paid Gemini status rerun 3faafaa5 is active on that revision; repeat configurations remain queued. The temporary paid relay is active and requires cleanup after the wave. Production remains v0.3.69/e4b71ad. [Evidence](docs/journey/83-pi-context-verification.md). (Historical: that relay was later removed and verified; see the checkpoint above.)

# Sustained Pi runtime verification in progress — 13 October 2026

[Draft PR222](https://github.com/akhilvuputuri/chief-agent/pull/222) remains unreleased. Runtime candidate `9229c38` passes 1,124 local tests, build/format, hosted Linux checks and independent GPT-6 Astra review. It corrects native per-call budgets, append-only compaction/headroom failures and the bridge's artificial 40k model window while preserving output/byte/time/price limits. Integrated/deployed main remains v0.3.69/e4b71ad.

The complete medium-sandbox baseline passes at frozen target 9abd9d0. Small DeepSeek and OpenAI/Anthropic attempts passed real checks, independent review and external oracles on earlier candidate revisions; publication/reconciliation, actual worker-process restart and public HTTPS disconnect/fencing controls have separate evidence. All failed attempts remain recorded. The larger DeepSeek retry on e56a3c8 successfully compacted and retained the full 16,000-token allowance, then hit the existing five-minute final-planning call deadline before any plan/edit. It is a failed acceptance case with one uncertain bill, not evidence of full repair. The OpenAI comparison produced a plan and saved edits, then an agent-created dependency symlink triggered the existing snapshot boundary. Independent review corrected v2 scope/oracle defects; v3 passed exact review, CI and a zero-model Linux workflow. Its first larger Claude/GPT case passed host checks but exhausted the attempt during review (84 reviewer calls, no verdict). The candidate now supplies complete immutable changed-path/diff evidence after verifying the reconstructed tree against the checked artifact; focused integrity, paging, compaction/replacement and bridge recovery tests pass. At 9229c38 all 1,124 local tests/build/format, exact Astra review, hosted CI and updated Linux worker-restart preflight pass. The larger Claude retry then failed formatting after tests/build passed; no review was reached. Larger OpenAI and Gemini cases subsequently failed HTTP 504 and remain recorded. The narrower v3 status workload passed with OpenAI coding/Claude review: all four checks, independent verdict and external oracle, 49 calls, five compactions and USD 0.9681237 with no missing bills. The reverse Claude/OpenAI status pairing also passed all checks, OpenAI review and the external oracle (23 calls, USD 0.7669387, no missing bills). DeepSeek/OpenAI also passed all checks/review/oracle (60 calls, one compaction, USD 0.1430582456, no missing bills). That three-case relay was removed and verified. Gemini/OpenAI and repeat status cases use a new expiring wave pinned to reviewed c66b476, whose product runtime remains identical to 9229c38. The test-only transient-error fidelity correction at 1beae059 has exact Astra approval; the new wave uses that reviewed helper correction.

The 24-attempt matrix, immutable candidate image, guarded release and released-artifact canary remain incomplete. An expiring temporary relay is active for the current approved comparison wave and requires cleanup when the wave ends. (Historical: removed and verified at the 14 October checkpoint.) AWS accepted a stopped 125-minute probe; production allocations and paused owner jobs remain unchanged. [Evidence](docs/journey/83-pi-context-verification.md), [execution gates](docs/pi-runtime-verification.md).

# Pi activation includes production packaging correction — 11 October 2026

The v0.3.68 foundation failed startup and rolled back to healthy v0.3.67: production pruning removed the newly required report-contract package. [PR221](https://github.com/akhilvuputuri/chief-agent/pull/221) combines the production dependency/compiled-file correction with the verified Pi 0.1.3 image selector for v0.3.69. Runtime source still matches the four-provider accepted revision. CI gains an actual pruned-image import smoke; exact review/checks and successful release/current health are required. The failed foundation is not a shipped milestone. [Incident and evidence](docs/journey/82-pi-report-contract.md#production-package-closure-failure-and-correction).

# Verified Pi report worker selection — 11 October 2026

v0.3.69 selects the immutable Pi 0.1.3 image built from integrated foundation `26a9f622cf3dc6fa34f92195f30751eab88c04a2`. Anonymous verification matched all 16 compiled files and the published image passed Node/native-isolation checks. Four paid provider workflows, 1,099 local tests and the foundation hosted Linux/extraction/Devin gates passed. Live activation requires an exact release receipt and separate health verification; consult [foundation PR220](https://github.com/akhilvuputuri/chief-agent/pull/220) and [activation PR221](https://github.com/akhilvuputuri/chief-agent/pull/221) for completed operational results. Selecting an image in source alone is not deployment. Existing paused jobs and Python remain intact. [Evidence and operational boundaries](docs/journey/82-pi-report-contract.md#verified-worker-image-selection).

# Pi report/workflow acceptance verified; release pending — 11 October 2026

Candidate v0.3.68 / worker 0.1.3 preserves full reports, approval documents, phase-aware recovery and provider streaming. Four paid full synthetic workflows (DeepSeek/GPT/Claude/Gemini), 1,099 local tests, exact Astra review and final CodeBuild checks passed. Earlier negatives remain recorded. Hosted standalone CLI passed completion/cleanup but exposed an obsolete three-call assertion; its two-call/versioned-report correction is the remaining CI gate. Image publication/pin and deployment remain pending; v0.3.67 remains live and paused owner jobs retain their original images. [PR220](https://github.com/akhilvuputuri/chief-agent/pull/220), [evidence and limits](docs/journey/82-pi-report-contract.md).

# Pi report contract candidate — 11 October 2026

Candidate app v0.3.68/runtime 0.1.3 addresses a real plan rejected twice for report length. Versioned full documents, shared bounds, immutable paged plan/review references, precise format-only recovery and compatible transport sizing are implemented. Long-plan/Unicode approval → implementation → checks → review → fixture-publication tests pass; final review, paid acceptance and new worker image/release remain pending. CodeBuild remains the provider; architecture exploration is issue 219. No paused job is resumed or migrated. [Evidence](docs/journey/82-pi-report-contract.md).

# Pi planning workflow shipped v0.3.67 — 11 October 2026

[PR 216](https://github.com/akhilvuputuri/chief-agent/pull/216) delivered the v0.3.66 host/planning foundation; [PR 217](https://github.com/akhilvuputuri/chief-agent/pull/217) activated verified worker 0.1.2/Pi 1.1.0 and the 16,000-token Pi output profile at `4bcb32b0c69126699369825d22ec2cca1c525c8d`. Exact independent approvals, Devin, full hosted Linux/extraction gates, 1,075 local tests and artifact/snapshot probes passed. [Activation release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38079689143) and separate current SHA/health/profile/five installed-module checks passed; immutable [v0.3.67](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.67). Fresh Pi jobs now select bounded investigation and explicit complete reporting with a 40-minute active profile requiring a 45-minute sandbox receipt. A new-image zero-model launch requested/read back 45 minutes and was stopped. Historical jobs retain their image/settings; the original job remains paused and was not migrated/resumed. Selected models/high effort/price filters, 400-model/1,000-tool limits, owner confirmation and Python remain intact. Ten paid larger-public-repository trials retain seven negatives and three structural plans; the final candidate returned a plan in 99 seconds/18 generations. Structural coverage is not semantic owner-task acceptance. AWS's unusual 45-minute restriction remains unexplained; Support is separate from this shipped fix. [Evidence](docs/journey/81-pi-planning-progress.md).

# Verified Pi planning image activation candidate — 11 October 2026

[PR 216](https://github.com/akhilvuputuri/chief-agent/pull/216) integrated the independently approved planning/complete-response foundation at `00d0c26bd9a1b9a544dfc8b39721ada9f5a3fbdc`. All 1,075 local tests and hosted Linux/extraction/Devin gates passed. [Main image publication](https://github.com/akhilvuputuri/chief-agent/actions/runs/38077571559) produced worker 0.1.2/Pi 1.1.0; anonymous OCI verification matched all 14 compiled runtime/bridge files, linux/amd64, non-root worker, fixed inspector-disabled entrypoint and root-owned native guard. Candidate v0.3.67 pins `sha256:5cfe2415d9df069f91623deeea6fb35fa4762089403e3242bfbe86d96ffda6a8` and activates the snapshot-bound 16,000-token output allowance for new Pi jobs. Pi attempts use 40 active minutes plus five sandbox minutes; selected models/high effort/price filters and 400-model/1,000-tool allocations are unchanged. Historical jobs retain their image/settings and no paused job is resumed. Foundation deployment and exact pin review/checks/release/current health remain separate gates. Larger-repository structural planning evidence is not semantic owner acceptance. [Journal 81](docs/journey/81-pi-planning-progress.md).

# Pi planning progress candidate — 11 October 2026

Candidate v0.3.66/package 0.1.2 bounds investigation, enforces complete provider responses and structured reporting, and preserves native recovery only for verified pre-send envelope rejection. Paid larger-public-repository experiments retain seven negatives and three structural plans; the final complete-response/16,000-token candidate returned a valid DeepSeek plan in 99 seconds/18 generations. This is not semantic owner acceptance. Exact-head independent review/hosted checks and new image activation remain pending; old paused jobs/settings/images are untouched. Pi attempts fit 40 active minutes plus five sandbox minutes. Optional 16,000-token output headroom activates only with the new verified image; old snapshots retain 8,000. Selected models/high effort/price filters, 400 calls/1,000 tools and Python remain intact. AWS’s observed 45-minute restriction is unexplained after reauthentication and a stopped probe; an account-support inquiry is pending without a paid upgrade and is not a prerequisite. [Evidence](docs/journey/81-pi-planning-progress.md).

# Sandbox timeout protection shipped v0.3.65; AWS restriction unresolved — 10 October 2026

[PR 214](https://github.com/akhilvuputuri/chief-agent/pull/214) and [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38054577579) verify `599695cb355236799461b2eb16299609119c7bb4`. Exact-head independent review, ten failure/disconnect probes, 1,057 local tests and hosted Linux/Devin gates passed. Separate current health and installed controller/provider/API identity checks passed; immutable [v0.3.65](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.65). Effective launch and recovered timeouts are validated before admission, rejected identities stay tracked for cleanup, immutable Pi bootstrap waits safely, and timeout reporting uses phase evidence. Worker image/models/allocations/approvals/old jobs remain intact. AWS still returned 45 for a 125-minute request; operator authentication is expired and accepted 125-minute live verification remains required. This is a partial application fix, not resolved two-hour provider availability. [Evidence](docs/journey/80-codebuild-timeout-mismatch.md).

# CodeBuild timeout incident — 10 October 2026

A production Pi build timed out after 45 minutes while its saved host allocation was two hours. A separate zero-model new-image launch requested 125 minutes but CodeBuild again reported 45; the probe was stopped. Source already requests 125. Candidate v0.3.65 validates the effective launch timeout, atomically pauses rejected launches with tracked cleanup, gates worker authentication on acknowledgement, and diagnoses confirmed provider timeouts. Effective provider restriction/audit resolution and exact candidate review/checks/deployment remain pending; v0.3.64 model compatibility remains deployed. Original work stays paused, with no automatic resume or preference/approval change. [Incident evidence](docs/journey/80-codebuild-timeout-mismatch.md).

# Coding model compatibility shipped v0.3.64 — 10 October 2026

[PR 211](https://github.com/akhilvuputuri/chief-agent/pull/211) implements the report/review/provider corrections; [PR 212](https://github.com/akhilvuputuri/chief-agent/pull/212) activates independently verified worker 0.1.1/Pi 1.1.0 for new Pi jobs. Exact-head independent reviews, Devin, 1,044 local tests and hosted Linux/extraction checks passed. [Exact pin release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38043795404) verifies `cfc03dce204b5095856f1323b4ef5385b1a9d2a3`; separate current gateway health/running SHA/default image and unchanged configured models/effort/allocations were observed at 10:11 UTC. Immutable [v0.3.64](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.64). Eight models/seven provider families were exercised through OpenRouter, with real Chief role commands, retained negative outcomes and approximately USD 3.11 reported model cost (failed-request billing incomplete). Existing jobs keep their image/model snapshots; owner preferences/approvals/Python remain intact. No old job was resumed by these tests. [Journal 79](docs/journey/79-coding-model-compatibility.md) records evidence and limits; this is small-fixture compatibility, not arbitrary-task reliability.

# Verified Pi model-compatibility image pin candidate — 10 October 2026

[PR 211](https://github.com/akhilvuputuri/chief-agent/pull/211) merged report finalization, review-context and typed provider diagnostics at `949bfbe25dad112ae5f2984e62afb5c46309b87f`. Exact-head independent review/Devin and Linux checks passed; 1,044 local tests passed. Paid fixtures covered eight models/seven families and Chief role commands; negative outcomes and accounting remain in [journal 79](docs/journey/79-coding-model-compatibility.md). Worker package 0.1.1/Pi 1.1.0 was published and anonymously verified: 14 compiled files match main, linux/amd64, non-root worker, fixed inspector-disabled entrypoint and root-owned native guard. Application v0.3.64 pins immutable digest `sha256:a4352644c7eec50e8549460e20963d6ba2214134bcf262ee38c65e3b41835b2a` for new jobs. Exact pin review/CI/deployment remains pending; app merge alone does not activate the worker. Owner preferences, old job/image snapshots, approvals, models/effort/price policy/allocations and Python remain intact.

# Coding model compatibility candidate — 10 October 2026

Owner-authorized paid experiments cover eight models across seven families, exact planner/coder/reviewer preferences, new-job snapshots and natural-language role commands. Native transport passes; missing report endings led to narrowed schemas and one report-only finalization. Mixed clarification/review/fixture outcomes are recorded, not labelled accepted changes. Package 0.1.1/app v0.3.63 awaits final matrix/exact review/CI/new immutable image/pin/release. Existing owner preferences/jobs, approvals, price filters and allocations are unchanged. [Journal 79](docs/journey/79-coding-model-compatibility.md).

# Pi continuation fix released v0.3.62 — 10 October 2026

[PR 209](https://github.com/akhilvuputuri/chief-agent/pull/209) and [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38026894859) verify `1c196c168710e776d1a513bb357a323bf851529b`. DeepSeek’s valid native field is accepted, strict malformed/unknown-field rejection remains, and a deployed-module smoke plus separate gateway-start observation passed. 1,030 local tests, exact-head independent review/Devin and hosted Linux checks passed. Direct server real-model fixture completed learn/plan/approved build/checks/read-only review/cleanup with 18 calls; original owner job remains paused with cleanup complete. [Journal closure](docs/journey/78-pi-native-continuation.md#release-closure--10-october-2026).

# Pi continuation incident — 10 October 2026

One new Pi planning job paused after its first model call because the facade rejected DeepSeek’s native `reasoning_content` field. Cleanup completed; the job remains paused with retained context. The v0.3.62 candidate adds bounded compatibility support and actual-model-profile regressions. Direct server real-model fixture passed learn/plan/approved build/checks/read-only review/cleanup; 1,030 local tests pass. Exact independent review/CI/release remain pending. No owner job was resumed. [Journal 78](docs/journey/78-pi-native-continuation.md).

# Pi default released v0.3.61 — 10 October 2026

Pi is now the default for new coding tasks at `76792d9a51ca6069ba6dda18e94ef44dc3394441`. [Exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37978324102), independent review/Devin, 1,029 local tests and hosted Linux checks passed; separate running SHA/gateway/Postgres health observations verified installation. Existing jobs stay on their saved backend/image; old Python runtime is intact. No paid trial or live acceptance result is claimed. [Journal closure](docs/journey/77-pi-runtime.md#default-switch-release-closure--10-october-2026).

# Pi new-task default candidate — 10 October 2026

Owner explicitly authorizes switching new coding tasks to Pi before a paid trial. The v0.3.61 candidate changes only the default selector; legacy jobs/source/images stay intact, Pi is draft-only and normal Telegram implementation confirmation remains. Exact review/checks/deployment pending. [Journal 77](docs/journey/77-pi-runtime.md#owner-authorized-new-task-default--10-october-2026).

# Pi runtime and image pin shipped — 9 October 2026

[v0.3.60](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.60) at `e793a91f445947d6b6991905144b8876d12787e1` has a successful exact deployment/startup health receipt and separate gateway-start evidence. The independent package/CLI/RPC and Chief bridge are installed; the verified image is pinned. Chief's default is still legacy and old jobs retain their images/settings. No paid trial or cutover yet; obtain the separately requested acceptance authorization and preserve the real Telegram confirmation boundary. [Journal 77 closure](docs/journey/77-pi-runtime.md#verified-image-pin-release-closure--9-october-2026).

# Pi foundation release verified — 9 October 2026

[v0.3.59](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.59) foundation at `5fa01cbeb2a8d54315f52c23d5a9ba5c35d98bef` has an exact successful release/startup health receipt and separate gateway-start log. Image pin [PR 205](https://github.com/akhilvuputuri/chief-agent/pull/205) remains a distinct step; default is legacy and old jobs are intact. No paid/live acceptance or switch yet. [Journal evidence](docs/journey/77-pi-runtime.md#foundation-release-closure--9-october-2026).

# Pi foundation integrated; image pin under review — 9 October 2026

[PR 204](https://github.com/akhilvuputuri/chief-agent/pull/204) merged the Astra-approved implementation at `5fa01cbeb2a8d54315f52c23d5a9ba5c35d98bef` after passing exact-head Linux checks and Devin. The public main-built Pi image was anonymously verified (SDK, compiled source, user/entrypoint/guard) and is pinned in this follow-up. Default remains legacy; old runtime/jobs are intact. Production receipt, pin release and live acceptance/cutover still require their own evidence. [Journal 77](docs/journey/77-pi-runtime.md).

# Pi implementation candidate — 9 October 2026

[Independent Pi runtime](docs/pi-coding-runtime.md) is implemented for review with a standalone package/CLI/RPC and a Chief bridge. New selection is disabled pending immutable-image verification and acceptance. The Python runtime source/image/default and stored jobs are preserved. Local synthetic/application/Python tests passed; hosted Linux tests, independent approval and release/activation evidence are still pending. [Journal 77](docs/journey/77-pi-runtime.md) records the evidence boundary.

# Independent Pi runtime exploration — 9 October 2026

[Actionable build plan](docs/pi-coding-runtime-plan.md) fixes the preservation/cutover boundary: old runtime untouched, independent package first, Chief adapter next, accepted new-task switch last. Keep legacy task status/cancel/cleanup and rollback available; no checkpoint migration.

[Pi runtime research](docs/pi-coding-harness.md) records the owner-directed standalone design: no Python compatibility requirement, Chief adapts to the new runtime, and the package can move to a separate repository. Published Pi 1.1.0 and seven synthetic SDK assertions were inspected/passed; no real inference or runtime implementation. Next: independent CLI/package for learn, plan and approved build, then actual acceptance and Chief integration. Current runtime selection and paused jobs are unchanged. [Journal 76](docs/journey/76-pi-harness-exploration.md).

# Coding recovery — released v0.3.58, 9 October 2026

[PR #197–201](https://github.com/akhilvuputuri/chief-agent/pull/201) shipped provider classification, bounded summary correction/field-local repair and the independently verified Python 0.1.9 new-job pin. Exact-head Astra review, 1005-test hosted checks, [activation release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37891797838), separate current health/configuration reads and immutable [v0.3.58](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.58) verify `caa9ac51d7b1e72793cb77f3bac1bcd1ca4c23f8`. Coding is on, gateway/Postgres healthy, default digest `sha256:e7554fb19f010706e16f748f6fc4b433567a503069d603761d1bf76a965e7687`; models/effort/two-hour/400-call/1000-tool policy unchanged.

Owner-authorized actual sandbox planning recovered three empty summaries. After explicit semantic feedback, a complete 309-word brief and reconciled concrete handoff were independently ACCEPTED and delivered normally to Main; cleanup complete, zero code changes/publication, implementation unapproved. The original paused jobs retain their old pins; this does not migrate or resume them. Guided planning is not general first-pass quality or verified feature implementation. Targeted repair passed regressions but was not invoked in the live trajectory. [Journal 75](docs/journey/75-coding-summary-repair.md) and [cumulative lessons](docs/journey/coding-agent-lessons.md) preserve all failed attempts, reviewer corrections, costs/missing accounting and acceptance boundaries.

# Coding approval brief — released v0.3.53, 9 October 2026

[PR #194](https://github.com/akhilvuputuri/chief-agent/pull/194)/[PR #195](https://github.com/akhilvuputuri/chief-agent/pull/195) passed exact-head Astra review, 996-test PR/main checks and container smoke. Foundation/activation exact releases and separate current health/configuration reads verified v0.3.53 at `ad9e7553d897ec93c6708cf51e5598cc8ab0fd3d`, using the independently verified Python 0.1.6 worker for new jobs. Briefs guide concise complete scope and return actionable revision rather than truncation; delivery avoids duplicate summaries. Near-limit scopes can still span Telegram parts. Existing jobs/plans retain their pins; no job was resumed or paid trial run. See [journal closure](docs/journey/72-coding-approval-brief.md#release-closure--9-october-2026). [Reviewed efficiency research](docs/coding-model-efficiency.md) proposes independent accepted-change/cost comparisons; the inference adapter and actual coding-quality/cost benefits remain unmeasured.

Coding-harness changes also update the [cumulative learning guide](docs/journey/coding-agent-lessons.md) with evidence, failed approaches, review corrections and the next falsifying test; see the standing journal rule in AGENTS.md.

# Coding progress and recovery released — 8 October 2026

[PR #190](https://github.com/akhilvuputuri/chief-agent/pull/190)/[PR #191](https://github.com/akhilvuputuri/chief-agent/pull/191) shipped the six improvements as [v0.3.51](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.51), verified at `2bc5ea36a11014c2515de171f19d5e1f5471bfe4`. Independent exact-head reviews, hosted full checks, public Python 0.1.5 installed-source verification, exact foundation/activation receipts and separate healthy gateway/Postgres/effective-v2-selector reads passed. Old jobs remain paused on their original images/settings. Model-quality and paid-provider acceptance are unmeasured; request a fresh job to use the new runtime. See [journal closure](docs/journey/71-coding-progress-recovery.md#release-closure--8-october-2026).

Coding allocations released as [v0.3.49](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.49), verified deployed `b44e1cee723ccfdd624152bbea54e7f23b1134d7`: new attempts use Python 0.1.4 and two hours / 400 model calls / 1,000 tool calls. Independent foundation/pin reviews, hosted checks, exact receipt and separate health/effective-selector reads passed. Stored paused jobs retain old settings; request a fresh job to use the new allocation. No job was resumed and no paid/live coding acceptance ran. See [journal closure](docs/journey/70-coding-allocations.md#release-closure--8-october-2026).

## Link resolution — released v0.3.47, 8 October 2026

[PR #185](https://github.com/akhilvuputuri/chief-agent/pull/185), exact-head
independent review and full CI passed. Reviewed migration 031/browser installation,
normal release receipt and separate health verified `df3c08848c268e23f83c82303ecc31615d096ad4`.
The anonymous browser is isolated from invoice sessions and cancellation covers all
setup/page awaits. One expiring owner-verified target returned Reader ready with a
duplicate receipt; frozen original/publisher provenance and same-key replay passed.
The measured server Reddit block remains; no universal automatic Reddit resolution
or phone offline/conversational acceptance is claimed. Existing environment, proxy,
browser isolation and paused data were preserved. See [contract](docs/link-resolution.md)
and [journal closure](docs/journey/69-link-resolution.md#release-closure--8-october-2026).

Coding incident, 8 October 2026: indexed tool-call continuation was reproduced and fixed; full local checks and independent implementation review passed. Failure categories are saved for owner-scoped status reads. [PR #183](https://github.com/akhilvuputuri/chief-agent/pull/183) records final review, checks and exact release evidence. The reported planning job stays paused. See [journal 68](docs/journey/68-coding-tool-index.md).

## Remote MCP connectors — Reader on, 8 October 2026

Reader was activated on verified deployed `ace4a33d956da1d427ac38b0104ebe6a0278d298`
through independently reviewed, owner-authorized credential installation on the
host. Health/owner binding/discovery passed. One public guide and one labelled
brief reached server ready; cached replays preserve original receipts; server retries preserve submission
identity and report duplicates, with zero pending writes. No secret was copied to
source, artifacts, command arguments or output. Phone offline, conversational
selection and live revocation acceptance remain separate. OAuth is later work.
See [contract](docs/mcp.md), [rollout](docs/mcp-deployment.md) and
[journal activation](docs/journey/67-mcp-connectors.md#reader-activation--8-october-2026).

Coding benchmark work, 8 October 2026: [the offline pack](evals/coding/README.md) adds six Chief component repair fixtures and a four-instance public comparison lock. It does not run the live squad or paid models. Offline tests, real Docker grading and the full repository suite pass; independent implementation review approved. Final-head and integration/release evidence are linked from [journal 66](docs/journey/66-coding-benchmarks.md).

Coding MR automation is enabled as [v0.3.43](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.43) at verified `60b3ec55f03f0296ef027b413debab61eef7d2f7`. New jobs use MR feedback repair and guarded ordinary-change merge/release after planning/owner confirmation and one independent reviewer loop. App read scopes are installed/verified only for chief-agent; models/image/effort/allocations/filters and legacy/paused settings remain unchanged. Exact review/checks/release/current health/effective selector passed; zero jobs, no paid/live coding acceptance. See [journal closure](docs/journey/64-coding-automation.md#automatic-selector-release-closure--7-october-2026).

[v0.3.42](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.42) is verified at `1136126e8a86439aec84b94c27183b1d41d1f4ff`: Telegram role-model preferences and Python 0.1.3 scoped diagnostics are available; coding stays on. The one-review MR repair/merge implementation is integrated, but automatic merge remains off while additional read-only App scopes await owner approval. Models, effort, allocations and price filters are unchanged; zero coding jobs and no paid/live acceptance. See [contract](docs/coding-automation.md) and [journal 64](docs/journey/64-coding-automation.md).

Coding is **on** at verified production `2273e8c8eb6a81d764bc74c84016f3022750fa80` after the independently approved idle-only operator activation on 7 October. Deployed GitHub installation authentication, scoped CodeBuild project validation, gateway/Postgres health and public worker 401/unknown-path 404 checks passed. The Singapore worker role has no identity policies; the controller has only exact-project operations and exact-worker PassRole. Secrets stay on Chief, source defaults remain off, and jobs stop at a draft PR for owner review/merge. Zero jobs; paid/live plan→confirmation→candidate acceptance remains pending. See [activation evidence](docs/journey/61-coding-squad.md#activation-verified--7-october-2026).

Owner-defined stock rules released as v0.3.41 (4 October 2026 SGT): migration 029 is installed at `84149f9`. Rules are evaluated deterministically in the watchlist monitor and delivered to Markets. Pending: owner acceptance, the IBKR connection (needed for average-cost rules) and the Phase 2c digest. See [stock rules](docs/stock-rules.md).

[PR #167](https://github.com/akhilvuputuri/chief-agent/pull/167) shipped [v0.3.40](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.40) at `1975525a7b5dd00b76c803d065cf2847298acbfb`: Updates is renamed Coding in place, preserving its thread/messages. Coding milestones go there; unprompted answers/responsibility findings and coding requirements/questions/terminal results go to General. GPT-6 Astra approved exact head `5c0cc77`; PR/main CI, [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37169850070), separate health/policy and unchanged topic-identity checks passed. No DB/Compose/image change or synthetic message send. Live coding remains off with zero jobs; scoped project/App/auth/ingress configuration is absent, and the `chief` AWS identity check did not succeed. Activation and paid/live coding acceptance remain separate. See [journal closure](docs/journey/63-coding-topic.md#release-closure--4-october-2026).

[PR #163](https://github.com/akhilvuputuri/chief-agent/pull/163)/[PR #164](https://github.com/akhilvuputuri/chief-agent/pull/164) shipped the fixed Python leader/coder/reviewer squad as [v0.3.38](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.38) at `c0373741b0a0b289e9a245e309940c323ac4ceee`. GPT-6 Astra approved exact implementation/pin heads `52b2e4c`/`8bc9f618`; PR/main Linux CI, reviewed migration 027/operator install, immutable image verification, [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37143007928) and separate health/policy/preservation checks passed. Chief assigns the leader; coder edits and reviewer independently reviews, with changes returned through the leader until exact approval. Separate contexts, restricted tools, typed durable handoffs and owner confirmation preserve authority; shared allocations/price filters are unchanged. OpenRouter uses DeepSeek V4.1 Flash for leader/coder and GPT-6.1 Sol for reviewer. Coding remains off with zero jobs; scoped provider/App/ingress activation and paid/live acceptance remain pending. See [contract](docs/coding-squad.md) and [journal closure](docs/journey/61-coding-squad.md#release-closure--4-october-2026).
Read-only IBKR holdings and stock lookup released as v0.3.37 (3 October 2026 SGT): migration 026 is installed, and IBKR is on at `c3cea89`; `stock_lookup` is deployed at `7e81985`. The owner connected on 15 October through the hosted redirect; holdings matched and scheduled syncs are measured, and revocation is untested. Order drafts (owner review in an IBKR app, US shares, USD 100 cap, never IBKR's direct-order scope) are live in `ac94d23`; the owner must reconnect, because Chief's IBKR grant ended (likely the probe's second consent): [journal 110](docs/journey/110-ibkr-order-drafts.md). See [IBKR portfolio](docs/ibkr-portfolio.md) and [stock rules](docs/stock-rules.md).

Conversational coding confirmation released [v0.3.36](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.36) at `67db5e135c99eee85a10416dbe159ce93432eee0` through PR #157/#158. Astra exact-head reviews, PR/main Linux CI, Python 0.1.1 image verification, exact release and separate health/policy/preservation checks passed. Every new job plans first; only an owner-bound delivered-brief button/direct yes reply queues Python implementation. Scope changes replan; explicit unchanged resume preserves approval. No DB/Compose change. Coding is off with zero jobs; provisioning login and scoped provider/App/ingress setup remain incomplete, and no paid/live coding acceptance ran. See [journal closure](docs/journey/58-coding-requirements.md#release-closure--3-october-2026).

Python coding runtime released [v0.3.35](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.35) at `448597a475827c3eb88df5ae3f3697f04a125563` through [PR #154](https://github.com/akhilvuputuri/chief-agent/pull/154)/[PR #155](https://github.com/akhilvuputuri/chief-agent/pull/155). GPT-6 Astra exact-head approvals, PR/main Linux CI, immutable public image verification, exact release and separate health/deployed-policy/preservation checks passed. Chief retains TypeScript dispatch, persistence, OpenRouter policy and publication; the independent Python package owns coding execution. DeepSeek V4.1 Flash is the coder; reviewer/price ceilings/allocations stay unchanged. Coding remains off with zero jobs. No DB/Compose change or paid/live acceptance; scoped provider/App/ingress setup remains pending. See [journal closure](docs/journey/57-python-coding-runtime.md#release-closure--3-october-2026).

Libby refusal recovery shipped as v0.3.31 through [PR #145](https://github.com/akhilvuputuri/chief-agent/pull/145), independently approved, fully checked, and deployed healthy at `3382c5d63a6551ea960615332d0fc0cd3643e672`. Live `/library` and `/library link` acceptance passed with no extra library calls. Catalogue lookup works, but card linking is refused by the provider and borrowing remains unimplemented. See [current status](docs/library.md#current-account-linking-blocker--2-october-2026) and [journal closure](docs/journey/22-library-assistant.md#release-closure--2-october-2026).

# Personal-agent handover

Current verified milestone, 7 October 2026: [v0.3.44](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.44) at `e522f5349af2d7be869bb18bcff2ba0327b06e08`. Main is an explicit private-chat conversation topic, alongside News/Coding/Markets. All remains the client aggregate. Exact release, separate health and Telegram Main introduction were verified; no history or schema changes. Preserve durable intake before topic resolution, cancellation guards through routing/retry, and actual sent-thread receipts. Desktop inspection also confirmed the four topic labels; subsequent owner conversation remains separate. Read [topics](docs/telegram-topics.md) and [journal 65](docs/journey/65-main-conversation-topic.md). Recheck the latest release/server state on pickup; owner-client acceptance remains separate.

[PR #160](https://github.com/akhilvuputuri/chief-agent/pull/160) shipped [v0.3.39](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.39) at `3aeafe316aa04c310c8e2f4a651b94a2989a6509`. Chief coordinates exact provider/account/month/source scopes; the gathering agent collects original PDFs, matches recorded clues and verifies source coverage. Private PDF/ZIP downloads, read-only Gmail attachment retrieval and isolated owner browser handoff are enabled. GPT-6 Astra approved exact head `cd5b0633b0508837eaf8a41dbfe69ef72ffe8177` and the one-time operator artifact. Main checks, reviewed migration **028**/browser/ingress install, [normal release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37156340441) and independent SHA/health/access/preservation checks passed on 4 October SGT. Gathering is on; IBKR remains on and coding off. Actual merchant login/invoice acceptance and paid evals have not run. Invoice collection does not automatically change subscription records; price alerts, monthly summaries, responsibility adapters and broader document/website capabilities remain separate. See [contract](docs/gathering.md), [rollout](docs/gathering-deployment.md) and [journal 62](docs/journey/62-gathering-harness.md).

Bill/subscription manual milestone shipped as [v0.3.34](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.34) through [PR #142](https://github.com/akhilvuputuri/chief-agent/pull/142) at `b79fd27f8cdf5ecadb05622217ab61666a63f70b`: explicit owner statements, read-only Mini App tracker and opt-in linked decision-date reminders. GPT-6 Astra approved the exact integrated head; checks, reviewed migration 025/operator rollout, [normal release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37030523500), separate health/preservation and transaction-rolled-back deployed-module verification passed. Owner Telegram acceptance remains separate. Original-PDF invoice gathering is shipped separately in v0.3.39; automatic tracker intake, price changes, summaries and responsibility monitoring remain later work. See [subscriptions](docs/subscriptions.md) and [journal closure](docs/journey/54-subscriptions.md#release-closure--3-october-2026).

Coding runtime foundation installed off (2 October): [PR #150](https://github.com/akhilvuputuri/chief-agent/pull/150)/[v0.3.33](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.33) verified deployed `1ee7c4bb4f6ef99ab79d9e648455e00ff4fc66ff`, with reviewed migration 024, normal receipt and separate health/preservation checks. Chief dispatches to an owned TypeScript/Node 22 runtime in on-demand CodeBuild containers. Coding is **off**, with zero live jobs. Public worker image publication/anonymous pull passed; live activation still needs scoped provider identity/project, repository-only GitHub App and authenticated ingress. See [docs/coding.md](docs/coding.md) and [journal closure](docs/journey/56-coding-runtime.md). No paid coding acceptance or self-deployment is claimed; paused jobs require explicit owner resume.

Responsibilities (issue 131) shipped in [PR 148](https://github.com/akhilvuputuri/chief-agent/pull/148) as [v0.3.32](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.32) at `9f5031ccb3a45e54cdde7f3f41accaa498faceff`. GPT-6 Astra approved final head `943d71e0c6a1b1caf328f3716488f77a9da034ac`; CI/full checks passed. Reviewed migration 023, normal release, separate health/preservation checks and idle-only activation succeeded on 2 October SGT. The source default remains off; production is enabled. No responsibility was created during rollout: explicit Telegram confirmation is required to start one. Live provider/Telegram acceptance and one-week quality/cost measurements remain pending. Read [behaviour and rollout](docs/responsibilities.md) and [journal 54](docs/journey/54-responsibilities.md). Do not automatically resume paused investigations.

Current verified topic-routing milestone, 1 October 2026 SGT: [v0.3.30](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.30), deployed `7cdbda24d7e7145f9482eb47819ec822722dc649`. Both independently reviewed stages of issue 137 are released; migration 022 is installed, exact receipts and separate server health matched, and a rolled-back deployed-module reference/ownership/identity smoke passed without retaining fixtures or sending messages. General is the default input surface; News/Markets/Updates organize outbound feeds, and in-topic follow-ups stay there. See [telegram topics](docs/telegram-topics.md) and [journal 53](docs/journey/53-feed-destinations.md). Owner live Telegram acceptance remains separate. Recheck the latest release and server RELEASE before claiming current state.

**Production host, 26 September 2026:** Chief runs on one AWS Lightsail VM in Singapore with the same Compose project and database. The move was verified by per-table content hashes. Sanitized operational logs go to CloudWatch, and local or cloud agents read them with `kite run logs:cloudwatch` and a read-only identity; no SSH is needed. Read [docs/lightsail.md](docs/lightsail.md) and [journal 35](docs/journey/35-lightsail-private-logs.md) for the procedure, the acceptance ledger and the pending owner checks. DigitalOcean references below are historical.

Latest verified milestone, 28 September 2026 SGT: [v0.3.28](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.28) at `8f7f7f791377eaf39138def8418cad3b97d3338b`. It adds stock monitoring hours (migration 020, [journal 39](docs/journey/39-watch-monitoring-window.md)) and the daily news bulletin (migration 021, [runbook](docs/news-bulletin.md), [journal 42](docs/journey/42-news-bulletin.md)). Both were installed through reviewed operator rollouts, and both still need owner acceptance. Previous milestone as of 26 September 2026 SGT: [v0.3.27](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.27), deployed `9c7b67cfa19eec1e9d774b93986a922c41221eb5` on the Lightsail host, with an exact-commit release receipt and a matching server `RELEASE` (see [journal 35](docs/journey/35-lightsail-private-logs.md)). The previous milestone, [v0.3.26](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.26) (`f3ab7f1`), was verified on DigitalOcean with a rolled-back stock add/list check. Recheck the latest release and server `RELEASE` before claiming current production state. The larger context ceiling remains temporary; [issue #77](https://github.com/akhilvuputuri/chief-agent/issues/77) and the [context plan](docs/context-management.md) track bounded growth. For an incident, start with the [shared troubleshooting runbook](docs/troubleshooting.md); no agent should need this chat history to know the diagnostic paths or access limits.

Start cloud tasks with [the end-to-end agent workflow](docs/cloud-agent-workflow.md). Independent review and exact deployment receipts are separate from CI.

Stock migration 018 is installed and Twelve Data is configured. [PR #93](https://github.com/akhilvuputuri/chief-agent/pull/93) fixes runtime read classification; [PR #95](https://github.com/akhilvuputuri/chief-agent/pull/95) accepts the three US Nasdaq listing-segment MICs while retaining exact instrument identity. A separately reviewed exact-call reconciliation resolved one old local Calendar draft uncertainty, preserving its error and audit evidence without replaying an action. Live provider lookup/quote and deployed, transaction-rolled-back stock add/list checks passed; no test watch remained and no alert was sent. Actual owner Telegram and threshold-triggered delivery remain separate acceptance checks. See [current work](docs/current-work.md), [recovery contract](docs/reliable-execution.md#inspecting-uncertain-writes) and [stock journal](docs/journey/25-stock-watchlist.md).

Scheduled independent agent routines shipped in v0.3.15 for issue #56 (PRs #58/#59, migration 017, deployed `c1f8e7088676d4ee3d041993d5e08412e4c73a70`). Read [the extension contract and migration runbook](docs/scheduled-routines.md) before adding domain schedules; existing reminders remain separate.

Released [v0.3.10](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.10): [PR #44](https://github.com/akhilvuputuri/chief-agent/pull/44) merged persistent preparation evidence chains at `672021f2afcea620224fd9f7ce7ccfdc53b9ba89`, whose tree matches Astra-approved `b01a9226c37ea73fa0cb3140fdfb43e11fc08772`. Required checks passed. The reviewed operator rollout succeeded on 14 September 2026: exact deployed SHA verified, startup healthy and migration 15 installed. Separate read-only verification found all three existing preparation tasks retained with empty evidence chains and no active runs. The [standard release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/34773911229) passed, and the immutable v0.3.10 tag resolves to the verified deployed SHA. See the [contract](docs/preparation.md), [rollout](docs/preparation-rollout.md) and [review history](docs/journey/21-preparation-chain.md). This change does not authorize backfilling links, reanalyzing roles or resuming paused tasks.

Previous published milestone, verified before the preparation rollout on 14 September 2026: [v0.3.9](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.9), deployed SHA `9c6335be09582432d9bf7c4a475c90f9b5e9272a`. The [release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/34764417365) and [subsequent diagnostics](https://github.com/akhilvuputuri/chief-agent/actions/runs/34769892493) succeeded at that SHA. The [engineering journal](docs/journey/README.md) connects the release history, incidents and outstanding evidence. The observable-memory and evaluation checkpoints are not deployed; real Telegram checkpoint-steering acceptance remains separate from startup and mocked checks.

Checkpoint steering foundation, released in v0.3.9 ([PR #42](https://github.com/akhilvuputuri/chief-agent/pull/42)). Ordinary input waits for an in-flight model/tool result, then joins the same unbound run; task-bound work pauses for handoff. Read [the steering guide](docs/checkpoint-steering.md) for ordered photo/PDF/voice preparation, pending/sent delivery projection, cancellation/reset boundaries and migration014. The completed one-time rollout used baseline v0.3.8 (`d0e33365c7cec7b7cb1eb64c22de7c09d5d9a314`); ordinary later code releases use the installed schema. Verify current server RELEASE and [published deployment evidence](https://github.com/akhilvuputuri/chief-agent/releases) when starting later work.

The [rolling-conversation guide](docs/rolling-conversation.md) remains the v0.3.8 foundation and records its earlier interrupt-and-replace behavior. Earlier handover snapshots below are historical. Do not reset data, cancel active user work or run paid evaluations for this rollout.

Start with [current work](docs/current-work.md) and [portable development](docs/portable-development.md). The unfinished observable-memory code is now on GitHub at `checkpoint/observable-memory` (`2a85839`), not just on the original Mac. It is not deployed. Read its checkpoint before resuming. GitHub main is integrated source; successful release SHA is deployed source. See [versions and release notes](docs/releases.md).

Historical operating snapshot, recorded 9 September 2026. Read [cloud development and deployment](docs/cloud-development.md) and [agent instructions](AGENTS.md) for current operating procedures. The owned TypeScript runtime is deployed on the existing DigitalOcean server. PR #7 introduced the cutover (`f1664bb`); consult server `RELEASE` for subsequent revisions. At that check the gateway and Postgres were healthy, and the Hermes container had been removed without deleting its volume.

## Intent and constraints

The application is a general personal assistant. Telegram text and voice are the initial interface; job preparation is one domain. Protect credentials, ownership and approvals. Keep Gmail read-only. Calendar timed-event creation requires explicit Telegram button approval; see [Calendar release procedure](docs/calendar-approval.md). No extra paid infrastructure. No automatic shell execution or self-deployment. Bounded research delegation is implemented; see [specialist handover](docs/research-specialist.md).

> **Update, 2 December 2026 ([journal 213](docs/journey/213-chief-gets-a-shell.md)):** "No automatic shell execution" no longer holds for the coordinator's `shell` tool, which the owner approved on 30 November ([the shell](docs/shell.md)). Self-deployment is still not allowed.

## Locations

- Source: `/Users/akhilvuputuri/Dev/hermes-companion`
- Private operations directory: `/Users/akhilvuputuri/Dev/hermes-companion-ops`
- Repository: https://github.com/akhilvuputuri/chief-agent
- Production host (since 26 September 2026): AWS Lightsail `chief-prod`, static IP `52.77.47.24`, `/opt/hermes-companion`, $12/month plan, Singapore. See [Lightsail host and private logs](docs/lightsail.md).
- Operator SSH: user `ubuntu` with the private ops `lightsail_operator` key and pinned `known_hosts_lightsail`. The ops `ssh_config` defines `chief-lightsail`.
- Former DigitalOcean host `188.166.246.143`: gateway stopped, kept for rollback until the owner retires it. Its key is the ops `hermes_do`.
- Production logs: `kite run logs:cloudwatch` with the reader identity (local profile `chief-logs`).

Secrets live only in private environment/operations files and server configuration. Never print or commit their contents. Existing Telegram pairing and Google authorization should be reused. The user authorized merging passing changes and deploying on this server.

## Current target architecture

`telegram.ts` → `agent.ts` → `custom-agent.ts` → `model.ts` and the in-process owner-scoped dispatcher. `context.ts` builds context; `execution.ts` persists runs, calls and budgets. Postgres retains all state. Production Compose has gateway + Postgres and a one-shot migration service. No production Hermes service or HTTP tool callback.

- Main model: the bundled `config/model-policy.json` pin wins when set; `null` retains the `AGENT_MODEL` environment/default. The policy pins `anthropic/claude-opus-5.5` for the main model and the `standard` agent tier, with `fast` on `google/gemini-3.8-flash`, and its `priceCeilings` ($4/M input, $20/M output, owner-approved 19 October 2026) replace the environment ceilings for every OpenRouter caller. Once the gateway has `ANTHROPIC_API_KEY` (not yet), policy-mapped Anthropic models go directly to Anthropic with an OpenRouter fallback ([model providers](docs/model-providers.md)). Medium reasoning and OpenRouter default outage-aware routing (no price sort) remain. Requests carry provider-specific prompt-cache markers ([journal 100](docs/journey/100-opus-main-model-and-caching.md)). Future model changes use the [reviewed PR/release procedure](docs/deployment.md#changing-the-production-model-through-a-release), not a server edit.
- Search helper: `google/gemini-3.8-flash`.
- Voice: ElevenLabs `scribe_v2`, `eleven_flash_v2_5`, existing stock River voice. The audio-provider boundary remains unchanged.
- Read-only Gmail, Calendar queries plus approval-gated event creation, preparation Sheet and daily Sheet integrations are retained.
- Skills: repository catalogue plus owner-approved immutable private versions, loaded on demand.
- Telegram output: model-written prose with optional sections/sources/record references; long answers use inline navigation. `/status` opens recorded steps/evidence/costs; `/roles`, `/items`, `/schedules`, `/drafts`, `/briefing` open read-only state views. See [Telegram views](docs/telegram-views.md).

## Durable execution

Initial task allocation: 15 minutes active execution, 40 model calls, 100 tool calls. `/continue` adds capacity without resetting completed steps. `/cancel` (or `/workcancel`) aborts the foreground model request; `/cancel <id>` selects a background job. It and prevents later dispatch. Already-started tools can finish and remain recorded.

Migration `006_runtime.sql` archives old histories, seeds text-only context and pauses active tasks once. Do not automatically resume the 22-role request or erase its steps. Restart recovery conservatively pauses work and marks started writes uncertain. Uncertain writes require inspection before further writes, except an uncertain `calendar_draft` that provably saved nothing, which the write guard settles itself. See [recovery](docs/reliable-execution.md).

## Verification and next work

Run `kite run check`, `kite run build`, `kite run format:check`. `kite run smoke:runtime` makes bounded paid Sol calls against a synthetic PGlite database, never the production user's records. Check deployment status in `docs/verification.md` and server `RELEASE`.

Improve from actual daily conversations: context selection, memory retrieval, deduplication, tracing and voice responsiveness. Realtime voice, parallel specialist teams, sandbox execution and runtime self-deployment remain later milestones. The authenticated read-only Mini App and persistent canvases shipped in v0.3.5; see [journal 14](docs/journey/14-persistent-canvases.md) for verification and remaining live acceptance checks.

The previous detailed Hermes handover is retained under `docs/history/hermes-handover.md` as historical context. Its architecture and model defaults are obsolete. Do not deploy the historical bridge as a prerequisite.

## Live cutover results

Historical cutover result (superseded by the selective reset below): all 22 roles remained, and task `aaf59b66-dc61-4c1c-8afa-bdc50d8ff850` was paused at revision 3 with 26 done and 21 pending steps. That task is now archived, not active. Live Sol, Telegram bot authentication, read-only Gmail/Calendar, both three-tab Sheet mirrors and an ElevenLabs speech/transcription round trip passed. No automatic resumption was performed. At cutover a fresh user-sent Telegram voice note remained a hands-on acceptance check. The later [foundation/voice account](docs/journey/19-foundation-and-voice.md) records user-reported Telegram voice acceptance separately from the recorded server round trip; it does not establish latency or quality benchmarks.

## Repository rename and progress visibility

GitHub is now `akhilvuputuri/chief-agent`; the local Git remote points there. The existing local source directory and server `/opt/hermes-companion` remain unchanged, preserving Docker project/volume identity. Background tasks forward model-written progress through the same Telegram renderer as ordinary turns. A typing indicator shows active processing, and `/status` bypasses conversational queues.

## Selective fresh start — 7 September 2026

The chosen repository name is `companion-agent`. The local directory and server/Docker project paths remain unchanged. Old conversations, runtime calls, task checkpoints, research sources and generated preparation data were copied into Postgres schema `reset_archive_20260907` before being cleared from live tables. The archive is private and recoverable; do not run the reset again. All 22 listings, six explicit memories, credentials and connections were retained. There were no private skill versions to migrate. Old inbound update IDs remain to prevent Telegram replay. Pending old approvals, if any, were expired.

The progress and skill-schema fixes are included in this release. A two-role check is used to assess fresh behavior before another full batch; do not automatically recreate the old 47-step task.

Current skill loading uses `skill_read(key)` with no version argument. Reading an explicit private revision uses `skill_version_read(key,id)` with an owner-scoped UUID. This avoids placeholder IDs preventing repository defaults from loading.

The two-role acceptance task completed all five recorded steps: six preparation findings and three shared exercises were saved, and the preparation Sheet synced with counts 22 roles / 6 findings / 3 exercises. Across the initial pass and resumed pass it used 30 model calls and 60 tool calls; the deliberately smaller first allocation exposed and preserved a budget pause. The other 20 roles were not processed.

## Repository cleanup — 7 September 2026

Removed the obsolete `services/hermes` Python adapter, unused internal service-token setting and stale setup instructions. Current security, Google, scheduling, skill and operating-model docs describe the owned runtime. Git history and explicitly historical documents retain attribution. Existing server paths, backup unit names and database migration history remain unchanged to preserve operational identity.

## Deferred runtime evaluation candidate — 7 September 2026

Work on `feature/runtime-evaluations` is checkpointed, not deployed. The user requested deferral. See [checkpoint and resume checklist](docs/checkpoints/runtime-evaluations.md), [candidate architecture](docs/runtime-hardening.md) and [development process](docs/development-process.md). Do not treat the branch as a validated release or rerun paid evals automatically.

## Focused response release

PRs #14/#15 are merged and deployed at application revision `1a43301b6504da99a4f9c0af9dd56fa663e5fac7`. This release adds compact observations, owner-scoped observation retrieval, refreshed task/record context and natural Telegram output guidance. All 75 tests and CI passed. Health and preserved data counts passed. Read-only inspection confirms the original incident's 22 IDs can be supplied alongside its later filtered result. No paid eval or full production analysis was rerun after deferral. See [response improvements](docs/response-improvements.md). The broader migration-007 scope/finding candidate remains deferred on its separate branch.

## Token efficiency and usage visibility

The cost-efficiency follow-up is documented in [cost controls](docs/cost-controls.md). It adds stable prompt prefixes, same-task search reuse, lower context volume and additive usage migration 008. The user declined dollar caps: do not add one or change /continue to grant monetary budgets. The proposed cap was removed before deployment. Search/main-model usage is tracked; speech remains separate. Full eval work stays deferred.

Cost-efficiency release verified: PR #16, application `a31813bd167e3916c1914966a386a4a480f54320`. Health and migration 008 passed; 22 jobs preserved, paused work not resumed, and no dollar-cap schema present. 78 tests and CI passed. No paid eval was run.

## Attachments — 12 September 2026

Telegram photos, image files and PDF documents are accepted; PR #22 is deployed at application `eb501b3c4fdf0bf1e1b0743c2b3772c0101225b3` with a passing health check. Images are read by the isolated media specialist (issue #27 phase 2, PR #33, v0.3.2 deployed at `10a2716`): the coordinator sees a note with a per-turn attachment ID and calls `media_delegate`; only the child model input carries `image_url` parts, and persisted history, checkpoints, traces and memory sources keep no bytes. Extractions are stored as owner-scoped sources; see [media processing](docs/media-specialist.md). PDF text is extracted in-process with `unpdf`, stored in the existing `research_sources` table and read with the new read-only `source_read(id,offset?)` tool, which also works for earlier `web_read` sources. No migration or Compose change was required. Real-photo and real-PDF behavior were still live acceptance checks at the attachments release. Subsequent first use routed a photo through the media child and exposed a pre-model PDF failure; [journal 07](docs/journey/07-attachments.md) records that incident, the v0.3.4 fix and its remaining verification limits. Scanned PDFs are reported as unreadable rather than OCRed. See [journey 07](docs/journey/07-attachments.md).

## Historical operating snapshot — 9 September 2026

At that snapshot the last manually deployed application fix was `0ef13bc` (empty model response recovery). Nine exact LinkedIn saved postings were imported on 8 September, making 31 roles, all saved/unapplied; the preparation Sheet was synced. Existing assessments were retained. See [model response recovery](docs/model-response-recovery.md). Earlier 22-role counts above are historical.

Cloud development uses the connected GitHub environment. Main changes now have a release workflow and a manual bounded diagnostics workflow; see [cloud development](docs/cloud-development.md) for setup verification and limits. Deployment authority belongs to GitHub Actions, not the personal-assistant runtime: this is distinct from the deferred runtime self-deployment capability. Model, speech and Google credentials remain on the server. Automated releases refuse database/Compose changes and active runtime work. Cloud tasks must verify release results before claiming the bot is live.

## Job-alignment specialist

See [job alignment](docs/job-alignment.md) for flexible saved-role scopes, versioned background/skill snapshots, assessment validation, report retrieval and recovery. The coordinator handles pending batches and authorized downstream updates; the specialist remains read-only. Preserve current scope IDs when continuing work. PR #30 shipped [v0.3.0](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.0) at `1c625cbe9dd56292347970f257513cfc7dcd9ada`; the [journal closure](docs/journey/09-job-alignment.md) links independent review and deployment/health evidence.

## Mini App hosting decision — 13 September 2026

Use the existing DigitalOcean server and a free sslip.io hostname; AWS migration stays separate. The [HTTPS guide](docs/miniapp-deployment.md) covers the Caddy host-service configuration, reviewed operator install and verification. The initial [v0.3.3](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.3) HTTPS milestone served a holding response and passed the recorded TLS/route checks. Canvas authentication, storage, frontend and tools subsequently shipped in v0.3.5; [journal 13](docs/journey/13-miniapp-https.md) preserves the hosting evidence.

## Persistent canvases — released 13 September 2026

PR #36 shipped [v0.3.5](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.5) at `677683a043e9f16d4a4bd4dc680a78b87ae9b639`, implementing the authenticated read-only Mini App, versioned model-authored canvases, role browsing and trace links. See [canvases](docs/canvases.md) and the [reviewed rollout](docs/miniapp-deployment.md). Additive migration011 and Compose/host ingress changes were installed through the reviewed operator procedure; exact release and health verification passed. No credentials move to the frontend. Real signed Telegram launch and model-generated production-canvas acceptance remain separate; see [journal 14](docs/journey/14-persistent-canvases.md).

## Portable plugins — released v0.3.6, issue #37

PR #38 shipped [v0.3.6](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.6) at `20564401c5130f79e2f90a8c802c32298c6c502e`. It packages general research and adds declarative import/export, a host registry, generic delegation, lazy skills and durable definition pins. See [plugin guide](docs/plugins.md). No migration/Compose change. Job alignment/media and external vendor-format adapters remain separate; the product issue stays open. The [journal closure](docs/journey/15-portable-plugins.md) records exact-head approval, passing checks and verified release. Wider vendor compatibility remains future work.

## Authoritative message storage — released v0.3.7

PR #39 shipped [v0.3.7](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.7) at `099e7478ff5d33bb240740406f822e3a01e7a580`. It normalizes repeated message payloads, appends checkpoint deltas and adds bounded history loading plus owner-scoped conversation search/read. See [storage architecture and rollout](docs/authoritative-storage.md). Migration012 and Compose were installed through the reviewed operator procedure; old-image rollback still requires legacy rehydration. No data reset or automatic trace purge; memory/wiki work remains subsequent. The [journal closure](docs/journey/16-authoritative-storage.md) records review/release evidence and measured storage reduction. Rolling context and independent jobs then shipped in v0.3.8, followed by v0.3.9 steering above; none completes the deferred observable-memory checkpoint.
