# 265 — When the browser is killed, does Chief know?

Work date: 2026-12-25. Written: 2026-12-25.
Status: tested, not released. The gateway half ships with an ordinary release; the browser half is live only after the browser image is refreshed on the host.

## User-visible problem

On 24 December 2026, in one owner turn, Chief's own `browser` tool ([journal 204](204-email-search-redesign.md)) lost its browser and Chief was never told. It made six failing calls, one of them 30 seconds long, and answered without the pages. The limits involved were set in [journal 148](148-public-browser-agent.md).

## Evidence

**Measured (production, 24 December, one turn, times in UTC):**

| Time                 | Event                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 14:48:33             | `open` succeeds after 10 s                                                                                              |
| 14:48:50             | Kernel log: the public browser container reaches its 640 MiB limit and a process in it is killed                        |
| 14:48:50 to 14:49:07 | Two `read` calls and a `wait` "succeed", on a page of 20 characters                                                     |
| 14:49:08             | `open` fails after 30.2 s: `BROWSER_REFUSED`, "Failed to read: Resource temporarily unavailable", "take a new snapshot" |
| 14:49:38             | `wait` fails after 9.1 s: "The browser did not answer; inspect the page before repeating"                               |
| 14:49:47.9 to 48.1   | Four calls fail in about 30 ms each with the same text                                                                  |
| 14:49:48             | The container restarts (restart count 1) and stays healthy                                                              |

**Measured (Mac, Chromium for Testing, headless, synthetic local pages, 25 December):**

- Chromium reports a killed page process on its debug port (`Target.targetCrashed`) within about 20 ms. A script evaluated in that page got no answer for the 3 seconds the test waited.
- Three pages of 150 MB each, opened one after another in one tab: the page's process grew from 91 to 241 to 389 MiB. With `--disable-back-forward-cache` it stayed at 244 to 245 MiB.
- Through the changed engine with a real Chromium and a stand-in for `agent-browser`: a command whose page was killed ended about 0.2 s after the kill, and one whose Chromium was killed within 0.1 s.
- A real local server: a refused connection, an unknown host name, a connection cut mid-call and one cut mid-reply are each classified correctly. `ready` returned 1.3 s after being asked, for a server started 1.2 s in.

## Diagnosis

There were two different states, and neither was told apart from a page that does not respond.

1. **The page's process died; the service was alive.** The service launches Chromium but never watched it. `agent-browser` keeps waiting for a dead page until its own 30-second read timeout, which is the 30.2 s. The connection between the gateway and the service was healthy throughout, so watching that connection could not have shortened it.
2. **The service was gone.** `BrowserRpc` let `fetch failed` through, and both callers turned every such error into "did not answer; inspect the page". A refused connection, which proves nothing was sent, looked the same as a reply that was lost.

A third fault sat behind them: a command such as `read` in a session with no browser started a new, blank one and succeeded on it. After a restart, or after a session's 3 idle or 10 total minutes, Chief would have read a blank page as if it were its own.

**Hypothesis, not established:** why the container restarted 58 seconds after the kill. The service has one deliberate exit: when it cannot prove a session's processes are gone. It exits silently, so nothing records whether that happened here. It now logs a line. Which process the kernel killed, and why the page then had 20 characters, is also unknown.

## Change

- **The service watches Chromium** (`src/public-browser/engine.ts`): one connection to the debug port reports a dead page or a dead Chromium. The running command ends at once, the session is destroyed and the reply says it was stopped. It also reads the container's own count of memory kills, so memory is named as the cause only when the container recorded such a kill during the session. A kill that spares the page adds one warning to the next result.
- **No page means no page.** A command that needs a page is refused when the session has none.
- **The gateway words it** (`src/public-browser/client.ts`): a new code, `BROWSER_STOPPED`, says what happened, whether the command may have run, that open pages are gone, and what works next. `BROWSER_REFUSED` and the "did not answer" message are unchanged for real page failures and timeouts.
- **A call that finds the service down waits for it**, by asking the address the container's health check asks, for up to 30 seconds. Then `open` (and `file_merge`) runs, with a warning that the browser was restarted; anything else says its page is gone. This is not a retry: it happens only when no connection was made. A command that may have reached the browser is never sent again.
- **The signed-in gathering browser** shares `BrowserRpc`, so it gets a truthful message instead of `fetch failed`. Its error code stays `TOOL_FAILED`, because that code is what records an uncertain write. It does not wait, and its sessions and sign-in are untouched.
- **Pages already left are no longer kept in memory** (`--disable-back-forward-cache`). `back` now loads the page again.

**Alternatives not taken.** A shorter timeout would hide the hang and could cut off slow pages. Retrying the failed `open` would repeat a command that may have run. Watching only the memory-kill count would report kills that did no harm to the page.

## Left to the owner

One tab and one browser per run was already the rule, and sessions already close after a turn. The ordinary baseline is high: earlier probes on this host peaked at 538 and 551 MiB of the 640 (journal 148), so one heavy page can pass the limit alone. What could lower or absorb that, none of it done:

| Option                                                            | Cost                                                                                                                   |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Raise the 640 MiB limit                                           | The host has 1.9 GB; the limit protects the gateway and Postgres. Needs a Compose rollout                              |
| Block images and media on web pages                               | Screenshots, prints and image-only pages lose content                                                                  |
| Turn off site isolation, so a page and its frames share a process | Weakens the separation between sites in a browser built to run hostile pages. Not recommended                          |
| Stop Chromium's built-in extensions from starting                 | On the Mac this removed two processes of about 75 MiB each, partly shared memory. Not measured on the image's Chromium |
| Shrink the 32 MiB disk cache, which is in memory here             | Repeat loads fetch more                                                                                                |

## Verification

**Tested** with stand-ins: a page that dies mid-command and between commands, a kill that spares the page, a refused and a cut connection, a call that waits and then opens, a service that does not return, and a command that may have run and is sent once. The existing page-failure tests pass unchanged. Engine tests that began a session with another command now open a page first, because that is now required. The container probe now kills a page's process and expects the report. It has not been run on the real image yet: Docker was not available here, so CI is its first run.

**After release**, both halves are needed: the ordinary release for the gateway, then `scripts/refresh-public-browser.py` on the host. Until the refresh, a dead page still costs 30 seconds and a restarted browser can still return a blank page. Then, when the kernel log shows a memory kill in the browser container:

- `runtime_calls` for `browser` and `public_browser` at that time should hold `BROWSER_STOPPED`, naming memory, and no 30-second `open`.
- There should be no run of failures milliseconds apart.
- If the container restarts, its log should say whether a failed cleanup was the reason.

**Not measured:** whether production pages use less memory, how often kills happen, and how Chief acts on the new message.
