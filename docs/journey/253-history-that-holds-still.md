# 253 — Why did a new owner message still miss the cached conversation?

Work date(s): 2026-12-23 to 2026-12-24. Written/revised: 2026-12-24.
Status: tested, not released. Nothing here is measured in production yet; the queries below are how it will be.

> **Update, 24 December 2026 ([release closure](#release-closure--24-december-2026)):** released on 23 December (UTC) in `9f29830c` (PR 612). No owner conversation turn had happened on it by about 17:30 UTC on 23 December.

## User-visible problem and preceding iteration

[Journal 234](234-older-conversation-from-the-cache.md) moved the changing exchange index out of the way and marked the conversation for the provider's cache, expecting the next owner message to read it back. Two weeks of use showed that it seldom did, so the owner paid for the same conversation again on most messages. [Journal 248](248-old-tool-calls-as-one-line.md), released while this was being built, made that conversation much smaller: exchanges before the last three list their tool calls one per line, and the allowance is 80,000 characters. It left in place how the start of the history is chosen, which is what this entry is about.

## Evidence

From the review of 9 to 23 December 2026 (72 owner turns, Claude Opus 5.5, sizes and hashes only):

- **Measured (production events, before journal 248):** 39 first calls came within 5 minutes of the previous main-model call. 8 of them read the conversation from cache.
- **Code-confirmed, still so after journal 248:** `boundHistory` filled the allowance from the newest message back on every turn. History sits at its allowance, so each turn pushed the start forward. A reply that did not fit was skipped while smaller, older groups were still added, which left owner messages without their answers and could move the start backwards. The 40-ordinal alignment in `src/history.ts` ran after that and could not repair it.
- **Measured offline (journal 248's code replayed over the exported conversation):** on 22 of 39 warm turns the part that should be read back from cache, the exchanges that list their calls, was not the same as on the turn before. On 6 of them the start had moved backwards.
- **Measured offline:** the exchange index is still redundant. 1,108 of the 1,152 owner messages in the range it covers (the 16 before the previous one) were already in journal 248's window, and all of them on 67 of 72 turns.

## Diagnosis and alternatives

A cache entry covers the exact bytes from the beginning. History opens the conversation, so a change at its old end loses everything after it, wherever the marks are.

**Chosen: two marks and a forward walk.** History grows until it passes 120,000 characters and is then cut back to journal 248's 80,000 in one step. `windowStart` goes through the exchanges oldest first and repeats the decision of every turn so far, so the start follows from what is already stored and nothing new needs storing.

- **Each turn is judged by what it sent.** An exchange counts with its calls and results while it was one of the last three, and with a line per call afterwards. Without that, a later turn could decide differently about an earlier one.
- **A cold turn cuts too.** When a turn starts more than 5 minutes after the last one ended, nothing cached can be read and the whole conversation is written again wherever it starts. That is the free moment to cut back to the low mark. The lifetime, `cacheLifetimeSeconds`, sits beside the marks. It is Anthropic's default, which the code relies on without asking for it, and must follow the provider's.
- **Judged from stored times only.** A turn began when its input was received (`conversation_inputs.received_at`), and the one before it ended when its messages were stored (`conversation_messages.created_at`). The stored time alone could not serve: a warm turn that ran for ten minutes would look cold to the next one and move the start. The clock is never consulted, and history is loaded once per turn, so every call of a turn has the same start.
- **The walk needs an origin.** Reading the whole conversation on every message would grow without end. The origin is the last multiple of 500 message ordinals with at least 500 messages after it, inside the existing bound of 1,000 messages. The walk from a new origin can choose a different start, a little later or a little earlier, until a cut brings the two together. So an origin step can move the start once, backwards included, at the cost of one cache miss. The replay below did not show a backward move; a reviewer's simulation of the earlier version without the cold cut showed one, of two messages.
- **No holes.** An exchange is kept or left out whole. One larger than a mark on its own stays while it is the newest older exchange, then leaves whole. The index lists it with its read IDs.
- **Not chosen: storing the start with each turn.** It would avoid the origin, at the cost of state that a deleted or edited conversation could contradict.

**The index covers only what the history does not.** It now lists exchanges before the window's first message, or nothing when the whole conversation is sent. What it alone gave for exchanges in the window was their date, topic and feed item, and which replies were background updates (a routine's report, a job result) rather than answers. Each earlier owner message in the request now opens with the first three: `[Earlier message, Mon, 28 Sept 2026, 14:00 Singapore time · thread=42 · feed=news:…]`. A reply stored by another run than the owner message before it opens with `[Background update, … Singapore time]`. A message whose stored text already names its source and time ([journal 255](255-what-reaches-the-owner.md)) gets no second label. Labels are fixed when the message is stored, so the text repeats exactly. The "N back" count is gone from index lines, because it changed on every message. The index stays just before the owner's current message, after both conversation marks.

**Labels are presentation, not history.** Loaded history keeps the stored text and carries the labels beside it (`historyLabels`); `context()` writes them into the main model's request and nowhere else. The first version put them in the loaded text. Independent review found that this silenced the pushback question of [journal 133](133-implicit-redirect-feedback.md): it compares the loaded request with the stored one, so with a label in front they never matched, no `turn.redirect` was recorded and the nightly learner would have lost the signal.

## Implementation and review

- `src/context.ts`: `windowStart` is the walk; `historyAllowanceChars` (80,000) is the low mark and the new `historyHighChars` (120,000) the high mark. `context()` applies the same walk to the projected history through `boundHistory`, which leaves an already chosen window as it is.
- `src/history.ts`: the walk's origin, which turns began cold, the labels, and `start`, the window's first ordinal. The 40-ordinal alignment is removed. The raw read bound rises from 1.2 to 6 million characters, because the walk needs every message from its origin and 1,000 production messages hold about 2 million.
- `src/conversation-state.ts`, `src/context-continuity.ts`: the index takes only rows before that ordinal; `historyLabel` writes the opening line.
- `src/agent.ts`: passes the input ID in and the labels and ordinal on, and records the ordinal as `startOrdinal` in `history.loaded`.

A first version was built and reviewed on the 200,000-character history of journal 211, with marks of 200,000 and 300,000. The reviewer asked for the label change above, for background updates to keep their label, and for the wording on backward moves. It was then fitted to journal 248's projection.

## Verification and outcome

- **Tested:** `tests/context-cache.test.ts` stores a long uneven conversation and sends 40 owner messages one at a time through the real history, index and context code, with a two-hour pause before every sixth and a ten-minute run every fifth. It asserts that the exchanges that list their calls are byte-identical to the turn before except at a cut, that at most two cuts fall on warm turns, that a cold turn starts within the low mark, that reading the same history twice gives the same start, that the start does not move back in that conversation, that no owner message is missing in between, and that the index never lists an exchange the history holds. `tests/context-continuity.test.ts` covers the walk alone.
- **Tested:** `tests/effort.test.ts` runs a pushback message after a stored exchange through `Assistant`: the main model's request holds the label, the question gets the owner's own words, `turn.redirect` is recorded and no stored message contains a label. It failed on the first version. `tests/conversation-state.test.ts` covers a background update.
- **Tested, free:** `kite run eval:context` gives the result journal 248 recorded: 23 of 36 probes with the evidence in the prompt, 36 of 36 there or one read away.
- **Measured offline (72 production turns replayed, journal 248's code against this change on top of it).** Warm means the turn's input was received within 5 minutes of the end of the turn before it.

|                                                                            | Journal 248 | With this change |
| -------------------------------------------------------------------------- | ----------: | ---------------: |
| Warm turns that repeat the previous turn's listed exchanges exactly, of 39 |          17 |               37 |
| Cold turns that do, of 32 (worth nothing, the cache has expired)           |          15 |               25 |
| Start moved on a warm turn, of 39                                          |          22 |                2 |
| Start moved on a cold turn, of 32                                          |          17 |                7 |
| Moves backwards                                                            |          14 |                0 |
| Average older history, characters                                          |      69,500 |           73,400 |
| Largest older history, characters                                          |      78,700 |          116,300 |

- **Simulated, not measured:** what the first calls of those 72 owner turns would cost, at a constant effort level (PR 608), in a cost model that replays the real call times against a model of the cache: **$21.13 with journal 248, $19.59 with this change**, about 7% less. The model assumes the provider's lookback always reaches the earlier entry, and leaves the later calls of a turn at their real cost. Those are the same on both sides, so all main-model spend goes from $36.46 to $34.92, a figure that overstates the total, because journal 248 also makes later calls smaller. The dollar effect is small because journal 248 already shrank what is written again.
- **Not measured:** production cache reads, cost, latency, and whether seeing dates improves answers.

### How to measure it after release

1. Run the query in [journal 234](234-older-conversation-from-the-cache.md#verification-and-outcome) with the release time set. The row to read is `under 5 min` with `effort_changed` false: `mean_cached_share` should rise. The last three exchanges are always written again (journal 248), so it will not reach the whole prompt.
2. The share of first calls within 5 minutes that read the conversation from cache. It was 8 of 39 before journal 248. Tools and instructions are about 47,000 tokens, so clearly more than that (here 52,000) means some of the conversation was read; check the threshold against a cold turn's second call if tools or instructions have changed:

```sql
WITH calls AS (
  SELECT e.user_id, e.run_id, e.created_at,
         coalesce((e.data->'usage'->'prompt_tokens_details'->>'cached_tokens')::bigint, 0) AS cached,
         row_number() OVER (PARTITION BY e.run_id ORDER BY e.id) AS step,
         lag(e.created_at) OVER (PARTITION BY e.user_id ORDER BY e.id) AS previous_at
  FROM events e
  WHERE e.type = 'model.completed'
    AND e.data->>'model' ILIKE '%claude-opus%'
    AND e.created_at > now() - interval '30 days'
    AND e.run_id IN (SELECT run_id FROM conversation_inputs WHERE run_id IS NOT NULL)
)
SELECT created_at >= timestamptz '2026-12-24 00:00+08' AS after_release, -- set the release time
       count(*) AS warm_first_calls,
       count(*) FILTER (WHERE cached > 52000) AS read_conversation
FROM calls
WHERE step = 1 AND created_at - previous_at < interval '5 minutes'
GROUP BY 1 ORDER BY 1;
```

3. How often the start moves. On warm turns it should be rare (2 of 39 in the replay), and a move back should be rarer still (an origin step, at most once per 500 messages):

```sql
WITH loaded AS (
  SELECT id, user_id, created_at, (data->>'startOrdinal')::int AS start,
         lag((data->>'startOrdinal')::int) OVER (PARTITION BY user_id ORDER BY id) AS previous
  FROM events
  WHERE type = 'history.loaded' AND data->>'source' = 'conversation' AND data ? 'startOrdinal'
)
SELECT l.created_at - p.at <= interval '5 minutes' AS warm,
       count(*) AS turns,
       count(*) FILTER (WHERE l.start > l.previous) AS cuts,
       count(*) FILTER (WHERE l.start < l.previous) AS moved_back
FROM loaded l
CROSS JOIN LATERAL (
  SELECT max(e.created_at) AS at FROM events e
  WHERE e.user_id = l.user_id AND e.type = 'model.completed' AND e.id < l.id
    AND e.run_id IN (SELECT run_id FROM conversation_inputs WHERE run_id IS NOT NULL)
) p
WHERE l.previous IS NOT NULL
GROUP BY 1 ORDER BY 1;
```

### Release closure — 24 December 2026

- **Merge.** [PR 612](https://github.com/akhilvuputuri/chief-agent/pull/612) was merged as `244f30f7`. An ordinary release: no database or Compose change.
- **Review.** Independent review (a Claude Opus subagent that did not write the change, reading by SHA and running no tests) gave REQUEST CHANGES on `ed1bfc51`, the version before the fit onto journal 248 (described above), then APPROVE on the merged head `0d69a9b2`, reviewed as a whole.
- **Release.** Its own release, run 51391768757, stopped at the check that the commit is still the head of `main`, because `main` had moved. It went live in `9f29830c`, run 51391984055, which finished at 17:17 UTC on 23 December.
- **Host.** Reported by the operator session, which read the host after the release: the release identifier was `9f29830c`, the gateway was healthy, and there were no error-level log lines in the first minutes.
- **Not yet measured.** No owner conversation turn had happened on it by about 17:30 UTC on 23 December. So cache reads, the start of the history and `turn.redirect` have not been seen in production. To check later: [the queries above](#how-to-measure-it-after-release), with the release time set to 17:17 UTC on 23 December (01:17 on 24 December in Singapore), not the placeholder in the second query. Whether the provider's lookback reaches the earlier cache entry can only be seen there.
- **Known, not built** (from the review): if a request is so large, near 1.08 million characters, that the headroom check forces older history out, those exchanges are in neither the window nor the index.

> **Update, 25 December 2026: first day in use.** Read by the operator session with read-only queries at about 16:10 UTC on 24 December, after a day with three owner turns (14:46 to 15:09 UTC). Measured: the start of the history moved on each of the three turns (n = 3). All three began cold, and a cold turn is meant to cut back, so this is the designed behaviour. There was no warm turn, so nothing yet shows whether the start holds or the cache is read. [The queries above](#how-to-measure-it-after-release) remain to be run on warm turns.

## Follow-up and next iteration

- The first turn after release writes the whole conversation once, because every earlier owner message gains its opening line.
- If the provider or its cache lifetime changes, `cacheLifetimeSeconds` has to change with it.
- A reply that is still waiting for delivery confirmation is hidden from history and appears once confirmed, and a script's message can be stored while a turn is running. Either changes an exchange a turn has already counted, which can cost one miss.
- The index now changes only when the window moves, so it could sit before the history and be cached too. Not done here.
