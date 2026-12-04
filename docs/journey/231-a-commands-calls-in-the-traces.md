# 231 — Where do a script's tool calls show up when no turn made them?

Work date(s): 2026-12-03 to 2026-12-04. Written/revised: 2026-12-04.
Status: released 4 December 2026 in `d482a618` (PR 570); no routine's command has called a tool in production yet. A follow-up of [journal 226](226-a-command-calls-chiefs-tools.md), which listed it as left.

## User-visible problem and preceding iteration

The owner finds Chief's faults by reading traces. Since journal 226 a routine's command can call Chief's tools with `chief tool`, with no model turn. Those calls were recorded in the database and nowhere else:

- **No trace.** A tool call's span is sent only when its run has a trace. A routine command's run is created by the host at its first call and never had one, so its calls were dropped from the trace export without a word.
- **Exactly where new behaviour will appear.** A scheduled script that reads mail every few minutes would be the busiest thing Chief does, and the one thing the traces did not show.

## Evidence

- **Measured (code at `f3f59a32`):** `callFinished` in `src/otel.ts` sends a tool span only when it finds the run's state, which `runStarted` creates. `bridgeCall` in `src/agent.ts` inserted the run's row and did not start a trace. The review of journal 226 noted the same.
- **Not measured:** a routine's command calling a tool in production. None has.

## Diagnosis and alternatives

**The run's trace starts when the host creates the run, and ends when the command does.**

- `bridgeCall` starts the trace at the moment it inserts the run's row, which is the command's first tool call.
- The scheduler ends it when the command returns. If the command called no tool there is no run, and ending does nothing.
- The trace is named after the occurrence, as the run is, so a trace can be matched to `routine_history`.

**Its own service.** The run is exported under the service `chief-command`, with the agent name `command`. The learner's runs are exported under `chief-learner` for the same reason: the monitors and limits set for turns should not count a script's calls.

- **Leave them under `chief`.** Rejected: a script that polls every few minutes would dominate the error and latency figures the turn monitors read.
- **One trace per call.** Rejected: the calls of one command belong together, and the run's span says how long the command took from its first call.

**What is still not traced.** A job a command left running after it returned may call tools later. By then the run's trace has ended, so those calls are recorded in the database and not exported. The same is true after a restart.

## Implementation and review

- **`src/agent.ts`.** `bridgeCall` starts the trace when its insert created the run.
- **`src/routines.ts`.** The scheduler ends the trace after the command.

No database, Compose or image-layout change. An ordinary release.

### Review — 2026-12-04

An independent review (Claude Opus 5.5) of head `dfbd30f1` approved it with nothing to fix. It confirmed that every trace call is wrapped so none can throw into the bridge or the scheduler, that two first calls arriving together start one trace, and that the occurrence's id cannot collide with another run's. Its notes:

- **One case the section above does not cover.** If a command calls no tool and then leaves a job running, that job's first call creates the run after the scheduler's stop has already done nothing. Its tool spans are then exported with no run span above them. So "not exported" above should read "not exported, or exported without their run's span".
- **The comment in `bridgeCall`** says the scheduler ends the trace. That holds for a routine's command, the only caller that takes that branch.
- **Not checkable from the repository:** that the monitors set for turns leave the `chief-command` service out. They are configured in agentwatch.
- **Untested:** a call from a job after its command returned, two first calls at the same moment, and a restart during a command.

## Verification and outcome

`tests/tool-bridge.test.ts`: through the real scheduler, shell, bridge and assistant, a routine whose command calls a tool twice exports one run span under `chief-command` and two tool spans under it, in a trace named after the occurrence. A routine whose command calls no tool leaves no run and no trace.

**Not measured:** a trace of a real routine's command in production.

The full local check passed on this change before it was committed.

### Release closure — 2026-12-04

- **Held, then committed.** The change was finished on 3 December and held uncommitted at the owner's request until after midnight Singapore time.
- **Merged.** [PR 570](https://github.com/akhilvuputuri/chief-agent/pull/570) as `d482a618`, from reviewed head `dfbd30f1`, with every check run on that commit successful.
- **Released.** On main, `checks` run 47213767841 and `release` run 47214895802 succeeded.
- **On the host (read-only):** `RELEASE` is `d482a618`; all seven containers are healthy; the built code contains the change; the gateway logged no warning or error after starting. Memory 1,289 of 1,906 MB used, swap 951 MB, disk 62%.
- **Not measured:** a trace of a routine's command in production.

## Follow-up and next iteration

- **Read the first one.** When a routine's command first calls a tool in production, look for its trace under `chief-command`.
