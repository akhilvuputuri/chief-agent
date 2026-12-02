# 215 — Where does Chief keep a script, and why does a check need a model?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: tested; not yet reviewed, merged or rolled out. Phase 3 (first part) and Phase 2 items 2.3 and the quiet-run note of [the upgrade plan](../chief-computer-plan.md). Needs the operator rollout below. Design: [the shell](../shell.md), [scheduled routines](../scheduled-routines.md).

## User-visible problem and preceding iteration

[Journal 213](213-chief-gets-a-shell.md) gave Chief a shell and [journal 214](214-quiet-frequent-scheduled-runs.md) let a routine run every few minutes and stay quiet. Two things were still in the way of "watch this and tell me when it changes":

- **Nothing Chief wrote lasted.** The shell's home was a directory in memory, emptied on every release, where files could not be executed. A script, a note of the last value seen, or an installed tool was gone within hours on a day with several releases.
- **Every check was a model turn.** A routine that polls an endpoint every five minutes started 288 turns a day, each with the whole system prompt, to learn that nothing had changed.

## Evidence

- **Measured (production, 2 December):** the gateway's `/tmp` is a 954 MB tmpfs mounted `noexec`; the root filesystem is read-only; the host has 12 GB of disk free.
- **Measured (releases, 2 December):** five releases in one day, each of which emptied the scratch home.
- **Measured (code at `59e72659`):** a routine's occurrence always creates a work task and a model turn (`src/routines.ts`).
- **Not measured:** the image's behaviour in a container. Docker was not available where this was built, so the volume's ownership and `pip install` inside the image are first exercised by the rollout, which checks the home can be written and executed before it keeps the release.

## Diagnosis and alternatives

- **Make `/tmp` executable and bigger.** Rejected: it stays memory on a 2 GB host and is still emptied on restart.
- **A writable root filesystem and root user, so `apt` works** (decision D5 in the plan). Not taken: the plan recommends the home alone first. Language packages and downloaded programs install into the home.
- **Keep every check as a model turn and make turns cheaper.** Rejected: the cost comes from asking a model a question a command answers. Chief writes the command once; the host runs it.
- **A separate poller service.** Rejected: the routine scheduler already knows when things are due, and the shell already runs commands.

## Implementation and review

**A home that lasts**

- `compose.yaml`: a named volume, `chief-home`, mounted at `/home/chief` in the gateway, and `CHIEF_HOME` set to it. The gateway stays read-only apart from that volume, non-root, with no added capability.
- `Dockerfile`: creates `/home/chief` owned by the user the gateway runs as, which a new volume inherits, and sets `PIP_BREAK_SYSTEM_PACKAGES=1` so `pip install` falls back to the user's home (Debian marks the system Python as externally managed).
- `src/main.ts`, `src/shell-tool.ts`: the shell's home is `CHIEF_HOME` when it is set and can be written, otherwise the scratch directory as before, with a warning in the log.
- `src/runtime.ts`: the tool description tells the model which home it has. With the volume: files stay across restarts and releases, programs there can be executed, `/tmp` is memory, system packages cannot be added, and the disk is shared.

**Scheduled commands**

- `db/038_script_routines.sql` (additive): `command` and `on_output` on a routine; `command`, `exit_code`, `output` and `finished_at` on an occurrence.
- `src/protocol.ts`, `src/routines.ts`: `routine_create` and `routine_update` take `command` and `onOutput`. A routine with a command is refused where there is no shell. An empty command on update makes the routine a model turn again.
- `src/routines.ts`, `RoutineScheduler`: at each occurrence of a routine with a command, the host runs it with the shell, in Chief's home, and no task or model turn exists unless the result calls for one:
  - exit 0 and nothing printed: nothing more happens;
  - exit 0 with output: `send` saves the output for sending to the owner as it is, and `wake` starts an ordinary run of the routine with the output in its request;
  - a non-zero exit, a timeout, or a command that could not start: Chief is woken with the result, whatever `on_output` says.
- A command still running makes the next slot an overlap. One cut off by a restart is closed at startup and not run again; the next occurrence runs it.
- A woken run is the routine's own run, so it can stay quiet, change the command or cancel the routine.
- **A quiet run leaves its line** on the occurrence, where `routine_history` shows it. Journal 214 could not store it.

Tests: `tests/routines.test.ts` (a quiet command leaves only its record and starts no task; output sent as it is; output waking Chief, with the command, exit code and output in the request; a failed command waking Chief even when the routine says send; overlap while a command runs and closing after a restart; a command needing a shell and an empty command removing it; and a real command through the real shell that prints once and then stays quiet, keeping its state in a file). `tests/shell-tool.test.ts` (the description for each kind of home). `scripts/test-deploy-chief-home.py` (19 offline cases for the rollout).

Review: see the release closure once recorded.

## Operator rollout

A database and a Compose change, so the ordinary release refuses this merge and every later one until the rollout has run. Merge only when the rollout can follow at once, with `BASE` in `scripts/deploy-chief-home.py` equal to the live release.

```sh
SHA=<merged main SHA>
git archive --format=tar "$SHA" -o /tmp/chief-$SHA.tar
scp /tmp/chief-$SHA.tar scripts/deploy-chief-home.py chief-prod:/tmp/
ssh chief-prod "sudo python3 /tmp/deploy-chief-home.py /tmp/chief-$SHA.tar $SHA"
```

Compare the uploaded script's and archive's SHA-256 with the merged ones before running it. The script builds the image, refuses while work is running, applies migration 038, writes the new Compose file, starts the gateway, and checks from inside the container that `/home/chief` can be written and a file there executed. On any failure it restores the previous image and Compose file; the added columns and the empty volume stay.

## Verification and outcome

- **Tested:** see the release closure once recorded.
- **Not measured:** everything in the container (see Evidence); a real scheduled command in production; disk used by the home over time.
- **Known limits of this step:**
  - **No backup of the home.** The nightly backup covers the database only. Changing it is a host change and is part of host hygiene (plan item 0.11).
  - **No history or undo** for what Chief writes there, and no file tools beside the shell.
  - **What `send` posts is not in Chief's conversation memory**, since no run produced it. A routine whose message the owner may reply to should use `wake`.
  - **Occurrence rows are not pruned.** A quiet command leaves one small row per run: about 105,000 a year for a check every five minutes. Pruning waits for real numbers.
  - **A command runs for at most 120 seconds**, the shell's default; a routine cannot yet set its own.

## Follow-up and next iteration

- After the rollout: ask Chief for a real check (the flight request of 30 November) and read the routine's history.
- Files the owner sends landing in the home, `file_send` from it, file tools, history and backup (rest of Phase 3).
- Skills that carry scripts (Phase 4).
