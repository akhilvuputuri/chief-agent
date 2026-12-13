# 237 — What can Telegram do for Chief that it was not using?

Work date(s): 2026-12-07. Written/revised: 2026-12-07.
Status: tested and independently approved at `becb779` on branch `claude/sharp-davinci-vtavw9` (base `2d58225`); not yet merged or released. Nothing was run against a live bot: every Telegram behaviour below is tested against a mocked Bot API, and the device checklist is what the owner still has to check.

## User-visible problem and preceding iteration

Chief used a small part of the Bot API: text, photos, PDFs, short voice notes, inline buttons and topics ([journal 53](53-feed-destinations.md), [journal 65](65-main-conversation-topic.md)). A long turn showed "typing…" once and then nothing until the answer; every progress line was a new message that rang; News, Markets and background updates rang like replies, day and night; a GIF failed with the generic error; a voice note over three minutes was refused; an album or a long paste that Telegram split became several turns; a reply to a reminder or a coding message reached the model with an empty reply target.

The owner commissioned a study of what Telegram's current Bot API offers a personal assistant and, on 7 December, asked for everything in it to be built except the larger items. The study itself is not in the repository; this entry records what was built from it, what was deliberately left out, and why.

## Evidence

- **Code-confirmed at `2d58225`:** `allowedUpdates` was `["message", "callback_query"]`; the handler called `sendChatAction` once before the turn; `views.deliver(..., "progress")` sent one message per line with no `disable_notification`; no send set `disable_notification` by kind.
- **Code-confirmed at `2d58225`, GIFs:** an animation sets both `animation` and `document`. `classifyInbound` saw only `document`. With a home, `download()` got a path in `animations/`, which `validFilePath` (only `voice|photos|documents`) refused with an error the handler turned into "I could not finish that request".
- **Code-confirmed at `2d58225`, voice limits:** the 180 s / 10 MB caps in `src/telegram.ts` and `Voice.transcribe` came from the first Hermes design (`docs/history/hermes-handover.md` §7, carried into [voice setup](../voice-setup.md)). No journal entry, incident or owner decision set them.
- **Code-confirmed at `2d58225`, reply targets:** reminders, briefings, `chief notify` and routine outputs are sent without a run, so their `telegram.message_sent` receipt has a random run id. `inputAnchor` returned `null` once such a receipt existed, which suppressed the quote fallback, and `conversationState` read that run's text, which is empty. Coding messages had no receipt at all.
- **Reported (installed types):** grammY 1.46.0 with `@grammyjs/types` 5.0.0, which is Bot API 10.3. The facts used, from the type comments and the Bot API text:
  - `sendMessageDraft` (Bot API 9.3) streams "a temporary 30-second preview"; `can_stop` and the `stopped_message_generation` update are 10.3. That update carries the private chat and `draft_id`, and no `from`.
  - `message_reaction`: "The bot must be an administrator in the chat and must explicitly specify "message_reaction" in the list of allowed_updates". Whether Telegram delivers it to a bot in a private chat is not stated (see the device checklist).
  - `setMessageReaction` takes no `message_thread_id`.
  - `getFile`: "bots can download files of up to 20MB in size".
  - `createForumTopic` and `editForumTopic` work "in a forum supergroup chat or a private chat with a user"; `closeForumTopic` only "in a forum supergroup chat".
  - `pinChatMessage` has no `message_thread_id`. Bot API 9.3 extended `unpinAllForumTopicMessages` to private chats, so each topic has its own pinned list. The documentation does not say whether a topic's pin also shows in All.
  - `InlineKeyboardButton.style` (9.4) and `disabled` (10.3); `copy_text` buttons; `KeyboardButton` `request_location`, `request_contact` and `request_users`; `ForceReply.input_field_placeholder`.
  - `MessageEntity` type `date_time` (9.5) with `unix_time` and `date_time_format`.
  - `ResponseParameters.retry_after` is "the number of seconds left to wait before the request can be repeated", so a 429 executed nothing and repeating it after the wait cannot send twice.
  - `Message.rich_message` is in the installed types. A t.me link to a private-chat topic is Bot API 10.4 (read in the documentation mirror; newer than the installed types).
