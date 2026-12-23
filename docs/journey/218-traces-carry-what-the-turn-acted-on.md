# 218 — Does a turn's trace hold everything the turn acted on?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: tested. Two export fixes from issue #512 are implemented and covered by tests; not merged or released. Spans for approval decisions and unprompted messages are not built (see Follow-up).

## User-visible problem and preceding iteration

Issue #512 came from reading two weeks of production traces in agentwatch (30 October to 13 November 2026: 132 traces, 63 owner turns). Two export bugs made traces disagree with what the model saw:

1. **Follow-ups were missing.** When the owner sends a second message while a turn is running, the turn adopts it and acts on it, but the trace's root span recorded only the first message. The answer judge ([tracing](../tracing.md#judging-traces)) grades the final output against the root's input, so it graded the reply against a question the owner had already changed. Invented example: "find a dinner spot near the office", then "make it vegetarian" while Chief is still searching; the vegetarian answer was judged against the first request alone.
2. **Dates were `{}`.** Fields such as `updated_at`, `created_at` and `lastCheckedAt` in exported tool results arrived as empty objects. The model saw the real dates; only the export lost them.

This builds on the content export of [journal 131](131-otel-trace-export.md).

## Evidence

- **Reported (issue #512, owner's agentwatch):** follow-ups missing in traces e53696a7, 4a7ab46c and 66f74118; e53696a7 was scored a bad answer for doing what its follow-up asked. The issue counts two of four "bad answer" verdicts in the window as wrong for this reason.
- **Reported (issue #512):** 201 date fields exported as `{}` across coding, watch and parcel tool results in the same window.
- **Tested (code reading on `origin/main`, 3 December 2026):** `otel.runContent` was called once, before the turn's first model call, in `src/agent.ts`; the follow-up adoption loop in the same file's `steer` callback claimed each queued input and added it to the request and the work-turn snapshot, but never to the trace. `scrubContent` in `src/otel-content.ts` rebuilt every object from `Object.entries`, which is empty for a `Date`.

## Diagnosis and alternatives

- **Follow-ups.** The cause is the single call at the start of the turn. The fix records each adopted follow-up at the point it is adopted, through the same `runContent` hook, which now appends to the held input instead of replacing it. Each message is its own `user` message in `gen_ai.input.messages`, in the order the turn took them, scrubbed and capped like the first. The alternative of rebuilding the input from the work-turn snapshot at the end of the turn was rejected: it is a different text (with input IDs) and would join messages the conventions keep separate.
- **Dates.** The cause is the generic object rule meeting an object with no own keys. A `Date` is now exported as its ISO string, the same form `JSON.stringify` gives it; an invalid date becomes `null`, also as JSON does. Converting dates in each tool instead would leave the bug for the next tool.

## Implementation and review

- `src/otel.ts`: `runContent` appends the message to the run's held input (`messagesJson`, so the newest messages are kept if the list grows past its cap).
- `src/otel-content.ts`: `userMessage` builds one scrubbed owner message; `scrubContent` turns a `Date` into its ISO string.
- `src/agent.ts`: the adoption loop calls `otel.runContent(run, input.message)` for each follow-up it claims. The loop runs only for foreground turns. Like every hook, it does nothing unless export and content capture are on, never awaits, and catches its own errors.

Independent review: pending.

## Verification and outcome

- **Tested:** `tests/otel-content.test.ts` checks that dates at any depth export as ISO strings and an invalid date as `null`. `tests/otel.test.ts` checks that three messages recorded for one run arrive as three `user` messages in order, with a planted credential scrubbed. `tests/conversation-control.test.ts` drives a real foreground turn, sends a follow-up while its first model call is held, and checks that the turn's root span carries both messages in order; it fails with the `agent.ts` call removed.
- **Not verified:** no production trace has been read since the change, and none can be until it is released. Whether the answer judge's verdicts on such turns improve is a hypothesis until turns with follow-ups are judged after release.

### Release closure — 3 December 2026

[PR 546](https://github.com/akhilvuputuri/chief-agent/pull/546), approved head `87486b93` (independent review, Claude Opus 5.5: **approve**, no defects), merged as `1106a0ef`, live since `a9435672` (release run 47015955799). Read back from the host at 02:21 UTC: `RELEASE` is `be32b61f` and the gateway is healthy. No owner turn or nightly run had used the change when this was written, so nothing here is measured in production yet.

Reviewer's notes, not changed: when the growing message list passes its cap, the root span does not set `chief.content.truncated` (the first-message path already behaved so); if the held first input were dropped under memory pressure, the span would show the follow-ups without it.

## Follow-up and next iteration

- **Approval decisions and unprompted messages (issue #512, problem 4) are not traced yet.** Approval decisions are made in at least six places (the generic `/approve` path in `src/tools.ts`, `src/calendar-actions.ts`, `src/library-actions.ts`, `src/portfolio.ts`, `src/responsibilities.ts` and the coding merge card), each with its own triggered write running outside any traced run. Unprompted sends go through about ten delivery paths wired in `src/main.ts` and their modules (routines, watch findings, briefings, work progress and paused notices, news, stock alerts and rules, box notices, the coding outbox, trace alerts). Each needs a span with no run around it, so a new span shape (a trace of its own, or a link to the run that created the approval or routine) has to be chosen first. That is more than a modest change and is left for its own pull request.
- Judging scheduled runs (problem 3) needs a judge design on the agentwatch side and is out of scope here.
