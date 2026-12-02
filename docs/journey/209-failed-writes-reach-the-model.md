# 209 — Why did one rejected schedule stop every write for two days?

Work date(s): 2026-11-30 to 2026-12-02. Written/revised: 2026-12-02.
Status: released 2 December 2026 in `495a2cc2` (PR 537). The stuck call on production was settled by hand on 2 December. This is the first change of [the upgrade plan](../chief-computer-plan.md) (Phase 0, items 0.1 to 0.6).

## User-visible problem and preceding iteration

On 30 November the owner asked Chief to watch for an event and tell them when it happened. Chief replied with a generic stop message, then refused two later attempts and a live check, and never sent the alert. From that request until 2 December every write Chief attempted for the owner was refused.

This is the fourth time one uncertain call has frozen later writes: an approved Calendar event ([journal 43](43-calendar-stuck-uncertain.md)), a rejected Calendar draft ([45](45-calendar-draft-duration-uncertain.md), [46](46-calendar-draft-self-settlement.md)) and a refused coding reply ([92](92-uncertain-coding-write-lock.md)). Each earlier fix added a settler for one tool. Those settlers still work; this failure came through a tool that had none.

## Evidence

- **Measured (production logs and database, read-only, 30 November):**
  - 06:08 UTC: `responsibility_create` finished in 50 ms with `TOOL_FAILED`, state `uncertain`, and the run stopped as `failed`. The stored arguments had `schedule: "every 15m"`.
  - 06:17 and 06:23 UTC: `responsibility_create` and `agent_run` were each refused with `WRITE_BLOCKED`.
  - The saved conversation holds the first call with no tool result after it: the model was never sent the reason.
  - No approval, receipt of success or responsibility row existed for the run. Postgres logged no error.
- **Measured (code at `8cd2e6ff`):**
  - `src/schedule.ts` threw a plain `Error` for an interval under 60 minutes. `daily.ts` and `routines.ts` wrap the parser's errors as validation failures; `responsibilities.ts` did not.
  - `src/custom-agent.ts` marked any dispatched non-read call that failed with `TOOL_FAILED` as uncertain and stopped the run before appending the tool result.
  - `src/agent.ts` refused every non-read operation while the owner had any uncertain call, and the loop then refused every later write and every delegation in the turn.
  - `toolError` replaced every unclassified message with one fixed sentence.
- **Reported (weekly reviews of 17 October, 21 October and 22 November):** generic tool errors the model could not act on appear in all three.
- **Measured (operator action, 2 December):** the one uncertain call was set to `failed` with a reconciliation record and a `runtime.call_reconciled` event, after checking that its run had stopped and that no approval or responsibility existed. Zero uncertain calls remained.

## Diagnosis and alternatives

Four causes, each sufficient to turn a bad argument into a lasting outage:

1. **The parser's rejections were not validation errors.** Two callers compensated; the third did not.
2. **Every unclassified failure of a write was treated as an unknown outcome.** That is only true when another service holds the result. A write that touches Chief's own tables can be read back with the tools the model already has.
3. **The model was not told.** The turn ended before the result reached it, and when a failure did reach it the text carried no reason.
4. **One unknown outcome locked everything.** The lock covered all writes for the owner across runs, and inside a turn it also stopped delegation.

Alternatives considered:

- **Add a settler for `responsibility_create`.** This is what journals 46 and 92 did for their tools. It would leave about 60 other write tools one unclassified error away from the same outage.
- **Wrap the parser call in `responsibilities.ts`.** Fixes this path only; the next caller repeats it.
- **Remove the uncertain state.** Rejected: for a write to another service, a failure with no classified reason really does leave the outcome unknown, and repeating it can duplicate an outside effect.

## Implementation and review

- **Schedule parser** (`src/schedule.ts`): every rejection is a `ToolValidationError`, including an unparseable date and cron-parser's own exceptions.
- **Failure reason** (`src/tool-errors.ts`): `TOOL_FAILED` carries the failing code's own message: whitespace collapsed, cut to 600 characters, the host's own secret values and credential shapes removed, and marked as text that is never instructions. This follows what `BROWSER_REFUSED` already does.
- **The host's secret values** (`src/secret-values.ts`): at startup the gateway records the value of every environment variable whose name contains KEY, TOKEN, SECRET, PASSWORD or CREDENTIALS, the password in `DATABASE_URL`, and the strings inside a JSON secret. A failure reason has each of them replaced by exact match before the pattern scrubber runs. A database password or an encryption key has no recognisable shape, so patterns alone would miss it.
- **Receipts are unchanged** (`src/tools.ts`): a tool receipt still stores the code and the fixed sentence, never the failing code's text. An existing test (`tests/work.test.ts`) asserts that provider text does not reach a receipt; the first version of this change broke it and was corrected. The reason is stored where the model's tool results are stored: `runtime_calls.result`, the conversation history and, scrubbed again, traces.
- **Scrubber** (`src/trace-scrub.ts`): a Telegram bot token inside an API URL (`/bot<id>:<secret>/`) was not matched, because the pattern needs a word boundary and there is none after `bot`. A new test for the failure reason found this. It also affected traces.
- **What can be uncertain** (`externalWrites` in `src/execution.ts`): Reader writes, the coding requests that start or steer work, the Calendar draft (unchanged, it settles itself), IBKR writes and the signed-in gathering browser. An operation is listed only if repeating it could duplicate an effect outside Chief. An unclassified failure of one of these is recorded as uncertain and returned to the model with a note that the outcome is unknown. Any other write is recorded as failed and returned to the model.
- **The turn continues** (`src/custom-agent.ts`): only a failure to record a result still stops the run.
- **The lock** (`src/agent.ts`, `src/custom-agent.ts`): checked only for `externalWrites`, and an uncertain call blocks only further calls of the same operation. A pending Reader operation holds back only Reader writes. Inside a turn a refusal is remembered for that operation; when a delegated agent's write is refused, only a second delegation to the same agent type is refused.
- **Restart recovery** (`recoverRuntime`): an interrupted write is uncertain only if it is in `externalWrites`; otherwise it is `interrupted`.
- **Operator command** (`src/uncertain-cli.ts`): `list` and `settle <call-id> failed|success "<basis>"`, run inside the gateway container. It writes the same reconciliation record and event as the settlers and refuses a call whose run is still running.

