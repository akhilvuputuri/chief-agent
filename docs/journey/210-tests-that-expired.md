# 210 — Why did three tests start failing with no code change?

Work date(s): 2026-12-02. Written/revised: 2026-12-02.
Status: released 2 December 2026 in `6e4c5c20` (PR 536). Tests only.

## User-visible problem and preceding iteration

On 2 December `kite run check` failed on an untouched copy of `main` at `8cd2e6ff`, the commit that had passed and been released on 23 November. Nothing reaches production while `checks` fails, so every later change was blocked. It was found while testing an unrelated change (journal 209, not yet merged).

## Evidence

- **Measured (2 December, local, unmodified `main` exported with `git archive`):** `kite test tests/memory-repair.test.ts tests/subscriptions.test.ts` reported 61 tests, 58 passed, 3 failed.
  - `tests/memory-repair.test.ts`: "facts with no messages left do not hold the queue…" expected 0 rows and got 23; "a fact only an older judge prompt called supported is read again…" expected `["diet"]` and got `["seat", "diet"]`.
  - `tests/subscriptions.test.ts`: "generic and subscription writers compete for one shared atomic schedule capacity" expected a "50 active schedules" refusal and got "Choose a future time".
- **Measured (code):**
  - The two memory tests passed a judge mark of 28 November 2026 20:00 UTC (a fixed night plus one day) to `judgeFactRows`, meaning "later than every fact". Facts are stamped by the database with the real clock (`memory_revisions.created_at`), so from that moment every fact was later than the mark and was returned.
  - The subscriptions test scheduled a reminder for `2026-12-01T09:00:00+08:00` through a `ScheduleParser` on the real clock, which refuses a time that has passed.

## Diagnosis and alternatives

Each test compared a fixed date with the real clock, so each had an expiry date. The tests were correct when written and nothing in the product is wrong.

- **Move the fixed dates forward.** Rejected: the tests would expire again.
- **Give the tests a fixed clock.** Not available for the memory tests without changing how rows are stamped, which is product code.
- **Take the mark and the reminder time from the current time.** Chosen: it states what each test meant ("later than every row", "a future time").

## Implementation and review

- `tests/memory-repair.test.ts`: the three judge marks use `pastEveryRow()`, one day after the current time.
- `tests/subscriptions.test.ts`: the reminder is scheduled one day after the current time.

Review: pending.

## Verification and outcome

- **Tested (2 December):** the two files pass, 61 of 61.
- **Not checked:** other tests for the same pattern. `tests/subscriptions.test.ts` uses `2026-12-01` in many places with an injected clock, and those pass today.

### Release closure — 2026-12-02

[PR 536](https://github.com/akhilvuputuri/chief-agent/pull/536) merged as `6e4c5c20` after an independent review (Claude Opus 5.5) approved its exact head `506b7536` in one round; the reviewer reran the two files (61 of 61) and confirmed the diagnosis by reading `judgeFactRows`. All 12 PR checks passed. On main, `checks` run 46898800997 and `release` run 46899604828 succeeded; the host reports `RELEASE_SHA` `6e4c5c20` and a healthy gateway (measured over SSH, 2 December). No product code changed.

Reviewer's notes, not acted on here: "began to fail on 28 November" is UTC (29 November 04:00 in Singapore); and `tests/memory-repair.test.ts` runs one learner night at a fixed 17 December 2026 while rows carry real-clock times, which the reviewer expects to keep passing but could not rule out.

## Follow-up and next iteration

A search for fixed dates compared with the real clock across `tests/` would find any that are still to expire. It is not done here.
