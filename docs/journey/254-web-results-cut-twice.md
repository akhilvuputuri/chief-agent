# 254 — Why did the model see a third of a page and a pointer past the rest?

Work date(s): 2026-12-23. Written/revised: 2026-12-23.
Status: tested, not released. Design: [observation storage and context](../runtime-hardening.md#observation-storage-and-context).

> **Update, 24 December 2026 ([release closure](#release-closure--24-december-2026)):** released on 23 December (UTC) in `abfbdb57` (PR 604). Its effect in production is not yet measured.

## User-visible problem and preceding iteration

[Journal 212](212-helpers-work-within-the-parents-allocation.md) stored long web pages whole and gave `web_read` a `nextOffset`, so the rest could be read with `source_read`. A review of two weeks of use found that the model was still shown only the first 8,000 characters of most pages. On the longest one, the pointer sent it past 16,000 characters it had never seen. Search results lost their ends the same way.

This is the third case of one fault: the [mail redesign](204-email-search-redesign.md) and the [shell and `file_read`](224-file-tools-and-history-for-the-home.md) had each needed their own projection limits.

## Evidence

**Measured** (production records, 9–23 December 2026):

- 7 of 9 `web_read` results were over 8,000 characters, and all 7 reached the model as exactly 8,000.
- One of them (run `d8fdc909`) was a 55,101-character page shown with `nextOffset: 24000`. Following it skips characters 8,000 to 24,000.
- The other 6 said `truncated: true` with no offset. One was continued in the same run, with an extra call (`18d6541e`).
- Two later turns opened stored pages again from the start (`46beacb8`, `ba043fdd`).
- 8 of 21 coordinator searches and 1 helper search were cut to 8,000 characters. 3 of the 8 lost their third result entirely.

**Not established:** whether any final answer was wrong because of it.

## Diagnosis and alternatives

Three places cut the same text, and the pointer was computed between them:

1. `src/providers.ts` kept the first 24,000 characters.
2. `src/tools.ts` stored the whole page and set `nextOffset` from that length.
3. `projectObservation` (`src/observations.ts`) then cut `content` to its default 8,000 and left `nextOffset` alone.

The existing test checked the tool's result, not what the model receives, so it passed.

Alternatives not taken:

- **Recompute `nextOffset` in the projection.** The pointer would be right, but the second cut would stay and most pages would need a second model call.
- **Return whole pages of any length.** A provider response may be 500,000 bytes. The source is stored and can be paged, so one page size stays.
- **Raise the default for every tool.** In the window no other tool on the default limits returned a result that they cut.

## Implementation and review

- `src/observations.ts`: `web_read`, `source_read` and `web_search` are not cut by the projection.
- `src/providers.ts`: one page size, `SOURCE_PAGE_CHARS` (24,000), is the only cut on a page. A search is no longer cut at 24,000, where a pointer could not have helped because a search is not a stored source. The provider's result count and the 500,000-byte response bound are unchanged.
- `src/tools.ts`: `source_read` uses the same page size instead of 8,000, so a 55,000-character page takes 3 reads instead of 7.
- `src/media.ts`: the note on a stored document no longer states the old page size.

## Verification and outcome

**Tested** in `tests/core.test.ts`, on the projected result and for both page providers:

- Pages of 7,000 to 55,000 characters, including both sides of the 24,000 limit. The first read plus the `source_read` continuations equals the stored page, and each offset equals the length already read.
- Three search results of about 15,000 characters each all arrive whole.

**Cost (estimate from the review, not measured after the change):** at most 16,000 more characters per page read, about 3 cents on the main model.

**Not measured:** any effect on answers, on repeat reads, or in production.

### Release closure — 24 December 2026

- **Merge.** [PR 604](https://github.com/akhilvuputuri/chief-agent/pull/604) was merged as `abfbdb57`. An ordinary release: no database or Compose change.
- **Review.** Independent review (a Claude Opus subagent that did not write the change, reading by SHA and running no tests) gave APPROVE on the merged head `4fd8d7ea`, with no blocking finding.
- **Release.** Run 51373046067 deployed `abfbdb57`; it finished at 15:48 UTC on 23 December.
- **Host.** Reported by the operator session, which read the host after the release: the release identifier was `abfbdb57`, the gateway was healthy, and there were no error-level log lines in the first minutes.
- **Not yet measured.** Any page or search read in production since the release. To check later: the three comparisons in [follow-up](#follow-up-and-next-iteration).

## Follow-up and next iteration

After release, compare stored results with the tool messages the model received:

- For pages up to 24,000 characters, `web_read` messages with `truncated: true` should be zero, and stored and shown lengths equal.
- `web_search` messages with `truncated: true` should be zero.
- Count `source_read` calls at offset 0 on a page read earlier in the same conversation.

`source_read` still has the generic tool description in `src/runtime.ts`. The result itself names it and the offset.

> **Update, 24 December 2026 ([journal 251](251-what-chief-is-told-about-its-tools.md)):** `source_read` has its own description since `d0c544b2` (PR 615), which names the page size and `nextOffset`.
