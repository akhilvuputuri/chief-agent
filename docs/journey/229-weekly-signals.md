# 229 — How do we know Chief is getting better, without asking the owner?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: merged 3 December 2026 as `72040e19` (PR 567); a script, so no runtime behaviour changed. Phase 7 ("Automatic signals from production") of [the upgrade plan](../chief-computer-plan.md).

## User-visible problem and preceding iteration

Eight changes went out on 3 December (journals 222 to 228): a home, file tools, skills, and three commands that connect scripts to Chief. Each journal ends with the same line: not used in production yet. Nothing in the repository says, week by week, whether Chief does its work better or worse.

- **The owner will not rate replies.** That was decided on 29 October: quality signals must be automatic.
- **The weekly review is read by hand.** It produced no report between 21 October and 22 November (plan, section 4, Phase 7).
- **The plan names the signals:** turns that end failed or out of allocation, owner follow-ups that signal a miss, replies that push work back, and tool error codes by tool. No query computed them.

## Evidence

- **Measured (code at `afc41d41`):** the host already records what is needed. `runtime_runs` has how each turn ended and the time charged to it; `runtime_calls` has each tool call's state and error code; `conversation_inputs` has the owner's messages; a run's stored messages begin with the earlier conversation it was given and, for a turn that replied, end with its reply; `events`, `work_tasks` and `routine_occurrences` show the new commands in use.
- **Measured (production, 3 December, read-only, counts only):** the script below ran against the live database and every query returned rows. Three findings about the system:
  - **One failure leads.** A helper's report refused by validation (`agent_report`, `VALIDATION_FAILED`) is the most common call that did not succeed over the eight weeks: 42 of 114, with 7 more refused as invalid input, and present in all but one week. This is the fault [journal 216](216-helper-reports-accept-what-is-valid.md) fixed, released the same day (PR 550), so these weeks are its "before".
  - **Tool calls that did not succeed** were between 3% and 16% of a week's calls. That includes calls skipped because the owner wrote again.
  - **The machine is unused.** Shell, file tools and the three commands show zero calls, as expected on the day they shipped.
- **Not in this journal:** how many messages the owner sent and when. Those numbers are the owner's, and the script's own header says to keep its output off the repository.

## Diagnosis and alternatives

**A SQL script, like the judge's report.** `scripts/weekly-signals.sql` is eight read-only SELECTs over the last eight weeks, in Singapore weeks. It is run by hand or by the weekly review, as `scripts/judge-report.sql` is.

- **A dashboard or a stored weekly table.** Rejected for now: the numbers can be computed from what is already recorded, and a table would need a migration and a job to fill it.
- **A model reading the week's turns and scoring them.** Not this step: it costs money (decision D10), and its score would itself need checking. The counts here cost nothing and say where to look.

**What each query shows.**

| Row               | What it counts                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `turns`           | Conversation and background turns by how they ended                                                                     |
| `conversation`    | Conversation turns that failed or ran out of allocation, as a share, and the time charged to a turn                     |
| `calls`           | Tool calls, and those failed, uncertain or interrupted                                                                  |
| `failures`        | Calls that did not succeed, by tool and error code                                                                      |
| `owner`           | Owner messages that are only punctuation, or repeat the one before within ten minutes; and those the host marked failed |
| `replies`         | Final replies, of turns that replied, that say "ask again later" or that something could not be done                    |
| `machine`         | Shell and file-tool calls, and uses of `chief tool`, `chief notify`, `chief wake`, routine commands                     |
| `background_sent` | Replies of routines' and other background turns that were sent, and routine outputs sent as they are                    |

**What it prints.** Counts, tool names and error codes. No message, request, reply, argument or error wording. A tool name is what the model called, so a name it made up appears as written.

**What the numbers cannot say.**

- The `replies` phrases are a rough net. "I couldn't find a later flight" is a correct answer and still matches.
- A bare "?" is a strong signal and a rare one; most misses leave no such trace.
- `background_sent` is not "messages Chief started": it includes owner-requested work that finished in the background, and leaves out watch findings, reminders, alerts and `chief notify`.
- A message the host marked failed is not always a failed turn: it may have been set aside by a cancel, a stopped turn or a restart.
- None of this says whether an answer was right. That needs the replay suite, which waits for decision D10.

## Implementation and review

- **`scripts/weekly-signals.sql`** (new).
- **`tests/weekly-signals.test.ts`** (new). It runs every statement of the script against the migrated test database, so a schema change that breaks a query fails a test.

No runtime code changes, so nothing is released.

### Review — 2026-12-03

An independent review (Claude Opus 5.5) of head `f5899037` requested changes for one error and four comments that said more than their counts meant.

- **Fixed: a turn that never replied was given the previous turn's reply.** A run's stored messages begin with the earlier conversation. The `replies` query took the last assistant text in them, so a turn that failed before replying was counted with the reply before it, which inflates exactly the weeks worth reading. The query now looks only after the turn's last message from the owner, and leaves out a reply that was replaced before it was sent. The test seeds that earlier conversation and a failed turn.
- **Fixed: comments.** "Interrupted" also covers calls skipped for new input or a cancelled turn. The `conversation` share counts failed and out-of-allocation turns only. An input marked failed is not always a failed turn; the column is now `marked_failed`. The last row is renamed `background_sent`, since it is not the same as messages Chief started.
- **Fixed: the test could fail in the first hour of a week,** when its seeded minutes straddled two weeks.
- **Corrected by me, not from the review:** this journal first said the refused helper report was not yet diagnosed. It is the fault journal 216 fixed. It also said the failure led in every week; it leads over the eight weeks and is absent from one.
- **Left:** two attachments whose preparation failed within ten minutes would count as a repeated message. That is rare.

## Verification and outcome

- **Test.** Seeded with turns of each ending, calls of each state, the owner's messages, final replies and the new commands' records, the script returns the expected count in every row. The same test seeds marked text in every message, request, reply, argument and error, and checks that none of it is printed.
- **Production.** The script ran read-only against the live database on 3 December and every query returned.

The review of the corrected head `d0077bde` approved it. [PR 567](https://github.com/akhilvuputuri/chief-agent/pull/567) merged as `72040e19` with every check run on that head successful; `checks` run 47109361722 and `release` run 47110222697 then redeployed the same application, and the host was healthy on it.

## Follow-up and next iteration

- **Read the next weeks.** Journal 216's fix for refused helper reports went out on 3 December. The `failures` row for `agent_report` should fall; if it does not, read what is refused.
- **Run it weekly.** The weekly review is a private routine outside this repository; it should run this script and keep the trend.
- **The replay suite** for whether answers are right (decision D10).
