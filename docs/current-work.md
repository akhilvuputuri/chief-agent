# Pi coding on Gemini — one live session passed, 30 December 2026

One real Pi coder session ran through the host's Gemini route to Gemini 4 Neon ([journal 241, live check](journey/241-pi-coding-on-gemini.md#live-check--2026-12-30)): five calls, all accepted, tool calls and thought signatures intact over four tool turns, $0.04 by Chief's record. It ran from a development Mac with the owner's key, not in a worker box.

Still not run: Hydrogen and Helium, an output cap above 32,000 tokens (a real coder on Neon asks for 65,536), compaction, a change of provider in a session, error replies, a long thinking phase, a reviewer call, and a whole coding job on the pinned image. Still owed by the owner before a switch to Gemini: the reviewer's model when the coder is Neon.

# The browser says when it was stopped — gateway half live, browser image waiting, 25 December 2026

[Journal 265](journey/265-the-browser-says-when-it-was-stopped.md), PR 627, live in `a3487724` since 17:05 UTC on 24 December. When the public browser is down, Chief now waits for it and is told that it was stopped. The other half is in the browser image, which the release does not update.

Waiting for the owner:

- **The operator refresh of the public browser image** (`scripts/refresh-public-browser.py` on the host). It needs the owner's go-ahead and has not been run. Until then a dead page still costs the 30-second timeout, a command with no page still runs on a blank one, and pages already left are still kept in memory. The daily timer refreshes by age (28 days), not by what changed. The running image is from 20 December at 21:18 UTC, so left alone it would be refreshed on 17 or 18 January 2027 at the earliest.
- **The browser's memory headroom.** The options and their costs are in [journal 265](journey/265-the-browser-says-when-it-was-stopped.md#left-to-the-owner); none is done.

Known and not built (review of PR 627):

- `/cancel` does not interrupt the new wait for `file_merge`: up to about 33 seconds, where a refused connection used to fail at once.
- `download` with a URL starts its own page, but after a restart it is not run and the model is told to open the page again.
- The new error drops the original error's cause, and its "Memory is the usual reason" also reaches the signed-in gathering browser, where nothing supports it.

Other readings of 25 December: the learner's first two nights ([journal 257](journey/257-the-learner-reads-what-was-said.md#release-closure--24-december-2026)) and three more blocked checks of the watch ([journal 256](journey/256-watches-that-could-not-fire.md#release-closure--24-december-2026)). The market was closed that day, so PR 624's stock change has no reading yet.

