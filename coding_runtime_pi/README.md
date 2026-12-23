# Independent Pi coding runtime

> **Update, 13 November 2026 ([journal 190](../docs/journey/190-pi-native-anthropic-protocol.md)):** the model sections of this README were rewritten for Pi's native Anthropic protocol. Provider failures are now retried by Pi's stock retry; the sentence below saying they are not retried predates that.

A TypeScript library and CLI for repository learning, planning and explicitly approved builds. Pi 1.1.0 supplies the agent/tool loop, native model protocol implementation, sessions and compaction. This package has no Chief, Telegram, database, GitHub account or AWS dependency. Copy this directory to another repository and run the same install/build/check commands.

> **Update, 17 November 2026 ([journal 203](../docs/journey/203-pi-1-5-2.md)):** the runtime now pins Pi 1.5.2 (`@earendil-works/pi-coding-agent` and `@earendil-works/pi-ai`, which must be the same version). `grep`'s `glob` is relative to its `path`, as Pi's description of the tool now says.

> **Update, 13 December 2026 ([journal 241](../docs/journey/241-pi-coding-on-gemini.md)):** the runtime pins Pi 1.10.0. `nativeModel(config)` builds Pi's own client for whichever provider's catalogue lists the model id: Anthropic Messages for a Claude id, Google Generative AI for a Gemini id such as `gemini-4-neon`, with `/v1beta` added to a gateway base URL and the output limit held to the model's own. `anthropicModel` is unchanged. `find`'s pattern without a slash matches file names at any depth, as Pi's description of the tool now says.

Planning uses a focused investigation pass: after 32 navigation operations or ten minutes, at the next settled turn boundary (three quarters of a shorter remaining time allocation). Then at most two final turns return a complete source-grounded plan or a specific question about missing evidence. Checkpoints settle before the handoff. Advertised planning definitions remain stable, while tool admission permits only report execution in finalization. A valid settled plan ends immediately; failed/truncated responses cannot trigger native post-run compaction recovery. One format correction is permitted after a definite tool/admission rejection or completed nonempty prose. Provider failure, truncation and cancellation are not retried. Repeated prose-only endings pause after the bounded correction. Invalid/ignored reporting pauses with a concrete retained-investigation explanation without authorizing implementation. The standalone default active allocation is 40 minutes; model/tool allocations remain 400/1,000. Clients may supply their own allocations.

> **Update, 13 November 2026 ([journal 191](../docs/journey/191-go-gate-no-planner.md)):** the planning budget (32 navigation operations or ten minutes) and the planner's Requirements-section instruction are removed; a planning run ends when the model reports. The objective and instructions have no length limit. Chief's coding jobs no longer plan.

> **Update, 13 November 2026 ([journal 192](../docs/journey/192-one-session-per-job.md)):** the runtime now has two roles, `coder` and `reviewer`, each one Pi session per task: `CodingRuntime.start({ workspace, role, base })` and `run(id, message)`, which sends one message into the same session and returns when the model reports or stops; `steer(id, text)` hands a message to a running session with Pi's own steering. Learn, plan and build intents, `approve`, `reply`, `resume`, `planHash`, the JSON-RPC server, configured checks and their receipts, documents and `read_document`, the per-run time/model/tool allocations, the custom compaction and stall detector and the report-only final phase are removed; Pi compacts with its defaults, and a report ends the run through Pi's early termination. A run without a report gets one reminder in the same session, then asks. Reports are `done`, `review` (with a verdict) or `ask` (at most 300 characters, up to three options). The candidate is always diffed against the given base commit, never against HEAD. The CLI keeps `start`, `run TASK_ID MESSAGE`, `status` and `cancel`. Earlier text on this page describes the removed API.

## Setup

Use Node 22.19.0 or newer. The worker and CI pin 22.23.4 (its bundled undici 6.29.1 fixes a fetch hang on corrupt gzip bodies, journal 126). Install without dependency lifecycle scripts:

```sh
kite ci --ignore-scripts
kite run check
```

The development tests inject synthetic providers; they make no model API calls. Real inference requires your own explicitly configured development credentials. Keep keys outside repository files. The CLI reads `PI_RUNTIME_API_KEY` for model access and a separate stable private `PI_RUNTIME_STATE_KEY` (at least 32 characters) for signed task records. Both are removed from process environment before generated commands can run. State recovery requires retaining the signing key.

## CLI

```sh
node dist/cli.js start /path/to/repository "Fix the selected bug" --check "kite test" --state /private/task-state
node dist/cli.js run TASK_ID --state /private/task-state
node dist/cli.js status TASK_ID --state /private/task-state
node dist/cli.js approve TASK_ID PLAN_REVISION PLAN_HASH --state /private/task-state
node dist/cli.js run TASK_ID --state /private/task-state --local-execution
```

`start` clones the repository into a disposable workspace. It defaults to planning; `--mode learn` produces source-grounded findings without an approval plan. `--model` (a Claude model from Pi's catalogue, default `claude-opus-5-5`) and `--base-url` (default Anthropic's API) configure Pi's Anthropic client; `PI_RUNTIME_API_KEY` is its key. Production clients supply their own pinned model settings.

> **Update, 23 December 2026 ([journal 246](../docs/journey/246-pi-1-11-and-the-5-6-coding-models.md)):** the runtime pins Pi 1.11.0, whose catalogue adds `claude-opus-5-6`, `claude-sonnet-5-6` and `gemini-helium`. The CLI's default model is `claude-opus-5-6`.

