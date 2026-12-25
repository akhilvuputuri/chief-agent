## The browser says when it was stopped: gateway half (24 December 2026)

- **Change, live.** A browser call that cannot connect waits up to 30 seconds for the browser to be ready, and the result says that the browser was stopped and its open pages are gone. A command that may have run is never sent again. See [journal 265](journey/265-the-browser-says-when-it-was-stopped.md).
- **Change, not live.** The browser service notices a dead page at once, refuses a command in a session with no page, and starts Chromium without the back-forward cache. These are in the browser image, which an ordinary release does not update.
- **Why.** On 24 December the browser was stopped at its memory limit during a turn, and the model was told only that the page did not answer.
- **Review.** Independent review (Claude Opus) gave APPROVE on the merged head `3b8e590e`. Hosted CI passed.
- **Release.** [PR 627](https://github.com/akhilvuputuri/chief-agent/pull/627) merged as `a3487724`; an ordinary release, with no database or Compose change. Run 51630674376 deployed it and finished at 17:05 UTC. Reported by the operator session at about 22:08 UTC: the host's release identifier was `a3487724`, and the gateway and the public browser were healthy.
- **Owed.** An operator run of `scripts/refresh-public-browser.py` on the host, with the owner's go-ahead. The scheduled refresh goes by the image's age, 28 days, and not by what changed. For the image of 20 December that means 17 or 18 January 2027 at the earliest.
- **Not measured.** How the live half behaves in a real stop.
- **To go back.** Revert the commit; there is no migration to undo.

## The stock watch at the open, and helper reports of any length (24 December 2026)

- **Change.** A regular stock quote whose daily bar is from an earlier session is recorded as `stale` and not evaluated, and the watch asks again every 15 minutes until the bar is today's. The length and list limits are gone from helper reports, except those [journal 263](journey/263-first-day-evidence.md) names as kept, and the coordinator receives an `agent_run` result whole. A refused report tells the helper to send it again.
- **Why.** On the first day of use after the December fixes, the previous close did not hold: an hour after the open it equalled the price recorded at the open for 4 of 4 stocks (measured), and one helper report was refused because a field was longer than 600 characters. That the provider still served the previous session's daily bar at the open is very likely, not proven.
- **Review.** Independent review (Claude Opus) gave APPROVE on the merged head `80ef4bab`. Hosted CI passed.
- **Release.** [PR 624](https://github.com/akhilvuputuri/chief-agent/pull/624) merged as `c2edc261`; an ordinary release, with no database or Compose change. Run 51625297150 deployed it and finished at 16:32 UTC. Reported by the operator session shortly after: the host's release identifier was `c2edc261`, the gateway was healthy, and there were no error-level log lines in the first minute.
- **Not measured.** A market open and a helper report on the new code.
- **To go back.** Revert the commit; there is no migration to undo.

## Typing for the whole turn, and a calendar card that shows its outcome (24 December 2026)

- **Change.** "typing…" is renewed until the turn ends. After a tap, a calendar card's question is replaced by the outcome, and **Check status** stays while the outcome is not known. The approval itself is unchanged. This is the first slice of PR 579. See [journal 262](journey/262-typing-stays-on-and-cards-show-their-outcome.md).
- **Review.** Independent review (Claude Opus) requested changes once (an unresolved card could lose its only Check status button), then gave APPROVE on the merged head `92b9e754`. Hosted CI passed.
- **Release.** [PR 622](https://github.com/akhilvuputuri/chief-agent/pull/622) merged as `373dda24`; an ordinary release, with no database or Compose change. Run 51624137558 deployed it and finished at 16:25 UTC. Reported by the operator session shortly after: the host's release identifier was `373dda24`, the gateway was healthy, and there were no error-level log lines in the first minute.
- **Not verified.** Nothing in it has been seen on a real phone.
- **To go back.** Revert the commit; there is no migration to undo.

## A PR waiting for the owner stops only after an hour of failed reads (24 December 2026)

- **Status.** Built and tested, not yet reviewed, merged or released. An ordinary release: no database or Compose change.
- **Code.** `src/coding/automation.ts`: the automation record has an optional `failing` field (`since`, and the latest error scrubbed); the read-failure stop measures `failing.since` instead of `waitingSince`; a tick that finishes without an error removes it; every handled error writes `coding.automation_failed` with `ref`, `phase`, `parked` and the existing error fields. `src/coding/controller.ts`: an owner continue or fix request removes `failing` with the wait reset. `src/ops-log.ts`: `parked` is an allowlisted boolean.
- **Why.** See [journal 264](journey/264-park-on-failing-reads.md). Inferred from the code, not proven: the stop on 24 December was the first error after an hour at the Merge card; the error itself was not logged.
- **To go back.** Revert the commit; there is no migration. A record written with `failing` would not parse under the old code's strict schema, so revert only with no PR job in a failed run, or remove the field from such records first.
- **Update, 24 December 2026: released.** [PR 623](https://github.com/akhilvuputuri/chief-agent/pull/623) merged as `39da00fd`. An independent reviewer approved the exact merged head with notes and no blocking finding; checks were green. The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/51626376600) succeeded at 16:38 UTC. On the host the release file names `39da00fd`, the gateway is healthy and the running `dist/coding/automation.js` contains `coding.automation_failed`. Not measured: no PR job has had a failed read since, so the new path has not run in production. The reviewer's notes, left as they are: the statement that clears `failing` after a good tick has no lease condition (it can only remove that one key), and if it fails the lease is not released and expires by itself after three minutes.

## The fixes from the December review of use (23 December 2026)

A review of two weeks of use (9–23 December 2026) produced a ranked list of faults, and the owner approved fixing them on 23 December. Ten pull requests from it are live.

| Change                                                                                                                                           | PR  | Merged as  | Reviewed head | Live in    | Release run (finished, UTC) |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | --- | ---------- | ------------- | ---------- | --------------------------- |
| Web pages and search results arrive whole ([journal 254](journey/254-web-results-cut-twice.md))                                                  | 604 | `abfbdb57` | `4fd8d7ea`    | `abfbdb57` | 51373046067 (15:48)         |
| The stock-drop watch can fire; a blocked watch says so ([journal 256](journey/256-watches-that-could-not-fire.md))                               | 605 | `801112f4` | `cbeb878f`    | `801112f4` | 51374487680 (15:55)         |
| The learner and judge read the real reply and keep the owner's words ([journal 257](journey/257-the-learner-reads-what-was-said.md))             | 606 | `2ccc0622` | `11de30dd`    | `2ccc0622` | 51376063885 (16:02)         |
| One fixed effort, reads run together, a chosen step finishes ([journal 252](journey/252-one-effort-reads-together-steps-finish.md))              | 608 | `6282da98` | `aeb3785d`    | `38661803` | 51383060388 (16:35)         |
| `open_loops` lists everything open; helper reports are not refused for form ([journal 258](journey/258-everything-open-and-reports-for-form.md)) | 611 | `4deebf87` | `55a8cfef`    | `91719cc1` | 51385467901 (16:46)         |
| Replies sent whole, sign-in as a button, script messages recorded ([journal 255](journey/255-what-reaches-the-owner.md))                         | 607 | `904defee` | `449c9ae5`    | `904defee` | 51386795815 (16:52)         |
| True tool descriptions; calendar and reminders held by Chief itself ([journal 251](journey/251-what-chief-is-told-about-its-tools.md))           | 615 | `d0c544b2` | `3d59f3a2`    | `d0c544b2` | 51388610177 (17:01)         |
| The start of older history holds still for the prompt cache ([journal 253](journey/253-history-that-holds-still.md))                             | 612 | `244f30f7` | `0d69a9b2`    | `9f29830c` | 51391984055 (17:17)         |
| Shadow decisions, the tool picker and `tools_load` removed ([journal 259](journey/259-remove-shadow-and-picker.md))                              | 617 | `32bf95f2` | `28c72b3b`    | `32bf95f2` | 51394406234 (17:28)         |
| Small faults the reviews of the others left ([journal 260](journey/260-small-faults-the-reviews-left.md))                                        | 619 | `66013b22` | `76847acc`    | `66013b22` | 51396959405 (17:41)         |

- **What PR 619 changed.** `open_loops` lists paused tasks of inactive watches and a second paused task of an active one. `/status` shows blocked watches. A refused helper report says where the quote is. Recent calendar cards have a stable order when their times tie, and a test that failed at random is fixed.
- **Owner decisions, 23 December.** Effort is fixed at medium. Chief holds the calendar and reminder tools itself, which reverses part of the coordinator-only decision of 1 October. Chief saves to memory in the turn without asking first, and may schedule its own follow-ups in a foreground turn. Approval cards are unchanged.
- **Review.** Each merged head was approved by an independent reviewer (a Claude Opus subagent that did not write the change, reading by SHA and running no tests). Changes were requested once on PRs 612 and 615 and twice on PR 607 before approval. Hosted CI passed on every merged head.
- **Release.** Ordinary releases; no database or Compose change. Three merges did not go live by their own run, because `main` had moved and the release stops unless its commit is still the head: PR 608 (run 51381930084), PR 611 (run 51384858002) and PR 612 (run 51391768757). Each went live with the next release, as in the table.
- **Host.** Reported by the operator session: after each release the host's release identifier was the "Live in" commit, the gateway was healthy, and there were no error-level log lines in the first minutes (for PR 619, the first minute; that host was read at about 17:42 UTC).
- **Measured after release.** One thing, by a read-only query: the first check of the blocked watch recorded `blocked_by:<task id>`, where earlier checks had recorded `success` (n = 1).
- **Not measured.** By about 17:30 UTC no owner conversation turn had happened since PR 608 went live, so fixed effort, cache reads, reads that run together, whole replies, the sign-in button, direct calendar tools and saving to memory in the turn have not been seen in production. The stock watch has only observations from outside its window. Each journal says what to check.
- **To go back.** Revert the commit concerned; there is no migration to undo.
- **Update, 25 December 2026.** First readings from a day with three owner turns are in journals 251, 252, 253, 255, 256, 258 and 259. The stock fix of PR 605 was half achieved; PR 624 above is meant to complete it, not yet confirmed at a market open.

## Coding jobs on Claude Sonnet 5.6 and Opus 5.6, with the Pi 1.11.0 worker image (24 December 2026)

- **Config.** `config/coding-pi.json` and `config/boxes.json` pin the worker image `sha256:b6d3fa25…` (built from `5bd1a7ed`, `pi-coding-worker-image` run 51378329404), which carries Pi 1.11.0 and the box's request for the 1-hour prompt cache (PR 599). `previousImages` keeps `5c55ed31`, `537f6c79` and `90cb1dcc`. The Pi coder is `anthropic/claude-sonnet-5.6` and the Pi reviewer `anthropic/claude-opus-5.6`; the legacy squad's reviewer in `config/coding.json` is `anthropic/claude-opus-5.6`.
- **Code.** A test ties the coding configuration to the model policy and to the installed Pi's catalogue; the refusal of an unroutable coding model names the 5.6 slugs as examples.
- **Why.** The owner asked on 23 December for the latest models. See [journal 246](journey/246-pi-1-11-and-the-5-6-coding-models.md#update-24-december-2026-the-second-step-is-live).
- **Review.** Independent review (a separate Claude Opus session) approved `771e46e9`, asked for one correction to the journal on `3a05cbe8`, and approved `f921a0f6` and the rebased heads up to the merged one, `5f51cf54`.
- **Release.** [PR 613](https://github.com/akhilvuputuri/chief-agent/pull/613) merged as `9f29830c`; `checks` run 51390888611 and `release` run 51391984055 succeeded, and `kite run release:status` reports the exact commit deployed with startup health passing. An ordinary release: no database or Compose change.
- **On the host** (read 23 December, 17:17 to 17:24 UTC): the release file names `9f29830c`; the gateway was healthy with no error line since its start; the configuration in the container names the new image, the three previous images and the 5.6 models. One coding job, created at 16:09 UTC on `5c55ed31` with the 5.5 models, was running during the release. Its model calls stopped between 17:16 and 17:19 UTC, the minutes around the gateway's restart, and resumed at 17:20 with no refused request recorded; at 17:24 it was running in its review stage, on its own image and models, with the gateway healthy and still no error line.
- **Not measured.** No job has started on the new image: no coding call to a 5.6 model, no job on Pi 1.11.0, no 1-hour cache write or read.
- **Rollback.** Not a plain revert: a job created meanwhile with 5.6 models would be moved to an image whose Pi refuses them. Go forward instead: restore the 5.5 models in the configuration and keep `b6d3fa25` listed, as `image` or in `previousImages`; and if an older image is to become current, first change the models of any job waiting at Start. The steps are in [journal 246](journey/246-pi-1-11-and-the-5-6-coding-models.md#update-24-december-2026-the-pin-and-the-56-models-second-step-tested-not-yet-released), under "Rolling back".

## The coding runtime on Pi 1.11.0 (23 December 2026)

- **Code.** `coding_runtime_pi` pins `@earendil-works/pi-ai` and `@earendil-works/pi-coding-agent` 1.11.0 (was 1.10.0) in both lockfiles; with them minimatch 11.0.13 (was 11.0.9). Pi's catalogue now lists `claude-opus-5-6`, `claude-sonnet-5-6` and `gemini-helium`. No host behaviour changes. One difference reaches every job: Pi's file tools no longer drop a leading `@` from a path.
- **Why.** A Pi job's worker refuses a model id its catalogue does not list, so the catalogue had to come before the configuration could name the 5.6 models. See [journal 246](journey/246-pi-1-11-and-the-5-6-coding-models.md).
- **Review.** Independent review (a separate Claude Opus session) approved `829e40bd`, `19c912a5` after two corrections to the journal, and each rebased head up to the merged one, `d244815d`.
- **Release.** [PR 601](https://github.com/akhilvuputuri/chief-agent/pull/601) merged as `5bd1a7ed`; `checks` run 51378210734 and `release` run 51379330078 succeeded, and `kite run release:status` reports the exact commit deployed with startup health passing. An ordinary release: no database or Compose change.
- **Worker image.** Built from `5bd1a7ed` (`pi-coding-worker-image` run 51378329404): `sha256:b6d3fa25…`, also carrying the 1-hour prompt cache setting of PR 599. Not pinned by this release; new jobs keep `sha256:5c55ed31…` until the pin is released.
- **Not read, not measured.** The host was not read after the release. No coding job has run on Pi 1.11.0 or called a 5.6 model.

## Old tool calls as one line each in older history (24 December 2026)

- **What merged.** PR 609 (`38661803`): in the older history sent with every prompt, exchanges before the last three keep their text and list each tool call on one line (tool, start of the arguments, read IDs, failure); the last three exchanges are unchanged; `historyAllowanceChars` is 80,000 (was 200,000). No model call added, no stored message changed. [Journal 248](journey/248-old-tool-calls-as-one-line.md).
- **Review.** Independent review (Claude Opus) requested changes twice: a background task's later runs lost the read IDs of large results, and the first fix for that let an excerpt be excerpted again. Both fixed with tests; the final head `ecd15016` was approved and hosted CI passed.
- **Release.** Ordinary release; no database or Compose change. Run 51383060388 deployed `38661803`. `RELEASE` reads `38661803`, gateway healthy.
- **Measured after release.** On production the older history is 77,006 characters reaching 18 owner messages (185,047 and 9 the day before).
- **Not measured.** A prompt actually sent on the new code, the cost of a turn, cache reads, and whether Chief reads an old result again when it needs one.
- **To go back.** Revert the commit; nothing stored changed.

## A secret store in Chief's home (23 December 2026)

- **Change.** API keys live as files in `~/.secrets` in Chief's home. The owner sets one with `/secret NAME value` in Telegram, and the message is deleted. Values are kept out of the home's history and redacted from tool output. Gateway code reads one with `secret(NAME)` and a script reads the file, with no Compose line or restart.
- **Why.** A new key could only live in a new Compose line, and Chief never merges or releases a PR that touches Compose. See [journal 244](journey/244-a-secret-store-in-chiefs-home.md).
- **Owner decision.** Approved on 23 December 2026 ("Yes, merge it").
- **Review.** Independent review (Claude Opus) gave REQUEST CHANGES on `bd6c4c32` (a key sent without its name stayed in the chat). After the fix it gave APPROVE on the exact head `1603b85d`. CI passed.
- **Release.** [PR 600](https://github.com/akhilvuputuri/chief-agent/pull/600) merged as `b08e702a`; an ordinary release, with no database or Compose change.
- **On the host.**
  - `RELEASE` read `b08e702a` at about 16:12 UTC, and the gateway was healthy about a minute after the restart.
  - `dist/home-secrets.js` is in the running image.
  - `~/.secrets` does not exist yet.
  - The `/.secrets/` ignore line comes with the next home snapshot.
- **Not verified.** A real `/secret` in Telegram, and a tool reading a stored key.
- **Update, 24 December 2026 (16:14 UTC on 23 December).** The store holds its first key, so the two lines above about `~/.secrets` and the ignore line no longer describe the host. An operator placed `GOOGLE_MAPS_API_KEY` over SSH, not with `/secret`, and added the `/.secrets/` ignore line by hand in the same step. In the running gateway `secret()` returns the value, so the read path is verified on production. No tool uses the key yet, and `/secret` in real Telegram is still unverified.

## Coding prompt cache: host side (23 December 2026)

- **Change.** The host validates `cache_control` (`ephemeral`, `ttl` `5m` or `1h`) and logs `coding.cache_warm_refused` when it refuses a warm call. The worker side, `PI_CACHE_RETENTION=long`, is in the same merge. See [journal 243](journey/243-coding-cache-misses.md).
- **Review.** Independent review (Claude Opus) gave APPROVE on the exact head `09bd8248`. CI passed.
- **Release.** [PR 599](https://github.com/akhilvuputuri/chief-agent/pull/599) merged as `692ddbc6`. The host side is live in `e1caa2f8` (by about 15:36 UTC), and the gateway was healthy.
- **Owed.** The worker image build and pin, which the PR 601 (Pi 1.11.0) session will do once for both changes. No pin had landed when this was written.
- **Not measured.** Any real 1-hour cache write or read.

## Claude Opus 5.6 and Gemini Helium (23 December 2026)

- **Config.** `config/model-policy.json`:
  - the main, judge and `standard` roles move to Claude Opus 5.6 (`claude-opus-5-6`, $4/$20);
  - Sonnet 5.6 is mapped;
  - Gemini Helium (`gemini-helium`, $1.50/$7.50) is Haiku 5.5's stand-in;
  - the 5.5 mappings stay for the coding configuration.

  `src/anthropic.ts` accepts both 5.6 models.

- **Why.** The owner asked on 23 December for both providers' newest models. See [journal 245](journey/245-latest-models-and-gemini-fallback.md).
- **Evidence before release.**
  - One tiny request each to Opus 5.6 and Sonnet 5.6 from the production gateway, with the adapter's settings: HTTP 200.
  - Both 5.6 slugs answered through OpenRouter.
  - Helium passed a live check through Chief's adapter.
- **Review.** Independent review (Claude Opus 5.5) approved head `86ac87e5`.
- **Release.** [PR 598](https://github.com/akhilvuputuri/chief-agent/pull/598) merged as `c55ff340`; the `checks` (51366140216) and `release` (51367706472) runs succeeded. An ordinary release: no database or Compose change.
- **On the host.** The release file names `c55ff340`; the deployed policy has the new roles and stand-ins; `model.routes` shows `geminiKey: true`.
- **Not measured.** A Chief turn on Opus 5.6.
- **Owed.** Pi coding moves to the 5.6 models with Pi 1.11.0 in PR 601 and a later pin.

## Chief reads its own traces and costs (23 December 2026)

- **What merged.** PR 597 (`b81b63b9`): `agentwatch_read`, a read-only GET of agentwatch's `/api/` with the host attaching the key; ISO times converted for the metrics route; an answer over 50,000 characters saved to a file in the home with its first 12,000 characters returned. [Journal 242](journey/242-chief-reads-its-own-traces.md).
- **Review.** Independent review (Claude Opus) approved the exact head `878116b1` with no defects; hosted CI passed.
- **Release.** Ordinary release; no database or Compose change. Run 51365098445 deployed `c06bd3d7`, which carries it. `RELEASE` reads `c06bd3d7`, gateway healthy.
- **Also that day, on the live agentwatch.** The "Daily cost" monitor's limit went from $5 to $20 at the owner's instruction: it had fired six times between 5 and 23 December on ordinary days, because a turn now costs about $0.75.
- **Not measured.** The tool has not been called by a real turn.

## Gemini is live as the fallback behind Claude (23 December 2026)

- **Change.** `compose.yaml` passes `GEMINI_API_KEY` to the gateway (one line), through the reviewed operator rollout `scripts/deploy-gemini-key.py`. The key is in the host's private `.env`. `MODEL_PROVIDER` stays `anthropic`, so Claude still serves first and Gemini serves a call only after a Claude failure before any output.
- **Why.** The owner asked on 23 December for Gemini behind Claude while the Claude quota lasts, until mid January. See [journal 240](journey/240-enabling-the-gemini-route.md) and [journal 245](journey/245-latest-models-and-gemini-fallback.md).
- **Review.** Independent review (Claude Opus 5.5) approved head `3754d452` with no required fix.
- **Release.** [PR 590](https://github.com/akhilvuputuri/chief-agent/pull/590) merged as `355f3c27`. The operator rollout printed `"healthy": true, "geminiKey": "configured"`. The later automatic `checks` (51359897374) and `release` (51360864697) runs succeeded.
- **On the host.** `RELEASE` is `355f3c27`, `/healthz` is ok, the gateway has the key (presence only), and `model.routes` shows `geminiKey: true` with every Claude role still first on `anthropic-direct`.
- **Tested.** A real fallback from a development machine: an invalid Anthropic key moved calls to Gemini with a cooldown and the owner's notice, and an invalid Gemini key moved them on to OpenRouter.
- **Not measured.** A fallback in production; none has happened yet.

## Pi coding jobs can run on Gemini; the coding runtime on Pi 1.10.0 (23 December 2026)

- **Code.** The worker picks Pi's own client from the provider's model id in its assignment: Anthropic Messages for a Claude id, Google Generative AI for a Gemini id (`nativeModel`, `coding_runtime_pi/src/model.ts`). The host has a second native route, `POST /coding/worker/:id/pi/{coder,reviewer}/v1beta/models/<id>:streamGenerateContent`, which checks the request against what Pi sends, sets the thinking level and output cap, adds the Gemini key and relays Google's stream (`src/coding/pi-gemini.ts`, `piGenerate`). A Pi job's model uses Anthropic when that is its first direct step and otherwise its Gemini mapping or stand-in, with no fallback between providers. The coding runtime pins Pi 1.10.0.
- **Why.** The Anthropic account stops being funded in mid January 2027, and Pi coding could only reach Anthropic. See [journal 241](journey/241-pi-coding-on-gemini.md) and [model providers](model-providers.md#pi-coding-on-gemini-13-december-2026).
- **Review.** Independent review (Claude Opus 5.5) approved `0d8411d9` with no required fix and approved the final head `9df3ce2d`.
- **Release.** [PR 596](https://github.com/akhilvuputuri/chief-agent/pull/596) merged as `cb0d8dd0`; `checks` run 51356685045 and `release` run 51357772335 succeeded, and `kite run release:status` reports the exact commit deployed with startup health passing. An ordinary release: no database or Compose change.
- **Worker image.** Not built from this commit. New jobs keep `sha256:5c55ed31…` (Pi 1.5.2, the Anthropic client only) until the image of [journal 246](journey/246-pi-1-11-and-the-5-6-coding-models.md) is pinned.
- **Not read, not measured.** The host was not read by the session that wrote this record. No coding request has reached the real Gemini API; journal 241 lists the live checks.

## A review comment keeps its identity when a push makes it outdated, and an approval is not feedback (23 December 2026)

- **Code.** `src/coding/github-automation.ts`: a PR comment's feedback id is hashed from its GitHub id, last edit, author, path, body and `original_line`, no longer from its current `line`; the text delivered to the coder is unchanged. A review whose state is `APPROVED` is left out of the feedback; `COMMENTED` and `CHANGES_REQUESTED` reviews and inline comments are read as before.
- **Why.** GitHub rewrites a review comment's `line` on later pushes, so a comment the coder had just fixed came back under a new id and started another round; and an approval with a body started a round that changed nothing. Measured on production, 16 November to 12 December: 8 such rounds across 4 jobs, $2.86 (15% of coding spend), 714 s of box time and 8 boots. See [journal 247](journey/247-outdated-review-comment-redelivered.md) and the update in [coding automation](coding-automation.md#pi-owner-confirmed-merge).
- **Unchanged.** An edited comment and a new comment are still delivered. A comment delivered while it was on the line it was written against keeps its id. Trusted feedback, the unresolved-thread gate and the Merge card are unchanged. No cap, wait or round count was added. No database or Compose change.
- **Open across the release.** PRs 517 and 535 have only resolved threads and no approvals (read 23 December), so nothing of theirs is delivered again.
- **Not measured.** A production job after the fix.
- **Deployment.** Not yet recorded as live. Update this entry on release.
- **Release (23 December 2026).** [PR 542](https://github.com/akhilvuputuri/chief-agent/pull/542) merged as `c06bd3d7`, a squash of the reviewed head `dc977330` (independent review, Claude Opus 5.5, approved that head; CI green on it); main's checks passed. The release workflow's first run failed its "current main" guard because it was started for `b81b63b9` (PR 597), no longer main's tip; the second run released `c06bd3d7`. The host's release file reads `c06bd3d7…` and the gateway container was healthy 50 seconds after the restart. An ordinary release: no database or Compose change. Not yet seen on a real pull request: no coding job has run since.

## A coding job can ask, answer and be read whole (13 December 2026)

- **Code.**
  - The coder's instructions (`coding_runtime_pi/src/runtime.ts`) no longer forbid asking about a plan: it builds without asking unless the owner's request asks to see a plan first.
  - A done report may carry `threads`, the coder's answer to each review thread. Once CI has passed on the PR's head, `CodingAutomation.answerThreads` (`src/coding/automation.ts`) posts the replies and resolves the threads the coder marked, each answer once, from `thread-answer:` events.
  - Cards show the coder's summary and question whole.
  - `inspect` (`src/coding/github-automation.ts`) no longer reads the "Devin Review" status; CI on the exact head decides.
- **Why.** A review of coding job cd6b97b4 (PR 584) found the job could not show a plan the owner asked for, lost a question to a cut, was reported as passed by a review that never ran, and waited eleven hours on review threads nothing could close. The owner asked for the fixes and decided on 13 December to take Devin out of the gate. See [journal 238](journey/238-what-a-coding-job-could-not-say-or-do.md).
- **Review.** Independent review (Claude Opus 5.5) asked for changes on the first version (it could resolve again a thread a person had reopened, and could drop a later answer), approved `57d4e643` with one more case to fix, approved `1b9378d5`, and approved the final `e4d054f6`. The merged head differs from that only by a docs-only change on main.
- **Release.** [PR 586](https://github.com/akhilvuputuri/chief-agent/pull/586) merged as `8c519aad`; it went out in `1dfd6f6d` (`checks` run 49072961110, `release` run 49073350903). The worker image `sha256:5c55ed31…` (`pi-coding-worker-image` run 49072671060) was pinned by [PR 592](https://github.com/akhilvuputuri/chief-agent/pull/592), merged as `5f8fe019`; it went out in `e191b88e` (`checks` run 49074827875, `release` run 49075238951). Both times the release for the merge commit itself stopped because main had already moved. No database or Compose change.
- **Worker images.** `previousImages` keeps `537f6c79` and `90cb1dcc`. The pin's reviewer found that dropping `90cb1dcc` can stop the gateway from starting if a job on it is active at the restart, and the host was not read.
- **Not read.** The host: SSH was refused in the releasing session.
- **Not measured.** A real job using any of this; whether GitHub lets Chief's App resolve a review thread.
- **Rollback.** A host rolled back to before `8c519aad` refuses the saved state of a job whose worker has written `threads`; close such jobs first.

## Hydrogen stands in for Haiku on the Gemini step (13 December 2026)

- **Config.** `config/model-policy.json` maps `google/gemini-4-hydrogen` → `gemini-4-hydrogen` ($1.50 input, $7.50 output, $0.075 cached read per million tokens, reported list prices) under `providers.gemini.models`, and Haiku 5.5's stand-in is now Hydrogen. Opus and Sonnet keep Neon.
- **Why.** The owner decided it on 13 December, after the review noted that Neon is about 30 times Haiku's list price and Haiku is the default tier for child agents; Hydrogen is about 15 times. See the dated note in [journal 239](journey/239-gemini-direct-provider.md#follow-up-and-next-iteration).
- **Review.** Independent review (Claude Opus 5.5) approved head `bac3abb5`.
- **Release.** [PR 591](https://github.com/akhilvuputuri/chief-agent/pull/591) merged as `1dfd6f6d`; `checks` run 49072961110 and `release` run 49073350903 succeeded. An ordinary release: no database or Compose change.
- **On the host.** The release file names `1dfd6f6d`; the deployed policy has both Gemini models and the three stand-ins; `model.routes` shows `geminiKey: false`, the main, standard, fast, judge and media routes on `anthropic-direct` and the second judge on `openrouter`.
- **Inert, and not measured.** No Gemini key reaches the gateway, and neither Neon nor Hydrogen has been called on the real API.

## Gemini direct provider and the provider chain (13 December 2026)

- **Code.** `src/gemini.ts` is a direct adapter for the Gemini Developer API (`streamGenerateContent`, Google AI Studio key). `src/model-router.ts` gives each model an ordered chain, Anthropic direct, Gemini direct, OpenRouter; only a failure before any output moves on, and each direct provider has its own cooldown. `config/model-policy.json` maps `google/gemini-4-neon` under `providers.gemini` and names it as the stand-in for the three Claude slugs. `MODEL_PROVIDER` gains `gemini`, which starts the chain at Gemini.
- **Why.** The owner asked on 13 December for Gemini as a third pathway, in the order Anthropic, Gemini, OpenRouter, with an easy switch. See [journal 239](journey/239-gemini-direct-provider.md) and [model providers](model-providers.md#gemini-direct-and-the-provider-chain-13-december-2026).
- **Review.** Independent review (Claude Opus 5.5) asked for one change at `64656f06` (the Gemini cooldown was keyed by the requested slug, not the model that serves the step) and approved heads `e480ce54`, `434dea5e` and `59d4b83a`.
- **Release.** [PR 588](https://github.com/akhilvuputuri/chief-agent/pull/588) merged as `f6023fe3`; `checks` run 49067690367 and `release` run 49068088217 succeeded. An ordinary release: no database or Compose change.
- **On the host.** The release file and the running gateway name `f6023fe3`; `model.routes` shows `geminiKey: false` and the same routes as before.
- **Inert.** Compose does not pass `GEMINI_API_KEY`. Enabling needs one Compose line and the key in the host's `.env` through a reviewed operator rollout, which is prepared on branch `ops/gemini-key-rollout` and not merged.
- **Not measured.** Any call to the real Gemini API. The adapter is tested with mocked responses only; the list of what a live check must confirm is in the journal.
- **Known limits.** Pi coding jobs need a direct Anthropic route, so `MODEL_PROVIDER=gemini` stops Pi coding. Haiku 5.5's stand-in is Neon, about 30 times Haiku's list price. The computed cost does not model the cache-write charge Google announced for 12 January 2027.

## A routine's command may stop its own routine (13 December 2026)

- **Code.** `RoutineTools.call` in `src/routines.ts` allows a `routine_update` from a routine's command on its own routine, and nothing else from a command with no turn. `RoutineScheduler` keeps a command's output when that command stopped its own routine. `src/runtime.ts` tells the model. `evals/replay/run.ts` reports a scenario stopped by its own spending ceiling as such.
- **Why.** The replay run of 8 December found that a finished check could not switch itself off, and the owner decided on 13 December to allow it. A live run then showed the message was lost when a script reported and stopped in one run. See [journal 237](journey/237-a-command-stops-its-own-routine.md).
- **Review.** Independent review (Claude Opus 5.5) found the code correct at head `68fcbff6` and asked for two corrections to the journal; it approved head `bc8a9d3e`.
- **Release.** [PR 585](https://github.com/akhilvuputuri/chief-agent/pull/585) merged as `f6eca1bd`; `checks` run 49065140629 and `release` run 49065479527 succeeded. An ordinary release: no database or Compose change.
- **On the host.** All seven containers healthy, no gateway warning or error; the running gateway names `f6eca1bd` and its built code has the new rule.
- **Not measured.** A routine in production stopping itself.
- **Known limits.** The allowance is the whole of `routine_update` on the routine's own routine, the command included. If a command changes its routine and the owner then stops the routine during the same run, the command's output is still acted on once.

## A stand-in for Telegram (8 December 2026)

- **Code.** `TELEGRAM_API_ROOT` (optional, `src/config.ts`) sets the Bot API's address, used when building the bot and for file downloads (`src/telegram.ts`). `evals/replay/fake-telegram.ts` is a stand-in Bot API, and the replay world can start Chief's real bot and polling loop against it (`evals/replay/world.ts`, `--telegram` in `run.ts`). `tests/telegram-self-test.test.ts` has four tests with a scripted model.
- **Why.** The owner asked on 8 December for a way to test Chief through Telegram without testing by hand, and chose this first. See [journal 236](journey/236-a-stand-in-for-telegram.md).
- **Results.** The four tests pass in the ordinary checks. One live run of the six replay scenarios through the stand-in passed 6 of 6 for $0.69.
- **Review.** Independent review (Claude Opus 5.5) approved head `57587b09` with three notes on wording, and approved head `9a1fc1d1` with them taken.
- **Release.** [PR 582](https://github.com/akhilvuputuri/chief-agent/pull/582) merged as `57eb610e`; `checks` run 47986442280 and `release` run 47987089868 succeeded. An ordinary release: no database or Compose change.
- **On the host.** All seven containers healthy, no gateway warning or error. The new setting is unset in the running gateway.
- **Found by the live run, not changed.** A routine's command cannot change or cancel its own routine; the question is with the owner.
- **Known limits.** It shows nothing that only real Telegram does. Voice notes, cards other than a watch's, and the gateway's own code for sending background messages are not covered.

## A restart keeps a watch's check that had not begun (8 December 2026)

- **Code.** `recoverRuntime` in `src/execution.ts` no longer excludes a watch's investigation from the background tasks it keeps at start-up. One that was launched and had not started stays queued; one under way is paused as before.
- **Why.** A paused investigation blocks its watch from starting another until the owner continues or cancels it, so a release could stop a watch. The owner decided on 8 December that watches should keep working. See [journal 235](journey/235-a-restart-keeps-a-watchs-check.md).
- **Review.** Independent review (Claude Opus 5.5) approved head `558980bd`, asked for one sentence in the journal to be corrected, and approved head `803e5584`.
- **Release.** [PR 580](https://github.com/akhilvuputuri/chief-agent/pull/580) merged as `797064a2`; `checks` run 47978396095 and `release` run 47979034787 succeeded. An ordinary release: no database or Compose change.
- **On the host.** All seven containers healthy, no gateway warning or error. Nothing was queued at that restart.
- **Not measured.** A release that keeps a watch's investigation.

## Older conversation from the cache (7 December 2026)

- **Code.** `src/context.ts` puts the exchange index just before the owner's message and returns `cacheBreaks`, the end of older history and of the previous exchange; `translate` (`src/anthropic.ts`) and `cacheHints` (`src/model.ts`) mark them. Both routes use four explicit marks: the opening system message, the two breaks and the last block before the state message. The owner-message mark and OpenRouter's top-level mark are gone.
- **Why.** The index changes every turn and sat ahead of older history, so each new owner message wrote older history and the previous exchange to the cache again. See [journal 234](journey/234-older-conversation-from-the-cache.md).
- **Tests.** `tests/context-cache.test.ts` builds two consecutive owner messages through `HistoryStore`, `context()` and both adapters and checks the prefix at turn N's end-of-exchange mark equals the prefix at turn N+1's end-of-older-history mark. `evals/context` visibility mode was unchanged (31/36 visible, 36/36 reachable).
- **Review.** Independent review (Claude Opus 5.5) approved head `8ba12005` and asked for two limits to be documented (steered messages, groups skipped near the allowance); it approved the follow-up head `92d54f51`.
- **Release.** [PR 577](https://github.com/akhilvuputuri/chief-agent/pull/577) merged as `2d582259`; `checks` run 47795468483 and `release` run 47796367970 succeeded; `release:status` reports the exact commit deployed with startup health passed. An ordinary release: no database or Compose change.
- **Not read.** Production logs: the log reader was refused in the releasing session (invalid security token).
- **Not measured.** Cache reads after the release; an effort change between messages still misses.

## A replay suite (5 December 2026)

- **Code.** `evals/replay`: a whole Chief on synthetic ground (`world.ts`), six scenarios checked from their outcomes (`scenarios.ts`) and a paid runner with a spending ceiling (`run.ts`, `kite run eval:replay`). `tests/replay-eval.test.ts` runs the scenarios against scripted models. Nothing under `src/` changed.
- **Why.** The upgrade plan's Phase 7: run the requests Chief got wrong again, automatically. The owner approved the paid suite (D10) on 5 December. See [journal 233](journey/233-a-replay-suite.md).
- **Results.** Two full runs on `anthropic/claude-opus-5.5` passed 6 of 6, at about $0.65 a run; about $1.48 was spent in all. One earlier single run of `file-undo` failed on an error whose cause was not captured.
- **Review.** Independent review (Claude Opus 5.5) approved head `dea5ec08` and asked for one fix, a check that could pass on the wrong wording; it approved the fix at head `484d2b95`.
- **Release.** [PR 575](https://github.com/akhilvuputuri/chief-agent/pull/575) merged as `0d67a927`; `checks` run 47507531342 and `release` run 47507943838 succeeded. An ordinary release: no database or Compose change.
- **On the host.** All seven containers healthy, no gateway warning or error.
- **Not measured.** A pass rate over many runs; the same scenarios on the code before 2 December.

## The restart log line carries the count of kept tasks (5 December 2026)

- **Code.** `keptQueuedTasks` is in the operational log's field list (`src/ops-log.ts`), so `runtime.recovered` writes it.
- **Why.** The release of PR 573 logged the line without the count: the log writes only fields its list names. See [journal 232](journey/232-a-restart-keeps-work-that-had-not-begun.md).
- **Review.** Independent review (Claude Opus 5.5) found the fix right and asked for evidence that nothing had been queued at PR 573's restart, which the log line could not show. Database counts were read and recorded; it approved head `2784a629`.
- **Release.** [PR 574](https://github.com/akhilvuputuri/chief-agent/pull/574) merged as `e5e59664`; `checks` run 47506033516 and `release` run 47506449008 succeeded. An ordinary release: no database or Compose change.
- **On the host.** All seven containers healthy, no gateway warning or error. The line carried `keptQueuedTasks` 0 and no `dropped` field.

## A restart keeps background work that had not begun (5 December 2026)

- **Code.** `recoverRuntime` in `src/execution.ts` leaves a background task queued at start-up when it had not started: status queued, no pass run and no run attached. Everything else is paused as before.
- **Why.** Every release paused every background task, so a routine's occurrence or a `chief wake` turn queued just before one never ran. The owner decided the change on 5 December. See [journal 232](journey/232-a-restart-keeps-work-that-had-not-begun.md).
- **Review.** Independent review (Claude Opus 5.5) requested one correction to the journal (what happens to a paused watch) and approved head `f2ea7f98`.
- **Release.** [PR 573](https://github.com/akhilvuputuri/chief-agent/pull/573) merged as `81d7ff13`; `checks` run 47504648193 and `release` run 47505071648 succeeded. An ordinary release: no database or Compose change.
- **On the host.** All seven containers healthy, no gateway warning or error. Nothing was queued at that restart: the database shows no background task created in the hour before it and none whose first run came after it.
- **Found on the host.** The start-up line did not carry `keptQueuedTasks`: the log's field list did not name it, so it was dropped. Corrected in `src/ops-log.ts`, not yet released.
- **Not measured.** A release that keeps a queued task.
- **Known limit.** A release still pauses a watch's investigation, and that watch starts no new one until the owner continues or cancels it.

## A routine command's tool calls in the traces (4 December 2026)

- **Code.** `bridgeCall` in `src/agent.ts` starts a trace for the run the host creates when a routine's command first calls a tool, under the service `chief-command`; the scheduler in `src/routines.ts` ends it when the command returns.
- **Why.** Those calls were recorded in the database and dropped from the trace export, since the run never had a trace. See [journal 231](journey/231-a-commands-calls-in-the-traces.md).
- **Review.** Independent review (Claude Opus 5.5) approved head `dfbd30f1` with nothing to fix.
- **Release.** [PR 570](https://github.com/akhilvuputuri/chief-agent/pull/570) merged as `d482a618`; `checks` run 47213767841 and `release` run 47214895802 succeeded. An ordinary release: no database or Compose change.
- **On the host.** All seven containers healthy, no gateway warning.
- **Not measured.** A trace of a routine's command in production.
- **Known limit.** Calls from a job a command left running after it returned are not exported, or are exported without their run's span.

## What is waiting on the owner, as a tool (3 December 2026)

- **Code.** `open_loops`, a read tool (`src/tools.ts`, `src/protocol.ts`): it returns the coding jobs that need the owner, the monitoring proposals never confirmed and Chief's own unanswered questions, the same lists a conversation turn is shown.
- **Why.** Only a conversation turn was shown these, so a scheduled check could not see them. A routine's run can now read them, and a routine's command can with `chief tool open_loops` and no model turn. See [journal 230](journey/230-what-is-waiting-as-a-tool.md).
- **Review.** Independent review (Claude Opus 5.5) approved head `e04c5c3e` with nothing to fix.
- **Release.** [PR 568](https://github.com/akhilvuputuri/chief-agent/pull/568) merged as `f1b272cd`; `checks` run 47116124893 and `release` run 47117013923 succeeded. An ordinary release: no database or Compose change.
- **On the host.** All seven containers healthy, no gateway warning.
- **Not measured.** The tool called in production. No proactive check exists yet: it is a routine Chief creates when asked, and how often is the owner's decision D9.

## A weekly report of how Chief is doing (3 December 2026)

- **Code.** `scripts/weekly-signals.sql` and `tests/weekly-signals.test.ts`: eight read-only queries over the last eight weeks (how turns ended, calls that did not succeed by tool and code, owner messages that signal a miss, replies that push work back, use of the shell, file tools and `chief` commands). It prints no text. No runtime code. See [journal 229](journey/229-weekly-signals.md).
- **Review.** Independent review (Claude Opus 5.5) requested changes on head `f5899037` (a turn that never replied was counted with the reply before it), then approved `d0077bde`.
- **Merged.** [PR 567](https://github.com/akhilvuputuri/chief-agent/pull/567) as `72040e19`; `checks` run 47109361722 and `release` run 47110222697 succeeded, redeploying the same application.
- **First run.** Read-only against production on 3 December. Keep its output off the repository.

## A command asks for a turn (3 December 2026)

- **Code.** `commandWaker` in `src/tool-bridge.ts` and `chief wake` in `bin/chief`: a command queues a background turn of Chief's own whose request is the script's text. Such a run is treated as a routine's run is (`src/agent.ts`, `src/routines.ts`, `src/main.ts`): quiet on the way, allowed to finish with nothing sent, its task done once it has answered, its reply labelled.
- **Why.** Only a routine's command could start a model turn, by printing. A job left running from a conversation could not have Chief look at its result. See [journal 228](journey/228-a-command-asks-for-a-turn.md).
- **Review.** Independent review (Claude Opus 5.5) approved head `6fcda991` with notes, then the corrected head `907cad49`.
- **Release.** [PR 565](https://github.com/akhilvuputuri/chief-agent/pull/565) merged as `a6c420d8`; `checks` run 47104769259 and `release` run 47105535036 succeeded. An ordinary release: no database or Compose change.
- **On the host.** All seven containers healthy, no gateway warning. The `chief` command in the container has `wake`.
- **Not measured.** A wake from a command in production.
- **Known limits.** A restart pauses queued and running background tasks, so a wake can be lost. A woken turn that does not end with an answer stays paused.

## A command tells the owner something (3 December 2026)

- **Code.** `commandNotifier` in `src/tool-bridge.ts` and `chief notify` in `bin/chief`: a command sends the owner one message through the bridge and prints nothing. It goes out through `sendWorkMessage`, to the general chat, under a line naming the routine or saying a command sent it; waiting approval cards go out with it.
- **Why.** A routine's command could send only its whole output, and a job left running in the background could not reach the owner at all. See [journal 227](journey/227-a-command-tells-the-owner.md).
- **Review.** Independent review (Claude Opus 5.5) approved head `4a38c4cd` with three notes, then the corrected head `f2352f20`.
- **Release.** [PR 563](https://github.com/akhilvuputuri/chief-agent/pull/563) merged as `dfef56eb`; `checks` run 47097954803 and `release` run 47098796042 succeeded. An ordinary release: no database or Compose change.
- **On the host.** All seven containers healthy, no gateway warning. The `chief` command in the container has `notify`.
- **Not measured.** A message sent from a command in production.

## A command calls Chief's tools (3 December 2026)

- **Code.** `src/tool-bridge.ts` and `bin/chief`: `chief tool NAME 'JSON'` in a shell command or a routine's command asks the gateway, over a Unix socket in its own container, to run one of Chief's tools. `Assistant.callScoped` holds the checks a model's call gets, and the bridge uses it too. Calls are recorded in `runtime_calls` under the run; a routine's command gets a run that takes the occurrence's id.
- **Why.** A command holds no credential, so a script could reach only what is public, and anything needing Gmail or the calendar needed a model turn at every run. See [journal 226](journey/226-a-command-calls-chiefs-tools.md).
- **Review.** Independent review (Claude Opus 5.5) requested changes on head `a5769ab9` (a write that never ran was marked as having an unknown outcome), then approved `4e8578ef` and the final head `aa0e4ba7`.
- **A hosted failure, traced.** One test failed on Linux runners with an uncaught `write EPIPE`. A probe showed the test closing the bridge about 2 ms before its client's write was acknowledged, although the bridge had read every byte; the test helper was corrected. The error came from the test's client side. Nothing was found in the bridge that the `chief` command could hit, and its own oversized-request test passed on Linux throughout.
- **Release.** [PR 561](https://github.com/akhilvuputuri/chief-agent/pull/561) merged as `45499884`; `checks` run 47093852385 and `release` run 47094485416 succeeded. An ordinary release: no database or Compose change; the image gains `bin/chief`.
- **On the host.** All seven containers healthy, no gateway warning. `chief` is on the container's PATH and the socket exists for the gateway's user only.
- **Not measured.** A tool called from a command in production.
- **Not built.** `chief notify`. When a quiet scheduled command asks for an approval, its card is sent only with the owner's next exchange; Chief is told to make such a command print.

## Skills Chief writes itself (3 December 2026)

- **Code.** `src/home-skills.ts`: with the persistent home, each of Chief's turns lists the folders in `~/skills` that hold a `SKILL.md` (name, description, file) in the runtime context, with a note on what skills are. Chief writes a skill with the file tools or the shell and reads one with `file_read`. With a home, `skill_draft`, `skill_evaluate` and `skill_activate` are not offered.
- **Why.** Chief could work out a method with a script but had nowhere to keep it for a later conversation, and a skill was text only and waited for `/approve`. The owner decided on 3 December that skills Chief writes itself need no approval. See [journal 225](journey/225-skills-chief-writes-itself.md).
- **Review.** Independent review (Claude Opus 5.5) approved head `01818973` with one item to fix, then the corrected head `a4c7bf7a`.
- **Release.** [PR 559](https://github.com/akhilvuputuri/chief-agent/pull/559) merged as `76dc0c62`; `checks` run 47073261708 and `release` run 47074130062 succeeded. An ordinary release: no database, Compose or image change.
- **On the host.** All seven containers healthy, no gateway warning. The home holds no skill yet.
- **Not measured.** A skill written, listed or used in production.
- **Not built.** First skills shipped with the release: Chief writes each from a real request.

## File tools and history for Chief's home (3 December 2026)

- **Code.** `src/home-files.ts`: `file_read`, `file_write` and `file_edit`, a text file by its path. `src/home-history.ts`: with the persistent home, the host commits what changed in `/home/chief` after every shell command and file write (files up to 5 MiB that `~/.gitignore` does not list). `src/observations.ts`: the shell and `file_read` have their own projection limits.
- **Why.** Chief could only write a file through a quoted shell command, had no undo for what it wrote, and a shell output over 12,000 characters reached the model without its end or the name of the file holding the rest. See [journal 224](journey/224-file-tools-and-history-for-the-home.md).
- **Review.** Independent review (Claude Opus 5.5) approved head `3932156e` with five should-fix items, then the corrected head `d1ad8ab3`.
- **Release.** [PR 557](https://github.com/akhilvuputuri/chief-agent/pull/557) merged as `123796e7`; `checks` run 47052713028 and `release` run 47053506543 succeeded. An ordinary release: no database, Compose or image change.
- **On the host.** All seven containers healthy, no gateway warning. The home holds no file and no repository yet; the first shell command or file write makes it.
- **Not measured.** A file tool, a snapshot or an undo in production.
- **Not built.** A backup of the home: the nightly backup stays on the same host, and a copy off the host is the owner's decision.

## The nightly backup encrypts as a stream (3 December 2026)

- **Code.** `deploy/backup-database.sh`: `-stream` on the `openssl cms -encrypt` command. `tests/backup-script.test.ts`: a round trip with the script's own options. `src/file-space.ts`: a file's type is guessed from its name when a tool gave only the generic one.
- **Why.** The encryption read the whole 1 GB dump into memory on the 2 GB host: a 962 MB peak, all swap used, and every application container failing its health checks for 12 to 16 minutes each morning around 11:20 Singapore time. See [journal 223](journey/223-the-backup-held-the-dump-in-memory.md).
- **Review.** Independent review (Claude Opus 5.5) approved head `a1cb32c3` and repeated the measurements.
- **Release.** [PR 555](https://github.com/akhilvuputuri/chief-agent/pull/555) merged as `988ad100`; `checks` run 47030778182 and `release` run 47031413095 succeeded. An ordinary release. On the host the script the unit runs matches the merged one by SHA-256.
- **Not measured.** The backup on the new script: its first run is 4 December, about 03:17 UTC. A restore of a real streamed backup with the real key.
- **For a restore.** Decrypting a dump of this size takes about 4 GB of memory, on the operator's Mac as before.
- **Unchanged.** The unit, the timer, the recipient key, the cipher, fourteen days kept on the host.

## Files in and out of Chief's home (3 December 2026)

- **Code.** `src/file-space.ts`: with a home, the file space is `~/files` and a `fileId` is a path. `src/telegram.ts`, `src/attachments.ts`: files the owner sends are kept in `~/inbox`, and a type that was refused, or a scanned PDF, reaches the model as a file. `src/runtime.ts`, `src/tools.ts`, `src/browser-tool.ts`, two core skills: the descriptions and notes for a home. `src/protocol.ts`: a `fileId` is any string of up to 1,000 characters.
- **Why.** A file the owner sent never reached the machine, a file the shell made could not be sent, and a file a tool made could not be worked on. See [journal 222](journey/222-files-in-and-out-of-the-home.md).
- **Review.** Independent review (Claude Opus 5.5) approved head `2a2ec63f` with one should-fix item and the corrected head `8f3ee984`.
- **Release.** [PR 554](https://github.com/akhilvuputuri/chief-agent/pull/554) merged as `8b2fb408`; `checks` run 47028926715 and `release` run 47029533214 succeeded. An ordinary release with no database or Compose change. On the host the gateway is healthy, carries the new code and logged no warning.
- **Not measured.** A file sent to or from Chief in production.
- **Unchanged.** The 20 MiB bound per file through the file tools; the vault; approvals; a host without the home.

## Six fixes found by reading traces (3 December 2026)

- **What merged.** PR 546 (`1106a0ef`): follow-ups and dates in traces. PR 547 (`ae17a238`): the repair accepts a note that spells out shorthand, counts a night with no accepted decision as a try, and a host-supplied date is not an unquoted number. PR 550 (`4326f526`): helper reports accept what is valid, and an interrupted helper returns its work. PR 549 (`a9435672`): a watch can say it could not check, states what it can reach, and its report takes flat fields; tool schemas carry their field descriptions. PR 551 (`d5df7929`): each turn's state shows approval cards and coding jobs as they are. PR 548 (`be32b61f`): a PDF is filed in the vault on its caption or an active collection, not on content alone, and a bot-check page is not a read. Journals [216](journey/216-helper-reports-accept-what-is-valid.md) to [221](journey/221-a-note-may-spell-out-shorthand.md).
- **Review.** Independent review (Claude Opus 5.5) approved the exact head of each. It requested changes once, on PR 548, for a bot-check phrase that matched ordinary help pages; hosted CI then failed PR 548 on a gathering test that still stated the old routing rule. Both were fixed and re-approved.
- **Release.** Ordinary releases; no database or Compose change. The six merged within half an hour, so releases for superseded commits stopped at "verify current main", as designed. Run 47015955799 deployed `a9435672` (PRs 546, 547, 550, 549) and run 47018117405 deployed `be32b61f` (PRs 551, 548). Read back at 02:21 UTC: `RELEASE` is `be32b61f`, gateway healthy.
- **Not measured.** No owner turn, helper run, watch or repair night had used any of it when this was written.
- **Behaviour the owner may want back.** An uncaptioned invoice PDF now takes the ordinary document path: its text can enter history and no original file is kept. A watch may read `https` links named in its confirmed spec. Both are one-line reversals.

## A home that lasts, and scheduled commands (3 December 2026)

- **Code.** `compose.yaml`: a named volume `chief-home` at `/home/chief` in the gateway and `CHIEF_HOME`. `Dockerfile`: the directory, owned by the gateway's user, and `PIP_BREAK_SYSTEM_PACKAGES=1`. `src/main.ts`, `src/shell-tool.ts`, `src/runtime.ts`: the shell's home is that volume when it can be written, and the description says which home the model has. `db/038_script_routines.sql` (additive columns), `src/protocol.ts`, `src/routines.ts`: a routine may carry a command that the host runs at each occurrence with no model turn; a printed result is sent as it is or wakes Chief, as `on_output` says, and a failed command always wakes Chief; a quiet run's line is kept on its occurrence.
- **Why.** Nothing Chief wrote survived a release, and every scheduled check was a model turn. See [journal 215](journey/215-a-home-that-lasts-and-scheduled-commands.md), [the shell](shell.md) and [scheduled routines](scheduled-routines.md).
- **Unchanged.** The gateway is read-only apart from the volume, non-root and without added capabilities; approvals and the integration rules; Postgres is not restarted.
- **Not built.** A backup of the home, history, file tools, pruning of occurrence rows.
- **Not measured.** Anything in the container: the image could not be run where this was built, so the rollout script checks the home before it keeps the release.
- **Deployment.** Needs the operator rollout `scripts/deploy-chief-home.py` (migration 038 and the Compose change). Not merged or rolled out. Update this entry on release.

> **Update, 3 December 2026: live.** [PR 543](https://github.com/akhilvuputuri/chief-agent/pull/543) merged as `4ce7d90b` after an independent review (Claude Opus 5.5) approved head `a921cf0a` with two should-fix items and then the corrected head `46fb8682`. The owner approved the merge and rollout; `scripts/deploy-chief-home.py` ran from baseline `5b34e14b` and reported the commit deployed, healthy, at migration 38. `checks` run 47011563852 and `release` run 47012268167 then succeeded. The host reports `4ce7d90b`, a healthy gateway with no warning or error, `/home/chief` owned by the gateway's user on the disk, and `pip install` falling back to it. After review: a silent woken run keeps the command's result, a failed command path closes its occurrence, a routine stopped mid-command acts on nothing, and the gateway refuses to start without migration 038. Nothing has used the home or a scheduled command yet. The host's disk is at 84%.

## Quiet, frequent scheduled runs (3 December 2026)

- **Code.** `src/schedule.ts`: no hourly minimum; any interval of a minute or more and any five-field cron expression, for routines, reminders and watch schedules. `src/answer.ts`, `src/agent.ts`, `src/routines.ts`: `finish_turn` takes `silent`, which the host honours only for a routine's run that ended with an answer and has no approval waiting; nothing is then saved for sending and the task is done. `src/routines.ts`: a routine's run may change or cancel its own routine; an earlier run that failed no longer blocks the next one and is cancelled as it launches, while one that is queued, running or waiting for the owner still does; a routine that keeps failing reports it once; the scheduler records the routine on the task it creates. `plugins/registry.json`: the routine tools are no longer delegated, so the coordinator has them. `src/main.ts`: no typing indicator or progress messages for a routine's run. `src/work-worker.ts`: three background turns at once in place of one. `src/shell-tool.ts`: the command's output pipes have an error listener.
- **Why.** With the shell a run can read a public endpoint, but "check every few minutes and tell me when it changes" still could not be a routine. See [journal 214](journey/214-quiet-frequent-scheduled-runs.md) and the update in [scheduled routines](scheduled-routines.md).
- **Unchanged.** A routine cannot be created or changed from a background run other than its own; approvals; the run allocation. No database or Compose change.
- **Not built.** Scheduled commands with no model turn, a stored note for a quiet run and pruning of old occurrence rows, which need a database change.
- **Not measured.** A real routine in production that polls and stays quiet; the token cost of a quiet run; three background turns at once on the host.
- **Deployment.** Not yet recorded as live. Update this entry on release.

> **Update, 3 December 2026: merged, not yet live.** [PR 541](https://github.com/akhilvuputuri/chief-agent/pull/541) merged as `59e72659` after an independent review (Claude Opus 5.5) approved head `21e83417`. Main's `checks` run 46929641682 failed in "publish gateway image" at its `ghcr.io` login, so the `release` run was skipped, and GitHub never started the re-run that was requested. The host still reports `baa8f5e2`. The commit goes out with the next merge to main; see [journal 214](journey/214-quiet-frequent-scheduled-runs.md).

> **Update, 3 December 2026: live.** [PR 544](https://github.com/akhilvuputuri/chief-agent/pull/544) merged as `5b34e14b`; `checks` run 47000236100 and `release` run 47000910697 succeeded. The host reports `5b34e14b`, which contains this change, and a healthy gateway with no warning or error in its first twenty minutes. No routine has run on it yet.

## Chief gets a shell (2 December 2026)

- **Code.** New `shell` tool for the coordinator (`src/shell-tool.ts`): `bash -c` in the gateway container, in its own process group, with a model-chosen timeout (120 s by default, 600 at most); exit code, stdout and stderr returned, a non-zero exit being a result; long output saved to a file (up to 20 MiB of each stream) with its start and end shown; a failure to write that file is reported and never thrown. It is a core tool, outside the uncertain-write lock, never retried by the host and never granted to a plugin agent. The command's environment omits secret-named variables and `DATABASE_URL`, and returned output has the host's secret values and credential shapes removed. "No shell" is removed from the coordinator's instructions.
- **Image.** `Dockerfile` installs `curl`, `jq`, `git`, `python3` with `pip` and `venv`, `ripgrep`, `unzip` and CA certificates. No Compose or database change: the container stays read-only and non-root, and the scratch home is under its memory-backed `/tmp`, which is mounted `noexec` (scripts run through `bash` or `python3`; compiled Python packages do not import there).
- **Why.** The owner decided on 30 November that Chief owns the always-on machine it runs on and should be able to run anything there, after a request failed because nothing Chief had could call a public endpoint from a command. `AGENTS.md` records the exception to its shell rule. See [journal 213](journey/213-chief-gets-a-shell.md) and [the shell](shell.md).
- **Not prevented, by decision.** A command can read the gateway's environment from `/proc` and reach the network; untrusted content could try to steer one. The integration rules are unchanged and enforced by the host's own tools.
- **Not measured.** The tool in the production container; a real request answered from a public endpoint; memory used by a large download into the memory-backed scratch directory.
- **Deployment.** Not yet recorded as live. Update this entry on release.

> **Update, 3 December 2026: live.** [PR 540](https://github.com/akhilvuputuri/chief-agent/pull/540) merged as `baa8f5e2` after an independent review (Claude Opus 5.5) requested changes twice (heads `789af967`, `d0822920`) and approved head `17e19262`. `checks` run 46921227041 and `release` run 46922567878 succeeded; the host reports `baa8f5e2`, a healthy gateway and the installed tools (curl 7.88.1, jq 1.6, Python 3.11.2, git 2.39.5, ripgrep 13.0.0). After review: a background job is no longer killed when the call returns, and saved outputs are removed after an hour. The model has not called the tool in production yet.

## Helpers work within the parent's allocation; Chief looks things up itself (2 December 2026)

- **Code.** `src/execution.ts` (`lendable`), used by `src/agents.ts`, `src/research.ts`, `src/media.ts` and `src/alignment.ts`: every helper gets what its parent has left, less a reply reserve of 30 seconds, 2 model calls and 2 tool calls; the per-agent limits in plugin manifests and the fixed media and job-alignment figures are no longer applied. `plugins/registry.json`: `web_search` and `web_read` are no longer delegated, so the coordinator has them. `src/providers.ts`, `src/tools.ts`: `web_read` stores the whole page and returns its first 24,000 characters with `nextOffset`; `source_read` reads the rest. `src/calendar.ts`: any range with an end after its start, as a validation error otherwise, and up to five pages of 100 events on every read. `src/agent.ts`, `src/telegram.ts`: a message over 20,000 characters is told so.
- **Why.** Web helpers ran out of their 90 seconds or 6 model calls in every weekly review and on 30 November; a one-page lookup cost a delegation; a long page could not be read past its cut; a calendar read over 31 days was refused with no reason and an interview was missed. See [journal 212](journey/212-helpers-work-within-the-parents-allocation.md).
- **Unchanged.** The run allocation (15 minutes, 40 model calls, 100 tool calls), the watch pipeline's own limits, the web and research agents. No database or Compose change.
- **Not measured.** Helper outcomes and direct lookups in production.
- **Deployment.** Not yet recorded as live. Update this entry on release.

> **Update, 2 December 2026: live.** [PR 539](https://github.com/akhilvuputuri/chief-agent/pull/539) merged as `2927a00b` after an independent review (Claude Opus 5.5) approved head `023f3a69` with one should-fix and then the corrected head `2ad13233`. `checks` run 46915101996 and `release` run 46915983537 succeeded; the host reported `2927a00b` and a healthy gateway. After review, the research, media and job-alignment helpers use the same rule as the others. No helper run was measured on it before the next release.

## Older conversation reaches the model (2 December 2026)

- **Code.** `src/context.ts`: `historyAllowanceChars` (200,000 characters, no cap on turns) replaces the 48,000-character soft budget and the 6,000-character history floor; older history is dropped for the rest of a turn only when what was admitted no longer fits. `src/history.ts`: `recent` reads up to 1,200,000 raw characters, turns large tool results in older exchanges into excerpts with their read references, and starts the window on a multiple of 40 message ordinals. The `context.over_budget` event and log line are removed.
- **Why.** The fixed prompt (about 121,000 characters on 30 November) exceeded the budget on every turn, so Chief was sent about 6,000 characters of earlier conversation while compaction starts at 1,080,000. All three weekly reviews list it first. See [journal 211](journey/211-older-conversation-reaches-the-model.md).
- **Unchanged.** The preceding exchange and this turn's results are kept as before; stored messages are not modified; compaction and the hard limit. No database or Compose change.
- **Not measured.** Input tokens, cached tokens and cost per turn with the larger history; whether replies use it.
- **Deployment.** Not yet recorded as live. Update this entry on release.

> **Update, 2 December 2026: live.** [PR 538](https://github.com/akhilvuputuri/chief-agent/pull/538) merged as `0925c1e6` after an independent review (Claude Opus 5.5) approved head `f8f5c058` with one should-fix and then the corrected head `660e4781`. `checks` run 46910639802 and `release` run 46911409994 succeeded; the host reports `0925c1e6` and a healthy gateway. After review, a conversation that fits the allowance is sent whole even when it opens with a message from Chief. No owner turn has been measured on it yet.

## A failed write tells the model why, and locks only its own operation (2 December 2026)

- **Code.** Schedule rejections are validation errors at the parser (`src/schedule.ts`). `TOOL_FAILED` carries the failing code's own reason, bounded and with the host's own secret values and credential shapes removed (`src/tool-errors.ts`, `src/secret-values.ts`); tool receipts still store no failure text; the scrubber now matches a Telegram bot token inside an API URL (`src/trace-scrub.ts`). Only writes to another service can be uncertain (`externalWrites` in `src/execution.ts`); an unclassified failure of any other write is a failure. Both are returned to the model and the turn continues. An uncertain call blocks only further calls of the same operation, and a pending Reader operation only Reader writes (`src/agent.ts`, `src/custom-agent.ts`). New operator command `dist/uncertain-cli.js` (`list`, `settle`).
- **Why.** On 30 November a watch schedule under an hour threw a plain error. The call was left uncertain, the turn ended before the model saw the reason, and every later write and delegation for the owner was refused until an operator settled the call by hand on 2 December. See [journal 209](journey/209-failed-writes-reach-the-model.md) and [the upgrade plan](chief-computer-plan.md).
- **Unchanged.** Approval cards, owner scoping, single dispatch of writes, the Calendar, coding, Reader and link settlers, and the hourly minimum for recurring schedules. No database or Compose change.
- **Not measured.** A production turn in which a write fails and the model adapts.

## Three tests no longer depend on today's date (2 December 2026)

- **Code.** Tests only: `tests/memory-repair.test.ts` and `tests/subscriptions.test.ts` take a judge mark and a reminder time from the current time.
- **Why.** They compared fixed dates with the real clock and began to fail on 28 November and 1 December, so `checks` failed on an unchanged `main` and nothing could be released. See [journal 210](journey/210-tests-that-expired.md).
- **Deployment.** Not yet recorded as live. Update this entry on release.

> **Update, 2 December 2026: live.** [PR 537](https://github.com/akhilvuputuri/chief-agent/pull/537) merged as `495a2cc2` after an independent review (Claude Opus 5.5) approved head `6fd35158` with two should-fix items and then the corrected head `2b9f8ae6`. `checks` run 46907189076 and `release` run 46908116583 succeeded; the host reports `495a2cc2`, a healthy gateway and no uncertain calls. After review, the list of writes that can be uncertain no longer includes the Sheet syncs, `coding_cancel`, `coding_model_set` or `gather_capture`.

> **Update, 2 December 2026: live.** [PR 536](https://github.com/akhilvuputuri/chief-agent/pull/536) merged as `6e4c5c20` after an independent review (Claude Opus 5.5) approved its exact head `506b7536` in one round. `checks` run 46898800997 and `release` run 46899604828 succeeded; the host reports `6e4c5c20` and a healthy gateway.

## Google accounts connect from the chat (22 November 2026)

- **Code.** `/google` and a `google_connect` tool send the owner a host-built button for Gmail, the second Gmail mailbox, Calendar or Sheets; a standard web-client OAuth flow with PKCE and single-use state, callback at `/oauth/google/callback`, stores the refresh token sealed. Gmail, Calendar and both Sheets prefer a stored connection, refreshed with the web client, over the `.env` token. On `invalid_grant` the connection is marked disconnected and the owner gets one reconnect button. Scopes are unchanged; Gmail stays read-only.
- **Migration, Compose and Caddy.** `db/037_google_connections.sql` adds two tables and changes no existing one; Compose gains its migration line and `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`; `ops/oauth-site/Caddyfile` gains the callback route. Installed by the reviewed operator rollout `scripts/deploy-google-connect.py`.
- **Why.** Google connections could only be made or repaired by an operator with a computer and a server edit. See [journal 208](journey/208-google-connect-from-chat.md) and [Google integrations](google-integrations.md#connecting-from-the-chat-22-november-2026).
- **Deployment.** Not yet recorded as live; off until the web client's two settings are set after the rollout. Update this entry on release.

> **Update, 22 November 2026: live, and on from the rollout.** [PR 533](https://github.com/akhilvuputuri/chief-agent/pull/533) merged as `c5fa173` after an independent review (Claude Opus 5.5) approved its exact head `63cc336a` in one round; the merged tree equals that head. The "off until" above was wrong: the owner had created the web client and saved both settings on the server before the rollout. `scripts/deploy-google-connect.py` ran on the host against baseline `8d8fd50d` with the gateway idle, late on 22 November (Singapore time), and reported `c5fa173` healthy, migration 37 and the Caddy route added. Checked afterwards: two empty tables, the callback route returns the gateway's 400 page through the public address with no state, the gateway has both settings and `MINIAPP_ORIGIN`, the automatic `checks` and `release` runs for `c5fa173` succeeded, and a read-only search on each existing mailbox still works through the `.env` tokens. Not measured: a real sign-in through `/google` on the phone, the confirmation message, a reconnect after a real `invalid_grant`. Review notes in [journal 208](journey/208-google-connect-from-chat.md#release-closure--22-november-2026).

## The image job retries a failed provenance attestation (22 November 2026)

- **Code.** `.github/workflows/ci.yml` only. In `publish gateway image`, the attestation step runs up to three times (again after 20 seconds, then after another 60), each the same pinned action with the same inputs. The job fails only when the third attempt fails. No runtime code, migration or Compose change.
- **Why.** Twice on 22 November (`checks` runs 45007814059 and 45023086024) the step failed with `error fetching tlog entry - (404) Not Found`: the transparency log had accepted the entry and answered 404 when the action read it back, which the action does not retry. Every test had passed, the release was skipped, and production stayed on the previous commit until the job was rerun. These were the only two such failures in the last 100 main runs. See [journal 207](journey/207-attestation-read-back-404.md).
- **Unchanged.** The release still verifies the attestation (signer `ci.yml`, `refs/heads/main`, the exact commit) and deploys only the verified digest; the host's checks are the same.
- **Tested.** The step control flow on a hosted runner, with stand-in steps: a first, second or third success passes the job, and three failures fail it.
- **Not measured.** The real action failing and a later attempt succeeding.

> **Update, 22 November 2026: live.** [PR 530](https://github.com/akhilvuputuri/chief-agent/pull/530) merged as `7edaa607` after an independent review (Claude Opus 5.5) approved its exact head `1060f39e` with two low findings, recorded in journal 207, and CI was green. Main's checks run 45026992240 passed with the first attestation attempt succeeding and the later ones skipped; release run 45027391952 succeeded and `release:status` reports `7edaa607` deployed, healthy at startup.

> **Update, 22 November 2026: first use (measured).** On the next main build (`checks` run 45027700119, `1c71e667`), the first attestation attempt failed with the same 404 and the second succeeded 20 seconds later. Release run 45028072607 verified the attestation and deployed `1c71e667` with no rerun. See [journal 207](journey/207-attestation-read-back-404.md#release-closure--2026-11-22).

## Email tools: attachments, link targets, file space, browser and `file_merge` (22 November 2026)

- **Code.** PR 526: `gmail_read` and `gmail_thread` list attachments by Gmail's part ID; a read-only `gmail_attachment` returns an attachment's text or puts it in the file space; `gmail_read` takes `links: true` for link targets; the routing wording says finding and reading receipts is Gmail work. PR 527: a per-owner file space in gateway memory (gone on restart) with `file_list`, `file_send`, `file_save` and `file_zip`. PR 528: a coordinator `browser` tool in the public-browser container (open pages, emails, files or HTML; read, print, screenshot, download) and `file_merge` (`qpdf`), with a `browsing-and-files` skill. No migration or Compose change; the browser image was refreshed on the host.
- **Why.** General tools the model combines itself, in place of the planned fixed receipt-collector changes (owner, 22 November 2026). See [journal 204](journey/204-email-search-redesign.md#release-closure--attachments-file-tools-and-browser--2026-11-22) and [email search](email-search.md#what-shipped-on-22-november-2026).
- **Review.** Independent review (Claude Opus 5.5): PR 526 changes requested on `2196e3a9`, approved `8fb2c41b`; PR 527 changes requested on `48cd5110`, approved `c5449786`; PR 528 approved `c418c8bc`, then `f706bf18`. Low findings on PR 526 were accepted as known by the owner's direction (listed in journal 204).
- **Deployment.** PR 526 merged as `76eb6c4`, release run 45017094530 succeeded, gateway healthy. PR 527 merged as `cd051c5`, release run 45019003251 succeeded. PR 528 merged as `6fbf927`, release run 45021770197 succeeded; `scripts/refresh-public-browser.py` then refreshed the sidecar (probe passed, Chromium 156.0.8078.79, image 2.02 GB, host disk 82% used) and the gateway reported it as supporting documents.
- **Measured.** CI's real-Chromium probe passed 42 of 42 checks. On the production mailbox, read-only: PDF attachments from 16 senders, 14 read as text and 2 reported unreadable; twelve HTML receipts opened as one document in 13.2 s and printed in 2.9 s to one 24-page, 400 KB PDF with every receipt's text present; a screenshot took 0.3 s; a two-PDF merge gave the expected page count; the browser container used 231 MiB afterwards.
- **Not measured.** A real Telegram turn using these tools; `download` and PDF opening on a real Chromium; memory for 25 large emails in one document.

## Email search redesign: the coordinator searches Gmail itself (22 November 2026)

- **Code.** Phase 2: the Gmail tools are no longer delegated, so Chief searches and reads mail itself in foreground turns and background task passes; the email agent is retired and an `agent_run` for it is refused; a new `core/email-search` plugin skill describes the tools and the facts a searcher needs; `observation_read` keeps the untrusted-content warning on every page of a stored Gmail result; gathering drops spam and trash rows by folder and never takes files from a message in either. No migration or Compose change.
- **Why.** The redesign's plan (owner approved, 22 November 2026) leaves email to the main agent rather than a separate small-model agent, as the Gmail connectors researched for it do. See [journal 204](journey/204-email-search-redesign.md) and [email search, Phase 2](email-search.md#phase-2-coordinator).
- **Review.** Independent review (Claude Opus 5.5) approved `5d0773f`, then `0048f545` after the rebase and two further commits.
- **Deployment.** PR 525 merged as `bb3c399`. The first release attempt was skipped because the image-publish job's provenance attestation failed with a 404 from the transparency log; the job was rerun and release run 45008299249 succeeded. The host reports `bb3c399` with a healthy gateway, the `email-search` skill present and the email agent gone.
- **Measured.** On the same 15 private tasks (144 expected emails), a coordinator turn with the skill, `claude-opus-5.5`, one run: found 144 of 144 (Phase 1 with the retired helper prompt: 131; before the redesign: 115); surfaced 144 of 144; all 15 tasks complete (14; 12); lookup answers 3 of 3; searches per task median 4, maximum 6; no rate-limited calls or rows; model cost $2.96 for the run (Phase 1: $0.072 on the small model). The 25 emails reported outside the answer key were related emails the key omits, checked privately.
- **Not measured.** A real Telegram turn, and token cost in real use.

## Email search redesign: the eval and the Gmail tools (22 November 2026)

- **Code.** Phase 0: `src/email-eval.ts`, an operator-run eval that replays private tasks through the real Gmail tools and scores found, surfaced, readable and extra messages. Phase 1: `gmail_read` and `gmail_thread` read HTML-only mail as text; `gmail_read` shows 20,000 characters with `offset`, or up to 25 `messageIds` at once; threads show up to 50 messages; search pages go up to 100 rows with batched metadata, received time, category and folder, calendar dates as Singapore midnight and guidance on an empty page; Gmail rate limits are `RATE_LIMITED` and retried; the per-run Gmail request budget is removed. No migration or Compose change.
- **Why.** Chief reported 4 of 13 monthly receipt emails that existed. See [journal 204](journey/204-email-search-redesign.md) and [email search](email-search.md).
- **Review.** Independent review (Claude Opus 5.5) requested changes on `03b028a`, `fbdeeb42`, `b727a5f` and `9f0758b` and approved `5e7913eb`; the eval's scoring was approved separately at `9f0758b`.
- **Deployment.** Phase 0: PR 519 merged as `4586732`, release run 44994632126 succeeded. Phase 1: PR 520 merged as `4ee82e6` on 22 November, release run 45001140371 succeeded; the host reports `4ee82e6` with a healthy gateway, and the mail index loaded 1,499 messages with none omitted.
- **Measured.** On 15 private tasks with 144 expected emails, the same arm before and after (the email agent's instructions, `claude-haiku-5.5`, 10 steps, one run each): found 115 → 131, surfaced in search results 120 → 144, tasks fully found 12 → 14 of 15, lookup answers 2 → 3 of 3, model cost $0.025 → $0.072. The receipts task went from 1 to 12 of 12. Details and caveats in journal 204.
- **Not measured.** The coordinator using the tools, a real Telegram turn, token cost in real use.

## A reused test database is planned as a fresh one (22 November 2026)

- **Code.** Tests only. The test database pool's reset (`tests/helpers/pglite.ts`) puts back the table sizes the planner reads from `pg_class`, which its vacuum had changed, and no longer reuses a database a test has run `ANALYZE` in. Two regression tests. No runtime code, migration, Compose change or worker image.
- **Why.** `tests/test-db-pool.test.ts` failed in a full local run at `reuse 6`: a reused database returned an unordered read in index order. Measured: the vacuum marked emptied tables as vacuumed, Postgres then planned them at their real size, and with PGlite's sequential scans off the plan became an index-only scan once a rolled-back `ALTER TABLE` made PGlite read the new numbers. The files that share a process decide whether it shows; the 20-file group concerned failed 2 of 2 runs before and passed 3 of 3 after. See [journal 206](journey/206-reused-database-planned-differently.md).
- **Not measured.** A full run's time and a coding box. The restore adds about 1 ms a reuse on a Mac.

> **Update, 22 November 2026: live.** [PR 523](https://github.com/akhilvuputuri/chief-agent/pull/523) merged as `2abfda6d` after an independent review (Claude Opus 5.5) approved its exact head `4ce7fe6c` with three low findings, recorded in journal 206, and CI was green. Main's checks and release run 45002901284 succeeded and `release:status` reports `2abfda6d` deployed, healthy at startup.

## The judge is tested on its own verdicts, every night; the learner sees what Chief said before (22 November 2026)

- **Code.** A new judge prompt reads every learned fact again, whatever the old verdict was. A night's planted errors and controls are built only on facts the current prompt has called supported, and the repair gate's record counts a test only when the current prompt had judged its base before the test ran; this applies to results already recorded. The judge's test of itself runs every night there is such a fact, even with no new fact or turn, as two model calls. The learner (`learner-v8`) is shown the end of Chief's reply in the turn before, the text the judge reads, and a note's bracketed detail may rest on it. The report's planted-error query counts what the gate counts. The judge's and the repair's prompts and the gate's thresholds are unchanged.
- **Why.** Measured on production between 14 and 22 November: the judge faulted 6 of 16 of its own controls, none of the 5 whose base it had judged itself and 6 of the 11 that only the first judge prompt had passed, and the gate closed after one repair night with five overstated facts left in every turn; the judge did not run on five quiet nights; and the learner's one bracketed detail was refused because it quoted Chief's previous message, which its item lacked. Owner approval to build: 22 November. See [journal 205](journey/205-whose-supported-is-it.md) and [learning](learning.md#nightly-judge).
- **Review.** Independent review (Claude Opus 5.5) approved `6e243ede`, the merged head, with five low findings recorded in journal 205. Hosted CI passed on that head.
- **Deployment.** Merged as `dfcbadd` (PR 521). Live from 15:32 SGT on 22 November by release run 44998606639; the gateway reported `dfcbadd`, healthy, with no error lines in its first minute. No migration or Compose change.
- **Not measured.** No night has run with it. The first reads the 14 facts that only `judge-v1` had passed.

## Worker image with Pi 1.5.2 (17 November 2026)

- **Configuration.** New coding jobs pin worker image `sha256:537f6c79…`, built from `3e1e314` (run 43917426099). It carries [journal 203](journey/203-pi-1-5-2.md): Pi 1.5.2, with undici 8.12.3 and minimatch 11.0.3, and a `grep` whose `glob` is relative to its `path`. No code, migration or Compose change.
- **Previous image kept.** `previousImages` lists `sha256:90cb1dcc…`, the image pinned until now. Two coding jobs are open on it (read on the host at 11:08 UTC on 17 November): one paused, one with an open PR in manual review. They keep that image, and Pi 1.1.0, until they close. `sha256:bfecdb52…` is dropped: no open job is on it. A first version of this pin emptied the list, on a read from the evening before that showed no open job; both jobs started after that read. Independent review also found that an emptied list can stop the gateway from starting: a job claimed on a dropped image with no box yet is treated as stranded by the startup check (`codingSandbox`), before the move of [journal 202](journey/202-retired-image-moves-itself.md) can run. Remove `sha256:90cb1dcc…` at a later pin, once no open job is on it.
- **Gateway.** Unchanged by this pin. It has run `3e1e314` since 16:41 UTC on 16 November; its request allowlist is the same for both Pi versions.
- **Deployment.** Not yet recorded as live; a dated note follows on release.
- **Not measured.** No job has run on this image, and no request built by Pi 1.5.2 has reached Anthropic. Still open: the six undici advisories fixed in 8.12.4, which no published Pi pins.

> **Update, 17 November 2026: live.** [PR 516](https://github.com/akhilvuputuri/chief-agent/pull/516) merged as `07f8118` at 13:24 UTC on 17 November, at the head the independent reviewer (Claude Opus 5.5) approved, `c355377`, with CI green on that head. Right before the merge the host showed no coding job provisioning, running or publishing, two open jobs on `sha256:90cb1dcc…` (one paused, one with an open PR in manual review) and no job on `sha256:bfecdb52…`. Release run 44093197819 succeeded at 13:30 UTC; `kite run release:status` reports the commit deployed with startup health passing. Read on the host at 13:39 UTC: the release file says `07f8118`, the gateway container is healthy with no error line in its first ten minutes, `config/coding-pi.json` on the server and in the gateway container names `sha256:537f6c79…`, `config/boxes.json` names it for the `coding` profile with `sha256:90cb1dcc…` as the previous image, and both open jobs still record `sha256:90cb1dcc…`. No coding job had started by then, so no job had run on this image and no request built by Pi 1.5.2 had reached Anthropic.

## Coding runtime on Pi 1.5.2 (17 November 2026)

- **Code.** The Pi coding runtime pins `@earendil-works/pi-coding-agent` and `@earendil-works/pi-ai` 1.5.2 (was 1.1.0), in both lockfiles. With them come undici 8.12.3 (was 8.10.2) and minimatch 11.0.3 (was 10.2.6) where Pi resolves them. The worker's `grep` now roots its `glob` at its `path`: it runs ripgrep inside the directory it searches, as Pi's own `grep` does since 1.5.1. Comments in the host's request allowlist were re-read against 1.5.2; the allowlist itself is unchanged. No migration, Compose or configuration change.
- **Why.** `pi-coding-agent` 1.1.0 pinned an undici and a minimatch with published advisories, and only a Pi upgrade could move them ([journal 162](journey/162-advisories-in-the-dependency-tree.md)). See [journal 203](journey/203-pi-1-5-2.md) for what the four minor releases change for the runtime.
- **Tested.** The Pi runtime's check and the host's Pi message tests locally. Measured against a stand-in server: the requests of one session on both versions differ only in the `User-Agent`, Pi's system prompt, the `grep` description and Pi's fixed top-level effort (which the host overwrites); a session started on 1.1.0 continues on 1.5.2 and its requests pass the allowlist.
- **Still open.** undici 8.12.3 is behind 8.12.4, which fixes six advisories OSV records by Git range only; no published Pi pins it. zod 3.25.76 is unchanged.
- **Not measured.** No coding job has run on 1.5.2.
- **Deployment.** Worker source and lockfiles. It reaches coding jobs when a worker image built from it is pinned; not yet built or pinned.

> **Update, 17 November 2026: live on the gateway; worker image built.** [PR 514](https://github.com/akhilvuputuri/chief-agent/pull/514) merged as `3e1e314` at 16:36 UTC on 16 November, at the head the independent reviewer (Claude Opus 5.5) approved, `b4cc728`, with CI green on that head and Devin's review reporting no issues. Main's checks and release run 43910071482 succeeded at 16:41 UTC; `kite run release:status` reports the commit deployed with startup health passing, and the host's release file read `3e1e314` with the gateway container healthy. No coding job was open at the merge. The gateway does not load Pi, so this changes nothing for it. The worker image built from `3e1e314` is pinned by the entry above.

## A job on a retired worker image moves itself to the current one (16 November 2026)

- **Code.** Host only. When a Pi job is about to start a box and its worker image has been retired from the coding profile, the host moves it to the image new jobs use, with the same settings change as `coding_job_update` (`upgradeWorker`), and starts the box instead of pausing. The owner gets one notice saying so. A job whose models fail the direct-model check stays paused and says why; a job that cannot be moved keeps the "start a new coding job" text. If the move does not apply (the job changed after it was claimed), the job is paused with a text that says so, or left alone if another pass now holds it. The worker image's build includes `src/`, but the worker never loads this code, so no new image pin is needed.
- **Why.** An answered job paused with advice to move it, and the owner started a new job instead. See [journal 202](journey/202-retired-image-moves-itself.md).
- **Tested.** `tests/coding-on-boxes.test.ts` (including the move matching no row, a replayed move, a PR job, and the automatic retry of a moved job) and `tests/coding-job-update.test.ts` locally, typecheck and format.
- **Not measured.** No real job has been moved this way; the notice has not been seen on a phone.
- **Deployment.** Not yet released.

> **Update, 16 November 2026: live.** [PR 506](https://github.com/akhilvuputuri/chief-agent/pull/506) merged as `3a5b5d88` after an independent review approved its exact head `746eb422` and CI was green; release run 43901081291 succeeded, the server's release file read `3a5b5d88`, the gateway restarted at 15:52 UTC and `/healthz` was ok with Telegram polling. No coding job was open at the merge. No real job has been moved off a retired image yet, and the owner notice has not been seen on a phone; no job on a retired image exists now to try it on. The job that prompted it (`46463771`) was cancelled at the owner's request instead; see [journal 202](journey/202-retired-image-moves-itself.md#release-closure--2026-11-16).

## A full test run uses several processes; one test file no longer waits three minutes (16 November 2026)

- **Code.** Tests only. A serial run of `kite run test:ts` now uses several shared processes at once, one per CPU up to four (`TEST_WORKERS`; 1 is the single process as before). The files are dealt into two groups a worker, and each worker takes the next group from a queue. `tests/coding-one-session.test.ts` aborts its worker client when a test ends. CI is unchanged. No runtime code, migration, Compose change or worker image.
- **Why.** A coding box ran the TypeScript tests on one of its three CPUs, in 310.7 s. On a CI machine held to three CPUs, three workers took 197 s against 390 s serial. Earlier attempts gained little because one test file kept its process alive for three minutes after its tests, retrying a request to a server the test had closed. See [journal 201](journey/201-test-workers.md).
- **Not measured.** A coding box. Whether Node counts three CPUs there, or four, was not checked.

> **Update, 16 November 2026:** live. Merged as `edb071a` (PR 503) after independent review of its exact head `6c13fee`; main's checks and release run 43815513056 succeeded and the gateway reported `edb071a`, healthy. Review found that piped output could be cut off at exit on macOS; the run now waits for its output. A pipe closed early by its reader still ends the run with an unhandled error ([journal 201](journey/201-test-workers.md#release-closure--2026-11-16)).

## Worker image with the guard that waits for the kill (16 November 2026)

- **Configuration.** New coding jobs pin worker image `sha256:90cb1dcc…`, built from `4da138b` (run 43805890191). It carries [journal 200](journey/200-wait-for-the-kill.md): the guard kills command leftovers until none remain, with no time window, so a command that leaves a large process behind keeps its result. No code, migration or Compose change.
- **Previous image kept.** `previousImages` lists `sha256:bfecdb52…`, the image pinned earlier today. It has no hang (only the lost result that journal 200 fixes), and the gateway change in `4da138b` is a message text, so that worker still matches this gateway. Keeping it means a job moved to it today is not paused again by this pin. It can be dropped at the next pin.
- **Open job.** Job `46463771` is paused on the older image `sha256:8e23a9ab…`, which stays retired. The owner moves it with `coding_job_update` (`upgradeWorker`), which now takes it to this image, and resumes it. The pause message now says so for any job paused after `4da138b`; this job's message predates it.
- **Gateway.** [PR 500](https://github.com/akhilvuputuri/chief-agent/pull/500) merged as `4da138b` at the head the independent reviewer approved (`f6e9494`), after one round of requested changes. Release run 43806415588 succeeded at 04:51 UTC on 16 November; the gateway reported `4da138b`, healthy, Telegram polling.
- **Deployment.** Not yet recorded as live; a dated note follows on release.
- **Not measured.** No job has run on this image, and the time to reap a killed process has not been measured on a coding box. Review notes left for a follow-up: the traced-process smoke case prints its attach status without asserting it; the bound counts passes that list a new process, not tree depth; a failure can name a pid the same pass already reaped; two wordings in journal 200 ("several times the old window" is about 1.6 times on the fastest runner seen; the old loop did not "handle" a process stuck in I/O, it failed loudly).

> **Update, 16 November 2026:** [PR 501](https://github.com/akhilvuputuri/chief-agent/pull/501) merged as `172bd76` at the head the independent reviewer (Claude Opus 5.5) approved, `f158f3b`. Release run 43807726411 succeeded at 05:04 UTC on 16 November; the gateway reported `172bd76`, healthy, Telegram polling, and the server's `config/coding-pi.json` and `config/boxes.json` carry `sha256:90cb1dcc…`; `config/boxes.json` lists `sha256:bfecdb52…` as the previous image. No job had been moved to `sha256:bfecdb52…` when this pin went live, so keeping it guarded against a move that did not happen; drop it at the next pin. Job `46463771` was still paused on `sha256:8e23a9ab…`. No job has run on the image yet. Two of the review notes above are acted on in the change that adds this note: the traced-process case now asserts that the tracer attached, and the 6 GiB comment in the smoke gives the measured range.

> **Update, 16 November 2026: first job on this image.** Job `477702af` ran entirely on worker image `sha256:90cb1dcc…` on 16 November, from Start at 10:11 UTC to its second publication at 10:46 UTC: 2 boxes, each ended because its work was done (PR opened, then PR feedback handled); 32.7 machine minutes; 60 model calls, all completed (coder 31, including 2 cache-warm calls; reviewer 29); $1.38 in model calls; 3 coder runs and 3 review rounds (approve, request changes, approve); largest request context 44.5k tokens, no compaction; no pause, no heartbeat loss, no automatic retry. Its PR 505 was merged by the owner's Merge card as `6eddf429` and released (the release run on `6eddf429` succeeded; the gateway restarted at 11:20 UTC). **Kill-until-none guard (measured):** none of the 60 requests contains "Command descendant cleanup failed", so no command lost its output to the guard. **Not known:** whether any command in this job left a process behind for the guard to kill, since the worker's output is discarded. So this shows no failure, not that the new loop was exercised on a large leftover. **Two commands in one turn (measured):** one reviewer turn made two tool calls and both results came back; every other turn made one call. That is one real pass of the fix; a coder turn with two commands has still not happened in production.

## Command leftovers are waited for, not given a window (16 November 2026)

- **Code.** The coding worker's Linux guard now keeps killing leftover processes, and the ones they had started, until none is left, however long the kernel takes to free them. It used to give them about a tenth of a second, which a large test process does not meet. When something does survive, the error names it (pid, program name, state) for whoever handles the error; the model's message is unchanged. Gateway: a Pi job paused because its worker image was retired is now told to move to the current image with `coding_job_update` (`upgradeWorker`) and resume, instead of starting a new job. No migration or Compose change.
- **Why.** A coding box lost the whole result of one `kite run check … | head` command to "Command descendant cleanup failed". On CI a killed process took about 63 ms per GiB to exit. See [journal 200](journey/200-wait-for-the-kill.md).
- **Deployment.** Worker source and gateway message. It reaches coding jobs when a worker image built from it is pinned; not yet built or pinned.

## Worker image with the two-commands fix (16 November 2026)

- **Configuration.** New coding jobs pin worker image `sha256:bfecdb52…`, built from `5ef1f8b` (run 43796246445). It carries [journal 199](journey/199-two-commands-at-once.md): two commands in one turn no longer hang a box, the worker reads the base without the repository's own git configuration, and the coder is told that Start is the approval. `previousImages` stays empty, because the previous image (`sha256:8e23a9ab…`) has the hang. No code, migration or Compose change.
- **Open job.** Job `46463771` is waiting for the owner's answer and was snapshotted with the previous image. It has not started publishing, so the owner can move it with `coding_job_update` (`upgradeWorker`) before answering. If it is resumed without that, it is paused before any box starts, with a message that its image is retired; it can still be moved then.
- **Gateway.** [PR 497](https://github.com/akhilvuputuri/chief-agent/pull/497) merged as `5ef1f8b` at the head the independent reviewer approved (`3457c94`). Release run 43796810592 succeeded at 03:14 UTC on 16 November; the gateway reported `5ef1f8b`, healthy, Telegram polling.
- **Deployment.** Not yet recorded as live; a dated note follows on release.
- **Not measured.** No job has run on this image. A second guard error from job `46463771` ("Command descendant cleanup failed" after one command, once in four full check runs) is not explained and is being investigated separately; this image may still show it.

> **Update, 16 November 2026: live.** [PR 499](https://github.com/akhilvuputuri/chief-agent/pull/499) merged as `eac08bf`. Release run 43798225951 succeeded at 03:30 UTC on 16 November; the gateway reported `eac08bf`, healthy, Telegram polling. The server's `config/coding-pi.json` and `config/boxes.json` carry `sha256:bfecdb52…`. Independent review (Claude Opus 5.5) approved the exact head `3ecf3e8`. No job has run on the image yet. The second guard error is explained in [journal 200](journey/200-wait-for-the-kill.md); this image still has it.

> **Update, 16 November 2026:** no job ran on this image; the two-commands fix is also in the next image, `sha256:90cb1dcc…`, where job `477702af` ran (see that entry above). **Two commands in one turn (measured):** one reviewer turn made two tool calls and both results came back; every other turn made one call. That is one real pass of the fix; a coder turn with two commands has still not happened in production. For comparison, the earlier job on the same task (`46463771`, on the image before these fixes) cost $0.96 in model calls and used 366.5 machine minutes, most of them in the review box hung on the two-commands bug.

## Two shell commands in one turn no longer hang a coding box (16 November 2026)

- **Code.** The coding worker's process guard no longer kills and reaps every child of the worker after each command. The sweep for leftover processes waits until no command is running and touches only processes outside the worker's own session, so a command that finishes cannot kill a sibling command, the `grep` tool's search or the worker's own git; each command still kills its own process group when it exits, and nothing a command starts outlives the moment no command is running. The coder's role text says the owner's Start is the approval, so it does not ask the owner to approve a plan. Worker only; no host, migration or Compose change.
- **Why.** Job `46463771`, the first real job on the rebuilt loop, spent 5.3 of its 6.2 hours idle: twice the reviewer ran two commands in one turn and the box waited for a result that could never arrive until its three-hour lifetime ended. See [journal 199](journey/199-two-commands-at-once.md).
- **Deployment.** Worker source only. It reaches coding jobs when a worker image built from it is pinned; not yet built or pinned.

## Worker request arrays check their length first: live (16 November 2026)

- **Deployment.** [PR 494](https://github.com/akhilvuputuri/chief-agent/pull/494) merged as `0013525`. Release run 43794367459 succeeded at 02:49 UTC on 16 November; the gateway reported `0013525`, healthy, with no warn or error line in its first minute. No migration, Compose or worker image change.
- **Review.** Independent review (Claude Opus 5.5) approved `44bb151` with five notes, `4e55174` with them applied, and the merged head `61c086d`; each round is in [journal 198](journey/198-worker-arrays-check-length-first.md).
- **Checked on the host.** The deployed `checkpoint` schema, run once in a separate process in the gateway container, refused an array of 1,000,000 zeros with one issue in 3 ms and accepted a valid checkpoint.
- **Not measured.** No coding job has sent a request through the changed schemas.

## Worker request arrays check their length first (16 November 2026)

- **Code.** `src/bounded-array.ts` adds `boundedArray`, an array schema that checks its declared minimum and maximum before any element and stops at the first element that fails. Every array in the schemas a coding worker's request reaches uses it (`src/coding/schema.ts`, `squad-schema.ts`, `memory-schema.ts`, `pi-sessions.ts`, and the legacy model request in `api.ts`). Valid payloads parse to the same values. No new limit, and no database, Compose or worker image change.
- **Why.** zod 3.25.76 validates every element of an over-long array and keeps an issue for each, and has no 3.x fix. An 8 MB worker body of bad elements grew the heap by 1.1 to 1.2 GB (measured); it is now refused in about 1 ms. See [journal 198](journey/198-worker-arrays-check-length-first.md).
- **Not changed.** zod stays at 3.25.76 and is still flagged by OSV. Schemas outside the worker routes keep zod's array.
- **Deployment.** Not yet recorded as live; update this entry on release.

> **Update, 16 November 2026, to the entry below:** `kite test FILE` is live. Merged as `fb53ba9` (PR 495) after independent review of its exact head; main's checks and the release succeeded and the gateway reported `fb53ba9`, healthy. No coding job has run with it yet.

## `kite test FILE` runs named test files alone (16 November 2026)

- **Code.** Tests and instructions only. `scripts/test-shard.mjs` runs only the test files named on its command line and refuses a name that is not a test file. `kite test` now runs `scripts/test.mjs`: the same three steps as before without names, and the build plus the named files with them. `AGENTS.md` says that `kite run check` includes every test, and to run named files while working and the whole check once. No runtime code, migration or Compose change, and no worker image.
- **Why.** The first job on the rebuilt coding loop spent 39.7 of its coder's 40.1 minutes in four test commands. It ran the whole suite seven times for a two-file change: `kite run check` and `kite run test` back to back, and a reviewer's `kite test tests/links.test.ts` that ran all 1,806 tests in 310.7 s. See [journal 197](journey/197-one-test-file.md).
- **Not measured.** No coding job has run with it. A full TypeScript run in a box still takes about 310 s on one of its three CPUs.

## Chief keeps listening to Telegram and says when it could not (15 November 2026)

- **Code.** Telegram polling retries a failed fetch every five seconds for as long as the gateway runs, instead of the library's doubling waits and fifteen-hour give-up, and each fetch has a sixty-second limit. If the polling loop ends it is logged and restarted without skipping or repeating an update. Failures, recovery and a ten-minute stale state are logged without message content; the heartbeat and `/healthz` carry the time of the last successful poll, the failure count and the number of busy intake slots. After an outage the owner gets one short line saying how long Chief was not receiving and that messages older than 24 hours must be resent. Each input records when the message was sent as well as received. No migration or Compose change.
- **Why.** On 15 November four owner messages arrived together after a period in which Chief fetched nothing, logged nothing and reported healthy. See [journal 196](journey/196-chief-stopped-listening.md).
- **Deployment.** Not yet released.

> **Update, 16 November 2026:** merged as `d64685d` (PR 493) at the head the independent reviewer approved, after the running coding job had stopped; release run 43772652670 succeeded and the gateway was healthy at `d64685d`, with `/healthz` reporting `telegram.state: polling`, a last poll seconds old and no failures.

## A fact names what the owner pointed at; the judge and the repair read Chief's side (13 November 2026)

- **Code.** A learned fact may carry, in square brackets, a detail the owner did not spell out, backed by exact words found in the exchange (`source.context`), which the host checks when the fact is written. A detail taken from Chief's words is accepted on a note of one occasion only, so it reaches no turn; a standing or dated fact stays the owner's own words throughout. The judge (`judge-v4`) and the repair (`repair-v2`) now read Chief's side of each cited exchange and run at high reasoning effort; the learner (`learner-v7`) is told outright that one request is no trait. A new planted error passes Chief's words off as the owner's. The second model is still sent facts and the owner's messages only, and a fact whose brackets rest on Chief's words is not sent to it at all. A repaired fact may stay standing when shown messages from separate days each contain all of it; a message that asks does not count as a day, and a quote that is a question never backs a standing rewrite. The report's decoy query no longer counts turns judged before decoys existed.
- **Why.** On its first night with the self-checks the judge called a correct note overstated: it named the thing the owner had called "this", and the judge was shown the owner's message alone. The repair would then have removed the name. Owner approval to build it: 13 November. See [journal 195](journey/195-what-the-owner-pointed-at.md) and [learning](learning.md#host-checks).
- **Review.** Independent review (Claude Opus 5.5) requested changes on `14f23d5c`, approved `11f5d6af` with one more gap, and approved the merged head `3abbb607`; each round is in journal 195. Hosted CI passed on that head, and the full suite passed locally on `11f5d6af` (1,803 tests).
- **Deployment.** Merged as `b8fe585` (PR 491). Live from 20:20 SGT on 13 November by release run 43424149266; the gateway reported `b8fe585`, healthy, with no error lines in its first minute. No migration or Compose change.
- **Not measured.** No night has run with it. The judge reads again every fact an earlier prompt faulted, and its planted-error record starts from none, so the repair cannot run before the judge's second night under `judge-v4`. The repair gate itself is unchanged; whether to tighten it is with the owner.

## Read-only profile script for coding jobs (14 November 2026)

- **Code.** `scripts/coding-job-profile.sql` prints where one coding job's time and money went on the rebuilt loop, from `coding_jobs`, `coding_events`, `coding_model_calls` and `boxes`. It runs in a read-only transaction with statement and lock timeouts and prints totals and known names only. No runtime code, migration or Compose change.
- **Why.** To read the first real job on the rebuilt loop against job `9600af57`. See [journal 194](journey/194-coding-job-profile.md).
- **Deployment.** A script run by hand against production; nothing is deployed.

## Worker image for the rebuilt coding loop (14 November 2026)

- **Configuration.** New coding jobs pin worker image `sha256:8e23a9ab…`, built from `6bf095e` (run 43359937805). It carries the worker side of [journal 193](journey/193-rebase-backstop-limits.md) and completes the loop in [the design](coding-simple-loop.md). `previousImages` stays empty: the previous image refuses rebase items and its saves do not record a base, and no coding job is open on it. No code, migration or Compose change.
- **Deployment.** Not yet recorded as live; a dated note follows on release.

> **Update, 14 November 2026:** merged as `412ef05` (PR 489); release run 43361922954 succeeded, the gateway was healthy at `412ef05` and the server's `config/coding-pi.json` carried `sha256:8e23a9ab…` with no `limits`, `leaderModel` or `planCheck`. No coding job has run on the rebuilt loop yet.

## Coding jobs rebase with git, continue across boxes and lose their count caps (13 November 2026)

- **Code.** When GitHub reports a coding job's PR as conflicting with main, the box rebases the change with git; the rebased change gets a reviewer round before it is published, and if git cannot resolve it the coder fixes the named files in its own session. Re-implementing on conflict is deleted. A box that reaches its fixed lifetime stops five minutes early, saves, and the host continues the job in a new box with the same sessions, up to eight hours of machine time since the owner last started or resumed it; then it pauses and tells the owner. Removed for Pi jobs: the 1,500 model-call and 4,000 tool-call caps, the three-round and size caps on PR feedback, the one-hour park while waiting for CI, the per-attempt time settings, and the leftover planner role. The base commit and worker image are taken when the owner taps Start. The worker's snapshot runs outside the coder's git configuration. No migration or Compose change.
- **Kept.** Review before every publication, the publish commit and push-credential gate, the Start approval, protected paths, and one automatic retry after a crash.
- **Why.** Job `9600af57` was rebuilt twice on conflicts with main and stopped twice at its time limit. See [journal 193](journey/193-rebase-backstop-limits.md) and [the design](coding-simple-loop.md).
- **Deployment.** Host and worker change together; a worker image built from this merge is pinned right after. Not yet released.

> **Update, 14 November 2026:** merged as `6bf095e` (PR 487) at the head the independent reviewers approved, after three review rounds. Added in review: a candidate must record the job's current base at save, publish and finish; PR feedback drives rounds only from the owner, collaborators with write access, the review bot and the repository's own CI; the owner's own requests for more work restart the eight hours, and no box starts with five minutes or less left; one notice after an hour waiting for CI; the worker always builds its own snapshot index (a seed taken from the coder's index in the second round could drop a real edit and was removed). Release run 43360526744 succeeded and the gateway was healthy at `6bf095e`. The worker image built from it is pinned by the entry above.

## An alert leads to the trace: agentwatch `b11b4a3` live (13 November 2026)

- **What merged.** agentwatch [#22](https://github.com/akhilvuputuri/agentwatch/pull/22) (`090cca1`), [#23](https://github.com/akhilvuputuri/agentwatch/pull/23) (`5acc163`) and [#24](https://github.com/akhilvuputuri/agentwatch/pull/24) (`b11b4a3`): a trace opens on what was asked, what was replied and the first error; a refused sign-in keeps the linked trace; a firing alert records what failed most and up to three traces behind its figure, with links when `serve --public-url` is set; schema 12. Chief [PR 477](https://github.com/akhilvuputuri/chief-agent/pull/477) (`723d04f`): the Telegram relay passes the detail and the links on. Chief [PR 480](https://github.com/akhilvuputuri/chief-agent/pull/480) (`30c4105`): `compose.yaml` pins `sha256:3a00e227…` and sets the public address, and the update procedure copies agentwatch's data before a new image starts and puts it back on a rollback.
- **Review.** Independent review (Claude Opus 5.5) requested changes on agentwatch#22, agentwatch#24 and PR 480, approved #23 and PR 477 with nits, and approved each merged head; hosted CI passed. The copy and the rollback were rehearsed with the real images on a throwaway volume before the rollout.
- **Release.** PR 477 released automatically. With the owner's go-ahead, the operator update ran from an exact archive of `30c4105` at 02:56 UTC: 24 seconds for the whole run, agentwatch healthy on the new digest, the gateway not touched, the data copied to `/var/backups/agentwatch-update/20261113T025701Z-30c410554bbf`. 369 traces were listed before and 370 after; the site still answers with the sign-in, and ingest stays closed from outside. A test monitor then fired with "public_browser failed 8 of 55 calls" and three linked traces, and the gateway delivered it to Telegram; the monitor was deleted afterwards. The automatic release of `30c4105` then went through as usual (run 43356008361): `RELEASE` reads `30c4105`, and the gateway restarted healthy at 03:01 UTC.
- **Rollback.** A failed update would have rolled itself back from the copy. Now that it has succeeded, going back is by hand, because the older image refuses schema 12 and the procedure would reject it as unhealthy: revert PR 480's `compose.yaml` change on main (the pin and `--public-url`, a setting the older image does not have), put that `compose.yaml` on the host by hand, which no reviewed procedure does, then run the procedure's `--restore` with the copy, which starts the image the live file names on the copied data. That loses what was recorded since. Restoring a copy under the older image was rehearsed off the host; this sequence has not been run on it.
- **Pending:** the owner opening a link from the phone. See [journal 184](journey/184-alert-to-answer.md).

## Worker image for one session per job (13 November 2026)

- **Configuration.** New coding jobs pin worker image `sha256:15bca7e8…`, built from `da67cac` (run 43333697171). It carries the worker side of [journal 192](journey/192-one-session-per-job.md). `previousImages` stays empty: the previous image's checkpoints and requests do not fit this gateway, and no coding job is open on it. No code, migration or Compose change.
- **Deployment.** Not yet recorded as live; a dated note follows on release.

> **Update, 13 November 2026:** merged as `4ebfaef` (PR 486); release run 43336120673 succeeded, the gateway was healthy at `4ebfaef` and the server's `config/coding-pi.json` carried `sha256:15bca7e8…`. No coding job has run on it.

## One Pi session per coding job (13 November 2026)

- **Code.** A coding job keeps one Pi session for the coder and one for the reviewer, restored at a fixed working path when the job continues in a new box. The coder runs the tests itself; the host's check stage after each "done" and the check-repair path are deleted, and GitHub CI on the pull request is the independent check. The reviewer works in a clean clone of the coder's commits with the installed dependencies copied in, reads the diff with git, and continues its own session on later rounds. Review findings, owner follow-ups, answers, CI failures and PR feedback reach the coder as inbox messages labelled by source, at its next turn; a follow-up never needs a new Start and never changes the approved request. A question to the owner is a short ask with up to three buttons. Deleted from the worker: our compaction and stall detector (Pi's own compaction and cache warming run with Pi's defaults), the report-only final phase, the per-run time, model and tool allocations, the documents and `read_document`, the worker's git timeouts and the session-entry cap. The reviewer still cannot change the candidate, and the host still refuses to publish without a sealed reviewer approval of the exact change. No migration or Compose change.
- **Interim.** Until the next stage, a real conflict with main keeps the coder's session but clears its files, so the change is redone.
- **Why.** In job `9600af57` each repair spent 8 to 17 minutes re-reading before its first edit and each review round began cold. See [journal 192](journey/192-one-session-per-job.md) and [the design](coding-simple-loop.md).
- **Deployment.** Host and worker change together; a worker image built from this merge is pinned right after. Not yet released.

> **Update, 13 November 2026:** merged as `da67cac` (PR 485) at the head the independent reviewers approved, after five review rounds. Two statements above are corrected by those rounds: the reviewer's copy is a clean clone only (no dependencies are copied in, because they are written by the coder; the reviewer installs what it needs), and the reviewer's project instructions come from the base commit. Also added in review: the reviewer's session is rebuilt from the host's copy before every round and sessions are saved from Pi's memory; the approval is bound to the exact candidate and must be newer than the owner's last message; publication is committed with the host before any push and the push credential is issued only then; inbox text is fenced so it cannot imitate the owner; requests for one job queue for the model slot; "nothing needed changing" is a clean result and a standing disagreement asks the owner. Release run 43334310078 succeeded and the gateway was healthy at `da67cac`. The worker image built from it is pinned by the entry above.

## Worker image for the go gate (13 November 2026)

- **Configuration.** New coding jobs pin worker image `sha256:dfbc5b19…`, built from `9e4f36f` (run 43306397865). It carries the worker side of [journal 191](journey/191-go-gate-no-planner.md): no planner, plan check or plan repair, and a plan-mode assignment is refused. `previousImages` stays empty: the previous image expects the planning flow this gateway no longer starts, and no coding job is open on it. No code, migration or Compose change.
- **Deployment.** Not yet recorded as live; a dated note follows on release.

> **Update, 13 November 2026:** merged as `dd43a7a` (PR 484); release run 43308306271 succeeded, the gateway was healthy at `dd43a7a` and the server's `config/coding-pi.json` carried `sha256:dfbc5b19…`. No coding job has run on it.

## Coding jobs start at a Start card, with no planner (13 November 2026)

- **Code.** `coding_start` creates the job waiting for Start and sends the goal in one or two lines, the coder and reviewer models and one Start button. No model runs and no box starts before Start. A message before Start is appended to the request and replaces the card; a tap on the earlier card is refused. The planner, the plan check and plan repair are deleted from the host and the worker, with the plan attachment, the Change button, `leaderModel` and `planCheck`, and the length caps on the request. The host still refuses a build without the owner's approval of the exact request. No migration or Compose change.
- **Configuration.** Coder `anthropic/claude-sonnet-5.5`, reviewer `anthropic/claude-opus-5.5`, effort `medium`.
- **Interim.** Until the next stage, a reply after Start on a stopped job is appended to the request and returns the job to a new Start card.
- **Why.** The owner does not read plans and wants a go gate, then one session. See [journal 191](journey/191-go-gate-no-planner.md) and [the design](coding-simple-loop.md).
- **Deployment.** Host and worker change together; a worker image built from this merge is pinned right after. Not yet released.

> **Update, 13 November 2026:** merged as `9e4f36f` (PR 483) at the head both independent reviewers approved, with the review fixes (a clean rebuild after a reply to a job stopped in review, a fresh Start card when a model changes before Start, the goal shown as plain text, the typed decline path deleted). Release run 43306834191 succeeded and the gateway was healthy at `9e4f36f`. The worker image built from it is pinned by the entry above.

## Worker image for the native protocol and Pi's own tools (13 November 2026)

- **Configuration.** New coding jobs pin worker image `sha256:7e205748…`, built from `991004f` (run 43294388365). It carries the worker side of the native Anthropic protocol ([journal 190](journey/190-pi-native-anthropic-protocol.md)) and Pi's tools and prompt as shipped ([journal 182](journey/182-pi-tools-and-prompt-as-shipped.md)). `previousImages` is emptied: every earlier image speaks the deleted chat-completions route and cannot reach this gateway, and no coding job is open on one. No code, migration or Compose change.
- **Why.** The gateway at `991004f` serves only the new route, so the previous pin could not run a job.
- **Deployment.** Not yet recorded as live; a dated note follows on release.

> **Update, 13 November 2026:** merged as `5076b7d` (PR 482); release run 43296491934 succeeded, the gateway was healthy at `5076b7d` and the server's `config/coding-pi.json` carried `sha256:7e205748…`. No coding job has run on it.

## Coding jobs speak Pi's native Anthropic protocol (13 November 2026)

- **Code.** The coding worker runs Pi's own Anthropic client against a new host route. The host adds the API key, refuses any model but the role's, sets the job's effort, caps the output allowance, records the call with its cost and relays Anthropic's response stream unchanged; Pi stores each turn and resends it exactly. Pi's stock retry handles rate limits and overloads. Deleted: the OpenAI-shaped Pi proxy with its caps of 20 tool calls per message and 12 tools, the buffered-reply recovery machinery, our per-call timers, the request size limits below Anthropic's own, and the OpenRouter fallback for coding jobs. Creating a Pi job or choosing a coding model now requires a model with a direct Anthropic route. Image reads are stock Pi. No migration or Compose change.
- **Why.** In job `9600af57` no earlier turn carried its thinking, and 65 of the 82 longest thinking calls ended in a single search or file read. See [journal 190](journey/190-pi-native-anthropic-protocol.md) and [journal 179](journey/179-first-full-coding-job-review.md).
- **Deployment.** Host and worker change together: the previous worker image cannot reach the new host route, so no coding job should start between this release and the pin of a worker image built from it. Not yet released.
- **Trust boundary (review fixes, 13 November).** The host accepts only the request fields, tools (Pi's own, no server tools), automatic tool choice and beta features Pi sends, and authenticates before reading a request body. Model calls through the host retry for about four minutes, so a gateway restart during a release no longer pauses a running job. The call in flight when the gateway restarts is still billed by Anthropic but gets no usage row: it is recorded as uncertain.
- **Operator note.** A paused Pi job pinned to an older worker image must be moved with `coding_job_update` and `upgradeWorker` before it resumes; none exists in production.

> **Update, 13 November 2026:** merged as `991004f` (PR 479) at the head both independent reviewers approved; release run 43294918807 succeeded and the gateway was healthy at `991004f`. The worker image built from it is pinned by the entry above.

## Verdicts repair memory; forget by saying so (13 November 2026)

- **Code.** A fourth nightly pass, the repair (`repair-v1`): learned facts the judge found overstated or unsupported are rewritten to say only what the owner said, usually as a note of one occasion, and contradicted ones may be retired. It runs only while the judge's record against planted errors passes a gate (at least 8 broken copies and 8 controls in 14 days, 75% caught, at most 25% of controls faulted), on at most 5 facts a night, as revisions of one learner run that a rollback undoes. Chief gains `memory_forget` and is told to correct or forget a memory in the same turn when the owner says it is wrong. `scripts/memory-ledger.sql` ranks learned memory for pruning. Evidence quotes must match whole words. No database or Compose change.
- **Why.** The 12 facts the judge found overstated were still in every turn, nothing read a verdict, and the owner could change memory only through a coding session. Owner approval to build it: 13 November. See [journal 185](journey/185-verdicts-repair-memory.md).
- **Deployment.** Not yet recorded as live; update this entry on release.

> **Update, 13 November 2026:** merged as `a869463` (PR 478) at the head the independent review approved (`1b900ea2`, after one round of requested changes and a CI failure, both recorded in journal 185). Live from 02:32 SGT on 13 November by release run 43280621237; the gateway reported `a869463`, healthy, with no error lines in its first minutes. The repair cannot run until the current judge prompt has a planted-error record that passes the gate, so not before its second night.

## The memory judge checks itself (13 November 2026)

- **Code.** Judge prompt `judge-v3`. A judged turn shows each call's input and result cut short, the exchange before it and the owner's next message. `followed` and `contradicted` need a quote the host can find in the turn. Memories are shuffled, with one planted decoy per batch. A turn lists what the owner had to tell Chief again. After the night's verdicts, the host plants broken copies of supported facts to see whether the judge catches them, and judges a few items again twice with the same model; the facts among them go once to a second model. None of it changes memory or a recorded verdict. No database or Compose change.
- **Configuration.** `config/model-policy.json` gains `judgeSecond`: `openai/gpt-6.1-sol`, through OpenRouter, inside the price ceilings. It is sent learned facts and the owner messages they cite, never a turn's tool calls. The judge itself stays on Claude Opus 5.5.
- **Why.** The judge is the only quality signal on memory, shares a model with what it judges, and had never been checked; the owner labels nothing. See [journal 183](journey/183-can-the-judge-be-trusted.md).
- **Deployment.** Not yet recorded as live; update this entry on release.

> **Update, 13 November 2026:** merged as `8127632` (PR 475) at the head the independent review approved (`8934f151`, after one round of requested changes recorded in journal 183). Live from 01:47 SGT on 13 November by release run 43272924532; the gateway reported `8127632`, healthy, with no error lines in its first minutes, and `model.routes` showed `judgeRoute` `anthropic-direct` and `judgeSecondRoute` `openrouter`. The first night with these checks is 13 November.

## Coding worker runs Pi's tools and prompt as shipped (13 November 2026)

- **Code.** In the coding worker, Pi builds its own system prompt (tool list and tool rules) and our role text is appended; the owner's request is sent once. Tools run in parallel as in stock Pi, with the workspace checkpoint taken only when no tool is running. `bash` has no time limit unless the model passes one; the run deadline and cancellation still stop a command. `grep` truncates like stock Pi, `read` detects images, and large command output goes to a per-run directory that `read` can open. The gate that blocked tools until every document page was read, the 2 MB read refusal and the 20,000-file limit are removed. Workspace confinement is unchanged. No host, migration or Compose change.
- **Why.** In job `9600af57`, 96% of coder turns requested one tool and 93% of its tool calls were shell commands. See [journal 182](journey/182-pi-tools-and-prompt-as-shipped.md) and [journal 179](journey/179-first-full-coding-job-review.md).
- **Deployment.** Worker source only. It reaches coding jobs when a worker image built from it is pinned; not yet built or pinned.

## One request is not a preference: fact kinds, notes and end dates (13 November 2026)

- **Code.** Learner prompt `learner-v6`: each fact says whether it is standing, a note of one occasion or time-bound. Notes are kept out of every turn's context until a repeat on another day makes them a preference. A standing fact on one day's evidence is flagged when it is worded as a habit or rests on a question. Facts keep the messages and days that support them. Time-bound facts are retired the night after their end date. The owner's redirects (asked again, rephrased, pushed back) are stored and count as pitfalls, and the next message is shown beside each turn. Judge prompt `judge-v2` reads a fact's kind and every supporting message with its day. No database or Compose change.
- **Why.** The judge's first run found 12 of 26 learned facts overstated, 10 of them one request saved as a standing preference. See [journal 181](journey/181-one-request-is-not-a-preference.md).
- **Deployment.** Not yet recorded as live; update this entry on release.

> **Update, 13 November 2026:** merged as `e65e13e` (PR 473) at the head the independent review approved (`2260a87d`, after two rounds of requested changes recorded in journal 181). Live from 01:17 SGT on 13 November by release run 43267665243; the gateway reported `e65e13e`, healthy, with no error lines in its first minutes. The first night under `learner-v6` and `judge-v2` is 13 November.

## Main moving no longer rebuilds a coding job (13 November 2026)

- **Code.** An owner-merge coding job's PR is no longer re-implemented when main moves. It goes to its Merge card and merges at the reviewed head like any PR. Only a conflict reported by GitHub, with main actually moved, runs the existing re-apply path, which stays as an interim. The two-rebase cap is removed. While GitHub recomputes whether the PR can merge, the Merge card and a recorded tap are kept. Host only; no worker image, migration or Compose change.
- **Why.** Job `9600af57` was rebuilt twice because main moved, once for a docs-only commit: $68 of its $104. See [journal 180](journey/180-main-moving-is-not-an-event.md) and [journal 179](journey/179-first-full-coding-job-review.md).
- **Deployment.** Not yet recorded as live; a dated note follows on release.

> **Update, 13 November 2026:** merged as `62f8a4f` (PR 472); release run 43265516644 succeeded and the gateway was healthy at `62f8a4f`. Correction to journal 180's wording: a stale conflict reading with main unmoved does not simply wait for the next tick; the job returns to awaiting CI, which drops a recorded Merge tap, and the existing one-hour wait can then park it for manual review.

## Shared links: study list or Reader (12 November 2026)

- **Code.** Chief classifies a shared link as study material or offline reading and saves it to a new study list, to Reader, or both, with a choice card when unsure. Written by coding job `9600af57` (PR 463).
- **Migration.** `db/036_study_resources.sql` adds three tables and changes no existing one; installed by the reviewed operator rollout `scripts/deploy-study-list.py`.
- **Why.** Everything shared was going to Reader. See [journal 178](journey/178-study-list-link-classification.md); the job's cost and duration are reviewed in [journal 179](journey/179-first-full-coding-job-review.md).
- **Deployment.** Merged as `2910171b`; rollout and release run 43239335489 succeeded on 12 November and the gateway was healthy at `2910171b`. Picker eval before merge: pooled recall 98.4% against the 0.97 floor. No link has been saved through it yet.

## Coding attempts may run three hours (12 November 2026)

- **Configuration.** New Pi coding jobs get 180 minutes per attempt instead of 150, the most one attempt may run. Model and tool-call limits, models and effort are unchanged. No code, migration or Compose change.
- **Why.** The first Opus 5.5 job, `9600af57`, spent 102 minutes implementing and ran out of time 40 minutes into its first review. See [journal 169](journey/169-three-hour-coding-attempts.md).
- **Deployment.** Not yet recorded as live; a dated note follows on release.

## Chief builds with `kite build`; worker image with Kite 0.2.0 (12 November 2026)

- **Code.** `kite run build` compiles both projects with `kite build` instead of `tsc`, and the gateway image builds use it instead of the esbuild script, which is removed with the direct `esbuild` dependency. Type checking is unchanged. No migration.
- **Configuration.** New coding jobs pin worker image `sha256:8da97981…`, built from `d2d7d3b` (run 43148537031), which carries Kite 0.2.0. The previous image `sha256:33639fbe…` moves to `previousImages`, so paused jobs on it still resume. The list holds at most ten, so the oldest, `sha256:ba99d955…` from 20 October, is dropped; both jobs recorded on it are finished.
- **Why.** Two CI jobs and every coding job spent about 20 s on a `tsc` emit beside a separate type check. See [journal 168](journey/168-kite-builds-typescript.md#build-switch-12-november-2026).
- **Deployment.** Not yet recorded as live; a dated note follows on release.

> **Update, 12 November 2026:** merged as `aac9036` (PR 458); release run 43150674748 succeeded and the gateway was healthy at `aac9036`. The `kite run build` step in the two CI jobs fell from a median of 17 s over seven runs to under 1 s. "Every coding job spent about 20 s" above is an estimate from those CI jobs; a coding job's build was not measured.

## Kite 0.2.0 pinned (12 November 2026)

- **Code.** `tools/kite.json` pins Kite 0.2.0, which adds `kite build`. Nothing calls it yet; installs and script runs are unchanged. No migration.
- **Why.** First step towards building Chief's TypeScript with Kite instead of `tsc` and esbuild. See [journal 168](journey/168-kite-builds-typescript.md).
- **Deployment.** Not yet recorded as live; update this entry on release.

> **Update, 12 November 2026:** merged as `d2d7d3b` (PR 457); release run 43148594589 succeeded and the gateway was healthy at `d2d7d3b`.

## Worker image with re-review on the delta (12 November 2026)

- **Configuration.** New coding jobs pin worker image `sha256:33639fbe…`, built from `f6df014` (PR 453): 32,000-character document pages, and a review round after a repair reads the earlier findings and the diff since the reviewed candidate. The image also carries undici 8.12.4 from PR 444. The previous image `sha256:e67dc9ea…` moves to `previousImages`, so paused jobs on it still resume. See [journal 167](journey/167-review-that-reads-what-changed.md).
- **Deployment.** Not yet recorded as live; a dated note follows on release.

## Review that reads what changed (10 November 2026)

> **Update, 12 November 2026:** merged as `f6df014` (PR 453); release run 43067976394 succeeded and the gateway was healthy. Worker image `sha256:33639fbe…` built from it (run 43068218098) and pinned in the entry above.

- **Code.** Worker only. `read_document` pages are 32,000 characters instead of 4,000, and a review round after a repair in the same run reads the earlier findings and the diff since the reviewed candidate, with the complete diff as optional reading. No host, database or Compose change; it takes effect when a worker image built from this change is pinned.
- **Why.** The reviewer cost $16.06 of about $17 on job `4ba7fa41`, with 97% of its prompt tokens already read from cache. See [journal 167](journey/167-review-that-reads-what-changed.md).
- **Deployment.** Not yet recorded as live; update this entry on release.

## Four test shards in CI (11 November 2026)

- **Code.** CI splits the TypeScript tests four ways instead of six, with re-recorded shard weights. Nothing in the running application changes.
- **Why.** Jobs were waiting for runners: a run wants 13 jobs, and no more than 20 were seen running at once across the account. See [journal 165](journey/165-four-test-shards.md).
- **Deployment.** Not yet recorded as live; update this entry on release.

> **Update, 12 November 2026:** live in `dcb7ea3` (PR 448, release run 43057521898). Main's first four-shard run (43056656534) took 68, 95, 88 and 66 s for its test steps. Its jobs were done after about 3 minutes 15 seconds, and the final gate job then waited about 110 s to start, so the run took just over 5 minutes; the host reports `dcb7ea3` with a healthy gateway.

## Claude models everywhere (11 November 2026)

> **Update, 12 November 2026:** live in `8ccbe34` (PR 445, release run 43055693795). `model.routes` at startup: `mainRoute`, `standardRoute`, `fastRoute`, `judgeRoute` and `mediaRoute` all `anthropic-direct`. One call each through the released router inside the gateway returned `pong` direct with no fallback: Haiku 5.5 (1.6 s, $0.0000046), Sonnet 5.5 (1.4 s, $0.000092), Opus 5.5 (1.2 s, $0.000184). No `model.provider_fallback` in the first 20 minutes.

- **Configuration.** `config/model-policy.json`: the `fast` agent tier (the default) moves from `google/gemini-3.8-flash` to `anthropic/claude-haiku-5.5`, the judge from `openai/gpt-6.1-sol` to `anthropic/claude-opus-5.5`, and Sonnet 5.5 and Haiku 5.5 join the direct Anthropic map. Opus 5.5 stays the main model and the `standard` tier. Jev, embeddings, speech and the search helper are unchanged.
- **Code.** The direct adapter accepts Sonnet 5.5 and Haiku 5.5; a rate limit cools only the model that hit it; each fallback to OpenRouter sends the owner a Telegram message (at most one per fault an hour). Haiku's recorded cost uses its under-100,000-token price. No database or Compose change; releases normally, after PR 442's rollout.
- **Why.** The owner asked for every model to move to Claude, using monthly Claude credits. See [journal 164](journey/164-claude-models-everywhere.md).
- **Deployment.** Not yet recorded as live; update this entry on release.

## Direct Anthropic route enabled: live in `ef825c4` (11 November 2026)

- **Change.** PR 442: the gateway receives `ANTHROPIC_API_KEY` and `ANTHROPIC_WORKSPACE_ID`; Chief's loop, the learner and the judge send 32,000-token output allowances; Pi coding uses Opus 5.5 for every role with a 64,000-token reviewer allowance.
- **Rollout.** Merged as `ef825c4`; the automatic release refused the Compose change as designed; the operator rollout (`scripts/deploy-anthropic-key.py`) deployed it, healthy, with the key configured. See [journal 161](journey/161-enabling-direct-anthropic.md).
- **Verified live.** `model.routes` shows the main, standard and media roles on `anthropic-direct`; a live Opus 5.5 call went direct with no fallback.

## Browser errors reach the agent (11 November 2026)

- **Code.** A command the public browser refuses now reaches the browser agent as `BROWSER_REFUSED`, with the browser's reason cut to 300 characters and marked untrusted, instead of the generic `TOOL_FAILED`. Gateway only; the browser service and images are unchanged, so no refresh is needed. No database or Compose change.
- **Why.** The first real tasks ran on 8, 9 and 11 November. On 11 November 6 of 13 clicks failed on SingPost, and neither the agent nor the journal kept the reason. See [journal 163](journey/163-browser-errors-reach-the-agent.md).
- **Deployment.** [PR 447](https://github.com/akhilvuputuri/chief-agent/pull/447) merged as `1cb516b`, and the automatic [release run](https://github.com/akhilvuputuri/chief-agent/actions/runs/43054717193) succeeded at 16:06 UTC on 11 November. The host reports `1cb516b` with a healthy gateway, and the running build contains `BROWSER_REFUSED`. No browser call has run since, so no reason has been recorded yet.

## Dependency updates for published advisories (11 November 2026)

- **Code.** Lockfiles and one pin; no source change. Root lockfile: body-parser 2.4.0, qs 6.17.1, ip-address 10.7.6, fast-uri 3.1.9 and 4.2.3, fastify 5.12.8 (with find-my-way 9.10.0, ret 0.5.1 and safe-regex2 5.1.2). Pi runtime: `undici` pinned at 8.12.4 instead of 8.10.2. No database or Compose change.
- **Why.** The OSV database listed advisories against these versions. Read from source, Chief does not reach the affected behaviour of the updated packages; only the worker's undici copies serve requests, to its own gateway and GitHub's API. See [journal 162](journey/162-advisories-in-the-dependency-tree.md).
- **Not fixed.** zod 3.25.76 (fixed only in 4.6.6), minimatch 10.2.6 (fixed only in 11.0.1) and the undici 8.10.2 that `pi-coding-agent` 1.1.0 pins exactly. That copy loads first in a worker and serves every request except the model calls. Each needs a major upgrade or a `pi-coding-agent` upgrade to 1.5.x, and waits for the owner's decision.
- **Deployment.** [PR 444](https://github.com/akhilvuputuri/chief-agent/pull/444) merged as `1335f6d` on 11 November. Release run 43049608684 succeeded, and the host reports `1335f6d` with a healthy gateway on fastify 5.12.8. A worker's model calls use undici 8.12.4 only with a worker image built from this change; none has been built.

## A direct Anthropic pathway beside OpenRouter, inert until enabled (11 November 2026)

- **Code.** `src/model-router.ts` can send an Anthropic model mapped under `providers.anthropic` in `config/model-policy.json` (today Opus 5.5) to the Anthropic Messages API (`src/anthropic.ts`) instead of OpenRouter, with a one-call OpenRouter fallback for failures before any output and cooldowns. It does so only with `MODEL_PROVIDER=anthropic` (the new default in `config/runtime.json`) and `ANTHROPIC_API_KEY` reaching the gateway. Startup logs `model.routes`; `model.completed`/`model.failed` gain `route` and `fallbackFrom`, and `model.provider_fallback` is new. `scripts/deploy-anthropic-key.py` is the reviewed operator rollout for the key. No database or Compose change; version unchanged (0.3.110), untagged.
- **Why.** Most model spend already reached Anthropic through OpenRouter, and the owner asked for a direct pathway with a way to switch. See [journal 160](journey/160-direct-anthropic-provider.md) and [model providers](model-providers.md).
- **Behaviour in production: unchanged.** Compose does not pass `ANTHROPIC_API_KEY` to the gateway and the host has no key, so every call still goes through OpenRouter exactly as before. Enabling is the separate, owner-approved change of [journal 161](journey/161-enabling-direct-anthropic.md).
- **Deployment.** [PR 441](https://github.com/akhilvuputuri/chief-agent/pull/441) merged from head `867690c` as `a7c1993` on 11 November. Checks run 43004466110 and [release run 43004943097](https://github.com/akhilvuputuri/chief-agent/actions/runs/43004943097) succeeded; `kite run release:status` reports state success, recorded at 10:37:13 UTC: the exact commit deployed and startup health passed at release time.
- **Limitations.** The direct route has not run in production: the evidence for it is mocked tests and local live runs with a temporary key, where OpenRouter and the sandbox were stand-ins ([live verification](model-providers.md#live-verification-11-november-2026)). The release receipt does not show `model.routes`, current health or feature acceptance.

## Serial test runs share one process (11 November 2026)

- **Code.** Tests only. `kite run test:ts` loads every test file into one process when it runs serially, and believes that run only if it finishes and exits cleanly: files that failed or did not report run again on their own, and an unexplained failure or a crash sends every file through a process of its own. CI's parallel runs keep a process per file. `TEST_ISOLATION=process` restores the old behaviour.
- **Why.** Each file's own process recompiled the test database engine and reloaded the application. See [journal 159](journey/159-shared-process-test-runs.md).
- **Deployment.** [PR 439](https://github.com/akhilvuputuri/chief-agent/pull/439) merged as `2b4521c` on 11 November. Release run 42952550134 succeeded, and the host reports `2b4521c` with a healthy gateway.

## Reused test databases (10 November 2026)

- **Code.** Tests only. A database a test closes is emptied and handed to the next test, instead of each test restoring a snapshot. `TEST_DB_REUSE=0` turns it off. No migration, and nothing in the running application changes.
- **Why.** Creating databases took most of a test run's time. See [journal 158](journey/158-reused-test-databases.md).
- **Deployment.** [PR 435](https://github.com/akhilvuputuri/chief-agent/pull/435) merged as `3d02997` on 11 November; the host later reported `b2cb9e4`, which contains it, with a healthy gateway. CI's six test steps took 324–397 s across five runs, against 617 s before.

## A nightly judge of memory (10 November 2026)

- **Code.** After the item and procedure passes, the learner runs a judge (`judge-v1`): each new learned fact against the owner's message it cites, and each owner turn past the success window against the memory that was in its context (which items were relevant, and whether each was followed, ignored or contradicted). Verdicts go to `events` and, for turns, to trace export as `memory_relevant` and `memory_followed`. It changes no memory. No database or Compose change.
- **Configuration.** `config/model-policy.json` gains `judge`: `openai/gpt-6.1-sol`, a different family from the main model and the learner, inside the existing price ceilings.
- **Why.** Nothing checked whether a saved fact means what the owner said, or whether memory in context is used, and the owner rates nothing. See [journal 157](journey/157-nightly-memory-judge.md).
- **Review.** Independent review (Claude Opus 5.5) requested changes on `a223976`: a batch the model could not answer was marked read with no verdicts, items written in the same instant could be skipped at a batch boundary, a still-running turn was passed over, and the tracing doc overstated privacy under content capture. All fixed; it approved `e3c1248`.
- **Deployment.** Merged as `fdff479` (PR 436) and live from 10:20 SGT on 11 November by the [release run](https://github.com/akhilvuputuri/chief-agent/actions/runs/42945250105); the gateway reported `fdff479` and healthy. The first judge run is due on the night of 12 November.

## Worker image with room for the whole plan (9 November 2026)

- **Configuration.** New coding jobs pin worker image `sha256:e67dc9ea…`, built from `fa058f9` (PR 431), and the coder and planner allowance rises from 16,000 to 128,000 output tokens. The reviewer keeps 16,000. The previous image `sha256:7d931493…` moves to `previousImages`, so paused jobs on it still resume with their stored settings. The acceptance provider helper accepts the same bound.
- **Why.** Job `d5a8bd74` paused when its planning report reached 16,000 tokens. See [journal 156](journey/156-room-for-the-whole-plan.md).
- **Deployment.** Not yet recorded as live; update this entry on release.

## Room for the whole plan: larger output allowance for coding calls (9 November 2026)

- **Code.** Coder and planner model calls may use up to 128,000 output tokens; the reviewer keeps 16,000 unless `reviewerMaxOutputTokens` is set. A call's time limit grows with its allowance, and the worker waits for the reply that long (through undici 8's fetch, now a direct dependency of the Pi runtime). The profile stays at 16,000 until a worker image built from this change is pinned. No database or Compose change.
- **Why.** Job `d5a8bd74` paused when its planning report reached the 16,000-token limit. See [journal 156](journey/156-room-for-the-whole-plan.md).
- **Deployment.** Live in `fa058f9` on 9 November 2026: the main checks and release workflow passed, the production `RELEASE` matched and the gateway was healthy.

## Text Postgres cannot store no longer pauses coding jobs (8 November 2026)

- **Code.** The coding host makes descriptive worker and model text storable (NUL removed, lone surrogates replaced) where it writes it, keeps the provider traffic, sealed copies and Pi sessions exact, refuses code or a report document that is not storable text, and names a Postgres value refusal `database_value_rejected`. The Pi runtime's report check also refuses NUL; workers get that with the next pinned image. No database or Compose change.
- **Why.** Job `280f2d70` paused when Postgres refused a coder reply that contained a NUL character. See [journal 155](journey/155-text-postgres-cannot-store.md).
- **Deployment.** Not yet recorded as live; update this entry on release.

## Memory in agentwatch: live in `4e8f886`, backfilled by `c8f00dc` (5 November 2026)

- **What merged.** agentwatch#20 (`ce79f96`): a Memory page, each item's history linked to its source, and the items in each model call's context, from GenAI memory spans; schema 11. [PR 421](https://github.com/akhilvuputuri/chief-agent/pull/421) (`4e8f886`): Chief exports its memory selection, `memory_recall` and `memory_list` reads, and every committed revision, and traces learner runs under the service `chief-learner`. [PR 423](https://github.com/akhilvuputuri/chief-agent/pull/423) (`c8f00dc`): a backfill of memory from before the export.
- **Review.** Independent review (Claude Opus 5.5) requested changes on every one of them (the reads labelled as context, a deletion that did not stick, reversible key hashes, the learner feeding the turns' monitors, an orphan parent in the backfill), and approved each merged head; hosted CI passed.
- **Release.** With the owner's approval: the agentwatch volume was archived (`/var/backups/agentwatch-pre-schema11/`), the operator update installed `sha256:45d4c67c…`, and the automatic release of `4e8f886` followed (run 42037539378). The backfill then sent 58 revisions and 37 runs' context. The older image cannot read schema 11, so going back means re-pinning it and restoring that archive by hand, which has not been tried.
- **Pending:** a live turn's memory spans, and a traced learner run.

[Journal 153](journey/153-memory-transparency.md).

## Worker image that repairs failed checks (5 November 2026)

- **Configuration.** New coding jobs pin worker image `sha256:7d931493…`, built from `2ce1fd6` (PR 424), which sends failed checks back to the coder. The previous image `sha256:c7cec104…` moves to `previousImages`, so paused jobs on it still resume, and `coding_job_update` with `upgradeWorker` can move one to this image.
- **Deployment.** Not yet recorded as live; update this entry on release.

## Failed checks go back to the coder (5 November 2026)

- **Code.** When the host's configured checks fail on a Pi build, the coder gets the failures as a `check_failures` document and up to two repair rounds per worker run before the job pauses. A failed check's stored output starts with a digest of its failure lines. `coding_job_update` gains `upgradeWorker`, which moves a stopped Pi job to the current worker image. No database or Compose change.
- **Why.** Job `c43f2113` paused on 12 failing tests that nobody could see or send back. See [journal 154](journey/154-failed-checks-go-back-to-the-coder.md).
- **Deployment.** Not yet recorded as live. The worker part needs a new pinned image; update this entry on release.

## Procedures run to 2,000 characters; fact refusals become flags (3 November 2026)

- **Code.** A procedure may run to 2,000 characters, and learned items get 30,000 characters of a turn's context. A refused malformed call says which field failed. A fact's word checks now flag instead of refusing; a value of framing words only, or one sharing no word with its quote, is still refused. An added number, negation, address, link or payment word is a warning flag. No prompt version, database or Compose change.
- **Why.** On the first two nights, all 15 procedure refusals were over the 800-character limit, and 13 facts were refused by the word checks, most of them well worded. See [journal 130](journey/130-nightly-learner.md#first-two-nights-of-procedures-and-refusals-become-flags--2026-11-03).
- **Review.** Independent review (Claude Opus 5.5) requested changes on `4492e8b`: long procedures were cut to 1,000 characters when shown for revision, invented recipients saved with routine flags only, and the exfiltration pattern missed "shared". All fixed, and it approved `a739ab6`, `67a5d90` and the final head, which merges main and adds doc edits only. Its remaining low notes: file names also raise the contact warning, and a few phrasings ("the PIN on the card", a spaced-out " . ") are not caught.
- **Deployment.** Merged as `d3f1234` (PR 418) on 5 November. Its own release run stopped at the current-main check because PR 423 had already landed. Live in `c8f00dc`, which contains it, by the [release run](https://github.com/akhilvuputuri/chief-agent/actions/runs/42041411757) at 22:05 SGT. The facts pass first ran under these limits on 6 November. The weekly procedure pass was next due on 11 November; on 8 November its progress was moved back a week, with the owner's approval, and it re-ran the 20 October to 2 November window on 9 November, lengthening the coding and calendar procedures ([journal 130](journey/130-nightly-learner.md#re-running-one-procedure-window-under-the-new-limit--2026-11-08)).

## Worker image with failure-hunting review, and the plan check on (4 November 2026)

- **Configuration.** New coding jobs pin worker image `sha256:c7cec104…`, built from `f70dade` (PRs 419 and 420), and `config/coding-pi.json` turns on `planCheck`. The previous image moves to `previousImages`.
- **Effect.** The reviewer hunts for failures and may test in its own checkout; the plan is checked against the request before a one-tap Start card. See [journal 151](journey/151-review-that-looks-for-failures.md).
- **Deployment.** Not yet recorded as live; update this entry on release.

## Fixes reach an open coding PR (4 November 2026)

- **Code.** The owner's fix requests on an open owner-merge PR go to its next feedback round. Database, Compose, environment and workflow changes stop only after review feedback and CI, and the stop names what is left for a person. A test fails migrations without their Compose line and rollout script. No database or Compose change.
- **Why.** Nobody could fix PR 416 through Chief. See [journal 152](journey/152-fixes-reach-an-open-pr.md).
- **Deployment.** Not yet recorded as live; update this entry on release.

## Reviews that look for failures, and a one-tap Start card (4 November 2026)

- **Code.** The coding reviewer follows REVIEW.md and [docs/coding-checklist.md](coding-checklist.md), checks the owner's request requirement by requirement, and may test the candidate in its disposable checkout. The planner leads with the request's requirements, and `planCheck` has the reviewer check the plan before a short Start card. No database or Compose change.
- **Why.** A self-review approved PR 416 with five blocking bugs. See [journal 151](journey/151-review-that-looks-for-failures.md).
- **Deployment.** Not yet recorded as live. The worker part needs a new pinned image, and `planCheck` is switched on with that pin.

## Coding reviewer back to Claude Opus 5.5 (3 November 2026)

- **Configuration.** `config/coding-pi.json` and `config/coding.json` return the coding reviewer to `anthropic/claude-opus-5.5`. DeepSeek V4.1 Flash 1017 stays the planner and coder. New jobs only.
- **Why.** DeepSeek approved its own study-links change (PR 416) in one round. An independent Opus review then found five blocking bugs and a missing migration rollout. See the [coding-agent lessons](journey/coding-agent-lessons.md).
- **Deployment.** Not yet recorded as live; update this entry on release.

## Worker image that survives gateway restarts (2 November 2026)

- **Configuration.** New coding jobs pin worker image `sha256:e3aa876d…`, built from `fd7b16d`, which carries the restart fixes in [journal 150](journey/150-coding-through-gateway-restarts.md). The previous image moves to `previousImages`, so paused jobs can still resume on it. The baked box image still holds the previous digest until its next weekly build, so the first boxes pull this one.
- **Deployment.** Not yet recorded as live; update this entry on release.

## Coding jobs survive gateway restarts (1 November 2026)

- **Code.** Workers wait out an unreachable gateway, heartbeats cancel only on a refusal, a restart-cut model call is recorded and retried once, exit codes name the failure, and `node_modules` links stay out of artifacts. No database or Compose change.
- **Why.** A six-second gateway restart ended job `34493cd9`. See [journal 150](journey/150-coding-through-gateway-restarts.md).
- **Deployment.** Not yet recorded as live. The worker part also needs a new pinned image; update this entry on release.

## Installed `444a334` — scheduled public browser refresh (2 November 2026)

- **Code.** `scripts/scheduled-refresh-public-browser.py` and three systemd units refresh the public browser when its image is 28 days old, retry refusals daily, prune dangling images and all build cache, and send the owner a Telegram notice on failure, or when still busy on day 35. `refresh-public-browser.py` now tags the previous images `:rollback`, because an untagged previous image was deleted by the next release's prune. See [public browser](public-browser.md#on-a-schedule).
- **Measured.** One refresh added 3.44 GB in 5 minutes 59 seconds. The prune then freed 8.86 GB, leaving 31.30 GB used. By subtraction, most of that was about 7.47 GB of cache from before the run. Over 30 days there was no work from 20:00 to 00:59 UTC. A dangling prune does not reach the old tagged and digest-pinned images.
- **Review.** Independent review (Claude Opus 5.5) requested changes on `8f8e0ff`, because damaged state stopped both the refresh and its notice and daily figures defeated the weekly limit, then approved `3d7ec13`.
- **Release.** [PR 412](https://github.com/akhilvuputuri/chief-agent/pull/412) merged as `444a334`, and release run 41389044231 succeeded. With the owner's approval, the units were installed and the timer enabled, and one `--now` run passed under systemd. Both `:rollback` images started after the prune, and the services were healthy.
- **Rollback.** See [rolling back a swap](public-browser.md#on-a-schedule). To stop the schedule, run `systemctl disable --now chief-public-browser-refresh.timer`.
- **Pending:** a real timer refresh, in about 28 days, and a real failure notice. Telegram accepted the test notice, but its arrival was not checked from here.

[Journal 149](journey/149-scheduled-browser-refresh.md).

## Installed `9e26701` by operator rollout — public browser agent (2 November 2026)

- **What merged.** [PR 406](https://github.com/akhilvuputuri/chief-agent/pull/406) merged as `9e26701`. Chief can delegate to `browser`, an agent with an anonymous Chromium for public sites, in its own container, network and proxy, with no logins or private data. See [public browser](public-browser.md).
- **Review.** Independent review (Claude Opus 5.5) requested changes on four commits, the last for a conflict with main, and approved the merged head `500bba7`; hosted CI passed.
- **Release.** With the owner's approval, the operator ran `deploy-public-browser.py` from the baseline `6409f9a`. It reported the probe passed and the gateway healthy, with a browser memory peak of 551 MiB of 640 MiB. The automatic release for that commit failed on a held lock, most likely the rollout's, and the next one, `5fd0e74`, succeeded (run 41384595876), so ordinary releases work again.
- **Refresh.** `refresh-public-browser.py` passed for real the same day, with a peak of 538 MiB, on Chromium 156.0.8078.73.
- **Rollback.** Set `PUBLIC_BROWSER=off` in `.env`, recreate the gateway and stop the two services.
- **Pending:** a first real task, which is also the first proof that a provider accepts the tool's schema; and a scheduled refresh ([journal 149](journey/149-scheduled-browser-refresh.md)). Host disk use grew from 29 GB to 36 GB of 58 GB, with 12.4 GB of images and 4.6 GB of build cache reclaimable, so prune them.

[Journal 148](journey/148-public-browser-agent.md#release-closure--2026-11-02).

## Installed `6409f9a` by operator update and release — drift detection, muted (2 November 2026)

- **What merged.** [PR 409](https://github.com/akhilvuputuri/chief-agent/pull/409) merged as `6409f9a`: drift alert wording in the relay, and `compose.yaml` pins the image from agentwatch `d3f4e1c` (agentwatch#18 and #19), which adds drift comparison, drift monitors and `muted`, and upgrades its database to schema 10.
- **Review.** Independent review (Claude Opus 5.5) requested changes on both repositories and approved the merged heads; hosted CI passed.
- **Release.** With the owner's approval, the agentwatch volume was archived on the host, then the operator ran `deploy-agentwatch-update.py`, which reported `sha256:cd3fd562…` healthy. Five drift monitors were created muted at about 03:29:46 UTC, and the automatic release of `6409f9a` finished at about 03:32 (run 41383531512). The monitors read OK at first, as they must, since one fires only after six hourly breaches in a row.
- **Rollback.** The older image refuses schema 10, so there is no automatic rollback. Going back means re-pinning the old image and restoring the archive in `/var/backups/agentwatch-pre-schema10/` by hand, which loses what was written since and has not been tried. Chief keeps running either way.
- **Pending:** a real drift firing, the new wording on Telegram, the false-firing rate on real traffic, and the owner's decision on unmuting after a few weeks.

[Journal 147](journey/147-drift-detection.md#release-closure--2026-11-02).

## Coding reviewer moves to DeepSeek V4.1 Flash 1017 (1 November 2026)

- **Configuration.** `config/coding-pi.json` and `config/coding.json` change the default coding reviewer from `anthropic/claude-opus-5.5` to `deepseek/deepseek-v4.1-flash-1017`, so all coding roles use the same model. The reviewer still runs in its own session with read-only tools. It applies to new jobs; a stopped job changes through `coding_job_update`.
- **Why.** The owner chose it for cost and speed. On job `34493cd9`, Opus reviews cost $6.56 of the job's $7.19 by 1 November. See the [coding-agent lessons](journey/coding-agent-lessons.md).
- **Deployment.** Not yet recorded as live; update this entry on release.

## Mail recall on pgvector (1 November 2026)

- **Code.** `gmail_recall` searches with an exact pgvector query in Postgres instead of scanning in gateway memory. Migration 035 adds the column, filled from the stored vectors without re-embedding. The old column stays for rollback. Saves are now required, and excerpts are always Gmail's snippet.
- **Why.** Chief had two ways of doing the same search once pgvector was installed. See [journal 146](journey/146-mail-recall-pgvector.md) and [mail recall](mail-recall.md).
- **Review.** Independent review (Claude Opus 5.5) requested changes on `73f2e4a`, because one unsavable email could stop indexing, then approved `46b0aef`.
- **Deployment.** [PR 404](https://github.com/akhilvuputuri/chief-agent/pull/404) merged as `d58a9ca`. `scripts/deploy-mail-vectors.py` applied migration 35 with Postgres left running, and release run 41330931237 succeeded. The host reports `d58a9ca` with a healthy gateway.
- **Measured.** On 30 real questions the top 10 matched the old scan every time. All 2,811 chunks converted with 0 embedding tokens. Search takes a median 57 ms, up from 6 ms. Live use through Telegram is not measured.

## Coding jobs notice PRs finished on GitHub (1 November 2026)

- **Code.** The host compares parked coding PRs with GitHub every 15 minutes, and `coding_cancel` checks first, so a PR merged or closed outside Chief finishes its job. No worker image, database or Compose change.
- **Why.** PR 305 merged on 21 October but its job still looked open, and Chief told the owner to close it. See [journal 145](journey/145-prs-finished-on-github.md).
- **Deployment.** [PR 402](https://github.com/akhilvuputuri/chief-agent/pull/402) merged as `615b77e`, and the automatic release (run 41326916652) succeeded. The first sweep moved `8dfdfbf0` to `merged_on_github` and left open draft PR 232 parked, with no check failures logged.

## Procedures replace one-item lessons (1 November 2026)

- **Code.** Prompt `learner-v5` saves facts only. `procedures-v1` reads two weeks of work together and revises one procedure per kind of work. No migration.
- **Why.** One-item lessons were clearly useful 1 time in 33 in an offline comparison, against 8 in 11 for procedures. See [journal 130](journey/130-nightly-learner.md#procedures-replace-one-item-lessons--2026-11-01).
- **Review.** Independent review (Claude Opus 5.5) requested changes on `8111a1a` and `c04c301`, then approved `b4e8f84`. Its one remaining low finding: an empty model response after accepted proposals fails that window until the next night.
- **Deployment.** [PR 399](https://github.com/akhilvuputuri/chief-agent/pull/399) merged as `385e0d7`. Release run 41314961290 succeeded, and the host reports `385e0d7` with a healthy gateway since 14:12 UTC on 1 November. First run due from 03:30 Singapore on 2 November; what it writes is not yet measured.

## Baked coding box image (1 November 2026)

- **Code.** The boot script skips Docker's install and the image pull when already present. `deploy/boxes/box-image.json` adds the weekly image pipeline, and the boxes stack gains the `CodingImage` parameter and permission to launch the baked image. No migration.
- **Why.** Each box installs Docker and pulls 331 MB on every boot. See [journal 144](journey/144-baked-box-image.md).
- **Review.** Independent review (Claude Opus 5.5) requested changes on `750faaa` (the image parameter could not be written, and switching `CodingImage` would have changed nothing), then approved `fbe06f4`.
- **Deployment.** [PR 397](https://github.com/akhilvuputuri/chief-agent/pull/397) merged as `64758a0`. Release run 41302711999 succeeded, and the host reports `64758a0` with a healthy gateway. The boot script's guards are live.
- **AWS rollout.** The owner applied both stacks on 1 November. An image was published to the parameter, and the coding template's default version 2 reads it. Dry-run permission check on the coding template: 16 passed, 0 failed, 4 inconclusive. No new coding box had been created at 14:16 UTC, so no launch from it has been observed.

## The learner looks further back (1 November 2026)

- **Code.** Prompt `learner-v4`: 90 days back instead of 14, up to 40 tasks and 100 turns a run, batches of 10 kept as they finish, `learner-v3` items mined again. No migration.
- **Why.** 128 of 183 turns had never been reviewed. See [journal 130](journey/130-nightly-learner.md#looking-further-back--2026-11-01).
- **Review.** Independent review (Claude Opus 5.5) requested changes on `7c242bc`, `829f813` and `05f3b8b`, then approved `8538984`.
- **Deployment.** [PR 395](https://github.com/akhilvuputuri/chief-agent/pull/395) merged as `ffca692`. The automatic release succeeded, and the host reports `ffca692` with a healthy gateway since 11:04:55 UTC on 1 November. First run due at 03:30 Singapore on 2 November.

## Recall over conversations and memories (1 November 2026)

- **Code.** `memory_recall` searches past messages and memories by meaning and keyword. Adds migration 034, the pgvector Postgres image and a background indexer.
- **Why.** Step 2 of issue 326. See [recall](recall.md) and [journal 143](journey/143-recall-with-pgvector.md).
- **Deployment.** Live in `48d22d1` through the operator rollout on 1 November, and the merge's release passed on rerun. Backfill finished: 571 messages and 14 memories.
- **Follow-up, live in `40e9a6f`.** Keywords must all match when fused, after the [evaluation](recall.md#evaluation) showed any-word matches pushing out the best results. App only. The same questions through the live code gave the same counts as the test variant.

## An approval covers the spec, not who carries it out (31 October 2026)

- **Code.** Requirement approval now hashes only the job, objective, context and plan. Earlier approvals stay valid. The new `coding_job_update` changes the models or limits of a stopped job on the owner's request. No worker image, database or Compose change.
- **Why.** Editing a paused job's reviewer invalidated its approval. See [journal 142](journey/142-approval-covers-the-spec.md).
- **Deployment.** [PR 373](https://github.com/akhilvuputuri/chief-agent/pull/373) merged as `000f2b2`, and the automatic release (run 41269771687) succeeded on 1 November 2026. `coding_job_update` has not yet been used on a live job.

## Deployed `ea9943c` and `c54ddcb` (untagged) — the learner's record, and saving more (#326)

- **What merged.** [PR 375](https://github.com/akhilvuputuri/chief-agent/pull/375) as `ea9943c`: each learner run keeps a private record of its input, model calls, proposals with verdicts, and item outcomes. [PR 385](https://github.com/akhilvuputuri/chief-agent/pull/385) as `c54ddcb`: prompt `learner-v3` errs toward saving, reworded facts are flagged rather than refused, learned items get 12,000 characters of the prompt, up to 60 turns a night, and items reviewed under earlier prompts are mined again once. No migration.
- **Review.** Independent review (Claude Opus 5.5) requested changes on `c233481` (half an emoji or a failed insert could fail a run) and on `5c449bb` (a paraphrased fact would make every owner turn log a warning), then approved `e566ac5` and `0e5de43`. Hosted CI passed on both.
- **Release.** `c54ddcb` recorded at 17:20:30 UTC on 31 October; the host reported it healthy, with no `error`- or `warn`-level line in the gateway container's log at that point.
- **First run.** 03:32 SGT on 1 November: 55 items, 1 fact and 5 lessons saved, 5 facts refused, $0.17. See [journal 130](journey/130-nightly-learner.md#first-night-under-the-new-rules-and-pruning--2026-11-01).

## Parallel test files in CI (1 November 2026)

- **What merged.** [PR 389](https://github.com/akhilvuputuri/chief-agent/pull/389) (`a02cbd8`): CI test shards run four test files at a time, by the owner's decision. Everywhere else stays serial. CI configuration only.
- **Result.** `checks` took 136–138 s on the PR and 151 s on main with the gateway image.
- **Review.** Independent review (Claude Opus 5.5) approved the merged head `e7a74c3`.
- **Release.** `checks` on main passed (run 41227670597). The automatic release (run 41227879255) succeeded, and the host reports `a02cbd8` with a healthy gateway. A release for the superseded `d5ac1a3` (run 41227899983) was refused at "Verify current main", as designed.
- **Open risk.** The crash from journal 123 is still unexplained. See [journal 141](journey/141-parallel-test-files.md) for what to watch for.

## Docs-only checks (1 November 2026)

- **What merged.** [PR 387](https://github.com/akhilvuputuri/chief-agent/pull/387) (`d728e91`): a docs-only pull request skips the jobs that build and run code. `format and types` and the required `test` gate still run, and main still runs everything. CI configuration only.
- **Review.** Independent review (Claude Opus 5.5) requested changes once and approved the merged head `fbaee10`.
- **Release.** `checks` on main passed (run 41226490004). The automatic release (run 41226732326) succeeded, and the host reports `d728e91` with a healthy gateway.
- **Not changed.** TypeScript 7 is deferred, and test files stay serial until the owner decides. See [journal 140](journey/140-docs-only-checks.md).

## Pi CI job split (1 November 2026)

- **What merged.** [PR 386](https://github.com/akhilvuputuri/chief-agent/pull/386) (`9fdbca7`): the Pi job is now `Pi package` and `Pi worker boundary`, and a flaky token assertion is fixed. CI configuration and one test only.
- **Review.** Independent review (Claude Opus 5.5) requested changes twice on the journal's figures and a workflow comment, and approved the merged head `bf35c81`.
- **Release.** `checks` on main passed in 167 s (run 41225471428). The automatic release (run 41225693192) succeeded, and the host reports `9fdbca7` with a healthy gateway.
- **Not changed.** Test files stay serial until the owner decides. See [journal 139](journey/139-ci-audit-pi-split.md).

## Box launch wake-up and boot timings; faster CI (31 October 2026)

- **Box startup.** [PR 376](https://github.com/akhilvuputuri/chief-agent/pull/376) (`304d691`): a requested box starts launching at once instead of waiting for the next 15 s timer tick. Boxes report six boot stages, logged as `box.boot`, and Pi checks report how long they took.
- **Worker image.** [PR 380](https://github.com/akhilvuputuri/chief-agent/pull/380) (`557aa3f`) pins `sha256:a5bdecec…`, built from `304d691`, after the gateway released. Read-only host check: release `557aa3f`, gateway and agentwatch healthy.
- **CI.** [PR 379](https://github.com/akhilvuputuri/chief-agent/pull/379) (`9973a81`): test shards balanced by recorded time, esbuild in test jobs, pinned ripgrep, pip cache, and one redundant Pi test run removed. Three runs on the final weights took 180–183 s, against 211–287 s across the last 13 runs on main, with all 1,422 tests accounted for.
- **Review.** Independent review (Claude Opus 5.5) approved each merged head: `c01e5ff` (#376), `7efc111` (#380) and `ff0ca04` (#379).
- **Not yet observed.** No coding box has launched since, so the shorter launch wait, the boot timings and Kite's install time in a job are unmeasured.

## Installed `b2fece4` by operator update and release — monitors and Telegram alerts (#323)

- **What merged.** [PR 374](https://github.com/akhilvuputuri/chief-agent/pull/374) merged as `b2fece4`: the gateway polls agentwatch for undelivered alerts every minute and sends them to the owner on Telegram; `compose.yaml` pins the image from agentwatch `3bfb6c3` (agentwatch#17), which adds monitors and upgrades its database to schema 9. No inbound route or shared secret.
- **Review.** Independent review (Claude Opus 5.5) requested changes on agentwatch#17 (non-rate monitors could flap, 17 alerts in 20 minutes; now a cooldown, 1 alert). On PR 374 it found repeat messages and a queue one unreadable alert could block, both fixed. Both approved at their exact heads, and hosted CI passed.
- **Release.** The operator ran `deploy-agentwatch-update.py` on 31 October; the gateway was untouched. The automatic release of `b2fece4` then deployed the relay at about 09:10 UTC. Six monitors were created, all OK. A labelled test alert was accepted by Telegram and marked delivered, as was its resolved message.
- **Pending:** the first real alert; `answer_ok`'s first real turn; replaying the limits over the history; the parcel tool failures found in the history (`parcel_list` 48 of 50).

[Journal 136](journey/136-monitors-and-alerts.md#release-closure--2026-10-31).

## Installed `de00871` by operator update, and released `a8fd80c` — a judge and Jev's redirect question (#323)

- **What merged.**
  - [PR 369](https://github.com/akhilvuputuri/chief-agent/pull/369) (`a8fd80c`): the first effort decision also asks Jev whether a message pushes back on the last reply; at 0.5 or above, where the text rules found nothing, the earlier turn scores `user_redirected` with label `pushback`, and the raw probability is recorded.
  - [PR 370](https://github.com/akhilvuputuri/chief-agent/pull/370) (`de00871`): agentwatch moves to the image from agentwatch `8a5efdf`, holds the OpenRouter key, and starts with a judge policy (OpenRouter only, that key only, at most 50 calls a day). `scripts/deploy-agentwatch-update.py` is a reusable rollout for agentwatch-only Compose changes.
- **Review.** Independent review (Claude Opus 5.5) took four rounds on PR 369, including the discovery that structured answers would have switched Jev off. On PR 370 it found the key exposure the policy now closes, and a too-permissive block check, now an allow-list. Both were approved at their exact heads, and hosted CI passed.
- **Release.** `a8fd80c` went out through the release workflow. The operator ran the update for `de00871` on 31 October; the gateway was not touched. `answer_ok` (`openai/gpt-6.1-sol`, conversations only, 20 calls a day) was tried on one real turn for $0.002 and switched on.
- **Pending:** agreement of Jev and the judge with the owner; tuning Jev's threshold from recorded probabilities.

[Journal 135](journey/135-jev-redirect-and-judge.md#release-closure--2026-10-31).

## Deployed `e99ee8d` (untagged) — persisted mail index (migration 033)

- **What merged.** [PR 362](https://github.com/akhilvuputuri/chief-agent/pull/362) merged as `e99ee8d69b0c32153ed2b7976a8bd1ab4636731a` (version 0.3.109).
  - The `gmail_recall` index's headers, Gmail snippet and vectors (no body text) persist in Postgres.
  - A restarted gateway loads the index, then lists the 12-month window once to index what is missing and remove mail no longer listed.
  - Shipped with migration 033, its Compose line and `scripts/deploy-mail-index.py`.
- **Review.** Independent review (Claude Opus 5.5) approved `c3e9b25`, then the delta `5b3e2a1` (doc fixes, main merge, `BASE` pinned to the live `b431444`). Hosted CI passed, and Devin had no findings.
- **Operator rollout.**
  - Archive and script hashes matched on the host.
  - `deploy-mail-index.py` reported `{"deployed": "e99ee8d…", "healthy": true, "migration": 33}` at 15:16 UTC on 29 October.
  - Separate checks: `RELEASE`, health, marker 33, the tables and `gateway.started`.
- **Measured.**
  - When another release restarted the gateway mid-build, the new start loaded 450 saved messages in 99 ms.
  - The build then completed with 1,413 messages and none left out (808,910 tokens, 739 s).
  - The database holds 1,413 messages and 2,784 vectors (8,024 kB, about 8 MB).

[Journal 120](journey/120-email-memory-mvp.md#release-closure--2026-10-29).

## Coding reviewer moves to Claude Opus 5.5 (29 October 2026)

- **Configuration.** `config/coding-pi.json` and `config/coding.json` change the default coding reviewer from `google/gemini-4-argon` to `anthropic/claude-opus-5.5` ($4/$20 per million tokens, inside the existing price ceilings). It applies to new jobs; a job keeps the models it was created with.
- **Paused job.** At the owner's request, the paused job `a30098ba` had its pinned reviewer changed to Opus 5.5 by a guarded one-row production update (paused, unleased, previous reviewer Gemini), with Opus's 1,000,000-token context window added to its snapshot. **This broke the job:** its approval hashed the settings, so a resume on 31 October was refused with "Requirements must be confirmed before implementation". See [journal 142](journey/142-approval-covers-the-spec.md).
- **Why.** The job finished implementation with every check passing, then paused three times at the same step of review: Google cut the Gemini reply off mid-generation (a 502, then empty replies, with no finish reason). See the [coding-agent lessons](journey/coding-agent-lessons.md).

## Installed `6e90db7` by operator rollout — agentwatch on the host, traces with content (#323)

- **What merged.**
  - [PR 359](https://github.com/akhilvuputuri/chief-agent/pull/359) merged as `e6abb13` and was released by the workflow. It adds opt-in message content on traces: messages, tool arguments and results, scrubbed and capped.
  - [PR 360](https://github.com/akhilvuputuri/chief-agent/pull/360) merged as `6e90db7`. It adds the `agentwatch` Compose service (GHCR image pinned by digest, 90-day retention, loopback only) and points the gateway at it with content on. `CHIEF_TRACE_ENDPOINT` and `CHIEF_TRACE_CONTENT` in `.env` are kill switches.
- **Review.** Independent review (Claude Opus 5.5):
  - PR 359 took four rounds, including one blocking finding (quadratic base64 scrubbing). It was approved at `6a9fb82`.
  - PR 360 was judged safe to run at `d284a6b`, after it gained a check that agentwatch can store a span before the gateway is touched.
  - Hosted CI passed on both heads.
- **Release.**
  - The automatic release refused the Compose change, as designed.
  - The operator ran `scripts/deploy-agentwatch.py` from an exact archive of `6e90db7`, with hashes verified on both sides, at about 15:00 UTC on 29 October.
  - It reported the deploy healthy with agentwatch up. The gateway logged `trace.export_enabled` with `contentCaptured: true`.
  - agentwatch is healthy, uses about 50 MB of its 512 MB limit, and is reachable only on `127.0.0.1:4318`, through an SSH tunnel ([lightsail](lightsail.md#traces-agentwatch)).
- **Since:** the next automatic release, `b431444`, the first to pull the CI-built gateway image, deployed healthy and left agentwatch untouched.
- **Pending:** the first real turn's trace.

[Journal 134](journey/134-agentwatch-on-the-host.md#release-closure--2026-10-29).

## Releases pull the CI-built gateway image (29 October 2026)

- **What merged.**
  - [PR 350](https://github.com/akhilvuputuri/chief-agent/pull/350) (`e2ffacb`): `checks` publishes `ghcr.io/akhilvuputuri/chief-agent-gateway:<sha>` with a build-provenance attestation, and the release handler accepts `deploy <sha> sha256:<digest>`.
  - [PR 352](https://github.com/akhilvuputuri/chief-agent/pull/352) (`845595e`): the image build transpiles with esbuild, and the Dockerfile has 24 instructions instead of 27.
  - [PR 353](https://github.com/akhilvuputuri/chief-agent/pull/353) (`aca8cec`): `release` requires the attestation check and sends the verified digest. A manual release can set `host_build` instead.
  - Independent review (Claude Opus 5.5) approved each merged head: `519db96` (#350), `51b8739` (#352, recorded on that PR) and `e1fcc00` (#353).
- **Operator step.** `install-release-handler.sh` installed the handler (SHA-256 `76fb4833…98a9f`) and docker-buildx 0.30.1 on the host. Docker was not restarted.
- **First pull release.** `b431444` (release run 40897824539):
  - The attestation check took 6 s.
  - The deploy step took **51 s**, against 248–420 s (median 333 s) for the seven host builds after #352.
  - Read-only checks on the host:
    - the gateway runs the pulled image, with revision label and `RELEASE_SHA` both `b431444`;
    - the image's digest `de3dc421…` is the one verified;
    - `:rollback` is kept;
    - no digest-named image records are left;
    - agentwatch is untouched;
    - disk is at 46%.
- **Later pull releases.** `7cb57be`, `e7ca021`, `b071f23` and `a8fd80c` took 45, 28, 27 and 26 s for the same step.
- **Note.** Main also included #360's Compose change, so releases waited for its operator rollout (`deploy-agentwatch.py`, `6e90db7`) before this pull could run.

## Coding limits raised (29 October 2026)

- **Code.** [PR 357](https://github.com/akhilvuputuri/chief-agent/pull/357) merged as `8e53d52`. Exact-head independent review (Claude Opus 5.5) approved it after one blocking fix: Pi session entries had stayed capped at 512 KB.
  - Coding artifacts may now have 500 files of up to 1 MB each, 10 MB in all.
  - Uploads may be up to 64 MB, model requests up to 4 MB, and messages and tool arguments up to 1 MB.
  - Session entries may be up to 4 MB, with 512 MB of session storage per job.
  - Files over 256 KB, or past 1 MB inline, are published to GitHub as separate blobs.
  - A Pi attempt may run up to 3 hours, inside a 4-hour box task deadline; the schema allows up to 4 hours, 2,000 model calls and 5,000 tool calls.
- **Configuration.** [PR 358](https://github.com/akhilvuputuri/chief-agent/pull/358):
  - re-pins the worker image to `sha256:97cee1ae…`, built from `8e53d52`;
  - gives new jobs 150 minutes, 1,500 model calls and 4,000 tool calls;
  - raises the coding box's hard maximum to 6 hours.
- **Why.** A medium coding job twice hit "Artifact too large": the repository's living docs alone used half of the old 500 KB budget. See the [coding-agent lessons](journey/coding-agent-lessons.md).

## Deployed `bc4c5c0` (untagged) — implicit redirect feedback on traces (#323 phase 4)

- **What merged.** [PR 355](https://github.com/akhilvuputuri/chief-agent/pull/355) merged as `bc4c5c09e077eb22bd32ee2c1f295c6de730e941` (version unchanged). The owner does not rate answers. When trace export is on, the owner's next message after a turn is checked against it with text patterns, with no model call: a retry, a correction (the learner's `isCorrection`) or a rephrase. The result becomes a `user_redirected` `gen_ai.evaluation.result` on that turn's root span: true with a fixed label, or false. Root spans carry `gen_ai.conversation.id` (`thread.<n>`). Only a fixed name, a boolean and a label leave the process. No migration.
- **Review.** Independent review (Claude Opus 5.5) found nothing blocking on `275997e`, but its should-fix findings drove three more rounds:
  - **Retries:** ordinary requests counted as retries ("add another one for Tuesday", "do it again next week"), and a follow-up message could exceed the "first message only" rule.
  - **Rephrases:** a single swapped word or digit counted as a rephrase.
  - **Corrections:** an over-broad fix then dropped real corrections that mention a time.
  - **Messages without owner words:** forwards and uncaptioned photos were scored.

  Each counterexample is now a test. The reviewer approved the exact head `8db624b`, on which hosted CI passed.

- **Release.** The [release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/40845451244) deployed the exact commit at 09:01 UTC on 29 October, and startup health passed.
- **Pending:**
  - Nothing runs in production until an endpoint is configured, which needs an owner decision.
  - How often the rules fire or misfire on real messages is unmeasured.

[Journal 133](journey/133-implicit-redirect-feedback.md#release-closure--2026-10-29).

## Deployed `260c94c` in `b6e1071`, now `845595e` (untagged) — learning from conversation turns (#326)

- **What merged.** [PR 349](https://github.com/akhilvuputuri/chief-agent/pull/349) merged as `260c94c` (version unchanged). The learner's first night reviewed 7 tasks and skipped all of them (six routines, one cancelled), because most owner requests never become a tracked task. Each run now also labels up to 30 ordinary conversation turns: success when answered and not corrected in the owner's next message within six hours, pitfall when corrected, with the correction kept as quotable owner evidence. Evidence sizes are generous for now (owner's choice): about 8,000 characters a turn and 12,000 a task. Prompt `learner-v2`. No migration.
- **Review.** Independent review (Claude Opus 5.5) requested changes on `69e141c`: acknowledgements and new requests counted as corrections, and plain corrections were missed. It approved `c387758` and `076d7e2`, which also mark the correction label as a heuristic in the prompt and bound the current memory list. Hosted CI and Devin passed on `076d7e2`.
- **Release.** It had no release of its own: merges from other sessions landed minutes later, and the release went out for `b6e1071` (0.3.108). That release's third attempt started at 02:58:30 UTC and recorded its exact-commit receipt at 03:05:25 UTC on 29 October; it is now in `845595e`, recorded at 03:15:08 UTC; neither later commit touched the learner. The host reported `845595e`, healthy, with no `error`-level line in the gateway container's log since it started.
- **Pending:** the first run with turns, from 19:30 UTC on 29 October (03:30 Singapore on 30 October): counts, charges and what it learned.

[Journal 130](journey/130-nightly-learner.md#first-night-and-conversation-turns--2026-10-29).

## Deployed `7ba6831` (untagged) — OpenTelemetry trace export (#323 phase 1, Chief's half)

- **What merged.** [PR 347](https://github.com/akhilvuputuri/chief-agent/pull/347) merged as `7ba68314ddd4617f305c6d8471fac0a2a1c6ade2` (version unchanged, 0.3.107). With `OTEL_EXPORTER_OTLP_ENDPOINT` set, Chief exports runs, model calls and tool calls as OTLP GenAI spans (metadata only, never awaited by a turn). Production sets no endpoint, so export is off there.
- **Review.** Independent review (Claude Opus 5.5) approved `6fa316d` with fixes to make: provider HTTP failures exported `error.type=_OTHER`; a turn failing before `Execution.finish` left no run span; not every hook caught its own errors; the shutdown flush could exceed Docker's grace period. Fixed in `909a400`, which the delta review approved. Hosted CI passed on that head.
- **Release.** The [release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/40745519047) deployed the exact commit at 18:35 UTC on 28 October and startup health passed.
- **Pending:** nothing runs in production until an endpoint is configured, which needs an owner decision on where the collector runs. The local full check passed except the corrupt-gzip test, which needs Node 22.23.4 (the laptop had 22.15; CI passed it).

[Journal 131](journey/131-otel-trace-export.md#release-closure--2026-10-28).

## Deployed `d7df9aa` (untagged) — the nightly learner (#326 phase 2)

- **What merged.** [PR 340](https://github.com/akhilvuputuri/chief-agent/pull/340) merged as `d7df9aa9dceace29174b907d0ef342ed3f9faaa0` (version unchanged, 0.3.107). Once a night from 03:30 Singapore, Chief labels the owner's finished work tasks and runs one bounded `standard`-tier review with four learning tools; the host checks every proposal (a fact must quote the owner's own words, and the quote must state it) and applies accepted items with provenance and trust tags. Telegram intake now marks forwarded messages as someone else's words, and no forwarded text is parsed as a command, control or approval. `LEARNING` in `config/runtime.json` switches the learner off. No migration.
- **Review.** Independent review (Claude Opus 5.5) requested changes twice: on `c77d295` (a quote did not have to support the fact; attached PDF text counted as the owner's words; unknown operations were not tagged untrusted) and on `64c8d44` (forwarded messages counted as the owner's words; negation and short words passed the quote check). It approved `f59dc11` with a non-blocking note that a forwarded `/approve`, `/status` or plain "yes" was parsed as the owner's, a gap that predates this work (fixed in `44f00fa`), then approved `44f00fa`, the rebase onto phase 1 (`c5e345f`, code identical) and a docs fix (`fa9e0d4`, merged tree identical). Hosted CI and Devin passed on `fa9e0d4`.
- **Release.** The [release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/40721152167) deployed the exact commit at 16:04 UTC on 28 October; `gateway.started` logged it on Node v22.23.4, and the gateway's container log had no `error`- or `warn`-level line from its start at 16:03:49 to 16:06:35 UTC.
- **Pending:** the first night's run from 19:30 UTC (03:30 Singapore): `learner.finished` counts, its charges in `provider_charges`, and what it wrote (`memory_revisions` with `origin='learned'`). A fake model drove every test, so real proposal quality is unmeasured.

[Journal 130](journey/130-nightly-learner.md#release-closure--2026-10-28).

## Deployed `e6f75f7` (untagged) — revisioned memory for learning from work (#326 phase 1)

- **What merged.** [PR 338](https://github.com/akhilvuputuri/chief-agent/pull/338) merged as `e6f75f7352452f0e7543706584569628b75e4ad8` (version unchanged, 0.3.107). Memories become immutable revisions with provenance, trust tags and threat flags; each owner turn records what it had in context; learned items can be rolled back in bulk; `memories` stays as the projection of the owner's explicit facts. Migration 010 with its Compose line and `scripts/deploy-memory.py`.
- **Review.** Independent review (Claude Opus 5.5) requested changes on `16d55da`: undoing two learner runs one after the other could leave an undone value active, and a restored learned value could lose its labels. Fixed with the `memory_undone` ledger; approved `bd7fee2`, then the baseline pin and the rebase onto the Kite main (`211b9fd`, merged tree identical). Hosted CI and Devin passed on `211b9fd`.
- **Operator rollout.** Live and `main` were both `0a78485`, healthy and idle, with 7 memories for 1 owner and no memory tables. The archive and script hashes matched on the host. `deploy-memory.py` reported `{"deployed": "e6f75f7…", "healthy": true, "migration": 10}` at 15:42 UTC on 28 October. Separate checks: `RELEASE`, health, marker 10, 7 `legacy` revisions with trust `unknown` and heads matching every `memories` row, `memory.imported` with `importedCount: 7`, `projectedCount: 0`, and `gateway.started` on Node v22.23.4.
- **Automatic release.** Its first run tried to take the release lock at 15:40 while the rollout held it and stopped with `[Errno 11] Resource temporarily unavailable`; the [re-run](https://github.com/akhilvuputuri/chief-agent/actions/runs/40718375876) succeeded as a no-op at 15:43:58 UTC.
- **Pending:** the cached-token counts and `memory.selected` events of the next owner turns, compared with the days before; the prefix should be unchanged until the learner (phase 2) writes something.

[Journal 129](journey/129-revisioned-memory.md#release-closure--2026-10-28).

## Deployed `1ff88d2` (untagged) — mail index reads within Gmail's quota

- **What merged.** [PR 336](https://github.com/akhilvuputuri/chief-agent/pull/336) merged as `1ff88d24d3c05333df673bebb15a279f602f7981` (version 0.3.105). Index reads are paced at about two a second; a Gmail quota refusal pauses reading for a minute instead of abandoning messages; a cut-short top-up keeps what it read.
- **Review.** Independent review (Claude Opus 5.5) approved after one should-fix. Devin's non-quota-403 finding is accepted and documented. Hosted CI passed.
- **Release.** Live at 16:50 UTC on 27 October ([release](https://github.com/akhilvuputuri/chief-agent/actions/runs/40544135098)). The next release's build (`45bd6ed`) indexed 1,408 messages with none left out, against 384 left out before the fix.

[Journal 120](journey/120-email-memory-mvp.md#quota-fix-release--2026-10-27).

## Deployed `da2a5ff` (untagged) — closing the dependency hardening (#329)

- **What merged.** [PR 335](https://github.com/akhilvuputuri/chief-agent/pull/335) merged as `da2a5ff752e5501f313c51c8904b2df21540631d` (version unchanged, 0.3.104).
  - Upgrade requests answered over plain HTTP no longer leave their sockets open, on any route. Shutdown destroys WebSockets that ignore the closing handshake after 1 s.
  - One shared bounded body reader, and more refused bodies are cancelled.
  - CI terminates idle and in-transaction Postgres sessions on PostgreSQL 17.
  - A corrupt-gzip regression test.
  - `@fastify/websocket` 11.3.4.
  - Pool timeouts stay unset.
- **Review.** Independent review (Claude Opus 5.5) requested changes on `f28a83e`: a regression would have hung a test instead of failing it, there were stale records, and a smoke-script comment over-claimed. It approved the merged head `8498cae`. Devin found no issues.
- **Release.** The [release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/40541427136) deployed the exact commit at 16:35 UTC on 27 October, about 10 minutes after the merge. `gateway.started` logged `nodeVersion: v22.23.4`, with no warn or error lines. No migration. #329 is closed.
- **First stop.** The next release, `1ff88d2`, stopped it at 16:50 UTC. It went through `closeServer()` and logged `gateway.stopped` 162 ms after `gateway.stopping`, with no `stop_incomplete`.

[Journal 127](journey/127-closing-dependency-hardening.md#release-closure--2026-10-27).

## Deployed `fcdb81c` in `c4ba246` (untagged) — mail index widened to 12 months

- **What merged.** [PR 321](https://github.com/akhilvuputuri/chief-agent/pull/321) merged as `fcdb81ceb908bb370fb15f1709f323489e8c341c` (version 0.3.104). The `gmail_recall` index covers 12 months of Primary mail instead of 30 days. The PR also records the 30-day retrieval eval.
- **Review.** Independent review (Claude Opus 5.5) approved the change, a docs delta and the merge of main. Devin flagged a stale journal index row, fixed before merge. Hosted CI passed on the merged head.
- **Release.** Deployed inside `c4ba246` at 15:47 UTC on 27 October ([release](https://github.com/akhilvuputuri/chief-agent/actions/runs/40534440754)). No migration. First build: 1,024 messages indexed and 384 left out by Gmail's per-user quota; the quota fix follows.

[Journal 120](journey/120-email-memory-mvp.md#release-closure-and-first-12-month-build--2026-10-27).

## Deployed `c4ba246` (untagged) — Pi worker image on Node 22.23.4

- **What merged.** [PR 334](https://github.com/akhilvuputuri/chief-agent/pull/334) merged as `c4ba246afeaf10d0473a4665125e6bec55516d3d` (version 0.3.104, bumped by PR 321, which this release also carried). New coding jobs use the Pi image `sha256:2fd65df…`, published by `pi-coding-worker-image` run 13 from `15e6def` on Node 22.23.4. `e8f1c2…` and `ba99d9…` stay in `previousImages` for snapshotted jobs.
- **Review.** Independent review (Claude Opus 5.5) approved `4e8621f` with three Low/Info record findings. It approved the merged head `fc3ca35` after a dropped sentence was restored. Devin's one yellow finding (a stale journal index row) was fixed.
- **Release.** The first release run for this commit ([286](https://github.com/akhilvuputuri/chief-agent/actions/runs/40534214107)) was triggered by PR 321's checks and refused at "Verify current main", because `main` had already moved to `c4ba246`. [Run 287](https://github.com/akhilvuputuri/chief-agent/actions/runs/40534440754) deployed `c4ba246` at 15:51 UTC on 27 October, about 10 minutes after the merge. That release also carries PR 321. `gateway.started` logged `nodeVersion: v22.23.4`. The previous release logged `gateway.stopped` 188 ms after `gateway.stopping`. No warn or error lines from 15:30 to 15:55. No migration.
- **Not yet observed.** A coding job running on the new image.

[Journal 126](journey/126-fetch-hygiene-and-node.md#pi-image-re-pin--2026-10-27).

## Deployed `9ab96c2` (untagged) — fetch hygiene and Node 22.23.4

- **What merged.** [PR 332](https://github.com/akhilvuputuri/chief-agent/pull/332) merged as `9ab96c2754370d170b60357b1faa0702df6a2b2b` (version unchanged, 0.3.103).
  - Node 22.23.4 is pinned in CI, the release workflow, `.nvmrc`, the host-built gateway and browser images and the Pi images. Its undici 6.29.1 fixes a fetch hang on corrupt gzip bodies, reproduced on Node 22.22.
  - `gateway.started` logs `nodeVersion`.
  - Fetch failures log the cause's code and class.
  - Unread error bodies are cancelled, and the Singapore client stops at its limit on the decoded stream.
- **Review.** Independent review (Claude Opus 5.5):
  - requested changes on `d0e139c`: the gateway image built on the host reused a cached floating Node base, so the fix would not have reached it; the Singapore test proved nothing;
  - found a Low gap on `ae90de6`: the log reader did not show the new fields;
  - approved the merged head `30537c4`.

  Devin found no issues.

- **Release.** The [release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/40498941212) deployed the exact commit at 11:54 UTC on 27 October, about 10 minutes after the merge. `gateway.started` logged `nodeVersion: v22.23.4`. No migration.
- **Not yet done.** Republish the Pi image and update its digest in `config/coding-pi.json`.

[Journal 126](journey/126-fetch-hygiene-and-node.md#release-closure--2026-10-27).

## Deployed `211b2a2` (untagged) — Postgres connection drops and bounded shutdown

- **What merged.** [PR 331](https://github.com/akhilvuputuri/chief-agent/pull/331) merged as `211b2a2add939647e1e4a46e34932d839eca2430` (version unchanged, 0.3.103).
  - A Postgres session ending no longer stops the gateway: the pool and checked-out clients have `error` listeners, and broken clients are discarded.
  - Shutdown stops intake, waits for running handlers, then closes HTTP and the database within 8 s, and logs `gateway.stopped` or `gateway.stop_incomplete`.
- **Review.** Independent review (Claude Opus 5.5) approved, then requested changes once (polling could start after a stop began during startup), and approved the merged head `f105ad8`. Devin's red finding (a stuck fetch loop counted as a complete stop) was fixed in `f105ad8`; the reviewer rated it Low.
- **Release.** The [release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/40495096407) deployed it at 11:22 UTC, about 10 minutes after the merge. No migration. Its first production stop, by the next release at 11:54 UTC, logged `gateway.stopped` 160 ms after `gateway.stopping`.
- **Not yet observed.** A Postgres restart in production.

[Journal 125](journey/125-db-drops-and-shutdown.md#release-closure--2026-10-27).

## Deployed `8ea6263` (untagged) — faster checks

- **What merged.** [PR 324](https://github.com/akhilvuputuri/chief-agent/pull/324) merged as `8ea62631b0a2e30f77e0076fde07a4bfd300d72e` (version unchanged, 0.3.103). Tests restore each PGlite database from a per-process migrated snapshot, a close hook stops `node:test` keeping closed databases in memory, and `checks` runs as parallel jobs with six serial test shards behind the unchanged `test` job. Tests, CI and docs only; no runtime change.
- **Review.** Independent review (Claude Opus 5.5) requested changes twice (a missed import, then Pi's tests no longer running against the root lockfile) and once on docs wording, and approved the merged head `0d2a1cc`. Devin found no issues. One CI run with four test files at a time lost a test process to SIGSEGV; the owner chose serial files per runner.
- **Release.** `checks` on `main` took 4 min 38 s ([run](https://github.com/akhilvuputuri/chief-agent/actions/runs/40476079773)), against about 26 minutes before. The [release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/40476636054) deployed the exact commit with startup health passing at 08:59 UTC on 27 October, about 11 minutes after the merge. No migration.
- **Not yet observed.** A coding box's `npm run check` time with the new fixture.

[Journal 123](journey/123-faster-checks.md#release-closure--2026-10-27).

## Deployed `d98f912` (untagged) — email memory MVP

- **What merged.** [PR 320](https://github.com/akhilvuputuri/chief-agent/pull/320) merged as `d98f91201488956c2af7245007ac5991a3c9fdef` (version 0.3.103; the PR did not bump the version). The email agent gets `gmail_recall`, an in-memory meaning index over the primary mailbox's Primary mail from the last 30 days. Embeddings come from OpenRouter, and the index rebuilds after each start. Optional host tools keep the email agent usable without it.
- **Review.** Independent review (Claude Opus 5.5) requested changes: the email agent failed without the index, a top-up gap, re-reads after a failed build. It then approved, and approved a delta for an eval counter Devin flagged. Devin's deleted-mail finding is deferred. Hosted CI passed.
- **Release.** Live at 12:56 UTC on 25 October, with `release:status` success ([release](https://github.com/akhilvuputuri/chief-agent/actions/runs/40194920183)). No migration. First build: 119 messages, 65,925 embedding tokens, 40 seconds.
- **Not yet observed.** The retrieval eval and live use.

[Journal 120](journey/120-email-memory-mvp.md#release-closure--2026-10-25).

## Deployed `3130950` (untagged) — fewer coding notices

- **What merged.** [PR 314](https://github.com/akhilvuputuri/chief-agent/pull/314) merged as `3130950f492d0fc580330b8120ab8b90ac6965ea` (version 0.3.102). Coding progress goes into one Telegram status message per job, edited in place; progress that would start a new message is held 23:00–08:00 Singapore; cancellations within 15 seconds become one summary; non-owner-merge PR notices carry the coder's summary; a per-job lease serialises status edits; identical rebases are detected and logged only.
- **Review.** Independent review (Claude Opus 5.5): approve with nits, twice, with an outbox-stall finding fixed in between. Devin found two lease races under overlapping gateways on the merged-up head; the merge was held until both were fixed and a further delta review approved. Hosted CI passed.
- **Release.** Live at 14:41 UTC on 23 October, with `release:status` success ([release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39971116118)). No migration.
- **Not yet observed.** A live coding job showing one edited status message, overnight progress held, and message counts compared with the 107-a-week baseline.

[Journal 115](journey/115-fewer-coding-notices.md#release-closure--2026-10-23).

## Deployed `7084064` (untagged) — no more double replies

- **What merged.** [PR 315](https://github.com/akhilvuputuri/chief-agent/pull/315) merged as `70840644f11a0fc41d655e3cf781d6b466fc8e8d` (version 0.3.101). Text a model writes beside tool calls is not sent as progress when the `finish_turn` reply that will be delivered already contains it.
- **Review.** Independent review (Claude Opus 5.5): approve with nits; the containment check replaced the first version. Devin found an earlier or invalid `finish_turn` could hide text; fixed before merge by comparing only the reply that will be delivered.
- **Release.** Live at 13:51 UTC on 23 October, with `release:status` success ([release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39963924539)). No migration.
- **Not yet observed.** No progress delivery the same size as its run's answer, at the next weekly review.

[Journal 119](journey/119-double-reply.md#release-closure--2026-10-23).

## Deployed `a39f8eb` (untagged) — tolerant agent reports and partial results

- **What merged.** [PR 313](https://github.com/akhilvuputuri/chief-agent/pull/313) merged as `a39f8eb684a77192b468b352496c524b5b3d5330` (version 0.3.100). Short refs are accepted as whole tokens the child saw; research quotes match after normalising whitespace, quote marks and dashes, word-bounded and with bounded, qualifier-safe gaps; rejections list every failure; children are warned before their last call; rejected or late reports return as `partial` with unsupported items marked.
- **Review.** Independent review (Claude Opus 5.5) requested changes (meaning-inverting quotes reproduced), then approve with nits, then approve (40,000 fuzz cases against a brute-force reference). Devin posted two findings on the final head after its check passed and the merge did not wait; both were fixed in PR 317.
- **Release.** Live at 12:18 UTC on 23 October, with `release:status` success ([release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39951629213)). No migration.
- **Follow-up.** [PR 317](https://github.com/akhilvuputuri/chief-agent/pull/317) merged as `56e34ccde9bc0c19bb98445e27eefc97e1d3c881` (version 0.3.103) and deployed at 15:40 UTC on 23 October ([release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39979578299)): the shortest _acceptable_ quote span is used, and an incomplete child returns its latest 12 calls. Independent review approved (fuzzed against an exhaustive reference).
- **Not yet observed.** Fewer web-agent `budget_exhausted` endings without a report, compared with the two October reviews.

[Journal 116](journey/116-tolerant-agent-reports.md#release-closure--2026-10-23).

## Deployed `79933ce` (untagged) — coding cancel correctness

- **What merged.** [PR 312](https://github.com/akhilvuputuri/chief-agent/pull/312) merged as `79933cea6e377820ca87aa1a3b003dac92d67154` (version 0.3.99). Unique-index violations are reported by the index they name, so a busy coding worker slot no longer reads as a work-task conflict. Identical refused calls stop after two refusals. `coding_cancel` refuses with the reason and next step when nothing changed. Restarting coding work idle for more than 24 hours needs explicit owner confirmation.
- **Review.** Independent review (Claude Opus 5.5): approve with nits plus one medium finding (the stale gate ran before the state check) and one low-medium (bulk cancels tripped the form guard); both fixed, delta review approved. Devin and hosted CI passed.
- **Release.** Live at 11:26 UTC on 23 October, with `release:status` success ([release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39945473300)). No migration.
- **Not yet observed.** A refused cancel and a stale resume in live use.

[Journal 114](journey/114-coding-cancel-correctness.md#release-closure--2026-10-23).

## Deployed `fdb88c7` (untagged) — open loops that last and memory offers

- **What merged.** [PR 311](https://github.com/akhilvuputuri/chief-agent/pull/311) merged as `fdb88c79e644d037bb93ae0030dd742a527e1a87` (version 0.3.98). Lapsed monitoring cards stay in open loops until a day after their end date (seven days undated, at most 30); Chief's own unanswered questions are listed for three days; the coordinator offers to remember a stated durable preference and saves it only after the owner agrees.
- **Review.** Independent review (Claude Opus 5.5): approve with nits, then approve after stronger tests (13 mutations checked). Devin found that the note said a due card's date "has arrived" when it may be a day away; fixed before merge.
- **Release.** Live at 10:31 UTC on 23 October, with `release:status` success ([release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39939022244)). No migration.
- **Not yet observed.** Chief mentioning a due card, re-raising an unanswered question across topics, and making a memory offer in live conversation.

[Journal 117](journey/117-open-loops-and-memory-offers.md#release-closure--2026-10-23).

## Deployed `fac557b` (untagged) — telemetry gaps

- **What merged.** [PR 310](https://github.com/akhilvuputuri/chief-agent/pull/310) merged as `fac557b8cfa6922f0b21ac498cd9dab488b34744` (version 0.3.97). The `models` CloudWatch query returns token sums again (its aliases had shadowed the summed fields). Model calls log a fixed finish reason, cache-write tokens, a provider slug and the requested model; `context.selected` logs the older history admitted. New `finishes` and `context` queries.
- **Review.** Independent review (Claude Opus 5.5): approve with nits, then approve on the fixed head. Devin asked for journal 118 in the Context reading path; added before merge.
- **Release.** Live at 09:35 UTC on 23 October, with `release:status` success ([release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39932225778)). No migration.
- **Not yet observed.** No model calls between the release and this record, so the new fields (`finishReason`, `provider: claude-aws`, `historyChars`) are not yet seen on a production line.

[Journal 118](journey/118-telemetry-gaps.md#release-closure--2026-10-23).

## Deployed `9fc5ecc` (untagged) — compaction at about 300k tokens and cached fixed state

- **What merged.** [PR 309](https://github.com/akhilvuputuri/chief-agent/pull/309) merged as `9fc5ecceb519684254a4ede3385787529cccda35` (version 0.3.96). Compaction starts at about 1.08M characters (about 300k tokens), with a 1.3M hard ceiling. The 11k of runtime state that never changes moves into the cached opening system message.
- **Review.** Exact-head independent review (Claude Opus 5.5) approved, after a test that the opening message stays byte-identical and corrections to journal costs.
- **Release.** Live at 10:31 UTC on 21 October, with `release:status` success ([release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39584597049)). No migration.
- **Not yet observed.** No mid-turn history drop or wire compaction on ordinary Opus turns, and later calls reading the cached prefix, on a week of conversations.

[Journal 113](journey/113-bigger-context-and-cached-state.md#release-closure--2026-10-21).

## Deployed `eb03a02` (untagged) — US AQI next to PSI

- **What merged.** [PR 306](https://github.com/akhilvuputuri/chief-agent/pull/306) merged as `eb03a0257c00679faf67e9379f9f328924e6cb7a`.
  - `sg_air` adds each region's US AQI as aqicn.org computes it: EPA's pre-2024 PM2.5 breakpoints applied to NEA's 1-hour PM2.5.
  - On 21 October it tracked aqicn: four regions exact, the West within 1.
  - For haze questions, the weather skill pairs it with PSI in one line. No new data source or key.
- **Review.** Exact-head independent review (Claude Opus 5.5) approved `601b78b`. Its accuracy notes were fixed before merge: "tracks" rather than "matches", and "the US AQI aqicn uses" rather than the official US figure. Devin and hosted CI passed.
- **Release.** Live at 04:59 UTC on 21 October, with `release:status` success. No migration.
- **Not yet observed.** A production haze reply that gives the US AQI.

[Journal 111](journey/111-us-aqi-from-nea.md#release-closure--2026-10-21).

## Deployed `ac94d23` (untagged) — IBKR order drafts

- **What merged.** [PR 298](https://github.com/akhilvuputuri/chief-agent/pull/298) merged as `ac94d2355992b52839a6d1541fd048617be5658d`.
  - Chief can draft IBKR orders (IBKR "AI instructions") that the owner reviews and submits in an IBKR app. It cannot place, change or cancel an order.
  - Rules: US-listed whole shares, at most USD 100 per draft, review-and-approve sessions only, foreground owner requests only.
  - Chief accepts `mcp.read mcp.write` and refuses `mcp.orders.submit`; IBKR's live-order tools are never allowlisted.
  - A separate brokerage agent holds the draft tools and read-only IBKR lookups.
- **Review.** Exact-head independent review (Claude Opus 5.5) requested changes once: the cap did not bound sell limits, plus six lower findings. After the fixes it approved, and it re-approved each docs-only rebase up to `bf1255a`. Devin's findings were also fixed: a duplicate check that failed open, records cleared too broadly, repeat matching that ignored exchange and time in force, and replies without a draft id. Hosted CI passed.
- **Release.** Live in `ac94d23` since 18:44 UTC on 20 October (02:44 SGT, 21 October). The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39476720645) and `release:status` succeeded, and startup logged no errors. No migration or Compose change.
- **Owner action.** Chief's IBKR grant ended. The 02:27 SGT sync on 21 October failed with `not_connected`, likely because of the probe's second consent; an absolute grant lifetime is the alternative. The owner must reconnect, which also grants order drafts.
- **Not yet observed.** A draft created by Chief in production.

[Journal 110](journey/110-ibkr-order-drafts.md#release-closure--2026-10-21), [design](ibkr-portfolio.md#order-drafts).

## Deployed `0c54f89` (untagged) — plain rain replies

- **What merged.** [PR 302](https://github.com/akhilvuputuri/chief-agent/pull/302) merged as `0c54f89b2c35001bd31eeccb6b89be73807bad81`.
  - Merlion's rain answers become one to three everyday sentences, with no speeds, percentages or frame times unless asked, and use the radar only.
  - The picture caption is one line in 12-hour time, with a red dot only for a spot the owner gave.
  - Merlion's brief asks it to keep asked-for readings (bus minutes, PSI, lots) in every reply; this is untested outside rain.
- **Review.** Exact-head independent review (Claude Opus 5.5) approved `a059f77` after one blocking finding: the brief first applied plain wording to every domain without protecting asked-for numbers. Devin and hosted CI passed.
- **Release.** Live at 18:17 UTC on 20 October, with `release:status` success. No migration. This deploy also first shipped #301 (`6ab96c0`), whose own release was refused at 18:02 UTC because `main` had already moved to `0c54f89`.
- **Not yet observed.** A production rain reply under the new wording, and replies in other Merlion domains.

[Journal 109](journey/109-plain-rain-replies.md#release-closure--2026-10-21).

## Release incident — idle SSH drop during the host image build (20 October)

**Symptom.** Three automatic releases in a row failed after main moved past `8673bd5`: for `11c5269` (refused by the main-branch check) and twice for `da5e7a6`, each in "Deploy and verify health" after about 4.5 minutes with `client_loop: send disconnect: Broken pipe` (exit 255). Production stayed healthy on `8673bd5`, and nothing was half-applied.

**Cause, inferred from logs.** The host's release hook (`companion-cloud-release`) runs `docker build` with its output captured, so the SSH session carries no traffic while the image builds. Neither side sends keepalives. The host kernel log shows build containers running from 16:36 to 16:38, and the runner's connection dropped at 16:40:37. GitHub-hosted runners sit behind a NAT that drops idle connections after about 4 minutes, so a build past that length loses its session.

**Fix.** The release workflow's SSH now sends keepalives every 30 seconds (`ServerAliveInterval=30`, `ServerAliveCountMax=20`); [PR 300](https://github.com/akhilvuputuri/chief-agent/pull/300), merged as `8d26783`. **Confirmed:** that commit's release deployed with a 5 minute 21 second deploy step (17:36:38–17:41:59 UTC), longer than the idle limit, and went live healthy at 17:41.

## Deployed `adbba7b` and `8673bd5` (untagged) — Merlion rain radar and radar pictures

- **Rain radar.** [PR 288](https://github.com/akhilvuputuri/chief-agent/pull/288) merged as `d1c66bade2f075badae533e1b86b3d1bc034dc83`.
  - `sg_rain` reads up to 6 hours of NEA radar for a shared Telegram pin, a typed place or a region. It reports rain now, history, movement and a rough outlook. Telegram location messages now reach Chief.
  - Exact-head independent review (Claude Opus 5.5) approved `97d6b53` after several rounds. Fixes included:
    - sub-cell motion, after 8 km/h rain was read as 13 km/h;
    - an exact table of NEA's 33 legend colours;
    - sampling the pin's own radar cell;
    - stale-frame outlooks;
    - forecast-outage lookups.
  - Devin and hosted CI passed.
  - Live in `adbba7b` at 12:56 UTC on 20 October. The first release attempt stopped because `main` had moved.
- **Radar pictures.** [PR 291](https://github.com/akhilvuputuri/chief-agent/pull/291) merged as `9c184b59aec0155095d9b549471f6166ff779fb9`.
  - The radar is drawn on the host as a PNG map or looping GIF over a bundled outline of Singapore's regions, and sent after the reply, including background replies.
  - Review approved `6a454f5`; Devin and hosted CI passed.
  - Its own release attempt hit the job's 15-minute timeout during the deploy step. CloudWatch shows `adbba7b` stayed live, healthy and without a restart until 14:54 UTC, with no `9c184b5` line.
  - Live in `8673bd5` (#292 on top) at 14:54 UTC, with `release:status` success, then heartbeats and no errors.
- **Not yet observed.** An owner `sg_rain` call or picture in production. Acceptance: compare with myENV.

[Journal 105](journey/105-rain-radar.md#release-closure--2026-10-20), [journal 106](journey/106-radar-pictures.md#release-closure--2026-10-20), [design](singapore-open-data.md#rain-radar).

## Deployed `bd2ce04` (untagged) — CodeBuild removed; coding runs only in EC2 boxes

- **What merged.** [PR 287](https://github.com/akhilvuputuri/chief-agent/pull/287) merged as `bd2ce046cc71135468346fa824f59e2520e7488d`.
- **Review.** Exact-head independent review (Claude Opus 5.5) approved it after rounds that found and fixed two problems:
  - every in-flight job would have been refused after an image re-pin; the fix is per-job images from the profile's `previousImages`;
  - unrecorded box launches could block startup or the queue; the fix is an authoritative box lookup.

  Devin's findings were fixed, and hosted CI passed.

- **Release.** Live in `bd2ce04` since 10:46 UTC on 20 October. Healthy, no startup error or warnings, and no CodeBuild code in the deployed build. No migration and no Compose change.
- **AWS teardown, done by the owner.** The CodeBuild project, its worker role and the controller's CodeBuild policy are deleted. Read-only checks confirm they are gone, and the box IAM check still passes.
- **Not yet measured.** A longer real coding job on EC2: the suggested medium task.

[Journal 91](journey/91-boxed-subagents.md#phase-6-codebuild-removed--20-october-2026), [design](boxes.md#phase-6-codebuild-removed).

## Deployed `53a2cdb` (untagged) — cancelling paused coding jobs works again, and coding is proven on EC2

- **Fix.** [PR 283](https://github.com/akhilvuputuri/chief-agent/pull/283) merged as `53a2cdb37f33cd35eb5b99c05258afde45509e6b`.
  - Cancelling a paused job no longer reopens its settled sandbox cleanup. That reopening had made every cancel fail with `ACTIVE_WORK_EXISTS` while another attempt ran, or after the first cancel in a batch.
  - Exact-head independent review (Claude Opus 5.5) approved it, and hosted CI and Devin passed. A regression test reproduces the production error.
  - It went live in `97776fa` (healthy). No migration.
- **Coding on EC2, measured on 20 October.** One owner job ran entirely in EC2 boxes:
  - **Plan:** in its own box.
  - **Implementation:** checks inside the box, every one exiting 0. Review then hit provider 504s.
  - **Automatic retry:** a fresh box; the worker resumed straight into review.
  - **Result:** review passed and Chief published [PR 285](https://github.com/akhilvuputuri/chief-agent/pull/285). Every box was terminated after its attempt.
- **Not yet observed.** Subreaper cleanup on the AL2023 kernel.

[Journal 91](journey/91-boxed-subagents.md#first-real-coding-attempt-on-ec2--20-october-2026).

## Released v0.3.92 (untagged) — Singapore open data: Merlion, data.gov.sg and LTA DataMall

- **Code.** [PR 277](https://github.com/akhilvuputuri/chief-agent/pull/277) merged as `becf234038e128a34fe54974ffdd2d475c84239a`.
  - It adds read-only `sg_` (data.gov.sg) and `lta_` (LTA DataMall) tools and the `singapore` plugin.
  - Exact-head independent review (Claude Opus 5.5) approved `101b283` after four rounds of changes. The blocking finding was open-ended hawker closures reported as open. Devin found five issues, which were fixed.
  - Hosted CI passed. The picker eval passed (98.2% recall, 15 of 15 Singapore picks).
  - The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39317112618) succeeded with startup health at 20:14 UTC on 19 October, without keys.
- **Keys.** [PR 282](https://github.com/akhilvuputuri/chief-agent/pull/282) merged as `7f831582efa4930b6756ad1f7e4c20fe2f1d4676`.
  - It adds the two Compose names and `scripts/deploy-singapore-keys.py`. Review approved `8b90adb`.
  - The keys were added to the private `.env`, and the operator rollout installed the commit (it includes #281). RELEASE, health and the in-container key presence check were verified.
  - The automatic [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39368300270) then succeeded as a no-op.
- **Measured live inside production.**
  - A bus arrival returned live minutes, load and wheelchair access.
  - MRT status was normal.
  - Weather and PSI readings were fresh; West PSI was 128.
- **Merlion.** [PR 284](https://github.com/akhilvuputuri/chief-agent/pull/284) merges the two agents into one, `singapore/merlion`, and bumps the version to 0.3.92. Merlion is live once that PR's release succeeds.
- **Pending.** Owner Telegram acceptance.

[Journal 103](journey/103-singapore-plugin.md), [design](singapore-open-data.md), [catalogue](singapore-open-data-catalogue.md), [DataMall catalogue](lta-datamall-catalogue.md).

## Deployed `7e648f9` and `d6549b9` (untagged) — coding attempts run in EC2 boxes

- **Phase 4a code.** [PR 276](https://github.com/akhilvuputuri/chief-agent/pull/276) merged as `7e648f99d6fa0c6eb2107bb4e98f0678d4f82891`.
  - Exact-head independent review (Claude Opus 5.5) approved `082a1e7` after two rounds of changes: the coding task program's token boundary, and a rollback that could have wedged coding. Devin's three findings were fixed, and hosted CI passed on the final docs-only head `71527b3`.
  - Its [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39305976845) succeeded, and `gateway.started` was logged for `7e648f9` at 18:55 UTC on 19 October with no warn or error lines. Two earlier attempts were refused correctly, because main had moved.
- **Switch.** [PR 279](https://github.com/akhilvuputuri/chief-agent/pull/279) merged as `d6549b94dc56fd434d01e3f986c30a0e7e1fd0a2`.
  - It re-pins the Pi image to `sha256:ba99d955…` (rebuilt from `7e648f9`), adds the `coding` box profile and sets `sandbox: box`. Exact-head review approved it, and hosted CI and Devin passed.
  - It went live inside the [release of `becf234`](https://github.com/akhilvuputuri/chief-agent/actions/runs/39317112618) at 20:13 UTC: healthy, no startup error, and the live `config/coding-backend.json` reads `sandbox: box`.
- **Measured smoke test (20 October, 02:52 UTC, no coding job).**
  - The probe spawned a real `coding` box (`m7i.xlarge`) with the new image. It booted cold to its first report in 84 s.
  - Handed a deliberately invalid task, the task program answered "Invalid coding task". It only gives that answer after `--disable-sigusr1` and the native lockdown have succeeded, so its token boundary works on the box.
  - The box was terminated 12 s after it was closed. No warnings.
- **Not yet measured.** A real coding job on EC2 (the owner-requested canary): the worker's checks and review inside the box, termination after the attempt, and subreaper cleanup on the AL2023 kernel.
- **Still on CodeBuild.** Existing paused and plan-ready jobs keep their older image, so they would run on CodeBuild if resumed.

[Journal 91](journey/91-boxed-subagents.md), [design](boxes.md#phase-4a-coding-attempts-in-boxes).

## Released v0.3.89–v0.3.91 (untagged) — Opus 5.5, a leaner prompt, and replies for any model

Three changes from the two-week review, each with exact-head independent review (Claude Opus 5.5), hosted CI and Devin. These receipts show deployment and startup health only. Live measurements are pending and listed in each journal.

- **[PR 273](https://github.com/akhilvuputuri/chief-agent/pull/273), `f94e699`, 0.3.89.** Claude Opus 5.5 is the main model and the `standard` agent tier. The owner approved $4/M input and $20/M output price ceilings, set in the reviewed model policy. Provider-specific prompt-cache markers are added. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39291865454) `success` at 17:14:44Z on 19 October. [Journal 100](journey/100-opus-main-model-and-caching.md).
- **[PR 274](https://github.com/akhilvuputuri/chief-agent/pull/274), `11c3bad`, 0.3.90.**
  - Coding tools get their own domain, and domain guidance travels only with its tools.
  - Older history keeps a capped 6,000-character floor, and selection never keeps a reply without its question.
  - The over-budget event fires once per turn.
  - The picker eval passed (98.3% recall).

  Its own release attempt failed the current-main guard. It first deployed in `7e648f9` ([release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39305976845) `success` at 18:55:35Z). [Journal 101](journey/101-lean-coordinator-prompt.md).

- **[PR 278](https://github.com/akhilvuputuri/chief-agent/pull/278), `57cfa9a`, 0.3.91.** Sharper reply instructions, plus a host filter that turns Chief's internal names into plain words and shortens long IDs in model-written replies. Code, links, paths and command IDs stay exact. Its own release attempt failed the current-main guard. It first deployed in `becf234` ([release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39317112618) `success` at 20:14:00Z). [Journal 102](journey/102-reply-style-for-any-model.md).

## Deployed `a229d91` (untagged) — box probe for phase 3, and the phase 3 results

[PR 269](https://github.com/akhilvuputuri/chief-agent/pull/269) merged as `a229d91398fb4312c0909c22b0865cd850648684`.

- **Review.** Exact-head independent review (Claude Opus 5.5) approved `a06900d` after three rounds. The first round blocked an orphan check that could not tell the sweep from the instance powering itself off. Devin's two findings were fixed, and hosted CI passed.
- **Release.** The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39287014208) succeeded, and the host ran `a229d91` with `dist/boxes/probe-args.js`. The earlier release attempt for `0aadc97` (PR 268, docs) was correctly refused because main had already moved.
- **What it adds.** An operator probe only: `delegate` flags, `steer` and `orphan`. No gateway behaviour changed.
- **Phase 3 measured on EC2:**
  - privileges;
  - the trust reset, including after a warm start;
  - steering across a gateway restart, with no duplicated task;
  - the orphan sweep, confirmed in CloudTrail;
  - idle stop and warm start (about 24 s);
  - `LaunchTime` changing on every start.
- **Still open.** Retention, which is being watched.

[Journal 91](journey/91-boxed-subagents.md#phase-3-on-ec2--19-october-2026).

## Enabled — boxed sub-agents on in production (configuration only, 19 October)

No new release: production stays on `0e33cfe`.

- The owner applied the `chief-boxes-prod` stack.
- `BOX_AUTH_KEY` was generated on the host and never displayed. It was added to `.env` with `BOX_AWS_ACCOUNT_ID` and `BOXES_RUNTIME=on`.
- The gateway was recreated at 14:35 UTC and became healthy with no warn or error lines.

**Measured:**

- **IAM dry-run check:** no failures for either template.
- **EC2 `echo` proof:**
  - cold boot to first report in 161 s;
  - two tasks in one box;
  - idle stop after about 15.5 minutes;
  - warm start to first report in about 28 s;
  - verified termination with no box instance or volume left.

**Not yet measured:** steering, the trust reset, the orphan sweep and retention on EC2. Only the `echo` profile exists, and coding still runs on CodeBuild. [Journal 91](journey/91-boxed-subagents.md#enabled-and-first-ec2-echo-proof--19-october-2026).

## Released v0.3.88 — monthly subscription summary

[PR 261](https://github.com/akhilvuputuri/chief-agent/pull/261) merged as `293bb0d9e4f7ae77c5d8cdd06751e0535a06d36f`.

- **Review.** Exact-head independent review (Claude Opus 5.5) approved `c3c522f`. Its earlier rounds and Devin's findings were fixed with regressions. They covered a setter change lost during a delivery, the excluded-item list, stale wording, decimal-equal prices, per-item status lines with reactivations, schedule protection and failure visibility. Hosted CI and Devin passed.
- **Release.** The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39239270629) recorded exact deployment and startup health. Logs show `gateway.started` for that release at 10:45:54 UTC on 19 October, with no warn or error lines in the 30 minutes before the check (about one minute after startup). No migration.
- **Behaviour.**
  - `subscription_summary_set` turns on one Telegram message a month (default the 1st at 09:00 Singapore), built from saved records with no model call.
  - It covers monthly equivalents, the previous month's recorded changes (new, ended or back, price changes with the price they replaced) and the next 30 days.
  - `subscription_summary` previews it.
- **Not yet measured.** Owner acceptance.
- No tag created yet. [Journal 98](journey/98-monthly-subscription-summary.md), [design](subscriptions.md#monthly-summary).

## Released v0.3.87 (untagged) — boxed sub-agents installed, off by default (`5f46cb4`)

[PR 265](https://github.com/akhilvuputuri/chief-agent/pull/265) merged as `5f46cb4f417dda258623626d5347f9ff80ff2ced`. Independent review (Claude Opus 5.5) approved the exact head `4f4bf33` after two rounds of fixes. Hosted CI, Devin, 1,087 application tests, 51 script tests, 107 Pi tests and 27 rollout tests passed.

**Operator rollout.** On 19 October `scripts/deploy-boxes.py` ran over the operator SSH connection, with the owner's approval:

- **Pre-checks:** the live `RELEASE` and main at merge time were both the baseline `3feef85`, the gateway was healthy, and the live Caddyfile's catch-all matched the reviewed anchor byte for byte. The archive and script hashes matched on the host.
- **Result:** deployed and healthy, migration 32 installed, Caddy route added.
- **Separate checks:**
  - the `RELEASE` and health checks;
  - marker 32 present, with `boxes` and `box_tasks` empty;
  - the route present in `/etc/caddy/Caddyfile`;
  - publicly, `/boxes/...` returns the gateway's JSON 404 (boxes are off) while other paths keep Caddy's plain 404;
  - `gateway.started` for `5f46cb4`, with no errors.
- **Automatic release:** the [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39214571810) for the same commit then succeeded as a no-op.

Boxes stay off (`BOXES_RUNTIME=off`) until the owner applies `deploy/boxes/boxes.json` and adds the box settings. [Journal 91](journey/91-boxed-subagents.md).

## Released v0.3.86 (untagged) — EC2 box provider, dormant (`3feef85`)

[PR 264](https://github.com/akhilvuputuri/chief-agent/pull/264) merged as `3feef85c63b18bbea9b9c7b56502b224ca0523c9` after exact-head review, CI and the full suite. Its [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39197933021) recorded exact deployment and startup health.

## Released v0.3.85 (untagged) — box agent and local provider, dormant (`af33a68`)

[PR 260](https://github.com/akhilvuputuri/chief-agent/pull/260) merged as `af33a68a326a7474662544c92e07345d8d1a31a7` after exact-head review, CI (including the first Docker-runner test against the real worker image) and the full suite. Its [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39164490351) recorded exact deployment and startup health. The box-layer foundation ([PR 259](https://github.com/akhilvuputuri/chief-agent/pull/259), `860c45e`) deployed in `c1d556b` after [PR 262](https://github.com/akhilvuputuri/chief-agent/pull/262) staged its migration to unblock releases.

## Released v0.3.84 — price-change alerts (in the `c1d556b` deployment)

[PR 258](https://github.com/akhilvuputuri/chief-agent/pull/258) merged as `18662ba1a1746cd843f65da8c723068bfd07cee4`.

- **Review.** Exact-head independent review (Claude Opus 5.5) approved `f8e0f57`. An earlier round blocked on price alerts that could not be turned off while reminders were on; it was fixed with regressions, as were Devin's later findings on pre-change invoices, the effective-day timeline and owner edits. Hosted CI and Devin passed.
- **Release.** Its own release was refused because main had moved to #259, and the next ones were refused for #259's migration. The [release of `c1d556b`](https://github.com/akhilvuputuri/chief-agent/actions/runs/39161166544) deployed it with exact receipt and startup health, and logs show `gateway.started` for that release at 20:02 UTC on 18 October. No migration of its own.
- **Behaviour.**
  - Saved price changes (`pendingAmount`, `pendingCurrency`, `pendingEffectiveDate`) are shown before their date, with a notice 3 days ahead even when reminders are off. From that date they are used in every view, and the next update records them.
  - Each invoice match is compared with its one tracked item. A background pass sends one Telegram alert per item and invoice when the saved price is absent.
  - `priceAlerts` per item.
- **Not yet measured.** Owner acceptance.
- No tag created yet. [Journal 97](journey/97-price-change-alerts.md), [design](subscriptions.md#price-change-alerts).

## Deployed in `c1d556b` (package 0.3.84, untagged) — coding transient retry

The host re-queues a paused coding job once, with a notice in the Coding topic, when the pause came from a stopped sandbox, a lost heartbeat or a provider 429/5xx that the worker did not recover from. A retried revision that pauses again waits for the owner. Jobs with a PR, pending cleanup or a revoked owner are never retried. `autoRetryTransientOnce: false` turns it off and is never sent to workers. This is an owner-approved exception to the no-automatic-resumption rule.

[PR 257](https://github.com/akhilvuputuri/chief-agent/pull/257) merged as `496fd50`. Exact-head independent review approved `44cfeef` in round 6, and hosted CI and Devin passed there. `496fd50`'s own release attempt ([run 39159688807](https://github.com/akhilvuputuri/chief-agent/actions/runs/39159688807)) failed the current-main guard because [PR 262](https://github.com/akhilvuputuri/chief-agent/pull/262) had already merged as `c1d556b`. The earlier `860c45e` release failed the database/Compose guard, which PR 262 cleared by moving the box migration out of `db/`. The change first deployed in `c1d556b` (package 0.3.84), whose [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39161166544) receipt is `success` at 20:02:44Z on 18 October. It is also in `af33a68` (package 0.3.85, [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39164490351) `success` at 20:45:56Z). Neither is tagged. [Journal 96](journey/96-coding-transient-retry.md). Live acceptance (a real transient pause) is pending.

## Deployed after v0.3.83 (untagged) — review-driven reliability fixes

Two fixes from the two-week production review (3–17 October), deployed on package 0.3.83 without a version bump or tag. A third, PR 249, deployed before v0.3.83 and is part of it (below). Each had exact-head independent review (Claude Opus 5.5) and hosted CI. Every Devin finding was fixed; one #251 thread was verified fixed by PR comment rather than resolved in the tool.

- **[PR 251](https://github.com/akhilvuputuri/chief-agent/pull/251), `11d13c6`.** Coding requirements and monitoring cards stay valid for 24 hours. Foreground turns list coding jobs and expired monitoring cards that wait on the owner. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39145803289) receipt: `success`. [Journal 94](journey/94-open-loops-context.md).
- **[PR 252](https://github.com/akhilvuputuri/chief-agent/pull/252), `3b93fa7`.** Briefings lead with their own text and list live open tasks inline. Reminders to review the to-do list become briefings. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39148881889) receipt: `success`. [Journal 95](journey/95-live-todo-reminders.md).

Live behavioural acceptance of both is still pending.

## Deployed `9437d86` before v0.3.83 (package 0.3.82, untagged) — uncertain coding write lock

[PR 249](https://github.com/akhilvuputuri/chief-agent/pull/249):

- coding writes that provably saved nothing settle themselves;
- coding refusals made before any write are validation errors;
- a write refused by the uncertain guard (`WRITE_BLOCKED`) blocks the rest of the turn, including re-delegation to another agent.

Exact-head independent review approved `7d36754` in round 4. Hosted CI and Devin passed. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39134957820) receipt: `success` at 14:17:03Z, before v0.3.83 (`1733d48`), which contains it. Before this release, an operator cleared the 16 October uncertain `coding_reply` lock in production with the owner's approval. See [journal 92](journey/92-uncertain-coding-write-lock.md). Live acceptance (a real coding refusal) is pending.

## Released v0.3.83 — invoices linked to the subscription tracker

[PR 253](https://github.com/akhilvuputuri/chief-agent/pull/253) merged as `1733d48ac0fb0600aab7971dabc8dd13e0caf5a5`.

- **Review.** Exact-head independent review (Claude Opus 5.5) approved `ff135b1` in its sixth round, after three rounds of requested changes. Its earlier blocking findings were invoice identity, plan-name and ordering gaps, and all are fixed with regressions. Devin's five findings were fixed; a sixth, about paging beyond offset 10,000, was declined as unreachable at personal scale.
- **Checks.** Hosted CI passed on `ff135b1`; Devin completed there with one further finding, declined. Locally, 983 application tests passed on the merged branch before the Devin fixes, and 56 focused tests after them.
- **Release.** The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39143260571) recorded exact deployment and startup health. Logs show `gateway.started` for that release at 16:07 UTC on 18 October, with no warn/error lines in the 30 minutes before the check (about two minutes after startup). No migration.
- **Behaviour.**
  - A new `core/bills` agent gathers an exact invoice collection, then updates the subscription tracker from the matched invoices when the owner asks.
  - `subscription_invoices` lists matched invoices.
  - `subscription_record` can cite one invoice: the host checks its amount and invoice date against the PDF's recorded clues and refuses issuer, plan, account and ordering mismatches. Those fields are marked invoice-sourced, and amount changes are reported as price changes.
  - Gathering, subscriptions and bills share the core `invoice-gathering`, `subscription-ledger` and `invoice-ledger` skills.
- **Not yet measured.** Owner acceptance, amount selection by the agent, and behaviour with lazily read skills.
- No tag created yet. [Journal 93](journey/93-invoice-backed-tracker.md), [design](subscriptions.md#invoice-backed-fields).

## Released v0.3.82 — reasoning effort chosen per message by Jev

[PR 246](https://github.com/akhilvuputuri/chief-agent/pull/246) merged as `be3647e85dcac9de6b5d1b303ffef9ed1139b6dd`.

- **Review.** Exact-head independent review (Claude Opus 5.5) approved `c5e5994`. Earlier rounds found two blocking issues, both fixed: the image lacked `config/reasoning-effort.json`, so the gateway would not have started, and escalation after a failed tool call came one call late, or not at all. Devin found that absorbed follow-ups kept stale effort, also fixed.
- **Checks.** Hosted CI and Devin passed. Locally, 962 application and 51 script tests passed.
- **Release.** The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39027476521) recorded exact deployment and startup health. Logs show `gateway.started` for the release and, about three minutes after startup, no `effort.config_failed` or warn/error lines.
- **Behaviour.** Jev now picks `low`, `medium` or `high` for each foreground message. It can raise effort as the turn grows, after a failed tool call or when a follow-up is absorbed. Effort never falls within a turn. Each decision is logged as `effort.decided`. `EFFORT_PICKER=off` in `config/runtime.json` restores fixed `medium`.
- **Not yet measured.** The effort distribution, escalations, latency and quality.
- No tag created yet. [Journal 90](journey/90-jev-reasoning-effort.md), [design](reasoning-effort.md).

## Released v0.3.81 — owner continue for parked coding PRs

[PR 244](https://github.com/akhilvuputuri/chief-agent/pull/244) merged as `9fae41197066d44fcfd9f44a0cdbf50ae0cf42a8`. Exact-head independent review (Claude Opus 5.5) approved `eda7f0d` after one round of fixes; hosted CI and Devin passed; 956 application, 51 script, 61 coding-runtime and 107 Pi tests passed locally. The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39022531557) recorded exact deployment and startup health, and logs show `gateway.started` for that release at 09:51 UTC with no errors in the following minutes. The owner can ask Chief to continue an owner-merge PR parked at manual review or Keep open. [Journal 87](journey/87-pi-owner-merge-feedback.md#owner-continue-for-parked-prs--17-october-2026).

## Released v0.3.80 — automatic rebases for owner-merge jobs

[PR 243](https://github.com/akhilvuputuri/chief-agent/pull/243) merged as `69805d73cf67e1ebc5e9799bd2a94a21c1881844` after exact-head independent review (Claude Opus 5.5), hosted CI and local tests. The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/39011683129) recorded exact deployment and startup health. When main moves before an owner-merge PR is merged, the approved plan is re-implemented on current main and the same PR is rebuilt, with the plan approval carried over. [Journal 87](journey/87-pi-owner-merge-feedback.md#resume-moved-main-and-chiefs-guidance--1617-october-2026).

## Released v0.3.79 — Devin all-clear verdicts ignored, fresh window per feedback round

[PR 241](https://github.com/akhilvuputuri/chief-agent/pull/241) merged as `3b8628dbe974eb2bdf169bcf6dd6926d1d6e1be5`. The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38775824850) recorded exact deployment; logs show `gateway.started` for that release at 17:19 UTC on 15 October. [Journal 87](journey/87-pi-owner-merge-feedback.md).

## Released v0.3.78 — agent git stage 1 (dormant)

[PR 240](https://github.com/akhilvuputuri/chief-agent/pull/240) merged as `0f05783773e64617c878355f9c5199c9b985361a`. The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38771303648) recorded exact deployment. Agent-owned commits and PRs stay off until the separate agent GitHub App is configured and a worker built from this code is pinned. [Journal 89](journey/89-agentic-coding-subagent.md).

## Released v0.3.77 — Jev's own routing pick and a separate shadow switch (in the `1ec8c4d` deployment)

[PR 234](https://github.com/akhilvuputuri/chief-agent/pull/234) merged as `fff41bb8cb67aab5cee587740ac7f7f8a980fe88`. Exact-head independent review (Claude Opus 5.5) approved `a81229e` after one round of non-blocking fixes; hosted CI and Devin passed; 935 application and 51 script tests passed locally. Its own release was refused because main had moved; the [release of `1ec8c4d1ffe8b506903c7b4dacfe93cffc6c63a7`](https://github.com/akhilvuputuri/chief-agent/actions/runs/38719275433) deployed it with exact receipt and startup health, and logs show `gateway.started` for that release. Shadow routing records now keep Jev's pick below the threshold and whether it matched Chief; `SHADOW_DECISIONS` in `config/runtime.json` separates shadow mode from `TOOL_PICKER`. Replies, data sent to Jev per message and cost are unchanged; turning `TOOL_PICKER` off no longer stops all Jev traffic, which now also needs `SHADOW_DECISIONS=off`. Accuracy is not yet measured. No tag created yet. [Journal 88](journey/88-shadow-accuracy.md).

## Released v0.3.75 — Pi owner-confirmed merge loop and Coding routing

[PR 233](https://github.com/akhilvuputuri/chief-agent/pull/233) merged as `c44cb6fbd6b1c7df84fb04ca3f744e7259c556e2` after three independent review rounds (approved at `e93073c`), hosted CI and 1,194 local tests. The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38705870411) recorded exact deployment and startup health; logs show `gateway.started` at 08:32 UTC with no errors. All coding messages now route to the Coding topic. The owner-merge loop shipped disabled until the worker pin. [Journal 87](journey/87-pi-owner-merge-feedback.md).

## Released v0.3.74 — Pi worker 0.1.5 and Gemini 4 Argon reviewer

[PR 231](https://github.com/akhilvuputuri/chief-agent/pull/231) merged as `b75fbc0bff30db2652383148f9a710b48e0aaaf8` with exact-head approval, hosted CI and 1,182 local tests. The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38677712661) recorded exact deployment and startup health. The first owner job on it completed end to end with an Argon APPROVE and draft [PR 232](https://github.com/akhilvuputuri/chief-agent/pull/232). [Journal 85](journey/85-provider-routing-stability.md).

## Deployed `f9daace` — bulletin Save to Reader and Reader-based learning (package 0.3.73)

[PR 228](https://github.com/akhilvuputuri/chief-agent/pull/228) replaces bulletin 👍/👎 with idempotent Save-to-Reader buttons, caps editions at five and ranks by the owner's Reader saves through a read-only `reader-library` grant. Exact-head independent review (Opus 5.5) approved `c168238` after three rounds, including a Devin-found binding issue fixed by leaving the `reader` connection unchanged; hosted CI passed. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38611905703) verified `f9daace9d7499b752d9a59818017ba0dffd2e063` and startup health; sanitized production logs separately show its heartbeat and no errors for two hours. This release also first deploys main's #229 (`3e52623`, Pi context windows), whose own release run was superseded. Learning needs [PageStash PR 46](https://github.com/akhilvuputuri/PageStash/pull/46) deployed and the owner's opt-in; owner acceptance is pending. No tag created yet. [Journal 86](journey/86-news-reader-saves.md).

## Released v0.3.73 — Pi model context windows (host, in the `f9daace` deployment)

[PR 229](https://github.com/akhilvuputuri/chief-agent/pull/229) merged as `3e526235ada428dd6b6d18e2b6e5b7442f61e071` with exact-head approval, hosted CI and 1,179 local tests. Its own release was superseded by PR #228; the [`f9daace` release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38611905703) deployed it with exact receipt, startup health and later heartbeats. Worker 0.1.5 was published separately and verified anonymously. [Journal 85](journey/85-provider-routing-stability.md).

## Released v0.3.72 — outage-aware provider routing and Gemini 4 Argon

[PR 227](https://github.com/akhilvuputuri/chief-agent/pull/227) merged as `cb2c4fc8452dc6079e17215fc20a47bfdac99ab9` with exact-head approval, hosted CI and 1,175 local tests. The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38605869702) recorded exact deployment and startup health; logs show the gateway start with no errors. The routing benefit is a hypothesis pending post-release pause measurement, and the effective main model awaits a post-release conversation. [Journal 85](journey/85-provider-routing-stability.md).

## Released v0.3.71 — Pi worker 0.1.4 selection

[PR 225](https://github.com/akhilvuputuri/chief-agent/pull/225) merged as `aad30566ea135ad8c71e5a7a5cdd2fdc7d735faa` with exact-head approval, hosted CI and 1,175 local tests. The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38507059612) recorded exact deployment and startup health; logs show the gateway start and a five-minute heartbeat. The first owner canary then paused on a provider disconnect, leading to journal 85. [Journal 83](journey/83-pi-context-verification.md).

## Released v0.3.70 — Pi context, review-evidence and provider-recovery host

[PR 222](https://github.com/akhilvuputuri/chief-agent/pull/222) merged as `ee2c3a13e87f12a14eee4d2d0250a368cb558d35`. Exact-head independent review (Claude Opus 5.5 at `30e28f6`, after GPT-6 Astra approvals of the product source), hosted CI and 1,175 local tests passed. The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38503230794) receipt records exact deployment and startup health; sanitized production logs separately show `gateway.started` and a five-minute heartbeat for that release with no warnings or errors. New Pi jobs continued to use worker 0.1.3 until the separate image pin. Paid status workloads passed once each for three pairings; the remaining matrix was not run by owner decision, so no reliability or recovery-benefit claim is made. [Journal 83](journey/83-pi-context-verification.md).

## Released v0.3.67 — Pi planning worker activation

[PR 217](https://github.com/akhilvuputuri/chief-agent/pull/217) selects independently verified worker 0.1.2/Pi 1.1.0 and snapshot-bound 16,000-token output for fresh Pi jobs. Exact-head GPT-6 Astra approval, Devin/full hosted Linux/extraction checks, artifact and historical-snapshot probes passed. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38079689143) and separate current SHA/health/profile/five-module checks verify `4bcb32b0c69126699369825d22ec2cca1c525c8d`; immutable [v0.3.67](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.67). The 40-minute active profile is installed; the stopped probe verifies the 45-minute sandbox admission receipt, not complete attempt execution. Historical jobs keep saved images/settings and are not resumed. Full semantic owner-task acceptance remains separate. [Journal 81](journey/81-pi-planning-progress.md#verified-release-closure--11-october-2026).

## Released v0.3.66 — Bounded Pi planning foundation

[PR 216](https://github.com/akhilvuputuri/chief-agent/pull/216) bounds planning/reporting, rejects incomplete provider output and preserves trusted local pre-send context recovery. Exact-head review, 1,075 local tests and hosted Linux/extraction/Devin checks passed. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38078480784) and separate current health/module/profile checks verify `00d0c26bd9a1b9a544dfc8b39721ada9f5a3fbdc`; immutable [v0.3.66](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.66). This foundation intentionally retains the older worker; activation is v0.3.67. AWS Support is not a prerequisite and the observed 45-minute restriction remains unexplained.

## Released v0.3.65 — effective sandbox timeout protection

[PR 214](https://github.com/akhilvuputuri/chief-agent/pull/214) validates actual launch/recovered timeout receipts, preserves rejected/cancelled cleanup identities, safely waits for immutable Pi bootstrap and diagnoses timeout phases. Exact independent review/ten lifecycle probes, 1,057 tests/Linux/Devin passed. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38054577579) and separate current health/installed module checks verify `599695cb355236799461b2eb16299609119c7bb4`; immutable [v0.3.65](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.65). AWS's observed 45-minute restriction remains unresolved; application protection does not establish an accepted 125-minute launch. [Journal 80](journey/80-codebuild-timeout-mismatch.md#application-protection-release-closure--10-october-2026).

## Released v0.3.64 — verified model-compatibility worker activation

[PR 212](https://github.com/akhilvuputuri/chief-agent/pull/212) pins independently verified worker 0.1.1/Pi 1.1.0 for future Pi jobs. Exact-head independent review/Devin,1,044 local tests and Linux/extraction gates passed. [Exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38043795404) verifies `cfc03dce204b5095856f1323b4ef5385b1a9d2a3`; separate current gateway health/default digest and unchanged models/effort/allocations passed. Immutable [v0.3.64](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.64). Existing jobs keep their image/model snapshots. [Journal 79](journey/79-coding-model-compatibility.md#verified-release-closure--10-october-2026).

## Released v0.3.63 — cross-provider coding role compatibility foundation

[PR211](https://github.com/akhilvuputuri/chief-agent/pull/211) hardens report finalization, review context and typed provider diagnostics. Eight models/seven families and real Chief role commands were exercised with retained negative outcomes. Exact independent review/1,044tests/Linux checks passed. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38042482050) and separate current health verified `949bfbe25dad112ae5f2984e62afb5c46309b87f`; immutable [v0.3.63](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.63). Worker activation is the separately verified v0.3.64 pin.

## Released v0.3.62 — Pi DeepSeek tool continuation

[PR 209](https://github.com/akhilvuputuri/chief-agent/pull/209) fixes the strict facade rejecting Pi’s valid `reasoning_content` compatibility field. Exact independent review, 1,030 local tests and hosted Linux/extraction checks passed. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/38026894859) verifies `1c196c168710e776d1a513bb357a323bf851529b` and startup health; separate gateway-start and deployed-module checks confirm the schema correction. A direct real-model synthetic fixture passed learn/plan/approved build/four checks/independent assertions/separate review/cleanup. Existing owner jobs/approvals are unchanged; the original paused job was not resumed. Immutable [v0.3.62](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.62); original task and Chief delivery acceptance remain separate. [Journal 78](journey/78-pi-native-continuation.md#release-closure--10-october-2026).

## Released v0.3.61 — Pi default for new coding tasks

[PR 207](https://github.com/akhilvuputuri/chief-agent/pull/207) passed exact-head independent review, Devin, 1,029 local tests and hosted Linux/extraction checks. [Exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37978324102) verifies `76792d9a51ca6069ba6dda18e94ef44dc3394441` and startup health, with separate matching running SHA and healthy gateway/Postgres observations. Immutable [v0.3.61](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.61) identifies the default switch. Existing jobs retain their runtime/image/settings; old Python source/images and owner confirmation remain intact. Pi is draft-only. No paid real-model acceptance or quality/cost claim. [Journal 77](journey/77-pi-runtime.md#default-switch-release-closure--10-october-2026).

## Released v0.3.60 — verified independent Pi worker image pin

[PR 205](https://github.com/akhilvuputuri/chief-agent/pull/205), exact-head independent review, Devin and hosted Linux checks passed. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37927101507) verifies `e793a91f445947d6b6991905144b8876d12787e1` and startup health; a separate private log observed its gateway start. Immutable [v0.3.60](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.60) targets the pin release. Anonymous verification matched 14 compiled source files, SDK 1.1.0, non-root entrypoint and native guard. Default remains legacy; no paid acceptance/default switch or auto-merge permission change. [Journal 77](journey/77-pi-runtime.md).

## Released v0.3.59 — independent Pi coding-runtime foundation

[PR 204](https://github.com/akhilvuputuri/chief-agent/pull/204), exact-head GPT-6 Astra approval, Devin and 1,028-test/Linux checks passed. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37923924614) verified `5fa01cbeb2a8d54315f52c23d5a9ba5c35d98bef` and startup health; a separate private log confirmed the new gateway start. Immutable [v0.3.59](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.59) marks the foundation. The independent TypeScript/Pi package and Chief bridge are installed with default still legacy; Python source/images/jobs remain intact. Image pin, real-model acceptance and default cutover are separate. No quality/cost superiority is claimed. See [journal 77](journey/77-pi-runtime.md).

## Released v0.3.58 — verified coding recovery activation

[PR #201](https://github.com/akhilvuputuri/chief-agent/pull/201) selects the independently verified Python 0.1.9 image for new jobs. Exact-head Astra approval, 1005-test checks and [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37891797838) passed at `caa9ac51d7b1e72793cb77f3bac1bcd1ca4c23f8` (06:11:38Z, 9 October 2026); separate current SHA/health/policy reads and immutable [v0.3.58](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.58) verify activation. Real scoped planning recovered three empty summary responses; explicit feedback produced an independently accepted 309-word brief and complete retained handoff, delivered to Main. Previously paused jobs remain paused; saved jobs retain their pins. No implementation approval or live-record change; no general quality/reliability/cost gain is inferred. [Journal 75](journey/75-coding-summary-repair.md#activation-release-closure--9-october-2026) preserves the failures and limitations.

## Released v0.3.57 — field-local coding-summary repair

[PR #200](https://github.com/akhilvuputuri/chief-agent/pull/200), exact-head Astra review and 1005-test checks passed. Exact `a47e66a2cb9d9df5a24a1d50862d8ed386289c3d` [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37889221371), separate healthy gateway/Postgres reads and immutable [v0.3.57](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.57) verify the compatible foundation. Summary repair narrows field-local corrections while retaining valid evidence; planning guidance asks for final scope/handoff reconciliation. The independently verified Python 0.1.9 image and feedback-conditioned live acceptance precede separate default activation. See [journal 75](journey/75-coding-summary-repair.md); no general quality or cost benefit is claimed.

## Released v0.3.54–56 — coding recovery foundations

[PR #197](https://github.com/akhilvuputuri/chief-agent/pull/197) preserves known empty-response transient classification without admitting malformed wire output; [PR #198](https://github.com/akhilvuputuri/chief-agent/pull/198) adds bounded context-summary correction; [PR #199](https://github.com/akhilvuputuri/chief-agent/pull/199) separates transport recovery from validation repair. Independent exact-head Astra review, full hosted checks and exact release receipts passed. Immutable [v0.3.54](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.54), [v0.3.55](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.55) and [v0.3.56](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.56) target their verified foundation commits. Default image activation remains separate; live planning surfaced additional semantic gaps recorded in [journal 74](journey/74-coding-provider-recovery.md)/[journal 75](journey/75-coding-summary-repair.md). No general success-rate or cost benefit is claimed.

## Released v0.3.53 — concise coding approval and efficiency research

[PR #195](https://github.com/akhilvuputuri/chief-agent/pull/195) pins the independently verified Python 0.1.6 image. Exact-head Astra approval, 996-test PR/main checks/container smoke and [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37810460327) passed at `ad9e7553d897ec93c6708cf51e5598cc8ab0fd3d` (2026-10-08T16:41:35Z). Separate production reads confirmed v0.3.53, healthy services and the effective pin; immutable [v0.3.53](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.53) targets activation. Existing jobs retain their plans/settings. New proposals receive concise complete guidance and specific revision feedback; near-limit scopes can remain multipart. Research comparisons are proposed, not measured benefits. See [journal 72](journey/72-coding-approval-brief.md#release-closure--9-october-2026)/[journal 73](journey/73-coding-model-efficiency.md).

## Released v0.3.52 — coding approval foundation

[PR #194](https://github.com/akhilvuputuri/chief-agent/pull/194) delivers full owner scope once with visible headings and preserved exact confirmation/policy. Astra approval, full checks and [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37808251579) passed at `dbf4c70e5a2b03982f79829d77cf3f5805504f4a` (2026-10-08T16:24:41Z). Separate healthy production reads verified v0.3.52 with the prior worker selector; immutable [v0.3.52](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.52) targets the compatible foundation. Worker activation followed in v0.3.53.

## Released v0.3.51 — coding progress and recovery

[PR #191](https://github.com/akhilvuputuri/chief-agent/pull/191) selects the independently verified Python 0.1.5 image and `harnessVersion: 2` for new jobs. Exact-head review, 992-test PR/main checks and [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37779482330) passed at `2bc5ea36a11014c2515de171f19d5e1f5471bfe4` (2026-10-08T12:50:30Z). Separate gateway/Postgres/configuration reads confirmed the live selector. The immutable [v0.3.51](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.51) tag marks activation. Existing jobs remain paused/pinned; no paid/live trajectory or model-quality improvement is claimed. See [journal 71](journey/71-coding-progress-recovery.md#release-closure--8-october-2026).

## Released v0.3.50 — coding progress foundation

[PR #190](https://github.com/akhilvuputuri/chief-agent/pull/190) shipped compatible host/Python 0.1.5 support, with four independently reproduced review findings corrected. Exact approval of `12aaf0f`, PR/main checks and [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37777192044) passed at `3fa44daff4fddc0c2dbe4aa5722abddad297c4cf` (2026-10-08T12:31:37Z). Separate health verified the prior selector and preserved jobs. The immutable [v0.3.50](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.50) tag marks the compatible foundation; executor activation followed in v0.3.51.

## Released v0.3.49 — coding-sized default allocation

Pins the independently verified Python 0.1.4 image and enables two hours / 400 model calls / 1,000 tool calls for new coding attempts. The compatible foundation adds shared allocation/deadline hints, exact read-only command forms, explicit model/tool exhaustion and conservative host deadline reporting. Existing jobs retain their settings and checkpoints; no automatic resume, model/provider-price, permission, database or Compose change. [Journal 70](journey/70-coding-allocations.md#release-closure--8-october-2026) records exact deployed `b44e1cee723ccfdd624152bbea54e7f23b1134d7`, successful release and separate configuration/health checks; the immutable [v0.3.49](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.49) milestone is published.

## Released v0.3.47 — article link resolution

[PR #185](https://github.com/akhilvuputuri/chief-agent/pull/185) shipped selected-post
publisher resolution, explicit discussion targeting and frozen Reader retry payloads.
Exact-head independent review, PR/main CI, reviewed migration 031/browser installation,
[normal release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37740955551),
receipt and separate health verified `df3c08848c268e23f83c82303ecc31615d096ad4`.
[v0.3.47](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.47) is immutable.
One live owner-verified target returned Reader ready with a duplicate receipt and
same-key replay; anonymous Reddit remained blocked. New blocked links need publisher
URLs or future authorized access; phone offline/conversational acceptance is separate.
See [journal closure](journey/69-link-resolution.md#release-closure--8-october-2026).

## v0.3.46 — coding tool-call continuation

Fixes planning stops caused by provider tool-call `index` metadata in the Python worker’s next model request. Strict validation, exact arguments/reasoning, owner confirmation and allocations are preserved. Fixed host rejection categories become available through owner-scoped status and sanitized logs. No worker-image, schema, Compose, credential or model changes. The original paused job requires explicit owner resume. [PR #183](https://github.com/akhilvuputuri/chief-agent/pull/183) records the approved revision, exact deployment/startup-health receipt and immutable version tag; [journal 68](journey/68-coding-tool-index.md) records reproduction and validation.

## Released v0.3.45 — remote MCP connectors, off

[PR #181](https://github.com/akhilvuputuri/chief-agent/pull/181) ships reusable
remote MCP connections and Reader's save/status grants. The official SDK handles
Streamable HTTP; bounded workers validate discovered input/output schemas;
persisted keys/payloads protect exact retries and owner scoping. Final independent
approval covered `411e3fa`; PR/main CI and the reviewed migration 030/Compose install
passed. [Normal release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37717573236),
receipt and separate server health verified `c1b72c7ce394d8cfb52870d5228568c195a3999d`.
Public discovery and rolled-back deployed smoke passed; data/credentials/paused
work are preserved. [v0.3.45](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.45)
is immutable. MCP stays off pending fresh credential setup; authenticated
Reader/revocation/phone acceptance, OAuth, stdio and paid picker eval are separate.
See [journal closure](journey/67-mcp-connectors.md#release-closure--8-october-2026).

## Released v0.3.44 — explicit Main conversation

[PR #178](https://github.com/akhilvuputuri/chief-agent/pull/178) adds Main beside News/Coding/Markets, normalizes root intake before execution, routes default owner sends there and preserves guarded fallback plus actual destination receipts. Final independent GPT-6 Astra approved exact head `d628ec714be2741fa78e55bf63904452317d2f71` after failure-oriented review loops. Hosted full CI passed 794 application, 50 script, 30 Python evaluation and 32 coding-runtime tests plus isolation checks. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37615771842), receipt and separate server health verified merge `e522f5349af2d7be869bb18bcff2ba0327b06e08`; the bot reported threaded mode and Telegram accepted one Main introduction with zero model calls. [v0.3.44](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.44) is immutable. No migration/Compose/history changes; All stays the aggregate and owner-client acceptance remains separate. [Journal 65](journey/65-main-conversation-topic.md).

## Released v0.3.43 — guarded coding MR automation

[PR #176](https://github.com/akhilvuputuri/chief-agent/pull/176) shipped [v0.3.43](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.43) at `60b3ec55f03f0296ef027b413debab61eef7d2f7`. New coding jobs capture automatic MR feedback repair and guarded ordinary-change merge/release. Planning and owner requirements confirmation remain mandatory; the configured independent reviewer loop is the only model review loop, with fresh review of changed candidates. Exact publication proof, CI/Devin/feedback/current-thread gates, protected paths, idle release and uncertain-write handling remain intact. Legacy/paused jobs keep their settings.

GPT-6 Astra approved exact head `d7f151e`; PR/main Linux CI and Devin passed. Owner-approved repository-only Checks/Actions/Commit statuses read scopes were installed and verified before merge. Existing writes/Metadata read, worker image, models, effort, shared allocations and provider filters remain unchanged. The [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37567573205), separate current SHA/health/effective selector and actual App/diagnostic/model-preference reads passed. Coding and MR automation are on, with zero jobs and no paid/live acceptance. No DB/Compose migration or credential export. See [journal closure](journey/64-coding-automation.md#automatic-selector-release-closure--7-october-2026).

## Released v0.3.42 — coding model choices and scoped diagnostics

[PR #172](https://github.com/akhilvuputuri/chief-agent/pull/172)/[PR #173](https://github.com/akhilvuputuri/chief-agent/pull/173) shipped [v0.3.42](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.42) at `1136126e8a86439aec84b94c27183b1d41d1f4ff`. Telegram can select leader/coder/reviewer models for future jobs within existing provider filters. The pinned Python 0.1.3 worker gives all three members bounded owner-scoped operational diagnostics through Chief, without production credentials or raw private content. Separate roles and one review loop remain intact.

GPT-6 Astra approved exact implementation/pin heads `182fbdc`/`5118f28`; PR/main Linux CI and Devin passed. The [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37524629358), separate server SHA/health/policy and read-only diagnostic/model-preference checks passed. Coding remains on with zero jobs. No DB/Compose migration or paid live acceptance ran. The integrated MR feedback/guarded merge framework remains off pending owner approval of additional App read scopes and a later reviewed selector; this milestone does not claim automatic merge activation. See [contract](coding-automation.md) and [journal closure](journey/64-coding-automation.md#verified-diagnosticmodel-milestone--7-october-2026).

## Released v0.3.41 — owner-defined stock rules

- **What it adds ([PR #168](https://github.com/akhilvuputuri/chief-agent/pull/168), Phase 2b of the [stock rules plan](stock-rules.md)).** The stocks agent turns "tell me when…" requests into structured rules: one watched stock, every IBKR holding on the watchlist, or every watched stock; above or below the previous close, IBKR average cost, 12/26/52-week averages, lows and highs, or all-time levels; an optional margin; intraday or at the close.
- **How rules behave.**
  - Rules are evaluated deterministically inside the watchlist monitor.
  - References exclude today, so "a new low" means below every earlier level.
  - Alerts fire on crossing, re-arm after a 1% recovery, and fire at most once per rule, stock and day.
  - Close rules accept only the session's final quote and are held for the monitoring window.
  - History is shared with `stock_lookup` and loaded from leftover credits.
  - Daily-drop alerts are unchanged.
- **Review.** Claude Opus 5.5 approved final head `7acf775` after three rounds, including two blocking fixes: history starvation with 7 or more stocks, and a delayed pre-close quote being accepted as the close. PR and main CI passed.
- **Deployment.**
  - Additive migration 029 was installed through the reviewed operator rollout at `84149f9c7569ee69525df219f8471817ab55f09c`, from the verified baseline `33c152c`, with matching archive and script hashes.
  - Separate checks of `RELEASE`, health, marker 29, the empty new tables, the preserved watch items and alerts, and IBKR and market data still on all passed.
  - The automatic [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37172042402) then succeeded.
- **Pending.** Owner acceptance of a live rule and alert, and the Phase 2c digest.
- **Version.** v0.3.41 tags this record's verified release, which carries the feature unchanged. See [journal 60](journey/60-stock-rules.md).

## Released v0.3.40 — Coding topic and main-channel updates

[PR #167](https://github.com/akhilvuputuri/chief-agent/pull/167) shipped [v0.3.40](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.40) at `1975525a7b5dd00b76c803d065cf2847298acbfb`: Updates is renamed Coding in place, preserving its thread/messages. Coding milestones go there; unprompted answers/responsibility findings and coding requirements/questions/terminal results go to General. GPT-6 Astra approved exact head `5c0cc77`; PR/main CI, [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37169850070), separate health/policy and unchanged topic-identity checks passed. No DB/Compose/image change or synthetic message send. Live coding remains off with zero jobs; scoped project/App/auth/ingress configuration is absent, and the `chief` AWS identity check did not succeed. Activation and paid/live coding acceptance remain separate. See [journal closure](journey/63-coding-topic.md#release-closure--4-october-2026).

## Released v0.3.39 — durable invoice gathering and private PDFs

[PR #160](https://github.com/akhilvuputuri/chief-agent/pull/160) shipped [v0.3.39](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.39) at `3aeafe316aa04c310c8e2f4a651b94a2989a6509`. Chief coordinates exact provider/account/month/source scopes; the gathering agent collects original PDFs, matches recorded clues and verifies source coverage. Private PDF/ZIP downloads, read-only Gmail attachment retrieval and isolated owner browser handoff are enabled. GPT-6 Astra approved exact head `cd5b0633b0508837eaf8a41dbfe69ef72ffe8177` and the one-time operator artifact. Main checks, reviewed migration **028**/browser/ingress install, [normal release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37156340441) and independent SHA/health/access/preservation checks passed on 4 October SGT. Gathering is on; IBKR remains on and coding off. Actual merchant login/invoice acceptance and paid evals have not run. Invoice collection does not automatically change subscription records; price alerts, monthly summaries, responsibility adapters and broader document/website capabilities remain separate. See [contract](gathering.md), [rollout](gathering-deployment.md) and [journal 62](journey/62-gathering-harness.md).

Validation passed full check/build/format, actual constrained Chromium and disposable PostgreSQL 17 proofs, rolled-back deployed-module collection checks and unchanged counts/content hashes across 17 existing tables. Original files stay encrypted and out of model/history bodies. Owner controls sign-in and ambiguous product/account attestations; complex portals may need owner navigation, and unreadable files keep coverage incomplete. Sidecar updates and DB/Compose/key installation require the reviewed operator path. Rollback retains migration/data/encryption keys. See the journal for dated review and release evidence.

## Released v0.3.38 — fixed Python coding squad

[PR #163](https://github.com/akhilvuputuri/chief-agent/pull/163)/[PR #164](https://github.com/akhilvuputuri/chief-agent/pull/164) shipped the fixed Python leader/coder/reviewer squad as [v0.3.38](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.38) at `c0373741b0a0b289e9a245e309940c323ac4ceee`. GPT-6 Astra approved exact implementation/pin heads `52b2e4c`/`8bc9f618`; PR/main Linux CI, reviewed migration 027/operator install, immutable image verification, [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37143007928) and separate health/policy/preservation checks passed. Chief assigns the leader; coder edits and reviewer independently reviews, with changes returned through the leader until exact approval. Separate contexts, restricted tools, typed durable handoffs and owner confirmation preserve authority; shared allocations/price filters are unchanged. OpenRouter uses DeepSeek V4.1 Flash for leader/coder and GPT-6.1 Sol for reviewer. Coding remains off with zero jobs; scoped provider/App/ingress activation and paid/live acceptance remain pending. See [journal closure](journey/61-coding-squad.md#release-closure--4-october-2026).

## Released v0.3.37 — read-only IBKR holdings and stock lookup

- **Read-only IBKR holdings ([PR #152](https://github.com/akhilvuputuri/chief-agent/pull/152), issue #146).**
  - The owner asks Chief, or sends `/portfolio connect`, to connect; Chief only queues a Telegram card, and the owner's own IBKR login and consent approve it.
  - Host-side OAuth accepts exactly `mcp.read`, stores rotating refresh tokens sealed, and calls only a three-tool read allowlist (IBKR lists write tools even under a read token).
  - Holdings are immutable, reconciled snapshots that a failed, empty-but-contradicted or truncated read cannot replace. They sync every 4 hours, and `portfolio_read` and `/portfolio` show them.
  - Phase 0 measured: read-only consent, rotation, a 12-hour idle refresh and owner-reconciled holdings.
  - Claude Opus 5.5 reviewed seven rounds, approving final head `b4e0ffb`; PR and main CI passed.
  - Additive migration 026 was installed through the reviewed operator rollout at `c3cea89d0a666ba1b64bb9235648358fce27ce7d`, then activated: a host-generated key, `IBKR_PORTFOLIO=on` and the Caddy callback route. The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37135022555), health and separate migration and preservation checks passed.
  - **Pending:** owner Telegram acceptance (connect, holdings, disconnect); whether IBKR accepts the hosted HTTPS redirect; the absolute token lifetime.
- **Stock statistics and lookup ([PR #161](https://github.com/akhilvuputuri/chief-agent/pull/161), Phase 2a of the [stock rules plan](stock-rules.md)).**
  - The stocks agent answers questions now: day change, 12/26/52-week averages, lows and highs, and all-time low and high with their since-date, from split-adjusted Twelve Data history.
  - One credit bucket is shared with the monitor, and lookups never use the daily monitoring reserve.
  - Claude Opus 5.5 approved final head `b80ca55` after three rounds.
  - The [release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37137918493) and health checks verified `7e8198517c141b0e64b93cf1d87f16001b9f2876`. No schema change.
  - **Pending:** owner acceptance of a live question.
- **Version.** v0.3.37 tags this record's own verified release, which carries both features unchanged.
- See journals [59](journey/59-ibkr-portfolio.md) and [60](journey/60-stock-rules.md).

## Released v0.3.36 — confirm requirements before Python implementation, off

[PR #157](https://github.com/akhilvuputuri/chief-agent/pull/157)/[PR #158](https://github.com/akhilvuputuri/chief-agent/pull/158) implement conversational coding without slash commands: plan first, show the complete brief, accept the owner’s bound button/direct yes reply, then queue Python. Models cannot confirm requirements; scope changes replan, decisions are revision-fenced and unchanged explicit resume retains approval. Python 0.1.1 preserves approved plans. Astra approved exact heads `aafecf3`/`140c97d`; full PR/main Linux checks and independent 47 controller/Telegram and 20 Python tests passed. The [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37120011881), separate health/policy/preservation checks and immutable [v0.3.36](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.36) verify `67db5e135c99eee85a10416dbe159ce93432eee0`. No DB/Compose or allocation changes. Coding stays off with zero jobs; scoped activation/provisioning login and paid/live acceptance remain pending. See [journal closure](journey/58-coding-requirements.md#release-closure--3-october-2026).

## Released v0.3.35 — Python coding execution, off

[PR #154](https://github.com/akhilvuputuri/chief-agent/pull/154)/[PR #155](https://github.com/akhilvuputuri/chief-agent/pull/155) move disposable execution into an independently packageable Python runtime and pin its public image with the matching launcher. Chief remains TypeScript; OpenRouter uses DeepSeek V4.1 Flash for coding and the existing reviewer, price ceilings and allocations. GPT-6 Astra approved exact heads `e0b0b63`/`8b2dac7`; full PR/main CI passed 672 application, 22 JS script, 30 existing Python and 19 coding-runtime tests plus Linux isolation/descendant cleanup smoke. The [exact release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37099789621), separate health/deployed-policy/preservation checks and immutable [v0.3.35](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.35) verify `448597a475827c3eb88df5ae3f3697f04a125563`. No DB/Compose changes, automatic resumption or paid coding acceptance. Coding remains off with zero jobs; scoped provider/App/ingress activation is pending. See [journal closure](journey/57-python-coding-runtime.md#release-closure--3-october-2026).

## Released v0.3.34 — manual bills and subscriptions

[PR #142](https://github.com/akhilvuputuri/chief-agent/pull/142) adds explicit owner capture, a maintained read-only Mini App tracker, per-currency fixed monthly equivalents and opt-in renewal/trial/cancellation-deadline reminders. GPT-6 Astra approved exact integrated head `142486080c9094bbab151636d48e767dfc7e7d99`; its tree matches merged `b79fd27f8cdf5ecadb05622217ab61666a63f70b`, the immutable [v0.3.34](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.34) target. Full checks passed 670 application, 22 JavaScript and 30 Python tests, build/format and 14 offline rollout tests. The reviewer independently passed 101 focused and 18 adversarial checks. Reviewed additive migration 025/operator installation, [normal release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37030523500) and separate server health/preservation verification passed. A transaction-rolled-back deployed-module smoke checked ownership, retries, linked-date edits, cancellation and capacity with zero messages/model calls or retained fixtures.

Owner Telegram/reminder delivery acceptance remains separate. Email/browser/document intake, price alerts, monthly summaries and automatic responsibility monitoring are later milestones; issue 132 stays open. Rollback retains additive data and pauses pending linked reminders before an older app runs. Responsibilities and the default-off coding foundation are preserved. See [contract](subscriptions.md) and [journal closure](journey/54-subscriptions.md#release-closure--3-october-2026).

## Released v0.3.33 — coding-runtime foundation, installed off

[PR #150](https://github.com/akhilvuputuri/chief-agent/pull/150) adds durable Chief dispatch, an owned TypeScript/Node 22 worker in on-demand CodeBuild containers, private checkpoints, verification/review, draft PRs and Telegram updates. GPT-6 Astra approved `f05c4b20875e844417b672adb7d038a101ba4a4b`; PR/main CI passed 646 application, 22 JS and 30 Python tests plus Linux process-boundary smoke. Reviewed migration 024/Compose installation and [normal release](https://github.com/akhilvuputuri/chief-agent/actions/runs/37022132112), plus separate health/preservation checks, verified `1ee7c4bb4f6ef99ab79d9e648455e00ff4fc66ff`, the immutable [v0.3.33](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.33) target. Coding is **off**, with zero live jobs. The public worker image is published/pullable. Scoped provider/App/ingress activation and paid/live acceptance remain pending. No runtime merge/self-deployment or data reset is introduced. See [setup](coding.md) and [journal closure](journey/56-coding-runtime.md).

## Released v0.3.32 — owner-confirmed responsibilities

[PR #148](https://github.com/akhilvuputuri/chief-agent/pull/148) adds fixed sources/subjects, deterministic checks, bounded isolated investigations, explainable attention, feedback/history and lifecycle completion. Gmail remains read-only and narrowly query-scoped. GPT-6 Astra approved exact head `943d71e0c6a1b1caf328f3716488f77a9da034ac`; its tree matches merged `9f5031ccb3a45e54cdde7f3f41accaa498faceff`. Full checks passed (609 application, 21 JS, 30 offline Python tests), build/format and 17 rollout tests. Reviewed additive migration 023, [normal release](https://github.com/akhilvuputuri/chief-agent/actions/runs/36916132818), separate health/preservation verification and independently reviewed idle-only activation passed. [v0.3.32](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.32) immutably targets that verified SHA. No responsibility was created during rollout; Telegram confirmation starts monitoring. Source default remains off. Rollback retains additive data and requires disabling the capability; paused/uncertain work is never replayed automatically. Live Telegram/provider acceptance and one-week usefulness/cost measurements remain pending; no paid smoke/eval was run. See [journal 54](journey/54-responsibilities.md#release-closure).

## Released v0.3.31 — Libby refusal recovery

[PR #145](https://github.com/akhilvuputuri/chief-agent/pull/145) stops repeat linking after explicit provider refusals, safely settles matched historical failures and corrects borrowing guidance. GPT-6 Astra approved `86c7fea975a50d7cd368a4d2e1818029080d22d2`; full checks passed (569 application, 21 JS, 30 Python tests). [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/36893817001) and separate server health verified `3382c5d63a6551ea960615332d0fc0cd3643e672`, the immutable [v0.3.31](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.31) target. Both account commands passed live Telegram acceptance with zero extra library calls. No schema/Compose change. Catalogue checks work; account linking remains refused and borrowing unimplemented. See [journal closure](journey/22-library-assistant.md#release-closure--2-october-2026).

## Released v0.3.30 — exact Telegram feed references

[PR #139](https://github.com/akhilvuputuri/chief-agent/pull/139) adds sent feed identities, bounded General discovery, owner-scoped stored reads, frozen per-input anchors and shared thread-aware continuity. GPT-6 Astra independently approved exact head `cdab8b518bd08ceb00b95365d86c54d61209133e` after reproduced absorption/history/thread defects were fixed. Full checks passed (563 application, 21 JS script, 30 Python tests); the final reviewer passed 79 focused tests. [Release](https://github.com/akhilvuputuri/chief-agent/actions/runs/36875352644) and separate server RELEASE/health verified merge `7cdbda24d7e7145f9482eb47819ec822722dc649`. A rolled-back deployed-module smoke passed without fixtures, Telegram sends or model calls. [v0.3.30](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.30) is immutable. No new schema beyond migration 022; owner live acceptance remains separate. See [journal 53](journey/53-feed-destinations.md).

## Released v0.3.29 — General input and durable destinations

[PR #138](https://github.com/akhilvuputuri/chief-agent/pull/138) adds host-owned destinations, task origins, thread-aware FIFO/fences, scoped approval cards, slow pointers and durable ordinary-work delivery. The final independent GPT-6 Astra review approved head `2724d31cc44b893981ebb8754a48e39739ac18dd` with 62 focused tests after repeated failure-case fixes. The reviewed operator rollout installed additive migration 022 at merge `015b8a99d770977ada6035c3feed4b9bbdd7226d`; separate preserved-record/health checks and [normal release](https://github.com/akhilvuputuri/chief-agent/actions/runs/36872648089) passed. [v0.3.29](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.29) labels that merge. Email was renamed Updates without deleting messages; feed-reference resolution follows in v0.3.30.

## Deployed after v0.3.28 (untagged)

- `03a1ef4`, [PR #135](https://github.com/akhilvuputuri/chief-agent/pull/135): Telegram topics, phase 1. The news bulletin and stock alerts go to their own topics, and a message typed in a topic is answered there. App-only, with no migration. Release run 36857469977 succeeded, and the gateway logged that commit from 11:48 UTC on 1 October 2026. See [journal 52](journey/52-telegram-topics.md).
- `d434bc7`, [PR #134](https://github.com/akhilvuputuri/chief-agent/pull/134): shadow decisions. Jev's would-be continuity and routing decisions are recorded next to what Chief did, without changing replies. App-only. Host health reported that commit as healthy from 10:49 UTC on 1 October 2026. See [journal 51](journey/51-shadow-decisions.md).
- `5222e33`, [PR #129](https://github.com/akhilvuputuri/chief-agent/pull/129): Chief becomes a coordinator. One generic `agent_run` tool replaces the delegate tools, typed domain agents come from the bundled `core` plugin, and subagents default to Gemini 3.8 Flash. App-only. The release verified the exact commit with startup health on 1 October 2026. See [journal 49](journey/49-coordinator-agents.md) and [coordinator and agents](agents.md).
- `ebd3d0b`, [PR #126](https://github.com/akhilvuputuri/chief-agent/pull/126): the main model is GPT-6.1 Sol. The release verified the exact commit with startup health.
- `1c0e480`, [PR #122](https://github.com/akhilvuputuri/chief-agent/pull/122): bounded context within one long task (issue #77). App-only. The automatic release verified the exact commit with startup health on 30 September 2026. See [journal 48](journey/48-bounded-turn.md).

## Released v0.3.28 — stock monitoring hours and daily news bulletin

[v0.3.28](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.28) points to `8f7f7f791377eaf39138def8418cad3b97d3338b`. It includes:

- [PR #108](https://github.com/akhilvuputuri/chief-agent/pull/108): monitoring windows in Singapore time, migration 020, installed through the reviewed operator rollout at `069c8d5`.
- [PR #109](https://github.com/akhilvuputuri/chief-agent/pull/109): a daily news bulletin from followed sites with 👍/👎 learning, migration 021, installed through the reviewed operator rollout at `8f7f7f7`.
- #107 and #110–#113, which were released earlier the same day.

Opus 5.5 independently approved the exact merged heads of #108 and #109; the review records are on those PRs. The other included PRs were reviewed in their own sessions (see their PRs). `npm run check` passed 496 application and 21 script tests. The automatic release then verified the exact commit with startup health. Separate read-only checks confirmed both migrations, the preserved watchlist, and live feed discovery from the gateway.

Limits: owner Telegram acceptance is pending for both features. No monitoring window or news site is configured yet. See journals [39](journey/39-watch-monitoring-window.md) and [42](journey/42-news-bulletin.md).

## Released v0.3.27 — Lightsail production host and private logs

Production moved to one AWS Lightsail VM in Singapore with the same Compose app and Postgres. Changes:

- [PR #94](https://github.com/akhilvuputuri/chief-agent/pull/94): sanitized `chief.ops/1` operational log lines.
- [PR #96](https://github.com/akhilvuputuri/chief-agent/pull/96): host procedure, CloudWatch publisher and reader identities, the `npm run logs:cloudwatch` reader, a release handler that passes `RELEASE_SHA` and prunes images, and the `CHIEF_DEPLOY_HOST` release target.
- [PR #98](https://github.com/akhilvuputuri/chief-agent/pull/98): reboot-safe log exporter.
- This documentation release: corrected `errors` query and post-cutover docs.

Each PR's merged head was independently approved by Opus 5.5. Cutover evidence: identical row counts and per-table content hashes after restore; the normal release deployed `ebcc9dc` and later `5988e52` to Lightsail with exact-SHA receipts; reboot recovery was verified. [v0.3.27](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.27) points to `9c7b67cfa19eec1e9d774b93986a922c41221eb5`, the merge of [PR #99](https://github.com/akhilvuputuri/chief-agent/pull/99). The normal release workflow deployed that exact commit to Lightsail with startup health and an exact-commit receipt, and the server `RELEASE` matched. Limits:

- Owner Telegram acceptance is pending.
- The Sheets `invalid_grant` defect predates the move.
- Log delivery is at least once.

See [journal 35](journey/35-lightsail-private-logs.md).

## Released v0.3.26 — Nasdaq stock listing segments

[v0.3.26](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.26) labels deployed merge `f3ab7f10bea05e436424712a03a757f8744d9c02`. [PR #95](https://github.com/akhilvuputuri/chief-agent/pull/95) accepts three US Nasdaq listing-segment MICs while retaining exact provider identity. Independent GPT-6 Astra approved exact head `1b62f05fa42b4ae787a49eef8e194dda4f80daed`; 407 application tests and 10 script tests, formatting and CI passed. The [automatic release](https://github.com/akhilvuputuri/chief-agent/actions/runs/36234286230), exact-commit receipt and separate server health inspection passed. Live provider lookup/quote and a deployed validated-dispatcher add/list check passed with transaction rollback and owner isolation; no test watch remained and no alert was sent. Actual Telegram and threshold-triggered delivery remain separate acceptance checks. No database or Compose change. See [stock journal](journey/25-stock-watchlist.md).

## Released v0.3.25 — stock inspection and guarded recovery

[v0.3.25](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.25) labels deployed merge `d96cdb70dff85343efb57baac8988462f8120601`. [PR #93](https://github.com/akhilvuputuri/chief-agent/pull/93) classifies watchlist inspection as a read while preserving the uncertain-write guard. Independent GPT-6 Astra approved exact head `7665709f32e98d0de1592e9d9070358a39637ff9`; 405 application tests and 10 script tests, formatting and CI passed. The [automatic release](https://github.com/akhilvuputuri/chief-agent/actions/runs/36233697974) and separate server health inspection passed. A separately reviewed exact-call reconciliation resolved one old local Calendar draft uncertainty after a rollback dry run; it preserved the original error/timestamp and appended evidence without replaying an action. Provider acceptance then exposed a separate Nasdaq segment defect, addressed by v0.3.26. No database or Compose change.

## Released v0.3.24 — parcel tracking and Calendar recovery

[v0.3.24](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.24) points to exact deployed commit `69274943db264770c1c26468dce941113eb91bce`. [PR #67](https://github.com/akhilvuputuri/chief-agent/pull/67) added the delivery tracker and additive migration 019; [PR #89](https://github.com/akhilvuputuri/chief-agent/pull/89) fixed blocked Calendar draft classification and reconnection guidance; [PR #90](https://github.com/akhilvuputuri/chief-agent/pull/90) made failure status guidance task-specific. Main checks passed, and the independently reviewed migration-019 operator rollout from `7b1cff9` reported the exact commit healthy. Separate checks confirmed the migration marker, Calendar account/read and owner-only environment permissions. The normal release workflow could not start because GitHub Actions reported an account payment/spending-limit block; it did not deploy this version. Live Telegram Calendar creation and real-mailbox parcel tracking remain owner acceptance checks. See [Calendar incident](journey/31-calendar-authorization-failure.md) and [delivery tracker](journey/33-delivery-tracker.md).

## Released v0.3.23 — reviewed main-model selection

[PR #82](https://github.com/akhilvuputuri/chief-agent/pull/82) introduced the bundled, versioned model policy. The initial `main: null` keeps the existing environment-derived model; this release did **not** switch to GPT-6. A future agent can select an OpenRouter model in a reviewed policy-file PR and use the ordinary automatic release without a server `.env` edit. Medium reasoning and provider price ceilings are unchanged. Independent GPT-6 Astra review approved the final head; full local and CI checks passed. The [release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/35870399160) and exact-commit receipt verified `b22b09d0abca93bc6551468d0ad50ca68551f102` healthy, and the [v0.3.23 tag](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.23) resolves to it. No database or Compose change. See [journal 32](journey/32-repo-controlled-model.md) for the skipped stale-SHA attempt and acceptance limits.

## Released v0.3.15 — scheduled independent agent routines

Historical milestone: [v0.3.15](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.15). The [standard release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/35503855161) also passed for the exact SHA below.

[PR #58](https://github.com/akhilvuputuri/chief-agent/pull/58) and [release coordination #59](https://github.com/akhilvuputuri/chief-agent/pull/59) ship owner-selected schedules, durable occurrence/task identity, latest-only catch-up, non-overlap and saved Telegram delivery results. The reviewed operator rollout applied additive migration 017 and verified deployed SHA `c1f8e7088676d4ee3d041993d5e08412e4c73a70` healthy. Astra approved that exact integrated head. Full checks passed (297 application tests + 2 script tests), as did 13 offline rollout tests. Existing record counts were preserved; no paid live routine was created. See [journal 24](journey/24-scheduled-routines.md) and [the extension contract](scheduled-routines.md).

Previous verified published milestone, checked 20 September 2026: [v0.3.14](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.14), deployed SHA `dd2be311e4cbfaecd75eca64bb0bcb730abfab76` ([release run 35502859189](https://github.com/akhilvuputuri/chief-agent/actions/runs/35502859189), app-only, no migration, reported `{"deployed": "dd2be31…", "healthy": true}`). Previous: [v0.3.12](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.12), deployed SHA `71de810f370d109f859a845de262ae694d3e552f` by the reviewed operator rollout `scripts/deploy-library.py` (migration 16, health verified, recovery clean). Previous: [v0.3.11](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.11), deployed SHA `9c71f61d3578ae5718804b56aa281ee469d38396`; [v0.3.10](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.10), deployed SHA `672021f2afcea620224fd9f7ce7ccfdc53b9ba89`. The reviewed migration 015 operator rollout and [standard release/health workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/34773911229) passed; the immutable tag resolves to that SHA. See the [engineering journal](journey/21-preparation-chain.md) for independent review, preserved-data verification and limitations. Memory/evaluation checkpoints and real-model behavioral acceptance remain separate.

Use immutable semantic-version tags for meaningful, verified shipped milestones. Keep continuous app deployment from main. Tags identify releases; they do not trigger deployment. There were no existing Git tags when this policy was prepared on 12 September 2026. Do not invent retrospective version history.

## First published baseline

[v0.1.0](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.1.0) labels already deployed commit `e6837c0ab0061d768ea752a42548c3921ca3c095`, verified by [release run 34370129968](https://github.com/akhilvuputuri/chief-agent/actions/runs/34370129968). It includes release notes and explicitly excludes unfinished memory and Python evaluation work. Creating the tag did not deploy the checkpoint.

## Version policy

- Start with v0.1.0 as the verified baseline when publishing the first release.
- From 13 September 2026, increment **only the patch** for every new versioned release, including features: v0.3.0 → v0.3.1 → v0.3.2. Do not increment minor or major without a new explicit owner decision. Existing v0.1.0/v0.2.x/v0.3.0 tags remain unchanged. Describe compatibility changes in the notes; patch numbering does not replace migration review.
- Do not tag every documentation commit or unsuccessful candidate. Do not move/reuse tags. Keep checkpoint and experiment branches untagged as production releases.
- Update package.json and package-lock.json in the PR before merging, without creating a local tag (`npm version patch --no-git-tag-version`). Check the latest integrated version first to avoid concurrent release collisions.

## Publish a verified release

Follow the a-stack `ship` skill: verify the exact deployed SHA and its successful release run, write notes, then `gh release create vX.Y.Z --target <SHA> --notes-file <notes>`. Never target the moving default-branch head while another task may be merging. A GitHub Release records a shipped milestone, not proof that production still runs that version.

In Chief, release publishing is a documented manual agent or operator step. There is no automatic tag or notes workflow. Future automation should run only after a successful deployment, with narrow contents-write permission, and keep deploy credentials separate from publication permissions.

## Notes template

Title: vX.Y.Z — concrete capability or fix

- Deployed commit and successful release workflow.
- Changed behavior and why it matters.
- Validation actually performed, including limitations of health versus behavioral checks.
- Migration requirements and rollback restrictions, if any.
- Known gaps; distinguish unfinished memory/evals from shipped features.

Use [docs/journey](journey/README.md) for the deeper engineering story; release notes should summarize shipped behavior. Never claim cost savings or quality improvements without comparable measurements.

## Other practices to adopt gradually

Use GitHub issues for bounded tasks and acceptance criteria, independent branches/draft PRs, short-lived changes, lockfiles, mocked CI, additive migrations, reproducible sanitized incidents, and current handover notes. Add main-branch protection requiring checks and blocking force pushes if the repository's plan supports enforcement. Branch protection and protected deployment environments must be verified in GitHub settings; they are not established by writing this policy.

A later improvement is pinning Actions to reviewed commit SHAs with automated dependency updates. A remote reviewed migration path is also future work. Neither is installed by this document.

## GitHub settings verification — 12 September 2026

The branch-protection API returned HTTP 403 with a requirement to upgrade to GitHub Pro or make this repository public. The environments API returned an empty list. No plan, visibility or account setting was changed. Therefore required PR checks/force-push protection and protected deployment environments are not claimed as enforced. Keep this repository private; a plan upgrade is an owner decision. The existing release workflow independently requires passing checks and current main before deployment.

## Released v0.3.9 — checkpoint steering

[PR #42](https://github.com/akhilvuputuri/chief-agent/pull/42) shipped at `9c6335be09582432d9bf7c4a475c90f9b5e9272a`, the exact target of the published v0.3.9 tag. Two independent GPT-6 Astra reviewers approved `79297e16dd218d8565c86545b7d2ef98da94d1e0`; the merged tree matches that head. The release records 230 application tests plus two scope tests, typecheck/build/format, three offline release-guard tests and eight mocked rollout scenarios.

The reviewed migration014 rollout used the released v0.3.8 baseline, preserved data and paused work, and passed exact deployment/health verification. See the [behavior and rollback guide](checkpoint-steering.md) and [dated journal closure](journey/18-checkpoint-steering.md) for the linked release and diagnostics evidence. No paid model evaluation or production conversation replay was performed. A real Telegram behavioral acceptance check remains separate from startup health and mocked tests; deferred memory/evaluation work was not released.

## Released v0.3.14 — mailbox search that returns what it found

[PR #54](https://github.com/akhilvuputuri/chief-agent/pull/54) merged at `dd2be311e4cbfaecd75eca64bb0bcb730abfab76`; [release run 35502859189](https://github.com/akhilvuputuri/chief-agent/actions/runs/35502859189) deployed it with startup health verified on 20 September 2026. `gmail_search` returns sender, recipient, subject, date, snippet and an unread flag for each of up to ten hits instead of bare identifiers, with a computed hint to narrow or widen and a five-minute cache; `gmail_thread` reads one conversation within bounded limits and degrades to a message list rather than failing on an oversized conversation; a ceiling of 40 Gmail requests per turn is enforced in the adapter, not in an instruction. Guidance was added to runtime context and to `personal-assistance` version 3, and the daily briefing no longer reads message bodies. App-only, no schema or Compose change.

Independent review requested changes on the first head and found a defect 275 passing tests could not see: the conversation reader charged its character budget only against extracted plain text, so messages with no plain-text part cost nothing and a long HTML thread returned every message, overflowing the model projection and silently dropping the untrusted-content warning. Threads are now bounded by message count, by a minimum charge per message and by capped headers, and results are trimmed until they serialise below the projection limit. A second review approved `bea824c`; its minor findings were closed in `4ad749e`, including tests for four fixes that had survived being reverted with the suite green. 287 application tests and 2 scope tests pass.

The version number skipped 0.3.13, which was published the same day for an unrelated library linking fix while this work was in review. No phone acceptance has been recorded yet; the four checks are listed in [journal 23](journey/23-gmail-search.md).

## Released v0.3.12 — linked Libby identity, phone linking and shelf

[PR #52](https://github.com/akhilvuputuri/chief-agent/pull/52) merged at `71de810f370d109f859a845de262ae694d3e552f` after independent review requested changes once (an unrecoverable uncertain link, the NLB-card requirement, remote revoke of a cloned token) and approved `e7691a9`. The automatic release refused the merge as designed; the reviewed operator rollout ran on 20 September 2026 from baseline `794da5f`, generated `LIBRARY_IDENTITY_KEY` on the server, applied only migration 016, confirmed the widened constraint, and reported the exact SHA healthy. Startup recovery reported nothing to recover. Ships `/library`, `/library link`, `/library revoke`, `/library pending`, `library_shelf` and the encrypted identity; borrow, hold and cancel arrive in Phase 3. Owner acceptance (first real link) pending. See [library](library.md) and [rollout](library-rollout.md).

## Released v0.3.11 — NLB catalogue availability

[PR #51](https://github.com/akhilvuputuri/chief-agent/pull/51) merged at `9c71f61d3578ae5718804b56aa281ee469d38396`; [release run 35489220156](https://github.com/akhilvuputuri/chief-agent/actions/runs/35489220156) deployed it with startup health verified on 20 September 2026. Independent review requested changes on the first head (binary-flagged source, lending-period lookup, unwired throttle notice) and approved `cd5417e`. Ships `library_check`/`library_availability` with the Lucky Day verdict rule, the pinned-route paced client and the CI boundary test; no schema or Compose change. Owner acceptance from the phone remains to be recorded in [journal 22](journey/22-library-assistant.md). See [library](library.md).

## Released v0.3.10 — preparation evidence chains

[PR #44](https://github.com/akhilvuputuri/chief-agent/pull/44) merged at `672021f2afcea620224fd9f7ce7ccfdc53b9ba89`, with the same tree as [Astra-approved head `b01a9226c37ea73fa0cb3140fdfb43e11fc08772`](https://github.com/akhilvuputuri/chief-agent/pull/44#issuecomment-5655091129). Validation passed 242 application tests, two Google-scope tests, typecheck/build/format, 12 offline rollout tests and three existing cloud release-guard tests. The reviewer independently ran 20 focused application tests and all 12 rollout tests. The [journal](journey/21-preparation-chain.md) preserves the initial review failure and its correction.

The migration 015 [operator rollout](preparation-rollout.md) succeeded on 14 September 2026 (Singapore time) from baseline `16cb37f28625823df1c35d41bc7f8844db4b09b2`. Separate read-only verification confirmed deployed SHA `672021f2afcea620224fd9f7ce7ccfdc53b9ba89`, healthy startup, migration 15, all three existing preparation tasks retained with empty evidence arrays, and no active runs. [Main CI](https://github.com/akhilvuputuri/chief-agent/actions/runs/34773706544) passed; the [standard release workflow](https://github.com/akhilvuputuri/chief-agent/actions/runs/34773911229) passed and the published [v0.3.10](https://github.com/akhilvuputuri/chief-agent/releases/tag/v0.3.10) tag resolves to that exact deployed SHA. No historical evidence backfill, production role reanalysis, automatic task resumption or mastery assessment is included.
