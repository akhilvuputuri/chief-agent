# Topics in the private chat

Main is the default input surface. News and Markets are outbound feeds; Coding holds coding-job progress. All unprompted background answers and responsibility findings go to Main; a follow-up typed in a feed is still answered there. Chief keeps one shared conversation and memory. Topic routing is deterministic host code, not a model classifier or instruction pack. See [issue 137](https://github.com/akhilvuputuri/chief-agent/issues/137) and [journal 53](journey/53-feed-destinations.md).

Telegram's **All** view is the client's combined message history. The bot cannot filter that view or rename it into an exclusive conversation. **Main** is therefore a real topic alongside News, Coding and Markets. Use Main for ordinary conversation. Existing historical root messages remain in All; no history is deleted or copied.

Root/All input is persisted first as pending intake, then normalized to Main before execution. Main lookup/creation cannot make a later feed input overtake it; follow-ups sent in Main or from All share the same checkpoint and delivery boundary. A scoped API transport defaults unthreaded sends for allowed private-chat owners to Main, covering legacy queued notices, reminders, approval cards, voice and document sends. Explicit feed/other-thread sends keep their destination. Other chat IDs and non-send API calls are untouched. Main itself gets no slow-reply pointer about itself. The default transport checks the caller's guard after topic lookup. A definite missing-topic error repairs the destination for a later caller. A definite closed/unusable Main rejection may retry the root only after rechecking that guard. Intentional root fallback is marked so the default router cannot add Main again. Unknown outcomes are never retried. Sent-message and feed receipts use the actual returned thread. When threaded mode is off or a topic cannot be used, the supported root fallback remains; unknown transport outcomes are never retried.

## Destinations

| Output                                                          | Destination                                |
| --------------------------------------------------------------- | ------------------------------------------ |
| Foreground progress, answer, views, voice and its own approvals | Initiating input's thread                  |
| Owner-started work, including later background passes           | Saved origin thread                        |
| Unprompted routine/background answer                            | Main                                       |
| Unprompted questions, approvals, failures or budget stops       | Main, with source label                    |
| Approval cards from other runs                                  | Main                                       |
| News edition                                                    | News                                       |
| Stock alert                                                     | Markets                                    |
| Reminders, daily briefing, operations notices                   | Main                                       |
| Slash-command response                                          | In place                                   |
| Unknown thread                                                  | Reply in place; no implicit domain routing |
| Unusable thread                                                 | Main                                       |

> **Update, 7 December 2026 ([journal 236](journey/236-telegram-features.md)):** two destinations are added. A coding job's messages after the owner taps Start go to that job's own topic, with Coding as the fallback (see below). Main also holds a pinned status line: running work, delivered cards and questions waiting on the owner, and the next reminder or routine (`src/telegram-status-line.ts`). It is edited in place at most once a minute and only when its text changes, and is sent and pinned with `disable_notification`. A deleted status message is replaced and pinned again. A send with an unknown outcome is not repeated until the owner sends `/statusline on`; `/statusline off` unpins and deletes it. Telegram gives each private-chat topic its own pinned list (Bot API 9.3); whether the pin also shows in All is a device check. At startup the slash-command menu is set for each owner's chat only, and the default scope is kept empty (`src/telegram-commands.ts`).

`src/delivery-routing.ts` owns the policy. `Delivery.reason` and transport metadata are host-only; the strict model answer schema rejects them. The stop reason is copied from execution, with pending approvals taking precedence. Routines should end with `awaiting_user` when they require an owner decision; the ordinary finish tool already supports it.

Each input records its raw `threadId`. `work_start` captures an owner origin from authenticated input records in `work_tasks.delivery_context`; model arguments cannot select it. Unprompted tasks have no owner origin. Legacy tasks default to Main for unknown origin; routine occurrences are identifiable from existing records. No old task is automatically resumed.

## Coding progress and owner decisions

From v0.3.75 every coding-job message goes to Coding: worker milestones, requirement briefs and buttons, questions, paused/failed/cancelled jobs, completed draft PRs and merge cards. Earlier releases sent owner decisions and results to Main; the owner asked for one place to follow and answer coding work. The authenticated original thread remains recorded on the job; it does not select asynchronous notification placement. Ordinary Chief input and replies in Coding keep the shared conversation and memory. Messages in Coding do not automatically start coding work.

Requirement confirmation still needs the allowed owner's bound button or direct reply to the delivered brief, exact revision/scope/artifact and valid delivery receipt. Routing changes do not weaken authorization. Coding and other outboxes preserve uncertain-send handling. Disabling live coding does not prevent the Coding topic from being prepared.

> **Update, 7 December 2026 ([journal 236](journey/236-telegram-features.md)):** each coding job gets its own topic once the owner taps Start (`src/coding/job-topics.ts`).
>
> - **Opening.** The first message sent after Start creates a topic named after the job's goal, in Coding's colour, and posts a silent "Started: <goal> → its own topic" line with an Open topic link in Coding. Coding stays the index and keeps the Start cards. From then on the job's status message, questions, re-Start and merge cards, failures and result go to its topic. Card receipts and authorization are unchanged: message ids are unique per private chat, so bound taps and replies work in any topic.
> - **Storage.** The topic id is in a suppressed `coding_events` row (`event_key='telegram-topic'`), whose unique key makes creation run at most once. An unknown creation outcome is never retried.
> - **Fallback.** Threaded mode off, a refused or uncertain creation, or a deleted topic sends the job's messages to Coding.
> - **Finishing.** Telegram cannot close topics in private chats, so a finished job is marked in its topic's name: 🟢 merged or deployed, ❗️ failed, 💤 cancelled or closed. A resumed job loses its mark, and topics are never deleted.
> - **Owner messages.** A message typed in a job topic is answered there and carries the job under the runtime context's `topic` key. It approves nothing.
> - **Quiet hours and the switch.** Coding quiet hours are unchanged: held progress creates no topic. `TELEGRAM_JOB_TOPICS=off` stops new job topics; jobs that already have one keep it.

## Queueing and delivery

One foreground execution queue remains shared per owner. Contiguous ready follow-ups in the same thread can join at checkpoints. A cross-thread input waits for the next turn and is a FIFO boundary: later same-thread input cannot skip it. Delivery fences compare revisions within the originating thread, so unrelated input does not suppress an answer. Attachment preparation retains ordering and cancellation remains explicit.

Foreground progress looks up the actual run origin; a waiting Telegram handler may not own the queue's first input. Text, views and voice use the actual delivered thread. A non-Main final response arriving over 60 seconds after intake also sends one pointer in Main, deduplicated by run. The pointer itself is not a new conversation request.

Owner work results use `work_deliveries`; routine results retain `routine_deliveries`. Both use pending → sending → sent/uncertain. Destination is stored with the payload before sending; the explicit Updates retirement redirects unprompted background delivery to Main while keeping owner-started origins intact; a restart never executes work again to recover a send. A `sending` record recovered after restart becomes uncertain and is not automatically replayed. Feed destinations are likewise saved in edition/alert payloads at creation. Legacy pending payloads without a destination retain their prior default.

Approval dispatch is serialized per owner and atomically claims each card before sending. Current run-family cards follow the turn; leftovers go to Main. A send with an unknown outcome stays claimed for inspection. Approval delivery is separate from authorization: clicking the existing approval button remains required for the external action.

> **Update, 7 December 2026 ([journal 236](journey/236-telegram-features.md)):** how a foreground turn shows and how sends notify.
>
> - **Presence.** The typing indicator is renewed every 4 s until the turn ends, and rests while a live draft shows. The owner's message gets 👀 when the turn starts, then 👌, 🤔 or 🤷 (`src/telegram-presence.ts`).
> - **Progress.** Progress for one run is one silent message, edited at most every 10 s with the latest line and kept after the answer. While a live draft shows, a line that would start a new progress message is skipped.
> - **Live typing.** While Chief writes its final answer, the owner sees it in a draft (`sendMessageDraft`, with `can_stop`; `src/telegram-draft.ts`). Drafts carry an explicit `message_thread_id` resolved like the answer's thread. They are not in `threadSendMethods`, so the router never repairs or recreates a topic for one. A draft is never the record and is never sent after the answer. Stop cancels only that draft's turn while it is current.
> - **Notification tiers.** Every send has a notification kind (`src/telegram-notify.ts`). Replies (anything a handler sends) and reminders always ring. Approval cards, briefings, reports and owner-actionable warnings ring outside `QUIET_HOURS`. Progress, status, feeds, background updates and unlabelled notices are silent.
> - **Flood control.** A 429 with `retry_after` of at most 10 s is retried up to 3 times through the router (`src/telegram-retry.ts`), never for `getUpdates`, `sendMessageDraft` or `sendChatAction`, and never after a network error.
> - **Batching.** Album items, a long typed message with the pieces after it, and forwards in a row are joined into one input after a short quiet window (`src/telegram-batch.ts`). Each part is claimed and recorded first. Commands and replies are never joined. Batch parts are exempt from the delivery fence (`metadata.batchOf`), so a merged part does not make the batch's answer stale.

## Topic lifecycle

In BotFather's Mini App, enable Threaded Mode and Disallow users to create new threads. Main is an explicitly created private-chat topic with its own stored thread ID. The legacy logical destination `general` maps to Main; a topic-less send is the root view, not a clean conversation tab. The special id 1 is not sent. Keep Main unmuted for decisions; the bot cannot see client-side mute state.

`TELEGRAM_TOPICS=auto|file|off` remains compatible. `auto` and `file` now have the same feed behavior; the Email first-step shortcut is retired. The generic runtime `firstCall` hook remains available for future independently validated routing. Production Compose uses the default `auto`; Threaded Mode is the owner control.

At startup News, Markets, Coding and Main are ensured. Updates is renamed Coding in place using its stable ledger/thread identity, preserving messages and owner origins. The older Email fallback is likewise adopted in place. Rename failures keep the existing thread and retry at the next startup; they do not create a duplicate topic. Legacy symbolic Updates destinations and already queued unprompted work posts are redirected to Main. Deleting a topic deletes its messages too, so retirement never silently deletes it. Unknown/old thread IDs are accepted as ordinary input and answered in place.

A missing feed topic is recreated once and its next post carries a notice explaining how to stop the feed. A rejected/closed thread falls back to Main. Only a definite topic-related rejection is retried; transport failures with uncertain acceptance are not retried. Stored intended destinations remain intact while actual destinations are recorded at send time.

## Migration 022 and release

Migration `022_telegram_delivery.sql` adds task delivery context, an ordinary work delivery outbox, a message-reference index and slow-pointer deduplication. It preserves all existing tasks, messages, approvals, schedules and records. Compose adds only the new migration entry. Normal automatic release refuses this schema/Compose difference until operator installation.

`scripts/deploy-topics.py` is the one-time reviewed operator rollout. Its baseline is `a9fd27617a3abd74b999ef4ad6874a2e5b554d56`, verified by private CloudWatch on 1 October. Recheck server RELEASE before execution; a different baseline requires reconciliation and review. The procedure checks exact archive identity, unchanged historical migrations/release handler and the single expected Compose addition. It builds first, waits for idle execution and intake, stops the gateway, applies additive SQL, verifies marker 22, starts the image and verifies health. On failure it restores the prior application/source/Compose; the additive schema is retained. It neither cancels nor replays owner work.

Run offline rollout tests with `python3 scripts/test-deploy-topics.py`. Once independently approved and merged, create `git archive` for the exact merge, transfer it and the reviewed script through the pinned Lightsail operator connection described in [lightsail.md](lightsail.md), and run:

```sh
sudo python3 /tmp/deploy-topics.py /tmp/topics-release.tar FULL_REVIEWED_MAIN_SHA
```

After installation, verify exact RELEASE, health, migration marker and fresh private telemetry. Dispatch/watch the normal release for that same commit to verify subsequent automatic releases accept the installed baseline. Startup health is separate from owner Telegram acceptance.

## Validation

Tests cover destination policy, cross-thread queue/FIFO behavior and delivery fences, same-thread checkpoint wakeup races, owner isolation, captured work destinations and uncertain-send recovery, topic lifecycle and approval placement. Live acceptance should exercise Main and feed-topic input, one own approval plus unrelated leftover, a delayed reply and an actual scheduled feed. No synthetic alert is sent to the owner as routine verification.

## Feed reference resolution

Successful News, Markets and work/routine posts record `telegram.feed_sent` with actual Telegram message/thread identity and their edition, alert or run ID. Legacy pending editions/alerts obtain their reference from the claimed outbox row, not from an optional payload field. There is no invented historical backfill.

At ingestion, an explicit reply is resolved against owner-scoped sent records at any age, with `sentAt` for age. Unresolved replies use a bounded quoted-text fallback, labelled as incomplete untrusted content. Topic-creation service messages never become explicit references. Telegram documents `reply_to_message` for the same chat/thread and `external_reply` for other topics; original chat/message IDs in `external_reply` are documented only for supergroups/channels. Cross-topic private-chat payloads therefore get exact identity only when actually supplied, otherwise an available quote; the host never invents an original ID.

A Main turn receives a recent-feed index of titles, IDs and timestamps, bounded to 24 hours, 15 lines and 3,000 characters. `feed_read(kind,id,offset)` reads the exact owner-scoped saved edition, alert or queued update in 8,000-character pages. Reading stored content does not run another search or authorize an action. Source text stays labelled untrusted.

Only known feed topics receive implicit anchors, labelled potentially unrelated: the newest News post under 24 hours, or up to five Markets alerts under six hours and within 15 minutes of the newest. Coding does not implicitly anchor historical Updates posts. Explicit replies to those preserved posts still resolve against owner-scoped records. Anchor identity and titles are frozen in input metadata before voice/photo preparation and survive checkpoint absorption. Each turn carries bounded per-input reference packets, so multiple old explicit replies absorbed at one checkpoint keep their identities. `conversation_read(inputId)` reads the original input and full frozen anchor when packet quotes are shortened. Stored user messages are atomically linked to inputs by identity during append, so removing superseded assistant messages cannot shift references. The bounded exchange index includes thread identity and input-specific feed references. `pendingReply.askedIn` and `lastExchangeHere` make thread-local follow-ups distinguishable from the shared global history. No separate memory store or routing model call is introduced.

Private CloudWatch records structural feed-send/reference-resolution events, never titles, quoted text or content. Exact content remains in owner-scoped Postgres records. Forwarded external references without verifiable identity remain deferred.

> **Update, 7 December 2026 ([journal 236](journey/236-telegram-features.md)):** a reply to a message Chief sent outside the conversation history no longer gets an empty reply target. That covers reminders, briefings, `chief notify` and routine outputs, and coding messages. Such a receipt used to suppress the quoted fallback while `replyTarget` read a run with no stored text. The anchor is now kind `sent`: the message's text as Telegram supplied it with the reply, its kind and age, and the coding job or work task it was sent for (`jobs`). Coding messages now record `telegram.message_sent` receipts (`kind: "coding"`, `jobIds`). A reply to an answer in the history, and the coding confirmation reply, are unchanged.
>
> Chief also subscribes to `edited_message`, `message_reaction`, `poll_answer` and `stopped_message_generation`, each owner-checked by its handler. Edits are used only for live-location refreshes. The owner's reactions on Chief's messages and the latest live-location point reach the model only in the uncached per-call state message (`ownerReactions`, `ownerLocation`).
