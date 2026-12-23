# Chief upgrade plan: give Chief a computer

**Status:** proposal, 2 December 2026. Nothing in this document is built or approved. Code and `config/` remain the source of truth for how Chief works today.

> **Update, 2 December 2026 ([journal 209](journey/209-failed-writes-reach-the-model.md)):** the owner approved starting Phase 0. Item 0.1 is done: the stuck call was settled on production. Items 0.2 to 0.6 are implemented and tested, not yet released. Two details differ from the table in Phase 0: the list of tools that can be uncertain is `externalWrites` in `src/execution.ts` (it holds only operations whose repetition could duplicate an outside effect, so not file sends or Sheet syncs), and a refused delegated write also stops a second delegation to the same agent type in that turn.

**Owner direction this plan follows (30 November 2026):** treat Chief as owning the always-on machine it runs on; it should be able to run anything there. Coding boxes are extra compute for coding jobs, not an isolation layer. Scheduled agents polling endpoints with command-line tools is a basic capability Chief must have.

> **Update, 2 December 2026 ([journal 211](journey/211-older-conversation-reaches-the-model.md)):** item 0.7 is implemented and tested, not yet released, at the 200,000 characters recommended for decision D3. Beyond the table in Phase 0, old tool results in older history become excerpts and the window moves in blocks of 40 messages so prompt caching still covers it.

> **Update, 23 December 2026 ([journal 248](journey/248-old-tool-calls-as-one-line.md)):** older history now has an allowance of 80,000 characters. The last three exchanges keep their tool calls and excerpts; older ones keep their text and list each tool call on one line with its read IDs.

> **Update, 2 December 2026 ([journal 212](journey/212-helpers-work-within-the-parents-allocation.md)):** items 0.8 to 0.10 are implemented and tested, not yet released. Two details differ from the table in Phase 0: a long page is read on with `source_read` (the whole page is stored) and `web_read` gained no offset; and a helper's allocation is the parent's remainder less a reply reserve of 30 seconds, 2 model calls and 2 tool calls. Items 0.2 to 0.6 are live in `495a2cc2`.

> **Update, 2 December 2026 ([journal 213](journey/213-chief-gets-a-shell.md)):** Phase 1 is implemented and tested, not yet released; its design note is [the shell](shell.md). It differs from the Phase 1 section below in three ways: plugin agents (helpers) are not given the shell; the host's secret values are removed from the shell's returned output and from a failed tool's reason, not from every stored tool result; and the facts about the tool are in its description, with no separate skill. Item 0.7 is live in `0925c1e6`; items 0.8 to 0.10 are merged as `2927a00b`.

## 1. Why now

### 1.1 The incident that exposed the gap (30 November)

The owner asked to be told when a flight landed. Reading the production logs and the stored conversation showed this chain:

1. Chief tried to create a watch with a 15-minute schedule. The schedule parser rejects anything under hourly with a plain `Error` (`src/schedule.ts:81`), which the responsibilities tool does not wrap (`src/responsibilities.ts:304`).
2. Because the tool is a write and the error was unclassified, the host marked the call "uncertain" and ended the turn before the model saw the reason (`src/custom-agent.ts:836-849`).
3. That one uncertain call then blocked every later write and every delegation for the owner (`src/agent.ts:1598-1685`). There is no automatic settler for this tool and no operator script; clearing it is hand-written SQL.
4. Chief had found two public endpoints that answered the question, but could only read them through a browser tab in a live turn. It has no shell and no plain HTTP request.
5. A watch can only run one fixed web search and read pages that search returned (`src/responsibilities.ts:413-467`). A routine could have opened the endpoints, but nothing tells the model so, every routine run is a full model turn that always messages the owner, and the minimum interval is one hour.
6. The owner was never told the flight had landed.

### 1.2 The same causes recur in every weekly review

From the three weekly reviews (17 Oct, 21 Oct, 22 Nov) and the fixes ledger:

