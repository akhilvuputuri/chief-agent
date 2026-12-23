# Coding-agent engineering: changes, failures and evidence

Updated: 8 October 2026. Baseline: integrated main `135e9898db15a19dc602ba04d03e42e970b174cf`, containing the verified v0.3.51 activation. This is a cumulative learning guide; dated journal entries retain detailed incident, review and release evidence. A healthy release does not by itself establish better coding quality.

## How to read the evidence

For each change, ask what failed, why that mechanism was suspected, what changed, which failure it actually prevented, and what would demonstrate improved engineering outcomes. Keep failed approaches and review corrections; a history containing only successful releases hides useful lessons.

- **Observed:** production metadata or CI results, with workload/window and limitations.
- **Reproduced:** a synthetic failure and correction exercised independently; proof of that mechanism, not model quality.
- **Deployed:** exact release receipt plus the stated configuration/health verification.
- **Unmeasured:** real-task success, quality, efficiency or cost impact without a comparable trial.

## The connected journey

| Iteration                                                                             | Change and engineering lesson                                                                                                                                                                                                    | Evidence boundary                                                                                                   |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| [56 — Remote work](56-coding-runtime.md) → [57 — Python](57-python-coding-runtime.md) | Chief owns durable dispatch/auth/publication; the separately packaged worker owns disposable repository execution. Language/process separation makes lifecycle and credential boundaries explicit.                               | Architecture/isolation tests and releases; no evidence that the language change improves reasoning.                 |
| [58 — Requirements](58-coding-requirements.md)                                        | Bind owner confirmation to the delivered complete brief, owner, scope and revision. A model assertion is not authorization.                                                                                                      | Approval/delivery/fencing tests and release evidence.                                                               |
| [61 — Fixed squad](61-coding-squad.md)                                                | Separate leader/coder/reviewer contexts; deterministic checks and exact candidate identity. Review exposed swallowed checkpoint failures and stale finishes that could rewind acknowledged state.                                | Independent reproductions; three members outperforming one remains unmeasured.                                      |
| [64 — MR automation](64-coding-automation.md)                                         | Bind review evidence to the published tree/head and handle readable CI/MR feedback. An old approval cannot authorize changed code.                                                                                               | Mechanism/release validation; general reviewer accuracy unmeasured.                                                 |
| [66 — Benchmarks](66-coding-benchmarks.md)                                            | Freeze tasks and grade independently of the agent workspace; keep invalid predictions, timeouts and infrastructure failures visible.                                                                                             | Six component fixtures/four public selections; live inference and real model scores pending.                        |
| [68 — Continuation](68-coding-tool-index.md)                                          | Optional provider `index` metadata broke the next strict host request. Accept the known field without weakening unrelated validation or altering reasoning. Diagnose the failing boundary before blaming the model or sandbox.   | Indexed continuation reproduced as HTTP 409 before correction and 200 after; full live completion not established.  |
| [70 — Allocations](70-coding-allocations.md)                                          | Expand compatible capacity and expose the remainder. More allowance permits work but does not make it productive.                                                                                                                | New defaults deployed; a later attempt exceeded forty calls and still failed. No matched quality comparison.        |
| [71 — Progress/recovery](71-coding-progress-recovery.md)                              | Persist member notes/evidence during inspection, summarize before trimming, add targeted navigation and loop recovery, admit complete model responses, expose useful status. Observations stay separate from approval authority. | Six mechanisms deployed in v0.3.51; 992 tests/image/health proofs. Real-provider completion improvement unmeasured. |

## What the incidents taught

### Capacity and useful progress are different

On 8 October, one resumed DeepSeek V4.1 Flash planner completed forty calls without a plan. A later fresh attempt admitted 139 calls over approximately 24 minutes: 138 complete and one uncertain. It still produced no acknowledged plan or changed file. These were different attempts, not a controlled before/after experiment. More admitted calls do not prove efficiency or quality gains.

