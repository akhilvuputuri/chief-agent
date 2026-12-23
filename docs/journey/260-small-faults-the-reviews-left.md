# 260 — Which small faults did the reviews of the December fixes leave?

Work date(s): 2026-12-24. Written/revised: 2026-12-24.
Status: tested; not yet reviewed, merged or released. No migration and no Compose change, so an ordinary release can deploy it.

> **Update, 24 December 2026 ([release closure](#release-closure--24-december-2026)):** reviewed, merged and released on 23 December (UTC) in `66013b22` (PR 619). Nothing about it is measured in production yet.

## User-visible problem and preceding iteration

The independent reviews of journals 251 to 258 recorded small faults that did not block those changes. This entry closes six of them.

## Evidence, cause and change

- **A test that failed at random** (`tests/calendar-approval.test.ts`, the test that a draft carries its deadline).
  - **Measured:** run alone 40 times, the file had a failed first attempt in 7 runs, always in this test. The test runner repeats a failed file in its own process, so only 1 of the 40 runs ended in failure. After the change: 0 of 40, with no failed first attempt.
  - **Cause:** the test expects drafts newest first, but makes them back to back. PGlite's clock has millisecond steps, so two could share a `created_at`. The IDs are random, so nothing in a row says which of the two came first.
  - **Change:** the test gives its cards different times. The query, `recentCalendarApprovals`, also ordered by time alone, so tied cards could change places between reads. It now breaks a tie by ID. That makes the order stable, not chronological. PostgreSQL's clock has microsecond steps, so a tie in production is unlikely; none has been observed.
- **`/status` in Telegram did not show a blocked watch.** The notice that an investigation paused sends the owner there.
  - **Cause (read in the code):** the review found a watch summary in `src/telegram.ts` that printed a blocked watch as active. That summary could never run. An earlier handler answers `/status` and returns; it lists tasks and says nothing of watches.
  - **Change:** the handler that runs now adds the blocked watches, the task that blocks each and what the owner can do. The unreachable branch is removed.
- **The `open_loops` description said "whatever its age".** A question the owner has written after is listed for 3 days only. The sentence now says so.
- **A helper's report was refused with a false reason.** A quote with a wrong `sourceId`, found only in a `public_browser` result, was refused as "not in the result of any other call". The message now says where the quote is and that it needs the `sourceId` that read returned. What is accepted has not changed.
- **A test name described removed behaviour.** `tests/history.test.ts` said the history window "moves by a block"; journal 253 removed that alignment.
- **Some paused tasks were in no `open_loops` list.** Every task belonging to a watch was left out of `pausedTasks`, on the ground that `blockedWatches` shows it. That list holds only active watches and one task for each. A paused task of a cancelled, finished or paused watch, or a second paused task of an active one, was missing. Now only a task actually shown with its watch is left out. `/continue` refuses a task whose watch is inactive or was revised, so its `awaiting` says that and names `work_cancel`.

## Alternatives not taken

- **Fix the random test by the tie-break alone.** It would still fail: ordering by a random ID does not put the newer draft first.
- **Bring the full watch summary back to `/status`.** The owner has not seen it and has not asked for it. `responsibility_list` and the Mini App have it.

## Verification and outcome

- **Tested** (PGlite, invented content): new or extended cases in `tests/agents.test.ts`, `tests/calendar-approval.test.ts`, `tests/open-loops.test.ts` and `tests/responsibilities.test.ts`. With the source changes reverted, each of the four fails.
- **Not measured:** any of this in production.

### Release closure — 24 December 2026

- **Merge.** [PR 619](https://github.com/akhilvuputuri/chief-agent/pull/619) was merged as `66013b22`. An ordinary release: no database or Compose change.
- **Review.** Independent review (a Claude Opus subagent that did not write the change, reading by SHA and running no tests) gave APPROVE on the merged head `76847acc`, with no blocking finding.
- **Release.** Run 51396959405 deployed `66013b22`; it finished at 17:41 UTC on 23 December.
- **Host.** Reported by the operator session, which read the host at about 17:55 UTC on 23 December: the release identifier was `66013b22`, the gateway was healthy, and there were no error-level log lines in the first minute.
- **Not yet measured.** A blocked watch in a real `/status`, and an `open_loops` call that lists one of the tasks missing before. To check later: the second point in [follow-up](#follow-up-and-next-iteration).
- **Known, not built** (from the review):
  - The `blockedWatches` case below is easier to reach than it says. Confirming a revision while an investigation is queued or running pauses that task, which then blocks the revised watch. `/continue` is refused; cancelling works.
  - `/status` says "continue or cancel" for a task paused on an uncertain write, which `/continue` refuses.
  - The case of a second paused task of an active watch has no test.

## Follow-up and next iteration

- `blockedWatches` does not compare revisions. If a watch was revised after its task paused, the watch is shown as blocked by that task, and `/continue` refuses the task; cancelling it clears the block. Found by reading the code; not seen in use.
- After release, the first paused investigation should appear in `/status` with its watch.
