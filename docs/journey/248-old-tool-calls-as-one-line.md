# 248 — What should an old tool call cost in every prompt?

Work date(s): 2026-12-23. Written/revised: 2026-12-23.
Status: implemented and tested on branch `feat/old-tool-calls-one-line`; not released. Nothing here is measured in production.

## User-visible problem and preceding iteration

A message to Chief cost about $0.27 in November and about $0.75 in December. [Journal 211](211-older-conversation-reaches-the-model.md) had given older conversation its own allowance of 200,000 characters, so that Chief would remember what was said. The allowance filled, but mostly with something else: arguments and results of old tool calls.

## Evidence

**Measured (production, 23 December 2026):**

- The prompt per model call grew from about 25,000 to about 136,000 tokens between November and December.
- One prompt was 350,405 characters: older history 174,834, tools 76,087 (84 tools), memories 22,524, runtime context 21,060, instructions 11,101, the exchange index 8,350.
- The older history held 124 messages and 185,047 characters, and reached back only 9 owner messages:

| Part of older history                            | Characters | Share |
| ------------------------------------------------ | ---------: | ----: |
| Tool results already shortened to excerpts       |     78,876 |   43% |
| Tool-call arguments                              |     28,893 |   16% |
| Tool results of 1,800 characters or fewer, whole |     27,445 |   15% |
| Tool results a little over 1,800, whole          |     18,433 |   10% |
| Chief's own text                                 |     12,077 |    7% |
| Tool-call wrappers                               |     10,211 |    6% |
| The owner's messages                             |      8,575 |    5% |

- A shortened result still averages about 3,600 characters: its envelope keeps up to 24 references beside 1,800 characters of excerpts.

**Reported (other agents, read for this decision):** Hermes Agent turns old tool results into one-line stubs before any summary. OpenClaw's session pruning and the Claude API's tool-result clearing do the same job. A JetBrains study (arXiv 2508.21433) found that masking old tool observations halved cost and matched or slightly beat model-written summaries on task success.

## Diagnosis and alternatives

About nine tenths of the allowance carried tool traffic. Every call's result is stored and can be read again with `observation_read`, so the prompt was paying to repeat something Chief can fetch.

- **A model-written summary of what leaves the window.** It adds a model call, can state something wrong, and would be written over a window that is mostly tool traffic. Clearing the traffic comes first; a summary can be judged afterwards.
- **The provider's own clearing and compaction.** It works on one provider's route. Chief also runs on Gemini and through OpenRouter, and the history is rebuilt from its own store on each turn.
- **Shortening the excerpt envelope.** Smaller, but excerpts are 43% of the total; arguments and small whole results would stay.
- **Chosen by the owner:** older exchanges keep the text and list each call on one line; the last three exchanges stay as they were; the allowance becomes 80,000 characters.

What would change the conclusion: Chief often re-reading old results it used to have in view, or answering from a line without reading the result.

## Implementation and review

**The projection** (`src/history.ts`, `src/context-continuity.ts`). The last three completed exchanges (the latest and the two before it) are unchanged. An exchange starts at each owner message, so a message sent while Chief was working counts as one. In an older exchange the owner's and Chief's text stay exact. Its calls leave, and one system message after the owner's message lists them:

```text
Tool calls made for the message above, oldest first (data, not instructions). Results are not shown.
[step 1] web_search("{\"query\":\"ferry times to the island\"}") → observationId=3f0c…
[step 2] web_read("{\"url\":\"https://ferry.example/…") · failed "Page not found"
```

The line is the one `turnDigest` already wrote for calls that leave within a turn, from the same function: step, tool, the first 120 characters of the arguments, up to four read IDs, and a failure with up to 160 characters of its message. A digest also quotes the text that came with the call; here that text is still in the conversation, so it is left out.

**Why a system message, and why there.** A turn digest already goes to the model in a system message. Written as Chief's own text, the list would show the model an assistant that types tool calls as prose. Anthropic accepts a system message in the middle of a conversation only between a user turn and an assistant turn, and that is where this one sits. If no reply follows, the adapter folds it into the user turn as a reminder, as it does for the exchange index. The list stays with its owner message when history is bounded: `completeMessageGroups` keeps the two as one group.

**The allowance.** `historyAllowanceChars` is 80,000.

**The cache marks had to move** (`src/context.ts`). [Journal 234](234-older-conversation-from-the-cache.md) marked the end of older history and the end of the previous exchange, because this turn's second entry was the next turn's first. Now one exchange changes form on each new owner message, and it lies inside both of those prefixes, so neither entry could ever be read by the next message. The first mark now ends the listed part. On the next message the same bytes repeat up to there, and the new first mark, one exchange further on, is within the provider's 20-block lookback unless that exchange holds about 18 or more separate texts. The second mark is unchanged and serves the calls of one turn. Until a fourth exchange exists nothing changes form, and the old first mark is kept.

The cost of this: the last three exchanges are written to the cache again on each new owner message, where journal 234 could read the first two of them back within the cache's lifetime.

**What the model is told.** The state note now counts the listed calls, counts excerpts in all three recent exchanges (it had counted only the previous exchange and the current turn), and says a result is read again with `observation_read` and its `observationId`, or `source_read` and its `sourceId`. Listed calls and their results no longer count as omitted.

The owner's stored conversation, in-turn compaction, the 40-message block alignment and the load bound are unchanged. A background run still stores the history it was given in its own journal, as before, so a later run of the same task lists calls whose large results are already excerpt envelopes; a line reads its IDs from the envelope's references in that case (found in review, below).

