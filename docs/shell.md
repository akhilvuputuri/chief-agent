# The shell

Added 2 December 2026 ([journal 213](journey/213-chief-gets-a-shell.md)). Phase 1 of [the upgrade plan](chief-computer-plan.md).

## Decision

On 30 November 2026 the owner decided that Chief owns the always-on machine it runs on and should be able to run anything there, as agents of this kind generally do. Coding boxes remain extra compute for coding jobs; they are not an isolation layer for Chief.

This is the specific request that `AGENTS.md` requires for runtime shell access. It replaces the earlier position, written when the concern was Chief editing and deploying itself from the production container ([Hermes handover](history/hermes-handover.md), section 10). Self-deployment is unchanged and still not allowed.

## What it is

One tool, `shell`, offered to the coordinator on every turn, live or scheduled, when bash can start in the gateway container.

| Input            | Meaning                                                          |
| ---------------- | ---------------------------------------------------------------- |
| `command`        | Run as `bash -c <command>`                                       |
| `cwd`            | Absolute, or relative to the shell's home; the home when omitted |
| `timeoutSeconds` | 1 to 600; 120 when omitted                                       |

The result is `exitCode`, `signal` (if any), `timedOut`, `durationMs`, `cwd`, `stdout` and `stderr`. A command that exits non-zero is a successful tool call with that exit code.

- **Where it runs.** A child process of the gateway, in the gateway container, as the same user. There is no sandbox, proxy or allowlist.
- **Not a login shell.** `bash -c`, so the command keeps the `PATH` the gateway has, with `$HOME/.local/bin` and `$HOME/bin` put first. A login shell would run Debian's `/etc/profile`, which replaces `PATH`.
- **Each call is a new bash.** Files carry over between calls; variables and the working directory do not.
- **Time.** A timeout or a cancelled turn kills the command's process group. The time a command takes counts against the turn's allocation (15 minutes by default), which is why one command may ask for at most 600 seconds. A process the command deliberately leaves in the background does not hold the call open. Its output pipes are kept open and drained, so it is not killed when it prints, but what it prints after the call is discarded: a background job that should keep its output redirects it to a file (`cmd > file 2>&1 &`).

## The scratch home, and its limits

`$HOME` is a `chief` directory under the system temporary directory: `/tmp/chief` in production. Measured in the production container on 2 December 2026, `/tmp` is a tmpfs of 954 MB mounted `rw,nosuid,nodev,noexec`. That has three consequences, and the tool description tells the model each of them:

- **Nothing lasts.** It is emptied when the container restarts, which happens on every release.
- **It is memory.** A file there uses the host's RAM, on a host with 2 GB.
- **Files there cannot be executed.** A script runs as `bash file.sh` or `python3 file.py`, not `./file`. A downloaded binary does not run. A Python package with compiled parts does not import from a virtual environment there, and `venv/bin/pip` does not start (`python3 -m pip` does); pure-Python packages work.

Changing the mount means a Compose change, which needs the operator rollout. Phase 3 of the plan replaces the scratch home with a persistent one and is where this is fixed.

**Installed** (`Dockerfile`): bash and coreutils from the base image, plus `curl`, `jq`, `git`, `python3` with `pip` and `venv`, `ripgrep`, `unzip` and CA certificates. The root filesystem is read-only, so system packages cannot be added at run time.

## Output

Each stream is written to a file under `$HOME/.outputs` as it arrives, byte for byte, and its text is decoded for the result.

- The result shows the first 12,000 and the last 4,000 characters of each stream.
- When a stream is longer than that, the result names its file and its size in bytes, and the file is kept; otherwise the file is deleted.
- **At most 20 MiB of each stream is saved.** The scratch home is memory, so a runaway output saved whole would take that memory from the gateway and Postgres. The stream is still read and counted to its end, and the result says how much was saved. A command that needs more kept redirects its own output to a file.
- **A file that cannot be written never throws.** The failure is recorded and said in the result. An unhandled stream error would end the gateway process.
- **Saved outputs are removed after an hour**, at the start of a later call, since they occupy memory.

## What the host does about secrets

The gateway process holds every integration credential. A command runs beside it, so these are measures against accidents, not a wall:

- **Environment.** The command's environment is the gateway's without any variable whose name contains KEY, TOKEN, SECRET, PASSWORD or CREDENTIALS in any letter case, and without `DATABASE_URL` (`shellEnvironment` in `src/shell-tool.ts`).
- **Returned text.** The host's own secret values (`src/secret-values.ts`) and credential-shaped strings (`src/trace-scrub.ts`) are removed from `stdout` and `stderr` before the result is returned, stored or traced. The output files on the machine are not altered, and a secret that falls across the cut between the shown start and end is only partly removed.
- **Instruction.** The tool description tells the model not to send the machine's files or environment anywhere, and not to use the shell to do what an approval card or a read-only rule exists to stop.

What this does not prevent: a command can still read the gateway's environment from `/proc`, and can reach the network. Email and web pages Chief reads are untrusted, so text in them could try to steer a command. The owner accepted this on 30 November as the ordinary position of an agent that owns its machine. The integration rules in `AGENTS.md` (read-only Gmail, approval cards, IBKR drafts only, the library limits) remain rules that the host's own tools enforce and that the model is told to keep.

## How it sits in the runtime

- **Not part of the write lock.** `shell` is listed with the read operations (`src/execution.ts`), as the browsers are, so it can never be left uncertain or block another call, and the host never retries it. The model reads what a command did from its output. Its journal row and log line therefore say `write: false`.
- **Not granted to plugin agents.** It is in `NEVER_GRANTED` (`src/plugins.ts`). Helpers do not have it, nor does a watch investigation; scheduled routines do, because a routine run is a coordinator turn.
- **A long command holds its turn.** A background work task runs one at a time (`src/work-worker.ts`), so a routine that runs a ten-minute command delays other background work for that long.
- **Journal and traces.** The command and the returned result are stored like any tool call (`runtime_calls`), after the redaction above.

## Not built yet

- A persistent, executable home directory and file tools (Phase 3).
- Scheduled commands that run without a model turn, silent runs and intervals under an hour (Phase 2). Until then a scheduled check with the shell is a routine, which is a full model turn at most once an hour and always sends its reply.
- Background processes that wake Chief (Phase 6).

## Tests

`tests/shell-tool.test.ts`: exit codes and pipes; files but not variables carrying over; a long output saved whole and read back by the next command; a binary output saved byte for byte; a runaway output saved only to the bound; an output file that cannot be written; the `PATH` kept and secret names in any case; timeout and cancel killing the process group; a background process not holding the call; secrets absent from the environment and removed from returned text; availability, classification and schema; and a model turn that reads a failing command as a result.

> **Update, 3 December 2026:** live in `baa8f5e2` (PR 540). In the production container curl 7.88.1, jq 1.6, Python 3.11.2, git 2.39.5 and ripgrep 13.0.0 run as user `node`. The command's output pipes now have an error listener ([journal 214](journey/214-quiet-frequent-scheduled-runs.md)). A routine's run can stay quiet and run more often than hourly since that change, which removes the second item under "Not built yet" except for commands that run without a model turn.

## Update, 3 December 2026: a home that lasts

[Journal 215](journey/215-a-home-that-lasts-and-scheduled-commands.md). Built and tested; it takes effect with the operator rollout described there. Where this section differs from "The scratch home, and its limits" above, this section is current once the rollout has run.

- **Home.** `$HOME` is `/home/chief`, a named volume (`chief-home`) on the host's disk. Compose sets `CHIEF_HOME` to it. What Chief puts there stays across restarts and releases.
- **Executable.** Files there can be run directly, so a downloaded program, a script with a shebang and a Python virtual environment with compiled packages work. `/tmp` is unchanged: memory, emptied on restart, `noexec`.
- **Python packages.** The image sets `PIP_BREAK_SYSTEM_PACKAGES=1`, so `pip install` falls back to `$HOME/.local`, which is on `PATH`. System packages still cannot be added: the root filesystem is read-only and the user is not root.
- **Fallback.** Without `CHIEF_HOME`, or when the directory cannot be written, the shell uses the scratch home as before and logs `shell.home_unavailable`. The tool description tells the model which home it has.
- **Saved outputs** go to `$HOME/.outputs` on the disk, still at most 20 MiB a stream and removed after an hour: the disk is shared with Postgres.
- **Scheduled commands** run there too ([scheduled routines](scheduled-routines.md), update of the same date), so a check can keep its state in a file.

