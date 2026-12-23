# 222 — Where does a file the owner sends go, and how does Chief send one back?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: released 3 December 2026 in `8b2fb408` (PR 554); no file has been sent to or from Chief in production yet. Phase 3 ("Bridges") of [the upgrade plan](../chief-computer-plan.md). Design: [the shell](../shell.md), [file space and file tools](../email-search.md#file-space-and-file-tools).

## User-visible problem and preceding iteration

[Journal 215](215-a-home-that-lasts-and-scheduled-commands.md) gave Chief a home directory that lasts. Three things still kept files apart from it:

- **A file the owner sent never reached the machine.** A photo went to the media helper for one turn and was then gone. A PDF became extracted text. Any other type (a spreadsheet, a Word document, a ZIP, a CSV) was refused with "I can read photos, image files and PDF documents", and a scanned PDF was refused too.
- **A file the shell made could not be sent.** `file_send` took only handles from the file space, and the shell could not put anything there.
- **A file a tool made could not be worked on.** An email attachment, a browser download or a printed PDF sat in the gateway's memory for an hour, where the shell could not read it.

## Evidence

- **Measured (code at `01f33513`):**
  - `src/telegram.ts` replies with a refusal for every document that is not an image or a PDF, and for a PDF with no selectable text.
  - `src/file-space.ts` holds files in memory per owner, drops them an hour after last use, and `src/protocol.ts` accepts only its handles (`f-` and twelve hex digits) as a `fileId`.
  - No tool takes a path, and the shell's home is not visible to the file tools.
- **Not measured:** how often the owner sends a file type that was refused. No trace was read for this change.

## Diagnosis and alternatives

The file space and the home were two places for the same thing, and only one of them was a real directory.

- **Add tools to copy between the two** (`file_export`, `file_import`). Rejected: two more tools and a copy step for every file, to keep a memory store that the home makes unnecessary.
- **Keep the memory space and let tools also take paths.** Rejected: a file a tool made would still vanish after an hour and still be out of the shell's reach.
- **Make the file space a directory in the home, and a `fileId` a path.** Chosen. The tools keep their names and shapes, and every file is one the shell can see.

## Implementation and review

**The file space is `~/files` when there is a home** (`src/file-space.ts`)

- `FileSpace` takes the home as an optional second argument. `src/main.ts` passes it when the shell's home is the persistent volume.
- `put` writes the file to `~/files/<name>`, adding " (2)", " (3)" when the name exists, and returns its path as the `fileId`. Nothing is held in memory and nothing expires.
- `get` reads a file by its path: absolute, relative to the home, or with `~/`. So `file_send`, `file_save`, `file_zip`, `file_merge` and the browser's `open` with a `fileId` all work on any file, including one the shell made.
- `list` shows `~/files`.
- Without a home, the in-memory space works as before.
- `src/protocol.ts`: a `fileId` is any string of up to 1,000 characters, since it may be a path.

**Files the owner sends are kept in `~/inbox`** (`src/telegram.ts`, `src/attachments.ts`)

- A photo or image, and a PDF on the ordinary path, are saved there as well as handled as before; the message the model reads says where the file is.
- Any other document type is no longer refused: it is downloaded (up to 20 MB, the most Telegram serves to a bot), saved, and the model is told its name, type, size and path, and to read it with the shell.
- A PDF with no selectable text is no longer refused either: the model gets the file and the fact that it is probably scanned.
- An invoice PDF taken by the private path still goes only to the encrypted vault. It is not copied to the home.
- Without a home, or when the file cannot be saved, everything behaves as before, including both refusals.

**What the model is told** (`src/runtime.ts`, `src/tools.ts`, `src/browser-tool.ts`, two skills)

- With a home, the five file tools are described by paths: tools write to `~/files`, files stay until removed, the shell can change them, any file's path is a `fileId`, and what the owner sends is in `~/inbox`.
- The `browser` and `gmail_attachment` descriptions gain one sentence saying the same.
- The notes a tool returns with a new file say it was written to `~/files`.
- The skills `core/email-search` and `core/browsing-and-files` gain one paragraph; the core plugin's pin in `plugins/registry.json` changes with them.

