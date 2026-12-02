# The shell

Added 2 December 2026 ([journal 213](journey/213-chief-gets-a-shell.md)). Phase 1 of [the upgrade plan](chief-computer-plan.md).

## Decision

On 30 November 2026 the owner decided that Chief owns the always-on machine it runs on and should be able to run anything there, as agents of this kind generally do. Coding boxes remain extra compute for coding jobs; they are not an isolation layer for Chief.

This is the specific request that `AGENTS.md` requires for runtime shell access. It replaces the earlier position, written when the concern was Chief editing and deploying itself from the production container ([Hermes handover](history/hermes-handover.md), section 10). Self-deployment is unchanged and still not allowed.

## What it is

One tool, `shell`, offered to the coordinator on every turn, live or scheduled, when bash can start in the gateway container.

| Input            | Meaning                                                          |
| ---------------- | ---------------------------------------------------------------- |
| `command`        | Run as `bash -lc <command>`                                      |
| `cwd`            | Absolute, or relative to the shell's home; the home when omitted |
| `timeoutSeconds` | 1 to 900; 120 when omitted                                       |

The result is `exitCode`, `signal` (if any), `timedOut`, `durationMs`, `cwd`, `stdout` and `stderr`. A command that exits non-zero is a successful tool call with that exit code.

- **Where it runs.** A child process of the gateway, in the gateway container, as the same user. There is no sandbox, proxy or allowlist.
- **Home.** `$HOME` is a `chief` directory under the system temporary directory (`/tmp/chief` in production). `/tmp` there is memory-backed and emptied when the container restarts, which happens on every release. Nothing kept there lasts. A persistent home is Phase 3 of the plan.
- **Installed.** bash and coreutils from the base image, plus `curl`, `jq`, `git`, `python3` with `pip` and `venv`, `ripgrep`, `unzip` and CA certificates (`Dockerfile`). The container's root filesystem is read-only, so system packages cannot be added at run time; Python packages can go into a virtual environment under `$HOME`.
- **Each call is a new bash.** Files carry over between calls; variables and the working directory do not.
- **Long output.** Each stream is written to a file as it arrives. The result shows its first 12,000 and last 4,000 characters; when there is more, the result names the file and its length and the file is kept, to be read in parts with another command.
- **Timeout and cancel.** The command runs in its own process group. A timeout or a cancelled turn kills the group. A process the command deliberately leaves in the background does not hold the call open.

## What the host does about secrets

The gateway process holds every integration credential. A command runs beside it, so these are measures against accidents, not a wall:

- **Environment.** The command's environment is the gateway's without any variable whose name contains KEY, TOKEN, SECRET, PASSWORD or CREDENTIALS, and without `DATABASE_URL` (`shellEnvironment` in `src/shell-tool.ts`).
- **Returned text.** The host's own secret values (`src/secret-values.ts`) and credential-shaped strings (`src/trace-scrub.ts`) are removed from `stdout` and `stderr` before the result is returned, stored or traced. The output files on the machine are not altered.
- **Instruction.** The tool description tells the model not to send the machine's files or environment anywhere, and not to use the shell to do what an approval card or a read-only rule exists to stop.

What this does not prevent: a command can still read the gateway's environment from `/proc`, and can reach the network. Email and web pages Chief reads are untrusted, so text in them could try to steer a command. The owner accepted this on 30 November as the ordinary position of an agent that owns its machine. The integration rules in `AGENTS.md` (read-only Gmail, approval cards, IBKR drafts only, the library limits) remain rules that the host's own tools enforce and that the model is told to keep.

## How it sits in the runtime

- **Not part of the write lock.** `shell` is listed with the read operations (`src/execution.ts`), as the browsers are, so it can never be left uncertain or block another call, and the host never retries it. The model reads what a command did from its output.
- **Not granted to plugin agents.** It is in `NEVER_GRANTED` (`src/plugins.ts`). Helpers do not have it; scheduled routines do, because a routine run is a coordinator turn.
- **Journal and traces.** The command and the returned result are stored like any tool call (`runtime_calls`), after the redaction above.

## Not built yet

- A persistent home directory and file tools (Phase 3).
- Scheduled commands that run without a model turn, silent runs and intervals under an hour (Phase 2). Until then a scheduled check with the shell is a routine, which is a full model turn at most once an hour and always sends its reply.
- Background processes that wake Chief (Phase 6).

## Tests

`tests/shell-tool.test.ts`: exit codes and pipes; files but not variables carrying over; a long output saved whole and read back by the next command; timeout and cancel killing the process group; a background process not holding the call; secrets absent from the environment and removed from returned text; availability, classification and schema; and a model turn that reads a failing command as a result.
