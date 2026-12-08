# Runtime protocol

`ModelAdapter.generate({messages, tools, reasoning, signal})` returns a normalized assistant message, tool calls and available model/provider/usage fields. The OpenRouter transport always includes medium reasoning and the configured price ceilings.

`Agent.run` receives the latest user request, prior history, explicit memories, runtime context and host-owned execution callbacks. It returns a natural reply, updated history and explicit stop reason. The host identity is never represented as model-selected tool arguments.

Each enabled Zod operation becomes its own model tool. `finish_turn` supplies a model-written reply and answer/awaiting_user/awaiting_approval reason. This is flow control, not a text template. Tool calls execute sequentially, after strict parsing and enabled-operation checks. Actual result messages are fed back into the loop.

> **Update, 7 December 2026 ([journal 236](journey/236-telegram-features.md)):** `finish_turn` has optional `choices`, `poll`, `request` and `copy` controls and a `reactOnly` acknowledgement; see [Telegram views](telegram-views.md). Cross-field rules are enforced on the schema (`controlRules`, `src/answer-controls.ts`). `ModelAdapter.generate` also takes `onToolInput` (streamed tool-input fragments, direct route only, used for live typing) and `replayScope` (used by `/btw`; see [model providers](model-providers.md)).

Gmail operations are read tools gated by the `gmail` availability flag. `gmail_search(query, pageToken?)` validates a query of at most 500 characters and returns triage metadata per hit; `gmail_thread(threadId)` and `gmail_read(messageId)` accept only hexadecimal identifiers, matching Gmail's own format, so a path-like value is rejected before any Gmail message request is made; the credential refresh and mailbox-identity check may already have run. All three are journalled as reads. Identifiers echoed inside a search response are validated again before they reach a URL, and a row keeps the identifiers that were requested rather than those echoed back. The adapter charges every underlying Gmail message request to the turn's run identifier and refuses beyond 40 with a non-retryable validation error, so the ceiling holds without depending on model judgement (see [Google integrations](google-integrations.md)).

Library operations are read tools gated by availability flags: `library_check` and `library_availability` on `library`, `library_shelf` on `libraryAccount` (encrypted identity configured). Library writes are never model tools: `/library link` and `/library revoke` are host commands that create approval cards, and only the authenticated `lib:` Telegram callback executes them. The client enforces host pinning, pacing and neutral error wording (see [library](library.md)).

The production Fastify server exposes only `/healthz`; `/internal/tools` and the Python callback protocol have been removed. Telegram is the authenticated client. A future web or realtime-voice client should reuse the normalized runtime boundary and provide its own authenticated owner scope.

> **Update, 15 November 2026 ([journal 196](journey/196-chief-stopped-listening.md)):** `/healthz` reports Telegram intake as well as liveness; see [deployment](deployment.md).