- **Reported (Anthropic documentation, read through the claude-api skill on 7 December):** by default the API "buffers and validates each tool-input parameter before it emits any `input_json_delta` for it". Without `eager_input_streaming`, `finish_turn`'s `reply` would arrive in one burst at the end, which is not live typing.
- **Tested:** SDK 1.8.0's tolerant parse of a streamed tool input did not throw on `{"reply":"He said "hi" there",…}`; it returned a shortened value that looked valid.
- **Hypothesis, not verified:** the formats the OpenAI and Groq transcription endpoints accept (flac, mp3, mp4, mpeg, mpga, m4a, ogg, wav, webm), and that ElevenLabs Scribe takes video. The provider pages could not be reached from the session; the list is from memory. `thumbnails/` as the directory of an animation's still frame is also a hypothesis.

## What was built

Eight commits, one per area. No migration, no new dependency, no Compose or image-layout change. New state lives in existing tables (`events`, `coding_events`, `inbound_updates`, `conversation_inputs`).

**Updates.** `allowedUpdates` is `message`, `callback_query`, `stopped_message_generation`, `poll_answer`, `message_reaction` and `edited_message` (`src/main.ts`). Each handler checks the owner first.

**Chat furniture (`6f2221a`).**

- _Command menu._ `src/telegram-commands.ts` lists 19 commands, `/btw` included. At startup they are set for each owner's chat only (`BotCommandScopeChat`), written only when Telegram's copy differs. The default scope is cleared, so anyone else sees no menu. `/approve`, `/deny` and `/workcancel` work but are not listed. A test checks the list against every command the handler accepts.
- _Status line._ One pinned "Chief status" message in Main (`src/telegram-status-line.ts`): running work, delivered cards and questions waiting on the owner, and the next reminder or routine. It is edited in place at most once a minute and only when its text changes; sends and pins carry `disable_notification`. A deleted message is replaced and pinned again. A send with an unknown outcome is not repeated until the owner sends `/statusline on`. `/statusline off` unpins and deletes it. State is one `telegram.status_line` row per owner in `events`.
- _Owner-time entities._ Host-written times carry `date_time` entities over Singapore-time text (`src/telegram-format.ts`): timed calendar-card start and end, schedule records, view footers and the status line's "Next". All-day dates and model prose never do.
- _Briefing audio._ With text-to-speech configured, a daily briefing carries "🎧 Listen". A tap speaks the briefing as MP3 and sends it with `sendAudio` in the briefing's thread. Later taps reuse the `file_id`.
- _Library code by reply._ `/library code` without digits, and an expired link attempt, send a ForceReply ("8-digit code"). An 8-digit reply to that prompt within 20 minutes is handled exactly as `/library code NNNNNNNN`. The route inventory and the 15-minute approval window are unchanged.

**Live typing with Stop (`3470835`).**

- _The draft._ While Chief writes its final answer, the owner sees it as a Telegram draft (`src/telegram-draft.ts`) with Telegram's Stop button. Frames go out at most once a second; each is the first view page of the reply so far, with the answer's own tidy-up and formatting.
- _What the request changes._ With `TELEGRAM_LIVE_TYPING=on`, the direct Anthropic route sets `eager_input_streaming` on `finish_turn` only (`src/anthropic.ts`, `streamInputs`). It is set per process, so the tool definitions are the same on every call. The streamed input is parsed strictly: invalid JSON is reported to the model and never delivered. An input the SDK cannot parse at block end is a transient `malformed` failure with no OpenRouter fallback.
- _Which turns._ Foreground turns only, and only when `finish_turn` is the response's first tool block. There is no draft while an approval card waits.
- _The record._ The turn ends drafting and aborts any draft call in flight before it returns its reply. The answer is still the normal guarded send.
- _Stop._ The `stopped_message_generation` update is owner-checked by its private chat and claimed in `inbound_updates`. It cancels that draft's turn while it is still current (`Assistant.cancelRun`); the turn then answers "Cancelled. Completed actions remain recorded."

**Answer controls (`ac51ebc`).** New optional `finish_turn` fields (`src/answer-controls.ts`, rendered by `src/telegram-controls.ts`):

- _The fields._ `choices` (2 to 4 labels of at most 64 characters, plus Other…, which opens a force reply). `poll` (question of at most 300 characters, 2 to 10 options, non-anonymous, optionally multi-select). `request` (a one-time location, contact or users picker). `copy` (up to 3 `copy_text` buttons, text of at most 256 characters).
- _Rules._ Choices, poll and request need reason `awaiting_user` and exclude each other. They are dropped, with a log line, on a turn that produced an approval card. Copy goes with any answer.
- _Taps and votes._ Labels are stored server-side; callback data is `q:<32 hex>:<index>`, which no approval handler accepts. A tap or the owner's vote becomes owner input through the same claimed, persisted intake as a typed message, anchored to the question. A double tap, a repeated vote or a redelivered update makes no second input.
- _Approval cards._ Approve and confirm buttons are green and reject buttons red (`style`). A decided card keeps one disabled record button, such as "✓ Approved 14:02", instead of losing its keyboard. Decision bindings, claims and idempotency are unchanged.

