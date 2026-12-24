# Bounded media processing

Issue #27 phase 2. The main agent starts the media agent with `agent_run(type="media")`, naming the attachmentIds or sourceIds in its brief (it was `media_delegate` before [coordinator agents](agents.md)), to have an isolated, read-only media specialist read images and stored documents. It reuses the specialist runner, traces and shared allocations from [research delegation](research-specialist.md); there is no new service, queue or database table.

## Why a specialist rather than direct vision

Before this change the main model received image bytes in every iteration of the turn that carried them. Now the coordinator never receives image bytes. Its message holds a note with a per-turn `attachmentId`; only the child model input carries the `image_url` part, once per child invocation. Image tokens are paid once for the specialist's short loop rather than on every coordinator step, raw content stays out of the coordinator's context, and a task-specific vision or document model can be configured with `MEDIA_MODEL` without changing the main model. The cost is one delegation round trip for even the simplest image question; PDF excerpts remain inline because deterministic extraction needs no model.

## Assignment and authority

`media_delegate(objective, context, attachmentIds, sourceIds)` takes one to four targets: current-turn image attachment IDs from the user's message note, and/or owner-scoped `research_sources` IDs (PDF text from intake, earlier `web_read` pages, or earlier image extractions). Unknown attachment IDs fail with an explicit message that images are available only during the turn they arrive. Foreign or missing sources are rejected before a child starts.

> **Update, 3 December 2026 ([journal 219](journey/219-a-sent-pdf-can-be-read.md)):** when `agent_run` for `media` names no ID that resolves, its error now says that a PDF sent in chat is a stored source read by the `sourceId` in its `[Attached PDF]` note, and that only images are limited to the turn they arrive. Before, it spoke only about images. A PDF the owner sends without a caption is no longer routed to the private vault on its content alone, so it reaches this path as an ordinary stored source.

The child receives the assignment, the image parts and a description of each stored document. It can use only `source_read`, `media_report` and `finish_turn`, and `source_read` is accepted only for the assigned source IDs. No web, email, calendar, memory or write operations exist in its tool set, and the dispatcher independently checks the live parent/child link and owner. Neither file content nor model arguments can widen that scope. The coordinator remains responsible for the user reply and for any authorized saves; the system prompt states that processing a file does not authorize saving its claims as memories or taking actions.

Limits per child: two minutes, six model calls, twelve tool calls, further bounded by the parent's remaining allocation with a small response reserve. Parent counters include child consumption; provider charges belong to the child run and are included in the parent's usage summary.

## Report contract and validation

`media_report` returns exactly one entry per assigned target with the exact `targetId`, `kind` (`image` or `document`), `status` (`complete`, `partial`, `blocked`), a summary, up to sixteen facts with a reference (page or image region) and qualitative confidence, document quotes, omissions and uncertainty. When the child stops without a validated report, the coordinator receives the same shape with every target blocked and empty facts, so consumers see one contract. Runtime checks: the target set matches the assignment exactly, kinds match, complete targets carry at least one fact, image targets carry no quotes, and every document quote occurs verbatim in that same stored source and the child actually read it with `source_read` in this run. These checks establish recorded access and exact quotation. They do not certify that a fact is a correct reading of an image or that a quote proves a conclusion; those remain model judgments retained for review.

> **Update, 25 December 2026 ([journal 263](journey/263-first-day-evidence.md)):** the number of facts and quotes and the length of every field are no longer limited, after a correct reading was refused because `omissions` had more than 600 characters.

## Attachment lifetime and storage policy

- Image bytes exist in process memory for the turn only. They are never written to conversation history, runtime checkpoints, memory sources, events or research sources. `research.model_input` traces replace image parts with a size placeholder.
- The specialist's image extraction (question, summary, facts, omissions, uncertainty) is stored as an owner-scoped `research_sources` row under `telegram:image/<sha256>/<name>` and returned as `extractionSourceId`, so later turns can `source_read` it. The image itself cannot be re-examined unless the user resends it.
- PDF text continues to be stored in full at intake, as before.
- Identical content and question within seven days reuse the stored result: the cache key is a hash of the normalized objective, the image content hashes, the source IDs and the media model identity, looked up in owner-scoped `media.processed` events marked reusable. Only reports whose targets are all complete or partial are reusable or stored as extractions; a blocked reading is returned to the coordinator but neither cached nor stored, so resending the file runs the specialist again. A cache hit records `media.cache_hit` and makes no model call. A different question, or a different media model, runs a new child.

Scanned PDFs without selectable text are still reported at intake; OCR and page rendering are not implemented.

## Model selection

The media agent's model comes from its tier in the model policy (`fast`, Gemini 3.8 Flash, by default; see [coordinator and agents](agents.md#models-and-effort)). `MEDIA_MODEL` is used only by a runtime built without a model factory, so it has no effect in production. Nothing verifies a model's vision or document capability before use; a provider that cannot accept image input fails with the existing provider error, which the specialist reports as incomplete. Validate a candidate model with a real photo and PDF before relying on it.

> **Update, 11 November 2026 ([journal 164](journey/164-claude-models-everywhere.md)):** the default agent tier is Claude Haiku 5.5, not Gemini 3.8 Flash.

## Trace inspection

Same private records as research delegation, with `role: "media"` in `research.child_started` and its `profile` holding the cache key, attachment hashes, sizes and source IDs. Parent-side `media.processed` carries the compact result and status; `media.cache_hit` links a reused result to its original child run. Successful `media_report` runtime calls hold the validated report. Start from an owner-scoped parent run, select children by `research.child_started` with that `parentRunId`, then read events, calls and charges for those IDs. Never paste model inputs, extractions or file content into CI logs or issues.

## Verification

`tests/media.test.ts` covers coordinator image isolation, child tool set and image parts, stored extraction and trace scrubbing, cache reuse across turns by content hash, blocked readings not being cached or stored, stale attachment and foreign source rejection, quote-before-read and out-of-assignment read enforcement, nested delegation denial, denied writes, a separately configured media model, and the incomplete fallback shape. Wrong-quote-after-read and kind-mismatch rejections are implemented and were confirmed by the reviewer's reproduction but are not in the committed suite. `tests/attachments.test.ts` and `tests/telegram.test.ts` cover intake and the persisted note. No paid model call was made; real-photo reading quality, provider vision support under price-first routing and actual cost per image remain to be observed in use.