Tests: `tests/file-tools.test.ts` (a tool's file written to `~/files` and read back by path with its source; the same name written beside the first; a file elsewhere in the home read by absolute, relative and `~/` paths; a change made on disk seen by the tools; a missing path, a directory, an empty file and one over 20 MiB refused with the reason; `saveInbound`; files the shell made sent through `file_send` and zipped into `~/files`; the tool descriptions for each kind of home). `tests/telegram.test.ts` (with a home: a photo, a PDF, a scanned PDF and a Word document each saved in `~/inbox` and reaching the model with the path, nothing refused, and a second file of the same name kept beside the first; without a home: the earlier behaviour, unchanged).

Review (3 December, Claude Opus 5.5, head `2a2ec63f`): approved, with one should-fix item and nits. All taken unless noted.

- **A file too large to download got the wrong reply.** With a home, a 30 MB Word document fell through to the general failure message, which speaks of images and PDFs. It is now refused before any download with its size and the 20 MB that Telegram serves.
- **Nits taken:**
  - a tool's file keeps the type the tool gave it, so an email attachment named without an ending still opens in the browser as the PDF it is;
  - a scanned PDF is recorded as `document.unreadable` only, as it was when it was refused;
  - two ids that name one file (`report.pdf` and its absolute path) send, zip or merge it once;
  - tests for a home that cannot be written (each file handled as it is without a home) and for the size refusal.
- **Noted, not tested:** that an invoice PDF on the private path is not copied to the home. The Telegram test has no vault; the code path does not call the save.

The corrected head was reviewed again; see the release closure.

## Verification and outcome

- **Tested:** see the release closure once recorded.
- **Not measured:** a real file sent from Telegram in production, or a file sent back from the home.
- **Known limits of this step:**
  - **20 MiB a file through the file tools.** A file's bytes pass through the gateway's memory on the way to Telegram or the vault, on a 2 GB host. Larger files stay usable from the shell.
  - **Only photos and documents are kept.** A video, an audio file or a sticker sent as such is handled as before. Voice notes are still transcribed and not saved.
  - **A picture in the home is not something the model can look at.** The media helper still reads the attached image during the turn it arrives.
  - **Where a file came from is forgotten on restart.** The path stays; the note such as `gmail:primary:<message>:<part>` is kept in memory only, and a file kept in the vault later is recorded as coming from its path.
  - **Nothing removes old files** in `~/inbox` or `~/files`. The disk has 22 GB free; the tool description asks Chief to remove large files it no longer needs.
  - **One home.** The directory is not divided by owner. Chief has one owner.

### Release closure — 2026-12-03

[PR 554](https://github.com/akhilvuputuri/chief-agent/pull/554) merged as `8b2fb408`. An independent review (Claude Opus 5.5) approved head `2a2ec63f` with one should-fix item and then the corrected head `8f3ee984`. Every PR check passed on that head. On main, `checks` run 47028926715 and `release` run 47029533214 succeeded.

Measured on the host over SSH after the release:

- `RELEASE` is `8b2fb408`, all seven containers are healthy, and the gateway logged no warning or error in its first minutes.
- The gateway's built code contains the new file note, and `CHIEF_HOME` is `/home/chief`. The home holds only `.outputs`: no `inbox` or `files` directory exists until a file arrives or a tool writes one.

Not measured: a file sent to Chief in Telegram, or one sent back, in production. No owner message arrived in that window.

Noted by the second review and not changed in this release: a tool's file keeps the type the tool gave it even when that type is the generic `application/octet-stream`, so a browser download named `chart.png` is listed with the generic type and the browser will not open it as an image. The in-memory space behaved the same way. The change that follows ([journal 223](223-the-backup-held-the-dump-in-memory.md)) guesses the type from the name in that case.

## Follow-up and next iteration

- A real test: send Chief a spreadsheet and ask for a figure from it, and ask for a file back.
- File tools beside the shell (read, write, edit), history for the home, and its backup (rest of Phase 3).

> **Update, 3 December 2026:** the file tools and the history are built in [journal 224](224-file-tools-and-history-for-the-home.md). A backup of the home is not; that journal says why.
