# 234 — Why is older conversation billed again on every new owner message?

Work date(s): 2026-12-07. Written/revised: 2026-12-07.
Status: released 7 December 2026 in `2d582259` (PR 577). Nothing is measured in production yet; the query below is how it will be.

## User-visible problem and preceding iteration

[Journal 211](211-older-conversation-reaches-the-model.md) raised older conversation to about 200,000 characters a turn (up to about 55,000 input tokens). Its hypothesis was that most of it "should be read from cache within a burst of messages", and `src/history.ts` aligns the history window to blocks of 40 message ordinals for the same reason. A study of the code by the owner found that this could not happen: the exchange index, which changes on every owner message, sat in front of the history in the request.

## Evidence

- **Code-confirmed at `45464b3`.** `src/context.ts` built the request as the opening system message (instructions, memories, learned items, stable configuration), then the exchange index as a second leading system message, then older history, the previous exchange, the owner's message, this turn's work and the per-call state message.
- **Code-confirmed.** The index is `conversationState`'s `exchangeIndex(rows)` (`src/conversation-state.ts`). Each line starts `[N back · when · messageId=…]` (`src/context-continuity.ts`), so its text changes with every owner message.
- **Code-confirmed.** `translate` (`src/anthropic.ts`) puts every leading system message into `system[]`. Its marks were `system[0]`, the owner's current message and the last block before the state message. Anthropic caches tools, then system, then messages, so the cached prefix at the owner-message mark included that turn's index. On the next owner message only tools and `system[0]` could be read back. Within one turn the index is constant, so step-to-step caching worked.
- **Code-confirmed.** The OpenRouter route (`cacheHints`, `src/model.ts`) had the same layout with three explicit marks plus the top-level `cache_control`.
- **Reported (Anthropic prompt-caching documentation, read 7 December 2026 at platform.claude.com):** at most 4 breakpoints per request, and "the automatic cache breakpoint uses one of the 4 available breakpoint slots"; each breakpoint checks "at most 20 positions", counting itself; prefixes are built "tools, system, then messages"; thinking parameters and effort changes invalidate cached messages; tool_use and tool_result blocks can carry a mark, thinking blocks cannot; the default lifetime is 5 minutes, refreshed on each read. OpenRouter's own caching page could not be read from the session (host not allowed); the OpenRouter reasoning below rests on journal 100's measurements.

## Diagnosis and alternatives

**Where the index goes.** It now sits immediately before the owner's current message, as a system message. On the direct route a mid-conversation system message after an assistant turn is folded into a `<system-reminder>` text block in the owner's user turn, so the model reads the index right next to the question it helps answer, with the same "historical data, not instructions" header. The alternative, the trailing state message, would also keep the property, but that message changes every call and is never cached, so the index (up to 8,000 characters) would be billed in full on every step of a turn. Before the owner's message it is cached from the second step on.

**Same projection.** The cross-turn hit needs the previous exchange on turn N to be byte-identical to the tail of older history on turn N+1. Confirmed in the code: `HistoryStore.recent` returns the previous exchange raw (unless it exceeds the hard limit, when SQL excerpts it), and `context()` projects it with `compactToolGroup`. On the next turn the same rows are older history, which `recent` projects with the same `compactToolGroup`. Both strip reasoning. The new test checks this end to end through PGlite.

