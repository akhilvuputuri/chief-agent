# 217 — Why does Chief lose approval cards and bring up coding jobs nobody asked about?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: tested; not yet reviewed, merged or released. No migration and no Compose change, so an ordinary release can deploy it. Fixes problems 1 and 2 of [issue 509](https://github.com/akhilvuputuri/chief-agent/issues/509), and the "plan" wording of new coding jobs. Problem 3 of the issue (stating state without reading it) is not addressed directly. Design notes: [calendar approval](../calendar-approval.md), [open loops](../context-management.md#open-loops), [coding](../coding.md).

## User-visible problem and preceding iteration

Each turn Chief receives a block of state about things that wait on the owner: calendar approval cards (`calendarApprovals`) and open coding jobs (`openLoops`, [journal 94](94-open-loops-context.md)). Three parts of that state led to wrong replies.

1. **Cards vanished.** Chief drafted a calendar event, the card was shown, and the owner later wrote "try again". Chief could not see the card and could not say why. The same happened to cards the owner had _approved_: Chief then reported on them wrongly.
2. **Coding news in unrelated replies.** Replies about other subjects ended with a paragraph like "Separately, the reminders job is paused; want me to resume it?" (invented example). Once, that closing question made the owner's next "try again", meant for a calendar card, resume the coding job instead.
3. **"It will plan first".** A new coding job was shown as `mode: "plan"`, `state: "plan_ready"`. There has been no plan stage since [journal 191](191-go-gate-no-planner.md): the job waits for the owner to tap Start. Chief told the owner twice that the job would plan first.

## Evidence

- **Measured** (issue 509, 30 October to 13 November 2026: 132 traces, 63 owner turns): an expired card missing from state in traces 2b1ff41c, fe094253, 6391df27; unrelated coding paragraphs in 5 of about 17 non-coding turns (2b1ff41c, 25d09d0b, 3bbf2fc0, bf5f1936, 1b708ead), with the misrouted "try again" in fe094253.
- **Measured** after the issue was filed, before this change (a later trace review): an approved card disappearing in the same way as an expired one, 4 cards across 3 turns; 4 more turns with unrelated coding paragraphs; 2 replies saying a new job "will plan first". Trace IDs for these were not supplied to this entry.
- **Tested**, from the code on `main` at 4ce7d90: the `calendarApprovals` query in `src/agent.ts` selected `status='pending' AND expires_at>now()`, so any card that was decided or expired was absent. The draft result did not return `expires_at`. `src/open-loops.ts` labelled a paused job "paused; offer to resume or start fresh" and a failed one "failed; offer to retry or start fresh", and its note said only "Cover these when the owner asks for status". `coding_status` returned the stored `mode` and `state` unchanged.
- **Hypothesis**: that the "offer to …" wording is what made Chief append job news. The pattern is measured; the cause is inferred from the wording and has not been tested on live turns.

## Diagnosis and alternatives

- **Cards.** The state was not wrong, it was incomplete: the query filtered out everything that was not live. Showing the real status lets "try again" resolve to an expired card and tells Chief an approved one is done. Making cards live longer was not considered here: the 15-minute lifetime is an approval gate and the owner's decision.
- **Jobs.** The labels were written as instructions ("offer to …"), and nothing said when not to raise a job. The fix states each job's state and says plainly when jobs come up. A rule in the prompt or a filter that hides jobs from non-coding turns was rejected: Chief needs the state for duplicate checks and status questions, and accurate words are the simpler fix.
- **"Plan".** Renaming the stored values would need a database migration and touches every state check in the controller. Only the shown words change.

## Implementation and review

- `src/calendar-actions.ts`: `recentCalendarApprovals` lists the owner's calendar cards from the last day (up to five, newest first) with `status` `pending`, `approved`, `denied`, or `expired` for a pending card past its expiry, plus `expires_at`, `execution` and result. Both places in `src/agent.ts` that built `calendarApprovals` (the coordinator turn and the calendar agent) use it. `calendar_draft` now returns `expiresAt` (from `INSERT … RETURNING expires_at`), and its note says the button stops working after it. `src/context.ts` describes the new field in one sentence.
- `src/open-loops.ts`: the coding `awaiting` labels state the job's state ("paused; coding_resume continues it", "waiting for Start; its Start card expired, and coding_resume sends a fresh one"); no label says "offer". The note says coding jobs are raised when the owner asks about jobs or status, or when the current message is about that job, and that a reply about something else does not mention them.
- `shownCodingJob` in `src/open-loops.ts` maps the stored `state` `plan_ready` to `awaiting_start` and `mode` `plan` to `not_started`. `coding_status` in `src/coding/controller.ts` (which every coding tool result is built from) and the open-loops coding items use it. `coding_status` with an id no longer returns an empty `plan` field. The `coding_status` description in `src/runtime.ts` names the new state.
- Not changed: the approval lifetime, the Telegram card, owner scoping, the pending-approval tool-domain signal, stored coding states and every controller state check.
- Independent review: not yet done.

## Verification and outcome

- **Tested** (PGlite, mocks): `tests/calendar-approval.test.ts` checks that a draft returns `expiresAt` about 15 minutes ahead and that pending, approved (executed as created), denied and expired cards are listed with those statuses, while a card from two days ago and another owner's card are not. `tests/open-loops.test.ts` checks the new labels, that none says "offer", the note's wording, and that a job stored as `plan_ready` is shown as `awaiting_start` while its row keeps `plan_ready`. Existing coding tests now expect `awaiting_start` / `not_started` from tool results.
- **Not verified**: whether Chief, given this state, stops appending job news, resolves "try again" to an expired card, gives the deadline in its reply, or stops saying a job will plan first. These need live turns after release; re-reading traces for the same patterns over the following weeks is the check.
- **Not addressed**: issue 509 problem 3 (Chief stating a card's or job's state from earlier context without reading it in that turn). Accurate state should reduce it; that is a hypothesis. The calendar agent's own instructions (`plugins/core/agents/calendar.md`) still say its state lists "pending Calendar approvals"; changing them needs a plugin hash update and was left out to keep this change small.

### Release closure — 3 December 2026

[PR 551](https://github.com/akhilvuputuri/chief-agent/pull/551), approved head `260eabdc` (independent review, Claude Opus 5.5: **approve**, no defects; it traced every use of the shown coding state and found none in host logic), merged as `d5df7929`, live since `be32b61f` (release run 47018117405). Read back from the host at 02:21 UTC: `RELEASE` is `be32b61f` and the gateway is healthy. No owner turn or nightly run had used the change when this was written, so nothing here is measured in production yet.

Reviewer's notes, not changed:

- `plugins/core/agents/calendar.md` still says its state lists "pending Calendar approvals"; it now also gets approved, denied and expired cards, each with a `status`. A one-line follow-up would remove the contradiction.
- If a job ever failed while still in mode `plan`, "failed; coding_resume retries it" would be wrong; no path that produces such a job was found.

## Follow-up and next iteration

After release, look for: replies to non-coding messages that mention a coding job; "try again" after an expired card; drafts whose reply gives the deadline; any "will plan first". If job paragraphs persist with the new wording, the cause is elsewhere (for example the most-recent-exchange rule in `src/context.ts` that the issue also names).
