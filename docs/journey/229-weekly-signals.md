# 229 — How do we know Chief is getting better, without asking the owner?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: implemented and tested; a script, so nothing is released. Phase 7 ("Automatic signals from production") of [the upgrade plan](../chief-computer-plan.md).

## User-visible problem and preceding iteration

Eight changes went out on 3 December (journals 222 to 228): a home, file tools, skills, and three commands that connect scripts to Chief. Each journal ends with the same line: not used in production yet. Nothing in the repository says, week by week, whether Chief does its work better or worse.

- **The owner will not rate replies.** That was decided on 29 October: quality signals must be automatic.
- **The weekly review is read by hand.** It produced no report between 21 October and 22 November (plan, section 4, Phase 7).
- **The plan names the signals:** turns that end failed or out of allocation, owner follow-ups that signal a miss, replies that push work back, and tool error codes by tool. No query computed them.

## Evidence

- **Measured (code at `afc41d41`):** the host already records what is needed. `runtime_runs` has how each turn ended and the time charged to it; `runtime_calls` has each tool call's state and error code; `conversation_inputs` has the owner's messages; the stored messages of a run end with its reply; `events`, `work_tasks` and `routine_occurrences` show the new commands in use.
- **Measured (production, 3 December, read-only, counts only):** the script below ran against the live database and every query returned rows. Three findings about the system:
  - **One failure recurs every week.** A helper's report refused by validation (`agent_report`, `VALIDATION_FAILED`) is the most common failed call in each of the last eight weeks, 42 in all, with 7 more refused as invalid input.
  - **Tool calls that did not succeed** were between 3% and 16% of a week's calls.
  - **The machine is unused.** Shell, file tools and the three commands show zero calls, as expected on the day they shipped.
- **Not in this journal:** how many messages the owner sent and when. Those numbers are the owner's, and the script's own header says to keep its output off the repository.

## Diagnosis and alternatives

**A SQL script, like the judge's report.** `scripts/weekly-signals.sql` is eight read-only SELECTs over the last eight weeks, in Singapore weeks. It is run by hand or by the weekly review, as `scripts/judge-report.sql` is.

- **A dashboard or a stored weekly table.** Rejected for now: the numbers can be computed from what is already recorded, and a table would need a migration and a job to fill it.
- **A model reading the week's turns and scoring them.** Not this step: it costs money (decision D10), and its score would itself need checking. The counts here cost nothing and say where to look.

**What each query shows.**

| Row            | What it counts                                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------- |
| `turns`        | Conversation and background turns by how they ended                                                 |
| `conversation` | Conversation turns that failed or ran out of allocation, as a share, and the time charged to a turn |
| `calls`        | Tool calls, and those failed, uncertain or interrupted                                              |
| `failures`     | Calls that did not succeed, by tool and error code                                                  |
| `owner`        | Owner messages that are only punctuation, or repeat the one before within ten minutes               |
| `replies`      | Final replies that say "ask again later" or that something could not be done                        |
| `machine`      | Shell and file-tool calls, and uses of `chief tool`, `chief notify`, `chief wake`, routine commands |
| `unprompted`   | Messages Chief started itself                                                                       |

**What it prints.** Counts, tool names and error codes. No message, request, reply, argument or error wording. A tool name is what the model called, so a name it made up appears as written.

**What the numbers cannot say.**

- The `replies` phrases are a rough net. "I couldn't find a later flight" is a correct answer and still matches.
- A bare "?" is a strong signal and a rare one; most misses leave no such trace.
- None of this says whether an answer was right. That needs the replay suite, which waits for decision D10.

## Implementation and review

- **`scripts/weekly-signals.sql`** (new).
- **`tests/weekly-signals.test.ts`** (new). It runs every statement of the script against the migrated test database, so a schema change that breaks a query fails a test.

No runtime code changes, so nothing is released.

## Verification and outcome

- **Test.** Seeded with turns of each ending, calls of each state, the owner's messages, final replies and the new commands' records, the script returns the expected count in every row. The same test seeds marked text in every message, request, reply, argument and error, and checks that none of it is printed.
- **Production.** The script ran read-only against the live database on 3 December and every query returned.

## Follow-up and next iteration

- **The helper report that validation refuses**, the most common failed call every week: find what is refused and why.
- **Run it weekly.** The weekly review is a private routine outside this repository; it should run this script and keep the trend.
- **The replay suite** for whether answers are right (decision D10).
