# Calendar queries and confirmed event creation

## User flow

Ask about upcoming events as before. For creation, describe the event, date, start and end time. The agent asks for missing details and saves a draft. Telegram shows an authoritative preview with **Approve event** and **Decline**. Only that button can authorize creation; natural-language assent and `/approve UUID` cannot approve Calendar writes. Approval expires after 15 minutes. Changing details requires a new draft and fresh approval.

Scope: non-recurring events of any length on the connected owner's primary calendar. A timed event carries date-times with explicit UTC offsets; an all-day event (`allDay: true`) carries `YYYY-MM-DD` dates, with `end` as its last day (sent to Google as the exclusive next day). Previews show Singapore time, or the day range and count for an all-day event. The seven-day limit was removed on 30 September 2026 at the owner's request ([journal 45](journey/45-calendar-draft-duration-uncertain.md)). No guests, invitations, editing or deletion. Gmail remains read-only. Ordinary model replies stay natural; the structured card is the transaction approval preview, not a general response template.

> **Update, 24 December 2026 ([journal 262](journey/262-typing-stays-on-and-cards-show-their-outcome.md)):** after a tap, the card itself shows the outcome (created, declined, expired, not created or not confirmed yet) in place of its question, and the message that follows names the event and when it is. A final outcome removes the buttons. While the outcome is not confirmed, the card carries **Check status**, which then settles the card itself; the message carries that button only if Telegram would not edit the card. This is display only: the claim, expiry, idempotency and reconciliation below are unchanged. A card nobody taps is not updated when it expires.

## Execution and recovery

`calendar_draft` is a validated model tool. `CalendarActions` stores the exact payload in Postgres; the authenticated Telegram callback consumes an unexpired, owner-scoped approval atomically. The model has no creation or approval tool. Calendar credentials are checked against the configured owner and Google account before access.

> **Update, 23 December 2026 ([journal 251](journey/251-what-chief-is-told-about-its-tools.md)):** Chief calls `calendar_draft`, `calendar_list` and `calendar_revoke` itself, with no calendar agent in between. The approval card, its buttons and the 15-minute expiry are unchanged. The tool's description now says that an all-day event's `end` is its last day; before, only an error message did.

