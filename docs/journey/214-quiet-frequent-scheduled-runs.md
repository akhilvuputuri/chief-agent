# 214 — What stops "check every few minutes and tell me when it changes"?

Work date(s): 2026-12-02 to 2026-12-03. Written/revised: 2026-12-03.
Status: released 3 December 2026 in `5b34e14b`, the merge after its own (`59e72659`, PR 541); no routine has used it in production yet. Phase 2 of [the upgrade plan](../chief-computer-plan.md), the part that needs no database change. Design: [scheduled routines](../scheduled-routines.md), update of 3 December.

## User-visible problem and preceding iteration

[Journal 213](213-chief-gets-a-shell.md) gave Chief a shell, so a run can now read a public endpoint with `curl`. The request that started this work, on 30 November, was to be told when a flight landed. With the shell alone that request still could not be met by a routine:

- A routine could not run more often than once an hour.
- Every run sent its reply. A check that found nothing still produced a message.
- A run could not stop its own routine, so a check that had found its answer kept running.
- One run that paused or failed stopped every later run of the same routine.
- Background turns ran one at a time, so one long task held every scheduled run behind it.

## Evidence

- **Measured (code at `baa8f5e2`):**
  - `src/schedule.ts` refused an interval under 60 minutes and any cron expression without one fixed minute.
  - `src/routines.ts` counted any earlier task that was not `done` or `cancelled` as an overlap, and refused every routine change from a background run.
  - `src/work-worker.ts` held one `busy` flag for the whole gateway.
  - `docs/scheduled-routines.md` said: do not promise "notify only if changed" until a silent result exists.
- **Measured (production, 30 November):** the owner's request used `every 15m` and was refused ([journal 209](209-failed-writes-reach-the-model.md)).
- **Not measured:** how many background turns the 2 GB host carries at once. Each is mostly waiting on the model; a shell command inside one can use real memory.

## Diagnosis and alternatives

Each of the five is a rule the host added, not something the model could not do. The hourly minimum dates from when every scheduled run was a paid research pass and there was no cheap way to check anything.

- **Keep the hourly minimum and add a separate "poller".** Rejected: it is a second scheduler for the same job, and the minimum protects nothing once a run can be quiet.
- **A new stop reason for "nothing to report".** Rejected for this step: the stop reason is read in a dozen places that decide task state. A flag on `finish_turn` that the host honours only for a routine's run changes one decision, whether to save a reply for sending.
- **Let a background run change any routine.** Not needed: the case is a run stopping or slowing itself. Other changes still need the owner's request in conversation.
- **Scheduled commands that run without a model turn** (plan item 2.3). Still wanted, because a frequent check should cost nothing. It needs new columns, so it goes with the persistent home in the one operator rollout. Until then a frequent check is a short model turn per run.

## Implementation and review

- **No hourly minimum** (`src/schedule.ts`). Any interval of a minute or more, and any five-field cron expression. A minute is the floor because the schedulers look for due work every 15 seconds, and it is the finest step cron has. This applies to routines, reminders and watch schedules alike, since they share the parser.
- **A quiet finish** (`src/answer.ts`, `src/agent.ts`, `src/routines.ts`). `finish_turn` takes `silent`. The host honours it only when the run is a routine's occurrence, ended with an answer, and has no approval waiting for the owner. Then nothing is saved for sending and the task is done (a run that recorded plan steps is left paused, as a delivered one is). In a conversation, and in other background work, the flag changes nothing. The run's context tells it so, in the line that used to say only that its reply arrives in the chat.
- **A routine's run may change its own routine** (`src/routines.ts`). It can change its instruction, name or schedule, pause it or cancel it. It cannot create a routine or change another one.
- **Chief has the routine tools itself** (`plugins/registry.json`). They were delegated to the daily agent, so the coordinator could neither write a routine's instruction directly nor, in a routine's run, stop that routine without a delegation. The daily agent keeps them.
- **No activity shown for a routine's run** (`src/main.ts`). No typing indicator and no narration on the way: the run sends its reply or nothing.
- **A failed run no longer blocks the routine** (`src/routines.ts`). An occurrence overlaps an earlier run that is queued, running or waiting for the owner (an approval, an answer, an uncertain write). Any other paused run (failed, out of allocation, cut off by a restart) is cancelled as the next one launches.
- **A routine that keeps failing says so once** (`src/routines.ts`). The host's notice for a run it stopped is left unsent only when the owner has already been sent one for the same reason and no run of the routine has replied since. A cancelled run is always acknowledged.
- **Three background turns at once** (`src/work-worker.ts`), in place of one.
- **How a run knows it belongs to a routine.** The scheduler records the routine's ID on the task it creates (`delivery_context.routineId`), the same field a watch uses to mark its tasks. A task queued before this release has no such mark and behaves as before.
- **Descriptions** (`src/runtime.ts`, `src/context.ts`, `plugins/core/agents/daily.md`): `routine_create` says a run is a new turn with the shell and none of the conversation, and that a check should say in its instruction what is worth telling the owner and when to cancel itself.

