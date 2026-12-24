# 259 — What on the turn path never does anything?

Work date(s): 2026-12-24. Written/revised: 2026-12-24.
Status: tested, not released.

> **Update, 24 December 2026 ([release closure](#release-closure--24-december-2026)):** released on 23 December (UTC) in `32bf95f2` (PR 617). Nothing about it is measured in production yet.

## User-visible problem and preceding iteration

Nothing here was visible to the owner. A review of two weeks of real use (9–23 December 2026) found code that runs or is consulted on every turn without affecting it. It came from three earlier steps: choosing tools per message ([journal 37](37-jev-tool-picker.md)), recording what a small model would have decided ([journal 51](51-shadow-decisions.md), [journal 88](88-shadow-accuracy.md)), and offering every tool on every call so the cached prompt stays valid ([journal 107](107-stable-tools-and-effort.md)). The last one made the first unnecessary, but its code stayed.

## Evidence

Measured by the review from production data:

- **Shadow decisions.** 610 `decision.shadow` records since 1 October, 144 of them in the two weeks (about $0.0065). The routing pick matched what Chief did on 37 of 72 turns. At the configured threshold it would have routed 6 turns, 4 of them wrongly. Continuity always records `keep` as the actual outcome, so it cannot be scored.
- **Tool picker.** It last ran on 20 October. `tools_load` was last called on 17 October.

Checked in the code and by running it:

- Nothing reads a `decision.shadow` event except the log projection and one saved log query.
- With every available domain offered, the list of loadable domains was empty in all five configurations tried (everything on, no home, no optional integrations, web only, delegation off). A tool that the coordinator is not offered is one it delegates, and `tools_load` could not load those either. Helpers were never allowed `tools_load`.

## Diagnosis and alternatives

- **Keep shadowing for more data.** Rejected: journal 88 already concluded the fast path should stay off, the new data agrees, and each message was sent to a third party for it.
- **Keep the picker behind its setting.** Rejected: turning it on would change the tool list between messages, which journal 107 measured as a full cache miss.
- **The skill draft tools** (`skill_draft`, `skill_evaluate`, `skill_activate`) are hidden only where Chief has a home. An installation without one still offers them, so they stay.

## Implementation and review

- Removed: `src/shadow.ts`, `src/tool-picker.ts`, `tools_load`, loading a tool's domain when the model calls it, the word cues, `evals/picker`, the code and fixtures of `evals/decisions`, the settings `SHADOW_DECISIONS` and `TOOL_PICKER`, and the log projections and queries for their events.
- Two database queries at the start of every turn (tools used in the last hour, and pending approvals) fed only the word cues. They are gone too.
- [src/runtime.ts](../../src/runtime.ts) no longer takes a set of domains. It always orders the offered tools core first, then by domain, as the coordinator's list already was. It also always returns every enabled definition in the order they are defined, which agents and responsibility investigations pick from, so their lists keep their order too.
- `recentTurns` moved to [src/pushback.ts](../../src/pushback.ts), its only user. The Jev model id for link classification stays in `config/decisions.json`, read by [src/link-classifier.ts](../../src/link-classifier.ts).
- `tools.selected` stays: it is the only record of which tool domains a turn was offered.
- The learner still skips `tools_load` when it counts calls, because stored turns contain it.
- `config/tool-picker.json` stays for now although nothing reads it: the Dockerfile copies it by name, and this change does not touch the Dockerfile.

## Verification and outcome

Tested:

- The tools were written out before and after the change for the five configurations, against `main` at `d0c544b2` and again at `244f30f7`. Apart from `tools_load` itself, the coordinator's definitions and the ones agents get are byte-identical and in the same order. So are the tools of a responsibility investigation, and the runtime context apart from its list of loaded domains. The first version of this change put an investigation's tools, and agents' tools with delegation off, in another order; the first of these comparisons found it.
- A test asserts the order rule for several configurations, and another that every enabled tool reaches either the coordinator or an agent.
- A call to a tool that is not offered is refused without being dispatched. An environment that still names either setting starts normally.

Not measured: anything in production. No visible change in speed or cost is expected.

### Release closure — 24 December 2026

- **Merge.** [PR 617](https://github.com/akhilvuputuri/chief-agent/pull/617) was merged as `32bf95f2`. An ordinary release: no database or Compose change.
- **Review.** Independent review (a Claude Opus subagent that did not write the change, reading by SHA and running no tests) gave APPROVE on `66f9ae21` and, after a rebase, on the merged head `28c72b3b`. No blocking finding.
- **Release.** Run 51394406234 deployed `32bf95f2`; it finished at 17:28 UTC on 23 December.
- **Host.** Reported by the operator session, which read the host after the release: the release identifier was `32bf95f2`, the gateway was healthy, and there were no error-level log lines in the first minutes.
- **Not yet measured.** That the removed events have stopped, and that cache reads are normal after one rewrite. To check later: the first two points in [follow-up](#follow-up-and-next-iteration).
- **Known, not built:** `config/tool-picker.json` is read by nothing but is still copied by the Dockerfile.

> **Update, 25 December 2026: first day in use.** Read by the operator session with read-only queries at about 16:10 UTC on 24 December, after a day with three owner turns (14:46 to 15:09 UTC). Measured: no `decision.shadow` events since the release. The other checks in [follow-up](#follow-up-and-next-iteration) remain.

## Follow-up and next iteration

- Removing one definition and a few lines of configuration changes the cached prompt once, on the first call after the release. After that, cache reads on warm calls (`model.completed`) should be as before.
- No new `decision.shadow`, `tools.picked` or `tools.loaded` events should appear, and `openrouter-jev` charges should come only from the pushback question and link classification.
- Delete `config/tool-picker.json` together with its name in the Dockerfile, in a change that may touch that file.
- Known leftovers, found in review and left as they are:
  - the loop still re-reads the offered tools before every model call, although nothing changes them during a turn now;
  - `scripts/cloudwatch-logs.mjs` still lists `domainCount` among its common fields, which no event sets;
  - older journals and design notes link to the deleted files;
  - `scripts/pi-acceptance/oracles.ts.txt`, a fixture for an older commit, still passes a set of domains to `runtimeContext`.
