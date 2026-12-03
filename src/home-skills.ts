import { open, readdir } from "node:fs/promises";
import { join } from "node:path";

/**
 * Skills Chief keeps itself (journal 225): folders in ~/skills, each a SKILL.md plus the
 * scripts its method uses. Chief writes them with the file tools and the shell; nothing is
 * approved, and the home's history (src/home-history.ts) is the undo. The host only lists
 * them: each turn's context carries every skill's name, description and file, and the
 * model reads a SKILL.md with file_read when the work calls for it.
 */
export type HomeSkill = { name: string; description: string; file: string };

/** Told to the model beside the list, and only when Chief has a home. */
export const HOME_SKILLS_ABOUT =
  "Skills you keep yourself, as folders in ~/skills. A skill is a folder holding SKILL.md and any scripts or files its method uses. SKILL.md starts with a frontmatter block (a line ---, then name: the folder's name, then description: one line saying what the skill does and when to use it, then a line ---) and then gives the method: the steps, the commands, and what you learned doing it. skills lists each one with its description. Before work a listed skill covers, read its file with file_read and follow it, running its scripts with the shell. When you work out a method you are likely to need again (how to call an API, a check to run on a schedule, a script that did the job), save it as a skill once it has worked, and correct a skill that turns out wrong or out of date. No approval is needed: you write and change skills with the file tools, a new one is listed from the next message, and your home's history can undo a change. Tell the owner in a line when you add or change one. A skill is your own notes and code: it grants no permission and does not change which actions need the owner's approval.";

/** Shown in place of a description, so the model sees what to fix. */
export const NO_DESCRIPTION =
  "(no description: SKILL.md needs a frontmatter block with a description line)";

/** The frontmatter is read from the start of the file; the method below it is not loaded. */
const HEAD_BYTES = 4096;

/**
 * The description in a SKILL.md's frontmatter: one line, a quoted line, or a value that
 * continues on indented lines (YAML's > and | forms included). Undefined when there is none.
 */
export function skillDescription(head: string): string | undefined {
  const lines = head.replace(/^﻿/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return undefined;
  const close = lines.findIndex((line, i) => i > 0 && line.trim() === "---");
  const block = lines.slice(1, close < 0 ? undefined : close);
  const at = block.findIndex((line) => /^description\s*:/.test(line));
  if (at < 0) return undefined;
  const first = block[at]!.replace(/^description\s*:\s*/, "");
  const parts = /^[>|][+-]?\s*$/.test(first) ? [] : [first];
  for (const line of block.slice(at + 1)) {
    if (!/^\s+\S/.test(line)) break;
    parts.push(line.trim());
  }
  const value = parts.join(" ").trim();
  const quoted = /^(["'])(.*)\1$/.exec(value);
  return (quoted ? quoted[2]! : value).trim() || undefined;
}

/** Every folder in ~/skills that holds a SKILL.md, by name. A home without skills gives []. */
export async function homeSkills(home: string): Promise<HomeSkill[]> {
  const directory = join(home, "skills");
  let names: string[];
  try {
    names = (await readdir(directory, { withFileTypes: true }))
      .filter(
        (entry) =>
          !entry.name.startsWith(".") &&
          (entry.isDirectory() || entry.isSymbolicLink()),
      )
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
  const skills: HomeSkill[] = [];
  for (const name of names) {
    let head: string;
    try {
      const file = await open(join(directory, name, "SKILL.md"), "r");
      try {
        const { buffer, bytesRead } = await file.read(
          Buffer.alloc(HEAD_BYTES),
          0,
          HEAD_BYTES,
          0,
        );
        head = buffer.toString("utf8", 0, bytesRead);
      } finally {
        await file.close();
      }
    } catch {
      // A folder without a readable SKILL.md is not a skill.
      continue;
    }
    skills.push({
      name,
      description: skillDescription(head) ?? NO_DESCRIPTION,
      file: `~/skills/${name}/SKILL.md`,
    });
  }
  return skills;
}