Tests: `tests/routines.test.ts` (schedules under an hour; a paused run not blocking; a quiet run finishing its task and sending nothing; the flag ignored for other background work; a run changing its own routine and no other; turns running together up to the limit; and, through the real `Assistant`, a routine's run that is told it may stay quiet, cancels its own routine and sends nothing, while the same flag in a conversation changes nothing). `tests/uncertain-cli.test.ts`, `tests/custom-runtime.test.ts` and `tests/responsibilities.test.ts` asserted the hourly minimum and now assert the new rule; the watch schedule that failed on 30 November is accepted.

Review (3 December, Claude Opus 5.5, head `c26d757b`): approved, with three should-fix items. All were real and are fixed.

- **A new way to end the gateway.** `WorkWorker.tick` rethrew a failed claim without waiting for the passes it had already started. A pass that then rejected, which happens in the same database outage, was an unhandled rejection, and `src/process-guard.ts` exits on one. The tick now settles its passes first.
- **The run was told to use a tool it did not have.** The routine tools were delegated to the daily agent, so "cancel it with `routine_update`" only worked if the model thought to delegate. The test called the tool directly and missed it. The coordinator now has the four routine tools, and a test checks its tool list.
- **Consequences of the overlap change that the notes did not state.**
  - The first version let every paused run through. A routine that failed on each run would then have messaged the owner on every slot and left a paused task each time, which makes a bare `/continue` ambiguous. Hence the two rules above: a run waiting for the owner still holds the routine, a failed run is cancelled by its successor, and a repeated failure is reported once.
  - The notes said a watch investigates on every scheduled occurrence. It does not: `src/responsibility-worker.ts` starts at most 6 investigations a watch a day and 25 an owner. A watch on a 15-minute schedule is accepted now and stops investigating after its sixth run of the day. The `responsibility_create` description now says so and points to a routine for frequent checks.
- **Nits taken:** the notes now say a run may change its routine's instruction and name too, and that a quiet run with recorded plan steps is left paused.
- **Noted, not changed:** a watch on a one-minute schedule stores a candidate row per slot, and nothing prunes them yet.

Second round (head `407af6ab`): changes requested, for one defect in the new repeated-failure rule. It judged "already told" by how the previous run had ended. A run cut off by a restart, or one that threw, also ends as failed and tells the owner nothing, so a routine that then really failed would have stayed silent on every slot. The rule now reads what was saved for sending. Noted, not changed: if the next occurrence launches in the moment between a run finishing and its reply being saved, that run's task is recorded as cancelled instead of done; the reply is still sent.

The corrected head was reviewed again; see the release closure.

## Verification and outcome

- **Tested:** see the release closure once recorded.
- **Not measured:** a real routine in production that polls an endpoint and stays quiet; what a quiet run costs in model tokens; three background turns at once on the host.
- **Known limits of this step:**
  - A frequent check is still a model turn per run.
  - A quiet run leaves no line in `routine_history`: the occurrence shows a finished task with no delivery, and its one-line reply is in the run's stored messages. Both change with the database step.
  - A watch (responsibility) investigates at most six times a day, so a short watch schedule stops being acted on after the sixth; a frequent check belongs in a routine. The watch pipeline's own limits are a later phase.

### Merged, not yet released — 2026-12-03

[PR 541](https://github.com/akhilvuputuri/chief-agent/pull/541) merged as `59e72659`. An independent review (Claude Opus 5.5) approved head `c26d757b` with three should-fix items, requested changes on `407af6ab`, and approved head `21e83417`. All 12 PR checks passed on that head.

The merge was not released:

- On main, `checks` run 46929641682 failed in one job, "publish gateway image", at its registry login (`ghcr.io` answered with an empty reply). Every test job passed. With the workflow failed, the `release` run was skipped, as designed.
- A re-run of the failed job was requested about fifteen minutes later. GitHub accepted it and never started it: more than six hours later the run still read "queued" with no jobs, and GitHub refused both to cancel it ("completed") and to re-run it ("already running").
- Measured on the host over SSH at that point: `RELEASE_SHA` is still `baa8f5e2` and the gateway is healthy.

No release guard was bypassed. The commit is released by the next merge to main, whose own `checks` run publishes an image for the new head. That merge is the change that adds this note. The closure, with the host's state, is recorded with the next change.

### Release closure — 2026-12-03

[PR 544](https://github.com/akhilvuputuri/chief-agent/pull/544), the note above, merged as `5b34e14b` after an independent review (Claude Opus 5.5) approved head `ad043183`. On main, `checks` run 47000236100 and `release` run 47000910697 succeeded, which released this change with it.

Measured on the host over SSH just after: `RELEASE_SHA` is `5b34e14b`, the gateway is healthy, and it logged no warning or error in its first twenty minutes. No routine ran in that window.

Two corrections to the note above, from that review: of the 12 checks on head `21e83417`, 11 passed and the image job was skipped, as it is on every pull request. And if GitHub ever starts the stuck re-run of run 46929641682, its release step will fail at "verify current main" and comment "not verified" on PR 541; that is expected and is not a new incident.

## Follow-up and next iteration

- After release: ask Chief for a real check every few minutes against a public endpoint, and read its runs.
- The database step, with the persistent home: scheduled commands with no model turn, a stored note for a quiet run, and pruning of old occurrence rows.
