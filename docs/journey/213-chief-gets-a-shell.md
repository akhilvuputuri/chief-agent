# 213 — Why could Chief not run a command, and what does it take to let it?

Work date(s): 2026-11-30 to 2026-12-02. Written/revised: 2026-12-02.
Status: released 3 December 2026 (Singapore time) in `baa8f5e2` (PR 540); no real request has used it yet. Phase 1 of [the upgrade plan](../chief-computer-plan.md). Design: [the shell](../shell.md).

## User-visible problem and preceding iteration

On 30 November the owner asked to be told when a flight landed. Chief found two public endpoints that answered the question and could read them only by opening them in a browser tab during a live turn. Asked whether it could "use bash tools" on its own machine, it said, correctly, that it had no command-line tool at all.

The owner's direction that day: polling an endpoint with command-line tools is a basic ability of a personal agent; Chief owns the always-on machine it runs on and should be able to run anything there; coding boxes are extra compute, not an isolation layer.

How it came to have none (measured in the repository's history, 2 December):

- The first version ran the upstream Hermes runtime with its shell deliberately switched off. The stated reason was self-editing: the production container "is not a safe self-editing sandbox" ([Hermes handover](../history/hermes-handover.md), section 10).
- On 9 September that became a general rule in `AGENTS.md`: no runtime shell access without a specific request. The owned TypeScript runtime of 6 September was built without one.
- Every capability since was added as a purpose-built tool. [Journal 204](204-email-search-redesign.md) records that on 22 November "a model-operated shell workspace on an isolated box was designed and parked".

## Evidence

- **Measured (code at `0925c1e6`):** no operation runs a command or makes a plain HTTP request; `child_process` is used only by the coding and box runtimes and the browser container. The coordinator's instructions said "No shell".
- **Measured (production conversation, read-only, 30 November):** the exchange described above.
- **Reported (web research by reader agents, 2 December; four claims checked against the original pages):** Anthropic states the design principle of its agent SDK as giving the agent a computer; Vercel reported a faster and more reliable agent after replacing most of its tools with one that runs shell commands (five queries); OpenClaw and Hermes Agent both run a shell on the host by default.

## Diagnosis and alternatives

Nobody decided that Chief should be unable to call an API from a script. A rule about self-modification was never revisited as the product grew.

Where the command runs was the one real choice:

- **A separate container without secrets, behind an egress proxy.** Proposed first and rejected by the owner: it treats the machine as something to protect Chief from.
- **An EC2 box.** About 90 seconds to start and paid by the hour; unsuited to a quick command or a poll every few minutes.
- **The host itself, outside the container.** Would also let Chief restart or redeploy its own stack, which is self-deployment and stays barred.
- **The gateway container Chief already runs in.** Chosen by the owner on 2 December. No new service and no extra memory.

Persistence was considered and left out of this step, at the owner's suggestion: the flight request needed a machine, not a disk, and schedules already live in Postgres.

## Implementation and review

- `src/shell-tool.ts`: `bash -c` in its own process group; output streamed to files with the start and end kept for the result; timeout and cancel kill the group; the result returns when the command itself exits.
- **Secrets.** The child's environment omits every secret-named variable and `DATABASE_URL`; returned text has the host's secret values and credential shapes removed. [The design note](../shell.md) says plainly what this does not prevent.
- **Wiring.** `shell` is a core tool (`src/tool-domains.ts`), offered when bash starts (`src/main.ts`, `src/runtime.ts`), listed with the reads so it is outside the uncertain-write lock (`src/execution.ts`), never retried by the host (`src/custom-agent.ts`) and never granted to a plugin agent (`src/plugins.ts`).
- **Image.** `Dockerfile` installs `curl`, `jq`, `git`, `python3` with `pip` and `venv`, `ripgrep`, `unzip` and CA certificates. No Compose change: the container stays read-only and non-root, and the scratch home is under the existing memory-backed `/tmp`.
- **Instructions.** "No shell" is removed from the coordinator's instructions; the tool description carries the facts and the two rules (do not send the machine's files or environment anywhere; do not use the shell to get round an approval card or a read-only rule).
- **Rules.** `AGENTS.md` records the owner-approved exception; `docs/security.md` and `HANDOVER.md` have dated notes.

