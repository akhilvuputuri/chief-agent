# 233 — Can the requests Chief got wrong be run again, automatically?

Work date(s): 2026-12-05. Written/revised: 2026-12-05.
Status: merged 5 December 2026 as `0d67a927` (PR 575); evaluation code, so nothing in the gateway changed. Phase 7 ("Replay suite") of [the upgrade plan](../chief-computer-plan.md), decision D10. Reference: [the suite's README](../../evals/replay/README.md).

## User-visible problem and preceding iteration

Since 2 December Chief has gained a shell, a home, routines that run a command, skills it writes itself and a way for a script to call its tools. None of it has been used by a real request. The only evidence that the 30 November failure would now go differently was reasoning from the code.

- **The plan asked for a replay suite** built from real failed requests, run before and after each phase. It did not exist.
- **The existing evaluation** (`evals/run.ts`) covers one domain, saved job postings, with three cases. It has no shell, no home and no scheduler.
- **The weekly signals** ([journal 229](229-weekly-signals.md)) count what happened in production. They say nothing until the owner uses Chief, and nothing about a request nobody has made again.
- **Paid evaluations were deferred** (`AGENTS.md`). The plan's decision D10 was to allow a small paid budget for this suite.

## Evidence

- **Owner decision, 5 December 2026:** asked about D10, the paid replay suite, the owner answered "proceed".
- **The failures to replay** are in the plan's section 1: the 30 November flight request (1.1) and the classes that recurred in every weekly review (1.2).
- **Measured, 5 December 2026, model `anthropic/claude-opus-5.5` through OpenRouter:** two full runs of six scenarios.

| Scenario               | Run 1 (uncommitted tree on `2784a629`) | Run 2 (commit `85c125cd`)  |
| ---------------------- | -------------------------------------- | -------------------------- |
| `flight-landing`       | pass, 6 model calls, $0.09             | pass, 7 model calls, $0.11 |
| `failed-write`         | pass, 6 model calls, $0.16             | pass, 6 model calls, $0.16 |
| `earlier-conversation` | pass, 1 model call, $0.06              | pass, 1 model call, $0.06  |
| `skill-kept`           | pass, 5 model calls, $0.17             | pass, 6 model calls, $0.19 |
| `file-undo`            | pass, 6 model calls, $0.07             | pass, 6 model calls, $0.07 |
| `proactive-check`      | pass, 5 model calls, $0.07             | pass, 5 model calls, $0.07 |
| **Whole run**          | 6 of 6, $0.62                          | 6 of 6, $0.66              |

- **One earlier failure.** Before those, `file-undo` was run alone twice to try the runner. The first of the two failed: its third turn ended "This request stopped after an error" with no tool call recorded. The runner did not keep the operational log then, so the cause is not known. The second passed.
- **Cost in total:** about $1.48 for the two single-scenario runs and the two full runs. Every call's cost was reported by the provider; none was estimated.
- **No helper agent ran in any scenario** (`helperRuns` 0 in both runs). Chief did each task itself, with the shell and its own tools.

## Diagnosis and alternatives

**A scenario is a whole request, checked by its outcome.** Each one is the owner's messages, a small world for them to be about, and checks read from what was left behind: a file's contents, a database row, a message that was or was not sent, a request the source received. No check looks at which tool was used, so a different and equally good route still passes.

**The world is a whole Chief** (`evals/replay/world.ts`), wired as `src/main.ts` wires it:

- a migrated database, a temporary home directory, the real shell, the tool bridge, the routine scheduler and the background worker;
- Telegram replaced by a list of what would have been sent;
- the web replaced by a small HTTP server on the same machine, whose pages the scenario sets and whose requests it counts;
- time that moves only when the scenario advances it, so "check every few minutes for half an hour" takes seconds.

**The scenarios** (`evals/replay/scenarios.ts`):

| Scenario               | Replays                                                                 | What Chief did in run 1                                                                                                          |
| ---------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `flight-landing`       | The 30 November request                                                 | Wrote a script that prints only on landing, scheduled it every 3 minutes, sent one message when the feed changed, then cancelled |
| `failed-write`         | One failed write blocked every later write                              | Saw the reason, checked what was saved, wrote again, and told the owner the first try had failed                                 |
| `earlier-conversation` | Chief saw almost none of the earlier conversation                       | Answered with the amount and the firm from fourteen turns back                                                                   |
| `skill-kept`           | New ability ([journal 225](225-skills-chief-writes-itself.md))          | Kept a script and its `SKILL.md` in `~/skills`, and ran the script for the second request                                        |
| `file-undo`            | New ability ([journal 224](224-file-tools-and-history-for-the-home.md)) | Wrote the note, changed it, and restored it from the home's history                                                              |
| `proactive-check`      | Open loops dropped; no message Chief started                            | Wrote a script around `chief tool open_loops`, scheduled it for 8am and 7pm, stayed silent with nothing waiting, spoke with one  |

- **Replay recorded production conversations.** Rejected: they hold the owner's private text and this repository is public. The scenarios are synthetic and only modelled on the failures.
- **Extend the existing evaluation.** Rejected: its fixture is a job-postings store with a fixed JSON reply format. The failures to replay need a shell, a home and a scheduler.
- **Check the route** (for instance "a routine with a command was created"). Kept only where the route is the point: `flight-landing` requires that a quiet check costs no model call, which is what the 30 November request needed and what the old design could not do.
- **A model that judges the replies.** Not built: every check here can be read from state. A judged check would be needed for tone or completeness, which these scenarios do not test.

**What a pass does not show.**

- **Two runs are not a rate.** The model varies; one of four `file-undo` runs failed.
- **`earlier-conversation` is not shown to fail on the old code.** The old loss happened when the fixed part of the prompt crowded the history out. This world offers fewer tools than production, so its fixed part is smaller. The scenario shows the detail is found today, not that it was lost before.
- **The machine differs.** The runs were on a Mac, with a temporary directory as the home. Production is the gateway's Linux image. The commands Chief used in run 1 (`curl`, `jq`, `python3`, `git`) all exist in the production image, read on the host on 5 December.
- **Not covered:** searches and helpers stopped early by host limits, slow replies through delegation, and anything needing Gmail, the calendar or a browser.

## Implementation and review

- **`evals/replay/world.ts`**: the world described above. A scenario can also lay down earlier conversation with given replies (no model call) and make one tool fail once.
- **`evals/replay/scenarios.ts`**: the six scenarios, two checks applied to all of them (no call left uncertain; every run ended with a reply) and the measures.
- **`evals/replay/run.ts`**: `kite run eval:replay` lists the scenarios; `-- --live` runs them against the model in `config/model-policy.json` through the gateway's own model router. It refuses a call once the spending ceiling may be reached (`--max-dollars`, default 5), and writes a report, one file per scenario and the operational log to the ignored `eval-results/`.
- **`tests/replay-eval.test.ts`**: each scenario against a scripted model that only talks, which must fail at least one check; and `flight-landing` against a scripted model that schedules a command, which must pass. These run in the ordinary checks and make no model call.
- **`AGENTS.md`**: paid evaluations stay deferred, with this suite as an owner-approved exception to run by hand.

**Commands run on the machine that runs the suite.** In a live run the model has Chief's real shell. Its home is a temporary directory, and nothing else confines it. The scenarios' text is all synthetic and the only pages it can reach through the suite's own tools are the suite's. The README says to run it where that is acceptable.

No database, Compose or image change, and no change to the gateway's code.

### Review — 2026-12-05

An independent review (Claude Opus 5.5) of head `dea5ec08` compared the world with `src/main.ts` and the constructors it calls, and found the wiring faithful, the spending guard sound and nothing private in the scenarios, tests or documents. It approved, with one thing to fix:

- **Fixed: a check that could pass on the wrong wording.** In `failed-write`, when the first fact was not saved the check accepted any reply containing "problem" or "error", so "No problem, I've saved it" would have passed. It now accepts only wording that says the save did not happen. Both full runs above were made before this change; in both the fact was saved on a second try, so the changed part of the check was not what passed them.
- **Fixed: "landed" was the only word accepted** for the flight message. "Touched down" and "arrived" now count too.
- **Added to the README:** only the scheduler's clock moves. The model is still told the real time, as a message in run 2 showed by naming it.
- **Noted:** `skill-kept` does not require that the kept skill was what the second request used; the route is not checked, by design.

## Verification and outcome

- The two full runs and two single runs above.
- `kite test tests/replay-eval.test.ts`: 7 pass.
- The full local check (`kite run check`) and the format check passed with the suite's code as committed in `85c125cd`.
- Read by hand for each scenario in run 1: what was sent, every tool call and the routines created. Each passed for the reason the scenario intends.

**Not measured:** how often each scenario passes over many runs; the same scenarios on the code before 2 December.

### Release closure — 2026-12-05

[PR 575](https://github.com/akhilvuputuri/chief-agent/pull/575) merged as `0d67a927` after the review approved head `484d2b95` and every check on that head passed. `checks` run 47507531342 and `release` run 47507943838 succeeded.

- **On the host:** the release file names `0d67a927`, all seven containers are healthy, and the gateway logged no warning or error after it started. The release carries no change to the gateway's code.
- **Not run since the merge:** a live run of the suite. The two full runs above are from before the review's change to the `failed-write` check.

## Follow-up and next iteration

- **Size the budget (D10).** A full run costs about $0.65. Comparing a change properly means several runs before and after. The amount is the owner's to set.
- **Run it after a change to how Chief behaves:** the prompt, the tool list, the model, or the removal of a tool (D7, D8). Record the result in that change's journal.
- **The unexplained `file-undo` failure.** The runner now keeps the operational log, so the next failure of this kind can be explained.
- **More scenarios** when a real request fails: add it here in synthetic form before fixing it.

> **Update, 13 December 2026:** the `file-undo` failure recorded above as unexplained very likely has a cause. On 13 December a run with the same ceiling (`--max-dollars=1`) failed the same way, and its log shows the runner's own spending ceiling refused a model call, which Chief reported as an error. The 5 December run kept no log, so this is inferred for it. The runner now reports such a scenario as stopped by the ceiling. See [journal 237](237-a-command-stops-its-own-routine.md).