**Side questions (`9bd823e`).**

- _What it is._ `/btw <question>` is answered at once, beside any running turn, by one coordinator model call (`src/aside.ts`, `Assistant.aside`). It is not a conversation input: it cannot be absorbed by, steer, supersede or delay the running turn.
- _Its request._ During a turn it sends that turn's latest request without its per-call state message, then the question, so it reads the turn's prompt cache. With no turn running it sends the prefix the next owner message would send. With no coordinator call since start it sends no tools.
- _No tools run._ An aside that asks for a tool gets a fixed sentence asking the owner to send it as a normal message.
- _Delivery and memory._ The answer is a reply to the `/btw` message in its topic, withheld by `/cancel`. A delivered answer is recorded as one assistant message after the running turn (`HistoryStore.appendAside`).

**Inbound signals (`ff9e31a`).**

- _Reactions._ The owner's reactions on Chief's messages are recorded (`telegram.reaction` in `events`) against the run, feed record or job they were left on. The latest five from the last 24 hours reach the next foreground turn as `ownerReactions`, in the uncached per-call state message, labelled as optional feedback, never a request or an approval.
- _Live location._ The first pin of a live location is an input. Later positions (`edited_message`) are kept, one point per owner, after 75 m of movement or 15 minutes. They reach turns as `ownerLocation` while under an hour old. An edited text is never a new input.
- _Contacts._ Shared contacts and `users_shared` / `chat_shared` messages become input lines, with Telegram's names labelled untrusted.
- _Reply targets._ A reply to a message sent outside the conversation history now gets an anchor of kind `sent`, with the text Telegram supplied with the reply and the coding job or work task it was sent for (`jobs`). Coding messages now record `telegram.message_sent` receipts (`kind: "coding"`, `jobIds`).

**A topic per coding job (`8cb4707`).**

- _Opening._ The first coding message sent after the owner taps Start creates a topic named after the job's goal (`src/coding/job-topics.ts`). Coding gets one silent line, "Started: <goal> → its own topic", with an Open topic link. Later status messages, questions, re-Start and merge cards, failures and the result go to the topic.
- _Storage._ The topic id is in a suppressed `coding_events` row (`event_key='telegram-topic'`); its unique key is the claim, so a topic is created at most once. An unknown creation outcome is never retried.
- _Fallback._ Threaded mode off, a refused or uncertain creation, or a deleted topic sends the job's messages to Coding.
- _Finishing._ A 15-second sweep renames finished jobs' topics: 🟢 merged or deployed, ❗️ failed, 💤 cancelled or closed. A resumed job loses its mark.
- _Messages typed in a job topic._ They are answered there and carry `topic: {name: "coding job", job: {kind, id, title, stateAtIntake, stageAtIntake, finished}, note}` in the runtime context. The job has the same shape as a reply target's `jobs`, and the topic's own job is removed from reply jobs so it is not named twice.

**Inbound media and batching (`963b94e`).**

- _Recordings._ Voice notes, video notes, audio files and videos up to 20 MB are transcribed under their own name and type. Unsupported formats are refused, not converted. A transcript over 15,000 characters is stored as a source, with a 6,000-character excerpt in the message. An empty transcript is reported as "no speech". The transcript of an audio file or video is labelled untrusted; a voice or video note stays the owner's own words.
- _GIFs._ A GIF is read from its still frame as an image, or refused clearly when it has none. `validFilePath` also allows `music/`, `videos/`, `video_notes/` and `thumbnails/`.
- _Batching._ Album items, a typed message of 3,000 or more characters with the pieces after it, and forwards in a row are joined into one input (`src/telegram-batch.ts`). Each part is claimed and recorded as its own pending input before a quiet window: 1 s for albums and forwards, 1.5 s for long text, at most 20 parts, 50,000 characters or 10 s. The earliest part then carries the joined message. Commands and replies are never joined. Batch parts are exempt from the delivery fence (`metadata.batchOf`).
- _Rich messages._ A rich message is flattened to text.

**Turn presence and notification tiers (`a2111f6`).**