| Failure class                                | Seen in                | Recorded cause                                                                                                                                | Fixed?                                           |
| -------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Chief sees almost no earlier conversation    | 3 of 3                 | Fixed prompt (121K chars measured 30 Nov) exceeds the 48K soft budget, so older history falls to a 6K floor (`src/context.ts:74-79, 356-363`) | No                                               |
| Host limits stop searches and helpers early  | 3 of 3                 | Fixed time, model-call and tool-call allocations on helpers                                                                                   | Partly                                           |
| Generic or misleading tool errors            | 3 of 3                 | Plain `Error` becomes `TOOL_FAILED` with no reason                                                                                            | Partly                                           |
| One uncertain write freezes all later writes | Baseline, again 30 Nov | Owner-wide lock                                                                                                                               | Patched once (October), recurred by another path |
| Open loops dropped, nothing proactive        | 3 of 3                 | No cheap way to watch for an event; zero messages started by Chief                                                                            | No                                               |
| Slow replies through forced delegation       | 2 of 3                 | Web and domain tools are only reachable through a helper agent                                                                                | Improved                                         |

Classes this plan does **not** claim to fix: reply length and style, learned-memory overstatement, coding-job notices, and the Telegram intake outage (already fixed).

### 1.3 What comparable agents do

Checked against the original pages on 2 December:

