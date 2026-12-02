# 212 — Why do helpers stop before they finish, and why can't Chief look something up itself?

Work date(s): 2026-12-02. Written/revised: 2026-12-02.
Status: released 2 December 2026 in `2927a00b` (PR 539). Phase 0, items 0.8 to 0.10 of [the upgrade plan](../chief-computer-plan.md). The owner's decision D2 there (helper allocations, which `AGENTS.md` says to keep unless asked) was taken as recommended when Phase 0 was approved.

## User-visible problem and preceding iteration

Four small things that each made Chief give up on an ordinary request:

1. **Helpers ran out before reporting.** On 30 November a web helper returned nothing: "The agent used its allocation before it reported." The weekly reviews record the same in 3 of 3, 5 of 5 and 2 of 10 web-helper runs.
2. **Every web lookup went through a helper.** The coordinator could not search or read a page itself, so a one-page question cost a delegation, a second model and a report check ([journal 204](204-email-search-redesign.md) made the same change for Gmail on 22 November).
3. **A long page could not be read past 24,000 characters.**
4. **A calendar read over 31 days was refused** with an unclassified error, and an interview was missed (weekly review, 22 November). An ordinary read also stopped at the first 100 events.

And one misleading reply: a message over 20,000 characters got "I could not finish that request… ask me to list your roles before retrying".

## Evidence

- **Measured (production events, read-only, 30 November):** one web helper stopped with `budget_exhausted` after 3 model calls and 93 seconds; one of its reads took 20 seconds and failed.
- **Measured (code at `495a2cc2`):**
  - `src/agents.ts`: a helper's allocation was `min(its manifest limits, the parent's remainder − 1 call / − 2 s)`. The web agent's manifest says 90 seconds, 6 model calls, 12 tool calls. Time is wall-clock and includes tool waits (`src/execution.ts`).
  - `plugins/registry.json` listed `web_search` and `web_read` under `delegated`, which withholds them from the coordinator.
  - `src/providers.ts` cut page text at 24,000 characters; `src/tools.ts` stored the cut text as the source, so `source_read` had nothing more to give.
  - `src/calendar.ts`: `throw new Error("Calendar range must be between 0 and 31 days")`, and one page of 100 events for an ordinary read.
- **Reported (weekly reviews of 17 October, 21 October and 22 November):** the helper counts above; the missed interview.
- **Reported (code and history analysis by a reader agent, 2 December; its sample of commit searches was about eight strings):** no recorded reason was found for the seventeen helper allocations, the 24,000-character cut or the 31-day range.

## Diagnosis and alternatives

Each is a limit added without an incident behind it, or a delegation rule that predates a capable coordinator.

- **Raise the helper limits.** Rejected: any fixed number per helper type is a guess, and the run already has one allocation for the whole request.
- **Remove the run allocation too.** Not done here. It is the one backstop left, it is high (15 minutes, 40 model calls, 100 tool calls), and the plan revisits it with replay data.
- **Add an `offset` to `web_read`.** Rejected in favour of storing the whole page: `source_read` already pages a stored source, so no new parameter is needed and the page is fetched once.

## Implementation and review

- **Helpers** (`lendable` in `src/execution.ts`, used by `src/agents.ts`, `src/research.ts`, `src/media.ts` and `src/alignment.ts`): every helper gets what its parent has left, less a reply reserve of 30 seconds, 2 model calls and 2 tool calls. The limits in the plugin manifests, and the fixed figures the media and job-alignment helpers carried, are no longer applied; the manifest fields stay because the schema requires them. The last-call notice and the report rules are unchanged.
- **Web tools** (`plugins/registry.json`, `src/context.ts`): `web_search` and `web_read` are no longer delegated, so the coordinator has them. One instruction line says to use them for a quick lookup and to delegate when a question needs many sources or can run beside other work. The web and research agents are unchanged.
- **Long pages** (`src/providers.ts`, `src/tools.ts`): the provider hands back the whole page; `web_read` stores it as the source and returns the first 24,000 characters with `totalCharacters`, `nextOffset` and a line saying to continue with `source_read`.
- **Calendar** (`src/calendar.ts`): any range with an end after its start; the refusal is a validation error; every read follows up to five pages of 100 events and says so when more exist.
- **Long message** (`src/agent.ts`, `src/telegram.ts`): the length check carries a code, and the Telegram reply says the message is over 20,000 characters and that nothing was started. The generic reply no longer tells the owner to "list your roles".

Tests: `tests/agents.test.ts` (a helper completes ten reads and a report within a roomy parent; a parent with only its reply reserve left does not start one; the existing last-call, partial and incomplete cases run with a parent sized to give the helper its old allocation), `tests/core.test.ts` (a long page read to its end through `source_read`), `tests/calendar-approval.test.ts`, `tests/telegram.test.ts`.

Review (2 December, Claude Opus 5.5, head `023f3a69`): approved, with one should-fix and nits.

- **Should-fix, taken:** the first version changed only the `findings/v1` helpers, while its notes said no manifest limit applied any more. The research helper (`src/research.ts`) and the media helper still used theirs, so the research helper, which the new instruction line points to for many-source questions, could still run out. The rule now lives in one function and all four helper paths use it, job alignment included.
- **Noted, not changed:** when a helper runs to the very end of a long allocation, the parent has at most 30 seconds for its reply; up to five pages of calendar events (500) can now enter one tool result; Telegram caps a text message at 4,096 characters, so the 20,000-character reply is reached mainly by voice transcripts and forwarded bundles.
- **Not taken:** the reviewer read journal 209's status line and index row as rewrites; the journal template asks for that update when evidence closes an entry.

The corrected head was reviewed again; see the release closure.

## Verification and outcome

- **Tested:** see the release closure once recorded.
- **Not measured:** helper outcomes in production after release (the next weekly review counts `budget_exhausted` by agent type); how often the coordinator now looks things up directly; whether a helper with more room spends it usefully.
- **Unchanged:** the run allocation; the responsibility (watch) pipeline, which has its own limits and tool scope and is dealt with in a later phase; `web_read` still goes through the reader service, so sites that block it still fail.

### Release closure — 2026-12-02

[PR 539](https://github.com/akhilvuputuri/chief-agent/pull/539) merged as `2927a00b`. An independent review (Claude Opus 5.5) approved head `023f3a69` with one should-fix, then approved the corrected head `2ad13233`. All 12 PR checks passed on that head. On main, `checks` run 46915101996 and `release` run 46915983537 succeeded.

Measured on the host over SSH, 2 December: `RELEASE_SHA` is `2927a00b` and the gateway is healthy. One Telegram connection reset was logged as a warning while the gateway restarted; nothing else. No owner message arrived before the next release, so no helper run or direct lookup was measured on it.

## Follow-up and next iteration

- Host hygiene (plan item 0.11), then the shell.
- Watch what helpers do with the larger allocation in the next weekly review (`budget_exhausted` by agent type, and model calls per helper run).
