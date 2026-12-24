# 258 — Does Chief see everything that is open, and are helpers' reports refused for form?

Work date(s): 2026-12-23. Written/revised: 2026-12-23.
Status: tested; not yet reviewed, merged or released. No migration and no Compose change, so an ordinary release can deploy it.

> **Update, 24 December 2026 ([release closure](#release-closure--24-december-2026)):** released on 23 December (UTC) in `91719cc1` (PR 611). No production call of the tool, and no helper report since, has been read yet.

## User-visible problem and preceding iteration

Two faults from the review of 9–23 December 2026.

- **`open_loops` left out most of what was open.** [Journal 230](230-what-is-waiting-as-a-tool.md) gave a scheduled check a tool that lists what waits on the owner. It returned the same three short lists as a conversation turn. The owner has now approved a morning and evening turn that will call it, so what it omits, nobody raises.
- **Helpers' reports were refused although their content was real.** [Journal 216](216-helper-reports-accept-what-is-valid.md) let a quote cite the call that returned it. Helpers still had to name the right ID in the right field.

## Evidence

**Open items** (measured, production export of 23 December):

- Nine things were open; `open_loops` would have returned one. It had never been called.
- Two merges waiting on the owner for 26 and 36 days were hidden by a 14-day limit. Paused tasks were not read at all. Two saved to-dos open for 16 days were not in it.
- 37 of Chief's replies had ended waiting for the owner since the records begin. In 36, the owner had since written in the same thread, and the old rule treated every one as answered. In the window at least two of those next messages were about something else.

**Reports** (measured, same export): 8 refusals in 6 of 14 helpers, about 47 s in all. For this entry the matcher was run on each refused report against that helper's stored results:

| Refusal                                       | Reports | What the matcher found                                                                              |
| --------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------- |
| Quote with no ID                              | 3       | 3 of 4 quotes are in the helper's own results; one is assembled from separate fields and is in none |
| Own call ID given as `sourceId`               | 1       | Both quotes are in that call's result                                                               |
| `sourceId` with words around the ID           | 1       | Each held one real call ID                                                                          |
| Quote "not in the result"                     | 1       | All 3 quotes are there once nested JSON is decoded, and none is before                              |
| A call's `receiptId` given as `observationId` | 1       | The receipt belongs to one of the helper's calls; the host shows both IDs side by side              |
| `findings` left out                           | 1       | Not a content check                                                                                 |

One report also cited an approval ID as a ref "not found". The review took it for an ID its brief had not given. It was in the pending approvals the host itself puts in that helper's runtime context.

## Diagnosis and alternatives

**Nested JSON: confirmed.** The review suspected, without running the matcher, that line breaks in search results caused three refusals. `web_search` returns its content as JSON inside a string and `resultValues` decoded only the outer layer. The break stayed as a literal `\n`, whose `n` joined the next word, and the matcher requires a word boundary.

**The other refusals ask the helper for something the host already knows.** It holds every result of that helper, so it can find which call returned a quote.

- **Accept the cleaned report the first time, with failures removed.** One review report proposed this. Not taken: an invented quote would be dropped without the helper being told, and the finding would lose support it might have had.
- **Loosen the matcher.** Not needed. No refusal came from it.

**Open means:** it waits on the owner or on Chief, and has not been finished, cancelled or answered.

- **Remove the age limit from the shared condition.** Rejected. `CODING_WAITS_ON_OWNER` also decides what every conversation turn is shown and whether a short reply keeps the coding tools loaded; there an old job would be carried on every turn. The condition is split: the tool uses it without ages, and the other two uses select the same jobs as before.
- **Decide in the host whether a question was answered.** Not possible from saved state. A later message in the thread may answer it or be about something else. The tool gives the model the owner's next message and lets it judge.
- **List every followed question for ever.** Built first, then dropped. On the export it gave 36 entries, most of the 17,000 characters: 23 were over 30 days old and one was under three days. Nothing ever closes one, so the list only grows. The tool will run twice a day, so a three-day window (the one conversations already use) gives the model about six chances to see that the next message did not answer it. A question nothing has followed is certainly unanswered and is still listed at any age.
- **A store for Chief's offers.** Out of scope; letting Chief schedule its own follow-ups addresses that.

## Implementation and review

- **`src/open-loops.ts`, `openItems`.** Used by the `open_loops` tool only. Every list is complete, oldest first, and each item has `since` and `awaiting` (what would close it).
  - `coding`: every job that needs the owner, whatever its age.
  - `pausedTasks`: every paused task, with its pause reason and step counts. It is a read; nothing resumes a task.
  - `expiredCards`: monitoring proposals never confirmed, until their own end date passes.
  - `questions`: the owner has not written in that thread since.
  - `todos`: the owner's open saved to-dos.
  - `followedQuestions`: the owner has written since; `ownerSaidNext` is that message. Outside `count`, because most were answered, and only from the last three days (below).
- **`blockedWatches`.** A watch that checks nothing because one of its tasks is paused, read with `blockedWatches` from `src/responsibilities.ts`. The watch and its task are one item; the task is not repeated in `pausedTasks`.
- **`openLoops`**, what a conversation turn is shown, is unchanged.
- **`src/agents.ts`, `checkReport`.** A call may be named by its ID or its receipt ID, in either field. A quote is checked against its source, then the cited call, then the helper's other calls, and gets the ID of the call that returned it. JSON inside a string is decoded. Refs may name IDs from the host's own state. A quote in none of them is refused, and the message says so. A `public_browser` page still needs its `sourceId`.
- **`src/agent-schema.ts`.** An ID with words around it is read as that ID when there is exactly one. `findings` may be left out.

## Verification and outcome

- **Tested** (PGlite, invented content): `tests/open-loops.test.ts` and `tests/agents.test.ts`, with new cases for each fault and for invented quotes and sources still being refused.
- **Measured offline**, on the private export:
  - The new check accepts 7 of the 8 refused reports. The eighth, whose quote is in no result, is still refused.
  - `openItems` returns four coding jobs, two paused tasks, the blocked watch, two to-dos and one question nothing has followed: a count of 10. With one recent followed question the result is about 4,600 characters. Of the review's nine rows it does not cover to-dos kept in a script's own file or calendar events with placeholder times.
- **Not measured:** a production turn calling the tool, or refusals after release.

### Release closure — 24 December 2026

- **Merge.** [PR 611](https://github.com/akhilvuputuri/chief-agent/pull/611) was merged as `4deebf87`. An ordinary release: no database or Compose change.
- **Review.** Independent review (a Claude Opus subagent that did not write the change, reading by SHA and running no tests) gave APPROVE on `0f3ba705`, on `9acc40b3` after one rebase, and on the merged head `55a8cfef` after a second. No blocking finding.
- **Release.** Its own release, run 51384858002, stopped at the check that the commit is still the head of `main`, because `main` had moved. It went live in `91719cc1`, run 51385467901, which finished at 16:46 UTC on 23 December.
- **Host.** Reported by the operator session, which read the host after the release: the release identifier was `91719cc1`, the gateway was healthy, and there were no error-level log lines in the first minutes.
- **Not yet measured.** A production turn that calls `open_loops`, and refusals of helper reports. To check later: the comparison in [follow-up](#follow-up-and-next-iteration).
- **Correction.** "`pausedTasks`: every paused task" above was wrong when written: a paused task that belongs to a watch no longer active is not listed. The review found it. A second paused task of an active watch was missing too.
- **Update, 24 December 2026 ([journal 260](260-small-faults-the-reviews-left.md)):** PR 619, live in `66013b22`, lists both, and says so where `/continue` would refuse the task. The tool's description now states the three-day limit on followed questions.
- **Known, not built** (from the review): a quote with no ID that is short enough to match several calls takes the earliest one, which may be the wrong one; a card that has expired can still be described as waiting for the owner on an `awaiting_approval` task.
- **Known, not built:** `blockedWatches` does not compare revisions. Confirming a revision of a watch while its investigation is queued or running pauses that task, which then blocks the revised watch. The watch is shown with the offer to continue, which `/continue` refuses; cancelling works.

> **Update, 25 December 2026: first day in use.** Read by the operator session with read-only queries at about 16:10 UTC on 24 December, after a day with three owner turns (14:46 to 15:09 UTC). `open_loops` was not exercised: no turn called it that day. One helper report was refused for the length of a field, a kind of refusal this entry did not cover; [journal 263](263-first-day-evidence.md) removes it. The comparison in [follow-up](#follow-up-and-next-iteration) remains.

## Follow-up and next iteration

- After release, count failed `agent_report` calls per helper in `runtime_calls` (8 across 14 helpers before), and compare what `open_loops` returns with what the owner is told in the morning and evening turns.
- If a question asked and overtaken more than three days ago turns out to matter in real use, the fix is a way to mark a question closed, not a longer window.
- `public-research/v1` reports still require the right `sourceId`; no refusal there was seen in this review.
