# 215 — Why did the coder get the same review comment twice?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: tested; not yet reviewed or released.

## User-visible problem and preceding iteration

On coding job `8966bd0f` (PR 535, 27 November) the coder was sent review comments it had already fixed. Each repeat started a full feedback round: the coder answered, the candidate was published, reviewed and checked by CI again, and only then could the owner be told the PR was ready. The owner reported three such rounds.

A Pi job's PR feedback has been delivered as inbox items since [journal 192](192-one-session-per-job.md), and since [journal 193](193-rebase-backstop-limits.md) an item's inbox key, `inbox:gh:<id>`, is the only record that it was delivered. So whatever changes a comment's id makes it new.

## Evidence

- **Measured (3 December, read-only query on the production database, job `8966bd0f`, comment bodies not read out):** the job has 8 `inbox:gh:` items for 4 distinct review comments. Each comment is there twice with the same body: first with its line (195, 224, 479, 476) and, 9 to 13 minutes later, with `"line":null` under a different id. The job had 6 feedback rounds; 3 of them (13:12:57, 13:23:57 and 13:34:57 UTC) delivered only repeats.
- **Measured (3 December, GitHub API, PR 535):** all 8 review comments on the PR (4 findings and Devin's 4 replies) now have `line: null`. Their `original_line` is unchanged (195, 224, 479, 476) and their `updated_at` is within 3 seconds of `created_at`, before the pushes that made them outdated. All four threads are resolved. Devin's replies on the first two threads are timed 13:14:38 and 13:14:41, about 100 seconds after those two comments were delivered again.
- **Measured (code, `main` at `59e72659`):** `src/coding/github-automation.ts` built each item's text from the author, `path`, `line` and body, and its id as a hash of the comment's GitHub id, its `updated_at` and that text. `src/coding/automation.ts` treats an item as delivered only when `inbox:gh:<id>` exists for the job.
- **Reported (owner):** the coder's answer in each repeat round was that the comment was already fixed and nothing changed. Not checked here.

## Diagnosis and alternatives

GitHub sets a review comment's `line` to null when a later push makes it outdated. The id included the line, so the coder's own fix gave every comment it addressed a new id. The thread stays open until Devin has looked at the new head. In that interval the automation saw an unresolved comment with an id it had not delivered, and started a round.

- **Count or cap repeat rounds, or wait before delivering.** Rejected: both leave the wrong identity in place.
- **Identity from the GitHub id alone.** Rejected: an edited comment would never reach the coder again.
- **Identity from the GitHub id, last edit and body, with no line.** Correct, but it changes the id of every comment already delivered, so each open PR would get its handled comments once more after the release.
- **Replace `line` with `original_line` in the identity.** Chosen. `original_line` is the line the comment was written against and GitHub does not change it. Until a push makes the comment outdated the two are equal, so a comment delivered while it was current keeps the id it has.

## Implementation and review

- `src/coding/github-automation.ts`: the id is hashed from the author, `path`, `original_line` and body, with the GitHub id and `updated_at` as before. The text the coder reads is unchanged and still shows the current `line`.
- `tests/coding-github-automation.test.ts`: a comment whose `line` and `position` become null keeps its id, and that id equals the one the earlier code gave it while current; the same words on another line, and an edited comment, get new ids.
- `tests/coding-pi-owner-merge.test.ts`: the real PR reader feeds the real automation. A delivered comment that turns outdated starts no round and adds no inbox item; a second finding and an edited first one each start a round.

Review: pending.

## Verification and outcome

- **Tested (3 December, local):** with the fix, the two new tests and the rest of the three covering files pass (57 of 57). With the old identity restored, both new tests fail: the ids differ, and the job is queued for a round where it should wait.
- **Tested (3 December, local, Node 22.23.4):** `kite run check` and `kite run format:check` pass. A first run of the check failed in `evals/coding/test_benchmark.py` because the shell's `python3` was not the project's Python 3.12 environment; with that first on `PATH` the whole check passes.
- **Not measured:** a production job after the fix. The time and model cost of the three repeat rounds on job `8966bd0f`.
- **Not covered:** a comment delivered before this change while already outdated has an id built with a null line, so an open PR could see it once more after the release. PR 535 has none: its threads are resolved.

## Coding-harness learning record

See [coding-agent lessons](coding-agent-lessons.md), "The same comment twice".

## Follow-up and next iteration

Read the inbox items of the next job whose coder pushes a fix for a Devin finding: each comment should appear once. Devin's reply on a thread is itself a comment and would be delivered if the automation looked between the reply and the thread being resolved; that has not been observed and is not changed here.