- _Typing._ The indicator is renewed every 4 s until the turn ends, and rests while a live draft shows.
- _Reactions on the owner's message._ 👀 when the turn starts, then 👌 (answer), 🤔 (waiting for the owner) or 🤷 (could not finish), on the typed inputs the run consumed.
- _Progress._ One silent message per run, edited at most every 10 s with the latest line. It is kept after the answer, because receipts and replies refer to its id. While a draft shows, a line that would start a new progress message is skipped; edits continue.
- _React instead of reply._ `finish_turn.reactOnly` lets the model acknowledge a pure FYI with one reaction. It is refused with approvals, records, sections, sources or answer controls, and the text is sent if Telegram refuses the reaction.
- _Flood control._ A 429 with `retry_after` of at most 10 s is retried up to 3 times through the topic router, never for `getUpdates`, `sendMessageDraft` or `sendChatAction`, and never after a network error.
- _Tiers._ Every send has a notification kind (`src/telegram-notify.ts`), set from the async context it runs in; a call that sets `disable_notification` itself keeps it.

| Kind                 | What                                                                                                                                                | Day    | Quiet hours |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----------- |
| reply                | Anything a handler sends: foreground answers and their cards, polls, choice prompts, `/btw` answers, command replies, tap results, the Listen audio | rings  | rings       |
| reminder             | Reminders                                                                                                                                           | rings  | rings       |
| approval             | Approval cards from background work, coding Start, Merge and question cards                                                                         | rings  | silent      |
| briefing             | The daily briefing                                                                                                                                  | rings  | silent      |
| report               | Routine results, owner-started work results, coding outcomes                                                                                        | rings  | silent      |
| warning              | Polling outage notice and its recovery line, IBKR access ended, box notices (compromised or held)                                                   | rings  | silent      |
| progress, status     | Progress messages, coding status messages, the status line, the job-topic pointer                                                                   | silent | silent      |
| feed, background     | News, Markets, responsibility findings, command-woken and other background updates                                                                  | silent | silent      |
| notice (the default) | Any send outside a scope: library breaker, model-fallback and start-up route notices, agentwatch alerts                                             | silent | silent      |

`QUIET_HOURS` (`config/runtime.json`, default `23:00-07:00`, Asia/Singapore, empty for off) is separate from `CODING_QUIET_HOURS`, which still holds coding progress back until 08:00.

## Decisions and alternatives

Deliberately not built:

- **News reaction votes.** The `nw:up|dn` handlers already answer "Votes are retired": the owner retired 👍/👎 votes on 15 October and ranking learns from Reader saves ([journal 86](86-news-reader-saves.md)). A reaction on a bulletin is recorded like any other and can reach the next turn; it changes no ranking. A bulletin is one message for the whole edition, so a reaction could not name an item anyway.
- **Reactions do not feed the nightly learner.** The owner decided on 29 October that the learner uses no manual labelling ([learning](../learning.md)). Reactions are optional context for the conversation model only, and nothing asks the owner to react.
- **No geofence triggers.** A location change never starts a turn, a routine or a notification.
- **No `closeForumTopic`.** It is supergroup-only, so a finished job topic gets a name mark instead. The marks are 🟢 ❗️ 💤 as a prefix, because the study measured that Telegram drops a trailing ✅ from topic names. Topics are never deleted, since that deletes their history.
- **Audio sent as a document is still a file**, saved to the home inbox or refused as before.
- **An album sent as a reply is not batched**, because replies are never joined.
- **No live typing on the OpenRouter route.** Its ordinary calls use `stream: false`. A fallback happens only before output, so no draft is streamed twice.
- **No keep-alive frame for a draft idle over 30 s.** If the device check shows a draft vanishing before a long answer lands, a resend of the last frame at about 20 s idle is the follow-up.
- **No draft for plain text or narration.** `finish_turn` is how Chief answers.
- **The progress message is not deleted after the answer**, because receipts, feed references and owner replies point at its id.

Judgement calls a reviewer should check:

- **Unlabelled sends are silent.** During integration the operational warnings the owner has to act on became `warning`, which rings by day. That covers the polling outage and recovery, IBKR access ended and box notices. Everything else unlabelled stays `notice`.
- **Tiers come from `AsyncLocalStorage` scopes.** A handler's `reply` scope closes when the handler settles, so work it left running does not ring as a reply later.
- **Eager input streaming on `finish_turn` removes the API's validation of that tool's input.** `finishSchema` still validates it in the loop, and the adapter parses it strictly. How often Opus 5.5 emits invalid `finish_turn` JSON in this mode is unmeasured; a bad sample costs one more model step. Whether the new field changes the cache key is unknown: at worst there is one cache write at release (hypothesis). With the setting off, requests are byte-identical to before (tested).
- **Stop is narrower than `/cancel`.** It cancels only the draft's run, only while that run is live, and does not fail inputs queued in other topics.
- **`/btw` sends the coordinator's tool definitions, which the prompt cache needs, with no executor behind them.** The alternative, `tools: []`, forfeits the cache. `/btw` also does not go through `conversation_inputs`, because a row there is exactly what joins, steers or supersedes the running turn. It is claimed in `inbound_updates`, and the question is persisted as `aside.received` before the model call; a restart mid-answer loses that answer. `replayScope` lets the aside replay the running turn's thinking states (direct route; same owner; set by the host only).
- **Button colours follow the brief literally.** Some destructive confirms are green (Disconnect IBKR, library Disconnect and Cancel hold) and their keep-as-is buttons red. The responsibility and coding Start and Merge cards now also lose their live buttons after a decision.
- **Picker removal.** The picker keyboard is removed on the first plain answer after any owner input that arrived after it, which can be a background answer.
- **A tap whose update Telegram does not redeliver after a crash is lost.** This happens between the choice claim and `recordInput`; further taps answer "Already chosen.", and the owner can type the answer.

  > **Update, 7 December 2026:** superseded by the first review round below. The input is now claimed and recorded before the tap is answered, and a later tap may choose when the earlier tap never became input.

- **A job topic opens at the first message after Start, not at `coding_start`.** The Start card stays in Coding, which remains the index of jobs. A re-Start card after a scope change goes to the job's topic.
- **The status line stays silent after one send with an unknown outcome** until the owner sends `/statusline on`.
- **Batching adds latency.** A single forward waits 1 s, and a typed message of 3,000 or more characters waits 1.5 s. Ordinary short messages, photos, voice notes and commands are not delayed.
- **`sent` anchors use the text Telegram supplies with the reply**, which can carry untrusted content such as a routine's web output; it is labelled so.
- **Only the latest live-location point is kept.** It is not deleted when stale, only no longer shown after an hour.
- **Listen depends on text-to-speech being configured, not on `VOICE_REPLIES`.** Each first tap costs one speech call.

## Verification and outcome

- **Tested, per stream before integration** (focused runs; `kite run check` was not completed in any stream because seven parallel full runs exhausted the container's memory):
  - Presence and tiers: `tests/telegram-presence.test.ts` 9, `tests/telegram-notify.test.ts` 7, `tests/telegram-progress.test.ts` 2.
  - Media and batching: `tests/telegram-inbound.test.ts` 11; 158 of 158 with the neighbouring files.
  - Signals: `tests/telegram-signals.test.ts` 7; 117 of 117 with the neighbouring files.
  - Answer controls: `tests/telegram-controls.test.ts` 9; 154 of 154 with the 11 related files.
  - Chat furniture: new `tests/telegram-commands.test.ts`, `tests/telegram-status-line.test.ts`, `tests/briefing-audio.test.ts` and `tests/telegram-library-code.test.ts`; 113 of 113 with the modified and neighbouring files.
  - Side questions: `tests/aside.test.ts` 9, `tests/telegram-aside.test.ts` 5, plus 1 in `tests/anthropic.test.ts`; 162 of 162 with the neighbouring files.
  - Live typing: `tests/live-reply.test.ts` 4, `tests/telegram-draft.test.ts` 10, plus 2 in `tests/anthropic.test.ts`; 109 of 109 with the neighbouring files.
  - Job topics: `tests/telegram-job-topics.test.ts` 9; 110 of 110 with the neighbouring files.
- **Tested, integrated at `a2111f6`:** the final focused run over 31 files passed 240 of 240.
- **Full check, tested at `a2111f6`:** `kite run check` ran 2,244 tests: 2,229 passed, 14 failed, 1 skipped. Thirteen failures are in `tests/home-files.test.ts` and `tests/home-skills.test.ts` ("The \"string\" argument must be of type string. Received type undefined"); the same six tests fail identically on unchanged base `2d58225` in this container, so they predate this work and are environmental. The fourteenth was this work's: `tests/tool-domains.test.ts` "a plain message sends well under half of the full tool schemas" measured 13,584 against a budget of 13,100 characters. The new control fields had taken `finish_turn`, which goes with every model call, from 1,818 to 4,849 characters, mostly descriptions restating limits the schema already enforces. `25783c6` shortens them to about 3,500 characters (the five fields' schemas are the rest); the budget test and `tests/telegram-controls.test.ts` pass (30/30), and `kite run format:check` passes.
- **Independent review, first round (7 December 2026):** three Claude Opus 5.5 reviewers, one per area (the model and agent path; inbound and security; outbound delivery), each gave APPROVE for `a2111f6`, with no blocking findings. Their non-blocking findings were fixed in one commit on top of `1d3ba4e`, each with a focused test:
  - A tapped choice could be claimed and then lost: the choice was written, the tap answered (a network wait with 429 retries), and only then the input claimed. The input is now claimed and recorded before the tap is answered, and a later tap may choose when the tap that chose never claimed its update or its claim failed (that update is settled as failed first, so a real double tap still makes one input).
  - Poll votes handled concurrently could apply out of order: a vote now counts only if its update id is newer than the last one taken.
  - An album could split after a restart: the batch key used the cached Main thread, which the first item filled. Unthreaded messages now key by their own thread (none).
  - `/btw` held one of the runner's eight update slots for its whole model call. It now finishes outside the handler, like Listen taps, and graceful shutdown counts that work (and Listen and link-choice work) as running handlers within the same deadline.
  - `/btw` between turns showed the memories of the previous turn. It now reads memories and learned items as the next turn will; unchanged ones render the same bytes, so the cached prefix still matches.
  - A refused pin of the status line was retried every minute. It now waits with the module's backoff (its own retry time, so edits go on).
  - A job-topic rename was retried forever. Telegram's "not modified" counts as done; three definite refusals without a success stop it, recorded on the row. An unknown outcome never counts as done.
  - A Listen tap whose saved file_id was refused for a topic reason spoke the briefing again. Only a refusal about the file now does; a topic refusal says Telegram refused it.
  - A comment in `src/telegram-library-code.ts` said 15 minutes where the code says 20; corrected.
