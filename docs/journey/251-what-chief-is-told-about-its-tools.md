# 251 — What is Chief told about its tools, and which should it hold itself?

Work dates: 23 and 24 December 2026. Written: 23 December 2026. Revised: 24 December 2026.
Status: tested; not released. No production measurement yet.

## User-visible problem and preceding iteration

A review of two weeks of real use (9 to 23 December 2026, 82 owner messages in 72 turns) found that Chief misdescribed itself, went through a helper for one-call calendar work, and neither saved what the owner told it nor scheduled what it offered. Each traces to text or lists the host gives the model.

Earlier entries this builds on: the coordinator-only split ([journal 49](49-coordinator-agents.md)), the return of Gmail to the coordinator ([journal 204](204-email-search-redesign.md)), the memory offer ([journal 117](117-open-loops-and-memory-offers.md)) and coding jobs that can show a plan ([journal 238](238-what-a-coding-job-could-not-say-or-do.md)).

## Evidence

Measured from production records of the window, by the review:

- **Self-description.** Chief said something untrue about how it works in 10 or 11 turns, depending on the reader. In `03783ebf` it said coding jobs have no plan step; the job stopped with its plan two minutes later.
- **Missing descriptions.** 27 tools were shown to the model only as "Execute NAME. Arguments are validated…", 14 of them offered to the coordinator. All three calendar tools were among them.
- **An all-day draft one day too long.** 1 of the 4 all-day drafts ever made (`6494f1c4`). Only an error message said that `end` is the last day; Google's own convention is the opposite.
- **Helpers for one call.** 10 of 17 delegations were calendar or reminder work. They took about 110 s, of which about 7 s was tool calls, and 5 of the 10 had a report refused at least once.
- **Memory.** `memory_set` had been used once ever. Corrections took about 30 to 190 hours to reach a later turn, through the nightly learner.
- **Follow-ups.** Of about 24 closing offers (counted by hand), 17 left no trace.
- **Browser.** In `2efc35ba` seven browser calls read a page whose data never appeared, with no way to look further.

## Diagnosis and alternatives

- **Descriptions.** The coding text predates journal 238 and was not changed with it. A tool missing from the table in `src/runtime.ts` fell back to a generic sentence, so nothing failed when one was added without a description.
- **Delegation.** `delegated` in `plugins/registry.json` withheld the tools, and the instructions said domain work runs in agents. This was the owner's choice of 1 October, not a safety boundary: the host makes the approval card whoever drafts, and Chief's shell could already call the same tools.
- **Memory and follow-ups.** The instructions told Chief to offer and save only after a yes, and `routine_create` began "On explicit user request".
- **Browser.** The engine has `eval` and the browser agent's tool offers it. The coordinator's list left it out, although one of its error messages told Chief to use it.

Owner decisions, 23 December 2026: give Chief the calendar and reminder tools directly, which reverses that part of the 1 October coordinator-only decision; save to memory in the turn without asking first; let Chief schedule its own follow-ups in a foreground turn.

Not taken:

- **A better calendar helper.** The time and the refused reports come from having a helper for one call.
- **A host step that saves facts or schedules offers.** The model can judge both once it is told it may.
- **Moving the saved to-dos and notes (`item_*`) too.** The decision named the calendar and reminders. They stay with the `daily` agent.
- **Fewer tools.** The owner has not decided that.

## Implementation and review

- `src/runtime.ts`: a description, written from the code behind it, for every tool that had none; the coding, routine, `web_read`, `observation_read`, browser and shell texts corrected. The generic fallback is gone. The shell and `routine_create` texts also say that what a routine, its command or `chief notify` sends is recorded in the conversation. That is true once the separate change on `fix/telegram-delivery` is released, so the two must ship together.
- `src/calendar-draft.ts`: `end` describes itself in the schema, so the calendar agent reads it too.
- `plugins/registry.json`: `calendar_draft`, `calendar_list`, `calendar_revoke`, `schedule_create`, `schedule_list`, `schedule_update` and `daily_sync` are off the `delegated` list. The approval path is untouched.
- `src/context.ts`: the instructions say the calendar and reminders are Chief's own, that an existing event cannot be edited or deleted, and that memory is saved in the turn. A tool result, email, page or document still never causes a save.
- `src/tools.ts`: the reason recorded with a saved memory no longer says the owner asked for it.
- `src/protocol.ts`, `src/browser-tool.ts`: `eval` with `js`, passed to the engine's existing command. The browser container is unchanged. The `core/browsing-and-files` skill says so, with a new content hash.
- `src/daily.ts`, `src/protocol.ts`: `schedule_list` returns the reminders still to run, paused or failed. `includeFinished` adds the sent and cancelled ones after them, latest first, to answer whether one went out. It used to return all of them oldest first. The model is shown the first 10,000 characters of a result over 12,000, so the live ones, at the end, were what would disappear. The review measured about 11,200 characters on 18 December, with 25 finished reminders and no live one.
- `src/routines.ts` is unchanged: a background run still cannot create a routine or change another one.

## Verification and outcome

Tested, with scripted models and synthetic data:

- `tests/tool-descriptions.test.ts` fails when any tool offered to the coordinator or an agent has no description.
- `tests/telegram-self-test.test.ts` has Chief draft an event itself through its real Telegram code: one card arrives, nothing is created before the tap, one event after it, and no helper runs.
- `tests/daily.test.ts` lists 60 finished reminders beside four that are not: the four come first and stay in the part the model is shown. It fails on the old query.
- The browser, agent, bridge and instruction tests cover the rest.

Measured offline with every integration on and a home, at `692ddbc6` and before the later rebase: the coordinator is offered 91 tools instead of 84, and their definitions are 85,771 characters instead of 76,558. The seven moved tools are 5,371 of those; the rest is nearly all descriptions. They sit in the cached prefix. On main at `5bd1a7ed` the total is 86,129.

Not measured: whether Chief describes itself correctly, how often it now saves or schedules, whether it saves too much, and any time saved. No live model run was made.

## Follow-up and next iteration

Measure in the weekly review after release:

- calendar and reminder `agent_run` calls (expected near zero), and turn time for those requests;
- all-day drafts followed by a corrected one;
- `memory_set` calls per week, and how often the owner undoes one, which is the sign of saving too much;
- offers that end scheduled, done or declined, against those with no trace;
- untrue statements about Chief itself.

Open:

- The `calendar` agent has no work left. It was not deleted.
