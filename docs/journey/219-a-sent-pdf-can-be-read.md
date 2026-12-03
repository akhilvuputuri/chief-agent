# 219 — Can Chief read every PDF the owner sends, and tell a bot check from a page?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: tested, not released. Branch `fix/readable-documents`, for [issue 510](https://github.com/akhilvuputuri/chief-agent/issues/510).

## User-visible problem and preceding iteration

Two cases where what Chief believed it read differed from what it could read.

1. The owner sent PDFs without a caption, wanting dates from them put in the calendar. Chief classed them as invoices, kept them in the private gathering vault, and then could not open them with its document reader. The reader's error spoke about images. Chief fell back to searching email and said the PDFs could not be read.
2. A web read returned a "verify you are human" page as a successful read. Once Chief then credited a source it had never actually read.

The Telegram PDF intake comes from the gathering work ([gathering](../gathering.md)); the file space, browser and Gmail attachment reading from [journal 204](204-email-search-redesign.md); the coordinator's own `web_read` from [journal 212](212-helpers-work-within-the-parents-allocation.md).

## Evidence

- **Reported** (issue 510, from reading production traces of 30 October to 13 November 2026 in agentwatch: 132 traces, 63 owner turns):
  - Problem 1: 2 turns, traces `25d09d0b` and `66f74118`. Both PDFs were travel documents with no caption.
  - Problem 2: 3 cases, traces `9bb7c369`, `4a7ab46c` (twice) and `e14bcc74`, identified by reading the returned text. Medium confidence.
- **Tested** (code reading on `origin/main` at `4ce7d90b`): `privateInvoiceIntake` in `src/gathering/facts.ts` returned true for any PDF whose text had an invoice-like heading, at least one amount and at least one date, with no caption and no active collection. `src/telegram.ts` then stored it with `vault.inbound` and put only invoice clues and an `artifactId` in the message. The media path in `src/agents.ts` resolves this turn's image attachments and owner `research_sources` rows, not vault artifacts, and its error said "Images can be read only during the turn they arrive". `WebTools.call` and the `web_read` dispatcher in `src/tools.ts` stored whatever text came back as a source; nothing looked at what the text was.

## Diagnosis and alternatives

Problem 1. The cause is routing on content alone: travel bookings, hotel folios and tickets often carry an invoice heading, totals and dates. The vault is for what the owner asked to gather, and the owner had not asked. Alternatives considered:

- Route to the vault only on the owner's word (caption) or an active collection. Chosen: the smallest change, and it gives the wanted outcome on today's code, since the ordinary document path already stores the text as an owner source and the reader and `source_read` can open it in the turn.
- Also keep the extracted text of vaulted PDFs as a readable source. Not chosen: it would put invoice text into history for PDFs the owner did ask to keep private, which the vault exists to avoid.

The caption words that still route to the vault (invoice, receipt, billing statement, gather, collect) are unchanged. A PDF captioned, for example, "read the dates from this receipt" still goes to the vault and is then readable only through gathering. Hypothesis: that is rare; it was not seen in the issue's traces.

Problem 2. Nothing in the read path recognised an interstitial. The fix matches a few common bot-check phrases on a short page (under 3,000 characters), so a long article that mentions such a phrase is still a page. Not a classifier, and not exhaustive.

## Implementation and review

- `src/gathering/facts.ts`: `privateInvoiceIntake` returns `explicitFinancial || active`; the content-only branches are gone. The resume/CV exclusion is unchanged.
- `src/agents.ts`: the media error now says that a PDF sent in chat is a stored source read by the `sourceId` in its `[Attached PDF]` note, and that only images are limited to their turn.
- `src/providers.ts`: `botCheckPage(text)`.
- `src/tools.ts`: `web_read` throws a `ToolValidationError` starting `Blocked:` for a bot-check page and stores nothing. The call is not a success, so the quote checks (which need a successful read that returned the `sourceId`) and the investigation evidence check (successful `web_read` URLs) cannot credit it.
- `src/public-browser/client.ts`: a browser `read` of a bot-check page returns the text with a `blocked` notice and no `sourceId`, and stores nothing, as for text read after a script.
- Dated notes in [gathering](../gathering.md), [media specialist](../media-specialist.md) and [public browser](../public-browser.md).

Independent review: pending.

## Verification and outcome

- **Tested** (`kite test` on `tests/core.test.ts`, `tests/gathering.test.ts`, `tests/agents.test.ts`, `tests/public-browser.test.ts`, `tests/media.test.ts`, `tests/telegram.test.ts`: 97 tests, 97 pass):
  - an invented uncaptioned travel PDF text with an invoice heading, amount and dates is not vault intake; it is with an invoice caption or an active collection; a resume caption still excludes it;
  - the media error for an unresolved ID names the PDF `sourceId` route;
  - `web_read` of an invented Cloudflare-style page fails with `Blocked:` and adds no source; a long article mentioning the phrase is still stored;
  - a browser `read` of a bot-check page returns `blocked`, no `sourceId`, and stores nothing.
- **Not verified:** a real Telegram turn with an uncaptioned PDF on the released build; how often real interstitials use wording outside the matched phrases; whether Tavily's extract output (JSON, when `TAVILY_API_KEY` is set) ever carries a bot-check page in a form the check sees. Without that key the Jina reader path is used; which one production uses was not checked.

### Release closure — 3 December 2026

[PR 548](https://github.com/akhilvuputuri/chief-agent/pull/548) took three heads.

- `78100a27`: independent review (Claude Opus 5.5) **requested changes**. The bot-check phrase "press and hold" also matched an ordinary short help page ("press and hold the side button"), which `web_read` would then have refused as blocked. It also noted the reader's new error text was wrong for a PDF filed as an invoice.
- `965bc6e1`: the phrase became "press and hold to confirm" with a test for both cases, and the error text names both kinds of note. **Approved.** Hosted CI then failed: `scripts/gathering-boundaries.test.mjs` still asserted the old rule (an uncaptioned PDF with an invoice heading, number and date goes to the vault), which no implementer run had covered.
- `a958f70c`: that test now states the new rule (a caption still sends an invoice to the vault whoever issued it; content alone does not). **Approved**, with the reviewer's judgement that this is a product routing rule and not one of the boundaries `AGENTS.md` reserves for the owner.

Merged as `be32b61f`, live since `be32b61f` (release run 47018117405). Read back from the host at 02:21 UTC: `RELEASE` is `be32b61f` and the gateway is healthy. No owner turn or nightly run had used the change when this was written, so nothing here is measured in production yet.

What the owner gives up, as the reviewer stated it: an uncaptioned invoice's text, up to 6,000 characters, now goes into history; its original file is not kept, so it has no `artifactId` and a later invoice gathering cannot use it without a resend with a caption. Not changed: `strongFinancial` in `src/gathering/facts.ts` now matters only to the resume exception.

## Follow-up and next iteration

After release: one uncaptioned PDF in a real chat, read in the same turn; watch the weekly review for `Blocked:` results and for interstitials that still pass as pages.
