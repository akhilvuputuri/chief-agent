# 216 — Why did helper agents lose valid reports and finished work?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: tested. Built on a branch for [issue 508](https://github.com/akhilvuputuri/chief-agent/issues/508); not reviewed, merged or released yet.

## User-visible problem and preceding iteration

A helper agent ends with a structured report that the host checks (`checkReport` in `src/agents.ts`, [report checks](../agents.md#report-checks)). Issue 508 found four checks that refused valid reports, and found that an interrupted helper handed back nothing it had read. Each refusal cost the helper a model call; three times the coordinator got no usable result and started the same work again.

This builds on [journal 116](116-tolerant-agent-reports.md), which made quote matching tolerant of typography, and [journal 212](212-helpers-work-within-the-parents-allocation.md), which let helpers work within their parent's allocation.

## Evidence

Reported, from issue 508: two weeks of production traces (30 October to 13 November 2026: 132 traces, 63 owner turns) read in agentwatch. Trace IDs are 8-character prefixes.

- Interrupted helpers returned no observations: 4 interrupted helper spans, including 4a7ab46c (the redo took 135 s), 66f74118 (101 s) and e53696a7 (two small calendar runs).
- A quote citing the call it came from was refused because it had no `sourceId`: 3 of 21 reports (0cc27793, 7871889b, 66f74118). Mail, calendar and reminder tools return no `sourceId`.
- `needsOwner: null` refused the whole report: 1 case (937300b1). The helper had no model calls left. A `media_report` with `targets` sent as a string was reported once.
- A true quote did not match because the stored page had `**bold**` around two words: 1 case (9bb7c369).
- `refs` refused the run's own call IDs: 1 case (6391df27). A valid ID written with a label (`approvalId: <id>`) was refused 4 times since the issue was filed (reported by the orchestrating session; trace IDs not recorded here).

Reported, not diagnosed: on 30 November one report was refused with "sourceId … is not a source read by this specialist". The cause is not plain from the code alone (it may be a source named in the brief that the helper did not read itself, or an invented ID), so it is left as is.

## Diagnosis and alternatives

Each cause was found in the code on `origin/main`:

1. `runFindingsAgent` set `observations` to `[]` when `stop === "interrupted"`, while every other unreported stop returned the latest calls.
2. The report instructions and schema allow a quote with an `observationId`, but `checkReport` refused any quote without a `sourceId`.
3. Model tool input is parsed with `action.parse` in `src/custom-agent.ts`; `z.string().optional()` refuses `null`. There was no handling of `null` in model input.
4. `normalizeForQuote` in `src/quote-match.ts` ignored spacing, quote marks, dashes and invisible characters, not Markdown markup.
5. The refs check built what the agent saw from its brief and call results, not from its own call IDs, and compared the whole ref string, label included.

Alternatives considered: recording every report at once with failing parts removed and marked `unsupported`, instead of refusing it, would save the correcting call. It was not done here: it changes the existing contract (refuse with every problem named, salvage only if the helper stops), and the fixes below remove the refusals of valid reports, which were the reported cost. Treating `null` as absent for every tool was rejected because on a write tool `null` may mean "clear this".

## Implementation and review

- `src/agents.ts`: an interrupted helper returns `observations` like other unreported stops, with a summary that points at them. A quote with an `observationId` and no `sourceId` is matched with the existing tolerant matcher (`matchQuote`) against one string value of that call's stored result, and the result's own words are returned. A `public_browser` call still needs its `sourceId`, because the browser withholds it once a script ran. A quote that matches nothing is refused with a message naming the call, as before for sources. Refs: the run's own call IDs count as seen; a ref of 8 or more characters is accepted when a token in it of 8 or more characters containing a digit was shown as a whole token. The digit rule keeps a label word such as "approvalId" (also a JSON key) from passing for the ID. The findings instruction now says plainly that a quote carries either a `sourceId` or the `observationId`.
- `src/agent-schema.ts`: `modelInput(schema, value)` reads report tool input as models write it: `null` in an optional, non-nullable field is dropped, and an array or object sent as JSON text is decoded. `REPORT_OPERATIONS` lists the four report tools. `src/custom-agent.ts` applies it before `action.parse` for those tools only. Nullable fields (job alignment) keep their `null`.
- `src/quote-match.ts`: `normalizeForQuote` skips `*`, `_` at a word edge, and Markdown link and image syntax around the link text, on both sides. The returned quote is still the stored text, markup included.
- `src/research.ts`, `src/media.ts`: interrupted summaries name `observedSources`, which public research already returned.
- Design note: dated updates in [agents.md](../agents.md).

Independent review: not yet done.

## Verification and outcome

Tested (local, PGlite and mocks): `kite test tests/agents.test.ts tests/quote-match.test.ts tests/research.test.ts tests/media.test.ts` passed 49 of 49; `tests/alignment.test.ts tests/learning.test.ts tests/steering-loop.test.ts tests/plugins.test.ts` passed 94 of 94. New tests:

- an interrupted helper returns its completed `web_read` as an observation;
- a quote citing a `web_search` call (no `sourceId`, Markdown in the result) is accepted and comes back as the result's own words; a false one and one citing nothing are refused with named fixes; `needsOwner: null` is accepted;
- refs: a call ID, `ticketId: <id>` and `observation (<id>)` pass; a label that is only a JSON key with an unseen ID is refused;
- `modelInput`: `media_report` targets as JSON text, `null` optional fields, a required `null` still refused, a nullable `null` kept;
- quote matching across `**emphasis**`, `_emphasis_` and `[link](url)`, with a URL and a split `snake_case` still refused.

Not verified: no production run has exercised these paths yet. Whether the coordinator now reads an interrupted helper's observations instead of rerunning the brief is a hypothesis until a trace shows it. A quote matched against a write tool's result can echo the helper's own input; that is the tool's real result, not an outside source.

### Release closure — 3 December 2026

[PR 550](https://github.com/akhilvuputuri/chief-agent/pull/550), approved head `0ce9133e` (independent review, Claude Opus 5.5: **approve**, no defects), merged as `4326f526`, live since `a9435672` (release run 47015955799). Read back from the host at 02:21 UTC: `RELEASE` is `be32b61f` and the gateway is healthy. No owner turn or nightly run had used the change when this was written, so nothing here is measured in production yet.

Reviewer's notes, not changed:

- A quote checked against a write tool's result can repeat the helper's own input (`calendar_draft`, `item_save`, `job_save`, `subscription_record`, `parcel_record`, `stock_rule_add`, `portfolio_order_draft`, text typed into a gathering browser page). The quote is true of the saved record, but the coordinator's notice does not say which tool it came from.
- The note in `docs/agents.md` says this path is for tools without a `sourceId`; the code accepts any tool but `public_browser`.
- A single ref holding two IDs passes when one of them was shown.
- `src/learning.ts` uses the same quote normaliser, so memory's substring checks now also ignore `*`, an edge `_` and link syntax.

## Follow-up and next iteration

- After release, check agentwatch for interrupted helper spans followed by a repeated brief, and for `agent_report` refusals by cause.
- The 30 November `sourceId` refusal needs its trace read before any change.
