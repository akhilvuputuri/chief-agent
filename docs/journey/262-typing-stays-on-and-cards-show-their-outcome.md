# 262 — How does the owner know Chief is working, and what a tap did?

Work date(s): 2026-12-24. Written/revised: 2026-12-24.
Status: tested, not released. Nothing here has been seen on a real phone.

> **Update, 25 December 2026 ([release closure](#release-closure--25-december-2026)):** released on 24 December (UTC) in `373dda24` (PR 622). Still not seen on a real phone.

## User-visible problem and preceding iteration

Two gaps in the Telegram chat:

- "typing…" appeared once at the start of a turn and went out after about five seconds. A longer turn then looked dead until its first message.
- After a tap on a calendar card, the card kept its question ("Create calendar event? … Approve these exact details within 15 minutes") without its buttons, and the confirmation said only "Calendar event created."

This is the first slice of [PR 579](https://github.com/akhilvuputuri/chief-agent/pull/579), which holds many Telegram features the owner approved on 7 December 2026. That PR was never merged, and `main` has since rewritten the conversation loop, reply delivery and history. It is being brought back in small parts, the ones that answer a measured problem first. Its own entry is numbered 237 on its branch; the 237 on `main` is a different entry.

## Evidence

- **Measured** (production database, review of 9–23 December 2026, 72 conversation turns): the owner waited a median of 12 s, and 20 s at the 90th percentile, before anything appeared. In 15 of the 72 turns there was a silence of more than 30 s.
- **Measured** (same window): one follow-up message after an approved calendar card that a clear outcome could have made unnecessary.
- **Code-confirmed at `802fa0e2`:** `src/telegram.ts` called `sendChatAction` once and awaited it before the turn. The calendar handler only removed the card's buttons. That call was not caught, so a refused edit after a successful creation would also have sent "This calendar approval is unavailable…".
- **Reported** (Telegram's Bot API documentation): a chat action lasts five seconds or less, or until the bot's next message arrives.

## Diagnosis and alternatives

- **Typing** has to be renewed for as long as the turn runs. This does not make a turn faster; it only shows that one is running.
- **Asking the assistant which run is live before each pulse** was not needed. The Telegram handler already knows when its turn ends, when `/cancel` arrives and when a newer message starts.
- **The card** already has everything it needs in its approval row, so the outcome is read from there and not from the tap.
- PR 579 left one greyed button ("✓ Approved 14:02") under the unchanged question. Replacing the question itself says the same without an unproven button type.

## Implementation and review

- **Typing** ([src/telegram-presence.ts](../../src/telegram-presence.ts), from PR 579's `keepTyping`): sent at once and then every four seconds, in the topic the message was written in. It stops when the turn ends for any reason: an answer, a pause or a failure. The reply is sent right after that. `/cancel` stops it immediately, even while a step already under way finishes ([journal 252](252-one-effort-reads-together-steps-finish.md)). A newer message in the same topic takes it over, so there is never more than one. No turn waits for it or sees its errors.
- **One difference from PR 579:** there, the first error of any kind ended the indicator. Here a refusal by Telegram ends it, and a network failure is tried again at the next pulse.
- **The card** ([src/calendar-actions.ts](../../src/calendar-actions.ts) `calendarCardState`, [src/telegram.ts](../../src/telegram.ts) `settleCalendarCard`): after a tap, the question is replaced by the outcome above the same event details. The outcomes are created, declined, expired, withdrawn, not created, later deleted, or not confirmed yet. A final outcome removes the buttons. An unconfirmed one leaves **Check status** on the card, and that check settles the card.
- **A card Chief withdrew** is now shown the same way, whether the owner taps it first or not.
- **Independent review** of the first version found that an unconfirmed approval could lose its only **Check status** button: the card's buttons went even when the status lookup or the following message failed. The card now keeps that button until the outcome is final.
- **The message after a tap** names the event and when it is. A tap on an expired card says that it expired.
- **The approval boundary is unchanged:** `CalendarActions.decide`, its claim, expiry, idempotency and reconciliation were not edited. The card is display only, and a failed edit is logged.

Left out of this slice on purpose: reactions on the owner's message (whether Telegram shows them in a private chat is unverified), coloured buttons, live typing of the answer, the Stop button, the single edited progress message, notification tiers and quiet hours, answer choices, inbound media, the command menu, the status line, `/btw` and job topics.

Also left as they were: the other cards (library, watches, IBKR disconnect, coding Start, Merge and question). Each has its own handler and wording, so it is not the same few lines. A calendar card that nobody taps still keeps its question after it expires. Typing for background work the owner asked for (`src/main.ts`) already renewed itself, and routines and woken commands still show none.

## Verification and outcome

Tested with a scripted model and the stand-in Telegram:

- typing is renewed across three intervals in the reply's topic and stops after the reply, a failure and `/cancel`;
- a newer message leaves one indicator, not two;
- a refused chat action does not change the reply;
- an approved, a declined and an expired card each show their outcome without buttons, the message names the event, and taps from a stale copy of the card create nothing and change nothing on the card;
- an unconfirmed creation keeps **Check status** on the card, also when the lookup or the message about it fails, and a later check settles the card;
- a creation interrupted by a restart, whose lookup then fails, does the same;
- a card Telegram will not edit does not turn a success into an error message.

The interval runs on the test clock. The stand-in does not know how a Telegram app displays any of this.

**Not measured:** whether the owner finds the wait better. The wait itself is unchanged, apart from no longer awaiting the first typing call.

### Release closure — 25 December 2026

- **Merge.** [PR 622](https://github.com/akhilvuputuri/chief-agent/pull/622) was merged as `373dda24`. An ordinary release: no database or Compose change.
- **Review.** Independent review (a Claude Opus subagent that did not write the change, reading by SHA and running no tests) gave REQUEST CHANGES on an earlier head: a card whose outcome was not known yet could lose its only **Check status** button (described above), and one sentence of this entry did not belong in a public file. It then gave APPROVE on the merged head `92b9e754`, with no blocking finding.
- **Release.** Run 51624137558 deployed `373dda24`; it finished at 16:25 UTC on 24 December.
- **Host.** Reported by the operator session, which read the host shortly after the release finished: the release identifier was `373dda24`, the gateway was healthy, and there were no error-level log lines in the first minute.
- **Not yet seen or measured.** Nothing here has been seen on a real phone: neither how Telegram shows the typing indicator nor the edited cards. To check later: the two points for the owner in [follow-up](#follow-up-and-next-iteration), and that `calendar.card_settle_failed` and `calendar.card_read_failed` lines are rare.
- **Known, not built** (from the review and the builder):
  - A slow attachment in one topic, overtaken by a message in another, may briefly show typing in the wrong topic.
  - Library, watch, IBKR and coding cards do not show their outcome the way calendar cards now do.

## Follow-up and next iteration

For the owner to look at on the phone:

1. A turn longer than ten seconds shows "typing…" throughout, in the topic of the message.
2. An approved and a declined calendar card each show their outcome.

In production afterwards: `calendar.card_settle_failed` lines should be rare. Later slices of PR 579 follow separately.
