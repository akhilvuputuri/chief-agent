# 220 — How can a scheduled watch be honest about what it could see and do?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: tested. Built on a branch for [issue 507](https://github.com/akhilvuputuri/chief-agent/issues/507); not merged or released. Live acceptance on a real watch is pending.

## User-visible problem and preceding iteration

A watch (a responsibility with a schedule, [design](../responsibilities.md), [journal 54](54-responsibilities.md)) ran every two hours without being able to read the page it was set up for, and recorded "unchanged" every time while the watched thing changed twice. The owner was never told. The same watch had been created with an outcome its run could not carry out (open one exact page, with a browser if needed), and with an end condition that differed from the one Chief's reply promised. Its report tool also failed on most first calls.

Since the issue was filed, routines can run as often as wanted and finish silently ([journal 214](214-quiet-frequent-scheduled-runs.md), [journal 215](215-a-home-that-lasts-and-scheduled-commands.md)), and the [computer plan](../chief-computer-plan.md) proposes retiring the watch pipeline in favour of routines (decision D7, not taken). These fixes are therefore kept small and aimed at honesty, not at growing watches.

## Evidence

From the issue, which read two weeks of production traces (30 October to 13 November 2026: 132 traces, 63 owner turns) in agentwatch. Trace IDs are 8-character prefixes.

- **Reported (from traces):** eight scheduled runs on 10–11 November (3b246403, 5dc2588e, 854e7ee8, 19f8a6a3, d4567941, 322b463d, dc0ea50a, 4dd978a0) each saved a finding with empty `changed` and quiet attention. Seven `web_read` and two `web_search` calls were refused; seven findings carried the same fact key; 33 model calls, about $0.89. A normal turn afterwards (07c7ce72) read the same page at once with a browser agent.
- **Reported:** creation turn d4a769dc saved `end: "first_match"` while the reply said the watch would stop at delivery; the card showed the raw value. No parcel record ID was passed.
- **Reported:** the report tool's first call failed in 7 of 8 runs (the model sent the ten fields flat while the tool took one nested `finding` object). In 4dd978a0 the report and `finish_turn` were in the same step: the report failed, the finish ran, nothing was saved and the watch paused.
- **Not known:** what Telegram delivered for the quiet findings, and why the provider garbled the nested object.

## Diagnosis and alternatives

1. The finding had no "could not check" outcome, so an empty `changed` meant unchanged whatever the run had read.
2. A scheduled watch run gets only its one exact `publicQuery` search and pages that search returned (plus mail and parcel records when configured). The `responsibility_create` description did not say so, so Chief proposed a watch that needed a browser and a page that is never a search result.
3. The `end` options had no descriptions, the card printed the raw value, and "until delivered" (`all_parcels_terminal`) needs parcel IDs that the description did not mention.
4. `responsibility_report` was the only tool whose single parameter was a nested object. The custom loop honoured a `finish_turn` in a step whose report had failed.

The issue suggested refusing a spec whose outcome names a source the run cannot open. Instead, following the owner's 30 November decision that Chief may run anything on its own machine, a watch may read the exact `https` links its owner-confirmed spec names; the owner sees and confirms them on the card. Refusing them would protect nothing.

## Implementation and review

- **Could not check** (`src/responsibility-schema.ts`, `src/responsibilities.ts`, `src/responsibility-worker.ts`): the finding gains `couldNotCheck` (boolean, default false), stored inside the existing finding JSON, so no migration. In `report()` the host sets it when the run read no source successfully (no successful `web_search`, `web_read`, `gmail_read` or `parcel_list`, and no admitted parcel or calendar change, which are the host's own observations). The model can also set it when what it read does not show the thing. A could-not-check finding has `changed` cleared and `resolved` false, so it can never close a first-match watch. The worker stores it with reason `could_not_check`, never `not_actionable`, under its own fact key so it is never deduplicated against a real finding. The owner is told on the first such run of a streak (when the watch's previous finding was not could-not-check), with a host line saying this is not a report that nothing changed; later runs in the streak stay quiet.
- **Reach** (`src/runtime.ts`, `src/responsibilities.ts`): the `responsibility_create` description states what a run can reach, that it has no browser or shell, and that checking one specific page or endpoint on a schedule is `routine_create`'s job. `authorize()` also lets `web_read` open exact `https` links written in `outcome` or `publicQuery`; the card lists them as "Pages it may read directly".
- **End condition** (`src/responsibility-schema.ts`, `src/runtime.ts`, `src/responsibilities.ts`): `end` carries a description of each value; the card words it plainly ("Ends: when every watched parcel is delivered, cancelled or archived"); the description tells Chief to pass the parcel record's ID for "until delivered". `jsonSchema()` now copies a Zod `.describe()` into the tool schema, which it previously dropped. Side effect: the existing description of `finish_turn`'s `silent` field ([journal 214](214-quiet-frequent-scheduled-runs.md)) now reaches the model too, as its author intended.
- **Report** (`src/responsibility-schema.ts`, `src/responsibilities.ts`, `src/custom-agent.ts`, `src/agent.ts`): the finding's fields are the tool's own parameters, and the host wraps them into one finding. In the custom loop, a `finish_turn` in the same step as a failed `responsibility_report` does not end the run: before the report it is refused with a reason, after it the finish is withdrawn and the report's error says so.

Independent review: pending.

## Verification and outcome

- **Tested:** `kite test tests/responsibilities.test.ts` (38 pass, 0 fail), including four new tests: a run that read nothing records could-not-check, cannot resolve, tells the owner once per streak and is not deduplicated; the next working check is unchanged again; a watch can read an exact link from its outcome but not another; the card wording, the create description and the `end` schema description; and, through the real loop, a flat report, a garbled report plus `finish_turn` in one step that does not end the run, and a corrected report that saves the finding and completes the task. Related suites (custom runtime, routines, memory repair, tool domains, cache key, context budget, canvases, steering) pass.
- **Not verified:** a real scheduled watch in production; whether models now send the flat report on the first call (hypothesis: yes, as for every other flat tool); whether the model sets `couldNotCheck` itself when a search succeeds but says nothing about the thing (in the incident the permitted search returned nothing about the thing; the host rule covers only runs that read nothing successfully).

### Release closure — 3 December 2026

[PR 549](https://github.com/akhilvuputuri/chief-agent/pull/549), approved head `435169f2` (independent review, Claude Opus 5.5: **approve**, no defects), merged as `a9435672`, live since `a9435672` (release run 47015955799). Read back from the host at 02:21 UTC: `RELEASE` is `be32b61f` and the gateway is healthy. No owner turn or nightly run had used the change when this was written, so nothing here is measured in production yet.

Reviewer's notes, not changed:

- **The schema change reaches further than this entry said.** `jsonSchema()` copying `.describe()` text exposes, besides `finish_turn.silent`: `spec.end` on `responsibility_create` and `responsibility_update`, `responsibility_report.couldNotCheck`, several fields of `judge_fact`, `judge_turn` and `repair_fact`, and (by reading the code) fields of `learn_fact` and `learn_procedure`. None is wrong and the longest is 351 characters. The memory judge, repair and learner therefore see descriptions they did not see before, with no prompt version change, which could shift their measured baselines.
- Existing watches gain read access to links in their outcome though the card the owner confirmed did not list them; the owner did see the outcome text.
- A could-not-check finding that coincides with a parcel's completion gets both lines in its reply.

## Follow-up and next iteration

Decision D7 (retire watches for routines) remains with the owner. If watches stay, measure first-call report success and could-not-check notices over a few weeks of real runs.