- Anthropic states the design principle directly: "give your agents a computer" ([Claude Agent SDK post](https://claude.com/blog/building-agents-with-the-claude-agent-sdk)).
- Vercel cut an agent down to one tool that runs shell commands and measured 3.5x faster runs and 100% against 80% success on five queries ([post](https://vercel.com/blog/we-removed-80-percent-of-our-agents-tools)).
- OpenClaw and Hermes Agent both run a single always-on gateway with a shell on the host by default, a persistent home directory holding memory, skills and scripts as files, and a scheduler inside the gateway.
- Hermes Agent's scheduler has a silent marker (`[SILENT]`) and script-only jobs: a command on a schedule, output delivered as-is, empty output silent, no model call ([docs](https://hermes-agent.nousresearch.com/docs/user-guide/features/cron)).

Reported by researchers and not independently checked: third-party cost reports of about $0.75 per model-turn heartbeat and several hundred dollars a day for some users.

### 1.4 Why Chief never had a shell

The first version ran the upstream Hermes runtime with its shell deliberately switched off. The written reason was about self-editing: the production container "is not a safe self-editing sandbox" (`docs/history/hermes-handover.md:243`). That narrow reason became the blanket rule "no runtime shell access without a specific request" (`AGENTS.md:69`, 9 September) and every capability since was added as a purpose-built tool.

## 2. Where Chief stands today (measured)

| Area                              | Today                                                                                                                                                      |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tools offered to the coordinator  | 75 tools, 61.5K characters (159 operations exist in total)                                                                                                 |
| Fixed context per turn            | 121K characters: tools 63K, runtime state 20K, memories 17K, instructions 11K, summary 8K                                                                  |
| Earlier conversation per turn     | 6K-character floor, at most 20 turns, although compaction starts only at 1.08M characters                                                                  |
| Shell, plain HTTP, code execution | None. `web_read` goes through a third-party reader and returns at most 24,000 characters with no way to read further                                       |
| Files                             | In gateway memory only: 20 MiB per file, lost after an hour or a restart                                                                                   |
| Skills                            | 17 text-only skills; the model can draft, the owner must `/approve`                                                                                        |
| Scheduled work                    | Five separate mechanisms (reminders, routines, watches, news, stock rules) with five list tools; one background model turn at a time for the whole gateway |
| Helper agents                     | 17 types, each with its own allocation (web: 90 s, 6 model calls, 12 tool calls)                                                                           |
| Host                              | 2 GB RAM, 2 vCPU, 60 GB disk at 85%; the nightly backup drives heavy swapping                                                                              |
| Evaluation                        | No replay suite built from real conversations                                                                                                              |

## 3. Target

Chief should behave like a capable person with their own computer:

1. **It can run anything on its machine**: commands, scripts, any public API.
2. **It has a home**: files, scripts and notes that persist.
3. **It sees its own failures**: every tool error reaches the model with the real reason.
4. **Nothing stops it except real boundaries**: limits that were never justified are removed.
5. **Scheduled work is cheap and quiet**: a check that finds nothing costs nothing and says nothing.
6. **It needs few tools**: general tools plus skills, not a tool per task.
7. **We can tell it is better**: real failed requests are replayed automatically after each phase.

### Boundaries that stay

These are enforced in code today and are kept as rules: Gmail read-only, Telegram approval cards for calendar events and other outward writes, IBKR drafts only, the library limits, owner scoping.

Recorded honestly: once Chief has a shell beside a process that holds the tokens, these are rules the model follows and that the host's own tools enforce, not walls a determined attacker could not get round. Email and web pages Chief reads are untrusted, so a successful injection could use the shell to read tokens. The owner accepted this on 30 November as standard practice for agents that own their machine. The plan adds only measures that cost no capability (section 6).

## 4. Phases

Each phase is shippable on its own. "Ordinary release" means merge to `main`; "operator rollout" means a reviewed one-off deploy script on the host, needed for any `compose.yaml` or `db/` change (`scripts/cloud-release.py:95-101`).

### Phase 0: unblock and remove the causes behind Sunday

Goal: Chief works again, and the three causes that recur in every review are gone.

| #    | Change                                                                                                                                                                                                                                               | Where                                                                      | Release                                           |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------- |
| 0.1  | Clear the stuck uncertain call from 30 November                                                                                                                                                                                                      | One SQL update on production, following `docs/reliable-execution.md:17-23` | Owner go-ahead, operator                          |
| 0.2  | Schedule rejections become validation errors at the source, so every caller returns a readable reason                                                                                                                                                | `src/schedule.ts`                                                          | Ordinary                                          |
| 0.3  | A failed write returns its error to the model; the turn continues                                                                                                                                                                                    | `src/custom-agent.ts:836-849`                                              | Ordinary                                          |
| 0.4  | "Uncertain" applies only to tools with effects outside Chief's database (calendar, MCP writes, coding and GitHub, library, IBKR, file sends). A write that only touches Chief's own tables either committed or rolled back, so it is never uncertain | `src/execution.ts`, `src/agent.ts:1598-1685`                               | Ordinary                                          |
| 0.5  | The lock, where it still applies, blocks retries of the same operation only, not every write and every delegation                                                                                                                                    | `src/agent.ts`, `src/custom-agent.ts:676-681`                              | Ordinary                                          |
| 0.6  | An operator command to list and settle uncertain calls, replacing hand-written SQL                                                                                                                                                                   | `scripts/`                                                                 | Ordinary                                          |
| 0.7  | Remove the 48K soft budget and 6K floor; give earlier conversation real room below the compaction threshold                                                                                                                                          | `src/context.ts:74-79, 356-366`                                            | Ordinary                                          |
| 0.8  | Helpers inherit the parent's remaining allocation instead of carrying their own small one                                                                                                                                                            | `plugins/core/plugin.json`, `src/agents.ts:273-281`                        | Ordinary                                          |
| 0.9  | The coordinator gets `web_search` and `web_read` directly; `web_read` gains an offset                                                                                                                                                                | `src/runtime.ts:164-170`, `src/providers.ts`, `src/protocol.ts:778`        | Ordinary                                          |
| 0.10 | Remove the 31-day calendar read limit (page instead) and fix the misleading reply for an over-long message                                                                                                                                           | `src/calendar.ts:366`, `src/agent.ts:532`, `src/telegram.ts:1470`          | Ordinary                                          |
| 0.11 | Host hygiene: prune unused browser, coding and agentwatch images; stream the backup so it does not hold the dump in memory; stop keeping full request bodies in `coding_model_calls`                                                                 | `scripts/cloud-release.py`, `deploy/backup-database.sh`, coding controller | Ordinary, plus operator for the installed handler |

Verification: unit tests for each; then on production, a write that fails shows the model the reason (trace), `context.selected` shows older history well above 6K, and the web helper no longer ends on `budget_exhausted` in the next weekly review.

Owner decisions: D1, D2, D3 (section 7).

> **Update, 3 December 2026 (item 0.11, images):** with the owner's approval, the unused images were removed on the host, each by name with `docker rmi` and no force: five superseded agentwatch digests, four `chief-agent-coding` digests (coding workers run on boxes, and none was a current pin), `chief-kite-debug:browser`, five `chief-gathering-app` tags (no Compose service uses that image), four old `chief-gathering-browser` tags, three old `chief-gathering-proxy` tags and `node:22-bookworm-slim`. Kept: every image a container runs, every `rollback` tag, the previous agentwatch image, the two base images the host builds from, the build cache, and four untagged images that five stopped containers from 28 October still use. Measured: disk use fell from 48 GB to 36 GB of 58 GB (83% to 62%, 22 GB free), images from 40 to 18, and all seven services stayed healthy with no warning or error from the gateway. Still open in 0.11: streaming the backup and the request bodies in `coding_model_calls`. Nothing removes a superseded agentwatch digest or an old gathering tag after an update, so these will collect again.

> **Update, 3 December 2026 (item 0.11, backup; [journal 223](journey/223-the-backup-held-the-dump-in-memory.md)):** measured, and the cause fixed in the script: the backup's encryption held the whole dump in memory (962 MB peak, all swap used, every application container unhealthy for 16 minutes on 3 December, and the same every day of the week before). `deploy/backup-database.sh` now encrypts as a stream. Tested, not yet released; the first nightly run after the release is the measurement. Still open, and the owner's to decide: the request bodies in `coding_model_calls`, which make the dump 1 GB, and how many days of backups stay on the host (fourteen take 15 GB).

> **Update, 3 December 2026 (item 0.11, backup, released):** live in `988ad100` (PR 555). Not yet measured on the host: the first nightly run on the new script is 4 December.

### Phase 1: the shell

Goal: Chief can run a command on its own machine in any turn, live or scheduled.

- **Tool.** One core tool, `shell`: a command, an optional working directory and an optional timeout the model chooses. It returns exit code, stdout and stderr. A non-zero exit is a normal result, never a tool failure.
- **Where it runs.** A child process inside the gateway container, as agreed. Scratch space is `/tmp`, which is memory-backed and wiped on restart.
- **Image.** Add `curl`, `jq`, `git`, `python3` with `pip`, `ripgrep`, `unzip` and CA certificates to the final image stage. A Dockerfile change goes through the ordinary release.
- **Large output.** Output past a size is written to a file and the result carries the path and the first and last part, so nothing is lost.
- **Classification.** Treated like the browser: outside the uncertain-write lock, never retried automatically, offered to helpers too.
- **Environment.** The child process starts without the secret variables (names listed in `src/config.ts`).
- **Stored results.** Before any tool result is stored or traced, exact occurrences of the host's own secret values are replaced with a marker. This closes the path where a stray `env` or a debug dump copies a token into `runtime_calls`, history and traces, which happened once on the host on 1 November.
- **Instructions.** Remove "No shell" (`src/context.ts:22`); add one short baseline skill with the facts: what is installed, where scratch space is, how to call a public API, that secrets are not in the environment.
- **Rules and docs.** Dated update notes on `AGENTS.md:69`, `docs/security.md`, `HANDOVER.md:421` and `docs/versioned-skills.md`; journal entry; release record.

Verification: tests that run a real `bash` in CI; then a real Telegram turn that answers a question from a public JSON endpoint with `curl`, and a one-off routine that does the same unattended.

Release: ordinary. No Compose change.

### Phase 2: quiet, cheap scheduled work

Goal: "check every few minutes and tell me when it changes" costs nothing until something changes.

| #   | Change                                                                                                                                                                              | Notes                                                                                                        |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 2.1 | A background run can finish with nothing to report, and then sends nothing                                                                                                          | New finish reason; `src/answer.ts:55`, `src/execution.ts:10`, `src/agent.ts:1497`, `src/routines.ts:258-264` |
| 2.2 | Remove the hourly minimum                                                                                                                                                           | `src/schedule.ts:81, 93, 104`                                                                                |
| 2.3 | Script routines: a routine can be a command instead of an instruction. Empty output is silent. Output is either sent to the owner as-is or wakes Chief with that output as its task | New `kind`, `command` and `on_output` on `agent_routines`; history gains exit code and output                |
| 2.4 | A paused or failed run no longer blocks every later occurrence of the same routine                                                                                                  | `src/routines.ts:191-194`                                                                                    |
| 2.5 | More than one background turn at a time                                                                                                                                             | `src/work-worker.ts:14`                                                                                      |
| 2.6 | Tool descriptions state what a scheduled run can use; one view lists all scheduled work                                                                                             | `src/runtime.ts`; today there are five list tools                                                            |
| 2.7 | Old occurrence rows are pruned                                                                                                                                                      | Nothing deletes them today                                                                                   |

Verification: the 30 November request replayed end to end: Chief writes a script routine against the public feed, it runs every few minutes with no model calls, and one message arrives when the status changes.

Release: database change, so operator rollout. Bundle with Phase 3 to do one rollout.

Owner decisions: D4.

> **Update, 3 December 2026:** items 2.1, 2.2, 2.4 and 2.5 need no database change and are built as an ordinary release ([journal 214](journey/214-quiet-frequent-scheduled-runs.md)). 2.1 is a `silent` flag on `finish_turn`, not a new finish reason. A routine's run may also change or cancel its own routine, which the table above did not list and the flight request needs. Items 2.3 (script routines) and 2.7 (pruning) wait for the operator rollout with Phase 3; 2.6 (one view of all scheduled work) moves to Phase 5.

### Phase 3: a home directory

Goal: files, scripts and notes survive restarts and releases.

- **Volume.** A named volume mounted as Chief's home. The shell starts there.
- **File tools.** Three small tools beside the shell, as every comparable agent has: read, write and edit a file. Models are trained on this shape.
- **Bridges.** Files the owner sends in Telegram land in the home directory; `file_send` can send any path from it. The in-memory file space is retired once nothing uses it.
- **Installing software.** Language packages and downloaded binaries install into the home directory and persist. System packages (`apt`) still need the image, unless the owner chooses the wider option in D5.
- **History.** The home directory is a git repository committed automatically, giving undo for anything Chief writes.
- **Backups.** Included in the nightly backup.
- **Capacity.** Depends on Phase 0.11 freeing disk. Usage is reported in the heartbeat log; no quota is added until real usage shows a need.

Release: Compose change, so operator rollout (with Phase 2).

Owner decisions: D5.

> **Update, 3 December 2026:** the volume, the executable home and item 2.3 (scheduled commands) are built in one change with one operator rollout ([journal 215](journey/215-a-home-that-lasts-and-scheduled-commands.md)). Decision D5 is taken as recommended: the home only, no writable root. File tools, the Telegram file bridges, history and the backup are not in it; 2.7 (pruning) waits for real numbers.

> **Update, 3 December 2026 ([journal 222](journey/222-files-in-and-out-of-the-home.md)):** the bridges are built and tested, not yet released, as an ordinary release with no database or Compose change. Files the owner sends are kept in `~/inbox`, any type; tools write to `~/files`; a `fileId` is a path, so `file_send` sends any file. The in-memory file space remains only for a host without the home. File tools, history and the backup are still to do.

> **Update, 3 December 2026 (released):** the bridges are live in `8b2fb408` (PR 554). No file has been sent in production yet.

> **Update, 3 December 2026 ([journal 224](journey/224-file-tools-and-history-for-the-home.md)):** the file tools (`file_read`, `file_write`, `file_edit`) and the history are built and tested, not yet released, as an ordinary release. The home is a git repository that the host commits to after every shell command and file write, for files up to 5 MiB outside what `~/.gitignore` lists. The backup item is not built: the nightly backup is kept on the same host, so adding the home to it would protect only against losing the Docker volume; a copy off the host is the owner's decision. The capacity item (usage in the heartbeat log) is not built either.

> **Update, 3 December 2026 (released):** the file tools and the history are live in `123796e7` (PR 557). Not yet used by a real request. Of Phase 3, the backup and the capacity report remain.

### Phase 4: skills that carry scripts

Goal: Chief learns a method once and reuses it, including the code.

- **Shape.** A skill is a folder in the home directory: a `SKILL.md` with a name and description, plus any scripts. This is the format Claude Code, OpenClaw and Hermes Agent share.
- **Catalogue.** Names and descriptions go into context, as today; content is read on demand.
- **Authoring.** Chief writes and edits these itself. The existing versioned, owner-approved skills in Postgres stay for the baseline set.
- **First skills.** Calling public APIs; watching something with a script routine; flight status; reading a page that blocks the server.

Release: ordinary.

Owner decisions: D6.

> **Update, 3 December 2026 ([journal 225](journey/225-skills-chief-writes-itself.md)):** the owner answered D6 with "Yes, no approval". Built and tested, not yet released, as an ordinary release: a skill is a folder in `~/skills` with a `SKILL.md` and its scripts; each turn's context lists every skill's name, description and file, and Chief reads one with `file_read`. With a home the draft-and-approve tools are not offered; the repository's skills are still read with `skill_read`. No first skills are shipped: Chief writes each the first time the need comes up, which is also the first real test.

> **Update, 3 December 2026 (released):** Phase 4 is live in `76dc0c62` (PR 559). Chief has not written a skill yet.

### Phase 5: fewer tools

Goal: the tool list shrinks to general capabilities plus real integrations.

- **Tool bridge.** A small command inside the container, for example `chief tool gmail_search '{...}'`, lets a script call Chief's own tools through the host. Scripts can then use Gmail, calendar and keyed APIs without holding tokens, and approval cards keep working because the host still runs the tool. A second command, `chief notify`, messages the owner from a script.
- **Retiring wrappers, one domain at a time.** Candidates, with their size in the tool list:

| Domain                            | Operations | Characters    | What must be kept                              |
| --------------------------------- | ---------- | ------------- | ---------------------------------------------- |
| Singapore open data and transport | 13         | 7.2K          | Nothing; these wrap public APIs                |
| Watches (`responsibility_*`)      | 4          | 5.8K          | Gmail cursors and quiet hours, if still wanted |
| Gathering                         | 11         | 11.3K         | The encrypted document store                   |
| Subscriptions                     | 6          | 7.7K          | The ledger tables                              |
| Stock lookup and rules            | part of 18 | part of 11.3K | Crossing state, one alert per day              |
| News                              | 5          | 2.3K          | Item dedupe                                    |
| Parcels, links, daily items, jobs | 28         | 15.2K         | Their records                                  |

- **Method.** For each domain: write the skill and scripts, run both paths on real requests for a week, retire the tool when the skill matches. State tables stay where they hold real state.
- **Also removed.** `tools_load` and the tool picker, which are switched off in production and are dead weight.

  > **Update, 24 December 2026 ([journal 259](journey/259-remove-shadow-and-picker.md)):** done: both are removed, with the shadow decisions.

> **Update, 3 December 2026 ([journal 226](journey/226-a-command-calls-chiefs-tools.md)):** the tool bridge is built and tested, not yet released, as an ordinary release. `chief tool NAME 'JSON'` in a command asks the gateway, over a Unix socket in its own container, to run one of Chief's tools with the checks a model's call gets; `chief tools` lists them. It works in a routine's command, where the calls are recorded under a run that takes the occurrence's id. Not built: `chief notify`. Retiring any tool still waits for D7 and D8.

> **Update, 3 December 2026 (released):** the tool bridge is live in `45499884` (PR 561). No command has called a tool in production yet.

> **Update, 3 December 2026 ([journal 227](journey/227-a-command-tells-the-owner.md)):** `chief notify 'text'` is built and tested, not yet released, as an ordinary release. A command sends the owner one message, labelled with where it came from, and prints nothing; waiting approval cards go out with it. With it the tool bridge item is complete. Retiring any tool still waits for D7 and D8.

> **Update, 3 December 2026 (released):** `chief notify` is live in `dfef56eb` (PR 563). Neither bridge command has been used in production yet.

Success is not a tool count. It is the replay suite (Phase 7) holding or improving while the fixed context shrinks.

Release: ordinary per domain; table drops later by operator rollout.

Owner decisions: D7, D8.

### Phase 6: events and proactivity

Goal: Chief acts on things that happen, not only on messages and clocks.

- **Long-running processes.** The shell can start a background process; its output lines can wake Chief. This is the pattern Claude Code calls a monitor.
- **Webhooks.** An authenticated inbound route so outside services can wake Chief. Needs a new path in the host's Caddy configuration, which is an operator install.
- **Proactive check.** A routine that looks at open loops, calendar and mail and stays silent unless something is worth saying. The weekly reviews recorded zero messages started by Chief.

Owner decisions: D9.

> **Update, 3 December 2026 ([journal 228](journey/228-a-command-asks-for-a-turn.md)):** the first item is built and tested, not yet released, in a different shape from the wording above. The host does not watch a process's output; a script calls `chief wake 'text'` when it has something, and the host queues a background turn with that text. The turn runs as a routine's run does and may end with nothing sent. Webhooks and the proactive check are not started and wait for D9.

> **Update, 3 December 2026 (released):** `chief wake` is live in `a6c420d8` (PR 565). Not used in production yet. For the proactive check, part of what it needs already exists: a routine Chief creates can finish silently and has the calendar and mail tools. It does not have the open-loops context, which is built for conversation turns only (`src/agent.ts`, "Foreground only"), so the check as described above needs that context given to a routine's run, or tools that rebuild it. How often it runs is still the owner's decision D9.

> **Update, 3 December 2026 ([journal 230](journey/230-what-is-waiting-as-a-tool.md)):** built and tested, not yet released: `open_loops` is a read tool that returns what is waiting on the owner, so a routine's run can check it, and a routine's command can with `chief tool open_loops` and no model turn. With it the proactive check is a routine Chief creates when asked; how often is still D9.

> **Update, 3 December 2026 (released):** `open_loops` is live in `f1b272cd` (PR 568). No proactive check exists yet.

### Phase 7: prove it (runs alongside every phase)

Goal: know that Chief is better, without the owner rating anything.

- **Replay suite.** Build scenarios from real failed requests: the 30 November flight request and the classes in section 1.2. Each scenario has the request, the fixtures or live sources it needs, and an automatic check. No such suite exists today.
- **Baseline first.** Run it before Phase 1 ships, then after each phase.
- **Automatic signals from production.** Per week: turns ending failed or out of allocation; owner follow-ups that signal a miss (a bare "?", the same request repeated within minutes); replies that push work back ("ask me later"); tool error codes by tool.
- **Weekly review.** It produced no reports between 21 October and 22 November. Fix the routine so the trend is continuous.

Owner decisions: D10.

> **Update, 3 December 2026 ([journal 229](journey/229-weekly-signals.md)):** the automatic signals are a script, `scripts/weekly-signals.sql`: eight read-only queries over the last eight weeks that print counts, tool names and error codes, and no text. It ran against production on 3 December. The most common call that did not succeed over those weeks was a helper's report refused by validation, the fault journal 216 fixed the same day, so the script's next weeks will show whether that worked. The replay suite is not started and waits for D10; the weekly review, a private routine outside this repository, should run the script.

> **Update, 5 December 2026 ([journal 233](journey/233-a-replay-suite.md)):** the owner approved D10 on 5 December ("proceed"), and the replay suite is built, not yet merged: six synthetic scenarios in `evals/replay`, each a whole request run against a complete Chief (shell, home, scheduler, worker) and checked from what was sent, saved and requested. Three replay failures from section 1 (the 30 November flight request, a failed write blocking later writes, earlier conversation not seen), one the missing proactive message, and two the new abilities (a kept skill, a file change undone). Two full runs on `anthropic/claude-opus-5.5` passed 6 of 6, at about $0.65 a run. "Baseline first" could not be done as written: the suite did not exist before Phase 1 and its world needs the shell, home and tool bridge that came after, so there is no measurement of the old code short of building a separate world for it. The size of the budget is still the owner's to set.

> **Update, 5 December 2026 (merged):** the replay suite is on main in `0d67a927` (PR 575). Run it by hand after a change to how Chief behaves (`AGENTS.md`); the owner has not set a standing budget.

> **Update, 8 December 2026 ([journal 236](journey/236-a-stand-in-for-telegram.md)):** built and tested, not yet released: the replay suite can send the owner's messages through Chief's own Telegram code and a stand-in for Telegram's Bot API (`--telegram`), and four tests with a scripted model do the same in the ordinary checks: a message, topics, a file, and an approval card with a tap. The owner asked for this on 8 December so that testing does not wait on them. It does not show what only real Telegram does; Telegram's test servers are the next step and need an API id and hash from the owner.

## 5. Limits: what happens to each

The owner's rule is to treat existing limits as suspects and keep only what a recorded incident justifies. Of the 34 limits found, the ones that matter:

| Limit                                           | Today                                   | Recorded reason                             | Proposal                                                      |
| ----------------------------------------------- | --------------------------------------- | ------------------------------------------- | ------------------------------------------------------------- |
| Soft context budget and history floor           | 48K / 6K                                | The floor was itself a patch                | Remove (0.7)                                                  |
| Helper allocations                              | 60–180 s, 4–12 model calls              | None                                        | Inherit from parent (0.8)                                     |
| Run allocation                                  | 900 s, 40 model calls, 100 tool calls   | None; `AGENTS.md:68` says keep unless asked | Keep as the single backstop for now; revisit with replay data |
| Recurring schedule minimum                      | 1 hour                                  | None                                        | Remove (2.2)                                                  |
| Watch investigations                            | 6 a day per watch, 25 a day, 5 min each | None                                        | Goes away with the watch pipeline (Phase 5)                   |
| `web_read` length                               | 24,000 chars, no offset                 | None                                        | Add offset (0.9); the shell supersedes it                     |
| Tool result projection                          | 8K per field, 12K per result            | None for the defaults                       | Large results go to a file with a path (Phase 3)              |
| Calendar read range                             | 31 days                                 | None                                        | Remove (0.10)                                                 |
| File space                                      | 20 MiB, 1 hour                          | None                                        | Replaced by the home directory                                |
| One background turn at a time                   | 1                                       | None                                        | Raise (2.5)                                                   |
| Repeated-failure refusals                       | 3 same failures, 2 identical calls      | Recorded incident, 20 October               | Keep; the model sees the refusal                              |
| IBKR draft cap, approval cards, Gmail read-only | —                                       | Safety boundaries                           | Keep                                                          |

> **Update, 3 December 2026 ([journal 224](journey/224-file-tools-and-history-for-the-home.md)):** the "Tool result projection" row above also applied to the shell, where it removed the end of a long output and the name of the file holding the rest. The shell and `file_read` now have their own limits, each above what the tool itself returns. The default for other tools is unchanged.

## 6. Security posture, stated once

- **Decision.** Chief owns its machine and runs unrestricted commands there (owner, 30 November). No sandbox, proxy or allowlist is proposed.
- **The named risk.** Private data, untrusted content and outbound network together allow exfiltration by prompt injection. Documented incidents elsewhere are malicious downloaded skills and a test where a spoofed email got an agent to forward mock keys.
- **Measures that cost no capability:**
  - secrets are not in the shell's environment;
  - the host's own secret values are redacted from every stored tool result and trace;
  - Chief does not install skills from public registries; it writes its own;
  - tokens stay as narrowly scoped as the provider allows. To verify: that the Gmail grant's OAuth scope is read-only, not only the code path.
- **Not done, by decision:** isolating the shell from the gateway's credentials.

## 7. Decisions needed from the owner

| #   | Decision                                                                             | Recommendation                                                                 |
| --- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| D1  | Clear the stuck call on production now                                               | Yes                                                                            |
| D2  | Change helper allocations (`AGENTS.md:68` requires asking)                           | Helpers inherit the parent's remainder                                         |
| D3  | How much earlier conversation per turn                                               | Up to 200K characters, no turn cap; measure cost and cache hits after a week   |
| D4  | Remove the hourly minimum entirely                                                   | Yes; script routines make frequent checks free                                 |
| D5  | Home directory only, or also a writable root and root user so `apt` works at runtime | Home directory only first                                                      |
| D6  | Skills Chief writes itself are active without `/approve`                             | Yes, with git history as the undo                                              |
| D7  | Retire the watch pipeline in favour of script routines and a skill                   | Yes, after a week of both running                                              |
| D8  | Order for retiring wrapper tools                                                     | Singapore data first, then watches, then news                                  |
| D9  | Proactive check: how often, and whether to build webhooks                            | One check each morning and evening to start; webhooks when a real need appears |
| D10 | Un-defer a small paid budget for the replay suite (`AGENTS.md:21` defers paid evals) | Yes; size it after the first baseline run                                      |
| D11 | Upgrade the host from 2 GB (paid infrastructure needs a specific request)            | Do the hygiene in 0.11 first; decide from measurements                         |

> **Update, 3 December 2026:** D6 is decided: yes, skills Chief writes itself are active without `/approve`, with the home's git history as the undo ([journal 225](journey/225-skills-chief-writes-itself.md)).

## 8. Order and release path

| Step | Contents                                                   | Release path                                    |
| ---- | ---------------------------------------------------------- | ----------------------------------------------- |
| 1    | Phase 0 (0.1 first) and the Phase 7 baseline               | Ordinary, one operator SQL, one handler install |
| 2    | Phase 1: shell                                             | Ordinary                                        |
| 3    | Phases 2 and 3 together: scheduled work and home directory | One operator rollout (database and Compose)     |
| 4    | Phase 4: skills with scripts                               | Ordinary                                        |
| 5    | Phase 5: tool bridge, then one domain at a time            | Ordinary                                        |
| 6    | Phase 6: events and proactivity                            | Ordinary, plus a Caddy install for webhooks     |

Every change follows the repository workflow: independent review of the exact head, journal entry (next number 209), dated notes on changed docs, and a release record.

## 9. In-flight work this plan must not collide with

- Memory loop (#326): judge nights and the repair-gate decision are pending. This plan does not change memory storage or the learner.
- Email tools and Google connect: live, awaiting a real Telegram turn and a real sign-in.
- Pi coding worker, baked box image timing, dependency advisories: independent of this plan.
- The parked "shell workspace on an isolated box" (journal 204): superseded by the 30 November direction; record that with a dated note.

## 10. Evidence labels

- **Measured:** production log and database reads on 30 November; tool sizes computed from the real runtime on `main` at `8cd2e6ff`; the code references above, spot-checked.
- **Reported:** weekly review contents and the research summaries, apart from the four claims in section 1.3 checked against the original pages.
- **Hypothesis:** that each phase improves the failure classes in section 1.2. Phase 7 exists to test this.
