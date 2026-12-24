# 252 — What did the turn loop add that slowed Chief down or lost work?

Work date(s): 2026-12-23. Written/revised: 2026-12-23.
Status: tested, not released. Nothing here has been measured in production yet.

> **Update, 24 December 2026 ([release closure](#release-closure--24-december-2026)):** released on 23 December (UTC) in `38661803` (PR 608). No owner conversation turn had happened on it by about 17:30 UTC on 23 December.

## User-visible problem and preceding iteration

A review of two weeks of real use (9–23 December 2026) found three costs in the conversation loop, each put there by our own code:

- the whole conversation was often written to the prompt cache again, and each turn started with a wait;
- calls the model asked for together ran one after another;
- a new message made the loop throw away calls the model had already chosen. One was a calendar draft whose approval card then arrived 14 hours later.

It builds on [journal 90](90-jev-reasoning-effort.md) (effort per message), [journal 107](107-stable-tools-and-effort.md) (which removed the scheduled raises because they missed the cache) and the [steering design](../checkpoint-steering.md).

## Evidence

Measured from the production database for 9–23 December 2026:

- **Effort.** On 16 of 39 warm first calls the effort differed from the previous call, and all 16 missed the cached conversation. In 4 or 5 of them (two analyses) nothing else had changed. One mid-turn raise (`46beacb8`) wrote 96k tokens again. The choice took 0.54 s at the median and 1.43 s at most, and the turn waited for it.
- **Calls made together.** 53 of 241 steps asked for more than one tool. Running their reads together would have saved about 160 s in total, 89 s of it in one turn (`78eaad52`), if calls that run together take no longer than alone.
- **Dropped calls.** 10 calls in 6 turns were dropped when a message arrived. In `5718ad96` the message arrived while the model was still writing the step, and the dropped call was an agent run.
- **Agent runs.** 17 `agent_run` calls: median 9.3 s, 90th percentile 70 s, longest 163 s.
- **Pushback.** All 13 redirects recorded in the window came from the question asked with the effort choice; the text rules found none.

## Diagnosis and alternatives

- **Effort** is a request-wide setting and part of what Anthropic caches, so a change drops the cached messages. We fixed it at `medium` by the owner's decision. The alternative, Anthropic's per-message effort, keeps the choice but works on one provider only, was not probed against the live API, and keeps the wait. Turning `EFFORT_PICKER` off would have silently ended the pushback signal, because one request carried both questions.
- **Serial calls** came from a loop that awaited each call. Only steps made entirely of reads run together. Running just the reads of a mixed step together would save a little more, but a read placed after a write may depend on it.
- **Dropped calls** came from checking for newer input before each call. The model chose the whole step before it could have seen the message, so half a step is a state it never asked for. Rewording the result ("call it again if still wanted") would only have treated the symptom. Letting only reads finish would still have dropped the calendar draft.
- **Helpers.** The first version of this change let a helper run to its report, because the dropped calendar draft was made through one. Review pointed out that such a helper keeps choosing new steps, writes included, for up to minutes after the owner has written "stop". Those steps were not chosen before the message, so that went further than the fault. A helper yields at its next step again. The calendar case is solved separately, by a change that gives the coordinator the calendar tools directly; until that ships, a draft that needs more than one helper step can still be left undone.
  > **Update, 24 December 2026 ([journal 251](251-what-chief-is-told-about-its-tools.md#release-closure--24-december-2026)):** that change is live in `d0c544b2` (PR 615).

## Implementation and review

- `config/reasoning-effort.json` holds `coordinator` and the pushback question; [src/effort.ts](../../src/effort.ts) reads it and [src/pushback.ts](../../src/pushback.ts) asks the question. The choice, the raise and `effort.decided` are gone; nothing in the learner, the scripts or the evals read that event.
- The question is asked only when its answer can be used (the message follows the exchange being judged). Before, it was sent for every message with an earlier turn.
- [src/custom-agent.ts](../../src/custom-agent.ts): one call is now a function. A step whose calls are all reads that `runsTogether` allows ([src/execution.ts](../../src/execution.ts)) runs them at once; every other step runs them in order. The shell, file writes, both browsers, agents, reports, `tools_load`, `finish_turn` and the calls that make a file (`gmail_attachment`, `agentwatch_read`, `file_zip`, `file_merge`) or a gathering attempt stay in order, although the uncertain-write lock lists them with the reads.
- Results enter the history in the requested order. Each call still has its own journal row, closed when that call ends. Taking a model or tool unit is serialised, so calls that run together cannot pass the same check. The step's time is charged once.
- Newer input is looked at between steps. A reply is still withheld when a message is waiting. A helper in the chosen step is always started, finishes the step it is on, and yields before its next one; a report in the step under way is delivered. `/cancel` still skips everything not started, and an uncertain write is handled as before.
- **Trade-off.** A new message waits for the coordinator's chosen step and at most one step of each helper in it. Writing "stop" as an ordinary message does not halt the calls of the step under way; `/cancel` does.

## Verification and outcome

Tested with mocked models: one effort through a failed call and an absorbed follow-up; a reply that does not wait for an unanswered pushback question, whose answer is still recorded; reads that overlap and finish in reverse; a mixed step in order; an allocation of two units with three reads; a cancel during a step; a helper that finishes one step and yields, whether the message arrives before or during its run, and one whose step under way is its report.

Not measured: cache reads, latency, cost and answer quality after release. Whether a fixed `medium` is worse for messages that used to get `high` (4 of 72 first choices) is unknown.

### Release closure — 24 December 2026

- **Merge.** [PR 608](https://github.com/akhilvuputuri/chief-agent/pull/608) was merged as `6282da98`. An ordinary release: no database or Compose change.
- **Review.** Independent review (a Claude Opus subagent that did not write the change, reading by SHA and running no tests) gave APPROVE on `22ecfbee` and, after a rebase and one more commit, on the merged head `aeb3785d`. No blocking finding.
- **Release.** Its own release, run 51381930084, stopped at the check that the commit is still the head of `main`, because `main` had moved. It went live with PR 609 in `38661803`, run 51383060388, which finished at 16:35 UTC on 23 December.
- **Host.** Reported by the operator session, which read the host after the release: the release identifier was `38661803`, the gateway was healthy, and there were no error-level log lines in the first minutes.
- **Not yet measured.** No owner conversation turn had happened on it by about 17:30 UTC on 23 December. So the fixed effort, cache reads and reads that run together have not been seen in production. To check later: the list in [follow-up](#follow-up-and-next-iteration).
- **Known, not built** (from the review): a message that lands just after `finish_turn` ran leaves `recorded: true` in the result of a reply that is then withheld. It was so before this change.

> **Update, 25 December 2026: first day in use.** Read by the operator session with read-only queries at about 16:10 UTC on 24 December, after a day with three owner turns (14:46 to 15:09 UTC). Measured: effort was `medium` on 16 of 16 model calls, and there were no `effort.decided` events. Cache reads on a warm first call are still not measured, because all three first calls began cold: one was the first of the day and the others followed gaps of 7 and 11 minutes. The rest of the list in [follow-up](#follow-up-and-next-iteration) remains.

## Follow-up and next iteration

After a week of use, compare with the figures above:

- cached input tokens on the first call of a turn that follows another within the cache lifetime (`model.completed` usage), and that every conversation call has `effort` `medium`;
- time from `turn.started` to the first `context.selected`;
- overlapping `runtime_calls` times within one step;
- `NOT_DISPATCHED` results in run messages, which should appear only for `finish_turn` and cancelled turns, and helpers that stopped as `interrupted`;
- `turn.redirect` events of kind `pushback`, about 13 in two weeks before, and `turn.pushback_failed` lines;
- how long a message sent during an agent run waited.

The history start also moves between turns, which causes other cache misses; that is a separate change.
