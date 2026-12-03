import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migratedPGlite } from "./helpers/pglite.js";
import type { Database } from "../src/db.js";
import { Assistant } from "../src/agent.js";
import { CustomAgent } from "../src/custom-agent.js";
import type { ModelAdapter } from "../src/model.js";
import { JobTools } from "../src/tools.js";
import { runtimeContext } from "../src/runtime.js";
import { splitRuntimeContext } from "../src/context.js";
import { ShellTool } from "../src/shell-tool.js";
import {
  HOME_SKILLS_ABOUT,
  NO_DESCRIPTION,
  homeSkills,
  skillDescription,
} from "../src/home-skills.js";

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), "chief-skills-")));
const remove = (path: string) =>
  rmSync(path, { recursive: true, force: true, maxRetries: 3 });
const skill = (home: string, name: string, text: string) => {
  mkdirSync(join(home, "skills", name), { recursive: true });
  writeFileSync(join(home, "skills", name, "SKILL.md"), text);
};

test("a SKILL.md's description is read from its frontmatter in the forms a skill is written in", () => {
  assert.equal(
    skillDescription(
      "---\nname: flight-status\ndescription: Check a flight's gate and delay. Use when the owner names a flight.\n---\n# Method\n",
    ),
    "Check a flight's gate and delay. Use when the owner names a flight.",
  );
  assert.equal(
    skillDescription('---\ndescription: "Quoted: with a colon"\n---\n'),
    "Quoted: with a colon",
  );
  assert.equal(
    skillDescription("---\ndescription: 'Single quoted'\nname: x\n---\n"),
    "Single quoted",
  );
  // YAML's folded and literal forms, and a plain value continued on indented lines.
  assert.equal(
    skillDescription(
      "---\nname: x\ndescription: >\n  Watch a page\n  for a change.\nlicense: none\n---\n",
    ),
    "Watch a page for a change.",
  );
  assert.equal(
    skillDescription("---\ndescription: |-\n  Line one\n  line two\n---\n"),
    "Line one line two",
  );
  assert.equal(
    skillDescription("---\ndescription: Starts here\n  and goes on\n---\n"),
    "Starts here and goes on",
  );
  // Windows line endings and a byte-order mark.
  assert.equal(
    skillDescription("﻿---\r\nname: x\r\ndescription: Works\r\n---\r\n"),
    "Works",
  );
  // A description cut off by the end of what was read is still shown.
  assert.equal(
    skillDescription("---\ndescription: No closing line"),
    "No closing line",
  );
  // Nothing to show.
  assert.equal(skillDescription("# Just a heading\n"), undefined);
  assert.equal(skillDescription("---\nname: x\n---\n"), undefined);
  assert.equal(skillDescription("---\ndescription:\n---\n"), undefined);
  // A description line in the method below the frontmatter is not the description.
  assert.equal(
    skillDescription("---\nname: x\n---\ndescription: not this\n"),
    undefined,
  );
});