Tests: `tests/shell-tool.test.ts` (eleven tests; see the design note).

A boundary test was changed on purpose. `tests/core.test.ts` had asserted since the first version that a request with `operation: "shell"` fails schema validation. It now asserts that the shell operation is accepted with its strict schema, that an identity field on it is rejected, and that operations the host does not define (`exec`, `eval`, `run_command`, `sudo`) are rejected.

Review (2 December, Claude Opus 5.5, head `789af967`): changes requested, with two blocking findings. Both were real.

- **Blocking: a command's output could end the gateway.** The output files had no error listener. A write that failed, or data arriving after a file was ended, would have raised an unhandled stream error, and `src/process-guard.ts` exits the process on one. And every byte was saved to the scratch home, which is memory in production: a download printed to stdout would have filled half the host's RAM first. Now the capture records a write failure and never throws, stops writing once closed, and saves at most 20 MiB of each stream.
- **Blocking: the notes promised what the mount does not allow.** Measured on the host: the gateway's `/tmp` is `noexec`, 954 MB. A script cannot be run as `./file`, a downloaded binary does not run, and a Python package with compiled parts does not import from there. The design note and the tool description now say so. The mount itself changes with Phase 3, which needs a Compose change.
- **Should-fix, taken:** files are closed and removed on a failed start; a binary output is saved byte for byte and counted in bytes; one command may ask for at most 600 seconds, and the description says the time counts against the turn's allocation.
- **Nits taken:** `bash -c`, because a login shell runs Debian's `/etc/profile`, which replaces `PATH`; secret names match in any letter case.
- **Noted, not changed:** a secret that falls across the cut between the shown start and end of an output is only partly removed from the shown text; the design note says so.

Second round (head `d0822920`): changes requested again, for one new defect in the first fix. To stop a background process's later output reaching the files, the fix closed the command's output pipes once it had exited. Closing the read end kills a background job with SIGPIPE the next time it prints, and the tool's own timeout notice advises starting long work in the background. The pipes are now kept open and drained, with the output discarded; the test for a background process now checks that the job is still alive and finishes after the call, and it fails with the pipe-closing code. Also from that round: saved output files are removed after an hour, since they occupy memory.

The corrected head was reviewed again; see the release closure.

## Verification and outcome

- **Tested:** see the release closure once recorded.
- **Measured (host, read-only, 2 December):** in the production gateway container bash is at `/usr/bin/bash`, the user is `node`, and `/tmp` is a 954 MB tmpfs mounted `noexec`.
- **Not measured:** the tool itself in the production container (the installed tools arrive with this release); a real Telegram turn that answers from a public endpoint; memory used by a large download into the memory-backed scratch directory on the 2 GB host.
- **Known limits of this step:** nothing in the scratch home survives a release, it is memory, and files there cannot be executed (see the design note); a scheduled check is still a routine (a full model turn, hourly at most, always replying) until Phase 2.

### Release closure — 2026-12-03

[PR 540](https://github.com/akhilvuputuri/chief-agent/pull/540) merged as `baa8f5e2`. An independent review (Claude Opus 5.5) requested changes on heads `789af967` and `d0822920` and approved head `17e19262`, with two notes it did not ask to be fixed. One of them, an error listener on the command's output pipes, was added in the next change ([journal 214](214-quiet-frequent-scheduled-runs.md)). All 12 PR checks passed on `17e19262`. On main, `checks` run 46921227041 and `release` run 46922567878 succeeded.

Measured on the host over SSH, just after the release:

- `RELEASE_SHA` is `baa8f5e2`, the gateway is healthy and logged no warning or error in its first minutes.
- In the gateway container: curl 7.88.1, jq 1.6, Python 3.11.2, git 2.39.5 and ripgrep 13.0.0 run as user `node`.
- `/tmp` is still mounted `noexec`, as the design note says.

Not measured: the `shell` tool called by the model in production. No owner message arrived in that window, and the tool was not exercised by hand on the host.

## Follow-up and next iteration

- After release: run `bash -lc 'curl --version; jq --version; python3 --version'` through the tool in production and one real request end to end.
- Phase 2: silent runs, intervals under an hour and scheduled commands with no model turn.
- Phase 3: a persistent home directory.