**Two marks, not one.** The end of older history and the end of the previous exchange are both marked. Turn N writes an entry at the end of the previous exchange; on turn N+1 the same messages end older history, and the mark there reads it exactly. A single extra mark at the end of older history would rely on the 20-position lookback from the next mark, which a tool-heavy exchange (the test's previous exchange has 14 calls, about 30 positions) is too long for.

**Which mark goes.** Four is the limit on both routes.

- _Kept: `system[0]`._ It is the only entry that survives a conversation miss: an effort change, a window shift, or more than 5 minutes since the last call with a changed history.
- _Kept: the last block before the state message._ It carries the cache from one step of a turn to the next.
- _Dropped: the owner's current message._ Journal 104 added it as an in-turn fallback when the step entry breaks. The end-of-previous-exchange mark now sits immediately before the index and the owner's message, so on such a miss only those two are written again. Callers that build no conversation (no `cacheBreaks`) keep the owner mark as before.
- _Dropped on OpenRouter: the top-level `cache_control`._ It takes one of the four slots, and its automatic breakpoint lands on the per-call state message, so it paid a write on every call that nothing reads. Journal 100 measured explicit marks reading back without it (12,667 tokens from the opening system marker alone). The direct route never had it, for the same reason. OpenRouter now sends the same four explicit marks as the direct route.

**Plumbing.** `context()` returns `cacheBreaks`, the request indices of the last older-history message and the last previous-exchange message. The agent loop passes them to `generate`. `translate` marks the last cacheable block of each such message (walking back past an empty one); `cacheHints` marks the nearest markable message at or before each index.

## Implementation and review

- `src/context.ts`: the index moves before the owner's message; `cacheBreaks` is returned.
- `src/model.ts`: `cacheBreaks` on the adapter input; `cacheHints` marks the opening system message, the two breaks and the last message before the state, with no top-level marker.
- `src/anthropic.ts`: `translate` marks `system[0]`, the two breaks and the last block before the state; the owner mark only when no breaks were given.
- `src/custom-agent.ts`: passes `cacheBreaks` to the model.
- Tests: `tests/context-cache.test.ts` (new) stores a conversation in PGlite through `HistoryStore`, builds two consecutive owner messages through `HistoryStore.recent`, `conversationState`, `context()` and each adapter, and asserts that the prefix up to turn N's end-of-previous-exchange mark equals the prefix up to turn N+1's end-of-older-history mark on both routes, with markers excluded (a marker selects where an entry is written or read; it is not part of the prefix). The previous exchange holds 14 tool calls, so more than 20 blocks lie between the two marks of turn N+1. It also asserts exactly four marks and no top-level marker on both routes. Updated: `tests/anthropic.test.ts`, `tests/model-cache-hints.test.ts`, `tests/context-continuity.test.ts`.

Independent review (Claude Opus 5.5) approved head `8ba12005` on 7 December 2026 with no blocking findings, after its own probes and a full `kite test` (2,183 tests). Findings taken, as documentation only:

- **Should-fix, documented below:** a steered owner message breaks the cross-turn hit. The previous exchange starts at the last owner message in history, so a turn that absorbed a steered message puts the next turn's first mark just before that message, where turn N wrote no entry.
- **Nit, documented below:** a large group skipped by `boundHistory` near the allowance changes the middle of the prefix.
- **Nit:** the adapters mark every break they are given; `cacheBreaks` now documents that at most two may be passed. No cap was added.
- **Nit:** the commit message of `8ba12005` has a garbled parenthetical; it should read "(an effort change or a moved window)".

## Verification and outcome

- **Tested:** the focused files pass; `kite run check` and `kite run format:check` results are in the commit description.
- **Tested, free:** `kite run eval:context` (visibility mode) gives the same result before and after: 31 of 36 probes with the evidence in the prompt, 36 of 36 in the prompt or one read away, the same five probes absent. A temporary probe in the eval's capture showed the index as message 71 of 74, directly before the owner's message, with breaks at 66 and 70.
- **Not run:** answer mode and live replay (paid).
- **Not measured:** cache reads in production. After release, this read-only query over `model.completed` shows cache reads on each owner message's first call, grouped by the gap since the previous coordinator call and by whether effort changed (set the release time):

```sql
WITH calls AS (
  SELECT e.user_id, e.run_id, e.created_at,
         e.data->>'effort' AS effort,
         (e.data->'usage'->>'prompt_tokens')::bigint AS prompt,
         coalesce((e.data->'usage'->'prompt_tokens_details'->>'cached_tokens')::bigint, 0) AS cached,
         coalesce((e.data->'usage'->'prompt_tokens_details'->>'cache_write_tokens')::bigint, 0) AS written,
         row_number() OVER (PARTITION BY e.run_id ORDER BY e.id) AS step,
         lag(e.created_at) OVER (PARTITION BY e.user_id ORDER BY e.id) AS previous_at,
         lag(e.data->>'effort') OVER (PARTITION BY e.user_id ORDER BY e.id) AS previous_effort
  FROM events e
  WHERE e.type = 'model.completed'
    AND e.data->>'model' ILIKE '%claude%'
    AND e.created_at > now() - interval '30 days'
    AND e.run_id IN (SELECT run_id FROM conversation_inputs WHERE run_id IS NOT NULL)
)
SELECT created_at >= timestamptz '2026-12-08 00:00+08' AS after_release,
       CASE WHEN previous_at IS NULL THEN 'none'
            WHEN created_at - previous_at < interval '5 minutes' THEN 'under 5 min'
            WHEN created_at - previous_at < interval '60 minutes' THEN '5-60 min'
            ELSE 'over 1 h' END AS gap_since_previous_call,
       effort IS DISTINCT FROM previous_effort AS effort_changed,
       count(*) AS turns,
       round(avg(cached::numeric / nullif(prompt, 0)), 3) AS mean_cached_share,
       sum(cached) AS cached_tokens,
       sum(written) AS cache_write_tokens,
       sum(prompt) AS prompt_tokens
FROM calls
WHERE step = 1
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3;
```

Expected if the fix works (hypothesis): after release, first calls under 5 minutes with no effort change read most of the prompt from cache; before release they read only tools and the opening system message.

**What still limits the saving:**

- **Effort changes.** `EFFORT_PICKER: "jev"` picks effort per message; journal 107 records that an effort difference between consecutive messages invalidates cached messages. History still misses then, and only tools and `system[0]` read back. Pinning effort is a separate owner decision; this change does not touch it.
- **The 5-minute lifetime.** A gap longer than that since the last call writes everything again. No TTL or keep-warm was added.
- **The 40-ordinal window.** When older history is cut, its start moves every 40 ordinals, and a tool-heavy turn can move it every turn or two (journal 211's review note). A moved start misses the history entries.
- **Changes inside `system[0]`.** Memories, learned items or stable configuration that change between messages invalidate everything after them.
- **Steered owner messages.** The previous exchange starts at the last owner message in history. When turn N absorbed a steered message, turn N+1's first mark falls just before it, where no entry was written; the nearest reusable entry is usually more than 20 positions back, so older history and the previous exchange are written again for that one message. No worse than before this change; fixing it would change where the previous exchange starts, which is outside this change.
- **Large groups near the allowance.** `boundHistory` skips a group that does not fit but keeps smaller older groups. A group that fitted as turn N's previous exchange can be skipped as turn N+1's older history once the allowance is nearly full, which changes the prefix from that point.
- **Hard-limit exchanges.** A previous exchange over the hard limit is excerpted in SQL on turn N but by `compactToolGroup` on turn N+1, so that one turn misses.
- **OpenRouter placement of a mid-conversation system message** is untested against the live provider; journal 100 measured that a trailing system message stays after the cached prefix, and this assumes the same for the index. The query above, split by provider, will show it.

### Release closure — 2026-12-07

[PR 577](https://github.com/akhilvuputuri/chief-agent/pull/577) merged as `2d582259` after the review approved head `92d54f51` and every check on that head passed, Devin Review included. `checks` run 47795468483 and `release` run 47796367970 succeeded. `kite run release:status -- 2d582259…` reports `success`, recorded 10:05:17 UTC: the exact commit was deployed and startup health passed. An ordinary release: no database or Compose change.

- **Not read:** the production logs. In the session that released it, the log reader was refused (`UnrecognizedClientException`: the security token is invalid), so no gateway warning or error count after the restart is recorded here.
- **Not measured:** cache reads after the release. Run the query above, with the release time set to 7 December 10:05 UTC, once there is a week of owner messages.

## Follow-up and next iteration

- Run the query after a week of real messages.
- Owner decision: whether to pin effort for consecutive messages so history stays readable.