test("the skills in a home are its folders in ~/skills that hold a SKILL.md, by name", async () => {
  const home = temp();
  try {
    // No ~/skills yet.
    assert.deepEqual(await homeSkills(home), []);
    skill(
      home,
      "watch-a-page",
      "---\nname: watch-a-page\ndescription: Watch a page for a change with a scheduled command.\n---\nSteps.\n",
    );
    skill(
      home,
      "flight-status",
      "---\nname: flight-status\ndescription: Check a flight.\n---\n",
    );
    skill(home, "no-frontmatter", "# Notes\nNo frontmatter here.\n");
    // A long method below the frontmatter is not read into the list.
    skill(
      home,
      "long",
      `---\ndescription: Long one.\n---\n${"method line\n".repeat(5000)}`,
    );
    // Not skills: a folder with scripts only, a hidden folder, a file in ~/skills.
    mkdirSync(join(home, "skills", "scripts-only"));
    writeFileSync(join(home, "skills", "scripts-only", "run.py"), "print(1)\n");
    skill(home, ".drafts", "---\ndescription: Hidden.\n---\n");
    writeFileSync(join(home, "skills", "README.md"), "notes\n");
    // A skill kept elsewhere and linked in is listed under the link's name.
    mkdirSync(join(home, "elsewhere"));
    writeFileSync(
      join(home, "elsewhere", "SKILL.md"),
      "---\ndescription: Linked in.\n---\n",
    );
    symlinkSync(join(home, "elsewhere"), join(home, "skills", "linked"));
    assert.deepEqual(await homeSkills(home), [
      {
        name: "flight-status",
        description: "Check a flight.",
        file: "~/skills/flight-status/SKILL.md",
      },
      {
        name: "linked",
        description: "Linked in.",
        file: "~/skills/linked/SKILL.md",
      },
      {
        name: "long",
        description: "Long one.",
        file: "~/skills/long/SKILL.md",
      },
      {
        name: "no-frontmatter",
        description: NO_DESCRIPTION,
        file: "~/skills/no-frontmatter/SKILL.md",
      },
      {
        name: "watch-a-page",
        description: "Watch a page for a change with a scheduled command.",
        file: "~/skills/watch-a-page/SKILL.md",
      },
    ]);
    // ~/skills being a file is the same as having none.
    const other = temp();
    try {
      writeFileSync(join(other, "skills"), "not a folder\n");
      assert.deepEqual(await homeSkills(other), []);
    } finally {
      remove(other);
    }
  } finally {
    remove(home);
  }
});

test("with a home, the drafts that wait for /approve are not offered; reading the shipped skills still is", () => {
  const names = (availability: Record<string, boolean>) =>
    runtimeContext(availability, null).tools.map((t) => t.name);
  const drafting = ["skill_draft", "skill_evaluate", "skill_activate"];
  const withHome = names({ shell: true, shellHome: true });
  const scratch = names({ shell: true });
  for (const name of drafting) {
    assert.ok(!withHome.includes(name), name);
    assert.ok(scratch.includes(name), name);
    assert.ok(names({}).includes(name), name);
  }
  for (const name of [
    "skill_list",
    "skill_read",
    "skill_history",
    "skill_version_read",
  ])
    assert.ok(withHome.includes(name), name);
  // What the model is told matches what is offered: the skills domain no longer promises
  // drafts with a home, and skill_read points to file_read for Chief's own skills.
  const loadable = (availability: Record<string, boolean>) =>
    JSON.parse(runtimeContext(availability, null, undefined, new Set()).context)
      .toolDomains.loadable.skills as string;
  assert.doesNotMatch(
    loadable({ shell: true, shellHome: true }),
    /draft|activat/,
  );
  assert.match(loadable({ shell: true, shellHome: true }), /~\/skills/);
  assert.match(loadable({ shell: true }), /drafts, evaluation and activation/);
  const read = (availability: Record<string, boolean>) =>
    runtimeContext(availability, null).tools.find(
      (t) => t.name === "skill_read",
    )!.description;
  assert.match(read({ shell: true, shellHome: true }), /homeSkills.*file_read/);
  assert.doesNotMatch(read({ shell: true }), /homeSkills/);
  // The list is part of the prefix that repeats from call to call, not of the per-call state.
  const { stable, current } = splitRuntimeContext(
    JSON.stringify({
      availability: {},
      skillCatalogue: [],
      homeSkills: { about: HOME_SKILLS_ABOUT, skills: [] },
      work: null,
    }),
  );
  assert.deepEqual(Object.keys(JSON.parse(stable)), [
    "availability",
    "skillCatalogue",
    "homeSkills",
  ]);
  assert.deepEqual(Object.keys(JSON.parse(current)), ["work"]);
});