- **Accepted, not changed (cosmetic):** a react-only acknowledgement shows briefly as a live draft; a draft request already in flight can land just after the answer; the status line stays frozen after a 5xx until `/statusline on`; reactions do not carry `disable_notification`.
- **Tested, fixes:** `kite build` and `kite run format:check` pass; the focused run over 15 files (the 14 Telegram, aside and context-cache files plus `tests/db-hardening.test.ts`) passed 122 of 122, and `tests/telegram-commands.test.ts`, `tests/links.test.ts` and `tests/telegram-polling.test.ts` 51 of 51. `kite run check` was left to the integrating session.
- **Re-review of `0bd7373` (7 December 2026, Claude Opus 5.5):** REQUEST CHANGES for one regression. Moving `/btw` outside the handler also moved it outside the handler's reply notification scope, so its answers went out silent day and night, against the tier table above. The next commit wraps the background answer in `notifying("reply", …)`, as the Listen tap already was. It also fixes the re-review's lower findings:
  - A recorded tap whose turn then failed has a failed claim too, so the takeover rule treated it as a lost tap and a double tap could re-run the failed turn. A takeover now also requires that the earlier update was never recorded (`telegram.input_received`, which is written only after a full record).
  - The `copy` description again says a button shows only its label, so text the owner must read stays in the reply.
  - This entry's line on lost taps contradicted the fix; it has a dated note.
