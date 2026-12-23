# 238 — What stopped coding job cd6b97b4 from asking, answering and finishing on its own?

Work date(s): 2026-12-11 to 2026-12-13. Written/revised: 2026-12-13.
Status: released 13 December 2026. The host change is `8c519aad` (PR 586) and the worker image built from it is pinned by `5f8fe019` (PR 592); both are in the deployed `e191b88e`. No coding job has used the new behaviour yet. Reference: [the simple loop](../coding-simple-loop.md), [coding automation](../coding-automation.md), [journal 193](193-rebase-backstop-limits.md), [journal 199](199-two-commands-at-once.md).

## User-visible problem and preceding iteration

Coding job cd6b97b4 built the withdrawal of Calendar drafts ([PR 584](https://github.com/akhilvuputuri/chief-agent/pull/584), merged 12 December as `48ff5df0`). The feature shipped. The job needed the owner four times where it should not have:

- **The owner asked it to plan first and wait.** It built straight away and said so afterwards.
- **A question it left for the owner never arrived.** The Merge card cut the coder's summary mid-word, before the question.
- **The Merge card said "Devin passed".** Devin had not reviewed the PR.
- **After its fixes were approved, the PR waited about eleven hours.** Two review threads stayed open on GitHub and nothing in Chief could close them. The owner asked Chief why it could not resolve comments; it had no way to.

This entry follows the trace-driven fixes of 3 December and the loop rebuilt in [journals 190 to 193](193-rebase-backstop-limits.md).

## Evidence

- **Measured, from GitHub's record of PR 584:**
  - Opened 11 December 16:40 UTC at `d060b0e`.
  - A review with two inline comments arrived at 17:13.
  - The coder's fixes were published as `f9c47e0` at 17:23.
  - A comment approving that head was posted at 17:47.
  - Both threads were resolved by hand at 05:00 on 12 December, and the PR merged at 05:04.
- **Measured, code at `48ff5df0`:**
  - `coding_runtime_pi/src/runtime.ts` told the coder "never ask the owner to approve a plan or confirm an approach". The line was added in [journal 199](199-two-commands-at-once.md) after a job asked "Approve this plan?" on its own.
  - `src/coding/automation.ts` cut the coder's summary to 800 characters on the Merge card. `src/coding/controller.ts` cut a card's summary to 1,500 and its question to 2,000.
  - `src/coding/github-automation.ts` counted checks as passed when CI succeeded and the "Devin Review" status was `success`, whatever its text.
  - `src/coding/automation.ts` waits while any review thread is unresolved. No code in `src/coding` replies to a thread or resolves one, and the coding box has no GitHub access.
- **Reported by a research agent, 13 December, and not checked by me beyond the quoted pages:** Cognition wrote on 14 April 2026 that Devin Review moves to a two-week free trial and then usage-based billing. The status on PR 584 read "Full review skipped: trial expired and no credits remaining".
- **Not read:** the job's own traces (timings, cost, review rounds, why the internal reviewer approved `d060b0e` with the retry bug in it). The cloud session had no log-reader credential, and the desktop session was refused SSH to the host.
- **Owner decisions:**
  - 12 December 2026: "We want to trust model to do what it needs not adding gates to force it."
  - 13 December 2026: fix the four problems; remove Devin's review if it is no longer free; "resolving comments is a problem that it could not do".

## Diagnosis and alternatives

Each of the four is something Chief's own harness added or left out. None is a limit of the model.

- **The plan.** The instruction was written to stop an unasked-for approval step. It also forbade the step when the owner asked for it. The fix is the order of authority: build without asking, unless the owner's own request asks to see a plan or to be asked something first.
- **The question.** The coder put its question in the text of a done report. A done report is a summary, not a question, and the card then cut it. Two changes: the cards show the summary and the question whole (a report's summary is at most 4,000 characters, and long messages are already sent in parts), and the coder is told that a question for the owner goes in an ask.
- **Devin.** The gate read a status's state, not what it said. The owner chose to remove the gate, since the review no longer runs for free. The alternative, reading the status text and reporting "skipped", keeps a gate that can only say it did nothing.
- **Threads.** Three ways to close a thread were considered:
  - **The server resolves threads when the reviewer approves.** A rule acting for the model, and it would close threads the model never judged. Rejected.
  - **A card telling the owner threads are open.** It adds a step and removes none. Rejected.
  - **The coder decides.** The coder is the model that receives the review comment and acts on it. Its report now carries an answer per thread: a reply, and whether the thread is dealt with. The host posts the replies once the candidate is published and resolves the threads the coder marked. Chosen.

The independent review and the owner's Merge tap are unchanged. A thread the coder leaves open still blocks the merge, and the job's status now says so.

## Implementation and review

- **Coder instructions** (`coding_runtime_pi/src/runtime.ts`): the plan sentence is replaced; a new paragraph says how to answer review threads.
- **Report** (`coding_runtime_pi/src/report.ts`, `tools.ts`, `types.ts`): a done report may carry `threads`, each `{ comment, reply, resolve }`. At most 100 answers; a reply is at most 2,000 characters. A report without answers has the same identity as before.
- **Worker** (`src/coding/pi-worker.ts`): the reviewer's report replaces the coder's in the saved state, so the answers are kept beside it in `piState.threads`: the latest per comment, the latest answer last, each with the hash of the report it came from.
- **GitHub** (`src/coding/github-automation.ts`):
  - Review feedback for an inline comment now includes its `comment_id`. The item's identity is computed from the text without it, so a job open across the release is not sent its handled comments again.
  - Three small operations: list the PR's open threads with their comment ids, reply on one (as "Chief feedback response: …", which inspection skips), and resolve one, counted only when GitHub confirms it.
  - The "Devin Review" status is no longer read. Checks pass when the repository's own CI run on the exact head succeeds. Devin's inline comments, if it posts any, still reach the coder like any trusted reviewer's.
- **Merge loop** (`src/coding/automation.ts`): once CI has passed on the PR's head and threads are open, the job's answers are carried out, each once.
  - What was done for an answer is Chief's own record, a `thread-answer:<report>:<comment>` event. Nothing is inferred from the thread. A thread a person reopens stays open, and a later answer in the same words is still a new answer.
  - The latest answer speaks for its thread; an earlier one for the same thread is recorded as done without being posted.
  - The record is written after the reply. A crash between the two posts the reply a second time; the other order could leave it never posted.
  - A refused reply or an unconfirmed resolve is logged as `coding.thread_answer_failed`, the PR waits as before and its status says Chief could not post the answers. The failed step is tried again on the next pass; a reply that was recorded is never posted again.
  - When a new comment on a thread goes to the coder, an answer it wrote for that thread before the comment existed is dropped. The coder answers the thread again with the new comment in front of it.
  - The wait says how many threads are open.
- **Cards** (`src/coding/automation.ts`, `src/coding/controller.ts`): the summary and question are no longer cut. The Merge card says "Exact-head CI passed".

**Independent review (Claude Opus 5.5), 13 December 2026.** REQUEST CHANGES on `5080dfe6`, the first version, which decided what to do from the shape of the thread:

- **Blocking:** with Chief's reply still the last comment, a thread a person reopened without writing was resolved again. The docs said the opposite.
- **Important:** a later answer was dropped when its words matched an earlier reply, or when an earlier answer for another comment of the same thread came later in the stored order. The thread then stayed open, which is the original stall.
- **Smaller points:** the resolve's result was not checked; answers went up before CI was read; the journal said a refused permission would refuse the reply, when the resolve is the likelier call to fail.

All were taken: the record of each answer replaced the inference, answers wait for CI, the resolve must be confirmed, and the stored order puts the latest answer last.

APPROVE on `57d4e643`, with one more case to fix or accept: an answer not yet posted could later close its thread after the reviewer had added a newer comment there, if the coder did not answer the new comment. Taken: such an answer is now dropped when the new comment goes to the coder. Its smaller notes were taken too: a cut-off thread list is refused, and the job's status says when posting failed. APPROVE on `1b9378d5` with notes only. Two were taken (the thread list of a feedback item is set for inline comments only; the status wording for a failed answer), and two are recorded under known limits below. The verdict on the merged head is in the release closure.

## Verification and outcome

- **Tested, 13 December 2026:** new tests in `tests/coding-github-automation.test.ts`, `tests/coding-pi-owner-merge.test.ts`, `tests/coding-one-session.test.ts` and `coding_runtime_pi/tests/runtime.test.ts` cover:
  - the plan sentence and the thread paragraph in the coder's prompt;
  - a report's answers, their bounds and its unchanged identity without them;
  - answers kept across a review that asks for changes;
  - the comment id in feedback with an unchanged item identity;
  - replies posted once and a resolve only where asked, after CI has passed;
  - the Merge card following once the answered threads are closed;
  - a thread a person reopened without writing left open, and a later answer in the same words posted;
  - the latest answer speaking for its thread;
  - a refused reply and an unconfirmed resolve leaving the PR waiting, with the reply not posted twice;
  - an earlier answer dropped when a newer comment on its thread goes to the coder;
  - a missing, skipped, failed or forged Devin status not changing the result.
- **Not measured:**
  - No real job has asked for a plan, answered a thread or shown a long summary since the change.
  - Whether Chief's GitHub App may resolve a review thread is untested against GitHub. If it may not, the reply most likely posts and the resolve fails; the failure is logged on each pass and the PR waits as it did before.
- **Known limits:**
  - The legacy squad's automatic merge reads the same checks, so Devin's status leaves that path too. It had been passing on "skipped" there as well. New jobs do not use that path.
  - A host rolled back to before this change refuses the saved state of a job whose worker has written `threads`. Close such jobs before a rollback.
  - Each reply is one more inline comment on the PR, and inspection stops at 100 of them.
  - A crash after a reply is posted and before it is recorded posts it a second time. Untested.
  - A comment from someone whose comments do not reach the coder does not stop an answer from closing its thread. Neither does a review summary or a general PR comment about the thread, since only comments in the thread are matched.
  - A comment posted in the moment between Chief reading the PR and listing its threads, in one pass, does not stop an earlier answer from closing its thread.
- **Not addressed:** why the internal reviewer approved `d060b0e`. That needs the reviewer's trace.

### Release closure — 2026-12-13

The owner said "Yes, merge and release" on 13 December 2026.

- **Host change.** [PR 586](https://github.com/akhilvuputuri/chief-agent/pull/586) merged as `8c519aad`.
  - Independent review (Claude Opus 5.5) approved head `e4d054f6`. The merged head `eec5e897` differs from it only by main's docs-only PR 589, which the branch was rebased onto; the added and removed lines of the two diffs were compared and are identical.
  - Every check on `eec5e897` passed.
- **Gateway release.** `release` run 49072972277 for `8c519aad` stopped at "Verify current main": PR 591 had merged four minutes later, and a release deploys only the tip of main. `checks` run 49072961110 and `release` run 49073350903 then succeeded for `1dfd6f6d`, which contains `8c519aad`; `release:status` reported that commit deployed with startup health passed.
- **Worker image.** `pi-coding-worker-image` run 49072671060 built main at `8c519aad` and published `ghcr.io/akhilvuputuri/chief-agent-coding@sha256:5c55ed31644ae53d4fd8c310baa028406dace5cd5356ee22ba4d4bd97475ce97`. The registry serves it to an anonymous pull with a `linux/amd64` manifest.
- **Pin.** [PR 592](https://github.com/akhilvuputuri/chief-agent/pull/592) merged as `5f8fe019`, after the gateway release above.
  - Independent review (Claude Opus 5.5) of the first head, `7e62e4d9`, found that dropping the oldest listed image (`90cb1dcc`) can stop the gateway from starting when a job snapshotted with it is active at the restart. The host was not read, so that image was kept. The reviewer approved head `72a92db0`, and every check on it passed.
  - `previousImages` now lists `537f6c79` and `90cb1dcc`.
  - `release` run 49074906462 for `5f8fe019` stopped at "Verify current main" for the same reason as above (PR 593). `checks` run 49074827875 and `release` run 49075238951 succeeded for `e191b88e`, which contains the pin; `release:status` reported that commit deployed with startup health passed.
- **Not read:** the host. SSH was refused in the releasing session, so the running gateway's commit, its logs and the open coding jobs were not checked there.
- **Not established by this release:** that a real job shows a plan when asked, answers a review thread or has it resolved on GitHub. No coding job has run on the new image.

## Coding-harness learning record

See [coding-agent lessons](coding-agent-lessons.md#a-job-must-be-able-to-ask-answer-and-finish--13-december-2026).

## Follow-up and next iteration

- Read job cd6b97b4's reviewer trace from the host and find why the retry bug passed.
- **Added 13 December 2026, after the release:**
  - Watch the first job that answers a review thread: whether GitHub lets Chief's App resolve it, and what `coding.thread_answer_failed` shows if not.
  - Remove `90cb1dcc` from `previousImages` at a later pin, once the host shows no open job on it.
  - The owner asked about a Gemini reviewer on a Google AI Pro subscription. Reported by research agents, with the first point checked against Google's post of 19 May 2026: Gemini CLI stopped serving AI Pro and Ultra subscribers on 18 June 2026, the consumer Gemini Code Assist review app on GitHub was shut down on 17 July 2026, and the Gemini CLI GitHub Action takes an API key. Nothing is built or decided.
- A second reviewer to replace Devin is a separate decision for the owner; the options researched on 13 December are in the session's report, not in this repository.
- The Devin GitHub app is still installed on the repository; removing it is the owner's action in GitHub's settings.
- The all-day wording for `calendar_draft` (the coder's open question from PR 584) is still unanswered.
