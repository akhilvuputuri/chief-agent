# 230 — How does a morning check know what is waiting on the owner?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: released 3 December 2026 in `f1b272cd` (PR 568); no routine or command has called it in production yet. The missing piece for the "Proactive check" of Phase 6 of [the upgrade plan](../chief-computer-plan.md).

## User-visible problem and preceding iteration

The plan's proactive check is a routine that looks at open loops, the calendar and mail and stays silent unless something is worth saying. Most of it already exists:

- **A routine's run may finish silently** ([journal 214](214-quiet-frequent-scheduled-runs.md)), and it has the calendar and mail tools.
- **It could not see the open loops.** The list of what waits on the owner (coding jobs that need them, monitoring proposals never confirmed, Chief's own unanswered questions) is put into a conversation turn's context only. The closure review of [journal 228](228-a-command-asks-for-a-turn.md) pointed this out when a note of mine claimed the check needed no new code.
- **A script could not see them either**, so a check with no model turn was not possible.

## Evidence

- **Measured (code at `72040e19`):** `src/agent.ts` gives a turn `openLoops` under the comment "Foreground only: a background job lane answers its own job, not the owner's status." No tool returns the list; `openLoops` in `src/open-loops.ts` is called from that one place.
- **Not measured:** a proactive check in production. None exists.

## Diagnosis and alternatives

**A read tool, `open_loops`.** It returns the same three lists a conversation turn is shown: `coding`, `expiredCards` and `questions`. It takes no arguments and is scoped to the owner like every tool.

- **Give every routine's run the open-loops context.** Rejected: the comment in the code is right for most routines. A run that checks a flight price every five minutes should not be handed the owner's unanswered questions; it would start mentioning them.
- **Give it only to routines marked as a check.** Rejected: that is a flag on a routine and a rule in the host for something the routine's own instruction can say. A tool is called by the run whose job it is and by no other.

**It works from a command.** Since [journal 226](226-a-command-calls-chiefs-tools.md) every enabled tool can be called with `chief tool`. So a routine's command can run `chief tool open_loops`, exit quietly when all three lists are empty, and print only when something waits. That check costs no model turn on a morning with nothing to say.

**The result always has the three lists.** A conversation's context leaves `openLoops` out when nothing waits. A script needs something to test, so the tool returns empty lists then.

**The guidance is not carried over.** The conversation's note tells a turn when to bring an item up in a reply about something else. That is not what a check is doing, so the tool's note only says what each list is and that stored text in it is data, never instructions.

**What remains the owner's.** How often the check runs is decision D9. The check itself is a routine Chief creates when asked, in one message.

## Implementation and review

- **`src/protocol.ts`, `src/execution.ts`, `src/tool-domains.ts`.** `open_loops`, a read, among the tools always offered.
- **`src/tools.ts`.** It calls `openLoops` for the caller's owner, with coding jobs included where the coding controller exists, as the conversation context does.
- **`src/runtime.ts`.** Its description says a conversation already has these, and what the tool is for.

No database, Compose or image-layout change. An ordinary release.

### Review — 2026-12-03

An independent review (Claude Opus 5.5) of head `e04c5c3e` approved it with nothing to fix. It confirmed that every query behind the tool is filtered by the calling owner, that a watch's run is refused the tool because its allowed operations are fixed, and that no helper is granted it. Its notes, none changed:

- **Tests not written:** the coding list through the tool (the test's tools have no coding controller; the function's coding branch is covered by the earlier tests in the same file), that the bridge's list includes it, and that a watch's run is refused.
- **Prompt size:** as a tool that is always offered, its description is in every conversation turn, where the context already carries the same items. A few hundred characters of the cached prefix.
- **Helpers:** it could join the tools no helper may ever be granted. `memory_list` and `work_status`, the same kind of read, are not in that set.

## Verification and outcome

`tests/open-loops.test.ts`: with nothing waiting the tool returns three empty lists; with an unanswered question and an expired monitoring card it returns them as the conversation context does; the conversation's guidance is not in its note; another owner sees none of it; it is classified as a read and described as callable with `chief tool`.

**Not measured:** a routine or a command using it in production.

The full local check passed on `e04c5c3e`.

### Release closure — 2026-12-03

- **Merged.** [PR 568](https://github.com/akhilvuputuri/chief-agent/pull/568) as `f1b272cd`, from reviewed head `e04c5c3e`, with every hosted check passing on that head.
- **Released.** On main, `checks` run 47116124893 and `release` run 47117013923 succeeded.
- **On the host (read-only):** `RELEASE` is `f1b272cd`; all seven containers are healthy; the built code contains the tool; the gateway logged no warning or error in its first minutes. Memory 1,307 of 1,906 MB used, swap 868 MB, disk 62%.
- **Not measured:** the tool called by a routine, a turn or a command in production.

## Follow-up and next iteration

- **Set the check up.** Ask Chief, for example: "each morning at 8 and each evening at 7, check what is waiting on me, my calendar for the next day and anything in my mail that needs me, and tell me only what does". How often is the owner's decision D9.
- **Webhooks**, the last item of Phase 6, need an operator install and wait for D9.