Not built yet: a backup of the home, history or undo for what is written there, file tools beside the shell, and the bridges to Telegram files.

> **Update, 3 December 2026 (rolled out):** the home described above is live in `4ce7d90b`. On the host, `/home/chief` is owned by the gateway's user, sits on the ext4 disk without `noexec`, and `pip install` falls back to it ([journal 215](journey/215-a-home-that-lasts-and-scheduled-commands.md#release-closure--2026-12-03)).

## Update, 3 December 2026: files in and out of the home

[Journal 222](journey/222-files-in-and-out-of-the-home.md). Tested, not yet released. It replaces "the bridges to Telegram files" in the not-built list above.

- **`~/inbox`.** A photo, image, PDF or any other document the owner sends in Telegram is saved there, and the message the model reads names the path. Types that were refused before (a spreadsheet, a Word document, a ZIP, a scanned PDF) now reach Chief as a file to read with the shell. An invoice PDF taken by the private path still goes only to the encrypted vault.
- **`~/files`.** The file tools' space is this directory: an email attachment, a browser print, screenshot or download, a ZIP and a merged PDF are written there and stay until removed.
- **A `fileId` is a path.** `file_send`, `file_save`, `file_zip`, `file_merge` and the browser's `open` take any file's path, absolute or relative to the home, so a file the shell made can be sent to the owner.
- **Bound.** The file tools carry at most 20 MiB a file, because its bytes pass through the gateway's memory. The shell has no such bound.
- **Without a home** nothing changes: the in-memory file space, and the two refusals.

Still not built: file tools beside the shell (read, write, edit), history, and a backup of the home.

> **Update, 3 December 2026 (released):** the files section above is live in `8b2fb408` (PR 554). No file has been sent to or from Chief in production yet.

## Update, 3 December 2026: file tools and history

[Journal 224](journey/224-file-tools-and-history-for-the-home.md). Tested, not yet released. It replaces "file tools beside the shell" and "history" in the not-built lists above.

> **Update, 3 December 2026 (released):** this section is live in `123796e7` (PR 557). On the host the home holds no file and no repository yet; the first shell command or file write makes it. Not yet used by a real request.

**Three file tools**, offered wherever the shell is, taking a path that is absolute or relative to the home:

| Tool         | Input                                          | Result                                                                      |
| ------------ | ---------------------------------------------- | --------------------------------------------------------------------------- |
| `file_read`  | `path`, `offset` (first line, from 1), `limit` | `text`, `startLine`, `endLine`, `totalLines`, `bytes`, `nextOffset` if more |
| `file_write` | `path`, `content`                              | `path`, `bytes`, `created`, and `commit` with a history                     |
| `file_edit`  | `path`, `oldText`, `newText`, `replaceAll`     | `path`, `replacements`, `bytes`, and `commit` with a history                |

- **Read.** Up to 2,000 lines and 50,000 characters a call. A file over 20 MiB, a directory and a file that is not text are refused with the shell command to use instead. The host's secret values are removed from the returned text.
- **Edit.** `oldText` must match exactly and occur once, unless `replaceAll` is set. "Not found" and "found several times" are separate refusals. A file that is not UTF-8 is refused, since writing it back would damage it.
- **Classification.** All three are listed with the read operations, as the shell is, so none can be left uncertain or block a later call. `machineWrites` in `src/execution.ts` names the three operations that change the machine (`shell`, `file_write`, `file_edit`): the host never retries one. They are in `NEVER_GRANTED`.

**History.** With the persistent home, `/home/chief` is a git repository.

