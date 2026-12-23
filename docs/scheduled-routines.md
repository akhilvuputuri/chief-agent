# Scheduled agent routines

Implementation for [issue 56](https://github.com/akhilvuputuri/chief-agent/issues/56). Released in v0.3.15: migration 017 and exact deployed SHA `c1f8e7088676d4ee3d041993d5e08412e4c73a70` verified healthy on 20 September 2026. See [release evidence](journey/24-scheduled-routines.md).

## User behavior

Ask the chief: “Every day at 11pm, research these topics and send me a sourced summary.” The chief saves a **self-contained instruction**, a name and a schedule using `routine_create`. It should resolve “these” into explicit topics or saved record IDs, explain the next run in Singapore time, and only schedule on an explicit user request.

> **Update, 23 December 2026 ([journal 251](journey/251-what-chief-is-told-about-its-tools.md)):** in a turn the owner started, Chief may also create a routine of its own accord, for a follow-up it offered or promised or a check it judges the owner would want, and says so in a line. A background run still cannot create a routine or change another one.

`routine_list` lists schedules. `routine_update` changes instructions/times or pauses/resumes/cancels future occurrences. `routine_history(id)` shows the ten latest occurrences, exact task IDs, task status, usage counters and saved delivery results/states. Use `/status`, `/continue TASK_ID` and `/cancel TASK_ID` for an existing execution. Pausing or cancelling a routine does **not** cancel a job already launched. A resumed one-time routine needs a new future date if its previous date passed.

Supported schedule syntax reuses `ScheduleParser`: `in 30m`, an ISO datetime, `every 2h`, `daily at 11pm`, weekdays/day names, or five-field cron with one fixed minute. Times without offsets are Singapore time; recurring schedules are at least hourly. No user-supplied executable code, arbitrary cron command or new infrastructure.

Keep `schedule_create` for simple reminders and existing fixed briefings. Those remain unchanged. General routines execute the agent and can therefore incur model/research usage.

## Execution architecture

```mermaid
flowchart LR
  Request[Explicit Telegram request] --> Tools[Owner-scoped routine tools]
  Tools --> DB[(Postgres routine)]
  Timer[15-second scheduler] --> DB
  DB --> Occurrence[Immutable occurrence and instruction snapshot]
  Occurrence --> Task[Independent work task]
  Task --> Worker[Existing WorkWorker and Assistant]
  Worker --> Runtime[Runtime and enabled specialists/tools]
  Runtime --> Outbox[Persisted response outbox]
  Outbox --> Telegram[Telegram delivery]
```

A locked compare-and-swap database statement commits the occurrence, task, revision and next due time together. `(routine_id, revision, scheduled_at)` is unique. Occurrences retain the original instruction, task ID and launch/skip disposition. Editing a routine cannot rewrite an existing task.

`latest` catches up only the most recent due slot. `skip` skips that slot when it is more than five minutes late. Interval schedules retain their original phase; cron uses Asia/Singapore. Downtime never creates a backlog of one job per missed slot. Any unfinished task from the same routine, **including paused/approval/budget-limited work**, causes the next slot to be recorded as `overlap` and skipped. Resolve or cancel that exact task to unblock future occurrences. Removing an owner from the Telegram allowlist pauses their due routines; re-adding the owner does not automatically resume them. Different routines share the existing single background worker, so start time can be later than due time when another job is running.

Execution uses `Assistant.resumeDetailed` with an exact task ID: no rolling foreground history is injected. Explicit memories, enabled tool/skill catalogue and existing owner-scoped retrieval remain available. The ordinary runtime supplies budgets (15 active minutes, 40 model calls, 100 tool calls by default), cancellation, specialist permissions, evidence checks and approval gates. A schedule is not approval to create a Calendar event or perform a library account write. Background jobs cannot create or change routines; only foreground user turns can do that.

Initially an occurrence is a bounded instruction without mandatory synthetic plan steps. Its ordinary `answer` stop reason closes a step-free task; this means an answer was produced, not independent certification that its content is correct. Pauses/failures stay inspectable and can be continued explicitly. Existing recorded plans retain their completion checks.

## Results, traces and recovery

`routine_occurrences.task_id` links to `work_tasks`, `work_turns`, `runtime_runs`, model/tool events, usage and receipts. `routine_deliveries.run_id` links each saved response to the exact run. Private instructions and report text stay in Postgres; do not export them into public logs.

The worker persists a response before attempting Telegram delivery. Delivery state is `pending → sending → sent`; an exception or restart during sending changes it to `uncertain`. It is not automatically retried: Telegram may already have received some/all messages. The owner can inspect the saved result through routine history and ask for it again without rerunning research. Existing progress updates remain best-effort live messages, not outbox entries.

On restart, existing runtime recovery conservatively pauses unfinished jobs, including queued jobs. No previously launched task or uncertain write is automatically replayed. New due slots will skip until a paused prior task is resolved. A crash between runtime completion and outbox capture can leave an undelivered response in the runtime history; inspect it rather than rerunning tools blindly. This is deliberately conservative, not an exactly-once external delivery claim.

## Contract for future domain agents

Stock/news agents should add their specialist definitions/tools through the existing reviewed plugin mechanism, then let the chief put a self-contained objective and exact parameters into a routine. They do not own a timer and cannot grant themselves permissions or schedules. At execution the chief can delegate to enabled specialists and synthesize their result. Plugin/model versions are resolved at execution; instruction snapshots are immutable, but this is not a frozen software image per occurrence.

Use existing source/evidence records and structured results. Include exact watched instruments/topics and relevant threshold definitions in saved instructions. This foundation does not implement market-price feeds, stock thresholds, ranking/feedback for news, realtime listeners or conditional notification delivery. Those belong to the domain issues. A routine currently reports each executed pass; do not promise “notify only if changed” until an explicit validated silent-result mechanism is added.

The stock watchlist ([issue #46](https://github.com/akhilvuputuri/chief-agent/issues/46)) landed separately as a deterministic poller, not a routine: an LLM routine could not meet its no-model-per-poll and conditional-silence requirements. See [stock-watchlist.md](stock-watchlist.md); the daily news bulletin ([issue #50](https://github.com/akhilvuputuri/chief-agent/issues/50)) is likewise a deterministic domain scheduler; see [news-bulletin.md](news-bulletin.md).

## Deployment (operator-reviewed migration 017)

1. Independently review exact PR head and run `kite run check` plus changed-file formatting. Review `scripts/deploy-routines.py` too.
2. Merge only after approval and CI. Ordinary release refuses the DB/Compose change.
3. Verify live RELEASE is one of the script's reviewed baselines: `dd2be311e4cbfaecd75eca64bb0bcb730abfab76` or its Gmail documentation/version closure `62e531c70b2397b22293988b9c078eef9bca25f4`. If newer, reconcile and re-review the operator script; do not bypass the guard.
4. Transfer a Git archive of the exact reviewed main SHA and the reviewed operator script using the existing local operations connection. Run `python3 deploy-routines.py ARCHIVE SHA` on the host. It validates historical migrations/Compose, locks releases, builds before stopping, refuses active work/input, applies only 017 and checks health. No secrets are copied into development.
5. Verify release SHA, health, migration marker and preservation of existing records. Retry ordinary main release for standard pipeline verification. No paid/live routine is created by this rollout.

Rollback restores the previous application/Compose/source, retaining the additive tables and records. Never delete routine results or replay uncertain work during recovery. Existing reminders and schedules are not migrated or reset.

## Update, 3 December 2026: quiet and frequent runs

[Journal 214](journey/214-quiet-frequent-scheduled-runs.md). The text above is as written in September; where it differs from this section, this section is current.

- **Schedules.** There is no hourly minimum and cron no longer needs one fixed minute. `every 5m` and `*/5 * * * *` are accepted. The shortest interval is one minute, because the scheduler looks for due work every 15 seconds.
- **A quiet finish.** A routine's run may call `finish_turn` with `silent: true` when it found nothing the owner needs to hear. Nothing is saved for sending and the task is done (a run that recorded plan steps is left paused, as a delivered one is). The host honours the flag only for a routine's run that ended with an answer and has no approval waiting. This is the silent result the contract section above said was missing, so a routine may now be "tell me only when it changes".
- **Chief has the routine tools itself.** They are no longer delegated to the daily agent, which keeps them too.
- **A run may change its own routine.** It can change its instruction, name or schedule, pause it or cancel it with `routine_update`. It still cannot create a routine or change another one; those need the owner's request in conversation.
- **No activity shown.** A routine's run shows no typing indicator and sends no progress messages. It sends its reply or nothing.
- **Overlap.** An earlier run that is queued, running or waiting for the owner (an approval, an answer, an uncertain write) makes the next slot an `overlap`. Any other paused run (failed, out of allocation, cut off by a restart) no longer blocks: it is cancelled as the next occurrence launches, so stale paused tasks do not pile up.
- **Repeated failure.** When a run stops without an answer, the host's notice is left unsent only if the owner has already been sent one for the same reason and no run of the routine has replied since. A routine that fails on every slot tells the owner once, and again after it has worked.
- **Three background turns at once** (`WORK_CONCURRENCY` in `src/work-worker.ts`), in place of the single worker described above.
- **Each run has the shell** ([the shell](shell.md)), since a routine's run is a coordinator turn.

Not built yet: a scheduled command that runs with no model turn, a stored note for a quiet run (today `routine_history` shows a finished task with no delivery), and pruning of old occurrence rows. They need a database change.

## Update, 3 December 2026: scheduled commands

[Journal 215](journey/215-a-home-that-lasts-and-scheduled-commands.md). Built and tested; it takes effect with the operator rollout described there (migration 038).

A routine may carry a `command`. The host then runs it with bash in Chief's home at each occurrence, and no task or model turn exists unless the result calls for one. `on_output` says what a printed result does.

| The command...                                | `on_output: wake` (default)                                    | `on_output: send`                                                                                |
| --------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| exits 0 and prints nothing                    | Nothing more happens                                           | Nothing more happens                                                                             |
| exits 0 and prints                            | A run of the routine starts, with the output in its request    | The output is sent to the owner as it is, unless it is too long to show whole: then a run starts |
| fails, runs past 120 seconds, or cannot start | A run of the routine starts, with the exit code and the output | The same: a failed command needs a reader                                                        |

- **The occurrence keeps the result**: the command as it was, its exit code, up to 12,000 characters of output and when it finished. `routine_history` shows them.
- **A woken run is the routine's own run.** `instruction` says what to do with the output. The run can stay quiet, change the command or cancel the routine.
- **Exit 0 means nothing went wrong.** Any other exit wakes Chief, so a command that tests for something ends with `|| true` when not finding it is normal.
- **Stopped meanwhile.** If the routine is cancelled or paused while its command runs, the result is recorded and nothing is sent or woken.
- **Overlap.** A command still running makes the next slot an `overlap`. A command cut off by a restart is closed at startup and is not run again; the next occurrence runs it.
- **Not a model's message.** What `send` posts was produced by no run, so it is not in Chief's conversation memory. Use `wake` when the owner may reply to it.

  > **Update, 23 December 2026 ([journal 255](journey/255-what-reaches-the-owner.md)):** what `send` posts is now recorded in the conversation, labelled with the routine's name and the time, so a later turn sees it as something the owner was already told.

- **A quiet run leaves its line.** A routine's run that finishes with `silent` now stores its one-line reply on the occurrence, which the update above said was not possible yet.
- **Needs a shell.** `routine_create` refuses a command where bash cannot start.

Not built: a per-routine time limit, and pruning of occurrence rows.

> **Update, 3 December 2026 (rolled out):** scheduled commands are live in `4ce7d90b` with migration 038 ([journal 215](journey/215-a-home-that-lasts-and-scheduled-commands.md#release-closure--2026-12-03)). No routine has carried a command in production yet.

> **Update, 3 December 2026 ([journal 226](journey/226-a-command-calls-chiefs-tools.md)):** built and tested, not yet released: a routine's command can call Chief's tools with `chief tool` ([the shell](shell.md#update-3-december-2026-a-command-calls-chiefs-tools)), so a check that needs Gmail or the calendar no longer needs a model turn at every run. The calls are recorded under a run that takes the occurrence's id.

> **Update, 3 December 2026 (released):** live in `45499884` (PR 561). An approval card is sent with a reply or a routine's delivery, so a command that asks for an approval should print what it asked for.

> **Update, 3 December 2026 ([journal 227](journey/227-a-command-tells-the-owner.md)):** built and tested, not yet released: a routine's command can send the owner a message with `chief notify 'text'` and print nothing, so it can tell the owner one thing without its whole output being sent or waking Chief ([the shell](shell.md#update-3-december-2026-a-command-tells-the-owner-something)). The message is labelled with the routine's name.

> **Update, 3 December 2026 ([journal 228](journey/228-a-command-asks-for-a-turn.md)):** built and tested, not yet released: the work worker also runs turns a command asked for with `chief wake` ([the shell](shell.md#update-3-december-2026-a-command-asks-for-a-turn)). Such a run is treated as a routine's run is: quiet on the way, allowed to finish silently, and its task marked done once it has answered. A routine's own command still wakes Chief by printing.

> **Update, 5 December 2026 ([journal 232](journey/232-a-restart-keeps-work-that-had-not-begun.md)):** built and tested, not yet released: a routine's occurrence that was queued when the gateway restarted is no longer paused. It stays queued and its run starts after the restart. One that was already running is still stopped and paused.

> **Update, 5 December 2026 (released):** live in `81d7ff13` (PR 573, [journal 232](journey/232-a-restart-keeps-work-that-had-not-begun.md)). Not yet seen in production: no occurrence was queued at that restart.

> **Update, 13 December 2026 ([journal 237](journey/237-a-command-stops-its-own-routine.md)):** built and tested, not yet released, by the owner's decision of 13 December: a routine's command may change or cancel its own routine with `chief tool routine_update`, and no other routine. That is every field the tool takes, the command and the instruction included, as the routine's own background turn already may. A command that stops its own routine still has what it printed sent or passed to a run, so a check can report and switch itself off in one go. A routine stopped by the owner while its command runs still says nothing.

> **Update, 13 December 2026 (released):** live in `f6eca1bd` (PR 585, [journal 237](journey/237-a-command-stops-its-own-routine.md)). Not yet seen in production.
