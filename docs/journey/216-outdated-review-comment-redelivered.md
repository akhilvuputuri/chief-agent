# 216 — Why did the coder get the same review comment twice?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: tested; not yet reviewed or released.

## User-visible problem and preceding iteration

On coding job `8966bd0f` (PR 535, 27 November) the coder was sent review comments it had already fixed. Each repeat started a full feedback round: the coder answered, the candidate was published, reviewed and checked by CI again, and only then could the owner be told the PR was ready. The owner reported three such rounds.

A Pi job's PR feedback has been delivered as inbox items since [journal 192](192-one-session-per-job.md), and since [journal 193](193-rebase-backstop-limits.md) an item's inbox key, `inbox:gh:<id>`, is the only record that it was delivered. So whatever changes a comment's id makes it new.

## Evidence

- **Measured (3 December, read-only query on the production database, job `8966bd0f`, comment bodies not read out):** the job has 8 `inbox:gh:` items for 4 distinct review comments. Each comment is there twice with the same body: first with its line (195, 224, 479, 476) and, 9 to 13 minutes later, with `"line":null` under a different id. The job had 6 feedback rounds; 3 of them (13:12:57, 13:23:57 and 13:34:57 UTC) delivered only repeats.
- **Measured (3 December, GitHub API, PR 535):** all 8 review comments on the PR (4 findings and Devin's 4 replies) now have `line: null`. Their `original_line` is unchanged (195, 224, 479, 476) and their `updated_at` is within 3 seconds of `created_at`, before the pushes that made them outdated. All four threads are resolved. Devin's replies on the first two threads are timed 13:14:38 and 13:14:41, about 100 seconds after those two comments were delivered again.
- **Measured (3 December, GitHub API, found by the reviewer and checked again):** a push can also move a comment and leave it current. Review comment 4658010677 on PR 528 has `line` 488 and `original_line` 472, with a newer `commit_id` and an `updated_at` one second after `created_at`.
- **Measured (code, `main` at `59e72659`):** `src/coding/github-automation.ts` built each item's text from the author, `path`, `line` and body, and its id as a hash of the comment's GitHub id, its `updated_at` and that text. `src/coding/automation.ts` treats an item as delivered only when `inbox:gh:<id>` exists for the job.
- **Reported (owner):** the coder's answer in each repeat round was that the comment was already fixed and nothing changed. Not checked here.

## Diagnosis and alternatives

GitHub rewrites a review comment's `line` on later pushes: it sets it to null when the push makes the comment outdated, and moves it when lines above the comment shift. The id included the line, so the coder's own fix gave every comment it addressed a new id. On job `8966bd0f` every repeat was the null case; a moved line would have had the same effect and was not observed there. The thread stays open until Devin has looked at the new head. In that interval the automation saw an unresolved comment with an id it had not delivered, and started a round.

- **Count or cap repeat rounds, or wait before delivering.** Rejected: both leave the wrong identity in place.
- **Identity from the GitHub id alone.** Rejected: an edited comment would never reach the coder again.
- **Identity from the GitHub id, last edit and body, with no line.** Correct, but it changes the id of every comment already delivered, so each open PR would get its handled comments once more after the release.
- **Replace `line` with `original_line` in the identity.** Chosen. `original_line` is the line the comment was written against, and it was unchanged in every comment read here. A comment delivered while it was still on that line keeps the id it has, because the hashed text is then the same as before.

## Implementation and review

- `src/coding/github-automation.ts`: the id is hashed from the author, `path`, `original_line` and body, with the GitHub id and `updated_at` as before. The text the coder reads is unchanged and still shows the current `line`.
- `tests/coding-github-automation.test.ts`: a comment whose `line` moves, and then becomes null with its `position`, keeps its id, and that id equals the one the earlier code gave it while it was on its original line; the same words on another line, and an edited comment, get new ids.
- `tests/coding-pi-owner-merge.test.ts`: the real PR reader feeds the real automation. A delivered comment that turns outdated starts no round and adds no inbox item; a second finding and an edited first one each start a round.

Review, 3 December: an independent reviewer (Claude Opus 5.5) requested changes on head `858a627f`. The code was judged correct; the finding was a false statement, in the code comment and these records, that `line` equals `original_line` until a comment is outdated. GitHub also moves `line` while a comment stays current (the PR 528 example above), which the old id did not survive either. Corrected here: the wording, the "Not covered" item below, and a moved-line case in the test. The reviewer approved the corrected head `5064957b`, with one low note not acted on: three phrases still say outright that GitHub never changes `original_line`. All 12 PR checks passed on that head; Devin's status passed with its full review skipped ("trial expired and no credits remaining"), so Devin did not read this change.

Later on 3 December main gained another journal 215 (PR 543), so this entry was renumbered from 215 to 216 and main at `4ce7d90b` was merged into the branch. The only conflicts were the three log files, where both sides are kept. Review of the merged head: pending.

## Verification and outcome

- **Tested (3 December, local):** with the fix, the two new tests and the rest of the three covering files pass (57 of 57). With the old identity restored, both new tests fail: the ids differ, and the job is queued for a round where it should wait.
- **Tested (3 December, local, Node 22.23.4):** `kite run check` and `kite run format:check` pass. A first run of the check failed in `evals/coding/test_benchmark.py` because the shell's `python3` was not the project's Python 3.12 environment; with that first on `PATH` the whole check passes.
- **Not measured:** a production job after the fix. The time and model cost of the three repeat rounds on job `8966bd0f`.
- **Not covered:** a comment delivered before this change while it was already outdated or already moved has an id built with a null or moved line, so an open PR with such a comment in an unresolved thread would see it once more after the release. The two coding PRs open now, 517 and 535, have none: all their threads are resolved (reviewer's reading, 3 December; PR 535 also read here).
- **Not checked:** whether GitHub ever changes `original_line`.

## Coding-harness learning record

See [coding-agent lessons](coding-agent-lessons.md), "The same comment twice".

## Follow-up and next iteration

Read the inbox items of the next job whose coder pushes a fix for a Devin finding: each comment should appear once. Devin's reply on a thread is itself a comment and would be delivered if the automation looked between the reply and the thread being resolved; that has not been observed and is not changed here.