Tests: fourteen existing tests asserted the old behaviour and were rewritten to the new rules (`tests/custom-runtime.test.ts`, `tests/agents.test.ts`, `tests/links.test.ts`, `tests/coding-settlement.test.ts`, `tests/coding-automation.test.ts`, `tests/stocks.test.ts`, `tests/preparation-chain.test.ts`, `tests/history.test.ts`). New tests cover the failure reason, pattern and exact-value scrubbing, the outside-write path, restart recovery, the operator command, every parser rejection and the 30 November request (`tests/custom-runtime.test.ts`, `tests/responsibilities.test.ts`, `tests/uncertain-cli.test.ts`).

A trade-off, stated plainly: one rewritten test simulates a save to Chief's own tables that commits while its acknowledgement is lost. Before, the host ended the turn and locked writes, so a duplicate save was impossible. Now the model is told the save failed, with the reason and the instruction to inspect saved state before repeating a write; a model that ignores that instruction could save the row twice. The host still never dispatches a write a second time by itself.

The full check also failed on three tests that have nothing to do with this change: they compared fixed dates with the real clock and had expired. They were fixed first, separately ([journal 210](210-tests-that-expired.md), PR 536).

Review (2 December, Claude Opus 5.5, head `6fd35158`): approved, with two should-fix items and nits, all taken before merging.

- The first version listed the two Sheet syncs, `coding_cancel`, `coding_model_set` and `gather_capture` as outside writes. Each can be repeated without duplicating anything (a sync rewrites the Sheet from one database snapshot), and none has a settler, so an ordinary transient failure would have refused that operation until an operator settled it. They were removed from the list.
- `docs/reliable-execution.md` gained a dated note under its coding paragraph, which still described the old in-run rule.
- Secret values are now replaced longest first, and a test shows that an uncertain outside write leaves a different outside write free to run.
- Not taken: the reviewer read the status line of journal 210 and its index row as rewrites; the journal template asks for exactly that update when evidence closes an entry.

The corrected head was reviewed again; see the release closure.

## Verification and outcome

- **Tested (2 December, local, Node 22.23.4):** `kite test` reported all 8 groups of test files passing with no failed test; `kite run format:check`, `kite run typecheck`, `kite run check:coding` and `kite run check:pi` passed. `check:coding` passed with the project's Python 3.12 environment. Under this machine's Homebrew Python 3.15 two of its seeded-repair fixtures (both for a Python source file) exit 1 for every variant, the broken and the reference alike; this change touches no Python, and the same interpreter was not tried on `main`.
- **Tested:** the shard-balance test (`scripts/test-shard.test.mjs`) needed a recorded weight for the new test file (`tests/test-weights.json`); without it the six CI shards differed by 18 seconds against a limit of 15.
- **Not measured:** a production turn in which a write fails and the model adapts; whether a failure reason ever carries text that should not be stored beyond what the two scrubbers remove (for example another party's token quoted by a provider).
- **Unchanged:** approval cards, owner scoping, the single dispatch of every write, the Calendar, coding, Reader and link settlers, and the hourly minimum for recurring schedules (the plan proposes removing it separately).

### Release closure — 2026-12-02

[PR 537](https://github.com/akhilvuputuri/chief-agent/pull/537) merged as `495a2cc2`. An independent review (Claude Opus 5.5) approved head `6fd35158` with two should-fix items, then approved the corrected head `2b9f8ae6` with no new findings. All 12 PR checks passed on that head. On main, `checks` run 46907189076 and `release` run 46908116583 succeeded.

Measured on the host over SSH, 2 December: `RELEASE_SHA` is `495a2cc2`, the gateway is healthy, `node dist/uncertain-cli.js list` inside the gateway container prints "No uncertain calls.", and the gateway logged no error-level line in the ten minutes after the release.

Not yet observed: a production turn in which a write fails and the model adapts.

## Follow-up and next iteration

- The remaining Phase 0 items of the plan: conversation history budget, helper allocations and direct web tools, the calendar read range, and host hygiene.
- `docs/reliable-execution.md` describes the owner-wide lock; dated notes there point here.
- Watch the next weekly review for `WRITE_BLOCKED` and `TOOL_FAILED` counts by tool.