`reply TASK_ID REVISION MESSAGE` revises scope and requires a new plan. `resume TASK_ID` explicitly resumes inspected interrupted work; it never starts automatically. `cancel TASK_ID` stops active work or prevents a ready task from running. Commands from another CLI process use signed cancellation requests. An interrupted runner lock is reconciled only when its process is gone.

The local execution flag is an explicit developer choice: generated code runs with that OS user's permissions. For untrusted source use the supplied Linux container or a caller-provided isolated executor. Working directory checks do not sandbox arbitrary shell commands. Mount only the selected source and this task's private state; never mount host credentials, SSH homes or the Docker socket. Use one private owner/task environment per container.

## Library

The public API is `CodingRuntime.start`, `run`, `inspect`, `approve`, `reply`, `resume` and `cancel`. `TaskStore` takes a private storage directory and signing key. Inject a `ModelFactory` and, for build mode, an explicit executor. `anthropicModel` runs Pi's own Anthropic Messages client for a Claude model from Pi's catalogue, optionally against a gateway `baseUrl` that holds the Anthropic key; custom/synthetic factories are supported for testing.

Learn, plan and review expose read/grep/find/list and report. Build additionally exposes guarded editing/writing and a bounded shell tool. Project/global executable resources are not auto-discovered. Approved scope is retained in the system instructions, separate from compaction summaries. The record includes actual check receipts and a saved regular UTF-8 file artifact. Only passing checks produce build completion. Model reports do not grant approval or mark checks passed.

> **Update, 13 November 2026 ([journal 182](../docs/journey/182-pi-tools-and-prompt-as-shipped.md)):** the shell tool is no longer bounded: Pi's bash runs with no time limit unless the model passes one, and the run deadline and cancellation still stop it. Pi builds its own system prompt and the approved scope is appended to it; tools run in Pi's default parallel mode.

Tasks are signed atomic JSON records; Pi sessions are separate private JSONL files. Mutations use an exclusive runner lock. Model/tool/time allocations are retained on explicit resume; abruptly interrupted time is conservatively charged through inspection within the saved reservation because the precise process-exit time may be unavailable; compaction requests use the same model admission boundary. Session files and task records can contain private source, instructions and results; do not publish them or use them as permission authority. Build exporters currently support at most 100 regular UTF-8 changed files, 128,000 characters per file and 500,000 serialized artifact bytes. Unsupported artifacts stop visibly rather than being truncated.

## Container

Build from the repository root with `docker build --build-context kite=tools -t pi-runtime coding_runtime_pi`; the named context supplies the pinned, checksum-verified kite (without it the build fails, because `kite` is not an image). It installs a Linux process guard, disables Node's inspector activation and runs as the non-root node user. The command executor strips environment, applies explicit time/output limits, terminates process groups and reaps detached descendants through the guard. The native guard must load before any credential/bootstrap input is read.

> **Update, 16 November 2026 ([journal 199](../docs/journey/199-two-commands-at-once.md)):** commands may run at once (Pi runs a message's tool calls in parallel). Each finished command kills its own process group; the guard's sweep of detached descendants runs only when no command is running, and kills and reaps only the worker's children outside its own session (every command starts a session of its own), each by its own pid, so it never takes the exit status of a child Node waits for.

Source must be treated as untrusted: the container is the host boundary and must receive no unrelated private data. The guard prevents same-UID commands reading the runtime's initial environment/memory through proc. Persistent metadata signatures prevent a command from forging an approval record without the private signing key; they do not make local execution a host filesystem sandbox.

## Chief client

Chief's bridge lives outside this package in `src/coding/pi-worker.ts`. Chief retains owner-bound Telegram approval, task identity, model/provider policy, job lease, sandbox provisioning and draft publication. The bridge consumes the library API and maps to Chief's existing private task endpoints. The worker reaches Claude through Chief's host, which adds the key, decides the model, effort and output cap, and relays Anthropic's stream unchanged (journal 190).

The bridge uploads immutable encrypted Pi session entries separately from artifact checkpoints, so disposable workers do not lose acknowledged context. Existing Python code/images/jobs retain their original runtime selector. The new backend is independently selected for new tasks only; Pi artifacts are draft-only and do not inherit the Python squad's automatic merge authority.

## Evidence boundary

Synthetic tests exercise Pi's real tool execution, actual fixture checks, approval/state boundaries and host-adapter behavior. Linux CI exercises process privacy and detached descendant cleanup. A correct real-model task, production selection and independently accepted published changes require separate release/acceptance evidence; installing Pi alone does not establish quality or cost gains.

### Complete report documents

Reports have a versioned content identity and a shared 32,000-character document bound, separate from a 4,000-character status summary (questions: 2,000). Full accepted documents are retained; approval binds the exact complete plan. Long approved plans and reviewer findings are read with `read_document` in 4,000-code-unit pages, preserving Unicode boundaries and original offsets. Every required page must be read in each fresh attempt before edits/commands/final reports. Documents remain available after compaction. Host-supplied immutable evidence may contain up to 500,000 characters per document (at most four caller documents), matching the bridge’s existing patch bound. Evidence remains paged at 4,000 code units; model-written report bounds are unchanged. Definite invalid reports receive a bounded formatting correction and precise retained-draft failure feedback; explicit recovery continues reporting without repeating repository investigation. Unknown provider outcomes and uncertain writes are not replayed.

The Chief bridge uses Pi's catalogue metadata for the selected Claude model (context window and output limit), with the job's output allowance as the model's output limit. An artificial 40k model window previously caused native output clamping before final planning; using model metadata preserves the actual capacity.
