# 263 — What did the first day of use after the December fixes show?

Work date(s): 2026-12-25. Written/revised: 2026-12-25.
Status: tested; not yet reviewed, merged or released. No migration and no Compose change, so an ordinary release can deploy it.

> **Update, 25 December 2026 ([release closure](#release-closure--25-december-2026)):** reviewed, merged and released on 24 December (UTC) in `c2edc261` (PR 624). No market open has been read on it yet.

## User-visible problem and preceding iteration

Ten fixes from a review of use went live on 23 December 2026 (journals 251 to 260). The next day, the first real day of use after them, showed two faults:

- **The stock watch could alert on yesterday's fall.** [Journal 256](256-watches-that-could-not-fire.md) made the watch compare with the previous trading day's close. Its follow-up asked for `prev_close` to be constant for each stock through a trading day. It was not.
- **A helper's report was refused for its length.** The owner sent a photo, the media helper read it, and the host refused the report because one field was longer than 600 characters. [Journal 258](258-everything-open-and-reports-for-form.md) had just removed other refusals on form, but not this kind.

## Evidence

**Stock watch.** Measured, from read-only production queries, 24 December 2026, 4 watched stocks, two polls each:

- The first poll ran 3 seconds after the open. The quote's time was the open minute, so the freshness check passed.
- At the second poll, an hour later, the recorded previous close equalled the price recorded at the first poll for 4 of 4 stocks.
- For one stock, the previous close recorded at the first poll was within two cents of the opening price recorded the day before.
- The second poll looked right: changes of 0.65% to 1.02%. Before journal 256 the largest change in 395 checks was 0.42%.

**Report.** Measured, same day, one case (turn `2dd10fe4`, helper `37f781c2`):

- `media_report` failed with `INVALID_INPUT`: `targets.0.omissions` had more than 600 characters.
- The helper ended without a usable report. The coordinator started a second helper on the standard model. The turn lost about 15 seconds.

**A test in the same area.** "At the open a stale previous-session quote is retried…" failed once in a full run on 24 December and passed alone.

## Diagnosis and alternatives

**Stock watch.** Very likely, not proven: the raw provider response was not kept. The price and the previous close come from the provider's daily bar. The freshness check reads `last_quote_at`, the last one-minute candle. At the open that candle is new while the daily bar is still the previous session's. The first poll therefore compared yesterday's close with the close before it, and recorded yesterday's move as today's.

- Chosen: compare the bar's own date with today's date at the exchange. An earlier bar is the previous session's quote, whatever `last_quote_at` says.
- Not taken: delaying the first poll. How long the bar takes to change is not known, and the bar states its own date.
- The existing 15-minute retry was given once per opening. If the bar were still old at the retry, a 60-minute watch would wait another hour, and a window from the open to midnight in Singapore is only 90 minutes in winter. While the quote is fresh and the bar is old, the watch now asks every 15 minutes until the bar is today's. A quote that is itself old, such as a halted stock's, still gets one early retry. The cost is at most that of a 15-minute interval, the default.
- The retry happens in practice: it is inside the window, and the scheduler takes an item as soon as its interval has passed. If the window closes first, the next opening polls at once.
- The date compared is New York's, from the built-in calendar. Regular quotes are only requested during the regular session, so a holiday requests nothing and a half day needs no special case. Extended hours (off in production) keep their own rule from journal 256.

**Report.** The limits came with the fields when each schema was written. No recorded reason was found in the journals or design docs beyond wanting compact reports. Nothing downstream needs them: reports are stored as JSON, and the Google Sheet shortens its own cells and says so.

- Removed: every length limit on text and every limit on the number of facts, findings, quotes and similar items in `agent_report`, `research_report`, `media_report` and `job_alignment_report`. A list limit refuses a correct report in the same way.
- Also removed, in a watch's `responsibility_report`: the limits on `changed`, `matters`, `nextAction` and `understanding`.
- Kept:
  - `reply` in `responsibility_report` (3,000 characters). It is sent as one Telegram message, which holds 4,096, with a title and sources around it.
  - IDs and keys (`factKey`, `evidence`, alignment item IDs). They are not prose, and other tools accept the same sizes.
  - The number of targets, which is fixed by the assignment.
  - The 300 and 600 character rules for quotes with left-out words. They stop an omitted "not" from being hidden ([journal 116](116-tolerant-agent-reports.md)).
- Not taken: shortening a long field instead of refusing it. That loses part of the answer.

**The other end had a cut too.** The coordinator was shown at most 12,000 characters of a tool result. A longer `agent_run` result became its first 10,000 characters and a notice. The old limits already allowed a report above that.

**Why the helper did not recover.** Hypothesis: the refusal said "Correct the fields" with `retryable: false`, and did not say that the report was not recorded. Refusals of quotes and refs have said both since journal 116. What the helper wrote next was not read.

**The test.** Tested: its clock is injected, so neither the date nor a holiday matters. It sorted observations by `observed_at`, which PGlite stamps in whole milliseconds. Two rows written in the same millisecond came back newest first. In a warm process this happened in 24 of 300 repetitions, and all 24 gave the wrong last row. A file run alone is slower, so it passed.

## Implementation and review

- `src/stocks.ts`: a regular quote whose `tradingDate` is before the exchange's date is recorded as `stale` with the reason "daily bar is the previous session's" and the bar's date. It is not evaluated by the drop check or by the owner's rules. The latest observation is chosen by time and then by ID.
- `src/media-schema.ts`, `src/agent-schema.ts`, `src/research-schema.ts`, `src/alignment-schema.ts`, `src/responsibility-schema.ts`: the limits above. `src/preparation-chain.ts` reads stored alignment reports with the same schema.
- `src/observations.ts`: an `agent_run` result reaches the coordinator whole. So does a page of `job_alignment_read`, which already has its own offset.
- `src/custom-agent.ts`: a report tool's refusal is `retryable: true` and ends with "Your report was not recorded: call … again with the whole corrected report." This covers schema refusals and the checks of the media and alignment helpers.

Independent review is pending.

## Verification and outcome

Tested with invented fixtures; each new test fails on the previous code:

- A 10% fall yesterday, polled at the open and 15 minutes later on yesterday's bar: two `stale` records, no alert. With today's bar, 1% down: evaluated, no alert. A real fall later that day alerts.
- A media report with 20 facts and about 4,000 characters in each field: accepted, received whole by the coordinator, stored whole.
- A report refused by the schema and then by the host's own check: the helper is told to send it again, and the third is used.
- Two observations with the same time: the later one is the latest.

Not measured: when the provider's daily bar changes after the open, whether helpers write longer reports without the limits, and whether the new wording makes a real helper correct its report.

### Release closure — 25 December 2026

- **Merge.** [PR 624](https://github.com/akhilvuputuri/chief-agent/pull/624) was merged as `c2edc261`. An ordinary release: no database or Compose change.
- **Review.** Independent review (a Claude Opus subagent that did not write the change, reading by SHA and running no tests) gave APPROVE on the merged head `80ef4bab`, with no blocking finding. This closes the "pending" above.
- **Release.** Run 51625297150 deployed `c2edc261`; it finished at 16:32 UTC on 24 December.
- **Host.** Reported by the operator session, which read the host shortly after the release finished: the release identifier was `c2edc261`, the gateway was healthy, and there were no error-level log lines in the first minute.
- **Not yet measured.** No market open has been read on the new code, and no helper report either. To check later: the points in [follow-up](#follow-up-and-next-iteration).
- **Still unproven.** The mechanism of the stock fault stays very likely, not proven. The fix assumes that the stale bar carries the previous session's date. No bar date was recorded on 24 December, and rows that are evaluated still do not record it. If the provider sends today's date with yesterday's values, the fault remains.
- **Correction** (from the review). "Nothing downstream needs them" above was not quite true when written. Alignment prose and quotes are copied into a column with a 262,144-byte check (`db/015_preparation_chain.sql`), so many long linked reports could make a preparation save fail. The old limits allowed that in theory too. Not changed.

## Follow-up and next iteration

After release:

- **Stock watch.** At the open, expect a `stale` observation with the new reason, then an evaluated one. No evaluated observation (`below_threshold`, `alerted`, `suppressed_today`) should have a price equal to the previous session's close at the first poll, and `prev_close` should be the same in all of a stock's evaluated observations of one day.
- **Reports.** No `INVALID_INPUT` on a `*_report` call for a length, except `reply` in `responsibility_report`. For any other refusal, check that the same helper run has a later successful report.
- **Known, not changed.** A price lookup in a conversation made just after the open can also get the previous session's bar. It returns that bar's date as `tradingDate`, so the figure is labelled, but it is not the day's change.
