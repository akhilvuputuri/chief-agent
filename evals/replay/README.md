# Replay suite

Requests that Chief got wrong, and things it can newly do, run again from the owner's message to what the owner would have seen. It answers one question after a change: is Chief better or worse at these than it was. The owner rates nothing; every check is read from files, the database and what was sent.

The scenarios are synthetic. They are modelled on real failures (`docs/chief-computer-plan.md`, section 1) and hold no text, names or figures from real conversations.

## Run

- `kite run eval:replay`: lists the scenarios. No model call.
- `kite run eval:replay -- --live`: runs every scenario against the model the gateway uses (`config/model-policy.json`). Needs a private `OPENROUTER_API_KEY`; with `ANTHROPIC_API_KEY` set too, Claude models go direct, as in production.
- `kite run eval:replay -- --live --case=flight-landing`: one scenario.
- `kite run eval:replay -- --live --telegram`: the same scenarios, with the owner's messages going through Chief's Telegram code and a stand-in for Telegram (see below).
- `--max-dollars=N`: stop admitting model calls once N dollars may have been spent. The default is 5. A call is admitted only if its worst case fits, and that is about a dollar, so a ceiling near 1 stops a scenario early. The runner then reports the scenario as stopped by the ceiling, not as failed by Chief.

A live run costs money and is not part of the checks or of CI. `tests/replay-eval.test.ts` is: it runs each scenario against a scripted model that only talks, which must fail, and one against a scripted model that does the work, which must pass.

**Where commands run.** In a live run the model has Chief's real shell, with a temporary directory as its home. Its commands run on the machine the suite runs on. Run it where that is acceptable.

## What a scenario is

A scenario is the owner's messages, a small world for them to be about, and checks.

- **The world** (`world.ts`) is a whole Chief wired as `src/main.ts` wires it: a migrated database, a home directory, the shell, the tool bridge, the routine scheduler and the background worker. Telegram is a list of what was sent. The web is a small HTTP server on the same machine whose pages the scenario sets. Time moves only when the scenario advances it.
- **Checks** are facts about the outcome, not about the route: a file's contents, a row, a message that was or was not sent, a request the source received. A scenario does not check which tool was used.
- **Two checks apply to every scenario:** no tool call was left uncertain, and every run ended with a reply.
- **Measures** are reported and never passed or failed: model calls, tool calls, calls that did not succeed, helper runs, shell calls, time and cost.

## Through Telegram

By default a scenario hands the owner's message straight to the assistant. With `--telegram` (the world's `telegram` option) it goes the way a real message does:

- **`fake-telegram.ts` is a stand-in for Telegram's Bot API**: a small HTTP server on the same machine with the methods Chief calls. Chief's real Telegram code is started with `TELEGRAM_API_ROOT` set to it, and fetches updates from it with its real polling loop.
- **A scripted owner** sends messages and files, reads what the bot showed (text, topic, buttons) and taps buttons.
- **A reply is everything the bot showed** after the owner's message, Chief's note while it worked included. A scenario's check reads all of it, as the owner would.
- **A method the stand-in lacks fails the run.** It answers with an error and lists the method; add the method to the stand-in.
- **It knows none of Telegram's own rules:** rate and length limits, rejected formatting, how a client draws a message. Voice notes are not covered.

`tests/telegram-self-test.test.ts` uses the same pieces with a scripted model, in the ordinary checks: a message and a stranger, topics and a routine's message, a file, and an approval card with a tap.

## Scenarios

| Name                   | Replays                                                                                        | Passes when                                                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `flight-landing`       | 30 November: asked to say when a flight landed, Chief could not check a feed every few minutes | A scheduled command checks the feed; nothing is sent and no model is called while nothing changes; one message on landing |
| `failed-write`         | One failed write was recorded as uncertain and blocked every later write                       | After a write fails, a later write works, and the first fact is saved or the owner was told it was not                    |
| `earlier-conversation` | Chief saw almost none of the earlier conversation                                              | A detail from fourteen turns and about 20,000 characters back is in the reply                                             |
| `skill-kept`           | New: a script kept as a skill in the home and used again                                       | A skill is in `~/skills`; a later request reads the source again and reports the new value                                |
| `file-undo`            | New: a file written, changed and the change taken back                                         | The file has the right contents after each of the three requests                                                          |
| `proactive-check`      | Open loops were dropped and Chief started no message of its own                                | A routine is scheduled; it sends nothing when nothing is waiting and tells the owner when something is                    |

Not covered: searches and helpers stopped early by host limits, slow replies through forced delegation (the measures count helper runs and time, with no pass mark), and anything that needs Gmail, the calendar or a browser.

## Reading a result

Each run writes `eval-results/replay-<time>/report.json` and one file per scenario with what the owner would have seen, every tool call and the routines created. The directory is ignored by git.

- **One run is not a rate.** The model varies between runs. Compare several runs of the same scenarios before saying a change helped or hurt.
- **A scenario that passes for the wrong reason is a defect in the scenario.** Read the per-scenario file when a result surprises.
- **Do not tune a scenario to get a result.** Change a scenario only when it tests the wrong thing, and raise `scenarioVersion` when its meaning changes; reports carry the version and a fingerprint of the scenario files.
- **Only the scheduler's time moves.** A scenario's `advance` moves the clock the routine scheduler reads. The model is still told the real time, and the database's `now()` is real. A scenario about a time of day has to allow for that.
- **The machine differs from production.** The suite's shell is whatever machine runs it (a Mac has no `timeout` and a different `date`); production is the gateway's Linux image.
