# 227 — How does a script tell the owner something when no turn is running?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: released 3 December 2026 in `dfef56eb` (PR 563); no command has sent a message in production yet. The second command of the tool bridge in Phase 5 of [the upgrade plan](../chief-computer-plan.md). Design: [the shell](../shell.md).

## User-visible problem and preceding iteration

[Journal 226](226-a-command-calls-chiefs-tools.md) let a command call Chief's tools. A command still had only one way to reach the owner, and only if it was a routine's:

- **A routine's command could send what it printed**, all of it, with `onOutput: send`. It could not send one line and stay quiet about the rest, or send in one branch only.
- **A job left running in the background had no way at all.** "Download this and tell me when it is done" needed Chief to check back in a later turn.
- **A quiet scheduled command that asked for an approval left the card unsent.** Cards go out with a message to the owner, and a quiet command sends none (journal 226, "Approval cards").

## Evidence

- **Measured (code at `c5e47259`):**
  - `RoutineScheduler.command` sends a command's whole standard output when the routine says `send`, through `RoutineDelivery.output`, which needs the routine's occurrence. Nothing else connects a command to Telegram.
  - `sendWorkMessage` in `src/main.ts` is what sends an unprompted message. After the text it sends the pending calendar, library and portfolio approval cards.
- **Not measured:** any message sent this way in production.

## Diagnosis and alternatives

**The command.** `chief notify 'text'` sends the owner one message and prints nothing. `-` reads the text from standard input. It exits 1 with the reason if the message was not sent.

- **Printing nothing is the point.** A scheduled command that prints is woken or sent as a whole. A command that notifies and stays quiet keeps the routine quiet.

**How it is sent.** Over the bridge's socket to the gateway, which sends it the way a routine's sent output goes: through `sendWorkMessage`, to the general chat, with a line above it saying where it came from. A routine's command is labelled with the routine's name, as its sent output is. Any other command is labelled "From a command Chief ran:".

- **A tool instead of a command** (`chief tool owner_notify`). Rejected: the model's own way to tell the owner something is its reply. A tool would offer the model a second, unlabelled way to message the owner in the middle of a turn.
- **Send to the thread the turn is in.** Rejected for now: a job left running has no thread by the time it reports, and a routine's command never had one. One destination is simpler to say and to expect.

**Approval cards go with it.** The message goes through the same sender as every other unprompted message, so the cards that are waiting follow it. A scheduled command that asks for an approval can now say so with `chief notify`, and the `shell` description says that instead of only "print something". A notify made during a turn also sends the cards that turn has requested so far, to the general chat and ahead of the turn's reply; each card is still sent once.

**Sent at once, not queued.** A routine's sent output is saved first and sent by a queue that survives a restart. A notify is sent while the command waits, so the command learns whether it went. If the text went out and a later step failed (a card, say), the command is told the message "may not have reached the owner", and a script that tries again could send it twice.

**It is not added to the conversation.** A routine's sent output is not either: `routine_create` tells Chief "you do not see what was sent". Adding a message to a run's history from outside the turn that owns it would also break that history's order while the turn is running. The `shell` description says that a later turn is not shown the message and that a script that needs it remembered should write it to a file.

**What is recorded.** An event `command.notified` under the run, with the message's length and the routine's name. The text itself is in Telegram. It is not a tool call: it is not in `runtime_calls`, takes nothing from a run's allocation, and creates no run for a routine's command.

**Bounds.** One message carries at most 50,000 characters, the bound a routine's sent output already has. A longer one is refused with the reason. Nothing limits how often a script sends.

**What this changes for safety.** A script can now message the owner unprompted, as a routine's command already could by printing. The message goes only to the owner. The label above it says it came from a command, so it cannot pass for Chief's own reply to a question.

## Implementation and review

- **`src/tool-bridge.ts`.** `commandNotifier` checks the text, finds the routine's name, sends, and records the event. `ToolBridge` answers `POST /notify` where its host can send.
- **`bin/chief`.** `chief notify TEXT | -`.
- **`src/main.ts`.** The bridge's host sends through `sendWorkMessage`.
- **`src/runtime.ts`.** The `shell` description names the command, says when to use it, and points a scheduled command that asks for an approval to it.

No database, Compose or image-layout change. An ordinary release.

### Review — 2026-12-03

An independent review (Claude Opus 5.5) of head `4a38c4cd` approved it, with nothing to fix before merge and three notes, all taken:

- **The length was measured before the blank space around the text was removed**, so a piped file of exactly the bound was refused for its closing line break. What is sent is now what is measured.
- **Cards during a turn**, and **sent at once, not queued**: both are now stated in the section above and in the shell note.

The review read the delivery path and found that a message can reach only the owner and that nothing in it assumes a run. Untested, and verified by reading only: the gateway's own wiring to the sender, and approval cards going out with a notify.

## Verification and outcome

In `tests/tool-bridge.test.ts`:

- The command sends the text given as an argument or on standard input, prints nothing, and exits 1 with the reason when sending fails.
- In a turn, a command's message reaches the sender with its label, an empty one is refused, the event is recorded under the turn's run, and nothing is added to the run's calls. With no turn the same message goes out and no run is created.
- The text is bounded at 50,000 characters, blank space around it is not sent, and a failure to send is told to the command without the provider's text and leaves no event.
- A bridge whose host cannot send answers "not found".
- The `shell` description names the command only where the bridge listens.

In `tests/routines.test.ts`: a message from a routine's command is labelled with the routine's name, and another owner's command is not.

**Not measured:** a message sent from a command in production, and an approval card going out with one.

The review of the corrected head `f2352f20` approved it.

### Release closure — 2026-12-03

- **Merged.** [PR 563](https://github.com/akhilvuputuri/chief-agent/pull/563) as `dfef56eb`, from reviewed head `f2352f20`, with every hosted check passing on that head. The full local check was run once, on `4a38c4cd`, and passed; the review's edits were applied to the tree as that run was ending, so the hosted checks are the evidence for the final head.
- **Released.** On main, `checks` run 47097954803 and `release` run 47098796042 succeeded.
- **On the host (read-only):** `RELEASE` is `dfef56eb`; all seven containers are healthy; the `chief` command in the gateway's container has the `notify` command and the built code has the notifier; the gateway logged no `bridge.unavailable` and no warning or error in its first minutes. Memory 1,307 of 1,906 MB used, swap 878 MB, disk 62%.
- **Not measured:** a message sent from a command in production, and an approval card going out with one. Both need a turn or a routine of Chief's own.

## Follow-up and next iteration

- **A real use.** Ask Chief to start something long in the background and tell you when it finishes.
- **Retiring wrapper tools** (the rest of Phase 5) waits for the owner's decisions D7 and D8.
