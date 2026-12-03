# 224 — How does Chief change one line of a file, and get the old one back?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: released 3 December 2026 in `123796e7` (PR 557); no request has used the file tools or the history yet. Phase 3 ("File tools" and "History") of [the upgrade plan](../chief-computer-plan.md). Design: [the shell](../shell.md).

## User-visible problem and preceding iteration

[Journal 215](215-a-home-that-lasts-and-scheduled-commands.md) gave Chief a home directory that lasts and [journal 222](222-files-in-and-out-of-the-home.md) connected it to Telegram and the file tools. Two things the plan lists for the home were still missing, and a third was found while building them:

- **No tools for a file's text.** To write a script Chief had only the shell: a heredoc with the script quoted inside a command, and `sed` to change a line. Every comparable agent has three small tools for this (read, write, edit), and models are trained on that shape.
- **No undo.** A command or a write that damaged a script or a note left nothing to go back to.
- **A long shell output did not reach the model as the shell returned it.** See Evidence.

## Evidence

- **Measured (code at `8e95e619`):**
  - No tool reads or writes a file's text. The existing file tools carry files between places and never show their contents.
  - The home is not a repository, and nothing records what is written there.
  - `src/shell-tool.ts` returns the first 12,000 and last 4,000 characters of each stream and names the file that holds the rest. `src/observations.ts` then gives every tool without its own limits at most 12,000 characters as serialised, and replaces a longer result with its first 10,000 characters as one string. Run locally on a 17,287-character output: the model received `excerpt`, `truncated` and `notice` only, without the end of the output, without `stdoutFile`, and with a notice pointing at `observation_read` instead of the file. The shell has been live since `baa8f5e2` with this.
- **Measured locally (a Mac, with the full test suite running beside it):** in a home with 20,000 ignored files and 300 recorded ones, a snapshot that finds nothing changed takes about 30 ms, and one that commits a changed file about 80 ms.
- **Not measured:** how often a production command's output passed 12,000 characters. The model has not used the shell for a real request yet.

## Diagnosis and alternatives

**File tools.** Three tools beside the shell, named as the other file tools are: `file_read`, `file_write` and `file_edit`. They take a path as the shell and the file tools already do (absolute, or relative to the home), and they are offered wherever the shell is.

- **Restrict them to the home.** Rejected: the shell already reaches every file the gateway's user can, so a narrower rule here would only make the two disagree.
- **Line-numbered text, as some agents return.** Rejected: an edit must then strip the numbers to match. The result gives the text as it is and the line numbers beside it (`startLine`, `endLine`, `totalLines`).

**History.** The plan's wording is "a git repository committed automatically". The open choices were when to commit and what to record.

- **Commit at the end of a turn.** Rejected: one commit for a turn's ten changes is a coarse undo, and scheduled commands have no turn.
- **Commit after every shell command and file write.** Chosen. It is one place for each way the host writes into the home, and a commit happens only when something changed.
- **Record everything in the home.** Rejected. Git keeps every version of a file for good, so a deleted download would go on occupying a disk that Postgres shares (58 GB, 62% used). History is for what Chief writes, which is small. So files over 5 MiB are not recorded, and a first `~/.gitignore` leaves out `~/files`, `~/inbox`, saved outputs, caches and installed packages. The ignore file is Chief's to change. The 5 MiB bound is a design property with this stated reason, not a response to a measured problem; the first weeks of real use are what will show whether it is in the right place.
- **Keep git's directory somewhere other than `~/.git`.** Rejected: `git log` in the home would not work without extra arguments, and the point is an undo the model already knows how to use. The cost is that tools which honour ignore files (ripgrep) skip `~/files` and `~/inbox` when searching from the home; naming the folder searches it.

**The shell's output.** The shell bounds its own result and says where the rest is. The general limit was a second cut on top that removed that information. The cause is that the shell had no entry in the projection's table, as the email tools have; the fix is that entry, not a shorter shell output.

**A backup of the home.** Not built. The nightly backup is kept on the same host ([backups](../backups.md)), so adding the home to it would protect against losing the Docker volume and nothing else, and the home's history already covers a damaged file. What is missing is a copy off the host, for the database as well, and that needs a destination and a cost the owner has not approved.

## Implementation and review

- `src/home-files.ts`: `readText`, `writeText`, `editText` and `homePath`.
  - **Read.** Up to 2,000 lines and 50,000 characters a call, from line `offset` for `limit` lines, with `nextOffset` when more remain. The 50,000 is counted as the text is serialised, so the result passes the projection whole (its limit is 70,000; removing a secret can lengthen the text by a few characters, far inside that margin). A line longer than a window is shown from its start with a notice. A file over 20 MiB, a directory and a file that is not text are refused with the shell command to use instead. The host's own secret values are removed from the text, as from a command's output.
  - **Write.** Creates the file and any missing folders, or replaces the whole file. Returns `created`.
  - **Edit.** Replaces `oldText` with `newText` when it occurs exactly once, or every occurrence with `replaceAll`. Not found and found more than once are separate refusals that say what to do. The new text is taken literally. A file that is not UTF-8 is refused: decoding it replaces each such byte, and writing it back would damage the whole file.
- `src/home-history.ts`: `HomeHistory.snapshot(subject)`.
  - On first use it runs `git init` in the home if there is no repository and writes `~/.gitignore` if there is none.
  - It lists new, changed and removed files that git does not ignore, leaves out files over 5 MiB and nested repositories, stages the rest by name and commits as `Chief <chief@localhost>` with a subject such as `shell: <first line of the command>` or `file_edit: <path>`, with secrets removed.
  - Snapshots run one at a time. Any failure, including a machine without git, is logged as `home.snapshot_failed` and never reaches the call.
  - Git leaves its index lock behind when it is stopped mid-write, and a release restarts the gateway several times a day. With the lock in place every later snapshot would be refused, so a lock older than five minutes is removed first. A snapshot's own git calls are stopped after one minute, so a lock that old belongs to no running snapshot.
