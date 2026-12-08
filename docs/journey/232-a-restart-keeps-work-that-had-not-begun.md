# 232 — Why did a release lose work that had not begun?

Work date(s): 2026-12-05. Written/revised: 2026-12-05.
Status: released 5 December 2026 in `81d7ff13` (PR 573); no release has had a task to keep yet. The count in the start-up log line, first dropped by the log's field list, is live in `e5e59664` (PR 574). A follow-up of [journal 228](228-a-command-asks-for-a-turn.md), whose review found it. Reference: [execution and recovery](../reliable-execution.md).

## User-visible problem and preceding iteration

Every release restarts the gateway. On start-up it paused every background task, whatever its state, and a paused task waits for the owner's `/continue`.

- **A task that was running** is paused for a good reason: it would resume from a checkpoint the owner has not seen.
- **A task that had not started** was paused too. A routine's occurrence, or a turn a script asked for with `chief wake`, that was queued a few seconds before a release never ran. The command that queued it had been told the turn was queued. Nobody was told it was lost.
- **Releases are frequent.** About thirty changes were merged to main on 3 and 4 December, each starting a release. Each one is a moment when queued work could be dropped.

## Evidence

- **Measured (code at `c8c24539`):** `recoverRuntime` in `src/execution.ts` set `status='paused'` and `pause_reason='restart'` for every task whose status was active, queued or running. Nothing resumes a task paused for a restart except the owner's `/continue`; the model is told so in its instructions.
- **Owner decision, 5 December 2026:** asked whether a restart should resume background work, with the suggestion "resume only tasks that had not started yet; keep ones that were mid-run paused", the owner answered "yes".
- **Not measured:** how many tasks a release has dropped this way. No routine with a command and no wake exists in production yet.

## Diagnosis and alternatives

**A task that had not started stays queued.** At a restart, a task is left queued when all of these hold:

- its status is queued;
- no background pass has run it;
- no run is attached to it.

The work worker then runs it as it would have. Every other task is paused as before, with the same reasons ("restart", or "uncertain write" when one of its calls to another service has an unknown outcome).

- **Resume everything.** Rejected: the rule that paused work waits for the owner exists so that a half-done task is not picked up from a checkpoint after a change of version. That reason still holds for work that was under way.
- **Tell the owner what was paused and leave it.** Rejected: it reports the loss without removing it, and a routine that runs every few minutes would report at every release.

**Watches are left as they were.** A watch's investigation that had not started is still paused. The watch pipeline has its own handling of that: it records the pause as a finding, and the notice to the owner says to continue or cancel the task. Until the owner does, that watch starts no new investigation, since a paused one still counts as open. So a release can still stop a watch until the owner acts. The owner's decision would cover these too; including them changes the watch pipeline's own recovery, so it is put to the owner separately, with the decision on retiring that pipeline.

**What is not changed.**

- A message the owner sent that was queued or being handled at the restart is still marked failed.
- A turn that was running is still stopped and its task paused.

## Implementation and review

- **`src/execution.ts`.** `recoverRuntime` leaves unstarted queued tasks alone and logs how many it kept (`keptQueuedTasks`).

No database, Compose or image-layout change. An ordinary release.

### Review — 2026-12-05

An independent review (Claude Opus 5.5) of head `e1f80a6e` found the code does what was decided and keeps no task that had started. It traced every way a task becomes queued: a task a conversation created or changed always has a run attached, the worker's own re-queue always has a pass, and a claimed task is "running", so each of those is paused. It requested one change, to this journal:

- **Fixed: what happens to a paused watch.** This journal first said the watch pipeline "checks again at the next due time". It does not: a paused investigation blocks that watch's later investigations until the owner continues or cancels it. The section above now says so.
- **Fixed: the number of releases** on 3 and 4 December, about thirty and not about twenty.
- **Noted:** a kept routine task holds back that routine's next occurrence as an overlap until it has run, where a paused one was superseded. A kept `chief wake` turn runs even though the command that asked for it died in the restart; its text was complete when it was queued.
- **Untested:** a never-started task re-queued by `/continue` and then kept, a real turn after the restart, and the overlap just described.

The full local check passed on `e1f80a6e`.

## Verification and outcome

`tests/routines.test.ts`: after a restart, a routine's launched occurrence and a turn a command asked for are still queued and the worker runs them. A task that had a pass, one with a run attached, one that was running, one that was active and a watch's investigation are paused with the reason "restart", and the worker does not run them.

The existing tests that pin restart behaviour pass unchanged, among them: a routine's task with an uncertain write is paused; a watch's investigation is paused and never resent; a running work task stays paused.

**Not measured:** a release that keeps a queued task in production.

### Release closure — 2026-12-05

[PR 573](https://github.com/akhilvuputuri/chief-agent/pull/573) merged as `81d7ff13` after the review approved head `f2ea7f98` and every check on that head passed. `checks` run 47504648193 and `release` run 47505071648 succeeded.

- **On the host:** the release file names `81d7ff13`, all seven containers are healthy, and the gateway logged no warning or error after it started.
- **Nothing was queued at that restart.** The log line shows only that nothing was paused (`pausedTasks` 0); the count of kept tasks was the field it dropped, so the line cannot show how many were kept. Read from the database afterwards (read-only, counts only), with the restart at 09:36:35 UTC:
  - no background task was created in the hour before it;
  - none created before it is still queued with no pass;
  - none created before it had its first run after it.
- **Found: the count was not in the log line.** The line read `"dropped":1` and had no `keptQueuedTasks`. The operational log writes only fields named in its list (`fields` in `src/ops-log.ts`), and the new field was not added to it. The behaviour is unaffected; only the count was missing.
- **Review of the correction (Claude Opus 5.5, head `caf5d8e8`):** the fix and its test are right. It found that this section first said nothing was queued on the strength of the log line alone, which cannot show it. The counts above were read after that and the sentence now rests on them.
- **Fixed, not yet released:** the field is in the list, and `tests/ops-log.test.ts` now starts a recovery with one unstarted task and asserts the line carries the count and drops nothing.

### Release closure of the correction — 2026-12-05

[PR 574](https://github.com/akhilvuputuri/chief-agent/pull/574) merged as `e5e59664` after the review approved head `2784a629` and every check on that head passed. `checks` run 47506033516 and `release` run 47506449008 succeeded.

- **On the host:** the release file names `e5e59664`, all seven containers are healthy, and the gateway logged no warning or error after it started.
- **The line is whole.** `runtime.recovered` at 09:52:50 UTC carried `keptQueuedTasks` 0 and `pausedTasks` 0, with no `dropped` field.

## Follow-up and next iteration

- **The first release with something queued.** The start-up log line `runtime.recovered` carries `keptQueuedTasks` since `e5e59664`; read it after a release once routines with commands are in use.
- **A message the owner sent just before a restart** is marked failed. Whether it should be handled after the restart is a separate question.
- **Watches.** Ask the owner whether an unstarted investigation should also stay queued.

> **Update, 8 December 2026:** the owner was asked about watches and answered that they should keep working. An unstarted investigation is now kept as well; see [journal 235](235-a-restart-keeps-a-watchs-check.md).