Next: after the refresh, the checks in [journal 265](journey/265-the-browser-says-when-it-was-stopped.md#verification) at the next memory kill.

# A PR waiting for the owner no longer stops on one failed read — released, 24 December 2026

[Journal 264](journey/264-park-on-failing-reads.md). [PR 623](https://github.com/akhilvuputuri/chief-agent/pull/623) merged as `39da00fd` after an independent review of its exact head and green checks, and the automatic release finished at 16:38 UTC on 24 December. Checked on the host: the release file names `39da00fd`, the gateway is healthy, and the running code has the new failure log line. Not yet seen in use: no PR job has had a failed read since the release. The job behind PR 620 was parked before the fix and stays parked until the owner asks Chief to continue it; the fix does not move it.

# Typing for the whole turn, and two faults from the first day of use — both live, 24 December 2026

- **PR 622** ([journal 262](journey/262-typing-stays-on-and-cards-show-their-outcome.md)), live in `373dda24` at 16:25 UTC: typing stays on for a whole turn, and a calendar card shows its outcome. Not seen on a real phone.
- **PR 624** ([journal 263](journey/263-first-day-evidence.md)), live in `c2edc261` at 16:32 UTC: the stock watch does not evaluate the previous session's daily bar at the open, and helper reports are not refused for length. The stock mechanism is very likely, not proven.

First readings of the December fixes (measured by the operator session at about 16:10 UTC on 24 December, three owner turns that day):

- As intended: effort was `medium` on 16 of 16 model calls ([252](journey/252-one-effort-reads-together-steps-finish.md)); no `decision.shadow` events ([259](journey/259-remove-shadow-and-picker.md)); all 11 checks of the blocked watch were recorded as blocked ([256](journey/256-watches-that-could-not-fire.md)).
- Nothing to read yet: warm cache reads, because all three turns began cold ([253](journey/253-history-that-holds-still.md)); and a long reply sent whole. The three answers each arrived as one message, but all were shorter than the old 1,800-character cut and would have arrived whole before it too ([255](journey/255-what-reaches-the-owner.md)).
- Not exercised: direct calendar and reminder tools and saving to memory ([251](journey/251-what-chief-is-told-about-its-tools.md)), `open_loops` ([258](journey/258-everything-open-and-reports-for-form.md)), the sign-in button and recorded script messages.

Next: the owner looks at typing and a calendar card on the phone; at the next market open, a `stale` row and then an evaluated one, with one previous close for the day; then warm turns for the cache.

Waiting for the owner:

- **PR 579** is being revived in slices, and slice 1 is live (PR 622). The order of the remaining slices, and whether to hold some features, are the owner's to decide.
- **The public browser's memory** (measured on 24 December by the operator session, from the host's kernel log and the container settings). The container was stopped by its own memory limit while loading one page, and restarted. The limit is 640 MB with no swap. The absence of swap is set on purpose, so that the browser goes first under memory pressure and does not slow the gateway or Postgres. The gathering browser has the same memory limit but may use up to 1,280 MB with swap. Any change to the limit would be a Compose change, which the normal release cannot deploy, so it needs the owner's decision.
- **Photos** (observed on 24 December by the operator session, from read-only queries). The three turns that carried a photo each began with a helper that took 10 to 15 seconds to read it. Whether to change that is the owner's decision.

Known and not built:

- Alignment prose and quotes are copied into a column with a 262,144-byte check, so many long linked reports could make a preparation save fail (review of PR 624).
- When the public browser was stopped for memory and restarted, the turn received "The browser did not answer" four times within one second, and nothing said what had happened. Telling the model that plainly is a code-side change that needs no Compose change.
  > **Update, 25 December 2026 ([journal 265](journey/265-the-browser-says-when-it-was-stopped.md)):** built in PR 627. The gateway half is live; the rest waits for the browser image refresh.
- Evaluated stock rows do not record the date of the daily bar (review of PR 624).
- A slow attachment in one topic, overtaken by a message in another, may briefly show typing in the wrong topic (PR 622).
- Library, watch, IBKR and coding cards do not yet show their outcome the way calendar cards do (PR 622).

# A PR waiting for the owner no longer stops on one failed read — built, not yet released, 24 December 2026

[Journal 264](journey/264-park-on-failing-reads.md). On 24 December a coding job that had waited overnight at the owner's Merge card (PR 620) was moved to `manual_review` with "GitHub evidence is incomplete…", with nothing changed on GitHub. Read in the code: the read-failure stop counted from when the wait began, not from when reads began to fail, so the first error after an hour of waiting parked the job. Which error it was is unknown, because it was not logged.

The stop now counts from the first of a run of failed ticks (`failing.since` in the automation record), a tick that finishes starts the hour again, an owner continue clears it, and each failure writes a `coding.automation_failed` ops line. Untrusted or out-of-bounds readings still stop the job at once. Tested with PGlite; not reviewed, merged or released. The job from PR 620 still needs the owner to continue it by hand.

# The fixes from the December review of use — ten live, 24 December 2026

A review of two weeks of use (9–23 December 2026) produced a ranked list of faults, and the owner approved fixing them on 23 December. PRs 604, 605, 606, 607, 608, 611, 612, 615, 617 and 619 are merged and live; production was at `66013b22` after the last of them, released on 23 December at 17:41 UTC. Commits, reviewed heads and release runs are in [releases](releases.md).

PR 619 ([journal 260](journey/260-small-faults-the-reviews-left.md)) closed small faults that the reviews of the others left. `open_loops` now also lists a paused task whose watch is no longer active, and a second paused task of an active watch, and `/status` in Telegram shows a blocked watch with the task that blocks it.

- **Measured in production so far:** the first check of the blocked watch after PR 605 recorded `blocked_by:<task id>`, not `success` (n = 1).
- **Not yet measured:** everything that needs an owner turn (none had happened between PR 608's release and about 17:30 UTC on 23 December), a night of the learner, and a trading day of the stock watch.

> **Update, 25 December 2026:** the first readings, from a day with three owner turns, are in the entry on typing and the first day of use above.

Next, each from its journal:

- the first owner turns: effort, cache reads and reads run together ([252](journey/252-one-effort-reads-together-steps-finish.md#follow-up-and-next-iteration)), the start of the history ([253](journey/253-history-that-holds-still.md#how-to-measure-it-after-release)), whole replies and the sign-in button ([255](journey/255-what-reaches-the-owner.md#follow-up-and-next-iteration));
- the next trading day: whether the stored previous close stays constant ([256](journey/256-watches-that-could-not-fire.md#follow-up-and-next-iteration));
- the weekly review: calendar and reminder delegations, memory saves and undos, follow-ups scheduled ([251](journey/251-what-chief-is-told-about-its-tools.md#follow-up-and-next-iteration)), web results shown whole ([254](journey/254-web-results-cut-twice.md#follow-up-and-next-iteration)), what the learner refused and promoted ([257](journey/257-the-learner-reads-what-was-said.md#verification-and-outcome)), helper reports refused ([258](journey/258-everything-open-and-reports-for-form.md#follow-up-and-next-iteration)), and that the removed events stopped ([259](journey/259-remove-shadow-and-picker.md#follow-up-and-next-iteration));
- the next paused investigation: whether `/status` shows it with its watch ([260](journey/260-small-faults-the-reviews-left.md#follow-up-and-next-iteration)).

The owner also approved a morning and an evening turn of Chief's own. It is a routine that Chief creates when the owner asks; none of these PRs sets it up.

Known and not built:

- Extended-hours quotes are sent with the daily interval, which the provider does not document for them. Resolve it before extended hours are turned on.
- A one-time watch slot that falls due while its watch is blocked is not saved.
- `blockedWatches` ignores revisions. Confirming a revision while an investigation is queued or running pauses that task, which then blocks the revised watch. `/continue` is offered and refused; cancelling works.
- `/status` says "continue or cancel" for a task paused on an uncertain write, which `/continue` refuses.
- The learner can, in a rare case, count one owner message on two days, when it is the next message after a turn and belongs to a task reviewed later.
- A `finish_turn` result says `recorded: true` even when a new message then withheld the reply.
- A background run does not read the conversation, so a woken run cannot see what a script sent.
- A key that a script writes into `~/.secrets` itself is not registered for redaction until the next turn, restart or `chief tool` call.
- The `calendar` helper has no work left but is still in the catalogue.
- `config/tool-picker.json` is read by nothing, but the Dockerfile still copies it.
- One prompt-length test in `tests/context-continuity.test.ts` depends on the exact length of the fixed prompt, so branches that pass alone can fail together. Reported by the builders of PRs 607 and 615, not checked again for this record: one measured that 50 to 100 extra characters of fixed prompt fail the test, and 150 or more pass.

# The 5.6 coding models and the Pi 1.11.0 worker image — released, 24 December 2026

Live in `9f29830c` (PR 613, [journal 246](journey/246-pi-1-11-and-the-5-6-coding-models.md#update-24-december-2026-the-second-step-is-live)): new coding jobs start on the worker image `sha256:b6d3fa25…` with Claude Sonnet 5.6 as coder and Opus 5.6 as reviewer. The image also carries the 1-hour prompt cache setting of journal 243 and the worker of journal 241.

Not yet used by a real job. Next: read the first job on the new image for refused requests, 400 replies, `schema_enforcement_failed` stops, and cache reads and writes; two things change at once for it, the models and the cache's lifetime. Still owed elsewhere: the live checks of the Gemini route for Pi jobs (journal 241), and `coding_job_update` accepting a model the job's image cannot run.

# The 5.6 coding models and the Pi 1.11.0 worker image — tested, not yet released, 24 December 2026

Branch `chore/pin-pi-1-11-image-and-5-6-coding-models` ([journal 246](journey/246-pi-1-11-and-the-5-6-coding-models.md)). New Pi coding jobs use Claude Sonnet 5.6 as coder and Opus 5.6 as reviewer, on the worker image `sha256:b6d3fa25…` built from `5bd1a7ed` (Pi 1.11.0 and the 1-hour prompt cache). The three earlier images stay in `previousImages`, because the host shows open jobs on each. The first step, Pi 1.11.0 on the gateway's side, is live in `5bd1a7ed` (PR 601).

Next: review and release. Then read the first job on the new image: refused requests, 400 replies, `schema_enforcement_failed` stops, cache reads and writes. Two things change at once for that job, the models and the cache's lifetime.

# A key passed to `chief tool` is kept out of the call journal — tested, not yet released, 24 December 2026

Branch `fix/bridge-call-redaction` ([journal 244, follow-up](journey/244-a-secret-store-in-chiefs-home.md#follow-up--24-december-2026)). Found by the independent reviewer of PR 607: a bridge call's arguments and result were stored in `runtime_calls` and the traces without redaction, so a script that passed a stored key to a tool put it in the database. The stored copies are now redacted, and the store's values are registered at the start of each bridge call. The tool still gets the real arguments. Not verified in production.

# Old tool calls as one line each in older history — live in `38661803`, 24 December 2026

Exchanges older than the last three keep the owner's and Chief's text and list each tool call on one line with the ID to read its result again; the older-history allowance is 80,000 characters ([journal 248](journey/248-old-tool-calls-as-one-line.md), PR 609). Measured on production after the release: older history 77,006 characters reaching 18 owner messages, against 185,047 and 9 the day before.

Next: read the first owner turns on it for the prompt actually sent, the cost of a turn and cache reads, and whether Chief reads an old result again when a follow-up needs one. A model-written summary of what leaves the window was considered and not built; it is worth revisiting only if those turns show Chief losing threads.

# Secret store released; coding cache change live on the host only — 23 December 2026

- **Secret store** ([journal 244](journey/244-a-secret-store-in-chiefs-home.md#release-closure--2026-12-23)). Live in `b08e702a` (PR 600, squash of the reviewed head `1603b85d`). The host's `RELEASE` read `b08e702a` at about 16:12 UTC, and the gateway was healthy. `~/.secrets` does not exist yet; the first `/secret` creates it. Not verified: a real `/secret` in Telegram (the delete of the owner's message, a real key) and a tool reading a stored key. Next, with the owner: a new Google Maps coding job, with the key sent as `/secret GOOGLE_MAPS_API_KEY`.
- **Coding prompt cache, host side** ([journal 243](journey/243-coding-cache-misses.md#release-closure--host-side--2026-12-23)). Merged as `692ddbc6` (PR 599, squash of the reviewed head `09bd8248`). The `cache_control` validation and the `coding.cache_warm_refused` log line are live in `e1caa2f8`. The worker side (`PI_CACHE_RETENTION=long`) is not live: it waits for the worker image build and pin that the PR 601 (Pi 1.11.0) session will do once for both changes. No real 1-hour cache write or read has been seen; no coding job has run since.
- **Old coding-job PRs.** On 23 December the owner had PRs 517 and 535 closed. Both had stopped at manual review because they add a key as a Compose variable, and both conflicted with main. The owner will start a new Maps job. The earlier Maps job 5f854126 is still waiting on its plan question until the owner cancels it.
- **Update, 24 December 2026 (Singapore time):** the store holds its first secret.
  - The owner asked for a Google Maps Platform key, and one was created in their Google Cloud project. Google's onboarding limits it to the Maps Platform APIs, with no IP restriction.
  - One live Routes API request returned HTTP 200.
  - At 16:14 UTC on 23 December an operator placed it over SSH as `GOOGLE_MAPS_API_KEY` (not with `/secret`). In the running gateway, `secret()` returns it, so the store's read path is verified on production.
  - Correcting the secret-store item above: the owner does not need to send the key. Next, they start a new Maps coding job; nothing reads the key until that job's change is merged.
  - `/secret` in real Telegram is still unverified.
  - PRs 517 and 535 are closed, as noted above.

# Pi 1.11.0 and the 5.6 coding models — first step tested, not yet released, 23 December 2026

Branch `chore/pi-1-11-and-5-6-coding-models` ([journal 246](journey/246-pi-1-11-and-the-5-6-coding-models.md)). The coding runtime pins Pi 1.11.0, whose catalogue lists Claude Opus 5.6, Claude Sonnet 5.6 and Gemini Helium. Nothing in the host changes, and no job uses a 5.6 model yet.

Next: review and release; build the worker image from the release; then one change that pins the image and moves the Claude models of the coding configuration to 5.6 (the coder and reviewer in `config/coding-pi.json`, the reviewer alone in `config/coding.json`), after the gateway's model policy maps the new slugs. That pin also delivers the one journal 241 left owing. PR 596 itself is live in `cb0d8dd0` ([journal 241](journey/241-pi-coding-on-gemini.md#release-closure--2026-12-23)).

# A secret store in Chief's home — tested, not yet released; waits for the owner's decision, 23 December 2026

Branch `feat/chief-secret-store` ([journal 244](journey/244-a-secret-store-in-chiefs-home.md)). A new API key could only live in a new Compose line, and Chief never merges or releases a PR that touches Compose, so no new tool needing a key could ship by Chief's own coding path. Keys now live as files in `~/.secrets` in Chief's home, set by the owner with `/secret NAME value` in Telegram (the message is deleted; the value is kept out of history, logs, traces and the home's git history and redacted from tool output) and read by `secret(NAME)` or a script without a restart. Chief sees the names only.

A credential-handling change: it needs the owner's explicit yes before merge. Not verified: a real Telegram delete and a real key. The store is not in the nightly database backup; a rebuilt host needs the keys set again.

> **Update, 23 December 2026:** approved by the owner on 23 December 2026; tested, not yet released.

# Claude Opus 5.6 and Gemini Helium — released, 23 December 2026

Live in `c55ff340` (PR 598, [journal 245](journey/245-latest-models-and-gemini-fallback.md)). The main, judge and standard roles are Claude Opus 5.6, Gemini Helium is Haiku's stand-in, and Gemini is the live fallback behind Claude.

Next:

- read the first Opus 5.6 calls in the logs;
- Pi coding on 5.6 (PR 601, then the worker image pin);
- the full switch to Gemini when the owner asks.

# Chief reads its own traces and costs — live in `c06bd3d7`, 23 December 2026

`agentwatch_read` lets Chief answer what turns cost, with tokens, latency and errors, from agentwatch ([journal 242](journey/242-chief-reads-its-own-traces.md), PR 597, merged as `b81b63b9`). Not yet called in production. The Daily cost alert limit is $20 since the same day.

Measured that day and open for the owner: a turn costs about three times what it did in November because the prompt per call grew from about 25,000 to about 136,000 tokens; half of that prompt is older history, and about nine tenths of the older history is tool results and Chief's tool calls, not conversation. Whether to carry old tool calls as one line each is not decided. Coding jobs are still untraced, so no cost figure includes them.

# Outdated review comments are not redelivered, and an approval is not feedback — released, 23 December 2026

Live in `c06bd3d7` ([PR 542](https://github.com/akhilvuputuri/chief-agent/pull/542), [journal 247](journey/247-outdated-review-comment-redelivered.md#release-closure--2026-12-23); numbered 242 until today). A squash of the reviewed head `dc977330`, approved by an independent review and green on CI. The release workflow's first run stopped at its "current main" guard, having been started for `b81b63b9`, no longer main's tip; the second run released `c06bd3d7`. The host's release file reads `c06bd3d7…` and the gateway was healthy 50 seconds after the restart.

Not yet seen on a real pull request: no coding job has run since. The one open job, waiting for the owner with no pull request, is unaffected. Next: read the next job whose coder fixes a review finding, or whose PR gets an approval with a body.

# Coding cache misses — tested, not yet released, 23 December 2026

Branch `fix/coding-cache-misses` ([journal 243](journey/243-coding-cache-misses.md)). Of $18.67 spent on six coding jobs, about $7.2 went on 22 calls that wrote a whole session to the prompt cache again after it expired: the idle role's Pi session is closed at the end of its run, so Pi's warmer cannot keep it warm while the other role works, and each feedback round resumes both sessions in a new box. The worker now sets Pi's own `PI_CACHE_RETENTION=long`, so every breakpoint asks for one hour (worker image change: needs an image and a pin after the merge). Host only: the host checks `cache_control` values, and logs refused cache-warming requests with their reason.

Tested against stand-in servers only. Not decided: a 1-hour write costs 1.6 times a 5-minute one, so the change pays only if at least about $4.0 of the $7.2 of misses started within an hour of the role's previous call; check that against the per-call record before merging the worker change. Next: that check, independent review, release, worker image and pin, then read the first job's cache columns.

> **Update, 23 December 2026 ([journal 243](journey/243-coding-cache-misses.md#measured-split-of-the-misses--2026-12-23)):** the open question is settled by a back-calculation on the six past jobs, not by a result under the change: 18 of the 22 misses ($6.45 of $7.54) began within an hour of the role's previous call, above the break-even of about $4.0. With every write at 1.6 times and those 18 as reads, write-side spend on those jobs would have been $6.61 instead of $10.41 (−$3.81, about 20% of $18.67). The worker change is kept. Next: independent review, release, worker image and pin, then read the first job's cache columns.

# Gemini live behind Claude; moving to Opus 5.6 and Helium — 23 December 2026

Gemini is live as the fallback since PR 590's rollout (`355f3c27`, [journal 240](journey/240-enabling-the-gemini-route.md)). A real fallback from Claude to Gemini, and on to OpenRouter, was tested from a development machine ([journal 245](journey/245-latest-models-and-gemini-fallback.md)). In this change, not yet merged: Opus 5.6 for the main, judge and standard roles, Sonnet 5.6 mapped, and Gemini Helium as Haiku's stand-in.

Next: review and release; read the first Opus 5.6 calls in the logs. Pi coding moves to Pi 1.11.0 and the 5.6 models in its own change, with the worker image pin owed since PR 596. The full switch to Gemini (`MODEL_PROVIDER` `gemini`) waits for the owner.

# Outdated review comments are not redelivered, and an approval is not feedback — tested, not yet released, 23 December 2026

Branch `fix/review-comment-stable-identity` (PR 542, merged with main at `cb0d8dd0`). A PR review comment's feedback id no longer includes its current `line`, which GitHub moves or sets to null on later pushes; it uses `original_line`. An APPROVED review is no longer treated as feedback ([journal 247](journey/247-outdated-review-comment-redelivered.md)). Measured on production, 16 November to 12 December: the two caused 8 feedback rounds that needed no change across 4 jobs ($2.86, 15% of coding spend, 714 s of box time, 8 boots). The open job PRs 517 and 535 have only resolved threads and no approvals, so nothing of theirs is delivered again.

Next: independent review and release; then check the next job whose coder fixes a review finding, or whose PR the owner approves: each comment should be delivered once, and an approval should start no round.

# Pi coding on Gemini — tested, not yet released, 13 December 2026

Branch `feat/pi-coding-on-gemini` ([journal 241](journey/241-pi-coding-on-gemini.md)). A Pi coding job's model can be served by Gemini: the worker runs Pi's own Google client against a new host route, and the host adds the Gemini key and relays the stream. A model goes to Anthropic when that is its first direct step and otherwise to its Gemini mapping or stand-in; a job never falls back between the two. The coding runtime moves from Pi 1.5.2 to 1.10.0. Anthropic Pi jobs are unchanged.

Tested against stand-in servers only; the live verification of journal 239 covered Chief's own adapter, not this route. Next: independent review and release; a worker image built from the release and pinned; then the Gemini key rollout (draft PR 590), the live checks listed in the journal, and `MODEL_PROVIDER` to `gemini` when the owner switches. An owner decision before the switch: the reviewer's model when the coder is Neon.

# Gemini key rollout — prepared, not merged, 13 December 2026

Branch `ops/gemini-key-rollout` ([journal 240](journey/240-enabling-the-gemini-route.md)). One Compose line, `GEMINI_API_KEY: ${GEMINI_API_KEY:-}`, and the reviewed operator rollout `scripts/deploy-gemini-key.py`, modelled on the Anthropic key rollout ([procedure](model-providers.md#gemini-key-rollout-procedure)). Offline tests only; not merged, not rolled out. Once merged, no other release can land until the rollout runs.

Before merging: PR 588 (the Gemini provider) released; a live check of the adapter against the real API; the owner's key in the host `.env`; `BASE` set to the live release in a reviewed commit; independent review.

> **Update, 13 December 2026:** the live check is done ([journal 239](journey/239-gemini-direct-provider.md#live-verification--2026-12-13)); no code change was needed. What remains before merging: the owner's key in the host `.env`, `BASE` set to the live release, and independent review.

# Gemini direct provider — verified against the real API, 13 December 2026

The adapter, the stand-ins and two replay scenarios were run with the owner's key from a development machine ([journal 239](journey/239-gemini-direct-provider.md#live-verification--2026-12-13)): everything checked behaved as built, no code change was needed, and Gemini's implicit cache read more than 80% of the prompt on a later owner message. Not checked: rate-limit and billing errors, refusals, images, a real fallback between steps of the chain, and production. Production is still unchanged, with no Gemini key.

Next, with the owner: the key in the host's `.env`, then the key rollout (draft PR 590: set `BASE`, review, merge, run). Pi coding on Gemini is unbuilt.

# What a coding job could not say or do — released, 13 December 2026

Live in `e191b88e`: the host change is `8c519aad` (PR 586) and the Pi worker image built from it, `sha256:5c55ed31…`, is pinned by `5f8fe019` (PR 592). See [journal 238](journey/238-what-a-coding-job-could-not-say-or-do.md#release-closure--2026-12-13). A coder may show a plan when the owner asks for one, answers and resolves the review threads it dealt with, and its summary reaches the owner whole. Devin's status is out of the merge gate.

Not yet used by a real job. The host was not read in the releasing session. `previousImages` keeps both `537f6c79` and `90cb1dcc`; drop `90cb1dcc` at a later pin once the host shows no open job on it.

Next: watch the first job that answers a review thread; read job cd6b97b4's reviewer trace. With the owner: a second reviewer to replace Devin, and the all-day wording for `calendar_draft`.

# Gemini stand-ins: Hydrogen for Haiku — released and inert, 13 December 2026

Live in `1dfd6f6d` (PR 591, a dated note in [journal 239](journey/239-gemini-direct-provider.md#follow-up-and-next-iteration)). On the Gemini step Opus and Sonnet are served by Neon and Haiku by Hydrogen. Production is unchanged: no Gemini key reaches the gateway.

Still to do, with the owner: the live check of the adapter, the key in the host's `.env`, then the key rollout (draft PR 590). Pi coding on Gemini is unbuilt.

# What a coding job could not say or do — tested, not yet released, 13 December 2026

Branch `fix/coding-loop-retrospective` ([journal 238](journey/238-what-a-coding-job-could-not-say-or-do.md)). A review of coding job cd6b97b4 (PR 584) found four things Chief's own harness got in the way of, and the owner asked for all four to be fixed:

- The coder may show a plan and wait when the owner's request asks for one.
- The coder answers each review thread in its report; Chief posts the replies and resolves the threads the coder marked.
- Cards show the coder's summary and question whole.
- Devin's review status is no longer a merge gate (owner decision, 13 December 2026: its free review ended).

Next: independent review, merge with no coding job open, gateway release, a new Pi worker image and its pin. Then read the job's reviewer trace from the host, which no session has done yet.

# Gemini direct provider — released and inert, 13 December 2026

Live in `f6023fe3` (PR 588, [journal 239](journey/239-gemini-direct-provider.md)). Production is unchanged: no Gemini key reaches the gateway, and `model.routes` shows the same routes as before with `geminiKey: false`.

Next, with the owner: a live check of the adapter against the real API with the owner's key; the key in the host's `.env`; then the key rollout (branch `ops/gemini-key-rollout`, journal 240 on that branch, not merged). Decisions for the owner: the `fast` tier's stand-in, and Pi coding without Anthropic.

# Gemini direct provider — tested, not yet released, 13 December 2026

Branch `feat/gemini-provider` ([journal 239](journey/239-gemini-direct-provider.md)). The owner asked for Gemini as a third model pathway, because the Anthropic account stops being funded in mid January 2027. `src/gemini.ts` calls the Gemini Developer API with a Google AI Studio key, using Gemini 4 Neon. Each model now has an ordered chain, Anthropic direct, Gemini direct, OpenRouter, moving on only on a failure before any output; the Claude slugs are served on the Gemini step by a stand-in from `providers.gemini` in `config/model-policy.json`. `MODEL_PROVIDER` in `config/runtime.json` chooses where the chain starts (`anthropic`, `gemini` or `openrouter`). Tested with mocked responses; not yet verified against the real API. Inert in production even once released: Compose does not pass `GEMINI_API_KEY`. No database change.

Next: a live check with the owner's key, the full local check, independent review and release; then the key rollout (one Compose line and a `scripts/deploy-gemini-key.py`, not written yet). Pi coding needs a direct Anthropic route, so `MODEL_PROVIDER=gemini` or losing the Anthropic key stops it until a Gemini path is built.

# A scheduled script can switch itself off — released, 13 December 2026

Live in `f6eca1bd` (PR 585, [journal 237](journey/237-a-command-stops-its-own-routine.md)). A routine's command may change or cancel its own routine, and what it printed is still acted on when it stops itself. No routine in production has done so yet.

Next, with the owner: real requests to Chief, and an API id and hash for Telegram's test servers.

# A scheduled script can switch itself off — tested, not yet released, 13 December 2026

Branch `fix/command-changes-own-routine` ([journal 237](journey/237-a-command-stops-its-own-routine.md)). The live run of 8 December found that a routine's command could not cancel its own routine, and the owner decided on 13 December to allow it. A command may now change or cancel its own routine and no other. A second fault showed once that worked: a command that reported and cancelled in one run had its message dropped; its output is now kept. The replay runner also says when its own spending ceiling stopped a scenario, which is very likely what the one unexplained failure of 5 December was. No database, Compose or image-layout change.

Next: independent review and release.

# A stand-in for Telegram — released, 8 December 2026

Live in `57eb610e` (PR 582, [journal 236](journey/236-a-stand-in-for-telegram.md)). Chief's Telegram code can now be tested without the owner: `tests/telegram-self-test.test.ts` in the ordinary checks, and `kite run eval:replay -- --live --telegram` for the replay scenarios. Production is unchanged; `TELEGRAM_API_ROOT` is unset there.

Next, with the owner: whether a routine's command may change its own routine (found by the live run), and an API id and hash for Telegram's test servers.

# A stand-in for Telegram — tested, not yet released, 8 December 2026

Branch `feat/telegram-self-test` ([journal 236](journey/236-a-stand-in-for-telegram.md)). The owner asked for a way to test Chief through Telegram without testing by hand. Chief's real Telegram code now runs against a stand-in Bot API in the replay suite: a scripted owner sends messages and files, reads the chat and taps buttons. Four tests with a scripted model are in the ordinary checks, and `kite run eval:replay -- --live --telegram` passed 6 of 6 on the production model for $0.69. One new optional setting, `TELEGRAM_API_ROOT`; no database, Compose or image-layout change.

Next: independent review and release. Then Telegram's test servers, which need an API id and hash from the owner.

# A restart keeps a watch's unstarted check — released, 8 December 2026

Live in `797064a2` (PR 580, [journal 235](journey/235-a-restart-keeps-a-watchs-check.md)). Nothing was queued at that restart, so it is not yet seen keeping an investigation.

Next, with the owner: real requests to Chief, and a way to test through Telegram without the owner (options were researched on 8 December; none is built).

# A restart keeps a watch's unstarted check — tested, not yet released, 8 December 2026

Branch `fix/restart-keeps-unstarted-watch-checks` ([journal 235](journey/235-a-restart-keeps-a-watchs-check.md)). A release paused a watch's investigation even when it had not started, and the watch then started no new investigation until the owner continued or cancelled it. It now stays queued and runs after the restart, like other background work; the owner decided this on 8 December. An investigation that was under way is still paused. No database, Compose or image-layout change.

Next: independent review and release.

# Older conversation from the cache — released, 7 December 2026

Live in `2d582259` (PR 577, reviewed head `92d54f51`, [journal 234](journey/234-older-conversation-from-the-cache.md)); the release receipt shows the exact commit deployed and startup health passed. Production logs were not read: the log reader was refused in that session (invalid security token). Cache reads are not yet measured.

Next: run journal 234's `model.completed` query after a week of owner messages. Owner decision: whether to pin effort between consecutive messages, which still invalidates cached history.

# Older conversation from the cache — tested, not yet released, 7 December 2026

Branch `claude/cross-turn-prompt-cache` ([journal 234](journey/234-older-conversation-from-the-cache.md)). The exchange index changes every turn and sat ahead of older history, so each new owner message wrote the whole conversation to the cache again. The index now sits just before the owner's message, and the end of older history and of the previous exchange are marked, so the next message reads them back. Both routes use four explicit marks. No database, Compose or image-layout change. An effort change between messages still misses; pinning effort is the owner's decision.

Next: independent review and release, then the journal's `model.completed` query after a week of messages.

# A replay suite — merged, 5 December 2026

On main in `0d67a927` (PR 575, [journal 233](journey/233-a-replay-suite.md)). `kite run eval:replay -- --live` runs six synthetic scenarios against a complete Chief for about $0.65; two full runs passed 6 of 6.

Next, all with the owner: real requests to Chief, which nothing built since 2 December has had; a standing budget for replay runs; whether a watch's unstarted investigation should stay queued at a restart; and the decisions on retiring tools (D7, D8) after a week of use.

# A replay suite — built and run, not yet merged, 5 December 2026

Branch `feat/replay-suite` ([journal 233](journey/233-a-replay-suite.md)). Six synthetic scenarios in `evals/replay` run whole requests against a complete Chief and check the outcome: the 30 November flight request, a failed write, earlier conversation, a kept skill, a file change undone, and a proactive check. Two full runs on the production model passed 6 of 6 at about $0.65 each; about $1.48 was spent in all. The owner approved the paid suite (D10) on 5 December. Nothing in the gateway changes.

Also released on 5 December: the count of kept tasks in the start-up log line, live in `e5e59664` (PR 574, [journal 232](journey/232-a-restart-keeps-work-that-had-not-begun.md)).

Next: independent review and merge. Then the owner's real requests to Chief, which nothing built since 2 December has had yet.

# A restart keeps background work that had not begun — released, 5 December 2026

Live in `81d7ff13` (PR 573, [journal 232](journey/232-a-restart-keeps-work-that-had-not-begun.md)). Nothing was queued at that restart, so it is not yet seen keeping a task. Branch `fix/restart-log-field` adds the count of kept tasks to the start-up log line, which the release showed was dropped; tested, not yet released.

Next: the replay suite, which the owner approved on 5 December.

# A restart keeps background work that had not begun — tested, not yet released, 5 December 2026

Branch `fix/restart-keeps-unstarted-tasks`. Every release paused every background task, so a routine's occurrence or a `chief wake` turn queued just before one was lost. A task that had not started now stays queued and runs after the restart; work under way is paused for `/continue` as before ([journal 232](journey/232-a-restart-keeps-work-that-had-not-begun.md)). The owner decided this on 5 December. No database, Compose or image-layout change.

Next: independent review and release. Then the replay suite, which the owner approved the same day.

# A routine command's tool calls in the traces — tested, not yet released, 3 December 2026

Branch `feat/command-traces`. A routine's command that calls Chief's tools had no trace, so its calls were dropped from the trace export. The run the host creates for them now has one, under the service `chief-command`, ended when the command returns ([journal 231](journey/231-a-commands-calls-in-the-traces.md)). No database, Compose or image-layout change.

Next: independent review and release.

> **Update, 4 December 2026:** live in `d482a618` (PR 570, reviewed head `dfbd30f1`); the gateway is healthy on it. Nothing shipped on 3 and 4 December has been used by a real request yet. Next needs the owner: a real request, and decisions D7 to D11.

# Chief upgrade plan, Phase 6 (what is waiting, as a tool) — tested, not yet released, 3 December 2026

Branch `feat/open-loops-tool`. `open_loops` is a read tool that returns what is waiting on the owner: coding jobs that need them, monitoring proposals never confirmed, and Chief's own unanswered questions. Until now only a conversation turn was shown these, so a scheduled check could not see them ([journal 230](journey/230-what-is-waiting-as-a-tool.md)). A routine's command can call it with `chief tool open_loops`. No database, Compose or image-layout change.

Next: independent review and release. The proactive check itself is then a routine Chief creates when asked; how often is the owner's decision D9.

> **Update, 3 December 2026:** live in `f1b272cd` (PR 568, reviewed head `e04c5c3e`); the gateway is healthy on it. Not called in production yet.

# Chief upgrade plan, Phase 7 (weekly signals) — a script, nothing to release, 3 December 2026

Branch `feat/weekly-signals`. `scripts/weekly-signals.sql` computes, week by week and from what the host already records, how turns ended, which tool calls failed and with what code, which owner messages signal a miss, which replies push work back, and whether the shell, file tools and `chief` commands are used ([journal 229](journey/229-weekly-signals.md)). It prints no text. A test runs every statement against the migrated test database.

Next: read the coming weeks with it. The most common call that did not succeed over the last eight weeks was a helper's report refused by validation, which journal 216 fixed on 3 December; the `failures` row should show whether that worked. The replay suite waits for the owner's decision D10.

# Chief upgrade plan, Phase 6 (a command asks for a turn) — tested, not yet released, 3 December 2026

Branch `feat/chief-wake`. `chief wake 'text'` in a command queues a background turn of Chief's own with that text, so a job left running can have Chief look at its result. The turn runs as a routine's run does and may end with nothing sent ([journal 228](journey/228-a-command-asks-for-a-turn.md)). No database, Compose or image-layout change.

Next: independent review and release; then a real use. Webhooks and the proactive check wait for the owner's decision D9.

> **Update, 3 December 2026:** live in `a6c420d8` (PR 565, reviewed head `907cad49`); the gateway is healthy on it. No command has asked for a turn in production yet.

# Chief upgrade plan, Phase 5 (a command tells the owner something) — tested, not yet released, 3 December 2026

Branch `feat/chief-notify`. `chief notify 'text'` in a command sends the owner one message, labelled with where it came from, and prints nothing; waiting approval cards go out with it ([journal 227](journey/227-a-command-tells-the-owner.md)). No database, Compose or image-layout change.

Next: independent review and release; then a real use (a background job that reports when it is done). The rest of Phase 5, retiring tools, waits for the owner's decisions D7 and D8.

> **Update, 3 December 2026:** live in `dfef56eb` (PR 563, reviewed head `f2352f20`); the gateway is healthy on it. No command has sent a message in production yet.

# Chief upgrade plan, Phase 5 (a command calls Chief's tools) — tested, not yet released, 3 December 2026

Branch `feat/tool-bridge`. `chief tool NAME 'JSON'` in a command asks the gateway to run one of Chief's tools, over a Unix socket in the gateway's own container, with the checks a model's call gets ([journal 226](journey/226-a-command-calls-chiefs-tools.md)). It works in a routine's command. No database or Compose change; the image gains `bin/chief`.

Next: independent review and release; then `chief notify`, and a real script that uses Gmail from a scheduled command. Retiring any tool waits for the owner's decisions D7 and D8.

> **Update, 3 December 2026:** live in `45499884` (PR 561, reviewed head `aa0e4ba7`); the gateway is healthy on it. No command has called a tool in production yet. Next: `chief notify`, and a real script that uses Gmail from a scheduled command.

# Chief upgrade plan, Phase 4 (skills in the home) — tested, not yet released, 3 December 2026

Branch `feat/home-skills`. The owner decided that skills Chief writes itself need no approval. A skill is a folder in `~/skills` with a `SKILL.md` and its scripts; each turn's context lists them, and Chief reads one with `file_read` ([journal 225](journey/225-skills-chief-writes-itself.md)). With a home the draft-and-approve skill tools are not offered. No database, Compose or image change.

Next: independent review and release; then a real request that makes Chief work something out and keep the method. No first skills are shipped. After this, Phase 5 (a command that lets scripts call Chief's tools, then fewer tools).

> **Update, 3 December 2026:** live in `76dc0c62` (PR 559, reviewed head `a4c7bf7a`); the gateway is healthy on it. Chief has not written a skill yet. Next: a real request that makes Chief work something out and keep the method; then Phase 5.

# Chief upgrade plan, Phase 3 (file tools and history) — tested, not yet released, 3 December 2026

Branch `feat/home-file-tools`. Three tools beside the shell read, write and edit a text file by path. The home is a git repository the host commits to after every shell command and file write, so Chief can undo a change with `git checkout <commit> -- <path>`. A long shell output now reaches the model with its end and the name of the file holding the rest ([journal 224](journey/224-file-tools-and-history-for-the-home.md)). No database, Compose or image change.

Next: independent review and release; then a real request that writes and changes a script. Not built: a backup of the home (a copy off the host is the owner's decision). After this, Phase 4 (skills as folders in the home).

> **Update, 3 December 2026:** live in `123796e7` (PR 557, reviewed head `d1ad8ab3`); the gateway is healthy on it. No request has used the tools or the history yet. Next: a real request; then Phase 4 (skills as folders in the home).

# The nightly backup stalled the host every morning — fix tested, not yet released, 3 December 2026

Branch `fix/backup-streams`. The backup's encryption read the whole 1 GB dump into memory on the 2 GB host, so every application container failed its health checks for 12 to 16 minutes around 11:20 Singapore time, every day. The script now encrypts as a stream ([journal 223](journey/223-the-backup-held-the-dump-in-memory.md)). An ordinary release installs it.

Next: independent review and release; then read the first nightly run's memory peak and duration (about 03:15 UTC). The owner's decisions still open: the request bodies in `coding_model_calls`, and how many days of backups stay on the host.

> **Update, 3 December 2026:** live in `988ad100` (PR 555, reviewed head `a1cb32c3`); the script the unit runs on the host matches the merged one. The first nightly run on it is 4 December at about 03:17 UTC: read `journalctl -u hermes-backup.service` afterwards for the memory peak and duration.

# Chief upgrade plan, Phase 3 (bridges): files in and out of the home — tested, not yet released, 3 December 2026

Branch `feat/home-files`. With a home, the file tools' space is `~/files` and a `fileId` is a path, so the shell and the file tools see the same files and `file_send` can send anything the shell made. Files the owner sends in Telegram are kept in `~/inbox`, and a type that was refused before now reaches Chief as a file ([journal 222](journey/222-files-in-and-out-of-the-home.md)). No database or Compose change.

Next: independent review and release; then a real file sent from Telegram. After that, file tools beside the shell, history and the backup of the home.

> **Update, 3 December 2026:** live in `8b2fb408` (PR 554, reviewed head `8f3ee984`); the gateway is healthy and logged no warning. No file has been sent to or from Chief in production yet.

# Fixes found by reading two fortnights of traces — live in `be32b61f`, 3 December 2026

Six changes, each from an issue filed after reading production traces in agentwatch (30 October to 22 November), all merged and released on 3 December after independent review:

- Helper reports and interrupted helpers ([journal 216](journey/216-helper-reports-accept-what-is-valid.md), PR 550, issue 508).
- Approval cards and coding jobs in each turn's state ([journal 217](journey/217-cards-and-jobs-as-they-are.md), PR 551, issue 509).
- Follow-ups and dates in traces ([journal 218](journey/218-traces-carry-what-the-turn-acted-on.md), PR 546, part of issue 512).
- Sent PDFs and bot-check pages ([journal 219](journey/219-a-sent-pdf-can-be-read.md), PR 548, issue 510).
- Watches that could not check ([journal 220](journey/220-a-watch-says-when-it-could-not-check.md), PR 549, issue 507).
- The repair stuck on one fact ([journal 221](journey/221-a-note-may-spell-out-shorthand.md), PR 547, part of issue 515).

Not measured: none has been used by an owner turn or a nightly run yet. Next: read the first traces and the first repair night on them. Still open: spans for approval decisions and unprompted messages, and judging scheduled runs (issue 512); the judge's "ignored" verdict, procedures and trust labels (issue 515, with the memory decisions the owner has not taken); the fixed part of the prompt (issue 511, with the upgrade plan's Phase 5). For the owner to weigh: an uncaptioned invoice PDF is now an ordinary readable document, not a vault file (journal 219); a watch may read links its confirmed spec names (journal 220); the approval card's 15-minute life is unchanged.

# Chief upgrade plan, Phases 2 and 3: a home that lasts, and scheduled commands — tested, waiting for the operator rollout, 3 December 2026

Branch `feat/home-and-script-routines`. A named volume becomes Chief's home, so files, scripts and installed tools survive releases and can be executed; a routine may carry a command that the host runs with no model turn ([journal 215](journey/215-a-home-that-lasts-and-scheduled-commands.md)).

Next: independent review. Then it waits for the owner: this change has a migration and a Compose change, so it is merged only when `scripts/deploy-chief-home.py` can be run straight after (the journal has the commands). Host hygiene (plan item 0.11) also waits for the owner.

> **Update, 3 December 2026:** live in `4ce7d90b` (PR 543, reviewed head `46fb8682`), rolled out with the owner's approval; the gateway is healthy and the home is set as the shell's working directory. No request or routine has used it yet. Next: a real request (the flight check of 30 November) and its routine's history; then the rest of Phase 3 (file bridges, file tools, history, backup) and Phase 4. Host hygiene still waits for the owner, and the disk is now at 84%.

> **Update, 3 December 2026 (host disk):** the owner approved removing the unused images on the host; disk use is 62% (22 GB free), down from 83%, with every running image and every `rollback` tag kept ([plan, item 0.11](chief-computer-plan.md#phase-0-unblock-and-remove-the-causes-behind-sunday)). The backup and `coding_model_calls` parts of that item still wait for the owner.

# Chief upgrade plan, Phase 2 (first part): quiet, frequent scheduled runs — tested, not yet released, 3 December 2026

Branch `feat/quiet-schedules`. The part of Phase 2 that needs no database change ([journal 214](journey/214-quiet-frequent-scheduled-runs.md)): no hourly minimum on schedules; a routine's run may finish with nothing to report and then sends nothing; it may change or cancel its own routine; a failed run no longer blocks later ones; Chief has the routine tools itself; three background turns run at once.

Next: independent review and release; then ask Chief for a real check every few minutes and read its runs. Still waiting for the owner: host hygiene (plan item 0.11), and one operator rollout for the database and Compose changes of Phases 2 and 3 (scheduled commands with no model turn, a persistent home).

> **Update, 3 December 2026:** merged as `59e72659` (PR 541, reviewed head `21e83417`) but not live: a registry login failed in main's checks, the release was skipped, and the re-run never started. It goes out with the next merge to main. The host is on `baa8f5e2`.

> **Update, 3 December 2026 (later):** live in `5b34e14b` (PR 544, the note recording the skipped release); the gateway is healthy on it. No routine has run on it yet.

# Chief upgrade plan, Phase 1: the shell — tested, not yet released, 2 December 2026

Branch `feat/shell-tool`. The coordinator gets a `shell` tool that runs commands in the gateway container, by the owner's decision of 30 November ([journal 213](journey/213-chief-gets-a-shell.md), [the shell](shell.md)). The image gains `curl`, `jq`, `git` and Python; there is no Compose change.

Next: independent review and release; then check the tool in the production container and try one real request. After that, Phase 2 (silent runs, intervals under an hour, scheduled commands with no model turn) and Phase 3 (a persistent home), which need one operator rollout together. Host hygiene (plan item 0.11) waits for the owner: it deletes images and changes the backup on the host.

> **Update, 3 December 2026:** live in `baa8f5e2` (PR 540, reviewed head `17e19262`); the gateway is healthy on it and the installed tools run in the container. The model has not called the tool in production yet.

# Chief upgrade plan, Phase 0: helpers and direct lookups — tested, not yet released, 2 December 2026

Branch `feat/helpers-and-web`. Items 0.8 to 0.10 of [the upgrade plan](chief-computer-plan.md): helpers work within the parent's remaining allocation, the coordinator searches and reads the web itself, a long page is read to its end, calendar reads take any range, and an over-long message is told so ([journal 212](journey/212-helpers-work-within-the-parents-allocation.md)).

Next: independent review and release; then host hygiene (0.11), which needs the owner on the host, and the shell (Phase 1).

> **Update, 2 December 2026:** live in `2927a00b` (PR 539, reviewed head `2ad13233`); the gateway was healthy on it. No helper run was measured before the next release.

# Chief upgrade plan, Phase 0: older conversation reaches the model — tested, not yet released, 2 December 2026

Branch `feat/history-allowance`. Item 0.7 of [the upgrade plan](chief-computer-plan.md): older history gets its own 200,000-character allowance in place of the 48,000-character budget that left it a 6,000-character floor ([journal 211](journey/211-older-conversation-reaches-the-model.md)).

Next: independent review and release; then read `context.selected` and `model.completed` usage for the first days.

> **Update, 2 December 2026:** live in `0925c1e6` (PR 538, reviewed head `660e4781`); the gateway is healthy on it. No owner turn measured yet.

# Chief upgrade plan, Phase 0: failed writes reach the model — tested, not yet released, 2 December 2026

Branch `fix/failed-writes-reach-model`. [The upgrade plan](chief-computer-plan.md) follows the owner's direction of 30 November: Chief owns the always-on machine it runs on and gets a shell there. That direction supersedes the parked "shell workspace on an isolated box" noted below on 22 November. Nothing of the shell is built yet.

This first change is Phase 0, items 0.1 to 0.6 ([journal 209](journey/209-failed-writes-reach-the-model.md)): schedule rejections are validation errors; a failed tool returns its own reason to the model and the turn continues; only writes to another service can be uncertain; an uncertain call holds back only its own operation; an operator command lists and settles uncertain calls. The one uncertain call on production was settled by hand on 2 December.

Next: independent review and release; then the rest of Phase 0 (conversation history budget, helper allocations and direct web tools, calendar read range, host hygiene).

> **Update, 2 December 2026:** live in `495a2cc2` (PR 537, reviewed head `2b9f8ae6`); the gateway is healthy on it and the operator command reports no uncertain calls.

# Three expired tests — tested, not yet released, 2 December 2026

Branch `fix/date-dependent-tests`. Two memory-repair tests and one subscriptions test compared a fixed date with the real clock and have failed on an unchanged `main` since 28 November and 1 December, which blocks every release ([journal 210](journey/210-tests-that-expired.md)). Tests only.

Next: independent review and release.

> **Update, 2 December 2026:** live in `6e4c5c20` (PR 536, reviewed head `506b7536`); `checks` and `release` succeeded and the gateway is healthy on it.

# Google connect from chat — tested, not yet released, 22 November 2026

Branch `feat/google-connect`. `/google` in Telegram, or asking Chief, sends a host-built button that opens Google's account picker in the phone's browser; the callback stores the sealed refresh token and Chief confirms. Gmail, Calendar and Sheets prefer a stored connection over the `.env` token, and a broken grant sends the owner one reconnect button ([journal 208](journey/208-google-connect-from-chat.md), [design](google-integrations.md#connecting-from-the-chat-22-november-2026)).

Next: independent review; set `BASE` in `scripts/deploy-google-connect.py` to the live release and merge; run the rollout on the host; the owner creates a "Web application" OAuth client with redirect `https://<public host>/oauth/google/callback` and sets `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`; then a first real connection.

> **Update, 22 November 2026:** live in `c5fa173` (PR 533, reviewed head `63cc336a`), rolled out late on 22 November with migration 37 and the callback route. The line above was wrong about the order: the owner created the web client and saved both settings before the rollout, so the feature was on as soon as the new gateway started. Next: the owner tries `/google` (a real sign-in, the scopes Google reports, the confirmation message); the review notes in [journal 208](journey/208-google-connect-from-chat.md#release-closure--22-november-2026); the deploy script's docstring repeats the "stays off" statement.

# Image job retries a failed attestation — tested, not yet released, 22 November 2026

Branch `ci/attest-retry`. The `publish gateway image` job gives its provenance attestation up to three attempts, after two main merges on 22 November passed their tests and were not released: the transparency log answered 404 for an entry it had just accepted. The job still fails when every attempt fails, and the release's attestation check is unchanged. See [journal 207](journey/207-attestation-read-back-404.md).

Next: independent review and release; then watch for the retry warning on main's image job.

> **Update, 22 November 2026:** live. PR 530 merged as `7edaa607`; main's image job passed on its first attestation attempt and release run 45027391952 succeeded. The retry itself has not yet been needed.

> **Update, 22 November 2026:** the retry was needed on the next main build (`1c71e667`, run 45027700119): the first attempt failed with the same 404, the second succeeded, and release run 45028072607 deployed without a rerun. Three such failures in 13 main builds on 22 November; worth watching whether the log settles.

# Email tools: attachments, file space, browser and `file_merge` — live in `6fbf927`, 22 November 2026

PR 526 (`76eb6c4`, attachments, link targets and routing wording), PR 527 (`cd051c5`, file space and file tools) and PR 528 (`6fbf927`, `browser` and `file_merge`) are released, and the browser sidecar was refreshed on the host. Measured read-only on the production mailbox: twelve HTML receipts opened as one document and printed to one 24-page PDF (13.2 s to open, 2.9 s to print), with every receipt's text present ([journal 204](journey/204-email-search-redesign.md#release-closure--attachments-file-tools-and-browser--2026-11-22), [email search](email-search.md#what-shipped-on-22-november-2026)).

Direction (owner, 22 November 2026): the planned receipt-collector changes were dropped in favour of these general tools; a model-operated shell workspace was designed and parked; reviews look for ordinary-use defects and boundary breaks, one round per change.

Next: try the receipts request in a real Telegram conversation; host disk is at 82% used; the accepted low items in journal 204; decide whether the invoice collector still needs its email source.

# Browser and file_merge — tested, not yet released, 22 November 2026

Branch `feat/browser`, on top of the file-tools branch. The coordinator gets a general `browser` tool running in the public-browser container (open public pages, the owner's emails as Gmail prints them, file-space files or HTML; read; print to PDF, screenshot, download into the file space) and `file_merge`, which joins PDFs with `qpdf` there. A `browsing-and-files` skill describes them. The tools are offered only once the running sidecar reports support ([journal 204](journey/204-email-search-redesign.md), [design](email-search.md#browser-and-file_merge)).

Next: independent review; rebase after the file-tools PR merges; release the gateway; then run `scripts/refresh-public-browser.py` on the host to make the tools live.

# File space and file tools — tested, not yet released, 22 November 2026

Branch `feat/file-tools`, on top of the Phase 3, part 1 branch. The coordinator has a temporary per-owner file space in memory (20 MiB per file, 100 MiB per owner, an hour after last use, gone on restart) with `file_list`, `file_send` (Telegram documents to the owner after the reply), `file_save` (a PDF into the encrypted vault) and `file_zip`; `gmail_attachment` takes `toFile: true` to put an attachment there ([journal 204](journey/204-email-search-redesign.md), [design](email-search.md#file-space-and-file-tools)).

Next: independent review; rebase onto main after the attachments PR merges; release. A later change adds a browser that prints pages and emails to PDF into the same space.

# Email search redesign, Phase 3, part 1: attachments, link targets and routing — tested, not yet released, 22 November 2026

Branch `feat/email-receipts`. `gmail_read` and `gmail_thread` list attachments; a new read-only `gmail_attachment` returns an attachment's text (PDF, text, CSV, calendar, HTML), reading spam and trash but saving nothing, while gathering still never takes a file from either; `gmail_read` takes `links: true` for link targets, never opened. The collection and Gmail descriptions, cues, catalogue entries and the email-search skill say that finding and reading receipts is Gmail work and a collection saves files (from email, PDF attachments only, until part 3). Coordinator turns and background passes get the new tool; investigations, `parcels` and other agents do not. See [email search, Phase 3, part 1](email-search.md#phase-3-part-1-attachments-link-targets-and-routing) and [journal 204](journey/204-email-search-redesign.md).

Next: independent review and release; then part 2 (the collector stops owning email search) and part 3 (email receipts saved as files).

# Email search redesign, Phase 2 coordinator — tested, not yet released, 22 November 2026

Branch `feat/email-coordinator`. Chief searches and reads Gmail itself: the Gmail tools are no longer delegated, the email agent is retired, and a new `core/email-search` skill describes the tools and the facts a searcher needs. Background task passes get the same five tools they reached through the agent before; investigations, the briefing and other agents gain none. Gathering drops spam and trash rows by folder and never takes files from a message in either. The email eval's default arm is a coordinator turn on the main model, and `retired:email` replays the retired agent. See [email search, Phase 2](email-search.md#phase-2-coordinator) and [journal 204](journey/204-email-search-redesign.md).

Next: independent review; release; run the eval's `skill:email-search` and `retired:email` arms on the private tasks; then Phase 3, invoices.

> **Update, 22 November 2026:** live. PR 525 merged as `bb3c399`; release run 45008299249 succeeded after a rerun of the image-publish job, whose provenance attestation had failed with a 404 from the transparency log. The host reports `bb3c399`, healthy, with the skill present and the email agent gone. On the 15 private tasks the coordinator arm (`claude-opus-5.5`, one run) found 144 of 144 expected emails ([journal 204](journey/204-email-search-redesign.md)).

# Email search redesign, Phases 0 and 1 — live in `4ee82e6`, 22 November 2026

Phase 0 (the eval, PR 519, `4586732`) and Phase 1 (the Gmail tools, PR 520, `4ee82e6`) are live; the gateway is healthy on `4ee82e6` and the mail index loaded 1,499 messages. Measured on 15 private tasks, the same email-agent arm before and after Phase 1 found 115 and then 131 of 144 expected emails, and surfaced 120 and then 144 in search results; the receipts task went from 1 to 12 of 12 ([journal 204](journey/204-email-search-redesign.md#release-closure--2026-11-22)).

Next: Phase 2, the coordinator gets the Gmail tools and an `email-search` skill, and the email agent is retired. Open low items: an unclosed script or style element leaks into read text; retry waits cannot be interrupted by a cancelled turn; the header fit shortens escape-dense headers more than needed.

# A reused test database is planned as a fresh one — tested, not yet released, 22 November 2026

Tests only. `tests/test-db-pool.test.ts` failed in a full local run because a reused database returned an unordered read in index order. The reset's vacuum had left tables marked as vacuumed, which changes the plan under PGlite's disabled sequential scans; which files shared a process decided whether it showed, not load. The reset now restores the planner's sizes, at about 1 ms a reuse ([journal 206](journey/206-reused-database-planned-differently.md)).

Next: review and merge.

> **Update, 22 November 2026:** live. Merged as `2abfda6` (PR 523) after independent review of its exact head `4ce7fe6c`; release run 45002901284 succeeded. Nothing further is planned here.

# Email search redesign, Phase 1 tools — tested, not yet released, 22 November 2026

Branch `fix/gmail-tools`. `gmail_read` and `gmail_thread` read HTML-only mail as converted text; `gmail_read` shows 20,000 characters with `offset` continuation or reads up to 25 `messageIds` at once; threads show up to 50 messages; search pages go up to 100 with batched metadata, Singapore dates and empty-result guidance; Gmail rate limits are reported as `RATE_LIMITED`; the per-run Gmail request budget is removed under the owner's direction that limits stay only for safety or result size. The email eval scores the new shapes. Three independent review rounds; the last approved `2907c5a`. Tools checked read-only on real mail; the eval has not been run. See [email search, Phase 1](email-search.md#phase-1-tools) and [journal 204](journey/204-email-search-redesign.md).

Next: review of the rebased branch with its eval and docs commit, release; run the eval baseline (Phase 0 tools, from `4668853`) and Phase 1 on the same private tasks; then Phase 2, the coordinator.

# Email search redesign, Phase 0 eval — tested, not yet released, 22 November 2026

Branch `eval/email-search`. Chief reported 4 of 13 existing monthly receipt emails from one primary-mailbox search. `src/email-eval.ts` is an operator-run eval that replays private tasks through the real Gmail tools and observation projection, with the email agent's shipped instructions or a plugin skill, and scores found, surfaced, readable and extra messages deterministically. Tested with a fake Gmail and a scripted model; no baseline run yet. See [email search](email-search.md) and [journal 204](journey/204-email-search-redesign.md).

Next: review and release; write the private tasks and run the baseline; then Phase 1, the Gmail tool changes.

# Coding runtime on Pi 1.5.2 — tested, not yet released, 17 November 2026

Branch `claude/pi-coding-agent-1-5-f3ae15`. The Pi coding runtime moves from `pi-coding-agent` and `pi-ai` 1.1.0 to 1.5.2, the newest published. That replaces the undici 8.10.2 and minimatch 10.2.6 copies Pi pinned with 8.12.3 and 11.0.3, and OSV now flags nothing in the Pi runtime's lockfile. One thing of ours changed: the worker's `grep` roots its `glob` at its `path`, as Pi's description of the tool now says. The requests Pi sends differ in four places, none of which the host's allowlist refuses, and a session started on 1.1.0 continued on 1.5.2 (both measured locally against a stand-in server). See [journal 203](journey/203-pi-1-5-2.md).

Still open: six undici advisories fixed in 8.12.4 that OSV records by Git range only; no published Pi pins 8.12.4, and Kite has no `overrides`. zod 3.25.76 is unchanged. hono 4.13.13 and `@hono/node-server` 2.1.3 are newly flagged (advisories of 12 November) and not looked at.

Next: release, build the worker image and pin it; then read the first job on it.

> **Update, 17 November 2026:** released on the gateway in `3e1e314` (PR 514), healthy; the gateway does not load Pi. The worker image built from it, `sha256:537f6c79…`, is pinned for new coding jobs; the pin is not yet recorded as live. The image pinned until now stays in `previousImages` for the two jobs open on it. No coding job has run on the new image.

> **Update, 17 November 2026:** the pin is live in `07f8118` (PR 516); the gateway is healthy on it and the server's configuration names `sha256:537f6c79…`. Next: read the first job on it for refused requests and cache-warm calls; remove `sha256:90cb1dcc…` from `previousImages` once the two jobs open on it have closed; upgrade Pi again when a release pins undici 8.12.4 or later.

# A full test run on several CPUs — tested, not yet released, 16 November 2026

A serial run of the TypeScript tests now uses several shared processes at once, each taking groups of files from a queue: 197 s against 390 s on a CI machine held to three CPUs, the number a coding box has. One test file had been keeping its process alive for three minutes after its tests; that is fixed too ([journal 201](journey/201-test-workers.md)).

Next: read the next coding job's profile for the time of its full check, and for how often the suite ran now that `kite test FILE` is live.

> **Update, 16 November 2026:** live in `edb071a` (PR 503); the gateway is healthy on it. No coding box has run it yet. Open: a pipe closed early by its reader ends the run with an unhandled error.

# Worker request arrays check their length first — live in `0013525`, 16 November 2026

Released by PR 494. The gateway is healthy on `0013525`, and the deployed checkpoint schema refuses an array of a million bad elements with one issue in 3 ms (run once in a separate process in the gateway container). No coding job has gone through it yet. zod stays at 3.25.76; moving to zod 4, and whether checkpoint, finish and publish need a 64 MB body, are open. See [journal 198](journey/198-worker-arrays-check-length-first.md#release-closure--2026-11-16).

# Worker request arrays check their length first — tested, release pending, 16 November 2026

Branch `claude/zod-array-bound`. zod 3 validates every element of an array even when it is over its declared maximum, and keeps an issue for each (GHSA-mrhx-c7xc-m3w5, no 3.x fix). Measured on the real checkpoint and outcome schemas, an 8 MB worker body of bad elements grew the heap by 1.1 to 1.2 GB; the host had 777 MB available, and those routes accept up to 64 MB with a job's worker capability. The schemas a coding worker's request reaches now use `boundedArray` (`src/bounded-array.ts`), which checks the declared length first, as zod 4 does, and stops at the first bad element: the same bodies are refused in about 1 ms with no heap growth. No new limit, and valid payloads parse as before, so the worker image is unchanged. zod 3 stays, and other schemas keep its array behind body limits of 400 kB or less. See [journal 198](journey/198-worker-arrays-check-length-first.md).

# One test file at a time in coding jobs — tested, not yet released, 16 November 2026

The first job on the rebuilt coding loop spent nearly all of its coder's 40 minutes running the whole test suite, seven times for a two-file change. `kite test tests/NAME.test.ts` now builds and runs the named files alone, and `AGENTS.md` says that `kite run check` already includes every test ([journal 197](journey/197-one-test-file.md)).

Next: read the next coding job's profile for how often the suite ran. Then measure several shared test processes at once on a machine like a box: a full TypeScript run there takes about 310 s on one of three CPUs.

> **Update, 16 November 2026:** live in `fb53ba9` (PR 495); the gateway is healthy on it. No coding job has run with it yet.

# The judge is tested on its own verdicts, every night — live, no night measured, 22 November 2026

Issue #326. The first nights of the change below, read on production, showed the judge faulting 6 of 16 of its own controls: none of the 5 whose base it had judged itself, and 6 of the 11 that only the first judge prompt had passed. The repair ran once, on 18 November (4 of 5 facts rewritten, all judged supported the next night), and the gate then closed. Live in `dfcbadd` (PR 521) from 15:32 SGT on 22 November: a new judge prompt reads every fact again, controls and the gate's record use only facts the current prompt has judged, the judge is tested every night there is such a fact, and the learner (`learner-v8`) is shown what Chief said before a turn ([journal 205](journey/205-whose-supported-is-it.md), [learning](learning.md#nightly-judge)).

Next: read the first nights with `scripts/judge-report.sql`: what `judge-v4` says of the 14 facts only `judge-v1` had passed, the rate of faulted controls now, whether the gate opens and what the repair does with the five facts waiting. With the owner: whether to tighten the repair gate, and the rest of the plan from the 13 November research.

# A fact names what the owner pointed at — live, no night measured, 13 November 2026

Issue #326, step 1 of the plan from the 13 November research into other memory systems. A learned fact may name, in square brackets, what the owner only pointed at, backed by exact words of the exchange; only a note may take such a detail from Chief's words. The judge (`judge-v4`) and the repair (`repair-v2`) read Chief's side of each cited exchange and run at high reasoning effort, and the learner (`learner-v7`) is told one request is no trait. Live in `b8fe585` (PR 491) from 20:20 SGT on 13 November ([journal 195](journey/195-what-the-owner-pointed-at.md), [learning](learning.md#host-checks)).

Next: read the first nights with `scripts/judge-report.sql`: what `judge-v4` says of the 13 facts it reads again, whether it still catches planted errors with Chief's side in view, and what the repair writes once its gate opens (not before the judge's second night). With the owner: whether to tighten the repair gate, and the rest of the plan (a small always-loaded core with procedures loaded by kind of work; procedures as numbered rules with a replay check).

# Verdicts repair memory; forget by saying so — not yet released, 13 November 2026

Issue #326, batch 3 of the memory-loop review. A fourth nightly pass rewrites the learned facts the judge faulted so that they say only what the owner said, once the judge's record against planted errors passes a gate; five a night, undone by one rollback. The owner can now tell Chief to forget or narrow a memory and it happens in that turn (`memory_forget`, and `memory_set` on the same key). `scripts/memory-ledger.sql` ranks learned memory for pruning. Nothing is measured: the gate cannot open before the judge has two nights of planted-error results. See [journal 185](journey/185-verdicts-repair-memory.md) and [learning](learning.md#nightly-repair). Next: watch the gate open, then read what the repair made of the 12 overstated facts.

> **Update, 13 November 2026:** live in `a869463` (PR 478) from 02:32 SGT on 13 November.

# An alert leads to the trace — live, phone acceptance pending, 13 November 2026

> **Update, 13 November 2026 (rolled out):** the agentwatch update ran on the host from `30c4105` (PR 480): the image of agentwatch `b11b4a3` is live with its public address, after 24 seconds for the whole run and with a copy of the data kept in `/var/backups/agentwatch-update/`. A test alert fired with its detail ("public_browser failed 8 of 55 calls") and three linked traces, and the gateway delivered it to Telegram. Pending: the owner opening a link from the phone. The same test showed one tool call in seven failing over the last week, which no threshold monitor reports; that belongs to step 3 of the plan.

> **Update, 13 November 2026:** all four changes are merged (agentwatch `090cca1`, `5acc163`, `b11b4a3`; Chief's relay `723d04f`, live and inert until agentwatch is updated). What remains is the operator rollout of the agentwatch image `sha256:3a00e227…` with `--public-url`, which changes agentwatch's database format; the update procedure now copies the data first so a rollback is real.

Issue #323. A review of agentwatch on 13 November found it had not been used to answer one production question: 82 of 367 stored traces held a failed span and no real alert had fired. Step 1 of the plan that followed is the path from an alert to the answer. agentwatch's trace page now opens on what was asked, what was replied and the first error, a wrong password keeps the linked trace, and a firing alert records the worst tool or model and up to three traces behind its figure. Chief's relay passes those on: the Telegram message names the worst contributor and links to the traces. Pending: agentwatch's alert change in review, then its image pinned and rolled out with its public address, then acceptance from a phone. See [journal 184](journey/184-alert-to-answer.md); the full plan is the owner's `reports/agentwatch improvement review.md`.

# The memory judge checks itself — not yet released, 13 November 2026

Issue #326, batch 2 of the memory-loop review. The judge now has checks that need no labels: broken copies of supported facts it should not call supported, a planted memory it should never call relevant, a quote the host verifies for every "followed" or "contradicted", and a nightly sample judged again twice, its facts once more by a second model (`openai/gpt-6.1-sol`, which is sent facts and the owner's messages only). A turn also shows the judge each call's input and result, the exchange around it, and it lists what the owner had to say again. Nothing changes memory. Nothing is measured yet. See [journal 183](journey/183-can-the-judge-be-trusted.md) and [learning](learning.md#nightly-judge). Next: a week of probe, decoy and repeat counts, then the owner's decision on letting verdicts narrow overstated facts.

> **Update, 13 November 2026:** live in `8127632` (PR 475) from 01:47 SGT on 13 November.

> **Update, 13 November 2026:** batch 1 ("One request is not a preference", below) is live in `e65e13e` from 01:17 SGT on 13 November.

# One request is not a preference — not yet released, 13 November 2026

Issue #326. The nightly judge's first run (12 November) found 12 of 26 learned facts overstated, 10 of them a single request or question saved as a standing preference. Prompt `learner-v6` makes each fact say what it is: standing, a note of one occasion, or time-bound. Notes stay out of turns until another day repeats them; a habit on one day's evidence gets a flag; facts keep the days that support them; end dates expire; redirects count as pitfalls. The 12 existing facts are unchanged. Nothing is measured yet. See [journal 181](journey/181-one-request-is-not-a-preference.md) and [learning](learning.md#host-checks). The wider review and its remaining batches are in the owner's `reports/Memory loop improvement plan.md` (not in the repository). Next: read the overstated share among facts written under `learner-v6`.

# Kite builds TypeScript — Kite 0.2.0 pinned, build switch pending, 12 November 2026

Kite 0.2.0 adds `kite build`, which compiles a TypeScript project to the JavaScript `tsc` would write, without type checking. All 250 of Chief's output files have the same syntax tree as `tsc`'s, and both projects build in about 40 ms. This change only pins 0.2.0. The coding worker image is rebuilt next, and then `kite run build` and the image builds switch to it. See [journal 168](journey/168-kite-builds-typescript.md).

> **Update, 12 November 2026 ([journal 168](journey/168-kite-builds-typescript.md#build-switch-12-november-2026)):** the pin is live in `d2d7d3b`. `kite run build` and both gateway image builds now use `kite build`; `build:image`, its esbuild script and the direct `esbuild` dependency are removed. Worker image `sha256:8da97981…` carries Kite 0.2.0 and is pinned in the same change. `typecheck` and `build:pi` still run `tsc`. Not yet released.
>
> Two conditions on the paragraph above: "the same syntax tree" is by Kite's `harness/ast-diff.mjs`, which ignores layout, comments, parentheses and three equivalent spellings; "about 40 ms" is one run on an Apple M4 laptop.
>
> **Update, 12 November 2026 ([journal 168](journey/168-kite-builds-typescript.md#release-closure-12-november-2026)):** live in `aac9036` (PR 458). The build step in the two CI jobs fell from a median of 17 s to under 1 s. Not yet tested: a coding job on the new worker image.
>
> **Update, 12 November 2026 ([journal 177](journey/177-toolchain-speed-and-scope.md)):** the speed and scope results of the toolchain work of 10–12 November are summarised in one entry, with what was tried and dropped.

# Traces from anywhere, behind a sign-in — prepared, 12 November 2026

Branch `feat/traces-signin`, with agentwatch's sign-in in agentwatch#21 ([journal 166](journey/166-traces-from-anywhere.md), [tracing](tracing.md#viewing-traces-from-anywhere)). The exporter, alert relay and backfill CLIs send `AGENTWATCH_API_KEY` as a Bearer key when it is set; `compose.yaml` passes it to the gateway; `scripts/deploy-agentwatch-key.py` has `BASE` = `7aac85f0d8f0698f24db61277081add46dc9bae5`, the host's `RELEASE` on 12 November. Once merged, no other release can land until the key rollout runs. `scripts/deploy-agentwatch-update.py` now permits signing in as a whole, and `scripts/deploy-traces-site.py` adds the Caddy site only once agentwatch requires signing in.

Next, in order: merge agentwatch#21 and note its image digest; review and merge this branch, with `BASE` still the live release; the owner adds the password hash and key to the host's `.env`; the key rollout; a Compose change pinning the new agentwatch with signing in on, installed by the update script; the Caddy site; the owner signs in from a phone.

# Four test shards in CI — in review, 11 November 2026

CI jobs were queueing for runners: no more than 20 were seen running at once across the account, and one pull request run wants 13. With tests about twice as fast, CI now splits them four ways instead of six, which should keep each test job under the image job's length. See [journal 165](journey/165-four-test-shards.md).

> **Update, 12 November 2026:** live in `dcb7ea3` (PR 448, release run 43057521898). Main's first four-shard run (43056656534) took 68, 95, 88 and 66 s for its test steps. Its jobs were done after about 3 minutes 15 seconds, and the final gate job then waited about 110 s to start, so the run took just over 5 minutes; the host reports `dcb7ea3` with a healthy gateway.

# Every model on Claude, and fallbacks reported — prepared, 11 November 2026

> **Update, 12 November 2026:** live in `8ccbe34` (PR 445, release run 43055693795). `model.routes` at startup: `mainRoute`, `standardRoute`, `fastRoute`, `judgeRoute` and `mediaRoute` all `anthropic-direct`. One call each through the released router inside the gateway returned `pong` direct with no fallback: Haiku 5.5 (1.6 s, $0.0000046), Sonnet 5.5 (1.4 s, $0.000092), Opus 5.5 (1.2 s, $0.000184). No `model.provider_fallback` in the first 20 minutes.

Branch `claude-models-on-main`; PR 442's rollout is done, so it releases normally. The `fast` agent tier (the default) moves to Haiku 5.5 and the nightly judge to Opus 5.5, both on the direct route; Sonnet 5.5 is mapped but unused. Jev, the search helper (set by Compose), embeddings and speech stay. Each fallback to OpenRouter sends the owner a Telegram message (at most one per fault and model an hour), a start without the direct route for the main model sends one too, and a rate limit cools only the model that hit it. `AGENTS.md` now treats docs as a dated log. See [journal 164](journey/164-claude-models-everywhere.md). Next: after the rollout, merge, then check `model.routes` and the first direct Haiku calls and judge night.

# Dependency advisories — live in `1335f6d`, 11 November 2026

Published advisories (OSV, read 11 November) flagged nine package versions in the root lockfile and two in the Pi runtime's. Updated within their ranges, lockfiles only: body-parser 2.4.0, qs 6.17.1, ip-address 10.7.6, fast-uri 3.1.9 and 4.2.3, fastify 5.12.8. The Pi runtime's own undici moves from 8.10.2 to 8.12.4: with the next pinned worker image the worker's model calls use it, while its other requests, to the gateway and GitHub's API, stay on the 8.10.2 copy `pi-coding-agent` 1.1.0 pins, which loads first and becomes the default dispatcher (measured). Read from source, Chief does not reach the affected behaviour of the updated packages; only the worker's undici copies serve requests, to its own gateway and GitHub's API. Still flagged, and not forced: zod 3.25.76 (fixed only in 4.6.6; measured, an 8 MB worker request of failing array elements grows the heap by 1.1 GB), minimatch 10.2.6 (fixed only in 11.0.1) and that pinned undici 8.10.2; an upgrade to `pi-coding-agent` 1.5.x brings minimatch 11.0.3 and undici 8.12.3. See [journal 162](journey/162-advisories-in-the-dependency-tree.md).

# Switching to the direct Anthropic route — enabling change prepared, 11 November 2026

> **Update, 11 November 2026:** merged as `ef825c4` and rolled out; the direct route is live for Opus 5.5 ([journal 161](journey/161-enabling-direct-anthropic.md)).

Branch `claude/gifted-mccarthy-gond93`. The direct Anthropic adapter merged as `a7c1993` (PR #441) and was deployed on 11 November (release run 43004943097); it is inert in production, with no key on the host ([journal 160](journey/160-direct-anthropic-provider.md)). On 11 November 2026 the owner decided to switch to it, raise output allowances and use Opus 5.5 for coding. The enabling change ([journal 161](journey/161-enabling-direct-anthropic.md)) is prepared and tested offline, awaiting independent review:

- `compose.yaml` passes `ANTHROPIC_API_KEY` and `ANTHROPIC_WORKSPACE_ID` (empty defaults) to the gateway; `scripts/deploy-anthropic-key.py` has `BASE` = `a7c199386c75ff8ac084d7a0e9462ca4fe810917`.
- Every call in Chief's agent loop (main model, agents, research, media) asks for 32,000 output tokens (`CHIEF_MAX_OUTPUT_TOKENS`). At the owner's later request the learner's review pass (was 8,000), its procedure pass (was 16,000) and the judge (was 8,000) ask for 32,000 too; their 5-minute call limit is unchanged and may cut off a call before it uses that, and the judge model's acceptance of `max_tokens` 32,000 on OpenRouter is unchecked.
- `config/coding-pi.json`: Opus 5.5 planner and coder (were DeepSeek V4.1 Flash), reviewer allowance 64,000. `config/coding.json` (Python squad, not used by new jobs) is unchanged.

Next, in order: confirm the host's `RELEASE` is `a7c1993…` before merging (once merged, no other release can land until the rollout runs); independent review and merge; a long-lived Console key in the server `.env`; the operator rollout and no-op release ([steps](model-providers.md#key-rollout-procedure)); check `coding_models` shows Opus 5.5 for every role (a stored owner choice overrides the file); then the [first live run](model-providers.md#first-live-run) checks. Revoke the temporary test keys. Still unverified: the real OpenRouter fallback, live 429/5xx/402/403, the beta-not-enrolled 400, the production role mix, and a real-sized coding job with an Opus coder.

# Faster test runs — live in `2b4521c`, 11 November 2026

Tests spent most of their time creating PGlite databases and starting a process per file, not in Chief's code. A closed test database is now emptied and reused (live in `3d02997`): CI's six test steps take 324–397 s against 617 s before. A serial `kite run test:ts` now also loads every file into one process, and believes that run only if it finishes cleanly: about 170 s against 285.6 s on a Mac, not yet measured on a coding box. CI keeps a process per file. See journals [158](journey/158-reused-test-databases.md) and [159](journey/159-shared-process-test-runs.md).

# A nightly judge of memory — live in `fdff479`, 11 November 2026

Issue #326. The learner now ends each night with a judge on another model family (`openai/gpt-6.1-sol`): it checks each new learned fact against the owner's message it cites, and each owner turn against the memory that was in its context, and records which memories were relevant and whether they were followed. It changes no memory. Nothing is measured until its first production nights, from 12 November; the first has a backlog of 20 facts and about 54 turns. See [learning](learning.md#nightly-judge) and [journal 157](journey/157-nightly-memory-judge.md). Next: read the first week with `scripts/judge-report.sql`, then decide whether verdicts should flag anything.

# Memory in agentwatch — live in `4e8f886`, 5 November 2026

agentwatch shows what Chief remembers: each item's history, linked to the turns it came from, and the items each model call had in its prompt, labelled "in context", never "used". Earlier memory was backfilled from Postgres: 41 items, 58 changes and 37 runs' context, from 28 October; the backfilled changes are traces of their own, since the learner runs that made most of them were not traced. The release traces learner runs under their own service. Not yet seen: a live turn's memory spans, and a traced learner run. See [tracing](tracing.md#memory) and [journal 153](journey/153-memory-transparency.md).

# Scheduled public browser refresh — live in `444a334`, 2 November 2026

A daily timer refreshes the public browser once its image is 28 days old, retries refused runs the next day, prunes afterwards and sends the owner a Telegram notice on failure. The refresh now keeps a `:rollback` image, which it never did. One measured run added 3.44 GB, and its prune freed 8.86 GB. A real timer refresh and a real failure notice have not happened yet. See [journal 149](journey/149-scheduled-browser-refresh.md).

# Drift detection in agentwatch — live and muted in `6409f9a`, 2 November 2026

agentwatch can now say a metric moved between two windows, on a Drift page and as a monitor. Five monitors watch model errors, tool errors, cost per trace, mean model latency and judged answers on 7-day windows. They are muted: they record what they would send, and nothing reaches Telegram. Simulated error-rate monitors on 7-day windows fired falsely up to about 0.75 times a month each. Cost and latency were not simulated, and the rate on real traffic is unmeasured. Next is a few weeks' trial, then the owner decides whether to unmute. See [tracing](tracing.md#drift) and [journal 147](journey/147-drift-detection.md).

# Public browser agent — live, no real task yet, 2 November 2026

The owner asked for an open `agent-browser` for Chief. It runs as a separate agent with one tool, no logins and its own container, so a hostile page has little to reach. The operator rollout and one real refresh passed on the host, including the confinement probe. No real task has run, so no model has received the tool's schema yet. The refresh stays manual, about monthly. See [the release record](releases.md) and [journal 148](journey/148-public-browser-agent.md).

> **Update, 11 November 2026 ([journal 163](journey/163-browser-errors-reach-the-agent.md)):** real tasks have run since 8 November: seven browser runs, all parcel tracking, five of them on 11 November. On SingPost 6 of 13 clicks failed, and the agent saw only a generic "the tool failed". A refused browser command now reaches the agent with the browser's own reason, bounded and marked untrusted. The cause of the failed clicks is still unproven.

# Mail recall on pgvector — live in `d58a9ca`, 1 November 2026

`gmail_recall` now searches with an exact pgvector query in Postgres, reusing the stored vectors with no new embedding. On 30 real questions the top 10 matched the old in-memory scan every time; search takes about 57 ms instead of 6. Migration 035 keeps the old column for rollback, and a later migration drops it. Live use is not measured. See [journal 146](journey/146-mail-recall-pgvector.md).

# Procedures replace one-item lessons — live in `385e0d7`, 1 November 2026

An offline comparison over 14 days found one-item lessons were clearly useful 1 time in 33, against 8 in 11 for procedures written by reading across days, while quoted facts were far better supported than inferred ones (one judge, simulated). The owner chose to replace the lessons. Prompt `learner-v5` saves facts only, and `procedures-v1` reads two weeks at a time and revises one procedure per kind of work. No migration. The first two nights completed: 16 facts and 9 procedures active, $2.07 reported. On 3 November procedures were allowed 2,000 characters and fact word checks became flags, not yet released. See [procedures](learning.md#procedures) and [journal 130](journey/130-nightly-learner.md#procedures-replace-one-item-lessons--2026-11-01).

# Baked coding box image — configuration live, not yet measured, 1 November 2026

The owner chose a baked machine image over a stopped spare box to shorten coding box boots. A weekly Image Builder pipeline bakes Docker and the pinned worker image into Amazon Linux 2023, and the boot script skips what is already present. The owner applied the stacks, so coding boxes are set to launch from it; none had been created when last read, so no timing is measured. See [journal 144](journey/144-baked-box-image.md) and [the rollout](../deploy/boxes/README.md#baked-coding-image).

# Recall over conversations and memories — live in `48d22d1`, 1 November 2026

Chief gets `memory_recall`, which searches past messages and memories by meaning and keyword with pgvector in the existing Postgres. Nothing is added to the prompt unless Chief calls it. Released through the operator rollout, which replaced the Postgres image. A first operator-written evaluation favours keeping it: meaning search found 34 of 43 reworded questions. Those questions were written to avoid the message's words, so today's search, which needs every word, finding none is close to guaranteed. It also found a fusion fault, fixed in `40e9a6f`. Precision and whether Chief calls the tool well are not measured. See [recall](recall.md) and [journal 143](journey/143-recall-with-pgvector.md).

# Learner refusals and prompt budget — proposed, 1 November 2026

The first night of saving more kept 6 items and refused 5 facts, 3 of them wrongly. The negation check now refuses only an added negation, refused proposals get one more turn, and learned facts and lessons each have half the prompt budget. Two wrong lessons were retired and three facts added in production, approved by the owner. Next: RAG over conversations and learned memories with pgvector. Branch `fix/learner-refusals-budget`. See [journal 130](journey/130-nightly-learner.md#first-night-under-the-new-rules-and-pruning--2026-11-01).

# The learner looks further back — live in `ffca692`, 1 November 2026

Only 55 of 183 conversation turns were within the learner's 14-day limit, and its one `learner-v3` run lost 5 of 6 facts to checks since relaxed. Prompt `learner-v4` reviews up to 90 days back, oldest first, in batches of 10 kept as they finish, and mines `learner-v3`'s items again. See [learning](learning.md) and [journal 130](journey/130-nightly-learner.md#looking-further-back--2026-11-01).

# The learner saves more — live in `c54ddcb`, 1 November 2026

The owner wants memory to accumulate and will prune it later. Prompt `learner-v3` errs toward saving, a reworded fact is flagged rather than refused (it still needs the owner's quoted words and one shared word; an added number, negation, address or payment word is a warning flag), procedures run to 2,000 characters, learned items get 30,000 characters of the prompt (live 5 November), and items reviewed under earlier prompts are mined again once. Pruning goes through a coding session for now. See [learning](learning.md#host-checks) and [journal 130](journey/130-nightly-learner.md#saving-more--2026-11-01).

# A private record of what the learner decides — live in `ea9943c`, 31 October 2026

Two nights of learning from turns reviewed 55 turns, saved nothing and refused one proposal a night, and those proposals could not be read: the learner kept only counts. Each run now records its input, model calls, every proposal with the host's verdict, and the final outcome of each item, privately in `events`. Behaviour is unchanged and writes stay on. See [learning](learning.md#telemetry-and-the-private-record) and [journal 130](journey/130-nightly-learner.md#no-record-of-what-the-learner-decided--2026-10-31).

# Faster box startup and CI — live since `9973a81`, 31 October 2026

Boxes start launching as soon as they are requested, and report how long each boot stage takes. CI test shards are balanced by recorded time; three runs on the final weights took 180–183 s, against 211–287 s across the last 13 runs on main.

- **Next:** after the next coding job, read `kite run logs:cloudwatch -- boot --since 24h`. Those timings decide whether a baked machine image is worth building.
- **CI:** test files run four at a time, by the owner's decision. Record any SIGSEGV in a test job in [journal 141](journey/141-parallel-test-files.md) rather than only rerunning it.

See [journal 137](journey/137-box-startup-time.md) and [journal 138](journey/138-faster-ci-checks.md).

# Monitors and Telegram alerts — live in `b2fece4`, 31 October 2026

Issue #323. agentwatch watches six metrics (daily cost, model errors, tool errors, slow model calls, redirected answers, judged answers) with limits set from two months of history. A rate fires only when its 95% Wilson bound clears the limit, and a firing monitor resolves only after an hour of staying good. The gateway delivers alerts to the owner on Telegram. Pending: the first real alert, replaying the limits over the history, and the parcel tool failures the history showed (`parcel_list` failed 48 of 50 calls). See [tracing](tracing.md#monitors-and-alerts) and [journal 136](journey/136-monitors-and-alerts.md).

# A judge and Jev's redirect question — live, 31 October 2026

Issue #323. Each conversation turn is now judged by `answer_ok` in agentwatch (`openai/gpt-6.1-sol`, at most 20 calls a day, about $0.002 each on a short turn). Each follow-up message is also checked by Jev for pushback on the last reply, for about $0.00003, in the effort decision's request. agentwatch's key can reach only OpenRouter, by a server policy its API cannot change. Pending: whether either agrees with the owner, and tuning Jev's 0.5 threshold from recorded probabilities. See [journal 135](journey/135-jev-redirect-and-judge.md).

# agentwatch on the host — live since `6e90db7`, 29 October 2026

Issue #323. Chief now exports every turn's trace to an agentwatch service on its own host, including message content. The content covers the owner's message, the prompts and replies, and tool arguments and results, with credentials scrubbed. Traces are kept 90 days and can be viewed through an SSH tunnel at `localhost:14318` ([lightsail](lightsail.md#traces-agentwatch)). `user_redirected` scores and LLM judges now have real traces to work on. A judge has not been switched on; that is a paid model the owner chooses.

A read-only measurement of the redirect rules on 142 real follow-ups found 8 of 8 flags correct, but only about half of the real redirects caught. Pending:

- the first real traces;
- ~~a backfill of history from Postgres~~ done: 313 runs from 6 September are in agentwatch with content (journal 134);
- a possible Jev redirect question (paid, needs approval).

See [journal 134](journey/134-agentwatch-on-the-host.md).

# Releases pull the CI-built image — live since `b431444`, 29 October 2026

`checks` builds the gateway image on main and publishes it with a provenance attestation. `release` verifies the attestation and sends the digest, and the host pulls that exact image instead of building it. The release step fell to 51 s, from 248–420 s (median 333 s) for host builds after #352.

- The image build transpiles with esbuild; CI's `typecheck` gates every release.
  > **Update, 12 November 2026 ([journal 168](journey/168-kite-builds-typescript.md#build-switch-12-november-2026)):** the image build now transpiles with `kite build`, through `kite run build`.
- A manual release can still build on the host: `gh workflow run deploy.yml --ref main -f host_build=true`.
- Local sessions reach the host with `ssh chief-prod`, an operator key on the owner's Mac.

See [journal 132](journey/132-ci-built-gateway-image.md).

# Implicit redirect feedback — live in `bc4c5c0`, 29 October 2026

Issue #323 phase 4, reworked because the owner will not rate answers. With trace export on, the owner's next message after a turn ("try again", "do something else", a correction, or the same request rephrased) becomes a `user_redirected` score on that turn's trace in agentwatch; any other reply scores false. It uses text patterns only, with no model call, and only fixed labels leave the process. Production sets no endpoint, so it is off there. agentwatch can also run LLM judges on sampled traces, but Chief's spans carry no message content. Pending: measure how often the rules fire on real messages (owner approval), and decide on production export and any content export. See [tracing](tracing.md#implicit-feedback) and [journal 133](journey/133-implicit-redirect-feedback.md).

# Learning from conversation turns — live since `b6e1071`, 29 October 2026

The learner's first night (03:32 SGT, 29 October) reviewed 7 tasks and skipped all of them: six routine occurrences and one cancelled task were the only finished work in 14 days, because most owner requests are ordinary turns without a tracked task. The owner chose to also learn from those turns: up to 30 a night, labelled success when answered and not corrected in the next message within six hours, and pitfall when the owner corrected it, with the correction kept as the owner's quotable words. Prompt `learner-v2`, no migration; merged as `260c94c`, live since `b6e1071` (now `845595e`). Pending: the first run with turns, 03:30 Singapore on 30 October. See [learning](learning.md#conversation-turns) and [journal 130](journey/130-nightly-learner.md#first-night-and-conversation-turns--2026-10-29).

# OpenTelemetry trace export — live in `7ba6831`, 28 October 2026 (UTC)

Issue #323 phase 1, Chief's half. With `OTEL_EXPORTER_OTLP_ENDPOINT` set, Chief sends each run, model call and tool call as an OTLP span following the GenAI semantic conventions: metadata only, never awaited by a turn, dropped if the collector is down. The receiving side is [agentwatch](https://github.com/akhilvuputuri/agentwatch), a separate local trace viewer. Production sets no endpoint, so export is off there. Released in `7ba6831` (PR 347) with startup health passing. Pending: a decision on where a collector runs for production data. See [tracing](tracing.md) and [journal 131](journey/131-otel-trace-export.md).

# Nightly learner — live in `d7df9aa`, 28 October 2026

Phase 2 of issue #326, on phase 1 (live in `e6f75f7`); released in `d7df9aa` (PR #340). Once a night from 03:30 Singapore, Chief labels the owner's work tasks that finished at least a day ago (success, pitfall or skipped), shows the labelled evidence to one bounded `standard`-tier run with four learning tools only, checks every proposal on the host (a fact must quote the owner's own words; a lesson must match its tasks' labels) and applies the accepted items after the review, with provenance and trust tags. It waits while the owner is active and applies nothing if interrupted. `LEARNING` in `config/runtime.json` switches it off. Forwarded messages are now marked as someone else's words and never parsed as commands. Pending: the first night's run and what it learns. See [learning](learning.md#phase-2-the-nightly-learner) and [journal 130](journey/130-nightly-learner.md).

# Revisioned memory for learning from work — live in `e6f75f7`, 28 October 2026

Phase 1 of issue #326. Memories become immutable revisions with provenance (run, task and learner IDs), trust tags for anything learned from untrusted content, and threat flags that flag but never block. Each owner turn records which revisions it had in context. Learned items can be rolled back in bulk by learner run, time window, source or kind, and the rollback is itself a revision. `memories` stays as the projection that job analysis, job alignment and older images read, and the gateway imports existing rows with unknown provenance at startup. The cached prefix is unchanged until something is learned. No learner yet. Released through the operator rollout of migration 010 on 28 October; the 7 existing memories were imported with unknown provenance. Pending: compare cached tokens on the next owner turns. See [learning from completed work](learning.md) and [journal 129](journey/129-revisioned-memory.md).

# Kite replaces npm — live in `0a78485`, worker images in review, 28 October 2026

Issue #330. npm is replaced everywhere by [Kite](https://github.com/akhilvuputuri/kite), a Rust package manager. It installs, resolves and runs scripts with npm-identical results: the same `node_modules`, `package-lock.json` and `package.json`, checked against npm 10.9.9 on Linux x64, Linux arm64 and macOS.

`tools/kite.json` pins the release (0.1.3) and its SHA-256, and `tools/install-kite.mjs` installs it with only Node. CI, every Dockerfile and the coding runtimes use it, and npm is removed from runners and images.

> **Update, 12 November 2026 ([journal 168](journey/168-kite-builds-typescript.md)):** the pin is now Kite 0.2.0.

- **Release:** the cut-over (`5dd4639`, #339) merged, but its release failed on the host. The host's Docker uses the containerd image store, where Kite 0.1.2 could not reuse its store across build steps. Kite 0.1.3 fixed this, and `0a78485` (#343) released with host health confirmed. The same release deployed #341 and #342.
- **This change:** pins worker images rebuilt from `0a78485` with Kite 0.1.3. Until it is released, new coding jobs start on the old npm images. Their checks are expected to fail against main, because main's scripts call `kite` and those images lack it. This follows from the code; no job has been run to confirm it.
- **Not yet done:** no coding job has run on the new images. The first real job will be their acceptance.
- **Host build:** Kite's clean `kite ci --omit=dev` made releases about a minute slower than npm. The Dockerfiles now prune with `kite install --omit=dev`, which a host-like runner measured within about 2 s of npm (journal 128).
- **Next:** measure the release time with this change, and the install time in a real coding job.

See [journal 128](journey/128-kite-replaces-npm.md).

# Closing the dependency hardening — live in `da2a5ff`, 27 October 2026

The last #329 items:

- An Upgrade request answered over plain HTTP (to `/healthz`, a missing route or a malformed URL) no longer leaves its socket open, and shutdown destroys WebSockets that ignore the closing handshake after 1 s.
- One shared bounded body reader replaces five copies, and more failure paths release their bodies.
- CI terminates idle and in-transaction Postgres sessions against PostgreSQL 17.
- A test fails if Node regresses to the corrupt-gzip hang.
- `@fastify/websocket` is bumped to 11.3.4.
- Pool timeouts stay unset, as journal 125 decided.

Released in `da2a5ff` at 16:35 UTC, with no warn or error lines; #329 is closed. Its first production stop, through the new socket cleanup, completed in 162 ms. See [journal 127](journey/127-closing-dependency-hardening.md).

# Fetch hygiene and Node 22.23.4 — live in `9ab96c2` (Pi image in `c4ba246`), 27 October 2026

On Node 22.22, reading a response with a corrupt gzip body hung forever, even under an abort signal; Node 22.23.4 (undici 6.29.1) rejects it in about 140 ms. CI, the release workflow, the host-built gateway and browser images and the Pi images now pin 22.23.4; the host reused a cached floating base, so pinning forces the pull. `gateway.started` now logs `nodeVersion`. Released in `9ab96c2`, whose `gateway.started` logged `v22.23.4`. The Pi image was republished on 22.23.4 and re-pinned in `c4ba246`, live since 15:51 UTC; no coding job has run on it yet. Fetch failures now log the real cause code, unread error bodies are cancelled, and the Singapore client limits bodies while decoding. See [journal 126](journey/126-fetch-hygiene-and-node.md) and issue #329.

# Postgres connection drops and shutdown — live in `211b2a2`, 27 October 2026

A Postgres session ending (restart, failover, terminated backend) made the gateway exit, because neither the pool nor a client inside a transaction had an `error` listener. Both now log and recover; a broken client is discarded. Shutdown now stops intake, waits for running Telegram handlers, then closes HTTP and the database within an 8 s deadline, and reports what was left. Reproduced and verified on a local Postgres 16. Released in `211b2a2`; its first production stop logged `gateway.stopped` in 160 ms. See [journal 125](journey/125-db-drops-and-shutdown.md) and issue #329.

# Caddy root redirect — merged in `cd45085`, host install pending, 27 October 2026

The site root returned an empty `200` instead of redirecting to the Mini App, because `redir /miniapp/ 302` parses `/miniapp/` as a path matcher. That empty response also skipped the security headers and leaked `Server: Caddy`. Both Caddyfiles now use `redir * /miniapp/ 302`, tested on Caddy 2.6.2. Caddy is a host service, so the live host needs the one-line operator install in [journal 124](journey/124-caddy-root-redirect.md).

# Faster checks — live in `8ea6263`, 27 October 2026

Tests restore each PGlite database from a migrated snapshot instead of booting Postgres and replaying every migration, and a close hook stops `node:test` from keeping closed databases in memory. `checks` runs as parallel jobs, with six test shards behind one `test` job. The first GitHub run, with test files four at a time in three shards, took 4 min 20 s instead of about 26 minutes, but one test process crashed with SIGSEGV. The owner chose serial test files within each runner, the process model `main` ran green; serial runs took 3 min 33 s and 4 min 38 s on GitHub, and all test files take 1,211 s instead of 1,767 s locally. Released in `8ea6263`; merge to production took about 11 minutes. [Journal 123](journey/123-faster-checks.md).

# Email memory MVP — live in `d98f912`, 25 October 2026

The email agent has `gmail_recall`: an in-memory meaning index over the primary mailbox's Primary mail, built with OpenRouter embeddings after each start, for emails the owner half-remembers by content. Live with a 30-day window in `d98f912` (PR 320); the follow-up widens it to 12 months. The operator-run retrieval eval decides whether it stays. See [mail recall](mail-recall.md) and [journal 120](journey/120-email-memory-mvp.md).

# Fewer coding notices — live in `3130950`, 23 October 2026

Coding progress now goes into one Telegram status message per job, edited in place, instead of a new message per milestone; questions, approval cards, failures and outcomes still arrive as their own messages. Progress that would start a new message is held during quiet hours (`CODING_QUIET_HOURS`, default 23:00–08:00 Singapore). Cancellations within 15 seconds are sent as one summary. On a rebase the host now logs whether the rebased candidate is byte-identical to the reviewed one; reusing the review is not enabled (it needs a worker image change and an owner decision). [Journal 115](journey/115-fewer-coding-notices.md), [design](coding.md).

# No more double replies — live in `7084064`, 23 October 2026

On 23 October Chief sent the same clarifying question twice: Opus wrote its reply both as text and in `finish_turn`, and the host sent the text as a progress message before delivering the answer. Text that a `finish_turn` reply in the same step already contains is no longer sent as progress; narration and differing text still are. Once in 14 days so far. [Journal 119](journey/119-double-reply.md), [Telegram views](telegram-views.md).

# Tolerant agent reports and partial results — live in `a39f8eb`, 23 October 2026

Web and research children no longer burn their few calls on report rejections caused by formatting. Short IDs are accepted when they appear as a whole token inside a value the child actually saw. Research quotes match after whitespace, quote-mark and dash normalisation. A match may not start or end inside a word or number. `...` marks omitted words: a short span comes back whole, so an omitted "not" stays visible. A longer span may not hide a negating or limiting word, and a span over 600 characters is refused. A rejection names every failing item and its fix at once. A child is warned one call before its last, and on its last call only its report tool is offered and dispatched. A rejected or late report is returned as `partial`, with failing support removed and the affected items marked `unsupported`. Job-alignment and media quotes stay exact. The first independent review requested changes and two delta reviews approved; the final nits are fixed and await only the coordinator's check. [Journal 116](journey/116-tolerant-agent-reports.md), [agents](agents.md#report-checks). Follow-up after release: a shorter span hiding a qualifier no longer blocks a clean occurrence elsewhere, and an incomplete child returns its latest 12 calls, not its first.

# Coding cancel correctness — live in `79933ce`, 23 October 2026

Duplicate-key errors from the coding worker slot no longer surface as an unrelated work-task conflict: each index maps to its own code and message, and a turn stops repeating an identical refused call after two refusals even when reads succeed in between. `coding_cancel` refuses with the reason and next step when the job did not change (for example a published PR the owner must close on GitHub). Resuming or replying to a coding job idle for more than 24 hours requires `confirmStale`, set only when the owner explicitly asked to resume that job; the host's one automatic transient retry is unaffected. [Journal 114](journey/114-coding-cancel-correctness.md), [design](coding.md).

# Open loops that last and memory offers — live in `fdb88c7`, 23 October 2026

Expired monitoring cards now stay in open loops until one day after their end date (seven days when undated, never more than 30), with cards near their date marked due and listed first; a confirmed or delivered later card with the same title and no earlier end replaces an older one. Chief's own clarifying questions that the owner has not answered within three days appear as short excerpts until a later owner message in that thread is handled. The coordinator instructions add one line: offer to remember a stated durable preference and call `memory_set` only after the owner agrees. No proactive nudge is sent when a date arrives; that needs owner approval. [Journal 117](journey/117-open-loops-and-memory-offers.md).

# Telemetry gaps — live in `fac557b`, 23 October 2026

The CloudWatch `models` query showed no token sums because its `stats` aliases reused the summed field names, which Logs Insights drops; the fields were on every line. Renamed aliases return them. Successful model calls now log a fixed finish reason, cache-write tokens and a provider slug (Opus's four-word provider label was dropped before); failed calls carry the model; `context.selected` logs the older history admitted and the other size fields. New `finishes` and `context` queries. [Journal 118](journey/118-telemetry-gaps.md), [operational logs](operational-logs.md).

# Bigger context and cached fixed state — live in `9fc5ecc`, 21 October 2026

After the fixed tool list, ordinary Opus turns hit the 120k-character compaction threshold: older history was dropped mid-turn and results were excerpted. Compaction now starts at about 1.08M characters (about 300k tokens, the owner's choice). The 11k of runtime state that never changes (agent and skill catalogues, domain guidance, availability) moves into the cached opening system message. See [journal 113](journey/113-bigger-context-and-cached-state.md).

# A box view in coding_status — tested, 21 October 2026

When a coding attempt runs in an EC2 box, `coding_status` for that job now includes a short `box` view: its lifecycle phase (requested, booting, ready, busy, terminating, terminated, held), when it launched, when it last reported and, once it is terminated, why it ended. It reads the existing `boxes` and `box_events` tables with one owner-scoped SELECT and no schema change; all eleven stored states map into the seven. Jobs on older `chief-coding:` sandboxes, malformed ids and missing rows show no box view, and the list call is unchanged. The view is built in `src/coding/box-sandbox.ts` and attached in the coding controller's detail query. Next: independent review and release, then one real boxed job read back in production. [Journal 112](journey/112-coding-status-box-view.md), [design](boxes.md#phase-4c-owner-view-and-steering).

# US AQI next to PSI — live in `eb03a02`, 21 October 2026

aqicn.org's Singapore readings are NEA's hourly PM2.5 on the US EPA scale. Merlion's `sg_air` now computes the same figure (on 21 October: four regions exact, the West within 1), so haze answers can give PSI and the aqicn-style number side by side with no new data source or key. [Journal 111](journey/111-us-aqi-from-nea.md).

# Plain rain replies — live in `0c54f89`, 21 October 2026

Merlion's rain answers read like a radar printout. They now answer in one to three plain sentences, with no speeds, percentages or frame times unless asked, and without adding forecasts or alerts. The picture caption is one line. In an offline replay, replies fell from 567–887 to about 110–270 characters, with no numbers. Next: owner acceptance. [Journal 109](journey/109-plain-rain-replies.md).

# Keep in-turn reasoning for Opus caching — in review, 20 October 2026

For Anthropic models, earlier steps of a turn now keep their reasoning, so each call extends the previous one exactly. In a synthetic Opus loop, cached reads grew with the turn (12.8k → 13.2k) instead of stopping at the owner's message. Writes per call stayed small instead of growing. See [journal 108](journey/108-keep-in-turn-reasoning.md).

# Merlion rain radar and pictures — live (radar in `adbba7b`, pictures in `8673bd5`), 20 October 2026

`sg_rain` reads NEA rain radar over up to 6 hours for a shared Telegram pin, a typed place or a region. It reports rain now, history at the location, movement and a rough outlook, and can send a radar map or a looping animation after the reply. Chief accepts Telegram location messages. Released without a migration. Next: owner acceptance in Telegram, checked against myENV. [Journal 105](journey/105-rain-radar.md), [journal 106](journey/106-radar-pictures.md), [design](singapore-open-data.md#rain-radar).

# Stable tools and steadier effort for caching — in review, 20 October 2026

Jev's tool picks changed the tool list between messages and once mid-turn, and an effort raise mid-turn invalidated cached messages. The coordinator is now offered every available tool domain on every call, with no Jev tool pick; that is 54 tools, about 11k tokens, cheap once cached. Reasoning effort is raised mid-turn only after a failed step or an owner follow-up. See [journal 107](journey/107-stable-tools-and-effort.md).

# IBKR order drafts — live in `ac94d23`, 21 October 2026

Chief can draft IBKR orders that the owner reviews and submits in an IBKR app; it cannot place, change or cancel an order. Drafts are US shares only, at most USD 100 each, and only in IBKR's review-and-approve mode; Chief refuses IBKR's direct-order scope. A separate brokerage agent also answers read-only IBKR lookups. No migration or Compose change. Chief's IBKR grant ended (sync failed `not_connected` at 02:27 SGT on 21 October), likely because of the probe's second consent; an absolute grant lifetime is the alternative. Next: the owner reconnects with order-draft access, then drafts and removes a test order. [Journal 110](journey/110-ibkr-order-drafts.md#release-closure--2026-10-21), [design](ibkr-portfolio.md#order-drafts).

# Opus cache misses in production — in review, 20 October 2026

The first production turns on Opus 5.5 cost $0.05–0.09 per call when the cache was read, and $0.13–0.23 when it missed. Misses followed a mid-turn tool load and, in one turn, a change of reasoning effort with older history shifting. The hypothesis is that removing the previous step's reasoning left no stable cache entry to fall back on. Anthropic requests now also mark the opening system message and the owner's current message, and older history leaves the prompt at most once per turn. Each turn also records the size of every runtime-state key, to guide trimming the 13–17k of runtime state. See [journal 104](journey/104-opus-cache-misses-in-production.md).

# Reply style for any model — live as v0.3.91, 20 October 2026

On Argon, median replies were 844 characters, and 7 of 10 replies leaked internal names or IDs. Chief's reply instructions now ask for the answer first and short replies for simple requests. A host filter turns Chief's operation and field names into plain words and shortens long IDs in model-written answers, progress and voice replies; code, links and slash-command IDs are left untouched. See [journal 102](journey/102-reply-style-for-any-model.md).

# Lean coordinator prompt — live as v0.3.90, 20 October 2026

The fixed coordinator prompt had outgrown the 48k soft budget, so older conversation was never sent: 142 of 151 foreground calls were over budget. Coding tools now form their own domain. The canvas, jobs and work guidance arrives only with those tools. Older history keeps a 6,000-character floor, and the over-budget event fires once per turn with its reason. Instructions drop from 11.1k to 8.4k characters when those domains are not loaded, and `work` turns that do not need coding lose a further 4.2k of coding schemas. See [journal 101](journey/101-lean-coordinator-prompt.md).

# Opus 5.5 main model and prompt caching — live as v0.3.89, 19 October 2026

The main model and the `standard` agent tier move from Gemini 4 Argon to Claude Opus 5.5. The owner approved raising the price ceilings to $4/$20 in the reviewed model policy. Synthetic probes showed why caching stopped: Argon's implicit cache missed whenever the request tail changed, and Chief adds the current time to every call. Anthropic models cache only when the request is marked, and a Chief-shaped tool-loop probe confirmed that two markers also cache the growing in-turn history. Requests now carry provider-specific markers. See [journal 100](journey/100-opus-main-model-and-caching.md).

# Singapore plugin — keys live as of `7f83158`, Merlion in v0.3.92, 20 October 2026

Phase 1 of issues [271](https://github.com/akhilvuputuri/chief-agent/issues/271) (data.gov.sg) and [270](https://github.com/akhilvuputuri/chief-agent/issues/270) (LTA DataMall). It adds read-only `sg_` and `lta_` tools in `src/singapore/` and the `singapore` plugin.

- `singapore` agent: weather, air quality, alerts, carparks, cameras, holidays and hawker closures.
- `transport` agent: bus arrivals, MRT status and traffic.
- No migration. The picker eval passed.

Code released as `becf234` (#277). Both keys went live through the reviewed operator rollout of `7f83158` (#282): RELEASE, health and key presence were verified, and live bus arrival, MRT, weather and PSI calls passed inside production. The two agents are being merged into one, **Merlion** (`merlion`), in the v0.3.92 records PR. Next: owner Telegram acceptance (a weather or haze question, a carpark, a bus arrival at a saved stop, MRT status). [Design](singapore-open-data.md), [catalogue](singapore-open-data-catalogue.md), [DataMall catalogue](lta-datamall-catalogue.md), journals [99](journey/99-singapore-open-data.md) and [103](journey/103-singapore-plugin.md).

# Monthly subscription summary — live as v0.3.88, 19 October 2026

Issue 132 S7. One opt-in Telegram message a month (`subscription_summary_set`, default the 1st at 09:00 Singapore), built from saved records with no model call. It covers per-currency monthly equivalents, the previous month's recorded changes (new, ended or back, price changes with the price they replaced) and the next 30 days. `subscription_summary` previews it. No migration. [PR 261](https://github.com/akhilvuputuri/chief-agent/pull/261) deployed as `293bb0d` with exact receipt and startup health. Next: owner acceptance (turn it on, preview it, check the first delivered message). [Journal 98](journey/98-monthly-subscription-summary.md), [design](subscriptions.md#monthly-summary).

# Coding transient retry — released, 19 October 2026

The host now re-queues a paused coding job once, with a notice to the owner, when the pause came from a stopped sandbox, a lost heartbeat or a provider 429 or 5xx. A job that pauses again waits for the owner. The owner approved this exception on 17 October 2026. PR 257 deployed in `c1d556b`; live acceptance pending. See [journal 96](journey/96-coding-transient-retry.md).

# Price-change alerts — live as v0.3.84, 19 October 2026

Issue 132 price-change milestone.

- **Announced prices.** A stated future price (`pendingAmount`, `pendingCurrency`, `pendingEffectiveDate`) is shown before its date, with a notice 3 days ahead even when reminders are off. From the date it is used everywhere and recorded with the next update.
- **Invoice price checks.** Every invoice match is compared with the one tracked item it belongs to. A background pass sends one Telegram alert when the invoice doesn't show the saved price; the tracker is never changed by it.
- **Setting.** `priceAlerts` per item, on by default.

No migration. [PR 258](https://github.com/akhilvuputuri/chief-agent/pull/258) merged as `18662ba` and first deployed with `c1d556b` on 18 October 20:02 UTC, after the box migration was staged; exact receipt and startup verified. Owner acceptance pending. [Journal 97](journey/97-price-change-alerts.md), [design](subscriptions.md#price-change-alerts).

# Live to-do reminders — released, 18 October 2026

Reminder text is fixed at creation, while briefings list the owner's live open to-dos at send time. Briefings now lead with their own text and list open tasks inline, and `schedule_create` and the daily agent steer reminders to review the to-do list to briefings; single actions and checklists kept in a note stay reminders. PR 252 deployed as `3b93fa7`; live acceptance pending. See [journal 95](journey/95-live-todo-reminders.md).

# Open loops in context — released, 18 October 2026

Coding requirements and monitoring cards now stay valid for 24 hours instead of 15 minutes, and each turn's context lists coding jobs and expired cards that wait on the owner, so Chief covers them in status answers and avoids duplicate jobs. PR 251 deployed as `11d13c6`; live acceptance pending. See [journal 94](journey/94-open-loops-context.md).

# Invoices linked to the subscription tracker — live as v0.3.83, 19 October 2026

Issue 132 next milestone. A new `core/bills` agent gathers an exact invoice collection and then, when the owner asked for it, updates the subscription tracker from the matched invoices. `subscription_invoices` lists matched invoices with their recorded clues. `subscription_record` can cite one invoice; the host checks the amount and invoice date against that PDF's recorded clues, refuses issuer, plan, account and older-invoice mismatches, marks those fields invoice-sourced and reports price changes. Gathering, subscriptions and bills share the core `invoice-gathering`, `subscription-ledger` and `invoice-ledger` skills. No migration. [PR 253](https://github.com/akhilvuputuri/chief-agent/pull/253) deployed as `1733d48` with exact receipt and startup health. Next: owner acceptance (gather one month's invoice for a tracked subscription and ask Chief to update the tracker). [Journal 93](journey/93-invoice-backed-tracker.md), [design](subscriptions.md#invoice-backed-fields).

# Uncertain coding write lock — released, 18 October 2026

A refused `coding_reply` on 16 October was recorded as uncertain and blocked every owner write until an operator settled it on 18 October; no uncertain calls remain. PR 249 (deployed `9437d86`, part of v0.3.83; live acceptance pending) settles provably empty coding calls automatically, classifies pre-write coding refusals as validation errors and stops a turn from retrying a blocked write. See [journal 92](journey/92-uncertain-coding-write-lock.md).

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

[Design](boxes.md), [journal 91](journey/91-boxed-subagents.md), [release records](releases.md).

# Reasoning effort chosen per message — 17 October 2026

v0.3.82 (PR 246, deployed as `be3647e`) lets Jev pick the main model's reasoning effort for each foreground message and raise it mid-turn; every decision is logged as `effort.decided`. Next: after a week, report the effort distribution, escalation rate, Jev latency and reasoning tokens per effort, then tune `config/reasoning-effort.json`. [Journal 90](journey/90-jev-reasoning-effort.md).

# Owner "continue" for parked coding PRs — live as v0.3.81, 17 October 2026

When an owner-merge coding PR stops for owner attention (manual review or Keep open), the owner can now tell Chief to continue: `coding_resume` returns the PR to the automatic checks, rebase and Merge card, and holds that still apply (protected files, exhausted allocation, two rebases) come back with their reason. Released as v0.3.81 (`9fae411`). [Journal 87](journey/87-pi-owner-merge-feedback.md#owner-continue-for-parked-prs--17-october-2026).

# Automatic rebases for owner-merge jobs — live as v0.3.80, 17 October 2026

When main moves before a coding PR is merged, Chief now rebases on its own: it re-implements the approved plan on current main, re-runs checks and Argon review, updates the same PR and returns to the Merge card, with the plan approval carried over (owner decision). Chief's coding tool text now matches the workflow, and a no-op revise/resume no longer stops the turn. Released as v0.3.80 (`69805d7`). [Journal 87](journey/87-pi-owner-merge-feedback.md#resume-moved-main-and-chiefs-guidance--1617-october-2026).

# Coding feedback rounds fixed — in review, 16 October 2026

The first live owner-merge job paused after a spurious feedback round: Devin's "No Issues Found" summary was treated as feedback, and the round ran out of leftover time before the Argon re-review. Candidate v0.3.79 ignores Devin summary bodies (all-clear verdicts and unposted-flag notes; its inline findings still count), gives each feedback round a fresh 40-minute window (owner decision; totals stay shared, three rounds max), and closes stage 1's two review follow-ups. [Journal 87](journey/87-pi-owner-merge-feedback.md#first-live-owner-merge-job--1516-october-2026).

# Agentic coding subagent stage 1 — in review, 15 October 2026

Stage 1 of the [agentic coding design](coding-subagent.md): the coding agent commits its own work, and after the Argon review the sandbox pushes its branch and opens the draft PR with a just-in-time, single-repository token from a separate minimal App; Chief verifies the PR is exactly the reviewed artifact. Dormant until the owner installs the `chief-coding-agent` App and a worker built from this release is pinned. [Journal 89](journey/89-agentic-coding-subagent.md).

# Agentic coding subagent — proposed, 15 October 2026

The owner wants the coding agent to commit, push, run its Argon review, mark its PR ready, handle Devin comments and report to Chief, who asks the owner before merging and releasing. [Design](coding-subagent.md) and [journal 89](journey/89-agentic-coding-subagent.md) stage it: per-job single-repository GitHub token and agent-owned commits, then the agent-owned PR loop with session resume instead of idle sandboxes, then a chat "okay" for merge. Plan approval stays. `main` is now protected by a ruleset (pull request, `test` check, no force pushes or deletion).

# Shadow decisions measure Jev's accuracy — 15 October 2026

v0.3.77 (PR 234, deployed in `1ec8c4d`) keeps Jev's own routing pick on every shadowed turn and gives shadow mode its own switch, `SHADOW_DECISIONS`. The two-week review found the tool picker adding about 0.6 s per reply with little use, and routing accuracy unmeasurable until now. Next: confirm the first `version: 2` records, backfill the 38 earlier turns privately once the owner allows database access, then trial `TOOL_PICKER=off`. Superseded on 20 October: `TOOL_PICKER=all` offers a fixed tool list for caching ([journal 107](journey/107-stable-tools-and-effort.md)). [Journal 88](journey/88-shadow-accuracy.md).

# Pi owner-confirmed merge enablement — 15 October 2026

v0.3.75 (PR 233) shipped the owner-merge loop and Coding-topic routing. The verified worker with the feedback entry is published; candidate v0.3.76 pins it and enables `prWorkflow` for new Pi jobs. Next: review, release, then a live job showing Devin feedback handled and a merge only after the owner's tap. [Journal 87](journey/87-pi-owner-merge-feedback.md).

# Pi owner-confirmed merge and Coding routing — in review, 15 October 2026

Candidate v0.3.75 carries the squad's PR feedback loop to Pi: ready for Devin, bounded untrusted-feedback repair rounds with fresh checks and independent review, then a Merge / Keep open card bound to the exact head; Chief merges only on the owner's tap after re-verifying every gate. All coding messages now go to the Coding topic. The loop stays disabled until a worker image with the feedback entry is published and pinned with `prWorkflow` enabled. [Journal 87](journey/87-pi-owner-merge-feedback.md).

# Argon coding reviewer candidate — 15 October 2026

v0.3.72 (outage-aware routing; Gemini 4 Argon as main/standard model) and the v0.3.73 context-window host are released and healthy. Worker 0.1.5 is published and verified. Candidate v0.3.74 pins it and moves the coding reviewer to Argon. Remaining: review, CI, release, an owner canary showing an Argon review verdict, and observing the effective main model. [Journal 85](journey/85-provider-routing-stability.md).

# News bulletin learns from Reader saves — Chief released, Reader merged, 15 October 2026

Chief `f9daace` ([PR 228](https://github.com/akhilvuputuri/chief-agent/pull/228)) is deployed through the ordinary release: the exact-commit receipt and startup health pass, and production logs show steady heartbeats with no errors. The bulletin now offers five suggestions, each with a 📥 Save-to-Reader button, and votes are retired. Ranking learns from the owner's Reader library (including Safari saves) once Reader exposes it: [PageStash PR 46](https://github.com/akhilvuputuri/PageStash/pull/46) is merged as `505acf7` but awaits the manual Northflank deploy and a new app build. The owner then turns on **Share saved-article titles** for Chief's connection. Owner acceptance is pending. [Journal 86](journey/86-news-reader-saves.md).

# Provider routing stability and Gemini 4 Argon — 15 October 2026

The v0.3.71 canary paused when OpenRouter provider OpenInference stalled and disconnected mid-plan. Every provider-attributed coding pause in the prior 14 days came from small DeepSeek hosts selected by the forced `sort: "price"` routing. Candidate v0.3.72 removes that sort while keeping price ceilings, and, at the owner's direction, moves the main model and standard agent tier from GPT-6.1 Sol to Gemini 4 Argon (same $2/$10 per million ceiling). The coding reviewer stays on Sol until the worker passes Argon's real context window (Pi's catalog lacks Argon and would assume 32k). DeepSeek coding/planning and the Gemini 3.8 Flash fast tier are unchanged. Review, release, effective-model verification and a canary remain. [Journal 85](journey/85-provider-routing-stability.md).

# Pi worker 0.1.4 pin candidate — 14 October 2026

[PR222](https://github.com/akhilvuputuri/chief-agent/pull/222) is released as v0.3.70 at `ee2c3a13e87f12a14eee4d2d0250a368cb558d35` with exact release receipt, startup health and a separate production heartbeat. The published worker index `sha256:d8d28eb24ad20cb5481147c73ce2cd5f33c9ce62bcab0e076b51d8d99ffb0546` passed anonymous verification (194 compiled files match main, linux/amd64, non-root worker, Pi 1.1.0, root-owned native guard). Candidate v0.3.71 pins it for new Pi jobs. Remaining: exact review, CI, guarded release and one released-artifact canary with a passing pairing. Paused owner jobs stay unchanged. [Evidence](journey/83-pi-context-verification.md#v0370-release-worker-publication-and-pin-candidate--14-october-2026).

# Pi runtime lean release in progress — 14 October 2026

The owner chose to release [PR222](https://github.com/akhilvuputuri/chief-agent/pull/222) on existing evidence instead of completing the 24-attempt matrix. One status attempt each passed with OpenAI/Claude, Claude/OpenAI and DeepSeek/OpenAI. The interrupted Gemini rerun was diagnosed from its retained trace: one tool call per generation, 175 generations before the first edit, successful edits and checks, then repeated re-verification without a done report. No harness error was found, so no runtime change is made for it; Gemini is not recommended as coder. Remaining steps: exact-head independent review, merge/release with verified SHA and health, immutable worker image verification, a reviewed image-pin release, and one released-artifact canary with a passing pairing. No repeated-trial, completion-rate or paid recovery-benefit claim. Production remains v0.3.69/e4b71ad until release is verified. Paused owner jobs stay unchanged. [Evidence](journey/83-pi-context-verification.md#gemini-convergence-diagnosis-and-owner-selected-lean-release--14-october-2026).

# Shared a-stack workflow adopted — 14 October 2026

[PR 224](https://github.com/akhilvuputuri/chief-agent/pull/224) shipped at `7373ea8b0fb31865550fdb7c0a696c18c79cb5f3` (exact release receipt successful). [PR 226](https://github.com/akhilvuputuri/chief-agent/pull/226) moves the pin to `workflow--v0.1.1` (release pending), which adds Codex and `npx skills` installation and the stricter freshness, git-identity and supplied-context rules found in Chief's review. Chief pins the a-stack `workflow@a-stack` plugin. AGENTS.md carries the shared workflow block plus Chief's bindings, and the duplicated generic workflow text was removed from AGENTS.md, CLAUDE.md and the workflow docs. REVIEW.md stays complete for the sandboxed coding reviewers. This is documentation and configuration only. Plugin loading in authenticated and cloud Claude sessions remains unverified. See [journal 84](journey/84-shared-agent-workflow.md).

# Owner-requested verification checkpoint — 14 October 2026

Work is checkpointed at the owner's request. PR222 remains a draft, with no deployment: production is v0.3.69/e4b71ad. Product recovery source `38d62bb` and corrected control `7b25047` have independent approval, 1,175 local checks/build/format, hosted Linux/image checks and the passing actual worker-restart/recovery control. The paid matrix, immutable worker publication/activation and released-artifact canary remain incomplete.

The Gemini status rerun on `7b25047` was stopped by the operator at this checkpoint after 284 complete provider calls (eight compactions), USD 2.0119824 and no missing bills. It had not submitted a done report or reached checks/review/oracle; only the planning artifact was exported before stopping. No provider failure occurred, so this run does not establish paid recovery benefit. The interrupted result is retained separately from earlier failures. All temporary relays are removed with 404/original proxy hash verified, and no paid test is active. Existing owner jobs remain untouched.

Resume with bounded analysis of Gemini's prolonged implementation, then the remaining frozen comparisons/repetitions. Do not call the model-switching matrix complete or deploy from fixture success alone. A root-key shape probe is not evidence of tool rejection: the native Bash tool's timeout is optional. The earlier three paid status passes precede the terminal-recovery policy and retain their original revisions. [Evidence](journey/83-pi-context-verification.md). Superseded on 14 October by the lean release decision above; the remaining repetitions are not run.

# Bounded provider recovery candidate — 13 October 2026

The first status workload passed with OpenAI/Claude, Claude/OpenAI and DeepSeek/OpenAI. Gemini failed a terminal HTTP 504 after 101 completed generations; its two-file candidate did not reach checks/review. All results remain recorded. Earlier wave relays were removed and verified. The candidate now implements a narrowly bounded independently reviewed recovery policy: one new generation only after a trusted terminal HTTP failure, fresh worker/host admissions, unchanged scope/budgets and no tool replay, paused-job resumption or unknown-transport retry. This changes the intentional stop policy; observed 504s do not prove retry success. The retained native-SDK red regression now passes with the candidate; focused native build/compaction and host/API tests plus the full fixture workflow pass. All 1,175 local checks/build/format and exact Astra implementation review pass. The retained first Linux control failed at the pre-resume assertion boundary. Corrected 7b25047 is independently approved and passed hosted CI plus the actual Linux recovery/restart control: three recovery children, ten scripted calls, two edits, full checks/oracle and restored history. Paid Gemini status rerun 3faafaa5 is active on that revision; repeat configurations remain queued. The temporary paid relay is active and requires cleanup after the wave. Production remains v0.3.69/e4b71ad. [Evidence](journey/83-pi-context-verification.md). (Historical: that relay was later removed and verified.)

# Sustained Pi runtime verification in progress — 13 October 2026

[Draft PR222](https://github.com/akhilvuputuri/chief-agent/pull/222) remains unreleased. Runtime candidate `9229c38` passes 1,124 local tests, build/format, hosted Linux checks and independent GPT-6 Astra review. It corrects native per-call budgets, append-only compaction/headroom failures and the bridge's artificial 40k model window while preserving output/byte/time/price limits. Integrated/deployed main remains v0.3.69/e4b71ad.

The complete medium-sandbox baseline passes at frozen target 9abd9d0. Small DeepSeek and OpenAI/Anthropic attempts passed real checks, independent review and external oracles on earlier candidate revisions; publication/reconciliation, actual worker-process restart and public HTTPS disconnect/fencing controls have separate evidence. All failed attempts remain recorded. The larger DeepSeek retry on e56a3c8 successfully compacted and retained the full 16,000-token allowance, then hit the existing five-minute final-planning call deadline before any plan/edit. It is a failed acceptance case with one uncertain bill, not evidence of full repair. The OpenAI comparison produced a plan and saved edits, then an agent-created dependency symlink triggered the existing snapshot boundary. Independent review corrected v2 scope/oracle defects; v3 passed exact review, CI and a zero-model Linux workflow. Its first larger Claude/GPT case passed host checks but exhausted the attempt during review (84 reviewer calls, no verdict). The candidate now supplies complete immutable changed-path/diff evidence after verifying the reconstructed tree against the checked artifact; focused integrity, paging, compaction/replacement and bridge recovery tests pass. At 9229c38 all 1,124 local tests/build/format, exact Astra review, hosted CI and updated Linux worker-restart preflight pass. The larger Claude retry then failed formatting after tests/build passed; no review was reached. Larger OpenAI and Gemini cases subsequently failed HTTP 504 and remain recorded. The narrower v3 status workload passed with OpenAI coding/Claude review: all four checks, independent verdict and external oracle, 49 calls, five compactions and USD 0.9681237 with no missing bills. The reverse Claude/OpenAI status pairing also passed all checks, OpenAI review and the external oracle (23 calls, USD 0.7669387, no missing bills). DeepSeek/OpenAI also passed all checks/review/oracle (60 calls, one compaction, USD 0.1430582456, no missing bills). That three-case relay was removed and verified. Gemini/OpenAI and repeat status cases use a new expiring wave pinned to reviewed c66b476, whose product runtime remains identical to 9229c38. The test-only transient-error fidelity correction at 1beae059 has exact Astra approval; the new wave uses that reviewed helper correction.

The 24-attempt matrix, immutable candidate image, guarded release and released-artifact canary remain incomplete. An expiring temporary relay is active for the current approved comparison wave and requires cleanup when the wave ends. (Historical: removed and verified at the 14 October checkpoint.) AWS accepted a stopped 125-minute probe; production allocations and paused owner jobs remain unchanged. [Evidence](journey/83-pi-context-verification.md), [execution gates](pi-runtime-verification.md).

# Pi activation includes production packaging correction — 11 October 2026

The v0.3.68 foundation failed startup and rolled back to healthy v0.3.67: production pruning removed the newly required report-contract package. [PR221](https://github.com/akhilvuputuri/chief-agent/pull/221) combines the production dependency/compiled-file correction with the verified Pi 0.1.3 image selector for v0.3.69. Runtime source still matches the four-provider accepted revision. CI gains an actual pruned-image import smoke; exact review/checks and successful release/current health are required. The failed foundation is not a shipped milestone. [Incident and evidence](journey/82-pi-report-contract.md#production-package-closure-failure-and-correction).

# Verified Pi report worker selection — 11 October 2026

v0.3.69 selects the immutable Pi 0.1.3 image built from integrated foundation `26a9f622cf3dc6fa34f92195f30751eab88c04a2`. Anonymous verification matched all 16 compiled files and the published image passed Node/native-isolation checks. Four paid provider workflows, 1,099 local tests and the foundation hosted Linux/extraction/Devin gates passed. Live activation requires an exact release receipt and separate health verification; consult [foundation PR220](https://github.com/akhilvuputuri/chief-agent/pull/220) and [activation PR221](https://github.com/akhilvuputuri/chief-agent/pull/221) for completed operational results. Selecting an image in source alone is not deployment. Existing paused jobs and Python remain intact. [Evidence and operational boundaries](journey/82-pi-report-contract.md#verified-worker-image-selection).

# Pi report/workflow acceptance verified; release pending — 11 October 2026

Candidate v0.3.68 / worker 0.1.3 preserves full reports, approval documents, phase-aware recovery and provider streaming. Four paid full synthetic workflows (DeepSeek/GPT/Claude/Gemini), 1,099 local tests, exact Astra review and final CodeBuild checks passed. Earlier negatives remain recorded. Hosted standalone CLI passed completion/cleanup but exposed an obsolete three-call assertion; its two-call/versioned-report correction is the remaining CI gate. Image publication/pin and deployment remain pending; v0.3.67 remains live and paused owner jobs retain their original images. [PR220](https://github.com/akhilvuputuri/chief-agent/pull/220), [evidence and limits](journey/82-pi-report-contract.md).

# Pi report contract candidate — 11 October 2026

Candidate app v0.3.68/runtime 0.1.3 addresses a real plan rejected twice for report length. Versioned full documents, shared bounds, immutable paged plan/review references, precise format-only recovery and compatible transport sizing are implemented. Long-plan/Unicode approval → implementation → checks → review → fixture-publication tests pass; final review, paid acceptance and new worker image/release remain pending. CodeBuild remains the provider; architecture exploration is issue 219. No paused job is resumed or migrated. [Evidence](journey/82-pi-report-contract.md).

# Pi planning workflow shipped v0.3.67 — 11 October 2026

[PR 216](https://github.com/akhilvuputuri/chief-agent/pull/216) delivered the v0.3.66 host/planning foundation; [PR 217](https://github.com/akhilvuputuri/chief-agent/pull/217) activated verified worker 0.1.2/Pi 1.1.0 and the 16,000-token Pi output profile at `4bcb32b0c69126699369825d22ec2cca1c525c8d`. Exact independent approvals, Devin, full hosted Linux/extraction gates, 1,075 local tests and artifact/snapshot probes passed. [Activation release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38079689143) and separate current SHA/health/profile/five installed-module checks passed; immutable [v0.3.67](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.67). Fresh Pi jobs now select bounded investigation and explicit complete reporting with a 40-minute active profile requiring a 45-minute sandbox receipt. A new-image zero-model launch requested/read back 45 minutes and was stopped. Historical jobs retain their image/settings; the original job remains paused and was not migrated/resumed. Selected models/high effort/price filters, 400-model/1,000-tool limits, owner confirmation and Python remain intact. Ten paid larger-public-repository trials retain seven negatives and three structural plans; the final candidate returned a plan in 99 seconds/18 generations. Structural coverage is not semantic owner-task acceptance. AWS's unusual 45-minute restriction remains unexplained; Support is separate from this shipped fix. [Evidence](journey/81-pi-planning-progress.md).

# Verified Pi planning image activation candidate — 11 October 2026

[PR 216](https://github.com/akhilvuputuri/chief-agent/pull/216) integrated the independently approved planning/complete-response foundation at `00d0c26bd9a1b9a544dfc8b39721ada9f5a3fbdc`. All 1,075 local tests and hosted Linux/extraction/Devin gates passed. [Main image publication](https://github.com/akhilvuputuri/chief-agent/actions/runs/38077571559) produced worker 0.1.2/Pi 1.1.0; anonymous OCI verification matched all 14 compiled runtime/bridge files, linux/amd64, non-root worker, fixed inspector-disabled entrypoint and root-owned native guard. Candidate v0.3.67 pins `sha256:5cfe2415d9df069f91623deeea6fb35fa4762089403e3242bfbe86d96ffda6a8` and activates the snapshot-bound 16,000-token output allowance for new Pi jobs. Pi attempts use 40 active minutes plus five sandbox minutes; selected models/high effort/price filters and 400-model/1,000-tool allocations are unchanged. Historical jobs retain their image/settings and no paused job is resumed. Foundation deployment and exact pin review/checks/release/current health remain separate gates. Larger-repository structural planning evidence is not semantic owner acceptance. [Journal 81](journey/81-pi-planning-progress.md).

# Pi planning progress candidate — 11 October 2026

Candidate v0.3.66/package 0.1.2 bounds investigation, enforces complete provider responses and structured reporting, and preserves native recovery only for verified pre-send envelope rejection. Paid larger-public-repository experiments retain seven negatives and three structural plans; the final complete-response/16,000-token candidate returned a valid DeepSeek plan in 99 seconds/18 generations. This is not semantic owner acceptance. Exact-head independent review/hosted checks and new image activation remain pending; old paused jobs/settings/images are untouched. Pi attempts fit 40 active minutes plus five sandbox minutes. Optional 16,000-token output headroom activates only with the new verified image; old snapshots retain 8,000. Selected models/high effort/price filters, 400 calls/1,000 tools and Python remain intact. AWS’s observed 45-minute restriction is unexplained after reauthentication and a stopped probe; an account-support inquiry is pending without a paid upgrade and is not a prerequisite. [Evidence](journey/81-pi-planning-progress.md).

# Sandbox timeout protection shipped v0.3.65; AWS restriction unresolved — 10 October 2026

[PR 214](https://github.com/akhilvuputuri/chief-agent/pull/214) and [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38054577579) verify `599695cb355236799461b2eb16299609119c7bb4`. Exact-head independent review, ten failure/disconnect probes, 1,057 local tests and hosted Linux/Devin gates passed. Separate current health and installed controller/provider/API identity checks passed; immutable [v0.3.65](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.65). Effective launch and recovered timeouts are validated before admission, rejected identities stay tracked for cleanup, immutable Pi bootstrap waits safely, and timeout reporting uses phase evidence. Worker image/models/allocations/approvals/old jobs remain intact. AWS still returned 45 for a 125-minute request; operator authentication is expired and accepted 125-minute live verification remains required. This is a partial application fix, not resolved two-hour provider availability. [Evidence](journey/80-codebuild-timeout-mismatch.md).

# CodeBuild timeout incident — 10 October 2026

A production Pi build timed out after 45 minutes while its saved host allocation was two hours. A separate zero-model new-image launch requested 125 minutes but CodeBuild again reported 45; the probe was stopped. Source already requests 125. Candidate v0.3.65 validates the effective launch timeout, atomically pauses rejected launches with tracked cleanup, gates worker authentication on acknowledgement, and diagnoses confirmed provider timeouts. Effective provider restriction/audit resolution and exact candidate review/checks/deployment remain pending; v0.3.64 model compatibility remains deployed. Original work stays paused, with no automatic resume or preference/approval change. [Incident evidence](journey/80-codebuild-timeout-mismatch.md).

# Coding model compatibility shipped v0.3.64 — 10 October 2026

[PR 211](https://github.com/akhilvuputuri/chief-agent/pull/211) implements the report/review/provider corrections; [PR 212](https://github.com/akhilvuputuri/chief-agent/pull/212) activates independently verified worker 0.1.1/Pi 1.1.0 for new Pi jobs. Exact-head independent reviews, Devin, 1,044 local tests and hosted Linux/extraction checks passed. [Exact pin release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38043795404) verifies `cfc03dce204b5095856f1323b4ef5385b1a9d2a3`; separate current gateway health/running SHA/default image and unchanged configured models/effort/allocations were observed at 10:11 UTC. Immutable [v0.3.64](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.64). Eight models/seven provider families were exercised through OpenRouter, with real Chief role commands, retained negative outcomes and approximately USD 3.11 reported model cost (failed-request billing incomplete). Existing jobs keep their image/model snapshots; owner preferences/approvals/Python remain intact. No old job was resumed by these tests. [Journal 79](journey/79-coding-model-compatibility.md) records evidence and limits; this is small-fixture compatibility, not arbitrary-task reliability.

# Verified Pi model-compatibility image pin candidate — 10 October 2026

[PR 211](https://github.com/akhilvuputuri/chief-agent/pull/211) merged report finalization, review-context and typed provider diagnostics at `949bfbe25dad112ae5f2984e62afb5c46309b87f`. Exact-head independent review/Devin and Linux checks passed; 1,044 local tests passed. Paid fixtures covered eight models/seven families and Chief role commands; negative outcomes and accounting remain in [journal 79](journey/79-coding-model-compatibility.md). Worker package 0.1.1/Pi 1.1.0 was published and anonymously verified: 14 compiled files match main, linux/amd64, non-root worker, fixed inspector-disabled entrypoint and root-owned native guard. Application v0.3.64 pins immutable digest `sha256:a4352644c7eec50e8549460e20963d6ba2214134bcf262ee38c65e3b41835b2a` for new jobs. Exact pin review/CI/deployment remains pending; app merge alone does not activate the worker. Owner preferences, old job/image snapshots, approvals, models/effort/price policy/allocations and Python remain intact.

# Coding model compatibility candidate — 10 October 2026

Owner-authorized paid experiments cover eight models across seven families, exact planner/coder/reviewer preferences, new-job snapshots and natural-language role commands. Native transport passes; missing report endings led to narrowed schemas and one report-only finalization. Mixed clarification/review/fixture outcomes are recorded, not labelled accepted changes. Package 0.1.1/app v0.3.63 awaits final matrix/exact review/CI/new immutable image/pin/release. Existing owner preferences/jobs, approvals, price filters and allocations are unchanged. [Journal 79](journey/79-coding-model-compatibility.md).

# Pi continuation fix released v0.3.62 — 10 October 2026

[PR 209](https://github.com/akhilvuputuri/chief-agent/pull/209) and [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38026894859) verify `1c196c168710e776d1a513bb357a323bf851529b`. DeepSeek’s valid native field is accepted, strict malformed/unknown-field rejection remains, and a deployed-module smoke plus separate gateway-start observation passed. 1,030 local tests, exact-head independent review/Devin and hosted Linux checks passed. Direct server real-model fixture completed learn/plan/approved build/checks/read-only review/cleanup with 18 calls; original owner job remains paused with cleanup complete. [Journal closure](journey/78-pi-native-continuation.md#release-closure--10-october-2026).

# Pi continuation incident — 10 October 2026

One new Pi planning job paused after its first model call because the facade rejected DeepSeek’s native `reasoning_content` field. Cleanup completed; the job remains paused with retained context. The v0.3.62 candidate adds bounded compatibility support and actual-model-profile regressions. Direct server real-model fixture passed learn/plan/approved build/checks/read-only review/cleanup; 1,030 local tests pass. Exact independent review/CI/release remain pending. No owner job was resumed. [Journal 78](journey/78-pi-native-continuation.md).

# Pi default released v0.3.61 — 10 October 2026

[PR 207](https://github.com/akhilvuputuri/chief-agent/pull/207) selects Pi for new tasks at `76792d9a51ca6069ba6dda18e94ef44dc3394441`. Exact review, full checks and [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37978324102) passed, followed by separate healthy host/running SHA observations. Legacy jobs/source/images remain intact, Pi is draft-only and owner implementation confirmation remains. Real-model quality is unmeasured. [Journal closure](journey/77-pi-runtime.md#default-switch-release-closure--10-october-2026).

# Pi new-task default candidate — 10 October 2026

Owner-authorized v0.3.61 selector change uses the verified immutable Pi image for future requests. A synthetic controller regression checks duplicate legacy requests, saved settings, new-job routing, cancellation and future-only rollback. Existing jobs are preserved; real-model quality remains unmeasured. Exact review/CI/deployment pending. [Journal 77](journey/77-pi-runtime.md#owner-authorized-new-task-default--10-october-2026).

# Independent Pi runtime shipped v0.3.60; legacy remains default — 9 October 2026

[PR 204](https://github.com/akhilvuputuri/chief-agent/pull/204)/[PR 205](https://github.com/akhilvuputuri/chief-agent/pull/205) shipped the standalone TypeScript/Pi package, CLI/RPC, approval/build/check/recovery workflow and Chief bridge. The public worker was independently verified against 14 compiled files and Pi 1.1.0. Exact-head independent reviews, 1,028-test/Linux/extraction checks and [pin release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37927101507) verify `e793a91f445947d6b6991905144b8876d12787e1`, with startup health and separate gateway-start evidence. Default remains legacy; old Python source/images/jobs are intact. Paid real-model acceptance and new-task Pi selection await authorization. [Journal closure](journey/77-pi-runtime.md#verified-image-pin-release-closure--9-october-2026).

# Pi foundation released v0.3.59; image pin pending — 9 October 2026

[PR 204](https://github.com/akhilvuputuri/chief-agent/pull/204) is deployed at `5fa01cbeb2a8d54315f52c23d5a9ba5c35d98bef`: exact [release receipt](https://github.com/akhilvuputuri/chief-agent/actions/runs/37923924614), startup health and separate new-gateway log passed. Independent exact-head Astra/Devin, 1,028 tests and Linux CLI/worker/extraction checks passed. [PR 205](https://github.com/akhilvuputuri/chief-agent/pull/205) pins the independently verified public Pi image while default stays legacy. Old Python runtime/jobs are preserved. Paid acceptance and default cutover remain pending explicit authorization. [Journal closure](journey/77-pi-runtime.md#foundation-release-closure--9-october-2026).

# Pi image verified — pin candidate, 9 October 2026

[PR 204](https://github.com/akhilvuputuri/chief-agent/pull/204) integrated the independently approved Pi runtime at `5fa01cbeb2a8d54315f52c23d5a9ba5c35d98bef`. Exact-head hosted checks/Devin and local 1,028-test checks passed; Linux verified the actual CLI and worker process boundary, plus extraction. The main-built public image was independently verified against 14 compiled files and installed Pi 1.1.0; this follow-up pins its immutable digest with default still legacy. Foundation release receipt, pin review/release and paid acceptance/default cutover remain separate. See [journal evidence](journey/77-pi-runtime.md#foundation-review-and-image-verification--9-october).

# Independent Pi runtime — implementation candidate, 9 October 2026

[Runtime contract](pi-coding-runtime.md) implements the standalone TypeScript/Pi package, learn/plan/approved-build API and CLI/RPC, signed task records, actual checks/artifacts, a Chief-side native model/session bridge and separate immutable worker path. The backend remains legacy; Python code/images/jobs are preserved. Local synthetic and application/Python checks passed; exact-head independent review, hosted Linux/extraction checks, image pin, real acceptance and new-task cutover remain pending. See [journal 77](journey/77-pi-runtime.md).

# Independent Pi coding runtime — exploration, 9 October 2026

[Implementation/cutover plan](pi-coding-runtime-plan.md): preserve the existing runtime unchanged; build an independent TypeScript/Pi package, then add a Chief adapter and switch new-task routing after acceptance. Existing jobs remain on their original backend and rollback changes only the default for future tasks.

[Research and first-build plan](pi-coding-harness.md) proposes a standalone TypeScript/Pi package with learn, plan and approved build capabilities, a CLI and its own task/session contract. Owner clarification removes Python compatibility as a requirement and permits changing Chief's adapter; the package must be extractable into a new repository. Pi 1.1.0 synthetic SDK checks passed with no external model calls. Implementation, real-task acceptance, Chief integration and switching remain pending. Existing runtime settings/jobs are unchanged. See [journal 76](journey/76-pi-harness-exploration.md).

# Coding recovery — released v0.3.58, 9 October 2026

[PR #197–201](https://github.com/akhilvuputuri/chief-agent/pull/201) shipped provider classification, bounded summary correction/field-local repair and the independently verified Python 0.1.9 new-job pin. Exact-head Astra review, 1005-test hosted checks, [activation release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37891797838), separate current health/configuration reads and immutable [v0.3.58](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.58) verify `caa9ac51d7b1e72793cb77f3bac1bcd1ca4c23f8`. Coding is on, gateway/Postgres healthy, default digest `sha256:e7554fb19f010706e16f748f6fc4b433567a503069d603761d1bf76a965e7687`; models/effort/two-hour/400-call/1000-tool policy unchanged.

Owner-authorized actual sandbox planning recovered three empty summaries. After explicit semantic feedback, a complete 309-word brief and reconciled concrete handoff were independently ACCEPTED and delivered normally to Main; cleanup complete, zero code changes/publication, implementation unapproved. The original paused jobs retain their old pins; this does not migrate or resume them. Guided planning is not general first-pass quality or verified feature implementation. Targeted repair passed regressions but was not invoked in the live trajectory. [Journal 75](journey/75-coding-summary-repair.md) and [cumulative lessons](journey/coding-agent-lessons.md) preserve all failed attempts, reviewer corrections, costs/missing accounting and acceptance boundaries.

# Coding approval brief — released v0.3.53, 9 October 2026

[PR #194](https://github.com/akhilvuputuri/chief-agent/pull/194)/[PR #195](https://github.com/akhilvuputuri/chief-agent/pull/195) passed exact-head Astra review, 996-test PR/main checks and container smoke. Foundation/activation exact releases and separate current health/configuration reads verified v0.3.53 at `ad9e7553d897ec93c6708cf51e5598cc8ab0fd3d`, using the independently verified Python 0.1.6 worker for new jobs. Briefs guide concise complete scope and return actionable revision rather than truncation; delivery avoids duplicate summaries. Near-limit scopes can still span Telegram parts. Existing jobs/plans retain their pins; no job was resumed or paid trial run. See [journal closure](journey/72-coding-approval-brief.md#release-closure--9-october-2026). [Reviewed efficiency research](coding-model-efficiency.md) proposes independent accepted-change/cost comparisons; the inference adapter and actual coding-quality/cost benefits remain unmeasured.

Coding-agent learning record: [cumulative lessons](journey/coding-agent-lessons.md) connects the released iterations and distinguishes verified mechanisms from unmeasured quality/cost improvements. Future meaningful harness changes update it alongside the detailed journal.

# Coding progress and recovery — released v0.3.51

[v0.3.51](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.51) is verified at `2bc5ea36a11014c2515de171f19d5e1f5471bfe4`. New jobs use the independently verified Python 0.1.5 image and `harnessVersion: 2` for all six progress/recovery improvements. Exact-head foundation/pin reviews, 992-test PR/main checks and container smoke, both exact release receipts and separate production configuration/gateway/Postgres reads passed. Models, effort, price filters and shared allocations are unchanged. Both old jobs remain paused on their original pins; ordinary resume does not upgrade them. No paid/live trajectory acceptance was run. See [journal 71 closure](journey/71-coding-progress-recovery.md#release-closure--8-october-2026).

# Coding allocations — released v0.3.49

[v0.3.49](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.49) is verified at `b44e1cee723ccfdd624152bbea54e7f23b1134d7`. New coding attempts use the public verified Python 0.1.4 image with two hours / 400 model calls / 1,000 tool calls shared by the squad. Foundation/pin independent reviews, PR/main checks, exact release receipt and separate production configuration/gateway/Postgres health passed. Existing paused jobs retain their original image/limits/checkpoints; ordinary resume does not upgrade them. An owner-requested fresh job uses the new defaults. No paid/live coding acceptance ran. See [journal 70](journey/70-coding-allocations.md#release-closure--8-october-2026).

# Public article-link resolution — released v0.3.47

[PR #185](https://github.com/akhilvuputuri/chief-agent/pull/185) shipped shared
link resolution and Reader article/discussion targeting. Independent approval,
full CI, reviewed migration 031/browser installation, the normal release receipt
and separate health verified `df3c08848c268e23f83c82303ecc31615d096ad4`.
One live observed-target save returned Reader ready with a duplicate receipt;
original/publisher provenance and same-key replay passed. Anonymous Reddit access
remains blocked in the measured case; new blocked links need a publisher URL or
future authorized Reddit access. Phone offline/conversational acceptance remain
separate. See [contract](link-resolution.md) and [journal closure](journey/69-link-resolution.md#release-closure--8-october-2026).

# Coding planning continuation — validated fix, delivery tracked

A live planning job stopped after its first valid DeepSeek tool response because the next request retained provider tool-call `index` metadata that Chief’s strict API rejected. The host now accepts that optional integer field and exposes safe, attempt-scoped rejection categories in `coding_status`. The reported job remains paused pending explicit owner resume. No worker-image, model, allocation or permission change. Full local checks and independent implementation review passed. Final revision, hosted checks and exact release evidence are tracked in [PR #183](https://github.com/akhilvuputuri/chief-agent/pull/183). See [journal 68](journey/68-coding-tool-index.md).

# Remote MCP connectors — v0.3.45; Reader activated, 8 October 2026

Reader was activated on verified release `ace4a33d956da1d427ac38b0104ebe6a0278d298`.
The owner-authorized credential was installed directly in the private host environment
through reviewed SSH-stdin operations, with idle/migration/uncertain-write checks
and preserved unrelated settings. Health and owner binding passed. Authenticated
discovery returned exactly the three grants; one public guide and one labelled test
brief reached server `ready`. Cached replays preserved the original receipts. Server-side retries returned the
same submissions with duplicate receipts; zero pending writes remain. No model call or
Telegram send was used for these acceptance checks. Phone **Available offline**,
actual conversational selection and live revocation acceptance remain unverified.

[PR #181](https://github.com/akhilvuputuri/chief-agent/pull/181) shipped the framework
through reviewed migration 030/Compose and verified normal release. OAuth, stdio,
non-idempotent writes and paid picker eval remain separate. See [contract](mcp.md),
[rollout](mcp-deployment.md) and [activation evidence](journey/67-mcp-connectors.md#reader-activation--8-october-2026).

# Coding benchmark pack — offline validation complete

Six runnable Chief seeded component repair fixtures and four pinned public SWE-bench selections are prepared in [the coding benchmark pack](../evals/coding/README.md). Offline source/grader validation, actual local Docker checks and the full repository suite pass. GPT-6 Astra approved the implementation; final-head review, hosted checks and merge/release receipts are tracked in [PR #180](https://github.com/akhilvuputuri/chief-agent/pull/180). Live inference integration, public environment checks and paid trials remain pending. No production coding settings change. See [journal 66](journey/66-coding-benchmarks.md).

# Explicit Main conversation topic — released v0.3.44

[PR #178](https://github.com/akhilvuputuri/chief-agent/pull/178) ships Main beside News, Coding and Markets. Root/All input is persisted first and normalized to Main before execution; default owner sends and logical general destinations use Main. All remains Telegram's combined history. Final GPT-6 Astra review approved `d628ec714be2741fa78e55bf63904452317d2f71`; required hosted full CI and [automatic release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37615771842) passed at merge `e522f5349af2d7be869bb18bcff2ba0327b06e08`. Separate server RELEASE/health, threaded-mode and Main-record checks passed; Telegram accepted one introduction in Main with zero model calls. No schema/Compose/history changes. Owner-client acceptance remains separate. See [contract](telegram-topics.md), [journal 65](journey/65-main-conversation-topic.md) and [v0.3.44](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.44).

# Coding MR automation — enabled v0.3.43

[v0.3.43](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.43) is verified at `60b3ec55f03f0296ef027b413debab61eef7d2f7`: coding and guarded MR feedback/merge automation are on for new jobs. Exact-head Astra/PR/main CI/Devin, repository-only App scope/read verification, exact release and separate current health/effective selector checks passed. Planning/owner confirmation, one independent reviewer loop, protected paths and shared allocations remain intact; legacy/paused jobs retain settings. Zero jobs and no paid/live coding acceptance. See [contract](coding-automation.md) and [journal closure](journey/64-coding-automation.md#automatic-selector-release-closure--7-october-2026).

# Coding diagnostics and models — released v0.3.42; automatic merge pending permission

[v0.3.42](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.42) is verified at `1136126e8a86439aec84b94c27183b1d41d1f4ff`: Telegram role-model preferences and Python 0.1.3 scoped diagnostics are available; coding stays on. The one-review MR repair/merge implementation is integrated, but automatic merge remains off while additional read-only App scopes await owner approval. Models, effort, allocations and price filters are unchanged; zero coding jobs and no paid/live acceptance. See [contract](coding-automation.md) and [journal 64](journey/64-coding-automation.md).

# Coding activation — enabled, 7 October 2026

Coding is **on** at verified production `2273e8c8eb6a81d764bc74c84016f3022750fa80` after the independently approved idle-only operator activation on 7 October. Deployed GitHub installation authentication, scoped CodeBuild project validation, gateway/Postgres health and public worker 401/unknown-path 404 checks passed. The Singapore worker role has no identity policies; the controller has only exact-project operations and exact-worker PassRole. Secrets stay on Chief, source defaults remain off, and jobs stop at a draft PR for owner review/merge. Zero jobs; paid/live plan→confirmation→candidate acceptance remains pending. See [activation evidence](journey/61-coding-squad.md#activation-verified--7-october-2026).

# Owner-defined stock rules — released v0.3.41

"Tell me when…" stock rules ([PR #168](https://github.com/akhilvuputuri/chief-agent/pull/168)) are live at `84149f9`, through reviewed migration 029. Rules for average cost need IBKR connected, which is still pending the owner's consent. Next: the Phase 2c daily digest. See [stock rules](stock-rules.md) and [journal 60](journey/60-stock-rules.md).

# Coding topic / main-channel updates — released v0.3.40

[PR #167](https://github.com/akhilvuputuri/chief-agent/pull/167) shipped [v0.3.40](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.40) at `1975525a7b5dd00b76c803d065cf2847298acbfb`: Updates is renamed Coding in place, preserving its thread/messages. Coding milestones go there; unprompted answers/responsibility findings and coding requirements/questions/terminal results go to General. GPT-6 Astra approved exact head `5c0cc77`; PR/main CI, [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37169850070), separate health/policy and unchanged topic-identity checks passed. No DB/Compose/image change or synthetic message send. Live coding remains off with zero jobs; scoped project/App/auth/ingress configuration is absent, and the `chief` AWS identity check did not succeed. Activation and paid/live coding acceptance remain separate. See [journal closure](journey/63-coding-topic.md#release-closure--4-october-2026).

# Durable invoice gathering — released v0.3.39, on

[PR #160](https://github.com/akhilvuputuri/chief-agent/pull/160) shipped [v0.3.39](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.39) at `3aeafe316aa04c310c8e2f4a651b94a2989a6509`. Chief coordinates exact provider/account/month/source scopes; the gathering agent collects original PDFs, matches recorded clues and verifies source coverage. Private PDF/ZIP downloads, read-only Gmail attachment retrieval and isolated owner browser handoff are enabled. GPT-6 Astra approved exact head `cd5b0633b0508837eaf8a41dbfe69ef72ffe8177` and the one-time operator artifact. Main checks, reviewed migration **028**/browser/ingress install, [normal release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37156340441) and independent SHA/health/access/preservation checks passed on 4 October SGT. Gathering is on; IBKR remains on and coding off. Actual merchant login/invoice acceptance and paid evals have not run. Invoice collection does not automatically change subscription records; price alerts, monthly summaries, responsibility adapters and broader document/website capabilities remain separate. See [contract](gathering.md), [rollout](gathering-deployment.md) and [journal 62](journey/62-gathering-harness.md).

# Three-member coding squad — released v0.3.38, off

[PR #163](https://github.com/akhilvuputuri/chief-agent/pull/163)/[PR #164](https://github.com/akhilvuputuri/chief-agent/pull/164) shipped the fixed Python leader/coder/reviewer squad as [v0.3.38](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.38) at `c0373741b0a0b289e9a245e309940c323ac4ceee`. GPT-6 Astra approved exact implementation/pin heads `52b2e4c`/`8bc9f618`; PR/main Linux CI, reviewed migration 027/operator install, immutable image verification, [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37143007928) and separate health/policy/preservation checks passed. Chief assigns the leader; coder edits and reviewer independently reviews, with changes returned through the leader until exact approval. Separate contexts, restricted tools, typed durable handoffs and owner confirmation preserve authority; shared allocations/price filters are unchanged. OpenRouter uses DeepSeek V4.1 Flash for leader/coder and GPT-6.1 Sol for reviewer. Coding remains off with zero jobs; scoped provider/App/ingress activation and paid/live acceptance remain pending. See [contract](coding-squad.md) and [journal closure](journey/61-coding-squad.md#release-closure--4-october-2026).

# Read-only IBKR holdings and stock lookup — released v0.3.37

IBKR holdings ([PR #152](https://github.com/akhilvuputuri/chief-agent/pull/152)) are installed and **on** at `c3cea89` through reviewed migration 026, with owner-tapped connect and disconnect cards and read-only scope. Owner connection and acceptance are pending. Stock lookup ([PR #161](https://github.com/akhilvuputuri/chief-agent/pull/161)) is deployed at `7e81985`. Next is Phase 2b: general "tell me when…" rules, which need a new additive migration; 027 is now the coding squad. See [IBKR portfolio](ibkr-portfolio.md), [stock rules](stock-rules.md) and journals [59](journey/59-ibkr-portfolio.md) and [60](journey/60-stock-rules.md).

# Conversational coding requirements — released v0.3.36, off

[PR #157](https://github.com/akhilvuputuri/chief-agent/pull/157)/[PR #158](https://github.com/akhilvuputuri/chief-agent/pull/158) enforce plan → owner confirmation → Python implementation without slash commands. Astra approved exact heads `aafecf3` and `140c97d`; PR/main Linux CI passed. The [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37120011881), separate health/policy/preservation checks and immutable [v0.3.36](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.36) verify `67db5e135c99eee85a10416dbe159ce93432eee0`. No DB/Compose change. Coding remains off with zero jobs; provisioning authentication and scoped provider/App/ingress setup are incomplete. No paid/live coding acceptance. See [journal closure](journey/58-coding-requirements.md#release-closure--3-october-2026).

# Python coding runtime — released v0.3.35, off

[PR #154](https://github.com/akhilvuputuri/chief-agent/pull/154) refactored execution into Python; [PR #155](https://github.com/akhilvuputuri/chief-agent/pull/155) pinned the public image with the matching fixed launcher. GPT-6 Astra approved exact heads `e0b0b63cf629544ef41d025fa1eec9efc682f964` and `8b2dac76d1023c0da15a4e9a88816f2dcf8fd111`; PR/main Linux CI passed. The [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37099789621), separate health/deployed-policy/preservation checks and [v0.3.35](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.35) verify `448597a475827c3eb88df5ae3f3697f04a125563`. Chief stays TypeScript; OpenRouter uses DeepSeek V4.1 Flash for coding and the existing reviewer. Coding remains off, zero jobs, no DB/Compose change or paid acceptance. Provider/App/ingress activation remains pending. See [journal closure](journey/57-python-coding-runtime.md#release-closure--3-october-2026).

# Issue 132 — Bill/subscription manual milestone released v0.3.34

[PR #142](https://github.com/akhilvuputuri/chief-agent/pull/142) shipped explicit owner capture, the read-only Mini App tracker and opt-in renewal/trial/cancellation-deadline reminders as [v0.3.34](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.34) at `b79fd27f8cdf5ecadb05622217ab61666a63f70b`. GPT-6 Astra approved exact head `142486080c9094bbab151636d48e767dfc7e7d99`; its tree matches the merged release. PR/main checks, reviewed migration 025/operator installation, [normal release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37030523500), separate health/preservation checks and a transaction-rolled-back deployed-module smoke passed. No fixture remained, and the smoke made no Telegram send or model call. Actual owner Telegram acceptance remains separate. Email/browser/document intake, price alerts, monthly summaries and automatic responsibility monitoring remain later work; issue 132 stays open. See [contract](subscriptions.md) and [journal closure](journey/54-subscriptions.md#release-closure--3-october-2026).

# Coding runtime — v0.3.33 installed off, 2 October 2026

[PR #150](https://github.com/akhilvuputuri/chief-agent/pull/150) shipped the owned TypeScript/Node 22 coding-runtime foundation as [v0.3.33](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.33) at `1ee7c4bb4f6ef99ab79d9e648455e00ff4fc66ff`. GPT-6 Astra approved exact head `f05c4b20875e844417b672adb7d038a101ba4a4b`; PR/main CI, reviewed migration 024/Compose install, normal release and separate health/preservation checks passed. Coding is **off**, with zero live jobs. The public immutable worker image is published and anonymously pullable. Live execution still needs a scoped CodeBuild identity/project, repository-only GitHub App and authenticated ingress. See [setup](coding.md) and [journal closure](journey/56-coding-runtime.md). No paid sandbox/model acceptance has run. Deferred evaluation/memory branches remain separate.

# Issue 131 — Responsibilities released v0.3.32

[PR 148](https://github.com/akhilvuputuri/chief-agent/pull/148) shipped as [v0.3.32](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.32) at `9f5031ccb3a45e54cdde7f3f41accaa498faceff`. Final GPT-6 Astra approval covered exact head `943d71e0c6a1b1caf328f3716488f77a9da034ac`; CI and full checks passed. Reviewed migration-023 installation, normal release, separate health/preservation checks and idle-only activation succeeded on 2 October SGT. No responsibility was created; Telegram confirmation starts monitoring. Gmail is a bounded supporting adapter; lifecycle, scoped investigations and attention decisions are the core. Scheduled research can spend model budget on unchanged passes, as disclosed on confirmation. Live Telegram/provider acceptance and one-week quality/cost measurements remain pending; see [the contract](responsibilities.md) and [journal 54](journey/54-responsibilities.md).

# Libby linking refusal — 2 October 2026 (recovery released v0.3.31)

[PR #145](https://github.com/akhilvuputuri/chief-agent/pull/145) fixes the repeated-linking failure flow, not account access. GPT-6 Astra approved exact head `86c7fea975a50d7cd368a4d2e1818029080d22d2`; full checks passed (569 application, 21 JS, 30 Python tests). [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/36893817001), server RELEASE and health verified `3382c5d63a6551ea960615332d0fc0cd3643e672`. Live `/library` and `/library link` settled the historical refusal and explained the blocker with zero extra library calls. Catalogue checking works; the owner-approved card transfer is explicitly refused and borrowing remains unimplemented. See [library status](library.md#current-account-linking-blocker--2-october-2026) and [journal closure](journey/22-library-assistant.md#release-closure--2-october-2026). Official API access or a separately verified official-app approach is still needed for account features.

# Issue 137 — General input, feed destinations and exact references (released)

[v0.3.29](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.29) ships destinations, task origins, scoped approval placement, thread-aware FIFO/fences and durable work delivery through [PR #138](https://github.com/akhilvuputuri/chief-agent/pull/138). The reviewed migration-022 operator rollout installed `015b8a99d770977ada6035c3feed4b9bbdd7226d`; separate health and preserved-record checks plus [automatic release](https://github.com/akhilvuputuri/chief-agent/actions/runs/36872648089) passed.

[v0.3.30](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.30) ships exact sent feed references, bounded General discovery, owner-scoped feed/original-input reads, frozen per-input anchors and shared thread-aware continuity through [PR #139](https://github.com/akhilvuputuri/chief-agent/pull/139). Independent GPT-6 Astra approved exact head `cdab8b518bd08ceb00b95365d86c54d61209133e`; full 563 application, 21 JS and 30 Python checks passed. [Automatic release](https://github.com/akhilvuputuri/chief-agent/actions/runs/36875352644) verified merge `7cdbda24d7e7145f9482eb47819ec822722dc649`, followed by separate server RELEASE/health and a transaction-rolled-back deployed-module smoke for references, ownership and stable message binding. No fixture was retained; no Telegram message or model request was sent. Owner live Telegram acceptance remains separate. Read [topic contracts](telegram-topics.md) and [journal 53](journey/53-feed-destinations.md).

# Chief as coordinator with typed agents (released `5222e33`) — 1 October 2026

- **One generic delegation tool:** `agent_run(type, objective, context?, model?, effort?)` replaces `research_delegate`, `plugin_delegate` and `media_delegate`. Every agent is a plugin agent. Chief's domain work (email, parcels, calendar, daily, jobs, stocks, news, library, web lookups, media) moves into the bundled `core` plugin, and Chief keeps coordination, recall, memory, work tracking, canvases and job alignment. Subagents default to Gemini 3.8 Flash through model tiers in `config/model-policy.json`, and Chief runs on GPT-6.1 Sol (PR #126). See [coordinator and agents](agents.md) and [journal 49](journey/49-coordinator-agents.md). Production latency, cost and Flash answer quality are not measured yet.

# Bounded context within one long task (released) — 30 September 2026

- **Issue #77 closed (released `1c0e480` via [PR #122](https://github.com/akhilvuputuri/chief-agent/pull/122)):** a single long task no longer grows until the hard limit. Past 120,000 characters, the oldest call groups of the current turn leave the prompt in blocks of 8. A digest lists each with its read IDs, and failed calls keep their errors. Owner input sent during the task always stays. Synthetic tasks of 21–160 calls stay at 94k–105k characters; before, 160 calls failed. After real long tasks, check `trimmedGroups` and repeated `observation_read` of the same ID. See [journal 48](journey/48-bounded-turn.md) and [context management](context-management.md).

# Calendar stuck-uncertain fix and repeated-failure guard (released) — 29 September 2026

- **Repeated tool failures (released `4042743` via [PR #116](https://github.com/akhilvuputuri/chief-agent/pull/116)):** one request on 28 September called `parcel_list` 25 times with an unknown parcel ID. The parcel error now says where valid IDs come from, and the agent refuses a call form (an operation plus its argument names) after it fails the same way in three model steps with no successful call in between. See [journal 44](journey/44-repeated-tool-failure.md).
- **Calendar retries blocked (released `78d6f4e` via [PR #115](https://github.com/akhilvuputuri/chief-agent/pull/115); owner acceptance pending):** one approved Calendar write left `uncertain` blocked every later draft, and **Check status** could never clear it (the same mechanism as [journal 31](journey/31-calendar-authorization-failure.md)). Branch `claude/calendar-event-creation-bug-nad2ub` settles such approvals by a read-only GET once no attempt can be in flight. It also records why an insert became uncertain. The owner's next Calendar request, or **Check status**, should now settle the stuck approval and show a new card. See [journal 43](journey/43-calendar-stuck-uncertain.md).

# Stock monitoring hours and news bulletin (v0.3.28) — 28 September 2026

- **Stock monitoring hours (released):** [PR #108](https://github.com/akhilvuputuri/chief-agent/pull/108) was installed through the migration-020 operator rollout at `069c8d5`; health and schema were verified. The owner can now ask Chief to monitor only during Singapore-time hours, such as from the open until midnight. Owner Telegram acceptance is pending. See [journal 39](journey/39-watch-monitoring-window.md).
- **Daily news bulletin (released in v0.3.28):** [PR #109](https://github.com/akhilvuputuri/chief-agent/pull/109) restarts issue #50 after closing the ~5k-line PR #83. Migration 021 was installed at `8f7f7f7` through `scripts/deploy-news.py`. Nothing is configured until the owner tells Chief which sites to follow, the time and any topics. See [journal 42](journey/42-news-bulletin.md) and the [runbook](news-bulletin.md).

# Chief — production on AWS Lightsail with private logs (v0.3.27)

On 26 September 2026 SGT production moved from DigitalOcean to one AWS Lightsail VM, following the owner's migration handover. Changes:

- [PR #94](https://github.com/akhilvuputuri/chief-agent/pull/94): sanitized operational log projection.
- [PR #96](https://github.com/akhilvuputuri/chief-agent/pull/96): host procedure, least-privilege CloudWatch identities, a bounded `npm run logs:cloudwatch` reader, and the validated `CHIEF_DEPLOY_HOST` release target.
- [PR #98](https://github.com/akhilvuputuri/chief-agent/pull/98): journal exporter that survives reboots.

Each PR was independently reviewed by Opus 5.5 until approved.

The cutover took about 45 seconds of downtime. The restored database matched the quiesced source on every table's row count and content hash. The normal release workflow now deploys to Lightsail with exact-SHA receipts. Details, the acceptance ledger and pending owner checks are in [journal 35](journey/35-lightsail-private-logs.md); the procedure is in [lightsail.md](lightsail.md). Existing defect: the Sheets refresh token returns `invalid_grant` on both hosts. The owner's live Telegram text, voice, image, Calendar approval and Mini App checks passed on 26 September. Voice replies are now off (`VOICE_REPLIES=false`) at the owner's request.

Released v0.3.25 stock inspection fix through [PR #93](https://github.com/akhilvuputuri/chief-agent/pull/93): independent GPT-6 Astra approved head `7665709`; full checks passed (405 application tests and 10 script tests), as did formatting and CI. The [automatic release](https://github.com/akhilvuputuri/chief-agent/actions/runs/36233697974) verified merge `d96cdb70dff85343efb57baac8988462f8120601` and startup health. Separately reviewed exact-call reconciliation passed a rolled-back production dry run and committed on 26 September, preserving the old error/timestamp and appending evidence; no unresolved owner calls remained. No Calendar action was replayed. See [stock incident](journey/25-stock-watchlist.md#follow-up--26-september-2026-stale-uncertainty-blocked-stock-management).

Released [v0.3.26](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.26) through [PR #95](https://github.com/akhilvuputuri/chief-agent/pull/95): independent GPT-6 Astra approved exact head `1b62f05fa42b4ae787a49eef8e194dda4f80daed`. Full local checks passed (407 application tests and 10 script tests), plus formatting and CI. The [automatic release](https://github.com/akhilvuputuri/chief-agent/actions/runs/36234286230) and separate server inspection verified `f3ab7f10bea05e436424712a03a757f8744d9c02` healthy. This accepts US Nasdaq listing segments `XNGS`, `XNMS` and `XNCM`, retaining exact identity and explicit exchange selection. Live provider lookup and quote passed; a deployed validated-dispatcher add/list check preserved owner isolation and rolled back all test watch/run/events, sending no alert. US markets were closed during verification; actual owner Telegram and threshold-triggered delivery remain separate acceptance checks. No database or Compose changes.

On 24 September 2026 SGT, [v0.3.24](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.24) was installed at exact commit `69274943db264770c1c26468dce941113eb91bce` through the independently reviewed migration-019 operator procedure. Main checks passed; the procedure reported migration 19 and healthy startup, and separate inspection confirmed `RELEASE`, gateway health, owner-only `.env` permissions, the resolved old Calendar approval, and a successful primary-calendar read after token renewal. [PR #67](https://github.com/akhilvuputuri/chief-agent/pull/67) adds parcel tracking; [PR #89](https://github.com/akhilvuputuri/chief-agent/pull/89) clarifies blocked Calendar drafts; [PR #90](https://github.com/akhilvuputuri/chief-agent/pull/90) ties failure status guidance to the current task. Real owner-approved Calendar creation and parcel tracking from a live email remain acceptance checks. GitHub's automatic release job could not start at this initial rollout because Actions reported an account payment/spending-limit block. See [Calendar incident](journey/31-calendar-authorization-failure.md) and [delivery tracker](journey/33-delivery-tracker.md).

Later on 24 September, the repository became public and a rerun of [PR #91 checks](https://github.com/akhilvuputuri/chief-agent/actions/runs/35897167907) completed the full test/build job. PR #91 merged as `4db377df1743cafe75e07ba22d288da1945248a4`; [main checks](https://github.com/akhilvuputuri/chief-agent/actions/runs/35898242145) and the [automatic release](https://github.com/akhilvuputuri/chief-agent/actions/runs/35898616558) passed for that exact SHA, with a successful deployment receipt and startup health. The preceding [PR #88 model pin](https://github.com/akhilvuputuri/chief-agent/pull/88) also received a successful [automatic release](https://github.com/akhilvuputuri/chief-agent/actions/runs/35898129290) at `2240fe1b3d868871b393874dc82776e122849da2`, and is contained in `4db377d`. The bundled main-model policy now selects `openai/gpt-6-sol`. No post-release paid model request or owner Telegram acceptance was run, so provider acceptance and response quality remain unverified. The v0.3.24 tag still points to the earlier verified migration rollout; it was not moved.

As verified on 23 September 2026 SGT, [v0.3.23](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.23) deployed `b22b09d0abca93bc6551468d0ad50ca68551f102` with successful [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/35870399160), startup health and bounded [diagnostics](https://github.com/akhilvuputuri/chief-agent/actions/runs/35871182944) reporting that exact server SHA. The bundled main-model policy is now live. Its initial `main: null` preserves the current environment-derived model; **no GPT-6 switch occurred in this release**. Future agents can pin a verified OpenRouter model in a reviewed PR and let the ordinary release deploy it. See [model deployment](deployment.md#changing-the-production-model-through-a-release) and [journal 32](journey/32-repo-controlled-model.md). This evidence is at release time; check newer releases and the current server `RELEASE` for later state.

As verified on 22 September 2026 SGT, [v0.3.22](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.22) deployed exact commit `c936d7d630831f6f0c4b27dd62c5a06141a50201`: the [release run](https://github.com/akhilvuputuri/chief-agent/actions/runs/35634079343) and authenticated exact-commit receipt report startup health. Running-container inspection confirmed the temporary 400,000-character internal ceiling with compaction still starting at 120,000. A synthetic 133,396-character continuation passed without a provider call; no failed user request was automatically resumed. This is release-time evidence, not a current health or semantic-completion claim. Check the newest release and server `RELEASE` for any later state. [Journal evidence](journey/28-context-wire-compaction.md#verified-v0322-release--22-september-2026).

The earlier Chief identity change shipped in v0.3.21; [live branding verification](journey/30-chief-rebrand.md#verified-application-release) passed. Existing server/database/plugin identifiers are retained; see [compatibility](rebranding.md). The context ceiling is only headroom: unbounded working groups and the large fixed tool inventory remain open in [issue #77](https://github.com/akhilvuputuri/chief-agent/issues/77) with a [staged plan](context-management.md).

Use [troubleshooting](troubleshooting.md) to distinguish integrated source, deployed release and private incident evidence. On 24 September 2026, the operator replaced the primary Calendar token after a confirmed `invalid_grant` and verified the server's connected account plus a primary-calendar read. That does not establish a successful live event creation: it still requires an owner-approved Telegram draft. The follow-up to [the Calendar incident](journey/31-calendar-authorization-failure.md) records the exact boundary.

Cloud harness PRs #74/#75 are merged: shared independent-review instructions, `/companion` Devin shortcut, exact-commit release receipts, and a pinned-owner/Devin-bot diagnostics comment command. Released at `f71468a` with startup health and authenticated release receipt verified; actual Devin-originated diagnostics and PR reply passed; see [workflow](cloud-agent-workflow.md) and [evidence](journey/29-cloud-agent-harness.md). Self-merge remains unverified under the reported platform restriction; schema/host rollouts remain operator-mediated.

New context incident diagnosed on 22 September: the wire-compaction patch works but accumulated current-turn groups still outgrow the internal character guard. See [measured follow-up](journey/28-context-wire-compaction.md#follow-up--22-september-2026-accumulation-remains-unbounded). Model capacity and application policy are distinct; general rolling-context remediation is not yet implemented.

# Current work and shipped baseline

Released v0.3.24 delivery tracker ([issue #64](https://github.com/akhilvuputuri/chief-agent/issues/64)): migration 019, append-only parcel history, explicit precedence between owner statements and email, and host-computed matching that asks rather than guesses. The tool surface was reduced and the capability gated to limit prompt pressure; see [deliveries](deliveries.md) and [journal 33](journey/33-delivery-tracker.md). No owner acceptance yet.

Released v0.3.20 at `c323b34`: recoverable context repacking after serialized tool results exceed the application guard. [Incident, regression and deployment evidence](journey/28-context-wire-compaction.md). Original messages/results remain stored; fixed schema footprint optimization remains separate.

Released [v0.3.19](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.19): two read-only Gmail accounts with explicit account selection, separate credentials/caches and a shared request allocation. See [runbook](google-authorization.md) and [journal](journey/27-multiple-gmail-accounts.md). Independent review and CI passed; operator rollout verified `452b4fd` healthy with migration018 and both Gmail account searches successful.

The stock watchlist from [PR #63](https://github.com/akhilvuputuri/chief-agent/pull/63) was installed with additive migration 018 during the v0.3.19 operator rollout. That initial rollout did not configure a market-data provider. Twelve Data configuration and successful live symbol/quote reads were verified on 26 September 2026; the key remains private in the host environment. The later runtime uncertainty and Nasdaq segment defects are resolved by v0.3.25/v0.3.26 and the separately reviewed exact-call reconciliation described above. See [stock-watchlist.md](stock-watchlist.md), [stock journal](journey/25-stock-watchlist.md) and [initial rollout evidence](journey/27-multiple-gmail-accounts.md#verified-release--21-september-2026).

Released scheduled routine foundation: [v0.3.15](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.15), issue #56, PRs #58/#59, migration 017. Operator rollout verified `c1f8e7088676d4ee3d041993d5e08412e4c73a70` healthy on 20 September 2026. Future domain agents should reuse the [contract/runbook](scheduled-routines.md). No live routine was created during deployment.

Released [v0.3.11](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.11) at `9c71f61d3578ae5718804b56aa281ee469d38396` ([PR #51](https://github.com/akhilvuputuri/chief-agent/pull/51)): NLB catalogue availability with the Lucky Day verdict rule, a pinned-route paced client and a CI boundary test; app-only. Owner acceptance from the phone is pending. Released [v0.3.12](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.12) at `71de810f370d109f859a845de262ae694d3e552f` by the reviewed operator rollout on 20 September 2026 (migration 16): encrypted Libby identity, phone linking ceremony, `/library` commands and `library_shelf`. The first real link is the pending acceptance experiment; record the direction Libby used in journal 22. Then approved writes (Phase 3) and the hold-ready watcher (Phase 4). Plan: [issue #41](https://github.com/akhilvuputuri/chief-agent/issues/41); behaviour: [library](library.md); journal: [22](journey/22-library-assistant.md).

Released [v0.3.14](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.14) at `dd2be311e4cbfaecd75eca64bb0bcb730abfab76`, deployed and health-verified on 20 September 2026: mailbox search returns sender, subject, date and snippet per hit instead of bare identifiers, `gmail_thread` reads a conversation in one bounded call, a 40-request per-turn ceiling is enforced in the adapter, and the model is given a Gmail operator sheet in `personal-assistance` version 3. App-only. Independent review found and fixed an unbounded conversation read that had defeated the untrusted-content warning; see the journal. Plan: [issue #53](https://github.com/akhilvuputuri/chief-agent/issues/53); contract: [Google integrations](google-integrations.md); journal: [23](journey/23-gmail-search.md). Phone acceptance and any decision about a local metadata index remain open.

Released [v0.3.10](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.10): [PR #44](https://github.com/akhilvuputuri/chief-agent/pull/44) merged persistent preparation evidence chains at `672021f2afcea620224fd9f7ce7ccfdc53b9ba89`, whose tree matches Astra-approved `b01a9226c37ea73fa0cb3140fdfb43e11fc08772`. Required checks passed. The reviewed operator rollout succeeded on 14 September 2026: exact deployed SHA verified, startup healthy and migration 15 installed. Separate read-only verification found all three existing preparation tasks retained with empty evidence chains and no active runs. The [standard release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/34773911229) passed, and the immutable v0.3.10 tag resolves to the verified deployed SHA. See the [contract](preparation.md), [rollout](preparation-rollout.md) and [review history](journey/21-preparation-chain.md). No backfill, role reanalysis or paused-task resumption is part of this release.

Previous published milestone, verified before the preparation rollout on 14 September 2026: [v0.3.9](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.9), deployed SHA `9c6335be09582432d9bf7c4a475c90f9b5e9272a`. The [release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/34764417365) and [subsequent diagnostics](https://github.com/akhilvuputuri/chief-agent/actions/runs/34769892493) succeeded at that SHA. See the [engineering journal](journey/README.md) for the chronological record, connected incidents and release closures. Deferred memory/evaluation work remains separate; real Telegram checkpoint-steering acceptance is still an open check.

Version 0.3.9 ([PR #42](https://github.com/akhilvuputuri/chief-agent/pull/42)) lets ordinary follow-ups join the same unbound run at model/tool checkpoints, preserves completed results, stops unstarted calls and separates input preparation from execution and delivery. Explicit cancellation still aborts; task-bound runs pause and hand off. See [behavior, tests and migration014 rollout](checkpoint-steering.md) and [journal 18](journey/18-checkpoint-steering.md).

The PR records final exact-head independent approval; the published v0.3.9 release records the reviewed migration014 rollout, preserved data and verified health. Its one-time operator procedure required released v0.3.8 (`d0e33365c7cec7b7cb1eb64c22de7c09d5d9a314`) as the baseline. A branch or version field alone does not prove deployment. No automatic input replay, extra allocation, active-work cancellation, data reset or paid evaluation is part of this rollout. Existing model/provider/voice/Google settings and deferred branches remain unchanged.

The entries below preserve earlier checkpoint states. The explicitly labeled v0.3.8 candidate notes preserve their original pending steps; [v0.3.8 release evidence](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.8) closes those steps, and v0.3.9 supersedes its ordinary interrupt-and-replace behavior.

# Historical v0.3.8 candidate notes: rolling conversation control

Candidate v0.3.8 on `feature/rolling-conversation` replaces implicit owner-global task routing with a foreground conversation and independently selected background jobs. Context preserves the current exchange; history search uses original messages; pending questions retain source IDs; incoming messages are persisted before waiting and can interrupt model reasoning. See [implementation, tests and migration](rolling-conversation.md) and [development journal](journey/17-rolling-conversation.md).

At the candidate stage, next release steps were independent Astra review of the PR, fix/re-review any findings, passing checks, merge, then reviewed migration013 on the existing DigitalOcean server and exact-SHA health verification. No data reset or cancellation of active user work is authorized for rollout. Existing model/provider/voice/Google integration settings remain unchanged. Deferred observable-memory and evaluation branches remain deferred.

The candidate notes above are historical. The pickup map below distinguishes released work from deferred checkpoints; check GitHub main and server RELEASE when starting later work.

# Pickup map

Status reconciled 14 September 2026; earlier baseline/checkpoint observations below retain their original dates. Historical metrics and handover snapshots are not current production queries. Verify GitHub and production diagnostics when starting an incident investigation.

## Historical released baseline — 9 September 2026

Owned TypeScript runtime; Telegram text and ElevenLabs voice; research, tasks, reminders and Sheets; read-only Gmail; Calendar queries and explicit Telegram approval for event creation; basic explicit memories; token accounting and focused context/search optimizations. GitHub checks and automatic app release are installed. Last release verified while preparing this document: `e6837c0ab0061d768ea752a42548c3921ca3c095`. Later releases supersede this historical verification.

## Observable memory checkpoint

Code: [checkpoint/observable-memory](https://github.com/akhilvuputuri/chief-agent/tree/checkpoint/observable-memory), checkpoint `2a85839`. Read its [detailed checkpoint](https://github.com/akhilvuputuri/chief-agent/blob/checkpoint/observable-memory/docs/checkpoints/observable-memory.md). This is incomplete and not deployed. Start a new working branch from that checkpoint, incorporate relevant main changes, then finish tests/review and prepare additive migration 010. Do not merge it merely because code exists.

Known remaining issues include pre-mutation error classification, dedicated provenance/ownership/revision tests, trace inclusion semantics, bounded private export, full checks and reviewed deployment. Private memory-trace workflow support in that branch is not yet installed in production. No production secrets are required to reproduce the mocked tests.

## Subsequent agreed direction

1. Python trace analysis consuming versioned exports from the actual TypeScript runtime.
2. One narrow evaluation/improvement/comparison cycle with sanitized fixtures; no broad paid eval project.
3. Image/PDF ingestion: released in PR #22 at application `eb501b3`, then routed through the isolated media specialist in v0.3.2 (current-turn image bytes remain ephemeral; PDF text is stored in `research_sources` with `source_read`). See [journey 07](journey/07-attachments.md). Remaining: owner check with a real photo and PDF, OCR or page rendering for scanned PDFs, other document types.

## Deferred work

`feature/runtime-evaluations` is an earlier, explicitly deferred candidate. Its migration 007 is not production schema. Do not merge or run paid experiments incidentally. See [checkpoint](checkpoints/runtime-evaluations.md).

Realtime voice, parallel specialist teams/shell execution and runtime self-deployment remain later milestones. The authenticated read-only Mini App and versioned canvases shipped in v0.3.5; signed Telegram launch and model-generated production-canvas acceptance remain separate checks. Claude cloud setup instructions exist, but the account connection and a Claude-originated release have not been verified.

## Handover requirements

At each checkpoint record the branch and commit, objective, implemented behavior, actual checks, known failures, migration/rollback requirements and next concrete step. Publish source without secrets. Keep private traces out of Git; link their authorized inspection procedure instead.

## Research specialist — issue #27, phase 1

Released in [v0.2.0](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.2.0) through PR #29: isolated public research, exact targets, validated source quotations, parent/child execution and cost traces, shared cancellation and budgets. No database migration or new infrastructure. See [handover](research-specialist.md) and [journal](journey/08-research-specialist.md). The [journal release closure](journey/08-research-specialist.md) records the exact deployed SHA and workflow. Media specialization later shipped in v0.3.2; Python weekly analysis (#28) remains separate work.

## Job-alignment refinement

Released in [v0.3.0](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.0) through PR #30, the job-alignment specialist implements the clarified purpose in issue #27: any selected scope of saved roles, source-backed fit/interview findings and minimum useful preparation. See [contract and operation](job-alignment.md) and [journey 09](journey/09-job-alignment.md). No migration; standalone memory/Python checkpoints remain untouched. Independent Astra approval, passing checks and exact deployment/health verification are recorded in the [journal closure](journey/09-job-alignment.md). Semantic quality and comparative cost remain unmeasured.

## Foundation review fixes

Independent Astra review of v0.2.0 found delegated search-cache isolation from its parent and a restart gap in child elapsed-time accounting. PR #31 addressed both with focused tests and shipped in [v0.2.1](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.2.1). See [review journal](journey/10-foundation-review.md). Astra re-review approved the fixed head; release/health verification passed, and dependent PR #30 incorporated the fixes before its final review/release.

## Interactive Telegram output — issue #26

Released in [v0.3.1](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.1) through PR #32, Telegram views implement phases 1/2: owner/message-bound read-only views, optional answer envelopes, grouped scheduled briefings and delivery/tap metadata. See [implementation and pickup](telegram-views.md) and [journey 11](journey/11-telegram-views.md). Mini App phase 3 subsequently shipped in v0.3.5 on the existing DigitalOcean host and free HTTPS hostname. The journal records independent approval, tests and exact v0.3.1 deployment; real-phone navigation and real-model UX acceptance remain separate.

The earlier foundation and job-alignment work above has since shipped: MR #31 / v0.2.1 and MR #30 / v0.3.0, respectively. The latter deployed `1c625cbe9dd56292347970f257513cfc7dcd9ada` in release run `34698539900`, verified healthy. The media specialist for issue #27 has since shipped in v0.3.2 (see below).

## Media specialist — issue #27, phase 2

Released in PR #33 as v0.3.2, deployed commit `10a2716b589783972a9f3f00e279a0e1d30971cf`, release run 34709810663 healthy. Image reading and targeted document questions go through the read-only specialist runner: per-turn attachment IDs, `media_delegate`/`media_report`, stored image extractions, content-hash reuse of usable results only, image-free traces and an optional `MEDIA_MODEL`. See [media processing](media-specialist.md) and [journey 12](journey/12-media-specialist.md). First real use on 12 September: a photo routed through the media child correctly; a PDF turn failed before its model call, most plausibly on the context guard, and PR #34 (v0.3.4, deployed `1e44bdb`) makes that guard keep the current message plus its newest tool group and squeeze the rest under the unchanged allowance (see cost-controls follow-up). Follow-ups: a regression test pinning the per-request ceiling, and the media test cases for wrong-quote-after-read and kind mismatch. Next: resend that PDF question after release and inspect the child trace and reported cost; consider a short follow-up test restoring the wrong-quote-after-read and kind-mismatch cases the reviewer noted. OCR for scanned PDFs remains open.

## Mini App HTTPS foundation — issue #26

The owner selected DigitalOcean and a free hostname on 13 September. PR #35 shipped [v0.3.3](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.3) with a Caddy host service initially serving a holding response at `companion.188-166-246-143.sslip.io`. See [deployment and canvas follow-up](miniapp-deployment.md) and [journey 13](journey/13-miniapp-https.md). The release records trusted TLS, redirect and restricted-route verification. Authentication, frontend, versioned canvases and agent tools subsequently shipped in v0.3.5. The HTTPS-only milestone had no DB/Compose change; ordinary app releases do not install the host Caddyfile.

## Persistent canvases — released v0.3.5, issue #26

PR #36 shipped [v0.3.5](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.5) at `677683a043e9f16d4a4bd4dc680a78b87ae9b639`, implementing the Mini App with Telegram authentication, a library of independent revisioned canvases, read-only roles, canvas tools and provenance/view traces. See [contract](canvases.md), [journal](journey/14-persistent-canvases.md) and [additive rollout](miniapp-deployment.md). Independent review, CI, operator migration/ingress installation and exact release/health verification passed. A real signed Telegram launch and a model-generated production canvas remain distinct acceptance checks. Observable memory/Python checkpoints remain separate.

## Portable plugins — released v0.3.6, issue #37

PR #38 shipped [v0.3.6](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.6) at `20564401c5130f79e2f90a8c802c32298c6c502e`. It packages general research and adds declarative import/export, a host registry, generic delegation, lazy skills and durable definition pins. See [plugin guide](plugins.md). No migration/Compose change. Job alignment/media and external vendor-format adapters remain separate; the product issue stays open. The [journal closure](journey/15-portable-plugins.md) records exact-head approval, passing checks and verified release; wider vendor compatibility and measured quality/cost improvement are not established.

## Authoritative message storage — released v0.3.7

PR #39 shipped [v0.3.7](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.7) at `099e7478ff5d33bb240740406f822e3a01e7a580`. It normalizes repeated message payloads, appends checkpoint deltas and adds bounded history loading plus owner-scoped conversation search/read. See [storage architecture and rollout](authoritative-storage.md). Migration012 and the Compose baseline were installed through the reviewed operator deployment; old-image rollback still requires legacy rehydration. No data reset or automatic trace purge; memory/wiki work remains subsequent. The [journal closure](journey/16-authoritative-storage.md) records exact approval/release evidence and measured storage reduction; it does not infer API savings. Rolling-context retrieval and independent jobs subsequently shipped in v0.3.8, followed by v0.3.9 steering above.

## Telegram topics, phase 1 — 1 October 2026

Threaded mode is on for the production bot, and users cannot create threads. Phase 1 posts the news bulletin to a **News** topic and stock alerts to a **Markets** topic, and answers a message typed in a topic in that same topic. Memory and the conversation stay shared, and everything else stays in General. See [topics in the private chat](telegram-topics.md) and [journal 52](journey/52-telegram-topics.md). Phase 1 was released as `03a1ef4`. Phase 2 creates all topics at startup and sends a message typed in the **Email** topic straight to the email agent, which saves Chief's routing call. News and Markets only give Chief a hint. Next: live acceptance for both phases.

Integration follow-up: main `a3c428e3d0050f89be89dfa31667d8600160db14` adds the released v0.3.36 conversational coding confirmation and fixed worker pin. Those changes are incorporated and remain off; no coding activation is part of gathering. Migration 026 remains unused upstream.
