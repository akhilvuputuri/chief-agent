# 215 — Where does Chief keep a script, and why does a check need a model?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: released 3 December 2026 in `4ce7d90b` (PR 543) by the operator rollout; no request or routine has used it yet. Phase 3 (first part) and Phase 2 items 2.3 and the quiet-run note of [the upgrade plan](../chief-computer-plan.md). The operator rollout below has run. Design: [the shell](../shell.md), [scheduled routines](../scheduled-routines.md).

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

Review (3 December, Claude Opus 5.5, head `a921cf0a`): approved, with two should-fix items and nits. All taken unless noted.

- **A woken run that stayed silent overwrote the command's result.** The quiet-run note was written to the same column without a condition. It is now written only for a run with no command, so the occurrence keeps the command's output and exit code.
- **A result that could not be recorded left the routine stuck.** If the write after the command failed, the occurrence stayed open and every later slot was an overlap until the next restart. The occurrence is now closed on any failure of the command path.
- **Nits taken:**
  - the description tells the model to make the command exit 0 when it has nothing to report, since a `grep -q` that finds nothing exits 1 and would wake Chief on every slot;
  - a routine cancelled or paused while its command runs has its result recorded and nothing sent or woken;
  - an output too long to show whole wakes Chief and is not sent as it is, because the shown text would point the owner at a file only Chief can read;
  - a command is trimmed, so one of only spaces is refused;
  - the gateway refuses to start without migration 038, with the same message form as the other migrations.
- **Noted, not changed:**
  - a restart in the moment between a command finishing and its output being saved for sending loses that one result;
  - a routine edited while its command runs acts on the result with the instruction it had when the command started.
- **Could not be checked by the reviewer or here (no Docker):** that the gateway's user can write the new volume, and that `pip install` falls back to the home. The first is what the rollout's probe tests; the second is first tried after the rollout.

The corrected head was reviewed again; see the release closure.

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

### Release closure — 2026-12-03

[PR 543](https://github.com/akhilvuputuri/chief-agent/pull/543) merged as `4ce7d90b`. An independent review (Claude Opus 5.5) approved head `a921cf0a` with two should-fix items and then the corrected, rebased head `46fb8682`. Every PR check that runs on a pull request passed on that head; the image job is skipped there.

The owner approved the merge and the rollout for this change on 3 December. The rollout ran straight after the merge:

- **Before:** main, `BASE` in the script and the host's `RELEASE` were all `5b34e14b`; no run was active and no input was queued; the database was at migration 37; no `chief-home` volume existed.
- **Files:** a `git archive` of `4ce7d90b`, whose header names that commit, and the script extracted from that archive. Their SHA-256 were compared on the host with the local ones before the run, and both files were removed from the host afterwards.
- **Run:** started detached from the SSH session, so a dropped connection could not stop it midway. It printed `{"deployed": "4ce7d90b…", "healthy": true, "migration": 38, "home": "/home/chief"}` and exited 0.
- **Pipeline afterwards:** on main, `checks` run 47011563852 and `release` run 47012268167 succeeded, the ordinary release redeploying the same commit now that the database and Compose match.

Measured on the host over SSH after the rollout:

- `RELEASE_SHA` is `4ce7d90b`, the gateway is healthy, and it logged no warning or error in its first ten minutes (so no `shell.home_unavailable`).
- `CHIEF_HOME` is `/home/chief`. The directory is owned by `node:node`, on the host's ext4 disk with no `noexec`, and the gateway created `.outputs` in it at startup.
- `python3 -m pip install --dry-run` with that home answers "Defaulting to user installation" and would install. This was the second thing that could not be checked without a container.
- The database is at migration 38 and the six new columns exist.
- Disk: 84% used, 9.6 GB free, down from 12 GB before the image was built on the host.

Not measured: the `shell` tool or a scheduled command used by the model in production. No owner message arrived in that window.

## Follow-up and next iteration

- After the rollout: ask Chief for a real check (the flight request of 30 November) and read the routine's history.
- Files the owner sends landing in the home, `file_send` from it, file tools, history and backup (rest of Phase 3).
- Skills that carry scripts (Phase 4).
