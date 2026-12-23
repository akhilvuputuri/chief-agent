# 242 — How can the owner ask Chief what it costs?

Work date(s): 2026-12-23. Written/revised: 2026-12-23.
Status: tested, not released. The tool has not been run against the real agentwatch.

## User-visible problem and preceding iteration

On 23 December 2026 the owner asked for live cost on demand: "how much did today cost?", "what did that last turn cost?", "what is costing the most this week?".

The data was already there. agentwatch receives every turn's trace ([journal 131](131-otel-trace-export.md), [journal 134](134-agentwatch-on-the-host.md)) and its read API returns cost, tokens, latency and errors for any time range. Chief could not reach it: no tool existed, and the `shell` is not given `AGENTWATCH_API_KEY`, as it is given no other variable named as a secret.

## Evidence

Measured on 23 December 2026 from agentwatch and Chief's charge ledger (`provider_charges`), before this change. Coding jobs are excluded throughout.

| Figure                                        | Earlier                     | Now                                           |
| --------------------------------------------- | --------------------------- | --------------------------------------------- |
| Cost of a turn                                | about $0.25–0.30 (November) | $0.70–0.76 (weeks of 7, 14 and 21 December)   |
| Prompt per model call                         | about 25,000 tokens         | about 136,000 tokens                          |
| First call of a turn: tokens written to cache | not recorded here           | about 135,000, and the call costs about $0.70 |

- **Measured, the ledger by month:** $9.13 for September, $26.48 for October, $34.96 for November and $69.27 for 1 to 23 December.
- **Measured, the two sources agree:** the daily figures of the ledger and of agentwatch are within cents of each other.
- **Measured, the alert:** the "Daily cost" monitor (more than $5 in a rolling 24 hours for service `chief`) fired six times between 5 and 23 December, at $5.05 to $5.67, on ordinary days of six or seven turns. On 23 December the owner had its limit raised to $20.

These figures say what a turn costs, not why it rose. This entry adds a way to ask; it does not change the cost.

## Diagnosis and alternatives

**One general read tool, `agentwatch_read`.** It sends a GET for a path of agentwatch's API and the host attaches the key. Cost is one use; a failing tool, a slow model call or a firing monitor are others.

- **A cost tool.** Rejected: it would answer only the questions thought of now, from data the general tool already reaches.
- **Give the shell the key.** Rejected: the key would then be in the environment of every command, and it also allows writes to agentwatch.
- **Query the charge ledger.** Rejected: it holds charges, not what each model, tool or helper did.

**Times.** agentwatch takes Unix nanoseconds. The host converts ISO 8601 times. A time without an offset is refused rather than guessed: the gateway's clock is UTC, so "today" would silently start at 08:00 in Singapore.

**Long answers follow the shell's pattern.** An answer over 50,000 characters is saved whole in `~/.outputs`, and the model gets the first 12,000 characters, the size and the file. A trace is JSON of up to megabytes, which `jq` can query; paging it 8,000 characters at a time with `source_read` could take hundreds of calls, and would copy the trace into Chief's database.

## Implementation and review

- **[src/agentwatch-read.ts](../../src/agentwatch-read.ts):** the request, the time conversion, the refusals (outside `/api/`, or under `/api/auth/`), the reasons for failures, and the long-answer file. It uses the address and headers the alert relay uses.
- **[src/runtime.ts](../../src/runtime.ts):** the description, with the read paths and what the figures leave out. It was written against agentwatch's server and metrics source on its `main` branch.
- **[src/observations.ts](../../src/observations.ts):** a projection limit that keeps a whole answer whole; the default would cut a list of traces at 12,000 characters.
- **`src/protocol.ts`, `src/tools.ts`, `src/execution.ts`, `src/tool-domains.ts`, `src/main.ts`:** a read, among the tools always offered, only where trace export is configured. A command can call it with `chief tool agentwatch_read`.
- **Scope:** the traces belong to one owner, the Google owner or else the first allowed Telegram user, as for Google sign-in. Another allowed user is refused.

The first `kite run check` failed in one place: the new test file had no recorded time, and the test that keeps CI's shards balanced (`scripts/test-shard.test.mjs`) went past its limit. Its measured time, 3.3 s, is now in `tests/test-weights.json`.

No database or Compose change. Independent review: pending.

## Verification and outcome

- **Tested** ([tests/agentwatch-read.test.ts](../../tests/agentwatch-read.test.ts), with a stand-in for agentwatch): ISO times arrive as nanoseconds with the key header; other paths and methods are refused; a long trace is cut and is whole in its file; a 500, a 404 and an unreachable server return a reason; the key is in no result or error; the tool is not offered without the endpoint.
- **Not verified:** a call to the real agentwatch, with its real sizes and times; whether the model picks the tool and reads the figures correctly for the owner's questions; that the running turn appears in `/api/traces` with its finished calls, which is read from the code of both sides.
- **What the figures leave out:** coding jobs, a few small direct model calls and embeddings ([tracing](../tracing.md#spans)), and the server.

## Follow-up and next iteration

- After release, ask Chief the three questions above and compare each answer with agentwatch's own page.
- Why a turn's prompt grew to about 136,000 tokens is a separate question.