test("Chief writes a skill with its script in one turn, and the next turn lists it", async () => {
  const home = temp();
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  const call = (name: string, args: unknown) => ({
    message: {
      role: "assistant" as const,
      content: null,
      tool_calls: [
        {
          id: randomUUID(),
          type: "function" as const,
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    },
  });
  const steps = [
    call("file_write", {
      path: "skills/flight-status/check.py",
      content: "import sys\nprint('on time', sys.argv[1])\n",
    }),
    call("file_write", {
      path: "skills/flight-status/SKILL.md",
      content:
        "---\nname: flight-status\ndescription: Check a flight's status by its number. Use when the owner names a flight.\n---\nRun `python3 ~/skills/flight-status/check.py SQ321`.\n",
    }),
    { message: { role: "assistant" as const, content: "Saved a skill." } },
    // The next turn: read the skill and run its script.
    call("file_read", { path: "~/skills/flight-status/SKILL.md" }),
    call("shell", {
      command: "python3 ~/skills/flight-status/check.py SQ321",
    }),
    { message: { role: "assistant" as const, content: "On time." } },
  ];
  // The runtime context each model call was given, and each tool result.
  const contexts: any[] = [];
  const results: any[] = [];
  let n = 0;
  const model: ModelAdapter = {
    generate: async (input) => {
      const text = input.messages
        .map((m) => (typeof m.content === "string" ? m.content : ""))
        .join("\n");
      contexts.push(text);
      // After a step that called a tool, the newest tool message is that call's result.
      if (n && "tool_calls" in steps[n - 1]!.message)
        results.push(
          JSON.parse(
            String(input.messages.findLast((m) => m.role === "tool")?.content),
          ),
        );
      return steps[n++]!;
    },
  };
  const tools = new JobTools(
    db,
    { call: async () => ({}) },
    // gmail … google, then the shell.
    ...(Array(24).fill(undefined) as []),
    new ShellTool(home, true),
  );
  const assistant = new Assistant(db, new CustomAgent(model), tools, {
    web: true,
    delegation: false,
    shell: true,
    shellHome: true,
  });
  try {
    assert.equal(
      await assistant.respond("owner", "work out flight status and keep it"),
      "Saved a skill.",
    );
    // Before any skill exists the model is told where skills go, and the list is empty.
    assert.ok(contexts[0].includes("Skills you keep yourself"));
    assert.ok(contexts[0].includes('"skills":[]'));
    assert.ok(!contexts[0].includes("flight-status/SKILL.md"));
    assert.match(results[1].result.commit, /^[a-f0-9]{7,}$/);
    const before = contexts.length;
    assert.equal(
      await assistant.respond("owner", "is SQ321 on time?"),
      "On time.",
    );
    const next = contexts[before]!;
    assert.ok(
      next.includes(
        JSON.stringify({
          name: "flight-status",
          description:
            "Check a flight's status by its number. Use when the owner names a flight.",
          file: "~/skills/flight-status/SKILL.md",
        }),
      ),
    );
    assert.match(results[2].result.text, /python3 ~\/skills\/flight-status/);
    assert.equal(results[3].result.stdout, "on time SQ321\n");
    // Both files are in the home's history, which is the undo.
    assert.deepEqual(
      execFileSync("git", ["-C", home, "ls-files", "skills"], {
        encoding: "utf8",
      })
        .trim()
        .split("\n"),
      ["skills/flight-status/SKILL.md", "skills/flight-status/check.py"],
    );
  } finally {
    await pg.close();
    remove(home);
  }
});

test("without a home there is no list of Chief's own skills", async () => {
  const scratch = temp();
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  let seen = "";
  const model: ModelAdapter = {
    generate: async (input) => {
      seen = JSON.stringify(input.messages);
      return { message: { role: "assistant" as const, content: "Hello." } };
    },
  };
  const tools = new JobTools(
    db,
    { call: async () => ({}) },
    ...(Array(24).fill(undefined) as []),
    new ShellTool(scratch),
  );
  const assistant = new Assistant(db, new CustomAgent(model), tools, {
    web: true,
    delegation: false,
    shell: true,
  });
  try {
    assert.equal(await assistant.respond("owner", "hello"), "Hello.");
    assert.ok(!seen.includes("homeSkills"));
    assert.ok(seen.includes("skillCatalogue"));
  } finally {
    await pg.close();
    remove(scratch);
  }
});
