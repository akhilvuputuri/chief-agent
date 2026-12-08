# 235 — Why did a release stop a watch until the owner acted?

Work date(s): 2026-12-08. Written/revised: 2026-12-08.
Status: released 8 December 2026 in `797064a2` (PR 580); no release has had a watch's investigation to keep yet. A follow-up of [journal 232](232-a-restart-keeps-work-that-had-not-begun.md), which left it for the owner. Reference: [execution and recovery](../reliable-execution.md), [responsibilities](../responsibilities.md).

## User-visible problem and preceding iteration

A watch is something the owner asked Chief to keep an eye on. When its source shows a change, the watch queues an investigation: a background turn that reads the change and decides whether to tell the owner.

[Journal 232](232-a-restart-keeps-work-that-had-not-begun.md) made a restart keep background work that had not started. It left one kind out: a watch's investigation was still paused, started or not.

- **A paused investigation stops its watch.** The watch starts no new investigation while one is open, and a paused one counts as open.
- **Only the owner could restart it.** The watch told the owner to continue or cancel the task. Until then it started no new investigation: its source checks went on and collected changes, but nothing was investigated or reported.
- **Releases are frequent,** so a watch could be stopped by any of them.

## Evidence

- **Measured (code at `ed58a1ab`):** `recoverRuntime` in `src/execution.ts` excluded tasks whose `delivery_context.source` is `responsibility` from the tasks it keeps. `launch` in `src/responsibility-worker.ts` starts an investigation only when none of that watch's has a task outside done or cancelled.
- **Owner decision, 8 December 2026:** asked whether a watch should carry on by itself after an update, as other background work now does, the owner answered "yes watches keep working".
- **Not measured:** how often a release has stopped a watch this way.

## Diagnosis and alternatives

**An investigation that had not started stays queued**, under the same rule as other background work: its status is queued, no background pass has run it, and no run is attached to it. The work worker then runs it as it would have, and the watch goes on.

**An investigation that was under way is still paused.** It would resume from a checkpoint the owner has not seen, which is the reason the pause exists. The watch records that pause and tells the owner to continue or cancel, as before. So a release can still stop a watch, but only when it lands while an investigation is running.

- **Resume investigations that were under way too.** Not done: the owner was asked about checks that had not started, and the rule that half-done work waits for the owner is unchanged for every other kind of task.

## Implementation and review

- **`src/execution.ts`.** The exclusion of watch investigations is removed from the rule for kept tasks. Nothing else changes.

No database, Compose or image-layout change. An ordinary release.

### Review — 2026-12-08

An independent review (Claude Opus 5.5) of head `558980bd` traced a kept investigation after the restart and approved:

- **Enough and safe.** The work worker claims it, the run is authorized against the watch's status, revision and expiry as any investigation is, and the watch captures the result. No start-up step assumes every open investigation is paused. The candidates were attached and the daily caps counted when it was launched, so neither is counted twice or lost.
- **"Not started" holds.** Before the worker claims it, launching only inserts rows; no model or tool call has happened.
- **Fixed: one sentence overstated the old behaviour.** This journal first said a watch with a paused investigation "checked nothing". Its source checks kept running; what stopped was any new investigation. The sentence above now says so.
- **Not tested end to end:** a kept investigation run through the real turn and then captured. The tests use a stand-in for the turn; it is the path every investigation takes.

The full local check passed on `558980bd`.

## Verification and outcome

- `tests/responsibilities.test.ts`: after a restart, an investigation that was launched and not begun is still queued with no pause reason, and the watch records no "paused" finding. One whose pass had begun is paused, as the earlier test showed.
- `tests/routines.test.ts`: a kept watch investigation is run by the worker with the kept routine occurrence and the kept `chief wake` turn; tasks under way are paused.

**Not measured:** a release that keeps a watch's investigation in production.

### Release closure — 2026-12-08

[PR 580](https://github.com/akhilvuputuri/chief-agent/pull/580) merged as `797064a2` after the review approved head `803e5584` and every check on that head passed. `checks` run 47978396095 and `release` run 47979034787 succeeded.

- **On the host:** the release file names `797064a2`, all seven containers are healthy, and the gateway logged no warning or error after it started.
- **Nothing was queued at that restart:** `runtime.recovered` carried `keptQueuedTasks` 0 and `pausedTasks` 0.

## Follow-up and next iteration

- **The first release with an investigation queued.** `runtime.recovered` counts it in `keptQueuedTasks`.
- **An investigation under way at a release** still waits for the owner. Whether it should is a separate question, and the same one as for every other task that was running.
