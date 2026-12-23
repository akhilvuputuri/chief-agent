# Portable capability plugins

Product requirement: [issue #37](https://github.com/akhilvuputuri/chief-agent/issues/37). The first implementation packages public research as a declarative plugin. It supports import/export between compatible Chief checkouts, namespaced agent discovery, host-granted tool access, lazy skills and durable definition pins. This is not universal Claude/Codex plugin compatibility. Remote MCP connections are a separate host capability described in [MCP connectors](mcp.md); packages cannot install or grant them.

## Ownership of behavior

The host owns the conversation loop, authenticated user identity, sequential execution, cancellation, model/provider price filters, parent/child budgets, database access, approvals and report validation. Packages contain text and configuration; they cannot execute scripts, choose provider credentials, add HTTP endpoints, grant themselves tools or remove approval gates.

`src/plugins.ts` validates packages and builds immutable registries. `src/plugin-registry.ts` loads the reviewed `plugins/registry.json` at startup. `src/plugin-execution.ts` selects and pins definitions. `src/agents.ts` resolves an `agent_run` call to a pinned definition, a model and an effort, and runs it under its contract: `src/research.ts` for `public-research/v1`, `src/media.ts` for `media/v1` and `runFindingsAgent` for `findings/v1`. Chief's built-in domain agents are themselves a plugin (`plugins/core`); see [coordinator and agents](agents.md). Job alignment keeps its own host workflow.

A plugin agent is another isolated invocation of the same runtime. It is not an always-on service or an autonomous deployment unit. Plugin instructions are procedural guidance and cannot expand the tool allowlist. Agents cannot start other agents.

## Package and enabled registry

See `plugins/public-research/plugin.json` for the complete shipped example:

```text
public-research/
  plugin.json
  agents/researcher.md
  skills/source-research/SKILL.md
```

The manifest format is `companion.plugin/v1`. It declares `id`, `version`, `description`, `agents` and `skills`. IDs are lowercase words/digits separated by hyphens. Each agent declares its local ID, delegation description, instruction path, host contract, required tools, skills and execution limits, and optionally a default model tier (`fast`, `standard` or `strong`), a default reasoning effort and `invocable: false` for host-only agents. Each skill declares its local ID and path. Agent and skill identities are namespaced as `<plugin-id>/<local-id>`.

Agent instructions must live at `agents/<id>.md`; skills at `skills/<id>/SKILL.md`. This version supports a restricted Agent Skills frontmatter subset: plain single-line `name` and `description`, followed by Markdown. The name must match the skill directory. Other YAML fields/forms, references/assets/scripts, executable hooks, extra files, symlinks, unknown manifest fields and undeclared dependencies fail validation. Markdown files are limited to 32,000 UTF-8 bytes each and serialized bundles to 256 KB. Larger content should be split or supported through a future explicit contract.

The separate host registry declares enabled package directories, their exact SHA-256 content pins, enabled agent IDs and granted tools. A package cannot edit this registry by invoking a model tool. Changing installed files without updating the reviewed content pin prevents startup. Disabled agent IDs cannot be invoked even if an old task has their definition saved.

The registry also sets `researchAgent`, which becomes the `research` alias, and optional `aliases` (short types such as `email` for `core/email`) and `delegated` (operations the coordinator is not offered because an agent in the catalogue does that work). Every enabled invocable agent whose tools are connected appears in `agentCatalogue` and is started with `agent_run(type, objective, context?, model?, effort?)` without editing the conversation loop. Package skills appear in the normal skill catalogue; contents are loaded on demand with `skill_read`.

> **Update, 22 November 2026 ([journal 204](journey/204-email-search-redesign.md), [email search, Phase 2](email-search.md#phase-2-coordinator)):** the core package no longer has the `email` agent or its alias, `delegated` no longer lists the Gmail operations, and core agents are no longer granted `gmail_recall` or `observation_read`, which only that agent used. The package adds `core/email-search`, a skill owned by no agent that the coordinator reads with `skill_read`, as it does `core/link-saving`. Retired agent types that stored tasks may still name are refused in `src/agents.ts` with a message saying what to use instead.

A package may name a model tier; the reviewed `config/model-policy.json` maps tiers to model IDs. Operator configuration can still pin an OpenRouter `model` ID on an enabled package entry, which wins over any tier. The runtime never accepts a model ID from plugin text or tool arguments. Overrides use the existing OpenRouter adapter and the same outage-aware provider routing and price ceilings. Changing a model does not grant a larger budget.

Tools are operation names. The registry refuses an agent whose tools the host has not granted, that are not real operations, or that no agent may have (`NEVER_GRANTED` in `src/plugins.ts`: `agent_run`, report operations, `finish_turn`, `tools_load`, job alignment, work-task control, `memory_set`, skill drafting and activation). Media agents may only read stored sources.

> **Update, 24 December 2026 ([journal 259](journey/259-remove-shadow-and-picker.md)):** `tools_load` no longer exists.

## Supported execution contract

Three contracts exist: `findings/v1` (the general contract, described in [coordinator and agents](agents.md#contracts)), `media/v1` ([media specialist](media-specialist.md)) and `public-research/v1`:

- Assignment: objective, relevant context, and up to six distinct saved job IDs/public HTTPS URLs, or a general topic with no explicit targets. Host ownership and public-URL checks remain in force.
- Read capabilities: any declared subset of `web_search`, `web_read`, `source_read`, explicitly granted by the host and available in the parent session.
- Agent context: assignment only, empty conversation history/memories, compact pinned skill catalogue. Relevant skill text is loaded only when requested, in bounded pages using `skill_read(key, offset?)`; follow `nextOffset` until null. Pages account for JSON escaping so they survive the observation size limit. The coordinator's full conversation and memories are not injected.
- Output: `research_report` with exactly one result per target, statuses complete/partial/blocked, summary and evidence. The Zod definition in `src/research-schema.ts` is authoritative.
- Evidence: complete results require evidence; exact quotations must occur in an owner-scoped source actually read by that child. These checks establish recorded support, not semantic correctness.
- Limits: the definition's limits (at most 180 seconds, 12 model calls and 40 tool calls), further constrained by the parent's remaining allocation. All child usage is charged to the parent once. No dollar caps are introduced.

  > **Update, 2 December 2026 ([journal 212](journey/212-helpers-work-within-the-parents-allocation.md)):** a definition's limits are no longer applied. A helper gets what its parent has left, less a reply reserve of 30 seconds, 2 model calls and 2 tool calls. The `limits` field stays in the manifest schema and its ceilings are still validated when a package is loaded.

- Side effects: source storage and execution traces are host-managed. No user-record writes, private email/Calendar access, memory saves, external messages, recursive delegation or arbitrary shell execution.

The coordinator may use its ordinary authorized tools after receiving a report. Importing a plugin does not authorize downstream changes.

## Import, export and enable

The operator CLI works without a database or API keys:

```sh
kite run plugins -- validate plugins/public-research
kite run plugins -- export plugins/public-research /tmp/public-research.bundle.json
kite run plugins -- import /tmp/public-research.bundle.json plugins/research-import
kite run plugins -- registry plugins
```

Export creates a new JSON bundle and refuses to overwrite a file. Import validates first and writes into a new destination directory; it does not enable the plugin. Review the text, then add the printed content hash and explicit agent/tool grants to the host registry. Do not enable two packages with the same plugin identity. Use a branch/PR, independent review, tests and the standard release pipeline for production changes. No install tool is exposed to the conversational agent.

Bundles export package definitions only: no private skill overrides, conversation state, memory, account configuration, host model overrides or credentials. A standalone skill's SKILL.md can be copied to another host that supports its format, but referenced tool names still need compatible implementations. Full package export requires another host that implements this manifest and `public-research/v1` contract or an adapter. Native Claude/Codex agent frontmatter, marketplaces and remote downloads remain future compatibility work; they are not silently translated. The host MCP bridge is separate and coordinator-only.

## Task pins, private skills and rollback

On first delegation, the host resolves the enabled agent and any owner-approved private versions of its namespaced skills. It stores an immutable definition snapshot and hash in a `plugin.pinned` event associated with the coordinator run. No database migration is needed. The task linkage is through the existing owner-scoped `work_turns` records.

Later delegations in the same run or linked task reuse the earliest pin, including across process restarts and `/continue`. A new task without a pin selects the current installed definition. Pins preserve instructions, skills, package identity, limits and any explicit model override. A disabled agent or newly reduced tool grant blocks incompatible old pins instead of silently switching them. Pins with failed integrity checks pause delegation for inspection. Credential-like definition content is rejected before snapshotting so trace scrubbing cannot silently corrupt a pin. Pins are hashes, not signatures or authorization from an external publisher.

Existing non-plugin skills and their approved private revision history are unchanged. Namespaced plugin skills use the same draft/evaluate/approve flow. Only approved heads are selected, and a running task keeps the approved version it first selected. Plugin export never includes those private versions. To use an updated definition, create a new task; there is no model tool to overwrite an old pin. Roll back the installed package and registry through a reviewed commit. Old tasks still use their own pins unless revoked.

## Observability and validation

- `plugin.pinned`: private definition snapshot and definition hash, written once per selected agent/run or task.
- `plugin.selected`: package version/hash, effective definition hash, skill versions/hashes and whether the pin was reused.
- `research.child_started`: linked parent/child IDs, plugin identity, assignment and limits.
- `plugin.skill_read`: which pinned skill version the child actually loaded.
- Existing model, tool, source, usage, elapsed-time and stop-reason events remain available on the child run.

Plugin snapshots may contain approved private instructions and must remain in private trace storage. Existing bounded GitHub diagnostics still do not export full private content; this release does not install a new privileged diagnostics command.

Tests cover round-trip content identity, immutable registry copies, content pins, path/size/compatibility rejection, explicit grants, owner-isolated task pins across registry updates, private skill selection, revocation, generic delegation, lazy skills and recursive-call rejection. Existing research tests continue to cover exact targets, invented quotations, cross-user access, shared costs/budgets and cancellation. Mocked tests do not establish the quality of every imported prompt. No new infrastructure or DB/Compose changes are required; Docker includes the reviewed plugins directory.
