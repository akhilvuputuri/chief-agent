# Develop and ship from a new machine

The repository, tests and GitHub release pipeline are shared across local agents, Codex cloud and Claude cloud. A fresh checkout does not inherit any prior chat, login or local .env.

## First checkout

Install Git, Node 22 and GitHub CLI. Authenticate GitHub using your own authorized identity (`gh auth login`); do not share a token in chat or source. Then:

```sh
gh repo clone akhilvuputuri/chief-agent
cd chief-agent
git fetch origin
node tools/install-kite.mjs   # installs the pinned kite into ~/.local/bin after a checksum check
kite ci
kite run doctor:cloud
kite run check
kite run build
kite run format:check
```

Chief uses [kite](https://github.com/akhilvuputuri/kite) instead of npm: it installs, resolves and runs scripts with npm-identical results, and npm is not used anywhere in the project. `tools/kite.json` pins the release and its SHA-256 per platform; `tools/install-kite.mjs` needs only Node. Make sure `~/.local/bin` is on `PATH`. Add or upgrade dependencies with `kite install <pkg>@<range>` and `kite update <pkg>`.

Read AGENTS.md and docs/current-work.md. The historical local folder may be named hermes-companion; that name is not a required path. Most checks use PGlite and mocked providers, so neither Docker nor .env is needed for them. Docker is needed for running the full local stack.

Create a feature branch from current main for new work. For unfinished memory work, use its documented checkpoint branch instead and inspect differences before incorporating main. Avoid multiple agents editing the same checkout; use independent clones/worktrees and bounded PRs. Avoid competing edits to migrations or deploy workflows.

## Refresh before each task

Follow the a-stack `preflight` skill (CORE rule 1). This applies to research and planning as well as implementation. Read these from the freshly fetched ref, not from the checkout:

```sh
git fetch origin
git rev-parse origin/main
git show origin/main:AGENTS.md
git show origin/main:docs/current-work.md
git show origin/main:HANDOVER.md
git show origin/main:docs/portable-development.md
git show origin/main:docs/cloud-development.md
```

In Chief, deployment is established by an exact successful release receipt (`kite run release:status -- SHA`) and production diagnostics, not by main. For deliberately resumed checkpoint work, compare its behavior with current main and label the difference.

## Credentials and optional local integration tests

For actually running a separate development bot, copy .env.example to .env and set `chmod 600 .env`. Fill only credentials needed for that test environment. .env and .env.* are ignored except the placeholder .env.example. Keep .env out of artifacts, screenshots, command output, Docker build context and Git. Do not assume ignoring a file removes previously tracked secrets.

Use a distinct test Telegram bot, test database and test Google data. Starting a second poller with the production token can disrupt the live assistant. Check provider pricing before paid smoke tests; those are not part of routine CI.

Production credentials stay on the production host (AWS Lightsail) in /opt/hermes-companion/.env. Deploy authentication stays in GitHub Actions secrets. Ordinary development and deployment need neither set copied locally. No credentials have been moved by these documentation changes.

## Develop, merge, verify

Follow the a-stack `independent-review` and `ship` skills with the AGENTS.md bindings. Chief's release path, specifically:

- The release workflow rechecks the exact current-main SHA, builds on the production host, waits for idle runtime work, and checks health. A successful release prints the deployed SHA and a healthy status.
- If the release fails because of active work, retry when the runtime is idle. Do not cancel user work.
- If a newer main superseded it, verify the newer release instead.
- For database or Compose changes, follow a reviewed operator migration procedure. Do not bypass the guard.
- For shipped milestones, follow releases.md for tags and notes.

Any machine or cloud task with the private log-reader identity can read sanitized production logs with `kite run logs:cloudwatch` ([lightsail.md](lightsail.md#reading-logs)). The bounded production-diagnostics workflow runs only while the repository is private. Full private trace inspection is still unfinished. Run doctor:cloud in the actual environment; a local success does not prove another agent has permission.

## Remaining operator-only work

Database/Compose migration, account consent, production secret rotation, server repair and installing a changed root-owned release command are not automated by ordinary merge. Consult cloud-development.md. Extending remote operations requires an explicit, reviewed capability; do not give all coding tasks unrestricted SSH just to remove those limits.

## Test databases and parallel tests

Test files run one at a time by default (`kite run test:ts`; set `TEST_SHARD=1/4` to run one shard, as CI does). A serial run loads them all into one process, which is about a third faster, and runs any file that fails or does not report again in a process of its own before deciding; set `TEST_ISOLATION=process` for a process per file throughout ([journal 159](journey/159-shared-process-test-runs.md)). A file that fails only in the shared process is named in the output: it depends on, or disturbs, another file's state. In the shared process a hook at the top of a test file runs around every file's tests, so set and restore shared state inside the test. CI sets `TEST_CONCURRENCY=4`, and you can too. Coding boxes stay serial, because a test process once crashed with SIGSEGV while files ran in parallel, and the cause is still unknown ([journal 123](journey/123-faster-checks.md), [journal 141](journey/141-parallel-test-files.md)). Create test databases with `migratedPGlite()` from `tests/helpers/pglite.ts`, or `migratedPGlite([...])` for a partial schema, rather than `new PGlite()` plus a migration loop: it restores each database from a snapshot made once per test process. Close a database registered in a hook with `closeAfter(t, pg)`, not `t.after(() => pg.close())`, which keeps the closed database's memory reachable for the rest of the file. See [journal 123](journey/123-faster-checks.md). Always close a test database, with `await pg.close()` or `closeAfter(t, pg)`: a closed one is emptied and handed to the next test, which is several times cheaper than restoring the snapshot, and one that is never closed is never reused. A database whose schema a test changed, or that gained a role or a large object, is discarded instead. Set `TEST_DB_REUSE=0` to restore the snapshot for every call ([journal 158](journey/158-reused-test-databases.md)).

> **Update, 16 November 2026 ([journal 197](journey/197-one-test-file.md)):** to run some test files alone, name them: `kite test tests/links.test.ts` builds and runs only those files. `kite run check` already includes every test, so there is no need to run `kite test` after it.
>
> **Update, 16 November 2026 ([journal 201](journey/201-test-workers.md)):** a serial run of every file now uses several shared processes at once, one per CPU up to four. Set `TEST_WORKERS=1` for the single shared process. Each group of files prints its report when it ends, and the last line says whether every group passed. This replaces "Coding boxes stay serial" above: a box now runs several test processes at once, and a group that crashes runs its own files again one process each.
>
> **Update, 22 November 2026 ([journal 206](journey/206-reused-database-planned-differently.md)):** PGlite runs Postgres with sequential scans off, so an unordered `SELECT` returns heap order or index order depending on the plan. A reused database is now planned as a fresh one, so the order is the same either way, but a test that needs an order should still ask for it with `ORDER BY`. A database a test has run `ANALYZE` in is not reused.

## Python coding-worker checks

Repository navigation checks require Git and ripgrep (`rg`) on the development machine. Install ripgrep with the platform package manager (`brew install ripgrep` on macOS or `sudo apt-get install ripgrep` on Ubuntu). CI/manual-check workflows declare this dependency; the trusted worker image already contains it.

Chief's control service remains Node 22/TypeScript. Coding execution is a Python 3.12+ package in `coding_runtime/`; combined `kite run check` also verifies it. Create/activate a development virtual environment and install `coding_runtime/requirements-dev.txt` with `python -m pip install --require-hashes -r coding_runtime/requirements-dev.txt` before running those checks. Do not install production credentials. See [package development](../coding_runtime/README.md). CI and manual releases install the same locked dependencies; automatic releases use the passing exact-main CI result.

> **Update, 8 December 2026 ([journal 236](journey/236-a-stand-in-for-telegram.md)):** `TELEGRAM_API_ROOT` sets the Bot API's address, for a stand-in Telegram on the same machine (`evals/replay/fake-telegram.ts`). Leave it unset to talk to Telegram. `compose.yaml` does not pass it, so the production gateway cannot receive it.
