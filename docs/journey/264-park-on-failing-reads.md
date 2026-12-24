# 264 — Why did a PR waiting for the owner's tap stop on its first failed read?

Work date(s): 2026-12-24. Written/revised: 2026-12-24.
Status: tested; not yet reviewed, merged or released. No migration and no Compose change, so an ordinary release can deploy it.

## User-visible problem

A coding job reached the owner's Merge card at 18:15 UTC on 23 December (PR 620). The owner did not tap it overnight. At 13:34 UTC on 24 December the job moved to `manual_review` with the summary "GitHub evidence is incomplete, untrusted or outside supported bounds; explicit inspection is required." From then on it no longer picked up owner feedback on the PR until someone resumed it by hand.

## Evidence

- **Read from production** (by the lead session on 24 December, not re-read for this entry): the job's stage was `awaiting_merge_approval` and its automation record had `waitingSince` 18:15:17 UTC on 23 December. The move to `manual_review` was at 13:34:19 UTC on 24 December. Nothing changed on the PR, on main or in releases at that time.
- **Not known:** which error was thrown at 13:34. The `catch` in `CodingAutomation.tick` (`src/coding/automation.ts`) logged nothing, so the host journal has no line for it.

## Cause (read in the code)

The `catch` parked the job when the error matched `bound|identity|untrusted`, or when `waitingSince` was more than an hour old. `waitingSince` is when the current wait began: for CI, or for the owner's tap. It is not when reads began to fail. A job waiting at the Merge card keeps the `waitingSince` from when the card was first offered, because that path does not write the record. So, once a job had waited more than an hour for the owner, the first thrown error of any kind parked it.

That this is what happened at 13:34 matches the timeline, but it is inferred from the code. Which error it was is unproven. `coding_resume` already had to reset `waitingSince` for the same reason ("so an old stop time does not re-park the job on its first check").

## Change

- **The hour counts failures, not waiting.** The automation record has a new optional field, `failing`: `since`, when the current run of failed ticks began, and `error`, the latest error's name and message. A failed tick that does not park writes it to the record, in the same statement as the summary, only while the tick still holds the job's lease. The first failure sets `since`; later ones keep it. A tick that finishes without an error removes the field, so the next failure starts a new hour. The job parks when `since` is more than an hour old.
- **The trust stop is unchanged.** An error matching `bound|identity|untrusted` still parks at once. A `MergeRefused` still parks, and an error in the `merging` stage still changes nothing.
- **Resuming clears it.** `coding_resume` and an owner fix request on a parked PR remove `failing` when they reset `waitingSince`, so an old run of failures does not re-park the job on its first check.
- **The error is recorded.** Every error the `catch` handles, apart from a stage another writer changed, writes one ops line, `coding.automation_failed`, with the job id (`ref`), the stage (`phase`), whether the job was parked (`parked`, a new allowlisted field) and the existing `errorFields`: the error's class name, any system code, its cause's class name and code locations. The ops log is shipped off the host and accepts no free text by design, so the message is not in that line. The message is kept instead in the private record's `failing.error`, put through `redactSecretValues` and `scrubTrace` first. No token, header or response body is written by this code; GitHub errors in `src/coding/github.ts` carry fixed messages and at most a status code.

### A difference from before

The hour now starts at the first failure, so a job that has waited long and then fails continuously parks an hour after the first failure, not on it. "Failure" means any error in the tick, as before, not only a failed read: a write that throws, such as marking the PR ready, counts too.

### Going back

Revert the commit; there is no migration. The record's schema is strict, so the old code cannot read a record that holds `failing`: such a job would stay in its stage, unparsed. Revert only when no PR job is in a run of failures or parked with one, or remove the field from those records first.

## Alternatives not taken

- **Reset `waitingSince` on every tick at the Merge card.** It would fix this path, but `waitingSince` also bounds the `merging` and `release_pending` stages and the legacy squad's wait, so the read-failure stop would still share a clock with them.
- **Log the message in the ops line.** It would add free text to lines that leave the host, which the ops log refuses on purpose.

## Verification

- **Tested** (PGlite, invented content), in `tests/coding-pi-owner-merge.test.ts`:
  - a job 19 hours at the Merge card with one failed read keeps its stage, records the scrubbed error, writes one ops line with `parked: false` and no message text, and clears the record on the next good read;
  - reads failing every 20 minutes park the job on the failure 80 minutes after the first, as before;
  - a good read between failures starts the hour again;
  - an `Untrusted …` error parks at once, and an owner continue clears the failures so the next single failure does not re-park.
  - The earlier test of a continue after a stop for failed reads now sets an old `failing.since` instead of an old `waitingSince`.
  - With `src/coding/automation.ts` reverted to `main`, these five tests fail.
- **Not measured:** anything in production. Not yet released.

## Follow-up

- After release, the next `coding.automation_failed` line on the host says what kind of error a PR job meets while it waits; the job's `failing.error` gives the message.

## Update, 24 December 2026: released

- **Measured.** [PR 623](https://github.com/akhilvuputuri/chief-agent/pull/623) merged as `39da00fd`; an independent reviewer approved the exact merged head with no blocking finding and the checks were green. The automatic release finished at 16:38 UTC. On the host the release file names `39da00fd`, the gateway is healthy and the running code contains the `coding.automation_failed` line.
- **Not measured.** No PR job has had a failed read since the release, so neither the new log line nor the new one-hour count has been seen in production.
- **Unchanged by this.** The job that was parked on 24 December was parked before the fix. It stays parked until the owner asks Chief to continue it; a parked job does not read new comments on its PR.
- **Why 264.** Two other entries took 262 and 263 on main while this one was in review, and an open PR holds 261.
