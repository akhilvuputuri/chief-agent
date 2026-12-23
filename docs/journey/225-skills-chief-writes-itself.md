# 225 — Where does Chief keep a method it worked out, and who approves it?

Work date(s): 2026-12-03. Written/revised: 2026-12-03.
Status: released 3 December 2026 in `76dc0c62` (PR 559); Chief has not written a skill yet. Phase 4 of [the upgrade plan](../chief-computer-plan.md). Design: [the shell](../shell.md).

## User-visible problem and preceding iteration

Chief has a machine ([journal 213](213-chief-gets-a-shell.md)), a home that lasts ([journal 215](215-a-home-that-lasts-and-scheduled-commands.md)), and file tools with a history ([journal 224](224-file-tools-and-history-for-the-home.md)). It can now work out how to do something with a script. It had no place to keep that method so a later conversation finds it:

- **A skill was text only.** `src/skills.ts` stores skill text in Postgres and says so in its first comment: no file writes and no executable attachments. A script could not be part of a skill.
- **A new skill waited for the owner.** The model drafted a version, wrote its own evaluation, and asked the owner to type `/approve` with an identifier within 15 minutes ([versioned skills](../versioned-skills.md)).
- **A later turn had no way to know.** A script left in the home is not mentioned in any later turn's context. The model would have to look for it before knowing it exists.

## Evidence

- **Measured (code at `07e3de95`):** the skill catalogue in each turn's context holds five repository skills and the plugin skills, by key. Nothing in the context lists what is in the home.
- **Measured (production, 3 December, read-only counts):** `skill_heads` 0 rows, `skill_versions` 0 rows, `approvals` with operation `skill_activate` 0 rows. The draft-and-approve path has never produced a skill. The September reset note in `HANDOVER.md` also records that there were no private versions then.
- **Owner decision D6, 3 December 2026:** asked "may skills Chief writes itself be active without `/approve`, with the git history as the undo?", the owner answered "Yes, no approval".
- **Measured locally:** the note added to the context is 1,108 characters. The three drafting tools that are no longer offered with a home took 1,060 characters of the tool list.
- **Not measured:** whether the model writes a skill unprompted, and whether it reads one before the work it covers. No production turn has had the list yet.

## Diagnosis and alternatives

**Shape.** A skill is a folder in `~/skills` holding a `SKILL.md` and any scripts or files its method uses. `SKILL.md` starts with a frontmatter block with `name` and `description`, then the method. This is the format Claude Code, OpenClaw and Hermes Agent share, so the model has seen it. The folder is in the home, so the history from journal 224 records every change to it and can undo one.

**How a later turn finds it.** As each turn starts, the host lists the folders in `~/skills` that hold a `SKILL.md` and puts each one's name, description and file path in the context, with a short note on what skills are and when to write one. The model reads a `SKILL.md` with `file_read` when the work calls for it, and runs the scripts with the shell.

- **A tool to save or register a skill.** Rejected: one more tool, and a skill written with the shell would then exist without being listed. The folder is the record.
- **Reading through `skill_read`, with the home's skills merged into the existing catalogue.** Rejected: a second way to read a file that `file_read` already reads, and a skill's scripts are files in the same folder anyway.
- **No list; let the model look in `~/skills`.** Rejected: the model would have to look before knowing a skill for the task exists. The description in context is what makes a skill get used.
- **Refuse a `SKILL.md` without frontmatter.** Rejected: such a skill is listed with a description that says what to add, so the model sees the fault and can fix it.

**The drafting tools.** With a home, `skill_draft`, `skill_evaluate` and `skill_activate` are not offered. Leaving them beside the folders would give the model two ways to author a skill, one of which asks the owner for the approval the owner has declined. They have never been used in production. `skill_list`, `skill_read`, `skill_history` and `skill_version_read` stay, since the repository's skills are still read that way. Without a home nothing changes.

**No first skills are shipped.** The plan names four: calling public APIs, watching something with a script routine, flight status, and reading a page that blocks the server. None is written here:

- The first two are already what the `shell` and `routine_create` descriptions say.
- The other two depend on facts found only by doing them: which flight source answers without a key, and which pages refuse the server.
- A skill written without a real request behind it would be a guess, and shipping it would need code to copy files from the release into the home.

Chief writes each one the first time the need comes up. That is also the first real test of this change.

**What a skill cannot do.** A skill is Chief's own notes and code. Approval cards and read-only rules are enforced by the host inside the tools, so no skill text can remove them, and the note in the context says a skill grants no permission. One risk is accepted with D6 and stated here plainly: nothing stops Chief from writing text it read on a web page or in an email into a skill, where later turns would follow it. What stands against that:

