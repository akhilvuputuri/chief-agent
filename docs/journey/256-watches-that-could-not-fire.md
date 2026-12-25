# 256 — Why did two watches look healthy while they could not report anything?

Work date(s): 2026-12-23. Written/revised: 2026-12-23.
Status: tested, not released. Neither fix has been seen working on live data.

> **Update, 24 December 2026 ([release closure](#release-closure--24-december-2026)):** released on 23 December (UTC) in `801112f4` (PR 605). The first check of the blocked watch was recorded as blocked; the stock fix is not yet confirmed on live prices.

## User-visible problem and preceding iteration

A review of two weeks of use (9–23 December 2026) found two watches that ran on schedule, logged no errors and could not do their job:

- The [stock watchlist](25-stock-watchlist.md) had never sent a drop alert.
- A scheduled [responsibility](54-responsibilities.md) had investigated nothing since 11 November, while every check was logged as a success.

[Journal 220](220-a-watch-says-when-it-could-not-check.md) made an investigation say when it could not see its source. It did not cover a check that never started an investigation.

## Evidence

Measured, from a read-only export of production tables:

- **Stock watch.** All 395 price comparisons since 16 October ended `below_threshold`, and `stock_alerts` had no rows. The largest fall seen was 0.42%, against thresholds of 3% and 5%. The stored previous close changed within the same day on 178 of the review's 179 symbol-days, which a real previous close cannot do.
- **Blocked watch.** One investigation paused on 11 November (`finding_missing`, run `4dd978a0`). The 175 checks in the window were all `success`. Of 518 schedule slots, 8 were ever investigated and about 510 were waiting.

Approximate: compared with the last price seen on the previous trading day, about 19 symbol-days since 16 October passed their threshold. That baseline is an intraday price, not the official close.

## Diagnosis and alternatives

**Stock watch.** The adapter sent `interval=1min` to the provider's `/quote`. By the provider's documentation (as read in the review), `previous_close` is the close of the bar before the requested interval, so it was the previous minute's close. The check that compares our figure with the provider's own percentage could not catch it, because that percentage uses the same bar. The same parameter had already distorted the 52-week range ([journal 60](60-stock-rules.md)); `previous_close` was not checked then.

- Chosen: send no interval. The default is one day. The quote's age comes from `last_quote_at`, the last one-minute candle, not from the bar.
- Not taken: reading the previous close from daily history. It costs a second credit per stock per day for a value the quote already carries.

**Extended hours.** The same request serves them, so they had the same fault. With daily bars a second case appears: before the open the latest bar is still the last session's, so its `previous_close` is one session too old. The monitor now uses that bar's close when the bar is dated before the extended quote. Extended hours are off in production. The history call always asked for daily or monthly bars and is not affected.

**Blocked watch.** `launch` starts nothing while an earlier investigation is unfinished, and a paused one stays unfinished until the owner acts. That rule is kept: paused work is never resumed automatically. The fault was in `check`, which wrote `success` once it had saved a slot, whether or not the slot could be used.

- Not taken: letting the next check close or replace a paused investigation. That decision belongs to the owner.
- Not taken: marking the source `degraded`. The source is fine, and a source that failed later would then send no notice.

## Implementation and review

- `src/stock-provider.ts`: the quote request sends no interval.
- `src/stocks.ts`: a pre-market price is compared with the last session's close.
- `src/responsibility-worker.ts`:
  - A check made while an investigation is paused is recorded as `blocked_by:<task id>` and does not advance `last_success`.
  - It adds no schedule slot. Mail, meetings and parcel changes are still saved, because each is a distinct thing to look at.
  - Only the newest slot of a schedule can start an investigation. Before this, about 510 waiting slots would have run in batches of 30, about 17 investigations over three days. Now one runs. Older slots stay as records.
  - The owner row is no longer locked on every tick for a watch that cannot launch.
- `src/responsibilities.ts`: list and history return `health` and `blocked_by`, read from live state so they clear when the task does. `blockedWatches` lists them for one owner.
- `src/miniapp-ui.ts`: shows the block and the task.

No schema change. Independent review is pending.

## Verification and outcome

Tested with invented fixtures. The stock tests cover a provider response whose `previous_close` follows the requested interval, and a pre-market price. The watch tests cover the recorded outcome, the reported health, no new slots while blocked, one investigation from a 60-slot backlog, and mail kept while blocked. They fail on the previous code.

Not measured: whether `last_quote_at` stays as fresh on the live plan at the daily interval. If it did not, checks would be logged as `stale`, not compared wrongly.

### Release closure — 24 December 2026

- **Merge.** [PR 605](https://github.com/akhilvuputuri/chief-agent/pull/605) was merged as `801112f4`. An ordinary release: no database or Compose change.
- **Review.** Independent review (a Claude Opus subagent that did not write the change, reading by SHA and running no tests) gave APPROVE on the merged head `cbeb878f`, with no blocking finding. This closes the "pending" above.
- **Release.** Run 51374487680 deployed `801112f4`; it finished at 15:55 UTC on 23 December.
- **Host.** Reported by the operator session, which read the host after the release: the release identifier was `801112f4`, the gateway was healthy, and there were no error-level log lines in the first minutes.
- **Measured in production** (read-only query, by about 17:30 UTC on 23 December, n = 1): the first check of the blocked watch after the release recorded `blocked_by:<task id>`. Earlier checks had recorded `success`.
- **Not yet measured.** The stock watch has only observations from outside its window so far, so whether the previous close holds steady through a trading day has not been observed, nor how fresh the quote time is at the daily interval. No block has been cleared yet. To check later: the three points in [follow-up](#follow-up-and-next-iteration).
- **Known, not built** (from the review):
  - Extended-hours quotes are now sent with the daily interval, but the provider documents that option only for intervals of 1 to 30 minutes. Resolve this before extended hours, off in production, are turned on.
  - A one-time schedule slot that falls due while its watch is blocked is not saved. The only watch in production runs on an interval.

> **Update, 25 December 2026: first day in use.** Read by the operator session with read-only queries at about 16:10 UTC on 24 December, after a day with three owner turns (14:46 to 15:09 UTC). Measured: all 11 checks of the blocked watch since the release recorded the blocked outcome. The stock fix was half achieved: the changes seen at the second poll looked right, but at the open the watch very likely still compared the previous session's figures. [Journal 263](263-first-day-evidence.md) has the evidence and the fix, live in `c2edc261` (PR 624). Still to come from [follow-up](#follow-up-and-next-iteration): a previous close that holds for a whole trading day, and what happens when the block is cleared.

> **Update, 25 December 2026: later reading.** Measured by the operator session with read-only queries: three more checks of the blocked watch recorded the blocked outcome. The market was closed on 25 December, so the change of [journal 263](263-first-day-evidence.md) has no reading yet.

## Follow-up and next iteration

After release:

- `stock_observations.prev_close` must stay constant for each stock through a trading day, with few `stale` decisions while the market is open.
- No `success` check should be recorded while the watch has a paused investigation.
- When the block is cleared, one investigation should start, not a series.