- **When.** The host commits after every shell command (scheduled commands included) and every `file_write` and `file_edit`, if anything changed. The subject is the operation and the first line of the command, or the path.
- **What.** Every file git does not ignore, up to 5 MiB each. The host writes a first `~/.gitignore` that leaves out `~/files`, `~/inbox`, `~/.outputs`, caches and installed packages (`.cache`, `.local`, `.npm`, `node_modules`, `venv`, `.venv`, `__pycache__`). Chief may change it, and an ignore file that already exists is kept as it is. A repository inside the home keeps its own history and is not recorded. A recorded file that grows past 5 MiB keeps its earlier versions and stops being updated.
- **Why the bound.** Git keeps every version for good, on a disk shared with Postgres. History is for what Chief writes.
- **Undo.** With the shell, in the home: `git log`, `git diff`, `git checkout <commit> -- <path>`. The shell's description says so.
- **Failure.** A snapshot that fails is logged as `home.snapshot_failed` and the call's result is unchanged. An index lock that git left behind when it was stopped mid-write (a restart) is removed once it is five minutes old, so it cannot stop every later snapshot.
- **A side effect.** Tools that honour ignore files, such as ripgrep, skip `~/files` and `~/inbox` when searching from the home. Naming the folder searches it.

**Output reaching the model.** The model-facing projection (`src/observations.ts`) had no entry for the shell, so a result over 12,000 characters as serialised was replaced by its first 10,000 characters, without the end of the output or the name of the saved file. The shell now has its own limit, above what two full streams serialise to, and what the "Output" section above describes is what the model receives.

Still not built: a backup of the home. The nightly backup stays on the same host, so it would add little; a copy off the host is the owner's decision ([backups](backups.md)).

Tests: `tests/home-files.test.ts`.

## Update, 3 December 2026: skills in the home

[Journal 225](journey/225-skills-chief-writes-itself.md). Tested, not yet released. The owner decided on 3 December that skills Chief writes itself need no approval (decision D6 of [the plan](chief-computer-plan.md)).

- **Shape.** A skill is a folder in `~/skills` holding `SKILL.md` and any scripts or files its method uses. `SKILL.md` starts with a frontmatter block (`name`, `description`) and then gives the method.
- **Listing.** As each of Chief's turns starts, the host lists the folders in `~/skills` that hold a `SKILL.md`. The context key `homeSkills` carries a note on what skills are, and each skill's `name` (the folder), `description` and `file`. Only the first 4 KiB of each `SKILL.md` are read for this. A skill written during a turn is listed from the next one.
- **Use.** Chief reads a skill with `file_read` and runs its scripts with the shell. There is no skill tool for these.
- **Authoring.** Chief writes and changes skills with the file tools or the shell. Nothing is approved. The home's history records every change and undoes one.
- **A fault is shown, not refused.** A `SKILL.md` without a frontmatter description is listed with a description saying what to add.
- **The database skills.** With a home, `skill_draft`, `skill_evaluate` and `skill_activate` are not offered ([versioned skills](versioned-skills.md)). The repository's skills are still read with `skill_read`.
- **Limits of a skill.** It grants no permission: approval cards and read-only rules are enforced by the host inside the tools. Chief does not install skills from anywhere. Nothing stops it from copying text it read elsewhere into a skill; the history is the record of that and the undo.
- **Helpers** have no shell and no file tools and are not given the list.

Not built: first skills shipped with the release. Chief writes each one from a real request.

> **Update, 3 December 2026 (released):** this section is live in `76dc0c62` (PR 559). The home holds no skill yet. With a home, the summary of the `skills` tool domain names the shipped skills' history; what `skill_history` and `skill_version_read` read is the versions saved in the database, of which there are none.

Tests: `tests/home-skills.test.ts`.

## Update, 3 December 2026: a command calls Chief's tools

[Journal 226](journey/226-a-command-calls-chiefs-tools.md). Tested, not yet released. The first step of Phase 5 of [the plan](chief-computer-plan.md).

