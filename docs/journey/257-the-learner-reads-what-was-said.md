# 257 — Why did the learner lose true facts about the owner?

Work date: 23 December 2026. Written: 23 December 2026.
Status: tested on synthetic data; not released. Nothing here has been measured on a production night.

> **Update, 24 December 2026 ([release closure](#release-closure--24-december-2026)):** released on 23 December (UTC) in `2ccc0622` (PR 606). No production night under `learner-v9` has been read yet.

## User-visible problem and preceding iteration

The [nightly learner](130-nightly-learner.md), [judge](157-nightly-memory-judge.md) and [repair](185-verdicts-repair-memory.md) write what Chief knows about its owner. A review of two weeks of use (9 to 23 December) found three places where that loop lost or misread something true. This entry fixes those three. It does not change what the loop is for: one-off notes, the repair and the judge's questions are as they were.

## Evidence

Measured on a read-only production export, 23 December 2026:

- **A pointer in place of the reply.** After a long or structured answer the turn loop stores a second assistant message, `[Saved answer details: observationId=…]`, for the model's own use. In 43 of the 351 owner turns on record it is the last assistant message. In the two weeks, 8 of the 63 turns judged were affected, and they gave 6 of the 9 "unclear" verdicts (`b840393a`, `01b682fb`, `d2b6c3af`, `ec0552cc` among them). All 43 have a real reply just before the pointer.
- **A true quote refused.** Three proposals on record were refused because the quote was not in a cited item (learner runs `ae3962af` and `db45d202`). In all three the words were the owner's, exact, and shown to the learner as `ownerNext`, the owner's next message beside a turn.
- **A restated fact lost its earlier day.** A standing fact seen on one day was restated nine days later in slightly different words. The revision held only the later message; the judge, shown that alone, called it overstated, and the repair made it a note, which no turn sees. The judge had called the first version supported.
- **No note has ever become a standing fact.** No proposal on record tried: the learner has not once revised a note's key, and the host has refused no promotion. Of the notes in force, those the repair wrote from facts older than 13 November carry no `seenDays`.

Two statements in the review did not hold when read against the trace:

- The refused instruction was not in "the adjacent turn" of the batch. That turn (`a0f5a799`) had failed with an uncertain write, so it is labelled skipped and is never an item. The third refusal is the same: its turn belongs to a task. The prompt told the learner that the next message "is usually an item of its own, so quote it from there", which was impossible here.
- The learner was told of the refusal and did get its retry. Its final summary was accurate: nothing saved, and why. The summary that said "saved" was in its first `learn_finish`, sent in the same response as the proposals, before any verdict existed. The host answered that call `ok: true`.

## Diagnosis and alternatives

- **The reply.** Three queries each took the newest assistant message. Four other places in the code already skip the pointer. They are now one method, `replyOf`: the newest assistant message that was delivered or recorded, is not beside a tool call and is not the pointer. This is the definition `conversation-state.ts` uses for a run's answer. One consequence: a run that failed mid-way, leaving only text beside a tool call, now has no reply (8 turns on record), so the judge skips it, as it does other turns without one.
  > **Correction, 24 December 2026:** the figure of 8 was wrong when written. The independent reviewer of PR 606 counted 3 turns that lose their reply because only text beside a tool call remained; the other 5 had no text before this change either.
- **The quote.** The check exists to stop invented quotes. It now looks for the quote among everything of the owner's the learner was shown in that batch, and binds the fact to the message that holds it: that message's ID, turn and day. The cited item's next message is tried first, then the nearest item. A quote found nowhere is refused as before. Reviewing skipped turns as items was not done: it would change which work the learner reads.
- **The other tools.** `learn_procedure` and `learn_retire` cite items but carry no quote, so the fault cannot occur there. A bracketed detail's quote must still come from the same exchange as the fact's.
- **The finish.** `learn_finish` is now answered after the proposals beside it. When some were refused it is told how many were not saved, and `ok` is false while the existing single retry is still to come. No retry was added.
- **The same claim in new words.** Until now the host treated any new wording as a new claim. That rule came from review of [journal 181](181-one-request-is-not-a-preference.md), so that "prefers aisle seats" would not inherit the days of "prefers window seats". No word test tells a restatement from a reversal: those two differ by one word, and a restatement can differ by most. The learner reads both, so it now says: `changed: true` drops the earlier evidence, and otherwise it is kept. If it forgets the flag on a real reversal, the new value is still the current one, but its day count is too high and the judge is also shown the older message, with its date.
  - Not chosen: refusing a reworded fact until the learner answers. It costs a round trip each time to guard the milder error.
  - Not chosen: always merging, with no way to say the owner changed their mind.
- **Promotion.** The host's path from note to standing works and is tested. What was missing is the attempt. Two things in what the learner reads worked against it: a note rewritten from an older fact showed the day of the rewrite as its `once`, not the day of the occasion; and the prompt mentioned a repeat only for "the same choice", after telling the learner to name the occasion. The day is corrected, and the prompt now says to look through the notes before opening a new key. That this produces promotions is a hypothesis.

## Implementation and review

- [src/learning.ts](../../src/learning.ts): `replyOf`; `Evidence.next`, `nextTurn` and `sourcesOf`, used by both the check and the write; `changed` on `learn_fact`; the `learn_finish` verdict; the note's day; prompt `learner-v9`. `learner.applied` records `boundTo` when a fact was bound to another turn than the one cited.
- Tests: [learning-durability](../../tests/learning-durability.test.ts), [learning](../../tests/learning.test.ts) and [memory-judge](../../tests/memory-judge.test.ts).
- Design: [learning](../learning.md), dated notes.
- Independent review: pending.

## Verification and outcome

Tested: each new test fails on the earlier `src/learning.ts` and passes on this one. A scripted model shows the plumbing and the host's checks, not what a real model does with the new prompt and field. No paid run was made.

To measure in production, from `events` and `memory_revisions`:

- `learner.input` items whose `reply` or `chiefBefore` contains "Saved answer details": expected 0. The share of "unclear" uses in `judge.turn` should fall.
- `learner.applied` with `boundTo`, and refusals of "exact words in an item shown to you" whose quote is in that run's input: expected 0.
- Revisions of a fact with a new value: whether `changed` was sent, and whether that was right. A reversal without it is the error to look for.
- Notes that became standing (0 so far), and facts the repair rewrote after the judge had called an earlier wording supported.

At the present rate, about 20 new facts in two weeks, this needs several weeks to read.

### Release closure

Not released. Pending: independent review, merge and the first nights under `learner-v9`.

> **Update, 24 December 2026:** reviewed, merged and released; see the next section.

### Release closure — 24 December 2026

- **Merge.** [PR 606](https://github.com/akhilvuputuri/chief-agent/pull/606) was merged as `2ccc0622`. An ordinary release: no database or Compose change.
- **Review.** Independent review (a Claude Opus subagent that did not write the change, reading by SHA and running no tests) gave APPROVE on the merged head `11de30dd`, with no blocking finding. It found the wrong count corrected above. This closes the "pending" above.
- **Release.** Run 51376063885 deployed `2ccc0622`; it finished at 16:02 UTC on 23 December.
- **Host.** Reported by the operator session, which read the host after the release: the release identifier was `2ccc0622`, the gateway was healthy, and there were no error-level log lines in the first minutes.
- **Not yet measured.** Whether the real model sets `changed` correctly, and whether any note becomes standing. To check later: the four points under "To measure in production" [above](#verification-and-outcome).
- **Known, not built** (from the review):
  - A next message that belongs to a task is bound under its own input and day. If that task is reviewed later, the same message could count as a second day toward a note becoming standing. In the export this shape occurred for 1 of 75 items, and that task was never reviewed.
  - No test covers a reversal that leaves out `changed`.

> **Update, 25 December 2026: first two nights.** Measured by the operator session with read-only queries over the two nightly runs since the release (23 and 24 December, each at about 19:35 UTC):
>
> - No judged turn (0 of 12) and no learner input carried the "[Saved answer details:" pointer.
> - No proposal was refused in either run.
> - The judge returned "unclear" for 1 of 12 turns. The review of 9 to 23 December counted 9 of 63, 6 of them from the pointer. Twelve turns are too few to compare the rates.
>
> Still not measured: no note has been promoted yet, and no real reversal has been seen, so whether `changed` is set correctly is unknown.

## Follow-up and next iteration

Facts already turned into notes stay notes until the learner next touches their key; no data was changed. A repaired note keeps only the messages its last revision held, so evidence dropped earlier is in the key's history but does not return by itself. The owner can restore a fact now by telling Chief to remember it, which saves it as the owner's own and puts it in every turn.

Whether to keep one-off notes and the repair at all, and what the judge should ask, waits for the owner.