- `src/shell-tool.ts`: a shell with a persistent home has a `history`, and `run` takes a snapshot after every command however it ended. Scheduled commands go through `run`, so their changes are recorded too. The scratch home has no history.
- `src/tools.ts`: the three operations. A write or an edit takes a snapshot and returns `commit` when one was made.
- `src/execution.ts`, `src/custom-agent.ts`: the three are listed with the reads on the shell's ground (journal 213): a file can be read back, so an unknown outcome must never lock a later write. A new set, `machineWrites` (`shell`, `file_write`, `file_edit`), names the operations the host never retries and whose success lets a refused call be tried again.
- `src/observations.ts`: limits for `shell` (220,000 characters as serialised, above what two full streams come to) and `file_read` (70,000).
- `src/runtime.ts`: the three descriptions, and with a persistent home one more sentence in the shell's description about the history and how to undo.
- `src/tool-domains.ts`, `src/plugins.ts`: core tools, never granted to a plugin agent.
- `src/file-space.ts` uses the same `homePath`.
- No database, Compose or image change: git is already in the image (2.39.5, measured 3 December).

### Review — 2026-12-03

An independent review (Claude Opus 5.5) approved head `3932156e` with five should-fix items, all taken:

- **A new file that vanished while a snapshot ran failed the whole snapshot** (a running job's temporary file): git refuses a name that matches nothing. A missing path is now staged only when it is a recorded file's removal.
- **The shell's timeout and the turn's cancel stayed armed during the snapshot,** where they kill the command's process group, including a job the command left in the background. They are cleared when the command ends.
- **The write and edit descriptions said every change is committed.** They now say a commit is made for a file the history records, and that `commit` is absent otherwise.
- **An edit of a file that is not UTF-8 damaged every such character in it.** Refused, with the shell tools to use. A byte order mark is kept.
- **Check the production home before the first snapshot,** since a first snapshot commits everything there that is not ignored. Measured on the host, read-only, 3 December: `/home/chief` holds one empty folder, `.outputs`, and no file; it is owned by the gateway's user, and git there is 2.39.5. So the first snapshot commits only the ignore file.

Wording corrected from its nits: what "over 5 MiB" means for a file that grows, the existing ignore file, and Windows line endings named in the "not found" refusal.

## Verification and outcome

- **Tested:** see the release closure once recorded.
- **Not measured:** the tools or the history used by a real request; a snapshot's time on the host.
- **Known limits of this step:**
  - **Text only.** `file_read` does not show an image or a PDF; the shell and the browser tool do that work.
  - **20 MiB.** A larger file is read and changed with the shell.
  - **A file over 5 MiB is not in the history,** and neither is anything in `~/files` or `~/inbox`. They are on the disk only. A recorded file that grows past 5 MiB keeps its earlier versions and stops being updated, so `git checkout` gives back the last version under the bound.
  - **An existing `~/.gitignore` is kept as it is.** The host's first list is written only when there is none.
  - **A snapshot records what is there when it runs.** With three background turns at once, one turn's commit can include another's half-finished change; the subject names only the call that triggered it.
  - **A check that rewrites a state file every minute makes a commit every minute.** Git packs these by itself. Chief can keep such a file in a folder its ignore file lists.
  - **The history is on the same disk and volume as the home.** It is an undo, not a backup.
  - **Nothing prunes the history.**

### Release closure — 2026-12-03

[PR 557](https://github.com/akhilvuputuri/chief-agent/pull/557) merged as `123796e7`. An independent review (Claude Opus 5.5) approved head `3932156e` with the five items in the Review section, and then the corrected head `d1ad8ab3`; it ran `tests/home-files.test.ts` on both (14 of 14) and repeated the git steps in a repository of its own. Every PR check passed on `d1ad8ab3`. On main, `checks` run 47052713028 and `release` run 47053506543 succeeded.

Tested before the merge:

- `tests/home-files.test.ts` (14 tests), `tests/shell-tool.test.ts`, `tests/routines.test.ts` and `tests/file-tools.test.ts` passed locally on the final head, with the type check and the format check, and all of hosted CI passed.
- A full local check, run before the last two changes, had one failure: `tests/calendar-approval.test.ts`, "a draft carries its deadline, and recent cards stay visible with their real status" ([journal 217](217-cards-and-jobs-as-they-are.md)'s test). This change does not touch it, and the file passed 17 of 17 alone. It failed the same way once in the full local run for PR 555, so it is an intermittent failure of that test under a full parallel run, not yet diagnosed.

Measured on the host over SSH after the release, read-only:

- `RELEASE` is `123796e7` and all seven containers are healthy; the gateway logged no warning or error after starting.
- The gateway's built code contains `home-files.js` and `home-history.js`, and `file_edit` appears in its protocol, runtime and tools.
- `/home/chief` holds only the empty `.outputs` folder. There is no `.git` yet: the repository is made by the first shell command or file write.
- Memory 1,242 of 1,906 MB used, swap 890 MB, disk 62%.

Not measured: a file tool, a snapshot or an undo in production. No owner message arrived in that window.

## Follow-up and next iteration

- A real test: ask Chief to write a small script, change it, and undo the change. Afterwards `/home/chief/.git` should exist with one commit per change.
- The intermittent failure of the calendar card test in full local runs (see the release closure).
- After a few weeks of use: the size of `~/.git`, how many commits a day, and whether anything Chief wanted back was over 5 MiB.
- A copy of the database and the home off the host (the owner's decision).
- Phase 4: skills as folders in the home, with the history as their undo (decision D6).
