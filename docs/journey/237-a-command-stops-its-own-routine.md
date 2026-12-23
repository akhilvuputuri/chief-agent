# 237 — Why could a scheduled script not switch itself off?

Work date(s): 2026-12-13. Written/revised: 2026-12-13.
Status: released 13 December 2026 in `f6eca1bd` (PR 585); no routine in production has stopped itself yet. A follow-up of [journal 236](236-a-stand-in-for-telegram.md), whose live run found it. Reference: [scheduled routines](../scheduled-routines.md).

## User-visible problem and preceding iteration

A routine can carry a command: a script the host runs on a schedule with no model turn ([journal 215](215-a-home-that-lasts-and-scheduled-commands.md)). Asked to say when a flight lands, Chief writes a script that checks every few minutes, prints once when the flight has landed, and then has no more to do.

- **The script could not stop its own routine.** In the live run of 8 December it called `chief tool routine_update` to cancel the routine and the host refused. The routine was left running every three minutes for nothing.
- **Who could change a routine:** a conversation with the owner, and since [journal 214](214-quiet-frequent-scheduled-runs.md) the routine's own background turn. A routine's command was neither.
- **The detour that did work** was for the script to print, be woken as a turn, and have the turn cancel the routine: a model call spent to do what the script already knew to do.

## Evidence

- **Measured, 8 December (run recorded in journal 236):** `routine_update` from the routine's command failed with "Only a foreground user request may change routines; a scheduled run may change only its own routine". The check in `RoutineTools.call` (`src/routines.ts`) looks for the calling run's turn; a command's tool calls run under the occurrence's id, which has no turn.
- **Owner decision, 13 December 2026:** asked "May a scheduled script switch off or change its own schedule?", with the recommendation to allow it, the owner answered "Yes, allow it".
- **Measured, 13 December, after the rule was changed:** the same scenario with the real model. The script cancelled its routine, and the owner was told nothing. Its output was dropped: the scheduler discards a command's output when the routine was stopped while the command ran (`RoutineScheduler` in `src/routines.ts`).
- **Measured, 13 December, after both changes:** the scenario passed. The chat showed the landing once, and the routine was cancelled.

## Diagnosis and alternatives

**A routine's command may change or cancel its own routine.** A `routine_update` is allowed when the calling run is an occurrence of that same routine, the routine has a command, and the owner is the same. Nothing else is allowed from a command with no turn: not another routine, and not a new one.

- **It is the whole of `routine_update`, on its own routine.** The question put to the owner named switching off and changing the schedule. The tool also changes the routine's name, instruction, missed-run policy, what happens to output, and the command itself, and a command may now change any of these on its own routine. That is what the routine's own background turn may already change. It is not narrowed to the two things the question named, since a narrower rule for the command than for the turn it can wake would only add a detour.

- **Why this adds no authority.** The tool bridge gives a command a signed token naming its run, so only that occurrence's command can call under that id. A turn the command woke could already make the same change.

**A command that stops its own routine still has its output acted on.** The rule that a stopped routine says nothing more was written for the owner cancelling while a command runs. It also caught the script that reports and switches itself off in one run, which is the natural way to write it. The output is now dropped only when someone else stopped the routine. The scheduler tells the two apart by whether this occurrence made a successful `routine_update`.

- **Tell the model to cancel in a later run.** Rejected: it works around the host, and costs a second run for every such check.
- **Send the output before running anything else.** Not possible: the output exists only once the command has returned.

**What did not change.** A command still cannot create a routine or change another one. The owner cancelling a routine while its command runs still silences it.

## Implementation and review

- **`src/routines.ts`, `RoutineTools.call`**: the allowance for a routine's own command, and the refusal message names it.
- **`src/routines.ts`, `RoutineScheduler`**: output is kept when the occurrence's own command stopped the routine.
- **`src/runtime.ts`**: the routine tool's description tells the model a command may change or cancel its own routine.
- **`evals/replay/run.ts`**: see below.

**The unexplained failure of 5 December very likely has this cause.** [Journal 233](233-a-replay-suite.md) recorded one `file-undo` run that stopped on an error with no cause captured. The same happened on 13 December, and the operational log the runner now keeps shows why for that run: the model call failed in 6 ms, before any request was sent. The runner's own spending ceiling refused it. A call is admitted only if its worst case fits under the ceiling. That worst case is about a dollar (every input byte counted as a token, and the whole 32,000-token output allowance), so with `--max-dollars=1` a call is refused once a few cents have been spent. Chief sees a failed model call and reports an error. The 5 December run kept no log, so its cause is inferred, not shown: it had the same ceiling (`--max-dollars=1`) and the same symptom.

- **Changed:** the runner counts the calls its ceiling refused and, when there are any, reports the scenario as stopped by the ceiling and not by Chief.

No database, Compose or image-layout change. An ordinary release.

### Review — 2026-12-13

An independent review (Claude Opus 5.5) of head `68fcbff6` found both code changes correct and their tests sufficient, and asked for two corrections to this journal:

- **Fixed: the cause of the 5 December failure was stated as shown.** It is shown for the 13 December run only. The text above now says it is inferred for 5 December.
- **Fixed: the allowance is wider than the question the owner was asked.** The paragraph above now says it is the whole of `routine_update` on the routine's own routine, the command included. The reviewer did not ask for the code to be narrowed.
- **Checked:** only an occurrence's own command can present that occurrence's id with no turn, since the gateway signs the token and gives that id only to the command it runs; a model turn always has a turn row.
- **Noted, left as it is:** if a command makes any successful change to its routine and the owner then stops the routine during the same run, the command's output is still acted on once.

The full local check passed on `68fcbff6`.

## Verification and outcome

- `tests/tool-bridge.test.ts`, through the real shell, bridge and scheduler:
  - a routine's command cancels its own routine; its attempts on another routine and on a new one are refused with the reason; an occurrence of a routine with no command, and another owner, are refused;
  - a command that cancels its routine and prints has the text sent once.
- The existing test that a routine stopped by the owner while its command runs sends nothing passes unchanged.
- Live, 13 December, `flight-landing` through the stand-in for Telegram on `anthropic/claude-opus-5.5`: three runs for about $0.27 in all. The first was stopped by the ceiling (`--max-dollars=1`); the second, with the rule changed, lost the message; the third, with both changes, passed.

**Not measured:** a routine in production stopping itself.

### Release closure — 2026-12-13

[PR 585](https://github.com/akhilvuputuri/chief-agent/pull/585) merged as `f6eca1bd` after the review approved head `bc8a9d3e` and every check on that head passed. `checks` run 49065140629 and `release` run 49065479527 succeeded.

- **On the host:** the release file and the running gateway both name `f6eca1bd`, all seven containers are healthy, and the gateway logged no warning or error after it started.
- **The new rule is in the running code:** the gateway's built `routines.js` has the new refusal message.

## Follow-up and next iteration

- **The command has to know its routine's id.** In the runs Chief saved the id to a file after creating the routine. Giving the command its routine's id in its environment would save that step; not done.
- **The spending ceiling's reservation** is far above what a call costs. A closer estimate would let a low ceiling be used; not done.