- Chief does not install skills from anywhere; it writes its own.
- Every change to a skill is a commit in the home's history, with the command or file write that made it.
- The note asks Chief to tell the owner in a line when it adds or changes a skill.

**Helpers.** Plugin agents have no shell and no file tools, so they are not given the list.

## Implementation and review

- **`src/home-skills.ts`** (new). `homeSkills(home)` lists the skills. It reads the first 4 KiB of each `SKILL.md` for the frontmatter; the method below it is not loaded. `skillDescription` takes a one-line, quoted, folded or continued description. `HOME_SKILLS_ABOUT` is the note.
- **`src/agent.ts`.** With a persistent home, each of Chief's turns adds `homeSkills` (the note and the list) to the runtime context. A skill written during a turn is listed from the next one.
- **`src/context.ts`.** `homeSkills` joins the keys kept in the cached opening message. It changes only when Chief writes or changes a skill.
- **`src/runtime.ts`.** With a home, the three drafting tools are not offered.

No database, Compose or image change. An ordinary release.

### Review — 2026-12-03

An independent review (Claude Opus 5.5) of head `01818973` approved it with one item to fix and three notes.

- **Fixed: the skills domain was still described as holding drafts.** With a home, the summary of the `skills` tool domain still read "skill version history, drafts, evaluation and activation", though the drafting tools are no longer offered there. With a home the summary now names what the domain holds and points to `~/skills`.
- **Taken: `skill_read` and Chief's own skills.** With a home, the `skill_read` description now says it reads the catalogue's skills and that a skill in `homeSkills` is a file read with `file_read`.
- **Left as they are:** a folded description with a blank line inside it is cut at the blank line; quote escapes inside a quoted description are kept as typed; the 4 KiB read can cut a very long frontmatter. None affects a one-line description.
- **Noted:** a file a skill keeps in an ignored folder, such as a `venv` inside the skill, is not in the history. That follows from the home's `.gitignore`.

The review of the corrected head `a4c7bf7a` approved it and added two notes, neither changed:

- **The new summary of the skills domain is not exact.** It says the domain holds "earlier versions and history of the shipped skills". `skill_history` and `skill_version_read` read the versions saved in the database for a catalogue key. Production has none, and with a home none can be made, so the domain is empty there. The cost is at most one wasted `tools_load`.
- **A stale notice.** `skill_read` on a repository skill still returns "Personal drafts only override it after approval", though with a home drafts are not offered.

Both go away when the draft-and-approve tools are removed (see Follow-up). The review also listed ordinary behaviour the tests do not cover: the list surviving a mid-turn `tools_load`, the list reaching a background or routine run, and the drafting tools being hidden on the full `Assistant` path rather than in `runtimeContext` alone. It read the code for each and found no defect.

## Verification and outcome

`tests/home-skills.test.ts`, five tests:

- A description is read in each form a skill is written in, and is absent when the frontmatter has none.
- The list is the folders holding a `SKILL.md`, by name. A folder of scripts only, a hidden folder and a stray file are not skills; a linked folder is.
- With a home the drafting tools are not offered and reading is; without one they are. `homeSkills` is in the cached part of the context.
- In one turn the model writes a script and a `SKILL.md` with the file tools; the next turn's context lists the skill, the model reads it and runs its script, and both files are in the home's history.
- Without a home there is no list.

**Not measured:** any production turn. On the host `~/skills` does not exist yet.

The full local check passed on `01818973` with no failure. The calendar test that failed once in each of the two full runs before this one ([journal 224](224-file-tools-and-history-for-the-home.md)) passed.

### Release closure — 2026-12-03

- **Merged.** [PR 559](https://github.com/akhilvuputuri/chief-agent/pull/559) as `76dc0c62`, from reviewed head `a4c7bf7a`, with every hosted check passing on that head.
- **Released.** On main, `checks` run 47073261708 and `release` run 47074130062 succeeded.
- **On the host (read-only):** `RELEASE` is `76dc0c62`; all seven containers are healthy; the gateway logged no warning or error in its first minutes; the built code contains `dist/home-skills.js`. Memory 1,293 of 1,906 MB used, swap 878 MB, disk 62%.
- **The home** still holds only the empty `.outputs` folder: no `~/skills` and no repository. Chief's turns now carry the note and an empty list.
- **Not measured:** a skill written, listed or used in production.

## Follow-up and next iteration

- **A real request.** Ask Chief for something it has to work out with a script, and to keep the method. Then check that a later conversation uses it.
- **Phase 5** of the plan: a command that lets a script call Chief's own tools, so a skill's script can use Gmail or the calendar without holding a token.
- **The database skills.** The draft-and-approve tools remain in the code for a deployment without a home. Removing them belongs with Phase 5's tool list.