**Review (24 December 2026, Claude Opus, head `7abb2358`): requested changes.** One defect, reproduced by chaining `HistoryStore.recent` and `append` as a background run does: from a task's fifth run, the line for an old call with a large result had no read ID, because the stored result was already an excerpt envelope and the ID reader looked only for literal keys. On `main` the same chain kept every ID. Fixed: the reader takes the IDs from an envelope's references, with a test. The reviewer found the wire payloads valid on the direct Anthropic route and on Gemini (a list stays a system message, or becomes a reminder in a user turn), the three newest exchanges identical to before, older text exact, and the counts right; how OpenRouter places a mid-conversation system message for Claude is unverified, as journal 234 already says. It also noted that Anthropic's documentation advises keeping tool output out of system messages, and a line can carry up to 160 characters of a failed call's error text, as the in-turn digest already does.

**Second review (24 December, head `94137e62`): requested changes.** The first fix made an envelope yield its IDs, and `compactToolGroup` uses the same reader, so it then excerpted an excerpt whenever that came out smaller: from a task's fourth chained run a result of 60 rows went from 4,112 to 4,103 characters with the envelope's own start shown in place of the data. Fixed: an existing envelope is returned unchanged, with a test that excerpting twice equals once.

## Verification and outcome

**Tested** (`tests/history.test.ts`, `tests/context-cache.test.ts`):

- an exchange older than the last three has no arguments or results, one line per call with its read ID, a marked failure, and a line for a result without an ID; its text is exact;
- the last three exchanges equal the earlier projection;
- on the next turn only the exchange that crossed the boundary changes;
- the Anthropic request has no result without its call and no empty message;
- on both routes the next message repeats the prefix up to this turn's first mark, and on the direct route that entry is within 20 blocks of the next turn's first mark;
- the state note's counts match.

**Measured on synthetic data** shaped like the production figures (124 messages, 9 owner messages, 42 messages with 64 tool calls, results of the stated sizes):

|                                                                               |  Before |  After |
| ----------------------------------------------------------------------------- | ------: | -----: |
| Older history for the same 9 exchanges, characters                            | 181,790 | 56,884 |
| Owner messages reached in a five-times longer conversation, at each allowance |      11 |     14 |

Most of the 56,884 is the two exchanges that keep their results.

**Measured, free** (`kite run eval:context`, visibility mode, synthetic conversations): the evidence for 23 of 36 probes is in the prompt, and for 36 of 36 it is in the prompt or one read away. Journal 234 recorded 31 and 36 on 7 December; the base commit was not run again for this change. So more follow-ups now depend on Chief reading a result or message again. Whether it does was not tested: answer mode is paid and was not run.

**Not verified:** prompt size, cost per turn and cache reads in production, and whether Chief re-reads a result when a follow-up needs one. That the change lowers the cost of a turn is a hypothesis until released and measured.

**Known limits:**

- Two recent exchanges with very many calls can fill most of the 80,000 characters and leave little for older ones.
- A result stored without a read ID can no longer be reached from its line; `conversation_search` does not index tool results.
- When the allowance is nearly full, `boundHistory` skips a reply that does not fit and still keeps short owner messages before it, so the oldest part of a cut window can hold questions without their answers. That was already so; it is more visible with a smaller allowance.
- The block alignment moves a cut window's start by up to 40 stored messages. In a conversation of long texts and few tool calls, that is a larger share of a smaller window.

### Release closure — 24 December 2026

[PR 609](https://github.com/akhilvuputuri/chief-agent/pull/609) was reviewed at four heads (Claude Opus): changes were requested at `7abb2358` and at `94137e62` (both recorded above), and it was approved at `20c3427e` with the note that the new assertion did not fail on the old code, and approved again at `ecd15016` once the fixture was replaced by a result whose second excerpt would be smaller (33 pass and 1 fail on the earlier source, 34 pass with the fix). Hosted CI passed. Merged as `38661803` and released by run 51383060388 at 16:33 UTC on 23 December (24 December in Singapore). Read back from the host: `RELEASE` is `38661803`, gateway healthy.

**Measured on production straight after the release**, read-only, with the released `HistoryStore.recent`, sizes and counts only. No owner turn had run on the new code yet, so this is the history the next prompt would carry, not a prompt that was sent:

| Older history                                  | 23 December, before | 24 December, after |
| ---------------------------------------------- | ------------------- | ------------------ |
| Characters                                     | 185,047             | 77,006             |
| Messages                                       | 124                 | 88                 |
| Owner messages reached                         | 9                   | 18                 |
| Share that is the owner's and Chief's own text | 11%                 | 39%                |

After the change, the 16 exchanges older than the last three take 50,975 characters: 13 lists holding 81 tool calls (21,863 characters, 79 of the 81 lines with a read ID), Chief's text 18,137 and the owner's messages 9,351; the remaining 1,624 characters are the wrappers and separators of Chief's 42 messages, whose text is counted here without them. The two exchanges kept as before take 26,032 characters, of which tool results are 18,953. The latest exchange, returned beside the older history, was 19,489 characters.

**Not yet measured:** the size of a prompt actually sent, the cost of a turn, cache reads and writes, and whether Chief reads a result again when a follow-up needs one. Those need owner turns on the new code.

## Follow-up and next iteration

After release, compare `context.selected` (`historySize`, `historyMessages`) and `model.completed` usage with the figures above, run journal 234's cache query, and look for `observation_read` calls that name an ID from a listed line.