The Google event ID is derived from the random approval UUID. The application makes one creation attempt per approval. A timeout or interrupted write stays uncertain; clicking **Check status** performs a GET for that identity, never another POST. A successful result persists its event ID/link and execution event. Restarted processes can reconcile from that record. Uncertain writes prevent additional drafts until resolved. Absence immediately after a network interruption is not proof that no write happened, so a 404 keeps the approval uncertain until 5 minutes after the approval's expiry. The approval is claimed only before expiry, and its insert is sent only within 60 seconds of when that claim was issued, however late the claim's response arrives (otherwise it is recorded as `not_sent`). Every write after the claim only moves an unresolved approval forward, so a late callback can never reopen or overwrite a settled outcome. The insert then times out after 20 seconds, so from then on a 404 for the deterministic ID settles it as `failed` with `failure.code` `not_found` and a `calendar.reconciled` event. **Check status** and the next `calendar_draft` both perform this read-only settlement, so no operator step is needed. An event the owner deleted in Google (status `cancelled`) settles as `deleted` and is never recreated ([journal 43](journey/43-calendar-stuck-uncertain.md)). Never reset the approval to pending to retry it. A failure before the insert request is sent (token refresh, account check or local validation) is a definite non-creation: the approval is recorded as `failed` with `failure.code` `authorization` (reconnect Calendar), `configuration` (fix the server's Google OAuth client settings) or `not_sent`, the owner is told which applies, and later drafts are not blocked. The approval is still never retried.

If an earlier approval is still unresolved, `calendar_draft` first settles it as above. If it remains uncertain (still inside the window, or the check failed), or its event is found and recorded as created, the tool returns a validation result saying that no new draft was saved. The agent relays that guidance; it must not treat this pre-draft block as a failed Calendar write or suggest a nonexistent in-app connection screen. It should call `calendar_draft` on a retry request rather than refusing from earlier chat. Settlement never issues another insert for the approval.

Draft receipts prove only that a draft was saved. Recent Calendar approval outcomes are included in runtime context so the model can distinguish pending, denied and created events. A successful callback resumes only its linked task, subject to remaining execution budget. The existing query tool can check actual calendar state.

> **Update, 3 December 2026 ([journal 217](journey/217-cards-and-jobs-as-they-are.md)):** until now the per-turn `calendarApprovals` listed only cards that were pending and unexpired, so an approved, denied or expired card dropped out of Chief's view. It now lists the last day's cards (up to five, newest first, `recentCalendarApprovals` in `src/calendar-actions.ts`) with their status (`pending`, `approved`, `denied`, or `expired` for a pending card past its expiry), `expires_at`, `execution` and result. The `calendar_draft` result also carries `expiresAt`, so the reply can give the deadline. The 15-minute lifetime is unchanged.

### Troubleshooting a missing event

Use the [shared incident runbook](troubleshooting.md#calendar-event-incident) to determine whether the request reached `calendar_draft`, whether its preview was delivered, whether the owner clicked the exact button, and whether `calendar.created` plus a receipt exist. Do not assume a successful `calendar_list` proves the write-capable credential or Google scope was installed. The repo records the consent procedure but does not assert the current production token's scope or validity.

In current source, `CalendarActions.decide` records a definite pre-send failure as `failed` with a bounded `failure.code` (`authorization`, `configuration`, or `not_sent`) and a `calendar.not_sent` event. Only an error after the insert attempt may have reached Google stays `uncertain`; a `calendar.uncertain` event records a bounded cause (`http` with the Google HTTP status, `timeout` or `error`); it must be reconciled by the deterministic event ID, never retried as another POST. The bounded production diagnostics aggregate operations and cannot identify one approval's state or error. [Issue #28](https://github.com/akhilvuputuri/chief-agent/issues/28) tracks shared private trace inspection without exposing credentials, event details, or a second write path. Check the exact deployed SHA before assuming production has this classification.

## OAuth

The one-time `scripts/connect-calendar.mjs CLIENT_JSON OUTPUT_JSON EMAIL` helper requests `openid`, userinfo email and `calendar.events.owned`, checks the exact returned scopes/account, and writes a new file with mode 0600. Use a fresh private output path. This Google scope is broader than the app's exposed operations: Google permits event management on owned calendars, while our dispatcher permits only queries and approved creation. Do not change the separate Gmail token or scopes.

After the owner completes Google consent, securely replace only `CALENDAR_REFRESH_TOKEN` in the server environment. Do not print tokens, put them in Actions logs or attach them to cloud tasks. Read-only tokens still support queries but cannot create events. Production creation is not considered enabled until the new token is installed and verified.

Official API reference: https://developers.google.com/workspace/calendar/api/v3/reference/events/insert

## Reviewed additive rollout

This release changes the approvals operation constraint and Compose migration list. It therefore requires the existing operator path, not an exception to the automated database guard.

1. Pass regression tests, build and formatting; review the patch. Check there is no active runtime work.
2. Apply only `db/009_calendar_approval.sql` to the existing database with ON_ERROR_STOP. It broadens the operation constraint, preserves all rows and is safe with the old application.
3. Install the reviewed `db/003_skills.sql`, `db/009_calendar_approval.sql` and `compose.yaml` as the release baseline on the server. Migration 003 is updated because Compose reruns it: its earlier narrow constraint would reject new Calendar approval rows on future startups. Do not run deferred migration 007 or historical reset scripts.
4. Install the newly consented Calendar token securely. Merge the passing release and observe the automatic release health result. If code is deployed before consent, explicitly report that writes are not yet enabled.
5. Check Calendar listing with the connected account. For the first real creation, the owner sends a request and clicks its Telegram approval; do not create a test event without that click.

Rollback is application-only to the prior image. Keep the additive constraint broad; do not delete approvals or attempt to narrow it after Calendar records exist. Record the deployed SHA and consent/live-test status separately.

## Development record

9 September 2026: reused existing Calendar reads, approvals, authenticated Telegram gateway and Postgres. Added a dedicated draft service and exclusive callback creation boundary, deterministic event identity and read-only reconciliation. Tests cover invalid fields, ownership, denial/expiry, generic approval rejection, duplicate callbacks, restart recovery, no invitations, and migration reruns. No framework migration or new infrastructure was introduced.
