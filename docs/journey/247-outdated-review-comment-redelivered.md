# 247 — Why did the coder get the same review comment twice?

Work date(s): 2026-12-03, 2026-12-23. Written/revised: 2026-12-03, 2026-12-23.
Status: tested; not yet reviewed or released (23 December: both mechanisms below).

> **Update, 23 December 2026:** this entry was numbered 242 until 23 December 2026. PR 597 merged a different journal 242 (Chief reads its own traces) seconds before PR 542 merged this one, so this entry, the second to merge, was renumbered to 247, the next number free on main and in open pull requests (243 to 246 were held by PRs 599, 600, 598 and 601).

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

## Update, 23 December 2026: renumbered to 242, merged with main, and an approval is not feedback

### Renumbering and merge

The branch was never merged, and main gained its own journals 216 to 241, so this entry is now 242 (it was 215, then 216). Main at `cb0d8dd0` was merged into the branch with no force push. Main had changed the same loop in the meantime ([journal 238](238-what-a-coding-job-could-not-say-or-do.md), PR 586): an inline comment's text now carries its `comment_id`, its item carries its `thread`, and comments in resolved threads are dropped. All of that is kept. Journal 238 already hashed the text as it was before `comment_id` was added, so the stable identity applies on top of it unchanged: the id is the hash of the GitHub id, last edit and `{author, path, original_line, body}`.

### Measured (production, 16 November to 12 December)

Rounds of a coding job's PR feedback loop that started for feedback needing no change: 8 rounds across 4 jobs, $2.86 of model cost (15% of all coding spend in the period), 714 s of box time and 8 box boots. Each started a new box, ran the coder and the reviewer, and re-published an unchanged head. Two mechanisms, both in `src/coding/github-automation.ts`:

1. **An outdated inline comment came back as new feedback** (the subject of this entry). Jobs `8966bd0f` (Devin findings 0001 and 0002 delivered at 13:00 and again at 13:12), `ea667364` (three Devin findings at 08:54 and again at 09:09) and `cd6b97b4` (two of the owner's inline comments at 17:14 and again at 17:23), each time with the PR's head unchanged.
2. **An approving review was treated as feedback.** The loop took every review on the head that was not `PENDING`. On job `cd6b97b4` the owner's APPROVE review with a short body, at 17:47 UTC on 11 December, started round `33d744af`, in which the coder changed nothing.

### Diagnosis and change for the approval

An approval asks for no change, so its body is not a request to the coder. `inspect` now leaves out reviews whose state is `APPROVED`; `COMMENTED` and `CHANGES_REQUESTED` reviews are feedback as before. Inline comments submitted with an approving review are review comments, read from the PR's comment list rather than from the review, so they still reach the coder. Nothing else changed: who counts as trusted feedback, the unresolved-thread gate and the Merge card are as they were, and no cap, wait or round count was added.

Alternative rejected: delivering an approval's body as an informational item that starts no round. It would need a new kind of inbox item for text the owner meant as a sign-off; the owner can still send a request through Chief or leave a comment.

### PRs open across the release

- **Measured (23 December, GitHub API):** the two open coding-job PRs, 517 and 535, have 4 review threads each, all resolved, and only `COMMENTED` reviews. Resolved threads are not read since journal 238, so no recorded id of theirs can change, and dropping approvals removes nothing they have.
- A comment delivered while it was on its original line keeps its id (tested: the id equals the one the earlier code gave it). A comment in an unresolved thread that was delivered while already moved or outdated would be sent once more after the release; no open PR has one. The job waiting for the owner has no PR, so neither change touches it.
- An approval delivered before the release stays in that job's inbox as it was; it is simply not offered again.

### Tests (23 December, local, Node 22.23.4)

- `tests/coding-github-automation.test.ts`: an APPROVED review with a body gives no feedback, while an inline comment submitted with it, a `COMMENTED` review and a `CHANGES_REQUESTED` review do. Journal 238's identity test now gives its fixture comment the `original_line` GitHub always returns.
- `tests/coding-pi-owner-merge.test.ts`: the owner's approval of the waiting head starts no round and adds no inbox item.
- With main's `src/coding/github-automation.ts` restored, the three new or changed tests fail (the ids differ, the approval is delivered, the job is queued); with the fix, both files pass (64 of 64).

### Hypothesis, not measured

With both fixes the 8 rounds above would not have started. No production job has run with them.

## Release closure — 2026-12-23

Observed by the session that merged it, 23 December 2026:

- [PR 542](https://github.com/akhilvuputuri/chief-agent/pull/542) merged as `c06bd3d7`, a squash of the reviewed head `dc977330`. An independent review (Claude Opus 5.5) approved that exact head, and CI was green on it.
- Main's checks passed on `c06bd3d7`.
- The release workflow's first run failed its "current main" guard: it had been started for `b81b63b9` (PR 597), which was no longer the tip of main. The second run released `c06bd3d7`.
- The host's release file reads `c06bd3d7…`, and the gateway container was healthy 50 seconds after the restart. An ordinary release: no database or Compose change.
- Not verified: no coding job has run since, so neither fix has been seen on a real pull request. The one open job (waiting for the owner, no pull request) is unaffected.
