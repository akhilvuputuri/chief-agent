# 221 — Why does the repair refuse a faithful note every night?

Work date: 2026-12-03 (Singapore). Written: 2026-12-03.
Status: tested on synthetic data; not released. Part of [issue 515](https://github.com/akhilvuputuri/chief-agent/issues/515).

## User-visible problem and preceding iteration

The [nightly repair](../learning.md#nightly-repair) ([journal 185](185-verdicts-repair-memory.md), [journal 195](195-what-the-owner-pointed-at.md), [journal 205](205-whose-supported-is-it.md)) rewrites a learned fact the judge found overstated, most often as a note of one occasion. Two things showed up in the production nights since 27 November:

1. One fact has been a repair candidate every night and is never changed. The owner's message behind it was written in shorthand. A note that spells out the abbreviations shares few words with the message, the host refuses it, and the model's second try is refused the same way. The next night the fact is offered again. An invented example of the kind: the owner wrote "pls put mtg notes in GD for tmrw", and the note "Asked for the meeting notes to go in Google Drive for the next day" was refused.
2. Every note the learner dated carries the warning `unquoted_number`, from the date alone, so the warning no longer singles out a note that added a number.

## Evidence

- **Measured (production traces, read-only, 27 November to 1 December 2026).** One fact was a repair candidate on each of the five nights, with 2 refusals and 2 model calls a night, and no change. The traces showed the refusals were for `loosely_quoted`.
- **Measured (production traces).** Four of four new dated notes carried `unquoted_number`, from the note's own date.
- **Read in the code (`origin/main` at `4ce7d90b`).**
  - `checkRepair` in `src/learning.ts` refused any rewrite whose `quoteFlags` held anything other than `paraphrased`, with the bare reason "That adds to what the owner said; say only what the quote says". `loosely_quoted` (under half the content words come from the quote) therefore refused a note that only spells out abbreviations. The comment on `quoteFlags` and `ROUTINE_FLAGS` in `src/memory.ts` treat `paraphrased` and `loosely_quoted` as routine rewording, and only `added_negation`, `unquoted_number`, `unquoted_contact` and `unquoted_payment` as changing what the owner said. The refusal named no flag, so the model could not tell what to fix.
  - `repairRows` left out a key only when `source.repairs` had reached `REPAIR_LIMITS.attempts` (2). `source.repairs` grows only when a rewrite is written. A night that ends with every proposal refused wrote nothing and recorded nothing, so the count never moved and the fact was offered again every night. `docs/learning.md` said so plainly: "A fact with no decision after that is left for the next night."
  - The learner's prompt asks for a note "naming the occasion", and each item is shown with its `date`. The model writes that date into the value. `quoteFlags` counted any digit not in the quote as `unquoted_number`, including that date, which the host supplied and the owner never typed.

## Diagnosis and alternatives

- **The refusal.** The repair's check disagreed with the rest of the code about which flags matter. It now uses `ROUTINE_FLAGS` from `src/memory.ts`, the same list that decides what counts as a warning in a turn, and refuses only on the others. The refusal names each failing flag ("a number the quote does not have (unquoted_number)"), so a second try can take it out. Alternative considered: change the repair prompt to ask for closer wording. Rejected: the note was faithful, and the host was wrong to refuse it.
- **The nightly repeat.** The limit existed (`REPAIR_LIMITS.attempts`) but counted only successful rewrites. The cause is what is counted, not a missing limit, so no new limit was added. A night with no decision on a fact is now recorded as `repair.applied` with action `undecided`, and `repairRows` counts those for the current revision together with `source.repairs`. A rewrite carries the undecided nights before it in `source.repairs`, so the count stays with the key as it already did through new evidence and rollbacks. No migration: the events table already holds `repair.applied`.
- **The date.** Two places could change: the learner's prompt (stop writing the date into the value) or the host's flag. The date is useful in a note and was asked for; what was wrong is that the host counted its own date as the owner's. `quoteFlags` now takes the days the host supplied (the cited items' dates and the fact's `until`; for the repair, the days of the messages it is shown and the rewrite's `until`) and leaves mentions of them out of the number check and the `loosely_quoted` count. Forms recognised: `2026-11-27`, "27 November", "27 Nov 2026", "November 27th, 2026". Such a value is still `paraphrased`. No prompt changed, so `LEARNER_PROMPT_VERSION` and `REPAIR_PROMPT_VERSION` are unchanged.

What would change this: if the judge starts faulting rewritten notes for names or places added outside the quote, which the repair no longer refuses on `loosely_quoted`.

## Implementation and review

- `src/learning.ts`: `quoteFlags(quote, value, days)` and the new `withoutDays`; the learner passes its items' dates and `until`; `checkRepair` refuses only on flags outside `ROUTINE_FLAGS` and names them (`ADDED`); `repairDays`; `repairRows` counts undecided nights in `attempts`; `runRepair` records `undecided` and writes `repairs: attempts + 1`.
- Tests (tested, synthetic data only):
  - `tests/learning.test.ts`: dates in the host's days are not `unquoted_number` in five written forms; another number, another day, or no days given still are.
  - `tests/learning-durability.test.ts`: a learner note dated by its item's day is flagged only `paraphrased`; one with an added count is still `unquoted_number`.
  - `tests/memory-repair.test.ts`: a note that spells out shorthand and carries its message's day is accepted on the first call, flagged `loosely_quoted` and `paraphrased` only; a note filled out with a sum and a payment word is refused with both flags named and without `loosely_quoted`; a fact refused on two nights is not offered a third time, and a rewrite after an undecided night records `repairs: 2` and is then left alone.
- Independent review: not yet done.

## Verification and outcome

Tested: `kite test tests/memory-repair.test.ts tests/learning.test.ts tests/learning-durability.test.ts`, 92 of 92 passing, plus `kite run build` and `kite run format:check`. The full `kite run check` is left to CI on the pull request.

Not verified:

- Whether the production fact is now rewritten (hypothesis: yes, since its refusals were for `loosely_quoted`). It had five undecided nights before this change, none of them recorded, so after release it gets two more tries before it is left.
- Whether new dated notes carry only `paraphrased` in production.
- Whether the judge accepts notes that spell out shorthand.

### Release closure — 3 December 2026

[PR 547](https://github.com/akhilvuputuri/chief-agent/pull/547), approved head `bb24998c` (independent review, Claude Opus 5.5: **approve**, no defects; it confirmed only notes of one occasion are loosened and that nothing else reads the attempts count), merged as `ae17a238`, live since `a9435672` (release run 47015955799). Read back from the host at 02:21 UTC: `RELEASE` is `be32b61f` and the gateway is healthy. No owner turn or nightly run had used the change when this was written, so nothing here is measured in production yet. The first repair night on it is the night of 3 December.

Reviewer's notes, not changed:

- In the learner, `until` is chosen by the model, so "days the host supplied" is loose there: a value that repeats its own `until` date no longer warns.
- Undecided nights are counted for the current revision only; a new revision of the key starts the count again.
- `repairDays` was inserted under `repairExchange`'s doc comment in `src/learning.ts`, so that comment sits on the wrong function.

## Follow-up and next iteration

After release, read the next repair nights: refusals per night, whether the repeated fact is rewritten or left, and the judge's verdict on any rewrite. Other problems in issue 515 are separate changes.
