# 226 — How does a script Chief wrote read the owner's mail without holding a token?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: released 3 December 2026 in `45499884` (PR 561); no command has called a tool in production yet. The first step of Phase 5 ("Tool bridge") of [the upgrade plan](../chief-computer-plan.md). Design: [the shell](../shell.md).

## User-visible problem and preceding iteration

Chief can write a script, keep it as a skill ([journal 225](225-skills-chief-writes-itself.md)) and run it on a schedule with no model turn ([journal 215](215-a-home-that-lasts-and-scheduled-commands.md)). A script could reach only what is public:

- **A command holds no credential.** The shell removes every secret from a command's environment ([journal 213](213-chief-gets-a-shell.md)). A script cannot search Gmail, read the calendar or call an API that needs Chief's key.
- **So anything private needed a model turn each time.** "Check every five minutes whether the airline has emailed" could not be a scheduled command. It had to be a routine that starts a model turn at every run, or a watch.
- **Work over many records went through the model's context.** Reading two hundred emails meant two hundred tool results in the conversation, where a script could read them and print one line.

The plan's answer is a small command inside the container through which a script asks the host to run one of Chief's tools.

## Evidence

- **Measured (code at `76aafbde`):**
  - `shellEnvironment` in `src/shell-tool.ts` drops every variable named as a secret, and nothing else gives a command access to a tool.
  - `src/server.ts` says of the HTTP server "No model-tool callback", and `docs/security.md` says there is no internal HTTP tool callback. Both were true: no path led from a command back to a tool.
  - Every model tool call passes one function, `Assistant.call`, which checks the state of the run's task and whether an earlier write of the same kind has an unknown outcome, then dispatches. It needed the turn's in-memory capability, so nothing outside a turn could use it.
- **Measured locally (a Mac):** the `chief` command starts in about 27 ms. The shell and routine descriptions grow by 663 characters where the bridge listens.
- **Not measured:** a call's time on the host, and any real script. No production command has called a tool.

## Diagnosis and alternatives

**The path.** The gateway listens on a Unix socket in its own `/tmp`. A command the shell starts gets the socket's path and a token in its environment, and `chief tool NAME 'JSON'` sends the tool's name and arguments there. The gateway runs the tool and returns its result.

- **A route on the existing HTTP port.** Rejected: that port is reachable from the other containers on the Compose network. A socket file inside the gateway's container is reachable only from inside it.
- **Give the script a token for Gmail or the calendar.** Rejected: it breaks the rule that a command holds no credential, and the approval rules live in the host's tools, not in Google's API.

**Whose call it is.** The token names the owner and the run, signed with a key the gateway makes when it starts.

- **A table of tokens.** Rejected: state to keep and prune. A signed token needs none, and it ends when the process does, as every command that held it does.
- **No token.** Rejected: the host could not tell which run a call belongs to, so the call could not be recorded with the command that made it.
- **End the token when the command returns.** Rejected: a job left in the background (`long-download && chief tool ... &`) would lose its access exactly when it has something to report.

**The same checks as a model's call.** `Assistant.call` is split: resolving the turn's capability stays there, and everything after it is `callScoped`, which the bridge also uses. A command's call is validated against the same schema, refused when the turn was cancelled, and held back by an earlier write of the same kind with an unknown outcome. It is recorded in `runtime_calls` under the run, marked as coming from `chief tool`, and a write to another service that fails without a classified reason is left "uncertain" as it is for the model.

**What a call costs the turn.** Nothing from the run's tool allocation: no model step asked for the call, and the command's own time already counts against the request's time. One existing limit is unchanged: a scheduled command is stopped at 120 seconds. It is something to look at when a real script meets it.

**New input while a command runs.** When the owner sends a message during a turn, the model's remaining calls are skipped so it can steer. A command that is already running cannot steer, so its calls go on until it ends. A cancelled turn stops the command and refuses its calls.

**Approval cards.** An approval is requested and waits as before. Its Telegram card is sent after a turn's reply or a routine's delivery. A scheduled command that asks for one and prints nothing sends no reply, so the card would wait for the owner's next exchange and could expire first. The `shell` description tells Chief to make such a command print what it asked for: its output wakes Chief or is sent to the owner, and the card goes out with that.

**A command with no model turn.** A routine's command has no run. Tool calls it makes are recorded under a run that takes the occurrence's id, created at its first call with stop reason `command`. A command that calls no tool leaves no run.