The forty-call attempt reported USD 0.0210415264 model usage plus USD 0.03 estimated compute: approximately USD 0.051 combined. This was a read-heavy, cache-using workload, not an invoice or a forecast for coding/reviewer work. Chief chat, fixed hosting, credits, tax and ancillary charges were excluded. [Journal 70](70-coding-allocations.md#evidence-and-cost-scope) records the date, token/cache counts and pricing basis.

**Lesson:** support task duration, retain useful work and classify stopping reasons. Low observed cost is not evidence that extending an unproductive loop will complete it.

### Reading information is not retaining it

The later attempt made 237 reads across 58 files. It repeated 114 path/offset pairs after each previous result ID had left the request. Page sizes varied, so these were not necessarily identical complete ranges. This supports the context-loss hypothesis but does not prove every repeat was unnecessary or caused solely by trimming.

The old implementation deleted old groups without preserving findings. Planning checkpointed at initialization/completion, leaving a stored zero tool count despite activity. V2 saves working state during inspection and acknowledges a replacement notebook before removing older groups.

**Lesson:** externalize subtask, evidence references, unresolved questions and next action. A heartbeat, acknowledged progress and verified completion are three different signals.

### Tool ergonomics matter

The earlier leader could list paths with `rg --files`; that is not content search. Missing files yielded opaque errors. The later incident recorded 24 file-read errors. Grep/glob, clear character-versus-line cursors, fingerprints and actionable errors address those observed interface gaps. Their success-rate or cost impact still needs comparable trials.

**Lesson:** inspect actual schemas/results before adding retrieval infrastructure. Having a reader does not establish effective navigation or useful feedback.

### Recovery is a side-effect decision

A failed generation may have executed no tool; a failed command/write may already have had an effect. V2 permits one fresh generation after recognized transient model failures, while uncertain commands/writes are not blindly replayed. Working notes cannot change the approved plan, mark checks passed or substitute for review. Failed/lost generation cost can remain unrecorded after partial output; unknown accounting is not zero.

**Lesson:** save acknowledged state, classify failure and retain scope/cancellation boundaries; do not retry every exception indiscriminately.

## What independent review demonstrably prevented

These are reproduced safety improvements, not inferred coding-quality gains. [Journal 71](71-coding-progress-recovery.md#implementation-and-review)/[PR #190](https://github.com/akhilvuputuri/chief-agent/pull/190) retain rejected revisions, fixes and exact approvals.

| Failure reproduced                                                            | Correction and supported conclusion                                                                                                              |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| An output-limit stream exposed a valid first write and malformed second call. | Reject incomplete terminal reasons/malformed wire batches before actions; the regression executes neither write.                                 |
| A nudge made a newest 90 KB opaque reasoning/tool group removable.            | Protect the latest assistant group independently of hints; retain within the hard envelope or pause. The tested group survives.                  |
| SSE authentication errors entered transient recovery.                         | Consistent HTTP/transient classification; tested authentication/request failures receive no fresh-generation recovery.                           |
| Reset plus ordinary compaction summarized twice with one tool remaining.      | Admission checks and one summary per recovery pass; the regression saves once, reaches zero and reports exhaustion without an excess checkpoint. |
| Hosted navigation tests lacked ripgrep.                                       | Declare CI/manual-check and portable prerequisites; the corrected hosted workflow installs the dependency and passes.                            |

**Lesson:** happy-path tests did not expose these boundaries. Independent counterexamples changed the implementation before release.

## 8 October — finishing is different from delivering a useful result

After the v2 progress/recovery release, one real planning job reached `plan_ready` in about 5 minutes 23 seconds using 44 host model calls. Its 1,854-word approval plan rendered as five Telegram messages. This establishes a completed planning result on that configuration, not a comparative completion-rate gain or a completed coding/review/PR job.

**Hypothesis/intervention:** the report contract conflated an internal engineering audit with owner-approved scope. Python 0.1.6 guides a concise complete brief, rejects oversized new proposals with revision feedback, and keeps detailed working evidence outside approval authority. Chief avoids repeating the summary. Synthetic tests preserve findings, count Unicode correctly and deliver legacy long scopes completely; independent implementation review approved, with a non-blocking journal-table issue corrected; final foundation review/CI passed and the Python 0.1.6 image was independently verified; v0.3.53 activation/exact release/current health passed; real-provider brevity/scope completeness and full coding acceptance remain unmeasured. See [journal 72](72-coding-approval-brief.md).

**Lesson/next falsifying test:** successful execution can still yield an unusable product result. Test a fresh real plan for concise presentation and complete scope, then an actual coder/reviewer/PR trajectory. A shorter plan that drops requirements is a failure, even if it fits the boundary. No measured quality, cost or latency improvement is claimed from this change.

## 9 October — compare the economics of the squad, not just model prices

[Research and proposed comparisons](../coding-model-efficiency.md), recorded in [journal 73](73-coding-model-efficiency.md), identify grounded edit/test feedback, focused handoffs, context strategies and stronger review as candidates. Published benefits depend on model, task, extra inference and sometimes selected nonempty patch pools; they do not establish a cheap-model advantage for Chief. Compare cheap solo, stronger solo, coder/reviewer and the full squad with common requirements and independently graded outcomes. Include failed attempts, review/rework/compute cost and reviewer mistakes. The inference adapter and live comparisons remain unimplemented/unrun; no production policy or allocation change follows from the research.

## 9 October — recovery classifications must survive every boundary

A v0.3.53 plan paused after 34 completed calls and one uncertain generation. Provider metadata is consistent with a normal terminal response containing only reasoning; the original discarded wire is unavailable. Independently, the adapter-to-gateway path demonstrably turns a transient empty-answer error into a non-recoverable generic provider failure. [Journal 74](74-coding-provider-recovery.md) tracks a fixed subtype, existing bounded fresh-generation recovery and replay/permission safeguards. Independent review reproduced malformed content masquerading as empty; strict known-field admission and boundary regressions correct that counterexample. Synthetic reproduction supports the mechanism; updated review/exact release and owner-authorized live concise-plan/retained-understanding trials remain pending. A healthy container or a short proposal alone is not that acceptance result.

## 9 October — live validation exposed a second stopping boundary

After the v0.3.54 provider recovery release, the first owner-authorized real planning trial failed with 33 completed calls: a correct-shaped summary exceeded its 6,000-unit findings bound by 511 units. Prior notes survived but no owner brief was produced. [Journal 75](75-coding-summary-repair.md) proposes one constrained correction and no truncation, with allocation, wire and acknowledgement guards. Synthetic tests retain old history/notes on repeated invalid output and deny repair without continuation headroom. Activation and actual concise-plan/task-understanding acceptance remain pending; this failed trial is not removed from the record or relabelled a success.

## 9 October — independent failure kinds need separate bounded opportunities

The scoped Python 0.1.7 trial produced a 420-word plan, survived two compactions and recovered a real empty provider answer. Presentation and final-notebook quality remained short of acceptance. A feedback-conditioned second trial failed when an empty summary generation consumed the same retry allowance needed to correct a subsequently oversized 6,055-unit summary. [Journal 75](75-coding-summary-repair.md) records both outcomes. Python 0.1.8 proposes one provider recovery plus one validation correction, bounded to three summary generations with unchanged allocation/acknowledgement guards. This is a measured failure mechanism and tested proposal, not established production reliability; new image and live acceptance remain pending.

## What has not yet been shown to help

The record does not establish that the squad beats one agent, summaries retain every important fact, v2 completes more real tasks, the latency profile is optimal, or RAG improves this workload. The 992-test suite checks contracts/failure behavior; image/startup checks validate installation and configuration.

Known information had already been retrieved and then omitted, making retention/navigation the first justified intervention. Repository maps, semantic retrieval, model/effort changes and different team topology remain hypotheses to compare, not established fixes or permanently rejected approaches.

## How future changes enter the record

Append a dated case here in the same PR as meaningful coding-harness changes, linking the detailed journal. Include:

1. **Trigger/result:** sanitized failure and expected outcome.
2. **Baseline:** exact source/image, workload, models, effort, allocation and relevant tool/context settings.
3. **Observation:** dates, units, denominators and what tests/ledger establish.
4. **Hypothesis:** mechanism and credible alternatives.
5. **Intervention:** behavior changed and its rationale.
6. **Counterexample/review:** what broke the first approach and the correction.
7. **Outcome:** reproduced behavior or real-task result, cost/latency/accounting limits and unresolved failures.
8. **Release/next test:** exact approval/deployment evidence or pending boundary; the smallest experiment that could falsify the benefit.

Keep negative/mixed results. Do not relabel implementation as demonstrated benefit after deployment.

For comparisons, follow [the benchmark contract](../../evals/coding/README.md): freeze workloads, vary one factor, hold models fixed for harness trials and harness fixed for model trials, retain infrastructure failures and grade independently. Add a realistic planning/navigation case to the small repair pack. Measure completion, time to first durable finding, repeated unchanged evidence, summary recall, recovery outcomes, actual usage and reviewer false approvals/rejections. A few initial repeated trials are diagnostic, not statistical proof. Paid trials need separate authorization; this record does not start or schedule them.

Raw traces, conversations, private source excerpts, credentials and personal motivations stay out of this public record. Use bounded aggregates and anonymized regressions.

### 9 October: completion did not establish plan correctness

Python 0.1.8 completed one real planning trial with a concise delivered brief and finalized notes (33 model calls, 58 tools, two compactions). Root inspection still found a silent checklist cap and an incorrect plugin-inventory conclusion. These are semantic counterexamples to equating `plan_ready`, field bounds, saved notes or startup health with understanding. The next test uses the legitimate planning-feedback revision to verify full-list/overflow behavior, actual agent inventory and agreement between complete approval scope and concrete handoff; no records or stored plan are manually rewritten. This is an adaptive incident test, not evidence of general quality or cost improvement. See [journal 75](75-coding-summary-repair.md).

The next corrective revision still paused: one provider empty recovered, but a whole-notebook correction returned an oversized `nextAction` (1,163 versus 1,000 UTF-16 units). More permissive limits or silently truncating evidence would conceal the failure. Python 0.1.9 narrows field-local repair to the invalid fields and preserves valid fields byte-exact, with writing headroom; a regression verifies valid scope/evidence retention and rejects attempts to overwrite them. Live model compliance remains a hypothesis until the new worker is tested. The proposed 0.1.8 activation was withdrawn, preserving the negative result.

The real 0.1.9 scoped run recovered three empty summary responses and acknowledged seven bounded summaries; no targeted-repair generation was needed, so that mechanism remains regression-proven rather than live-exercised. Independent grading still rejected its first final handoff for source mistakes and missing contracts. A legitimate feedback revision produced a complete 309-word plan and reconciled implementation handoff that Astra accepted. This demonstrates a guided incident outcome, not autonomous first-pass quality or universal reliability. Preserve the failed first proposal, explicit feedback dependency and implementation-approval boundary when reporting it.

The independently verified 0.1.9 default pin shipped as v0.3.58 with exact review, 1005-test checks, release receipt and separate current health/configuration verification. This closes the harness activation, not the planned to-do feature. Its implementation, real checks and coder/reviewer loop still require owner confirmation and future execution. The next falsifying test is an authorized coding task rather than another duplicate planning run.

## 9 October — prefer a standalone runtime contract over compatibility by default

[Pi exploration](76-pi-harness-exploration.md) began from the owner-reported maintenance burden of custom coding basics. The owner explicitly permits replacing Python and changing Chief's adapter, with repository independence required. Therefore the proposed intervention is a standalone Pi SDK package and small workflow, not a Pi wrapper around the old squad/gateway/checkpoint schema. Chief is a client.

The published 1.1.0 SDK probe passed seven synthetic assertions with zero external model calls. It exposed three concrete integration facts: Node 22.15.0 is below the declared minimum; the direct edit API uses an edits array; and cwd does not confine file access. Explicit tool/resource configuration and an actual execution boundary remain necessary. No independent review or real-model benefit is claimed. Retain those negative observations rather than equating an SDK dependency with a complete product.

Next falsifying tests: copy the package outside Chief and run it; then complete a fixed small task with correct approved scope, durable findings and actual checks under the same model/allocations. Measure semantic correctness and accepted patches before claiming maintenance, quality or cost gains. A production switch and publication authority remain separate.

The follow-up [implementation/cutover plan](../pi-coding-runtime-plan.md) makes coexistence explicit: leave the Python runtime intact, adapt Chief to the independent task contract, and change only new-task routing after acceptance. Stopping legacy dispatch cannot disable status, cancellation or cleanup for existing jobs. A rollback is a routing change, not a transcript migration. This preserves operational recovery without making Python internals part of the new runtime.

## 9 October — verify the execution boundary around a dependency

[Journal 77](77-pi-runtime.md) implements Pi as the inner engine of an independent package. Synthetic fixtures prove actual tool edits and check execution, not semantic task quality. Native protocol continuation preserved reasoning metadata and Unicode. The integration retains the host's exact owner approval/model policy and keeps Pi draft-only.

Counterexamples required canonical path checks, private metadata signatures, serialized decisions, explicit interruption/cancellation handling, indexed UTF-8 identity and guarded Git operations: Git filters can execute source code during artifact capture too. Reusing a mature tool implementation does not remove these boundaries. The old Python code/images/jobs remain intact; only new-job routing changes after acceptance. Linux CI and independent review are pending; no completion-rate, cost or live quality benefit is claimed.

The first independent Pi review found three mechanical failures despite green local fixtures: cwd-filtered recovery dropped history, the standalone CLI discarded cleanup wiring, and SIGKILL restored uncharged time. Explicit session reopening, exact active-file persistence, default cleanup installation and saved time reservation fixed the executable counterexamples; Astra approved the updated head. Linux CI tested the actual guarded CLI, not just its helper. Source/image identity was independently verified across 14 compiled files. These prove mechanism/installation boundaries; real-model acceptance and economic gains remain unmeasured.

The reviewed Pi foundation and verified image pin shipped as v0.3.59/v0.3.60 with exact release receipts and separate gateway-start observations. This establishes build/integration/installation, not accepted real-model changes or a quality/cost advantage. Default remains legacy until separately authorized acceptance and a reviewed new-task cutover.

The owner-authorized Pi default candidate preserves per-job snapshots and request-key identity. Its falsifying case is a delayed duplicate of a legacy request after cutover: it must return the old job, not create a Pi replacement. The synthetic regression also checks cancellation and future-only rollback. Default activation is an operational choice, not real-model quality acceptance; a first normal owner task remains unmeasured.

The owner-authorized default shipped as v0.3.61 with exact receipt and separate running-SHA/healthy-host observations. Independent counterexamples verified queued legacy launch, uncertain-create reconciliation without relaunch, ownership and request-key handling across cutover. These demonstrate routing/recovery and deployment, not real-model task acceptance or a quality/cost benefit.

## Pi native continuation — 10 October 2026

One owner-started Pi planning job completed its first real model call but the host rejected the next continuation. A network-disabled reconstruction of retained entries reproduced a valid DeepSeek `reasoning_content` compatibility field rejected by the strict facade; the generic synthetic model did not emit it. The candidate admits only this bounded field, preserving structured reasoning and existing validation/policy. Actual DeepSeek-profile synthetic tests and authenticated replay/negative checks pass; direct server real-model fixture acceptance passes (18 calls, 29 tools, four check commands, independent assertions, separate reviewer APPROVE and cleanup); exact review/release and deployed schema/startup health are verified as v0.3.62. This is one synthetic workload on real models, not the owner task or a general quality/cost improvement. [Journal 78](78-pi-native-continuation.md) distinguishes the original failure, reproduced mechanism and later evidence.

## Model-family switching — 10 October 2026

Eight actual-provider combinations passed native transport/continuation, but Gemini/Mistral initially ended without the required report. Narrowing per-intent report schemas and one bounded report-only finalization address that reproduced completion contract while preserving pauses/questions/review changes and actual checks. Review context also conflated historical plan/current candidate and read-only reviewer permissions/candidate approval; those labels are corrected without forcing positive verdicts. Known Pi provider empty/length failures receive typed diagnostics but uncertain call IDs are not replayed. A real Chief loop resolved three model commands and preserved other roles/old jobs; a rolled-back deployed control smoke checked all eight selections. Candidate matrices retain clarification/review/assessor failures and cannot establish a general success-rate or price advantage. [Journal 79](79-coding-model-compatibility.md) records paid samples/accounting, negative results and image/deployment limits.

The model-compatibility independent review found a valid-input prompt-size regression: listing 100 long changed paths overflowed Pi's 32,000-character instructions boundary after paid checks. A bounded file count replaces the list while the complete restored candidate remains readable. Maximum approved context/plan/four check receipts pass the actual prompt-assembly regression and independent runtime probe (26,956 characters). Exact implementation review/CI passed, and a newly published image matches 14 compiled files/Pi 1.1.0/runtime 0.1.1 through anonymous verification. New-image pin/release and actual owner task acceptance remain separate gates.

The corrected package/image pin shipped as v0.3.64 after separate exact-head image review, all 14 compiled file matches, Node 22.19.0 executable probe,1,044 local tests/Linux gates, exact deployment receipt and separate current health/default-image observation. Paid fixtures demonstrate eight models/seven families through the facade and real Chief role commands; they preserve model questions/review changes/empty or truncated responses. Owner preferences and old-job snapshots remain intact. The next falsifying boundary is a full owner task or large-context run; fixture compatibility must not be presented as universal completion reliability.

## Effective sandbox timeout — 10 October 2026

A real planning attempt ended with provider BUILD_TIMED_OUT after 45 minutes, despite a two-hour host deadline and a 125-minute launch request. A zero-model new-image probe reproduced the lower effective timeout; deployed SDK serialization still contained 125. Account restrictions remain a hypothesis because audit access was denied. Short model fixtures and mocked timeout assertions missed this boundary. The candidate validates actual timeout receipts and atomically rejects insufficient launches while retaining cleanup identity and revoking worker dispatch. Provider restriction resolution, exact candidate review/release and an accepted 125-minute live receipt remain pending; original work remains paused. The next falsifying test is an accepted 125-minute service receipt after resolving the provider restriction, followed by a separately authorized longer task. [Journal 80](80-codebuild-timeout-mismatch.md) records scope and limits.

The v0.3.65 application protection is independently reviewed and deployed: 1,057 tests, ten failure/disconnect probes, exact receipt/current health, adequate/short synthetic deployed receipts and three compiled module identity checks. Review corrected restart validation, cancelled identity retention, actual immutable Pi bootstrap compatibility, and queue/build time evidence. None of this removes the observed service restriction. Actual two-hour availability remains blocked pending operator reauthentication/account remediation and an accepted 125-minute live receipt; no paused job was resumed.

## Planning convergence within the sandbox — 11 October 2026

Private aggregate inspection of one DeepSeek planning attempt found 246 mostly distinct navigation calls, 34 compactions and zero reports across 203 model calls. Receipt protection addressed the final timeout but blocked new two-hour jobs; it did not make planning converge. The owner chooses a 40-minute Pi attempt plus five minutes of sandbox headroom. The initial candidate used a bounded investigation and one report-only generation after settled checkpoints, returning a complete plan or a specific evidence-gap question. Model/tool allocations and approval authority remain intact. Synthetic boundary, cancellation, allocation and native phase-projection checks pass. Larger-repository paid structural planning results are recorded below; exact image/release review and owner acceptance remain pending. This is a mechanism candidate, not demonstrated full-task benefit. Historical images need an explicit new task or separately authorized migration to obtain worker fixes. [Journal 81](81-pi-planning-progress.md).

Independent review reproduced two convergence bypasses despite green small fixtures: an early report suppressed investigation limits, and native post-run length recovery compacted enough retained history and generated another report. Immediate settled-plan termination and disabling recovery on failure resolve those regressions. Two paid larger-repository trials reached final reporting but returned no plan; the second isolated an empty stop response after switching to a single-tool loadout. Stable advertised tools avoid the observed empty-report responses in later trials but DeepSeek still attempted denied reads. At most one definite tool-rejection correction is now allowed; forced tool selection is not a universal high-reasoning compatibility fix. A GPT-6.1 Sol larger-repository trial returned a structured plan in 153 seconds with 11 generations with all six structural coverage categories; this is not independent semantic acceptance. A trusted native leading-phase prompt also produced a DeepSeek structured plan in 214 seconds with 21 generations with all six structural categories. Two positives across different revisions/models and four retained negatives do not establish a success rate or semantic-quality/cost advantage. Negative trials and unchanged high effort/price/model policy remain in [journal 81](81-pi-planning-progress.md).

A further review caught a masked truncated-investigation continuation and a real-wire gap: nonempty upstream length responses lost their finish reason before Pi. Tests now retain spare model budget, failed turns explicitly end, and the trusted adapter requires confirmed complete choices for Pi. Actual adapter/facade regressions cover parseable partial reports, partial prose and missing/unknown/filter/error finishes; legacy behavior remains intact. The final complete-response candidate needs its own real-model result and exact review/release.

Complete prose can also fail the report contract, so one bounded format correction can package a completed conclusion without reopening research or retrying a failed provider request. The fixed 8,000-token allowance was then observed truncating a final response. Snapshot-bound Pi-only output headroom is implemented for a later 16,000-token image activation; historical and ordinary/legacy requests retain 8,000. A larger allowance avoided provider failure in one trial but did not guarantee a valid report; report-shape diagnostics remain pending. No completion-rate or cost advantage is claimed.

The final complete-response/16,000-token candidate produced a structured DeepSeek plan in 99 seconds with 18 generations, with validated 198-character summary/6,000-character detail and all six structural categories. A prior headroom trial still failed reporting; output allowance alone is not sufficient. Ten different candidate/model trials retain seven negatives and three structural positives, with 191 successful generations and USD 0.4172075365 reported cost, incomplete failed-request billing and no owner approval. Final exact review/image/release remains pending.

Devin found that broad error stopping also removed a basic Pi building block: safe context recovery after a local pre-send envelope check. Consumed, per-attempt factory provenance preserves that one native recovery path while rejecting spoofed provider wording, stale flags, length/abort and finalization. Four actual native-wire fixtures include an approved build and real syntax check. All 1,075 full offline tests/build/typecheck/format pass; final exact review and image/release remain pending.

The foundation passed exact GPT-6 Astra review and hosted Linux/extraction checks, then merged as PR 216. A separately published and anonymously verified main worker matches all 14 compiled files. Activating its immutable pin together with the 16,000-token snapshot field preserves strict compatibility; the older bridge cannot accept that field. Image publication, deployed selection and full owner-task acceptance are separate facts. Historical jobs retain their saved worker and require a new task or separately authorized migration for new worker behavior. Exact activation review/release remains pending.

Verified release closure: foundation v0.3.66 and worker/profile activation v0.3.67 passed exact review, hosted gates, durable release receipts and separate current health/configuration/installed-module checks. The new-image zero-model sandbox probe accepted the intended 45-minute receipt and was stopped. Historical snapshots and the original paused job remain unchanged. The final 99-second/18-generation structural planning result establishes one candidate outcome, not semantic owner-task acceptance or a general completion-rate/cost gain. [Journal 81](81-pi-planning-progress.md#verified-release-closure--11-october-2026) records exact evidence and the remaining falsifying full-task test.

## Complete results need a shared report contract — 11 October 2026

A new owner task produced two complete plans (9,357/7,426 characters) that the 6,000-character Pi report schema rejected, despite 32,000-character host plan storage and a successful sandbox. Earlier structural planning evidence did not validate the full workflow. The candidate shares document bounds/identities, separates full content from status, reads long plans/findings as immutable references, preserves drafts and resumes formatting explicitly, and aligns session/checkpoint transport. Long ASCII/Unicode plans now pass the actual adapter/approval/build/check/review/fixture-publication chain offline; a paging counterexample corrected missing range metadata. Paid acceptance and exact release remain gates, with negative outcomes retained. [Journal 82](82-pi-report-contract.md).

Independent report-contract review found three recovery gaps that passing happy-path tests missed: prerequisite reads consumed finalization, truncated responses entered format repair, and reviewer recovery reused a scope without restoring its session. Corrected phase-aware checkpoints preserve the checked candidate and reviewer identity; the new regressions explicitly resume interrupted work. Two paid baseline plans exceeded 8,000 characters and were accepted, but build acceptance failed through clarification and a fixed 120-second model timeout. Those failures remain evidence against declaring reliability. Pi now reuses the existing streamed progress policy within its unchanged overall allocation, and the paid proxy must preserve that telemetry. Final paid/review/release gates remain open.

Long content must also survive presentation and interruption: Pi approval now binds one complete document message instead of many text fragments; malformed Unicode cannot silently change delivered content. Review phase/candidate/check receipts are saved before the first reviewer model call, with separate round identities and correct repair routing. Tests cover real repair after rejection, first-call interruption and mismatched scope metadata. These are regression results; paid workflow acceptance remains a release gate.

## Sustained Pi context and representative verification — 13 October 2026

[Journal 83](83-pi-context-verification.md) records a later real implementation that spent 119 model calls without a saved patch: accumulating summaries, failed compaction responses and repeated document reads defeated the earlier small-fixture acceptance. The candidate preserves per-call budgets, validates replacement summaries, records specific maintenance failures and detects stationary investigation. Long deterministic sessions and failure injection pass, but real-model completion gains remain unmeasured.

Actual repository checks exposed another counterexample: small fixture syntax checks did not exercise the full suite's time or memory requirements. Medium and large CodeBuild controls reached their memory limits; merely requesting more compute did not produce acceptance. Next falsifying gates are a reproducible real-repository baseline, frozen independent workload oracles and the retained 24-attempt provider matrix. No new deployment or improvement in completion rate is claimed.

The corrected full repository baseline passes all 1,113 checks on medium CodeBuild after bounded test-process partitioning. The first paid real-repository wording task then passed checks, DeepSeek-to-OpenAI review, external grading and actual draft publication; a new publisher process reconciled the same head/tree. That one 1,445-second, 33-call result includes one compaction but lacks exported native size metrics. It does not establish benefits on sustained implementation. The remaining repeated multi-provider workloads, larger-task context maintenance, worker recovery and immutable-image/live acceptance remain the falsifying gates.

The next paid OpenAI case falsified the first candidate despite the DeepSeek success: a valid 3,597-character summary left an oversized atomic read group in the retained tail, and the guard paused before any edit. The matrix stopped and the failure was preserved. A native regression now exercises that boundary. The unshipped correction summarizes the entire active projection when no retained group fits, preserving the original history and protected scope. An additional test caught a helper that omitted observations; explicit observation-preservation, session reopening and invalid-summary tests now pass. A new paid attempt is still required; one provider's success cannot certify another provider's source-reading pattern.

A larger paid planning case then exposed a different capacity mismatch: the bridge advertised a 40k model window for models whose Pi/live metadata advertised about one million tokens. Native clamping reduced a final report to 3,599 tokens and it truncated. The bridge correction uses the selected model metadata while retaining the byte/output/time/price limits. An actual authenticated bridge regression demonstrates the before/after; a 100-step large-window stress case exercises repeated byte-envelope recovery. The paid larger task still needs a new result. Relay metadata also incorrectly called the adapter's confirmed `incomplete` response unknown; its correction separates terminal outcome from missing billing without rewriting or replaying old calls.

The public HTTPS path also needs failure testing beyond local socket fixtures. A single acceptance request through Caddy was disconnected after admission; the broker persisted an uncertain failure and rejected a fresh call with HTTP 409. This demonstrates cancellation propagation/fencing at the client boundary while keeping upstream execution and billing unknown. It is not a successful coding task or proof of owner-job cancellation. Keep the uncertain receipt; never convert a disconnected request into a safe automatic replay.

The larger DeepSeek retest retained its full output allowance and compacted successfully, yet the final planning call reached the unchanged five-minute deadline before returning a plan. Treat that as a failed workload with uncertain billing, not a reason to declare the context mechanism ineffective or immediately increase limits. Compare another selected model on the same frozen objective/runtime before attributing a timeout to a new harness defect. Mechanism tests, provider completion and semantic task acceptance remain different claims.

A functional oracle can still validate an incomplete integration. The audit benchmark's reference passed direct controller/JobTools checks while host execution marked the operation as a write; its path inventory also excluded that required integration file and was not supplied literally. Independent review caught both. Revision 3 supplies scope before execution and checks actual journal/recovery behavior. Preserve v2 outcomes without pooling them with the revised benchmark. The separate model-created dependency symlink remains an artifact-boundary failure, not evidence for relaxing export restrictions or changing compaction.

A reviewer needs the actual change set, not only a current tree and candidate hash. The first v3 larger case passed host checks but its reviewer exhausted the attempt after 84 calls without a verdict. Independent source review confirmed no supported changed-path or diff access. Supply complete immutable candidate/base-bound change evidence, including deletions and unrelated edits, without granting shell/write permissions. Preserve the failed timing/cost result and evaluate the new evidence path separately; do not infer a performance cause or gain solely from repeated paths.

The candidate change-evidence path verifies a reconstructed tree against the checked base/artifact, then supplies every changed path and the full canonical diff through immutable pages. It rejects stale evidence and regenerates it for repairs. Large reference evidence uses the existing patch bound while report and wire-page bounds stay unchanged. Native replacement/compaction tests preserve the entire document with read-only tools. These are input-integrity results; the larger paid reviewer still needs a fresh result before any completion or performance claim.

Test transports must preserve error metadata as well as successful generations. Two retained HTTP 504 failures revealed that the relay dropped the adapter's transient flag. Forward it unchanged, retain unknown billing, and test that a classification fix does not introduce a provider retry. Earlier outcomes stay unchanged; disabled runtime retries mean this correction concerns diagnostic fidelity, not a demonstrated completion improvement.

The first medium status workload on the complete-change-evidence runtime passed real checks, three-call independent review and external grading after five compactions, including two empty-tail replacements. This supplies a positive paid case for the combined path, while larger-format/provider failures remain in the denominator. Different workloads and model roles prevent claiming the review evidence alone caused a speed or reliability improvement. Continue frozen comparisons and immutable-image validation before release.

The first status-workload attempts subsequently passed with OpenAI/Claude, Claude/OpenAI and DeepSeek/OpenAI role pairings through the same OpenRouter adapter. All required real checks and external grading passed; one run needed five compactions, one none, and one one. This establishes successful examples of model switching on a fixed medium objective. Repetitions, Gemini and other workloads remain separate evidence; the earlier larger-task failures are not erased by these passes.

Several longer cases ended on a terminal provider HTTP 504 after useful work. The stop policy behaved as designed; these results do not establish a context defect or prove that retries help. A proposed recovery must live before the tool loop, require a trusted call/attempt-bound failure receipt, count every new generation on both sides, and retain unknown billing. Distinguish a terminal provider reply from a lost transport receipt. One extra generation is a policy change requiring native failure/cancellation/accounting tests and fresh paid evidence, not a reason to reopen paused owner work.

The implemented candidate keeps recovery below the tool loop and validates exact parent identity on the host. Native tests show one edit and one committed summary after successful recovery, neither after exhausted/failed recovery, and no implicit resumption after lost receipt/runtime replacement. A complete fixture workflow preserves three failed parent journals and three child admissions across the configured roles. These establish protocol/accounting behavior, not a measured provider-success improvement; paid comparison and image activation remain pending.

A restart control that previously required every model journal to be complete is incompatible with deliberately retaining terminal failed parents after recovery. The first combined Linux probe reached its saved edit/crash and stopped before resume. Correct the control to verify the exact expected failed parents and their completed children, not to discard or relabel failures. Preserve the failed probe and add bounded assertion diagnostics; the successful rerun remains a separate gate.

The corrected Linux control passed with three separately admitted recovery children, two edits and actual process kill/explicit history recovery, while retaining the failed parent journals. Its ten compiled identities match the independently approved product source; hosted image/independence gates passed too. These close the combined deterministic control, not the paid-benefit gate. The same failed Gemini objective is being rerun with injected errors disabled and its earlier negative result retained.

A run that never errors can still fail to finish. The stopped Gemini coder made one tool call per generation, read for 175 generations before editing, then kept re-running passing checks across compactions without calling the offered done-report tool. Its edits and checks succeeded and no harness error occurred, so the evidence supports a model-role fit problem, not a runtime defect; do not patch the harness from such a run. Compare tool calls per generation, generations before first edit and report submission against passing pairings before attributing slowness to context maintenance. Separately, a checkpoint that stages the agent's changes makes `git diff` look empty to the agent; isolate snapshot indexes when practical.

Provider faults can be a routing choice, not a model or harness defect. Every provider-attributed coding pause over two weeks came from small DeepSeek hosts that `sort: "price"` forced onto every request, which also disabled OpenRouter's outage-aware load balancing. Check the serving-provider distribution of failures before adding retries; removing the sort keeps price ceilings while restoring uptime-aware routing. Its benefit is a hypothesis until post-release pauses are measured by provider.

A model switch can silently shrink the harness's context. Pi assigns 32,000 tokens to any model missing from its bundled catalog, so choosing a new reviewer model would have started compaction near 24k tokens. Supply the selected model's real window from the live catalog as a fallback only, and keep transport fields compatible with already-published workers during staged rollout.

External review feedback, such as Devin comments on a PR, is untrusted input, not new scope. Give it to a fresh, bounded repair round on the published candidate, rerun the real checks and the independent review, and report requests that fall outside the approved plan instead of implementing them. Human merge consent must name the exact head it approves; any later change invalidates it.

Letting an agent commit moves `HEAD`; any artifact logic that diffs against `HEAD` will silently drop the agent's committed work. Diff against the pinned base. When a sandbox must push, keep the credential away from anything the model controlled: build the pushed commit yourself from the approved files in a fresh repository (a model-controlled git filter can make the committed tree differ from what a check of the workspace index saw), and request the token only for that push.

A reviewer's verdict is not a finding. Collecting every review body as feedback turned Devin's "No Issues Found" into a repair round. Separately, budget repair rounds for their real cost: when the full checks take about 13 minutes, a round that inherits only leftover time fails at the re-review, not at the fix.

An agent that can only report a blocker is not autonomous. When main moved, Chief's only option was to send the owner to GitHub, and its tool text still claimed it could not merge. Give the workflow a self-healing path (rebase by re-implementing the approved plan on current main, with checks and review repeated), keep the model's tool descriptions in step with what the system can do, and never classify a no-op precondition failure as an uncertain write, or the assistant goes silent exactly when the owner asks it to act.

A refusal made before any write must never look like a partial write. On 16 October a `coding_reply` rejected by a revision precondition was recorded as an uncertain write, and the owner-wide guard then refused every write for about two days, while two turns kept retrying it. Measured: 4 refused writes, about 40% of the fortnight's model spend in two turns. The intervention ([journal 92](92-uncertain-coding-write-lock.md)):

- refusals before any write are classified as validation errors;
- an uncertain coding request settles itself only when no record exists under its request key;
- one `WRITE_BLOCKED` refusal blocks the rest of the turn, including re-delegation to another agent.

Independent review then found two inputs that would have settled a call that did write: an upper-case job id compared against canonical uuids, and a `LIKE` pattern broken by a backslash in a key. Devin found that a child agent's block did not reach the coordinator. All three are now regression tests. Not yet observed: a real coding refusal after the release.

A transient fault should not cost the owner hours. Over two weeks, paused coding jobs waited a median of 7 hours for the owner to come back, and some of those pauses needed only another attempt. The host now classifies a pause when it observes it, and retries once after a stopped sandbox, a lost heartbeat or a provider 429 or 5xx ([journal 96](96-coding-transient-retry.md)). The retry is keyed to the attempt, so a second pause waits for the owner. It never runs for a job with a PR, while cleanup is pending, or for work-caused pauses such as an exhausted allocation. Independent review found the key subtlety: a provider fault that recovery already overcame must not make a later, work-caused pause look transient, so the rejection must be the attempt's last model event. Unmeasured: the share of real pauses this covers, and whether retried attempts complete.

Prompt caching depends on the provider, and a passing request says nothing about it. On 19 October synthetic probes showed that Anthropic models cache only when the request is marked. Gemini 4 Argon's implicit cache missed whenever the request tail changed. Gemini Flash cached only with an explicit marker on the opening system message. The shared OpenRouter adapter now adds these markers for coding models too, and the owner-approved $4/$20 ceilings also widen the coding model catalog ([journal 100](100-opus-main-model-and-caching.md)). After any model change, check cached tokens on repeated calls rather than assuming the provider caches.

## Coding attempts move into EC2 boxes — 20 October 2026

The owner decided to close out CodeBuild and run coding on self-managed EC2 boxes ([journal 91](91-boxed-subagents.md#phase-4a-coding-attempts-in-boxes--20-october-2026)). The first step changes where the worker runs, not what it does. Each attempt becomes one task in its own box, behind the same five-method sandbox interface, so approval, review proof, publication and every per-call check stay on the host.

Moving a worker moves its boundary too, and that is where review found the real defect. On CodeBuild the worker is the first process and locks itself down (non-dumpable, subreaper) before reading its token. In a box, a small task program starts the worker. It is the container's main process and runs as the same user as repository commands, and it held the token with neither protection, so a test or install script could have read it through Node's inspector or `/proc`. The task program now refuses to read the task without `--disable-sigusr1` and the native lockdown, and the gateway pins its exact command at startup. Lessons:

- When a credential holder changes, re-derive who shares its user, process tree and namespace.
- Make a rollback safe before the rollout. Switching new attempts back to CodeBuild must not strand an attempt already in a box, including one whose box exists but whose ID was never recorded.
- Measure the new boundary's resources. The worker's clones, `npm ci` and tests do not fit the task container's 512 MB `/tmp`. A cold box also needs minutes before the first heartbeat, which the 180-second loss rule would have treated as a dead worker.

Evidence boundary:

- **Reproduced:** synthetic tests for the box sandbox, routing, rollback, the task program's refusals and a controller-level attempt.
- **Not yet measured:** a real coding job on EC2, and whether boxes change completion, speed or cost.

The first real attempt on EC2 (20 October) planned in a box, and the box was gone 24 seconds after the result. The same session exposed an older defect that had nothing to do with boxes. Cancelling a paused job reopened its long-finished sandbox cleanup, so the owner could not clear old jobs while anything else ran, or more than one at a time. A state flag that feeds a uniqueness constraint must change only when the thing it tracks changes ([journal 91](91-boxed-subagents.md#first-real-coding-attempt-on-ec2--20-october-2026)).

CodeBuild is removed (phase 6, 20 October): coding runs only in EC2 boxes ([journal 91](91-boxed-subagents.md#phase-6-codebuild-removed--20-october-2026)).

**Review defect: a job's snapshot outlived its image.** A job keeps the worker image it was created with through every round: plan approval, rebases, feedback repairs, resumes and retries. Accepting only the current image would have paused every in-flight job at the next image update. CodeBuild had silently absorbed those jobs. The coding box profile now keeps a reviewed list of earlier box-capable images, and each box starts with the job's own image. The re-pin procedure moves the old digest into that list.

**Recovery defect.** A box provider's own record is authoritative, so "not found" now settles cleanup instead of holding the coding queue forever. Startup also recognises an unrecorded launch whose box exists.

Lesson: when one execution path is removed, list what it quietly absorbed (old snapshots, unrecoverable states) and give each a deliberate home.

A synthetic cache probe is only as good as its resemblance to production. The first Opus turns missed their cache on most later calls ([journal 104](104-opus-cache-misses-in-production.md)), which the earlier append-only probes never showed. The hypothesis is that a mid-turn tool load, followed by Chief removing the previous step's reasoning, left no cache entry to reuse; older history shifting within a turn also changed the prefix. The shared adapter now also marks the opening system message and the owner's message, for coding models on Anthropic too. Read cached tokens per call from real turns before trusting a probe.

**Allocation limits that outlived their reason (20 October).** The medium canary used its full 40 minutes and 272 model calls, about $0.26, and saved a ready patch without reaching checks. The 40-minute attempt length had been chosen under CodeBuild's unexplained 45-minute cap, and it was enforced twice: in `config/coding-pi.json`, and again as a hard ceiling in the controller. Boxes have no such cap. With the owner's approval, the schema now allows up to 1,000 model calls and 2,500 tool calls, and the Pi attempt ceiling is 100 minutes, inside the box task's 2-hour deadline. New jobs move to 90 minutes, 800 calls and 2,000 tool calls once the worker image carries the wider schema. Lesson: when a platform constraint goes away, search for every place it was encoded, not just the obvious setting.

**A refusal without a reason cannot be diagnosed (20 October).** The resumed canary paused after 10 minutes. The host refused a model call with the generic `worker_request_rejected` (409) before recording it. The model-slot claim refuses for five different reasons under one message (another call in flight, allocation exhausted, deadline passed, attempt inactive, recovery already used), and the stored rejection said none of them. Each generic refusal now records a fixed reason code. Only the host's own fixed messages are mapped; anything else is `unclassified`, so no free text is stored. The claim also names the condition that refused it. The cause of the canary's pause is still unknown, and the next occurrence will show it.

**A model snapshot is not just a new name (20 October).** The owner asked to move the DeepSeek coder to `deepseek-v4.1-flash-1017`. The worker takes each model's protocol rules from Pi's bundled list by exact ID: reasoning content must be replayed on assistant messages, there is no developer role, and OpenRouter's reasoning format applies. That list predates `-1017`, so a configuration-only switch would have silently dropped those rules, and the native-protocol test then fails the reasoning-content replay. A dated snapshot missing from the list now reuses its base model's metadata. Lesson: check what the runtime derives from a model ID before changing one.

**An owner view is not the stored state (21 October).** `coding_status` knew nothing about the box running an attempt. The obvious read, `boxes.state`, carries eleven values; the owner asked for seven, and five of the stored ones (`launching`, `starting`, `stopping`, `stopped`, plus the difference between `held` and `terminated`) describe the box layer rather than the job. The view maps all eleven into the seven and sends an unknown value to `held`, because that claims neither that the box runs nor that it is gone. It also returns nothing at all — not an error — for a job on an older `chief-coding:` sandbox, a malformed `box:` id or a missing row. Lesson: an owner-facing summary is a translation, so map the stored vocabulary totally, test it against the live CHECK constraint rather than a hand-written list, and let a missing record degrade to no view instead of failing the call ([journal 112](112-coding-status-box-view.md)). Reproduced by synthetic controller tests; a production `coding_status` call against a real boxed job is not yet recorded.

**Protected changes go to the owner's card (21 October).** The first medium job on EC2 (PR 305) touched `src/coding/` and `src/runtime.ts`, so it stopped at manual review: the protected-path rule sent every change to Chief's own controls to GitHub. "Continue" could not lift that hold. In the owner-merge workflow the owner approves every merge on a card anyway, so the owner decided protected PRs should reach that card too, which now names the protected files. The card is the review boundary, not GitHub. Four kinds of path still stop for an operator: database migrations, Compose, environment files and workflows. Each would fail or do harm through Chief's merge: the release guard refuses the first two without a rollout, environment files hold secrets, and the GitHub App cannot merge workflows.

**A tool error must name the real cause (23 October).** Cancelling old coding jobs failed on the single-worker index, but the host mapped every `duplicate key` to "inspect work_status", so Chief blamed an unrelated work task and the owner cancelled it. A cancel that changed nothing returned the job's status like a success, and Chief reported jobs cancelled that were not. Retries of the identical refused call were never capped, because each successful status read reset the guard. The host now reports the refusing index (`CODING_WORKER_BUSY`), fails a no-op cancel with its reason, caps identical refused calls even across reads, and asks for an explicit owner confirmation (`confirmStale`) before restarting coding work idle for more than a day ([journal 114](114-coding-cancel-correctness.md)). Tested on synthetic jobs only; the effect on live turns is unmeasured.

Lesson: when a write changes nothing, say so and why; a status read is not an acknowledgement.

**Fewer coding notices, and a measurement before reusing review (23 October).** A private review of 14–20 October (reported) counted 107 coding notices in 7 days. One two-line README job sent 42, and 24 notices went out at night. PR 292 had made the wording plain, but the count did not change, because the outbox sent every milestone as its own message. Progress now folds into one status message per stretch of work, edited in place. Questions, approval cards, failures and results still arrive separately, so they notify. Progress that would start a new message waits out the owner's quiet hours, and a bulk cancel becomes one summary. The outbox rules hold for edits too: an uncertain edit is never replayed, and the intended text is saved before each edit, so the next one catches up ([journal 115](115-fewer-coding-notices.md)).

The same job spent about 42 minutes of box time on two rebases, each repeating the full review. Skipping review when the rebase reproduces the reviewed artifact byte for byte needs two things: a worker change shipped through the pinned image, and an owner decision. The reviewer saw the diff against the old main, and the review exception binds approval to the exact attempt and tree. So this change only records, per rebased revision, whether the candidate matches. Lessons:

- Notice volume is a delivery property. Fix it where messages are made, not where milestones are named.
- Measure how often a shortcut would apply before changing a review safeguard for it.

Evidence boundary:

- **Tested:** synthetic outbox and rebase tests.
- **Not yet measured:** messages per live job after release, and the share of identical rebases.

**Artifact limits sized for a toy change (29 October).** A coding job for a medium feature (classifying shared links into a study-resources store) implemented for 52 minutes, then paused twice with "Artifact too large". The worker exports each changed file whole, and the repository's rules have every change update `docs/current-work.md` and `docs/releases.md`, about 120 KB each. Those two alone took half of the 500 KB budget, and `releases.md` was about to pass the 128 KB per-file cap, which would have failed every job that touched it. At the owner's request, every bound on the path was raised together: files, total size, upload, model request and tool-argument size, and attempt length and call counts. A limit in one link of the chain (worker export, gateway schema, upload size, GitHub publish) would otherwise just move the failure. Lesson: size limits for the coding pipeline against the repository's real files, not against a typical diff. Review then found exactly that: Pi session entries (one message each) were still capped at 512 KB, so a single large file write would have failed the attempt at session upload. That cap is now 4 MB (one model request), the per-job session allowance is 512 MB, and files over 256 KB are published to GitHub as their own blobs instead of inline in one tree request.

The configuration followed in one change, so a job never pairs the new limits with an older worker. It re-pins the worker image to `sha256:97cee1ae…`, built from `8e53d52`, which carries the raised limits and the 4-hour box task deadline. The image before it moves into the coding profile's `previousImages`. New jobs get 150 minutes, 1,500 model calls and 4,000 tool calls, and the coding box's hard maximum rises from 3 to 6 hours, so a full attempt plus boot fits.

**One reviewer model failing the same step (29 October).** The re-run of that link-classification job implemented for 36 minutes and passed `kite ci`, check, build and format:check. Review then paused it. Gemini 4 Argon's third review call came back empty. On resume, the same step got a 502 and then, on the single in-run retry, another empty reply. OpenRouter's metadata for the 502 shows Google stopped mid-generation: 344 completion tokens, no finish reason, a 34,074-token prompt. Size alone does not explain it: Gemini had reviewed prompts up to 47,487 tokens in the previous two weeks. The cause is unproven. Retries could not help a failure that repeats at one step. The Pi runtime's in-run retry covers only provider 429 and 5xx, and the job-level automatic retry excludes empty replies. The owner moved the coding reviewer to Claude Opus 5.5, for new jobs through configuration and for the paused job by a guarded edit of its pinned settings. Lesson: a reviewer that fails the same step repeatedly is a model problem, not a transient one, so the fix is another model, not another retry.

Evidence boundary:

- **Measured:** three failed reviewer calls on one job, and the OpenRouter metadata of one of them.
- **Hypothesis:** content in this review step that Google's endpoint cannot complete.
- **Not yet measured:** an Opus 5.5 review on a Pi job.

**An approval is about the spec (31 October).** Switching a paused job's reviewer by editing its settings invalidated the owner's approval, because the approval hashed the whole settings block. The owner's point: a plan is a spec, and any agent can implement it. The approval now covers only the objective, context and plan, and a stopped job's models and limits can change on request ([journal 142](142-approval-covers-the-spec.md)). Lesson: before editing stored state directly, find everything derived from it. And bind an approval to what the person actually read, not to everything nearby.

**A record that stops watching goes stale (1 November).** PR 305 merged on GitHub on 21 October, but its job stayed at `manual_review`, because automation stops watching a parked job. Eleven days later the owner asked Chief to stop a job; Chief tried this one, was refused, and told the owner to close an already merged PR ([journal 145](145-prs-finished-on-github.md)). Lesson: when an outside system owns the truth, either keep watching it or check it before saying anything about it.

**Review cost comes from repetition (1 November).** On job `34493cd9`, Opus was 17% of model calls and 91% of cost ($6.56 of $7.19). Each review re-read the whole change, up to 42 pages of diff, and every call resent the conversation, reaching 100,000–200,000 tokens, across five reviews. It found real bugs, each round a new one as far as I could compare. The owner moved all coding roles to DeepSeek V4.1 Flash 1017. Lesson: price a reviewer by a full job, not by a call. The earlier estimate of $0.10–0.50 per job was about ten times too low.

Evidence boundary:

- **Measured:** Opus's cost and call counts on that job.
- **Not measured:** whether DeepSeek finds as many bugs as Opus when reviewing DeepSeek's own code. Coder and reviewer now share one model, so they can share blind spots, even in separate sessions.

**A restart is normal, so a job must survive one (1 November).** Another agent's rollout restarted the gateway for six seconds and ended a coding job that had been running for hours. One failed request ended the worker, and the retry, on a new box with no dependencies, linked `node_modules` and could never package its work ([journal 150](150-coding-through-gateway-restarts.md)). Lesson: when several agents ship to one host, restarts are routine, and every long-running client needs to treat them that way.

**A model reviewing its own work missed what another model found (3 November).** With DeepSeek as both coder and reviewer, the study-links job cost $0.41 and passed every check, and its reviewer approved in one round. An independent Opus review of PR 416 then confirmed five blocking bugs with its own tests: unconfirmed Reader saves reported as saved, a request key that collides on tracking variants, the owner's stated destination ignored, buttons lost on a failed tap, and unclaimed taps running twice. The migration also lacked its rollout. Three of those had been found by Opus on the previous attempt and listed in the job's own request. The owner moved review back to Opus. Lesson: a cheap reviewer from the same model as the coder can share its blind spots, so a review that passes on the first round is a weak signal on a large change.

**A failed check is work, not a stop (5 November).** Job `c43f2113` planned, passed the plan check, built, and then paused because 12 tests failed in the host's full check. Nothing sent those failures back to the coder, and the stored output was the last 8,000 characters, which held the counts but not the test names. Failed checks now go back to the coder for up to two repair rounds, with a digest of the failure lines at the top of the output ([journal 154](154-failed-checks-go-back-to-the-coder.md)). Lesson: a pipeline that stops at the first red check makes a person do the coder's job; give the coder the same evidence a person would read.

Evidence boundary:

- **Measured:** one paused job and its stored output.
- **Tested:** synthetic jobs that fail, repair and pass, or fail three times and pause.
- **Not yet measured:** how often a real repair round fixes the failures.

**The host must store what the model writes (8 November).** A rebuilt job paused when a coder reply quoted a regular expression with a NUL character: Postgres refused the reply's readable copy, and the API called it an unclassified worker refusal. The reply itself was fine. Descriptive text is now made storable where the host writes it; exact copies, code and hash-bound report documents stay exact and are refused if they cannot be stored, and a database value refusal is named. Review caught the first version normalizing report documents, which would have saved a plan whose hash no longer matched. See [journal 155](155-text-postgres-cannot-store.md).

Evidence boundary:

- **Measured:** one paused job, its gateway log and the Postgres error.
- **Tested:** synthetic model calls on both routes and a finish report with NUL and a lone surrogate, which failed before the fix and pass after it; code and report documents with NUL are refused.
- **Not yet measured:** the resumed job on a release with the fix.

**A limit below its own contract (9 November).** The fresh study-links job planned for 90 seconds, then its one report call reached the 16,000-token output limit and the job paused. A plan may be 32,000 characters, and the planner reasons in the same call; earlier plans had already used up to 14,027 tokens. The limit was Chief's own, not the model's. The schema now allows coder and planner calls up to 128,000 tokens; the reviewer keeps 16,000. The profile moves to 128,000 with the next worker image, because the worker checks its settings with the schema it was built with ([journal 156](156-room-for-the-whole-plan.md)).

Review found the hidden second limit: the host would allow a long call 21 minutes, but the worker's fetch gives up after 5 without response headers.

- Size a limit from what it must hold, not from what has fitted so far.
- When raising one limit, follow the request end to end; every hop has its own timeout.

Evidence boundary:

- **Measured:** one paused job and the output sizes of earlier planning calls.
- **Tested:** synthetic calls that receive each role's allowance, and a Pi run that waits for a slow reply only as long as configured.
- **Not yet measured:** a planning report above 16,000 tokens in production.

## Serial test runs share a process — 11 November 2026

**What changed for a coding job.** `kite run check` runs the TypeScript tests serially, and a serial run now loads every test file into one process ([journal 159](159-shared-process-test-runs.md)). A file that fails there runs again alone before the result is decided, so a failing check costs one extra run of the failing files. A shared run is believed only when it finishes and its process exits cleanly: a run cut short, or a failure that names no file, sends every file through a process of its own.

- When the output says a file passes on its own but failed in the shared process, the cause is state shared between test files, not the change under test alone. Fix the leak; do not retry.
- CI runs a process per file. A test that passes in a job and fails in CI probably relies on another file's leftovers.
- Do not put `before` or `after` at the top of a test file to change shared state such as an environment variable: in a shared process it runs around every file's tests. Set and restore inside the test.

Evidence boundary:

- **Measured:** a Mac, 175.6 s against 285.6 s for the whole suite.
- **Tested:** the fallback on a synthetic suite.
- **Not yet measured:** a coding box's check duration before and after.

## The host may serve a coding model directly from Anthropic — 11 November 2026

**What changed for a coding job.** Nothing in the sandbox: Pi and the Python squad still hold no provider key and send every model call to the host. The host now builds each role's model through the gateway's model router ([journal 160](160-direct-anthropic-provider.md), [model providers](../model-providers.md)). Once the gateway has an Anthropic key, a mapped Anthropic model is served by the Anthropic API directly, with one OpenRouter retry if the direct call fails before any output. Today that would be the `anthropic/claude-opus-5.5` reviewer; the DeepSeek coders and the model catalogue stay on OpenRouter. Not enabled yet.

- The direct route stores Anthropic thinking under its own tag. Pi's OpenAI-completions client replays only OpenAI-style reasoning entries, so it drops those between tool turns; the Python squad returns them unchanged. The API drops a replayed block whose request prefix changed (`drop_block`): expect lost reasoning continuity, not request errors. In Chief's own loop the cause was its per-call state message, rebuilt each call; the adapter now restores each block's original state message, and measured drops went to 0 ([journal 160](160-direct-anthropic-provider.md)).
- The controller's 90-second idle timer runs on model progress. During a long thinking phase the API sends only `ping` events (about every 30 seconds), which the SDK drops, so the direct adapter reports progress on every received chunk. Measured live: a 690-second thinking call survived; before that fix the idle timeout fired at 90.5 s. Complete-response calls also bound the stream's wire size as OpenRouter's reader does.
- A job's `model_usage` coding events tell the routes apart: a direct call records provider `Anthropic` and usage `route: "anthropic-direct"`; a fallback records OpenRouter's provider and `fallback_from: "anthropic-direct"`. A direct call that fails after a complete, billed response (a refusal, an incomplete or empty answer) also records its usage, marked `incomplete: true` with its `failureCode`.
- A refusal keeps the existing `model_provider_failed` code, because a new code would have to cross the worker boundary into the sandbox runtimes; the job's stored failure says `providerFailure: "refusal"` and gives the `refusalCategory`, so its status can say the model declined.
- Lesson from the live run: a tolerant parser can turn a truncated tool call into a valid, smaller one. The SDK's partial-JSON parse returned `{"key":"poem"}` for a call cut off at its output allowance; the adapter now passes the raw truncated text through, as OpenRouter does, so it fails to parse and never runs. Coding calls reject a `length` response outright.

Evidence boundary:

- **Tested:** mocked direct requests, routing, fallback, the reasoning strip and ping-only progress; Pi's reasoning filter read from its bundled client; refusal and billed-failure recording in the coding controller.
- **Measured live (11 November 2026, temporary key, local runs on head `da1eb07`, the job's roles on Opus 5.5 direct):** plan, code and review jobs reached `pr_ready` with an APPROVE at about $0.25 each; a deliberately flawed candidate was rejected; a compaction call was accepted; injected 429 and 503 faults recovered; cancellation took 1.4 s; the worker's environment never contained the key; Opus 5 was refused by the price filter. Faked: no Docker daemon (the sandbox image and native process guard were not used), no OpenRouter key (the fallback target was a stand-in).
- **Not yet measured:** the production role mix (DeepSeek coders on OpenRouter with a direct reviewer), the real OpenRouter fallback, live rate-limit and outage responses, and review quality across more than these jobs.

## Every Pi role on Opus 5.5, and a 64,000-token reviewer — 11 November 2026

**What changed for a coding job** (owner-approved; in the enabling change of [journal 161](161-enabling-direct-anthropic.md), not yet rolled out). New Pi jobs plan, code and review with `anthropic/claude-opus-5.5`, served directly by Anthropic once the gateway has the key. The reviewer may write up to 64,000 tokens per call (was 16,000), so the host allows a review call about 10.7 minutes (was 5) and the worker waits a minute longer. The coder and planner keep 128,000 tokens and the job keeps 150 minutes, 1,500 model calls and 4,000 tool calls.

- A role the owner set with `coding_model_set` keeps that stored choice over `config/coding-pi.json`. After a profile change, read `coding_models` before assuming the file's model is in effect. Existing jobs keep the models and allowances they were created with.
- The Python squad profile is unchanged (DeepSeek leader and coder). New jobs do not use it, and its protocol with Opus in those roles has only been message-shape tested; switching it would be an untested change to an automatic-merge path.
- On the direct route Pi drops Anthropic thinking entries between its own tool turns (its client keeps only OpenAI-style reasoning), so the coder reasons afresh each call. With `drop_block` this costs continuity, not failed requests.
- All roles now share one Anthropic account's rate limits (4,000 requests, 2M input and 400k output tokens per minute on the test account). A long job's bursts may hit `rate_limit`, which falls back to OpenRouter for that call.

Evidence boundary:

- **Measured (journal 160, local, temporary key):** three small Pi jobs with every role on Opus 5.5 direct reached `pr_ready` at about $0.25 each; one trivial coder call under 128,000 spent 91k output tokens ($1.82).
- **Tested:** the shipped profile's reviewer allowance (64,000) and its 640-second call limit; the profile passes the gateway's startup checks.
- **Not yet measured:** a real-sized job with an Opus coder: its cost, whether it needs fewer review rounds than the DeepSeek coder, and how often its calls hit the account's rate limits.

**Cost that caching cannot remove (10 November).** The study-links job cost about $17, and $16 of it was the Opus reviewer. Caching was not the problem: 97% of its prompt tokens were cache reads, and no call missed. The reviewer made 276 calls, each re-reading a conversation that grew to 200,000 tokens, because the diff came in up to 78 pages of 4,000 characters and each of five rounds read all of it again. Pages are now 32,000 characters, and a round after a repair in the same run reads the earlier findings and the diff since the reviewed candidate ([journal 167](167-review-that-reads-what-changed.md)).

- A high cache hit rate says the prefix is stable, not that the work is cheap. Count calls and context size.
- Each tool call in a loop costs a re-read of everything so far; hand over evidence in few, large pieces.

Evidence boundary:

- **Measured:** token, cache and cost figures for one job, and 30-day totals.
- **Tested:** synthetic jobs with larger pages and a second review round on the delta.
- **Estimated, not measured:** the saving, roughly $10 of $16 on that job.

**Two commands at once (16 November, [journal 199](199-two-commands-at-once.md)).** Removing the forced sequential tool execution (journal 182) left the Linux process guard assuming one command at a time: the first command to finish killed every child of the worker and reaped them with `waitpid(-1)`, so a sibling command's `exit` never reached Node and its tool call never returned. A reviewer turn with two `bash` calls stalled for a box's whole three-hour lifetime, twice.

- When a change lifts a serialization, search for everything that relied on it, including native code and process-wide state, not only the code that set it.
- A guard that runs only on Linux needs a Linux test of the new behaviour; local tests never ran it.
- A role's project context written for development agents (here, "get plans approved") can contradict the flow the role runs in; the role text has to say what the flow already decided.

Evidence boundary:

- **Measured:** the stalls, their timing and the two-call turns on production (job `46463771`).
- **Tested locally:** a model of the old guard hangs the old executor and not the new one.
- **Verified only by CI:** the new native sweep and the concurrent cases in the security and container smokes.
- **Not measured:** a released job with parallel calls.

**Wait for the kill (16 November, [journal 200](200-wait-for-the-kill.md)).** The worker's process guard gave a SIGKILLed leftover about 100 x 1 ms to be reaped and failed the command otherwise. The kernel frees a killed process's memory before it can be reaped, about 63 ms per GiB on CI, so a large test process left by `… | head` cost one command its whole result. The guard now repeats its passes with no time limit until nothing is left. A first version blocked on each killed process, and review showed that it left later generations running behind a process that could not die, or behind a traced zombie whose tracer was one of them.

- A time window around an event that is certain (death after SIGKILL) is a guess; wait for the event itself, and keep a bound only where the event is not certain (here, a tree that keeps making new processes).
- When you wait, never wait on one thing while other work that could proceed is held behind it.
- An error that the code swallows (`catch {}`) leaves the next investigation with a symptom and no name; carry the detail even when the caller's message stays short.

Evidence boundary:

- **Measured:** the lost result on production (job `46463771`); the leftover process on macOS (4 of 4); the kill-to-exit times on CI.
- **Verified only by CI:** the new sweep and the eight leftover cases in the security smoke, plus the old guard failing them and the first version freezing (see journal 200).
- **Not measured:** a production command with a large leftover after the fix; reap times on a coding box.

**Pi 1.5.2 (17 November, [journal 203](203-pi-1-5-2.md)).** Moving the worker from Pi 1.1.0 to 1.5.2 broke one thing: the worker's own `grep`. It keeps Pi's schema and description and replaces only the function that runs ripgrep, so that `.git` and `.env` files stay out. Pi 1.5.1 changed `glob` to be relative to `path` and said so in the description. The worker went on matching from the workspace root, so the model was told one rule and got another.

- A tool that borrows another tool's description has borrowed a contract. After an upgrade, compare the text the model is sent, not only the types: the build and every existing test passed with the mismatch in place.
- The quickest way to find what an upgrade changes for the model was to record the same session's requests on both versions and compare them whole. Four things differed; one of them needed a change.
- A session written by the old version has to continue on the new one, because a job can move to a new worker image mid-way ([journal 202](202-retired-image-moves-itself.md)). Testing that needs both versions installed side by side, so it cannot be a permanent test; it was run once and its result recorded.
- Comments that name the version of a dependency they were read from are worth the trouble: they showed exactly which claims had to be read again.

Evidence boundary:

- **Tested locally:** the new `grep` test fails on the old function and passes on the new; the runtime's and the host's Pi tests pass on 1.5.2.
- **Measured locally, against a stand-in server:** the request comparison, and a 1.1.0 session continued on 1.5.2 whose requests pass the host's allowlist.
- **Not measured:** a real coding job on 1.5.2; the effect of Pi's shorter system prompt on a job.

## A job must be able to ask, answer and finish — 13 December 2026

**What a review of one job found** ([journal 238](238-what-a-coding-job-could-not-say-or-do.md)). Coding job cd6b97b4 shipped its feature, and needed the owner four times because of things the harness did:

- **An instruction written to stop one behaviour forbade another.** "Never ask the owner to approve a plan" was added after a job asked for approval nobody wanted. It then stopped a coder from showing a plan the owner had asked for. An instruction about the owner should say what happens when the owner asks for the opposite.
- **A summary is not a question.** The coder left a question in a done report and a card cut it off. Cuts on text that is already bounded where it is written hide things; a question goes in an ask.
- **A gate that reads a state, not a result, can pass on nothing.** Devin's status was `success` with the text "review skipped". The owner removed the gate.
- **A gate needs someone who can open it.** The merge waited on review threads, and neither the coder (no GitHub access) nor the server (reads only) could close one. The coder now decides each thread in its report and the server carries it out.

Evidence boundary:

- **Measured:** the timeline from GitHub's record of PR 584 and the code at `48ff5df0`.
- **Tested:** the changed prompt, the report's answers, replies posted once, and the merge loop, with scripted models and a faked GitHub.
- **Not measured:** a real job using any of the four; whether the GitHub App is allowed to resolve a thread; why the internal reviewer approved the first candidate.

## A second provider for Pi jobs — 13 December 2026

**What changed** ([journal 241](241-pi-coding-on-gemini.md)). A Pi job could reach its model only at Anthropic. It can now reach Gemini the same way: Pi's own Google client in the box, the host adding the key and relaying the stream. The runtime moved from Pi 1.5.2 to 1.10.0 for the catalogue entries.

- **A second protocol showed which parts of the first were the protocol.** The queue for the job's model slot, the claim, cancellation, the deadline and the record did not depend on Anthropic. The request checks, the error shape, the stream reader and the pricing did. The split was found by adding the second route, not designed beforehand.
- **Let the dependency say which client a model needs.** The worker is told the provider's own model id and looks it up in Pi's catalogue. A new assignment field would have had to stay readable by every pinned worker image.
- **A model's limits come with the model.** The worker gave Pi the job's output allowance as the model's limit, which was right while every model allowed 128,000 tokens. Gemini 4 Neon allows 65,536, and Google refuses a request for more.
- **The upgrade drifted a borrowed tool again.** Pi's `find` description now promises that `*.ts` matches at any depth; the worker's own `glob` did not do that. The same lesson as `grep` in Pi 1.5.2: after an upgrade, compare the text the model is sent.
- **No fallback is a decision, with a cost.** A job stays on one provider because thinking and thought signatures do not cross providers (measured: Pi drops them). The cost is that a dead Anthropic key with `MODEL_PROVIDER=anthropic` stops Pi jobs until the provider is switched.

Evidence boundary:

- **Tested:** real Pi sessions through the real host route to a stand-in for the Gemini API, including compaction, a reviewer approval as proof, relayed errors and 18 refused request shapes; the Anthropic route's tests unchanged.
- **Measured:** what Pi 1.10.0's Google client puts on the wire, what it sends when a Claude session continues on Gemini, and a session started on Pi 1.5.2 continuing on 1.10.0 through the host's Anthropic checks.
- **Not measured:** any real Gemini call through the Pi route; a whole job on Gemini 4 Neon (quality, time, cost); a Neon reviewer reviewing a Neon coder.

## The same comment twice, and an approval as a request — 23 December 2026

**What changed** ([journal 247](247-outdated-review-comment-redelivered.md)). A PR comment's feedback id was a hash that included its `line`. GitHub rewrites `line` on later pushes (null when a review comment becomes outdated, a new number when lines above it shift), so the coder's own fix gave each comment it addressed a new id, and the comment was delivered again before the thread was resolved. Separately, every non-pending review on the head was feedback, so an approval with a short body started a round. Together, measured on production from 16 November to 12 December: 8 rounds that needed no change across 4 jobs, $2.86 and 8 box boots.

- An identity must be built only from fields the other system never changes by itself. Read which fields a provider rewrites (here `line` and `position`, with `original_line` kept) before hashing a whole record.
- The text shown to the model and the key that says "already delivered" are two things. Building one from the other ties delivery to every detail of presentation.
- When a job repeats work, look for what made the input look new before adding anything that counts or limits the repeats.
- Read what an input asks for, not only that it arrived. An approval is a review, but it asks for nothing.
- The first write-up said the two line fields are equal until a comment is outdated. The reviewer found comments in this repository where they differ while the comment is current. A statement about another system's data needs a look at more than the one incident's rows.

Evidence boundary:

- **Measured:** the repeat deliveries and the approval round on production (jobs `8966bd0f`, `ea667364`, `cd6b97b4`); the fields GitHub returns for PR 535's comments; the threads and reviews of the open PRs 517 and 535.
- **Tested locally:** the real PR reader feeding the real automation starts no round for an outdated comment or an approval and does for a new or edited comment; the tests fail on main's code.
- **Not measured:** a production job after the fix.

## Ask the cache for the gaps the loop really has — 23 December 2026

**What a cost profile found** ([journal 243](243-coding-cache-misses.md)). Over six jobs, 38% of coding spend was 22 calls that wrote a whole session to the prompt cache again. Every one came after a gap of more than five minutes since the same role's last call.

- **A borrowed tool's helper can only work while the harness lets it run.** Pi's cache warmer lives in the session object, and the runtime closes the session when a run ends. The idle role, the one that most needed a warm cache, never had one.
- **A default lifetime is a choice about the workload.** Pi asks for Anthropic's 5-minute cache unless told otherwise. A coding job alternates two sessions and resumes them in new boxes, so its gaps are 6 minutes to hours. Pi has its own option for the 1-hour cache, and it also moves the warmer's schedule, so it was preferred to a host rewrite.
- **A longer lifetime is not free.** A 1-hour write costs 1.6 times a 5-minute one, on every write. It pays only when enough of the misses fall inside the hour. Work out the break-even from the measured split before calling it a saving.
- **Log what is refused, or the next measurement cannot tell "not sent" from "refused".** Refused warm calls left no trace.

Evidence boundary:

- **Measured** (by the requesting session, production records): the 22 misses, their gaps and costs, the 16 warmer calls.
- **Tested:** Pi's requests through the host with 1-hour breakpoints; a resumed session repeats its cached prefix; the host's breakpoint check; the refused-warm log lines.
- **Not measured:** any real 1-hour cache write or read; the share of round starts within the hour, on which the net saving depends.

> **Update, 23 December 2026 ([journal 243](243-coding-cache-misses.md#measured-split-of-the-misses--2026-12-23)):** the share is now measured on the past jobs: 18 of the 22 misses ($6.45 of $7.54) began within the hour, so by back-calculation the change would have cut those jobs' write-side spend by about $3.81. Still not measured: a job run under the change.

## New models arrive through the catalogue — 23 December 2026

**What changed** ([journal 246](246-pi-1-11-and-the-5-6-coding-models.md)). Claude Opus 5.6 and Sonnet 5.6 could not be named for a Pi job until the worker carried a Pi whose catalogue lists them, so the runtime moved from Pi 1.10.0 to 1.11.0 first, ahead of the configuration.

- **A new model is three changes in a fixed order.** The gateway's policy must map the slug, the worker image must carry a catalogue with the id, and only then may the configuration name it. A configuration that runs ahead of the image makes a job the worker refuses; one that runs ahead of the policy makes a job the controller refuses.
- **Reading the provider's own list of breaking changes against what Pi sends took less time than a test would have.** Each of the 5.6 models' changes was already met by something Pi sends (`drop_block`, adaptive thinking, an explicit effort) or handles in 1.11.0 (strict schemas). None needed a change of ours.
- **A test that quotes the dependency's own words breaks on an upgrade that improves them.** The one failing test expected "Read image file [image/png]"; Pi now names the file.
- **"No change" has to be read from the old behaviour, not the new description.** The entry first said the file tools' new path lookup changed nothing for us. The review found what the old version did that the new one does not: it dropped a leading `@` from a path.

Evidence boundary:

- **Tested:** real Pi sessions on both 5.6 ids through the host route to a stand-in; the catalogue lookups; the suites that pass on 1.10.0.
- **Read, not run:** Anthropic's documented behaviour of the 5.6 models.
- **Not measured:** any call to a 5.6 model or to Gemini Helium; a job on Pi 1.11.0.