- **Tested, re-review fixes:** a new test checks that a `/btw` answer finishing after its handler sends in the reply scope, and fails without the fix; a new step in the choice test shows a recorded tap whose turn failed refuses a later tap, and fails without the fix. `tests/telegram-aside.test.ts` 7 of 7, `tests/telegram-controls.test.ts` 11 of 11.
- **Full check, tested at `0bd7373`:** 2,231 tests, 2,218 passed, 12 failed, 1 skipped. All 12 failures are the `home-files` and `home-skills` tests that fail identically on unchanged base `2d58225` here. (The total differs from the first run only in the retry group, where files that failed in the shared process are run one at a time; every regular group held as many tests or more.)
- **Re-review of `becb779` (7 December 2026, Claude Opus 5.5):** APPROVE. The reviewer reran the aside, controls and tool-budget tests (18 of 18, 21 of 21) and confirmed each new test fails with its fix reverted. Non-blocking notes, not changed: one line of the new choice-test step updates a row that does not exist (the step still fails without the fix through the other line); the aside test checks the notification scope rather than the request's `disable_notification`; the takeover lookup of `telegram.input_received` has no index (it runs only when a second tap meets a failed earlier claim); and `recordInput` can leave a pending input behind if its own reference event fails, as the typed path always could.
- **Full check, tested at `becb779`:** 2,232 tests, 2,219 passed, 12 failed, 1 skipped; the 12 are the `home-files` and `home-skills` tests that fail identically on base `2d58225` in this container.
- **Merged with `main` at #582 (8 December 2026):** #580 and #582 took journals 235 and 236, so this entry is 237. #582 added a stand-in for Telegram's Bot API (`evals/replay/fake-telegram.ts`) and a self-test whose check that every method Chief calls exists failed on this branch's new calls. The stand-in now has `setMessageReaction`, `sendMessageDraft`, `getMyCommands`, `deleteMyCommands`, `pinChatMessage`, `unpinChatMessage`, `sendPoll` and `sendAudio`, recording drafts and reactions, and the first self-test now checks the owner's message is marked 👀 while Chief works and 👌 when answered: the first evidence through Chief's real Telegram code and polling loop rather than a mocked API. `tests/telegram-self-test.test.ts` 4 of 4; the full check after the merge ran 2,237 tests, 2,224 passed, 12 failed (the same home tests as on base), 1 skipped.
- **Environment note:** `kite ci` could not verify the session's TLS proxy (kite uses its bundled webpki roots), so `node_modules` was installed with `npm ci --no-audit --no-fund` from the unchanged lockfile. That is outside this repository's rule of kite-only installs; the hosted checks of the PR install with kite.
- **Not run:** anything against a live bot or a real phone; paid evals; the replay suite.
- **Not measured:** draft quality on a real device; invalid `finish_turn` JSON in eager mode; cache reads of `/btw` calls. After release, the `/btw` calls can be read with:

```sql
SELECT e.created_at, s.data->>'mode' AS mode,
       (e.data->'usage'->>'prompt_tokens')::bigint AS prompt,
       coalesce((e.data->'usage'->'prompt_tokens_details'->>'cached_tokens')::bigint, 0) AS cached,
       coalesce((e.data->'usage'->'prompt_tokens_details'->>'cache_write_tokens')::bigint, 0) AS written
FROM events e JOIN events s ON s.run_id = e.run_id AND s.type = 'aside.started'
WHERE e.type = 'model.completed'
ORDER BY e.created_at DESC LIMIT 50;
```

Expected (hypothesis): `running_turn` and `next_turn` asides read nearly the whole prompt from cache, with a few hundred tokens written for the question and note.

### Device checklist for the owner

Nothing here has been seen on a phone. In order of importance:

1. **Reactions in a private chat.** React 👍 to a Chief answer. Check `events` for one `telegram.reaction` row. If none appears, Telegram does not send `message_reaction` to a bot in a private chat, and that feature does nothing. Also check: no reply to the reaction, a later question can refer to it, and removing it drops it from the next turn.
2. **Live typing and Stop.** Ask for a few paragraphs in Main:
   - a grey draft types out about once a second in the same topic, and the real message replaces it with no leftover bubble;
   - "typing…" rests while the draft shows;
   - pressing Stop removes the draft, "Cancelled. Completed actions remain recorded." arrives, and `/status` shows nothing running;
   - a new message sent while the draft types stops it at once;
   - an answer over 1,800 characters: the draft ends in "…" and page 1 of the answer matches;
   - a long answer with sections or sources: check whether the draft vanishes (30 s) before the answer lands;
   - a calendar request: no draft beside the approval card;
   - repeat in News, Coding, Markets and on Telegram Desktop.
3. **GIF.** Send a GIF from the picker with "what is this?". Chief describes one still frame and says so. If it refuses ("I can't watch GIFs…"), the `thumbnails/` guess is wrong.
4. **Pin scope across topics.** Within a minute a "Chief status" message is pinned in Main without a sound. Check:
   - whether the pin also shows in All and in other topics, and whether a "pinned" service line appears;
   - deleting it brings a new pinned one within a minute;
   - `/statusline off` removes it, `/statusline on` brings it back, and a bare `/statusline` from the menu toggles it.
5. **Quiet hours.** Check:
   - a reminder set for 23:30 rings;
   - an approval card from background work at night arrives silently;
   - a reply to a message sent at night rings;
   - by day, News, Markets and responsibility findings arrive silently (badge only), while reminders and the briefing ring.