**What can be called.** Every tool enabled in the deployment, including the ones Chief itself reaches only through an agent (calendar, stocks, Singapore data, parcels). `chief tools` lists them and `chief tools NAME` shows one's arguments, since Chief's own tool list does not include an agent's tools. Not callable, each refused with its reason:

- **The machine's own tools** (`shell`, `file_read`, `file_write`, `file_edit`): a command already has the machine.
- **Calls a model's turn runs** (`finish_turn`, `tools_load`, `agent_run`, the job-alignment runs): they start or end model work, which a command cannot hold.
- **What belongs to the running turn** (`work_*`, `browser`, `public_browser`, `file_send`): the turn's plan, a browser session that is closed when the turn ends, and files that follow the turn's reply.

**The command.** `bin/chief` is a Python script using only the standard library, installed in the image at `/usr/local/bin/chief`. It prints the result as one line of JSON, so `chief tool gmail_search '{"query":"..."}' | jq` works. A tool that fails prints its reason on standard error and exits 1; a mistake in using the command exits 2.

**Not built here: `chief notify`.** The plan names a second command that messages the owner from a script. A scheduled command can already send what it prints (`onOutput: send`). The command is the next step.

**What this changes for safety.** A command now has the reach Chief has, and no more: the host runs the tool, so approval cards and read-only rules hold as before, and a command still holds no credential. Two things are new and are stated plainly:

- **A scheduled command can act with no model reading along.** Before, a script running on a schedule could touch only the machine and the public network. Now it can also read mail and write Chief's records. A script Chief wrote from text it should not have trusted would run that way every time. A model turn with the shell could already combine private data and the network, so the combination is not new; running it unattended is.
- **A background process keeps its access until the gateway restarts.**

The home's history records every script Chief writes. Every tool call a command makes that passes validation is in `runtime_calls` with its arguments; a call refused before that (an unknown tool, arguments that do not fit the tool) is answered to the command and leaves no row.

## Implementation and review

- **`src/tool-bridge.ts`** (new). `ToolBridge` listens on the socket (mode 600), signs and checks tokens, and answers `POST /tool`, `GET /tools` and `GET /tools/NAME`.
- **`bin/chief`** (new) and the `Dockerfile` line that installs it. CI runs it in the built image.
- **`src/agent.ts`.** `callScoped` holds the checks and the dispatch. `bridgeTools` lists what can be called. `bridgeCall` validates, records, dispatches and classifies a failure.
- **`src/shell-tool.ts`, `src/tools.ts`, `src/routines.ts`.** A command is run with the owner and run it belongs to, and its environment gains the socket and the token.
- **`src/main.ts`.** The bridge starts where the shell exists. If it cannot listen, commands still run and the descriptions do not mention it.
- **`src/runtime.ts`.** Where the bridge listens, the `shell` description says how to call a tool, and `routine_create` says a command can.

No database or Compose change. The image gains one file; an ordinary release.

## Verification and outcome

`tests/tool-bridge.test.ts`, twelve tests after the review (the first of the groups below is four tests, and the cancelled-turn case is its own):

- The bridge runs a tool for the owner and run its token names. No token, a changed token, a token naming another run and a token another gateway signed are refused before any tool runs. A request over the size limit is answered with the reason. Closing removes the socket, and a file left at its path is replaced.
- The command prints a result, takes arguments from standard input, reports a failure with its reason and exit code, and lists the tools.
- In a turn, a command sets and reads a memory through `chief tool`. The calls are in the turn's run, they took nothing from its tool allocation, and each refusal reaches the command with its reason.
- A command run with no turn records its calls under a run of its own; a command that calls nothing leaves none; a command run with no scope has no token.
- A write to another service that fails without a reason is left uncertain and holds back the next one, as for a model's call. A call made after the owner's new message still runs, and a call refused for a cancelled turn is recorded as not run.
- What can be called includes an agent's tools and leaves out the ones listed above; the descriptions mention the command only where the bridge listens.
- The script is executable and needs only `python3`.

`tests/routines.test.ts` now checks that a routine's command is run as its owner under the occurrence's id.

**Not measured:** the command inside the production container, a real tool (Gmail, the calendar) called from a script, and an approval card requested by a scheduled command.

The full local check passed on `a5769ab9`. Hosted checks failed there, and on the two heads after it, in one test of this change; the review below says what that was.