- **The command.** `chief tool NAME 'JSON arguments'` prints the tool's result as one line of JSON. `-` reads the arguments from standard input, and no arguments means `{}`. A tool that fails prints its reason on standard error and exits 1; exit 2 means the command was used wrongly or the gateway could not be reached. `chief tools` lists the tools, one per line with the first sentence of its description, and `chief tools NAME` shows one's description and arguments.
- **The path.** The gateway listens on a Unix socket, `chief-tools.sock` in its own `/tmp`, readable and writable by its own user only. A command the shell starts gets `CHIEF_TOOLS_SOCKET` and `CHIEF_TOOLS_TOKEN` in its environment. Nothing outside the gateway's container can reach the socket, and a command still holds no credential.
- **The token** names the owner and the run, signed with a key made when the gateway starts. It ends with the process. A job left in the background keeps its access until then.
- **Checks.** The host validates the arguments against the tool's schema and applies what a model's call gets (`callScoped` in `src/agent.ts`): the state of the run's task, a cancelled turn, and an earlier write of the same kind with an unknown outcome. What needs the owner's approval still waits for it.
- **Record.** Each call that passes validation is a row in `runtime_calls` under the run, with a `call_id` starting `chief-` and `from: "chief tool"` in its arguments. A write to another service that fails without a classified reason is left "uncertain", as for the model.
- **Allocation.** A command's calls take nothing from the run's tool allocation.
- **New input.** A message from the owner during a turn does not stop a running command's calls; cancelling the turn does.
- **Approval cards** are sent after a reply or a routine's delivery. A scheduled command that asks for an approval should print what it asked for: its output wakes Chief or is sent to the owner, and the card goes out with that. A quiet one leaves the card for the owner's next exchange.
- **In a routine's command** there is no model turn. Its calls are recorded under a run that takes the occurrence's id, created at the first call with stop reason `command`.
- **What can be called.** Every tool enabled in the deployment, the ones Chief reaches through an agent included.

| Not callable                                                                | Why                                                                                               |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `shell`, `file_read`, `file_write`, `file_edit`                             | A command already has the machine and its files                                                   |
| `finish_turn`, `tools_load`, `agent_run`, `job_alignment_start/resume/read` | A model's turn runs them                                                                          |
| `work_*`, `browser`, `public_browser`, `file_send`                          | They belong to the turn that is running: its plan, its browser session, the files after its reply |

> **Update, 24 December 2026 ([journal 259](journey/259-remove-shadow-and-picker.md)):** `tools_load` no longer exists.

- **If the bridge cannot listen** the gateway logs `bridge.unavailable`, commands run as before, and the descriptions do not mention `chief tool`.

Not built: `chief notify`, a command that messages the owner. Not tested: an approval card requested from a routine's command.

Tests: `tests/tool-bridge.test.ts`. CI runs `chief` in the built image.

> **Update, 3 December 2026 (released):** this section is live in `45499884` (PR 561). On the host `chief` is on the gateway container's PATH and the socket exists with mode 600. No command has called a tool in production yet.

## Update, 3 December 2026: a command tells the owner something

[Journal 227](journey/227-a-command-tells-the-owner.md). Tested, not yet released. It replaces "Not built: `chief notify`" in the section above.

- **The command.** `chief notify 'text'` sends the owner one message. `-` reads the text from standard input. It prints nothing, so a scheduled command that notifies stays quiet. It exits 1 with the reason if the message was not sent.
- **How it goes out.** Through the bridge to the gateway, then as every other unprompted message does (`sendWorkMessage`): to the general chat, under a line that says where it came from. A routine's command is labelled "From routine 'NAME':", any other "From a command Chief ran:".
- **Approval cards** that are waiting go out after the message. A scheduled command that asks for an approval should say so with `chief notify` or by printing. During a turn, a notify also sends the cards that turn has requested so far, ahead of its reply.
- **Sent at once.** The command waits for the send and is told if it failed. Unlike a routine's sent output it is not queued, so it is not sent again after a restart.
- **Not in the conversation.** As with a routine's sent output, a later turn is not shown the message. A script that needs it remembered writes it to a file.

  > **Update, 23 December 2026 ([journal 255](journey/255-what-reaches-the-owner.md)):** the message is now recorded in the conversation when it is sent, labelled with where it came from and the time.

- **Record.** An event `command.notified` under the run, with the message's length and the routine's name. It is not a tool call and creates no run.
- **Bound.** At most 50,000 characters, as for a routine's sent output. A longer message is refused. Nothing limits how often a script sends.
- **Only the owner** receives it.

Tests: `tests/tool-bridge.test.ts`, `tests/routines.test.ts`.

