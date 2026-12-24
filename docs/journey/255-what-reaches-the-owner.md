# 255 — Does what Chief sends reach the owner whole, usable and remembered?

Work date(s): 2026-12-23. Written/revised: 2026-12-23.
Status: tested, not released. Three faults in what the owner receives in Telegram, found in a review of 9–23 December 2026. Designs: [views](../telegram-views.md), [gathering](../gathering.md), [scheduled routines](../scheduled-routines.md), [the shell](../shell.md).

> **Update, 24 December 2026 ([release closure](#release-closure--24-december-2026)):** released on 23 December (UTC) in `904defee` (PR 607). No owner conversation turn had happened on it by about 17:30 UTC on 23 December.

## User-visible problem and preceding iteration

1. **Long replies were cut.** A reply over 1,800 characters arrived as its first page with a "Show more" button ([journal 11](11-telegram-views.md)). Questions, recommendations and next steps sit at the end of a reply, so those were what was hidden.
2. **A website sign-in could not be done.** When a receipts collection needed the owner to sign in, Chief wrote a link in its reply. The page it opened said to open it from Telegram.
3. **Chief did not know what its own scripts had told the owner**, and announced as new something a script had already sent.

## Evidence

- **Measured (production records, 9–23 December 2026):**
  - 7 of 72 final replies lost their ending behind the button. It was tapped 0 times in the window, and views were tapped 3 times out of 41 opened ever.
  - One collection was stuck over 4 turns (`47c9c75a`, `a7480d43`, `50c768b4`, `404d0407`) with no file collected. All 4 recorded browser attempts were `login_needed`. The background pass `8eb7b963` sent the same kind of link again.
  - 0 of 27 messages sent by routine commands were in the conversation. Run `997acc70` announced a change a script had reported about 18 hours earlier.
- **Confirmed in code:**
  - `TelegramViews.deliver` opened an interactive view when the text did not fit 1,800 characters, and the view rendered 1,800 a page. Telegram's limit is 4,096 a message, and `formatTelegram` already splits at 3,500.
  - The handoff in `src/gathering/sessions.ts` returned a plain Mini App address. The page needs `initData`, which Telegram supplies only when it opens the page from a button. The one real button opened the collection, not the sign-in, and only for a turn attached to the collection's task: two of the four turns were not.
  - A command's output and `chief notify` are sent without a run, and the sender recorded a message in the conversation only when it had one.

## Diagnosis and alternatives

**Why the 1,800 cut existed.** Issue 26 and journal 11 saw several long messages in a row as the problem, and paged them to spare the phone a wall of text. That entry claimed no measured gain and left real use to be checked. Real use now shows that the owner does not open the rest, so the cut hides the answer instead of tidying it. A reply that is too long is a matter for how it is written, not for delivery.

- **Raise the page size.** Rejected: it moves the cut and keeps the fault.
- **Drop the views.** Not taken: records, sections and sources are additions to the reply, and buttons suit them.

**Sign-in: when to send the button.** Approval cards go out with the reply. This button is sent by the handoff itself. That works in a turn and in background work with no second path, does not use up the 30-minute window while other work continues, and makes the tool's "the button has been sent" true when it is said.

- **Point the existing collection button at the sign-in.** Rejected: it depends on the turn being attached to the task, and on a foreground reply.
- **Make the plain link work.** Rejected: it would mean weakening the `initData` check.

**What changed the judgement in [journal 227](227-a-command-tells-the-owner.md).** It left a `chief notify` message out of the conversation for two reasons: a routine's sent output was not there either, and adding a message to a run's history from outside its turn would break that history's order. The first is now measured to cause contradictions. The second is avoided: the message is added to the conversation, not to a run's history, and names no run. A turn commits only its own messages, so a script's message sent meanwhile simply comes before them.

## Implementation and review

- **Whole replies.** `src/telegram-views.ts` sends every part of the reply, with its numbers. Records, sections and sources open under the last message. New input can withhold a reply before its first message, and no longer between its messages. Views already open keep their paging. The instructions no longer say that long prose is paged.
- **Sign-in.** `sendBrowserSignIn` (`src/telegram.ts`) sends "Sign in to HOST" to the thread the collection was started in and records `telegram.sign_in_sent`. The tool result says the button was sent and carries no link. If the send cannot be confirmed, the result says so, and asking again sends a new one. While a sign-in waits, the "Open invoices" button is not sent beside it. The collection's own link in tool results is replaced by how the owner opens it (`/invoices`).
- **What Chief is told.** The `shell` and `routine_create` descriptions said Chief is not shown what a command sent. They now say it is recorded in the conversation, and that a background run does not read it.
- **What scripts sent.** `recordDelivered` (`src/delivery-routing.ts`) records a sent message with its source and time. A run's delivery is recorded under its run as before, and an unprompted one now carries the same label. If recording a script's message fails, that is logged and the script is not told that sending failed, since it would send again. The exchange index lists such a message on its own line.

No database, Compose or image change.

## Verification and outcome

Tested with the stand-in Telegram ([journal 236](236-a-stand-in-for-telegram.md)): a long reply arrives whole with its last line; a sign-in arrives as a `web_app` button from a turn and from a background pass, with no link in the tool's result, and "Open invoices" is not sent beside it; the next turn's model request holds what `chief notify` and a routine's command sent. Unit tests cover buttons under the last message, input arriving between messages, old views and the exchange index.

The first full check failed on one test in `scripts/gathering-boundaries.test.mjs`, which asks for a handoff and gave the browsers no sender. The test was corrected; that stage and the ones after it then passed.

The independent review of `a28380b4` asked for one change: correct the two tool descriptions in the same PR that makes them false. It also noted that an expired sign-in needs a newly opened browser, not another handoff, and that a timed-out send is unconfirmed, not failed. All three are corrected.

The review of the branch after it was rebased onto the secret store ([journal 244](244-a-secret-store-in-chiefs-home.md)) found one blocking fault. `chief notify` passed a command's text on as it came, so a script that read a secret could put its value in the conversation, and so in later turns' model input, search and recall. Before this change that text went only to Telegram. `src/tool-bridge.ts` now removes secret values and credential shapes, as the shell's results do, before the text is sent or recorded. `chief wake` had the same fault since journal 228: its text is saved with the task and read by the model. It has the same fix.

The other two recorded paths were checked:

- **A routine command's output** is already redacted, when the shell's result is made. The new self-test covers it.
- **A routine run's own reply** is written by the model. The self-tests find no secret value in any model input, so the model has none to repeat.

The self-test stores a synthetic secret and has a command notify, wake and print with it. The redacted text arrives and is recorded, and the value is in no table, Bot API call, log line or model input.

**Not measured:** any of this in production. The Mini App's sign-in view was not opened from a real phone.

### Release closure — 24 December 2026

- **Merge.** [PR 607](https://github.com/akhilvuputuri/chief-agent/pull/607) was merged as `904defee`. An ordinary release: no database or Compose change.
- **Review.** Independent review (a Claude Opus subagent that did not write the change, reading by SHA and running no tests) gave REQUEST CHANGES on `a28380b4` and on `1b6ec9d8` (both described above), then APPROVE on the merged head `449c9ae5`.
- **Release.** Run 51386795815 deployed `904defee`; it finished at 16:52 UTC on 23 December.
- **Host.** Reported by the operator session, which read the host after the release: the release identifier was `904defee`, the gateway was healthy, and there were no error-level log lines in the first minutes.
- **Not yet measured.** No owner conversation turn had happened on it by about 17:30 UTC on 23 December. So whole replies and the sign-in button have not been seen in production, and the sign-in view has not been opened from a real phone. Whether script messages now reach the conversation has not been queried. To check later: the first three points in [follow-up](#follow-up-and-next-iteration).
- **Known, not built** (from the review):
  - A key that a script writes into `~/.secrets` itself is not registered for redaction until the next turn or restart. Since PR 616 a `chief tool` call registers it too; `chief notify` and `chief wake` do not.
  - A send that fails partway through a long reply still leaves the whole reply marked as sent.
- **Closed separately.** The review also found that the arguments of a `chief tool` call were stored without redaction, which was so before this change. PR 616 fixed that ([journal 244](244-a-secret-store-in-chiefs-home.md)).

> **Update, 25 December 2026: first day in use.** Read by the operator session with read-only queries at about 16:10 UTC on 24 December, after a day with three owner turns (14:46 to 15:09 UTC). Measured: three answers, of 841, 1,215 and 1,674 characters, were each delivered as one message with no view buttons (n = 3). All three were under the old 1,800-character cut, so a reply that would have been cut before has not been seen yet. The sign-in button and the recording of script messages were not exercised. The points in [follow-up](#follow-up-and-next-iteration) remain.

## Follow-up and next iteration

- **Whole replies:** in `telegram.delivered`, `messages` equals `legacyChunks` plus canvas messages. Watch whether questions at the end of long replies get answers.
- **Sign-in:** a `telegram.sign_in_sent` event followed by a successful attempt for the same collection.
- **Scripts:** the share of sent run-less `routine_deliveries` whose text is in `conversation_messages` (0 of 27 before).
- **Limit of the third fix.** A background run does not read the conversation, so a run woken by a script or an email still does not know what another script sent. `997acc70` was such a run. This fix helps the owner's next turn, not that one.
- **Tables.** `formatTelegram` leaves a Markdown table as literal text, and the instructions say to avoid tables. The installed grammY has `sendRichMessage`, which supports them. Not built here.