6. **Presence.** On a turn over 10 s, "typing…" stays until the answer. The message gets 👀, then 👌, 🤔 when Chief asks back, or 🤷 on a failure.
7. **Progress.** A turn that narrates shows one silent progress message updated in place (at most every 10 s); the answer rings. A reply to the progress message mid-turn is understood.
8. **React instead of reply.** "Paid the electricity bill, fyi" may get 👍 and no message; "what did I just tell you?" shows it was kept.
9. **Job topics** (Threaded Mode on). Start a coding job and tap Start. Check:
   - a silent "Started: … → its own topic" line in Coding, and Open topic opens the new topic, which is named after the goal with Coding's yellow icon;
   - a question card in the topic notifies, and tapping an answer continues the job there;
   - "how is this going?" typed in the topic is answered there about that job;
   - when the job finishes, the name gains 🟢, ❗️ or 💤 within about 15 s, and the mark is kept in the topic list; check the "renamed" service line is acceptable;
   - typing in a finished topic: Chief knows the job is finished;
   - a deleted topic: the job's next message lands in Coding;
   - overnight, held progress makes no topic or pointer.
10. **Side questions.** Check:
    - `/btw what's 17*23?` during a long task is answered within seconds as a reply, and the task's own answer still arrives;
    - `/btw how far along are you?` reflects the work so far;
    - after the task, Chief remembers the aside;
    - `/btw remember that I like tea` gets the "send it as a normal message" sentence and saves nothing;
    - `/btw …` then `/cancel` sends no aside answer;
    - a `/btw` typed outside a topic is answered there.
11. **Answer controls.** Check:
    - choices are full-width with Other… last, and a tap greys them to "✓ <choice> · HH:MM";
    - a double tap gives one answer and "Already chosen.";
    - Other… opens a reply box with "Your answer";
    - a poll is non-anonymous, a vote gives one reply, the same vote again gives nothing, and a changed vote gives a reply;
    - a location picker goes away after the next plain answer;
    - copy buttons copy the exact text;
    - approval cards are green and red, and a decision leaves one grey record; check on an older client too;
    - a turn with an approval card shows no answer buttons.
12. **Recordings.** A 5-minute voice note is transcribed. An MP3 or M4A sent as music with a caption is used. A video note's speech is acted on. An MP4 with only music gets "could not hear any speech". A file over 20 MB is refused with the 20 MB message.
13. **Batching.** Check:
    - an album of 3 receipts gives one answer;
    - a pasted text of about 10,000 characters gives one answer;
    - 4 forwards in one go give one answer, and a single forward is answered after about a second;
    - a reply sent with forwards is answered on its own;
    - `/status` right after a forward is answered at once.
14. **Inbound signals.** Check:
    - a 15-minute live location while walking makes one turn for the first pin only, and a later "is it going to rain here?" uses the newer position;
    - editing a sent text does nothing;
    - a shared contact is acted on, not refused;
    - replies to a reminder, the briefing, a `chief notify` message, a routine output and a coding notice are understood, and the coding one names the job;
    - "yes" to a coding Start card still starts it.
15. **Furniture.** Check:
    - the / menu shows 19 commands in the owner chat and none from another account;
    - calendar-card times, a reminder's next run in `/schedules` and the status line's "Next" render as local times;
    - with text-to-speech configured, the briefing's "🎧 Listen" sends an audio file titled "Briefing, <date>", a second tap is instant, and the button survives navigating Sections;
    - voice replies still play as voice notes;
    - `/library code` opens a reply box with "8-digit code".
16. **Logs after a busy day.** Read `telegram.flood_wait`, `telegram.reaction_failed`, `telegram.draft_failed`, `telegram.job_topic_failed` and `telegram.controls_rejected` in the private logs.

### Rollback switches

All four are in `config/runtime.json` and not passed by Compose, so a reviewed PR changes production on the next release ([configuration](../configuration.md)):

- `TELEGRAM_LIVE_TYPING`: `off` sends no drafts, registers no Stop handler, and makes model requests byte-identical to before.
- `TELEGRAM_JOB_TOPICS`: `off` opens no new job topics. Jobs that already have one keep it and still get their finish mark.
- `QUIET_HOURS`: empty turns quiet hours off. There is no switch for the day-time tiers themselves.
- `/statusline off`, per owner, unpins and deletes the status line.

Everything else (presence, tiers, batching, controls, signals, `/btw`) has no switch; reverting it means reverting its commit.

## Follow-up and next iteration

- Full `kite run check`, independent review of the exact head, then merge and release on the owner's go-ahead.
- The device checklist above, starting with whether reactions reach the bot at all.
- After release: refused `finish_turn` counts in eager mode, and the `/btw` cache query above.