> **Update, 3 December 2026 (released):** this section is live in `dfef56eb` (PR 563). No command has sent a message in production yet.

## Update, 3 December 2026: a command asks for a turn

[Journal 228](journey/228-a-command-asks-for-a-turn.md). Tested, not yet released. The first item of Phase 6 of [the plan](chief-computer-plan.md).

- **The command.** `chief wake 'text'` asks for a turn of Chief's own. `-` reads the text from standard input. It prints nothing, and exits 1 with the reason if no turn was queued.
- **What happens.** The host queues a background task whose request is the text, under two lines saying a command asked for it and that the text is a script's report, never the owner's instruction. The work worker runs it like any background turn, with none of any conversation.
- **Like a routine's run:** no typing indicator and no narration on the way; `finish_turn` with `silent` true sends nothing; a reply is sent under "From a command Chief ran:" or the routine's name; the task is done once the run has answered.
- **One at a time.** A second wake from the same command is refused until the first turn has started. Each wake is a model turn, so this keeps a looping script from queueing turns without end: at most one waits and up to three run at once. Nothing else limits how often a script wakes.
- **In a routine's command** printing wakes Chief with the routine's instruction, unless the routine sends its output instead; `chief wake` is for everything else.
- **A restart can lose a wake.** A restart pauses queued and running background tasks, and nothing resumes them without the owner. Turns that routines wake behave the same way.
- **Bound.** At most 12,000 characters, as for a routine command's output handed to its run. A longer text is refused; detail belongs in a file the text names.
- **Not a tool call:** nothing in `runtime_calls`. The task's `delivery_context` records `source: "command"` and the run the command belonged to.

Tests: `tests/tool-bridge.test.ts`, `tests/routines.test.ts`.

> **Update, 3 December 2026 (released):** this section is live in `a6c420d8` (PR 565). No command has asked for a turn in production yet.

> **Update, 3 December 2026 ([journal 231](journey/231-a-commands-calls-in-the-traces.md)):** built and tested, not yet released: the tool calls a routine's command makes with `chief tool` are exported to the traces. The run the host creates for them gets a trace at its first call, under the service `chief-command`, and the scheduler ends it when the command returns. Calls from a job the command left running afterwards are recorded in the database and not exported.

> **Update, 4 December 2026 (released):** live in `d482a618` (PR 570). One correction to the note above: a job left running by a command that had called no tool has its calls exported, with no run span above them. No routine's command has called a tool in production yet.

## Update, 23 December 2026: what the host does about secrets

[Journal 244](journey/244-a-secret-store-in-chiefs-home.md). Tested, not yet released; it waits for the owner's decision. It adds to "What the host does about secrets" above, which is otherwise unchanged.

- **A store in the home.** One file per secret at `~/.secrets/NAME` (folder 0700, files 0600), set by the owner with `/secret NAME value` in Telegram, listed with `/secret`, shown as set or not with `/secret NAME` and removed with `/secret NAME remove`. The host deletes the owner's message, and the value never enters the conversation, a run, a log or a trace. Without a persistent home the command says the feature is off.
- **For commands and gateway code.** A script reads `~/.secrets/NAME`. Gateway code calls `secret(NAME)` (`src/home-secrets.ts`): the environment variable of that name if set, else the file, read at call time. The command's environment is unchanged: secret-named variables are still removed from it.
- **Returned text.** Every stored value is registered with the exact-match redaction when set, at start-up and as each turn starts, so a command that prints one gets `[REDACTED_CREDENTIAL]` in its result. A value under 12 characters is not registered (the existing rule).
- **History.** `.secrets/` is ignored by the home's `.gitignore` (the line is added to an existing one, after its other lines) and left out of every snapshot.
- **What Chief is told.** Each turn's context lists the names (`homeSecrets`) with one sentence: read a key from `~/.secrets/NAME`, never print a value, and ask the owner for `/secret NAME value` rather than a key in ordinary chat.
- **Limits.** Any command Chief runs can read the store, as it can read the gateway's environment; that is the position of 30 November. The store is in the home volume, not in the nightly database backup.

Tests: `tests/home-secrets.test.ts`, `tests/telegram-self-test.test.ts`.
