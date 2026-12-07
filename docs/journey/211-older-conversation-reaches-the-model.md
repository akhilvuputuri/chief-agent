# 211 — Why does Chief see only a few thousand characters of earlier conversation?

Work date(s): 2026-12-02. Written/revised: 2026-12-02.
Status: released 2 December 2026 in `0925c1e6` (PR 538). Phase 0, item 0.7 of [the upgrade plan](../chief-computer-plan.md). The owner's decision D3 there (how much earlier conversation per turn) was taken at the recommended 200,000 characters when Phase 0 was approved.

## User-visible problem and preceding iteration

Chief forgets what was said a few messages ago. All three weekly reviews (17 October, 21 October, 22 November) record it as the top unfixed item, with examples such as describing approved calendar cards as "approved or expired".

Earlier steps:

- [Journal 101](101-lean-coordinator-prompt.md) measured that 142 of 151 foreground calls (5 to 17 October) sent no older history at all, because the fixed prompt had outgrown the 48,000-character soft budget. It added a 6,000-character floor.
- [Journal 113](113-bigger-context-and-cached-state.md) raised the compaction threshold from 120,000 to 1,080,000 characters (owner decision), for this turn's tool results. The budget for older history was not changed.

So the model has had room for about a million characters since 21 October, and older conversation has still been limited to the floor.

## Evidence

- **Measured (production events, read-only, 30 November):**
  - One turn's `context.selected`: fixed part 120,954 characters (tools 63,104, runtime state 20,181, memories 16,690, instructions 10,717, summary 8,070), older history admitted 5,761 characters.
  - `history.loaded` for the same turn: 51 of 2,664 stored messages loaded.
  - `context.over_budget` was logged on every one of the day's 16 turns.
- **Measured (code at `6e4c5c20`):**
  - `src/context.ts`: older-history allowance is `max(min(6000, headroom), 48000 − fixed − protected, 0)`. With a fixed part of 121,000 this is always 6,000.
  - `src/history.ts`: the store loads at most 20 turns and 100,000 raw characters, with tool results in full. A large tool group that does not fit the allowance is skipped whole.
- **Reported (weekly reviews):** as above.

## Diagnosis and alternatives

The cause is one stale number. The 48,000-character budget was set when it bounded the whole request ([cost controls](../cost-controls.md)); the fixed prompt alone is now two and a half times that, so the budget only ever yields the floor.

- **Raise the floor.** Rejected: the floor exists only because the budget is wrong.
- **Shrink the fixed prompt under 48,000.** The plan does reduce the tool list later (Phase 5), but history should not wait for it, and a smaller prompt would not make 48,000 a meaningful bound for a model with this much room.
- **Send everything the store loads, unchanged.** Rejected: old tool results are tens of thousands of characters each, so twenty turns of them would crowd out the conversation itself.

Chosen:

1. **An allowance for older history alone**, 200,000 characters, with no cap on turns.
2. **Old tool results become excerpts.** The store applies to older exchanges the same projection `context.ts` already applies to the previous exchange: text is kept exactly, a tool result over 1,800 characters that carries a read reference becomes head and tail excerpts with that reference. The stored messages are not changed.
3. **The window moves in blocks.** Once the conversation is longer than the allowance, the window would start one message later on every turn, and the provider's cached prefix would stop before the history each time. The start is aligned to a multiple of 40 message ordinals, so it holds for several turns.

Also changed, because the budget is gone:

- `context.over_budget` is no longer emitted. It fired on every turn and carried no decision.
- Older history used to be dropped for the rest of a turn when the allowance (a cap) exceeded the remaining headroom. It is now dropped only when the history actually admitted no longer fits. With the cap set from the first call's headroom, the old rule would have dropped a small history as soon as the turn's results grew at all.

## Implementation and review

- `src/context.ts`: `historyAllowanceChars = 200_000` replaces `contextBudget` and `historyFloor`; the allowance and the drop rule as above; the state note no longer mentions a soft allowance.
- `src/history.ts`: `recent` reads up to 1,200,000 raw characters (and, as before, 1,000 messages), projects older tool results, bounds them by the allowance and aligns the start.
- `src/custom-agent.ts`, `src/ops-log.ts`: the `context.over_budget` event and its log line are removed.
- Tests: `tests/history.test.ts` (old tool results excerpted with their reference; the window start holds across twelve turns; a very large latest exchange no longer evicts older history), `tests/context-continuity.test.ts`, `tests/context-budget.test.ts`, `tests/attachments.test.ts`, `tests/custom-runtime.test.ts`.

Review (2 December, Claude Opus 5.5, head `f8f5c058`): approved, with one should-fix and nits, taken before merging.

- **Should-fix:** the test for "the window was cut" also fired when `boundHistory` dropped a leading reply that had no question before it, so a conversation that opens with a message from Chief and fits whole would have lost up to 39 messages to the alignment. The test now asks whether an owner message was left out for size. A new assertion covers a conversation that opens with Chief's message.
- **Nits taken:** the 1,000-message clause compares the stored count, not the rows returned; an unused SQL column is gone; `docs/email-search.md` has a dated note.
- **Noted, not changed:** a block of 40 message ordinals holds the window still only while turns add fewer messages than that, so tool-heavy turns will move it every turn or two. The cache effect stays a hypothesis until measured. `src/coding/diagnostics.ts` and `scripts/cloud-release.py` still list `context.over_budget` among event types they read; old events remain readable.

The corrected head was reviewed again; see the release closure.

## Verification and outcome

- **Tested:** see the release closure once recorded.
- **Not measured:** input tokens, cached tokens and cost per turn after release; whether replies use the extra history. The plan says to read these after a week.
- **Hypothesis:** a full window adds up to about 55,000 input tokens to a call. Most of it should be read from cache within a burst of messages, and written again after a pause longer than the cache lifetime. The first production turns will show the real figures in `model.completed` (`prompt_tokens`, `cached_tokens`, `cache_write_tokens`).

  > **Update, 7 December 2026 ([journal 234](234-older-conversation-from-the-cache.md)):** this was already false when written. The exchange index, which changes on every owner message, sat ahead of older history in the request, so a new message could read only the tools and the opening system message from cache; older history and the previous exchange were written again every time. Journal 234 moves the index after the history and marks the end of older history and of the previous exchange.

### Release closure — 2026-12-02

[PR 538](https://github.com/akhilvuputuri/chief-agent/pull/538) merged as `0925c1e6`. An independent review (Claude Opus 5.5) approved head `f8f5c058` with one should-fix, then approved the corrected head `660e4781` with no new findings. All 12 PR checks passed on that head. On main, `checks` run 46910639802 and `release` run 46911409994 succeeded.

Measured on the host over SSH, 2 December: `RELEASE_SHA` is `0925c1e6`, the gateway is healthy and logged no warning or error after the release. No owner message arrived in that window, so no `context.selected` event with the larger history exists yet.

## Follow-up and next iteration

- Read `context.selected` (`historySize`, `historyMessages`) and `model.completed` usage for the first days.
- `docs/context-management.md`, `docs/cost-controls.md` and `docs/operational-logs.md` describe the removed budget and event; dated notes there point here.
- The conversation summary (8,070 characters on 30 November) and the 121,000-character fixed part are unchanged.