### Review — 2026-12-03

An independent review (Claude Opus 5.5) of head `a5769ab9` requested changes: one defect and three wrong or loose statements. Among its smaller notes was the cut-off below. Hosted checks failed on the same head.

- **Fixed: a write that never ran was marked as having an unknown outcome.** When the owner sent a message while a turn's command was running, the turn was told to yield, and every tool call the command then made was refused as "interrupted". The bridge treated that refusal as a failed call, so a write to another service was recorded as "uncertain" and held back every later call of that operation until someone inspected it. The reviewer reproduced it. Two changes: a command's calls are no longer refused for new input, since a script cannot steer; and a call refused because the turn was cancelled is recorded as not run, never as unknown.
- **Fixed: an oversized request was cut off.** The bridge answered a request over its size limit and closed the connection while the command was still sending, so the command saw a broken pipe instead of the reason. The test had accepted any connection error as the refusal. The bridge now reads and drops the rest, then answers, and the tests check the answer from both a raw request and the command.
- **The hosted failure was the test's own client.** Hosted checks reported an uncaught `write EPIPE` in the oversized-request test on Linux, never on a Mac. It was first taken for the cut-off above, and it stayed after that fix. The test was split so the run named the request, and a temporary probe printed both sides of the connection. On Linux the test's client read the refusal about 2 ms before its own write was acknowledged (`writableFinished` false at the end of the response), although the bridge had read every byte. The test then closed the bridge in that gap, and the pending write was failed. With a wait before closing, nothing failed. The test's helper now ends a request only when the answer is read and its write is acknowledged. The `chief` command sends everything before it reads, so it has no such gap, and its own oversized-request test passed on Linux throughout.
- **Fixed: a wrong statement about Gmail.** The journal and the shell note said Gmail spends at most 40 API requests per run. That limit was removed earlier (`docs/email-search.md`). The statement is removed.
- **Fixed: approval cards.** The text said only that an approval "still waits". The card is sent after a reply or a delivery, so a quiet scheduled command would leave it unseen. The journal and the `shell` description now say so.
- **Fixed: "every call is recorded".** A call refused before validation leaves no row; the wording now says so.
- **Taken from the notes:** the list of callable tools follows availability as it changes; the command sends text unescaped; exit code 2 is documented as covering an unreachable gateway; the test for a socket file left by an earlier process now makes one; the CI step prints the command's output when it fails.
- **Left:** a routine command's tool calls are not in the live trace export (see Follow-up).

The review of the corrected head `4e8578ef` approved it, with two wording notes, both taken: what printing does in a scheduled command (it wakes Chief or is sent, by the routine's setting), and the count of tests.

The review of the final head `aa0e4ba7` (the test split, the probe and its removal, the helper fix) approved it. It read the probe's output the same way and found nothing in the bridge that the `chief` command could hit. Its two wording notes on this journal are taken above.

### Release closure — 2026-12-03

- **Merged.** [PR 561](https://github.com/akhilvuputuri/chief-agent/pull/561) as `45499884`, from reviewed head `aa0e4ba7`, with every hosted check passing on that head.
- **Released.** On main, `checks` run 47093852385 and `release` run 47094485416 succeeded.
- **On the host (read-only):**
  - `RELEASE` is `45499884`, and all seven containers are healthy.
  - In the gateway's container `chief` is at `/usr/local/bin/chief`. Run there with no token, it prints where it can be used and exits 2.
  - `/tmp/chief-tools.sock` exists, owned by `node`, mode `srw-------`.
  - The gateway logged no `bridge.unavailable` and no warning or error in its first minutes.
  - Memory 1,300 of 1,906 MB used, swap 878 MB, disk 62%.
- **Not measured:** a tool called from a command in production. That needs a turn or a routine of Chief's own, since only the shell hands a command its token.

## Follow-up and next iteration

- **`chief notify`**, so a script can message the owner without being a routine.
- **A real script.** Ask Chief to watch for an email with a scheduled command, and read `runtime_calls` for what it called.
- **Approval cards from a scheduled command**: send the card when the command ends, so it does not depend on the command printing.
- **Traces.** A routine command's tool calls are in the database but not in the live trace export, which starts a run's trace only for a model turn.
- **Retiring wrapper tools** (the rest of Phase 5) waits for the owner's decisions D7 and D8.
