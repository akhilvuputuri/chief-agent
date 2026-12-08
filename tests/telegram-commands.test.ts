import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { closeAfter, migratedPGlite } from "./helpers/pglite.js";
import type { Database } from "../src/db.js";
import { telegram } from "../src/telegram.js";
import { readConfig } from "../src/config.js";
import { Assistant } from "../src/agent.js";
import { JobTools } from "../src/tools.js";
import {
  ownerCommands,
  syncCommands,
  unlistedCommands,
} from "../src/telegram-commands.js";
import { asideCommand } from "../src/aside.js";

/** Every slash command the message handler in src/telegram.ts names, read from its source. */
async function handledCommands() {
  const source = await readFile(
    new URL("../src/telegram.ts", import.meta.url),
    "utf8",
  );
  const names = new Set<string>();
  // Regex literals such as /^\/(status|continue)(?: …)?$/ and /^\/google$/i.
  for (const m of source.matchAll(/\/\^\\\/\(?([a-z|]+)/g))
    for (const name of m[1]!.split("|")) names.add(name);
  // String literals such as "/roles" and command === "/app".
  for (const m of source.matchAll(/"\/([a-z]+)"/g)) names.add(m[1]!);
  // /btw is parsed by asideQuestion (src/aside.ts), which owns its pattern.
  if (source.includes("asideQuestion(typed)")) names.add(asideCommand.command);
  return names;
}

test("the command menu lists every command the handler accepts, except the documented few", async () => {
  const handled = await handledCommands();
  const menu = ownerCommands.map((c) => c.command);
  assert.equal(new Set(menu).size, menu.length, "no duplicates");
  assert.deepEqual(
    [...menu, ...Object.keys(unlistedCommands)].sort(),
    [...handled].sort(),
  );
  for (const c of ownerCommands) {
    assert.match(c.command, /^[a-z0-9_]{1,32}$/);
    assert.ok(c.description.length >= 1 && c.description.length <= 256);
  }
  // OpenClaw's menu failed near 5,700 characters; stay far below.
  const total = ownerCommands.reduce(
    (n, c) => n + c.command.length + c.description.length,
    0,
  );
  assert.ok(total < 1500, `menu text is ${total} characters`);
});

test("each menu command is handled without reaching the model", async (t) => {
  const pg = await migratedPGlite();
  closeAfter(t, pg);
  const db = pg as unknown as Database;
  let turns = 0;
  const assistant = new Assistant(
    db,
    {
      run: async (req) => {
        turns++;
        return { reply: "model", history: req.history };
      },
    },
    new JobTools(db, { call: async () => ({}) }),
  );
  const bot = telegram(
    readConfig({
      DATABASE_URL: "postgres://x:x@localhost/x",
      TELEGRAM_BOT_TOKEN: "123:long-test-token",
      TELEGRAM_ALLOWED_USER_IDS: "123",
    }),
    assistant,
    db,
  );
  const replies: string[] = [];
  bot.api.config.use(async (_prev, method, payload: any) => {
    if (method === "getMe")
      return {
        ok: true,
        result: { id: 999, is_bot: true, first_name: "T", username: "t_bot" },
      } as any;
    if (method === "sendMessage") {
      replies.push(payload.text);
      return {
        ok: true,
        result: {
          message_id: 900 + replies.length,
          date: 0,
          chat: { id: 123, type: "private" },
          text: payload.text,
        },
      } as any;
    }
    return { ok: true, result: true } as any;
  });
  await bot.init();
  let id = 1;
  for (const { command } of ownerCommands) {
    const before = replies.length;
    await bot.handleUpdate({
      update_id: id,
      message: {
        message_id: id++,
        date: 0,
        chat: { id: 123, type: "private" },
        from: { id: 123, is_bot: false, first_name: "Owner" },
        text: `/${command}`,
      },
    } as any);
    assert.equal(turns, 0, `/${command} reached the model`);
    assert.ok(replies.length > before, `/${command} got no reply`);
  }
});

test("the menu is set for the owner's chat only, when it differs, and the default scope stays empty", async () => {
  const calls: { method: string; args: any[] }[] = [];
  const saved = new Map<string, unknown[]>();
  const api = {
    getMyCommands: async (other?: { scope?: { type: string } }) => {
      calls.push({ method: "getMyCommands", args: [other] });
      return (saved.get(JSON.stringify(other?.scope ?? null)) ?? []) as any;
    },
    setMyCommands: async (commands: any, other?: { scope?: unknown }) => {
      calls.push({ method: "setMyCommands", args: [commands, other] });
      saved.set(JSON.stringify(other?.scope ?? null), commands);
      return true as const;
    },
    deleteMyCommands: async () => {
      calls.push({ method: "deleteMyCommands", args: [] });
      saved.delete("null");
      return true as const;
    },
  };
  // Someone left commands in the default scope (seen by anyone who opens the bot).
  saved.set("null", [{ command: "help", description: "x" }]);
  await syncCommands(api as any, ["123"]);
  const sets = calls.filter((c) => c.method === "setMyCommands");
  assert.equal(sets.length, 1);
  assert.deepEqual(sets[0]!.args[1], { scope: { type: "chat", chat_id: 123 } });
  assert.deepEqual(sets[0]!.args[0], ownerCommands);
  assert.equal(calls.filter((c) => c.method === "deleteMyCommands").length, 1);
  // Unchanged: nothing is written again.
  calls.length = 0;
  await syncCommands(api as any, ["123"]);
  assert.deepEqual(
    calls.map((c) => c.method),
    ["getMyCommands", "getMyCommands"],
  );
  // A failure is logged and never stops startup.
  await syncCommands(
    {
      getMyCommands: async () => {
        throw new Error("network");
      },
      setMyCommands: async () => true,
    } as any,
    ["123"],
  );
});
