import { test } from "node:test";
import assert from "node:assert/strict";
import { closeAfter, migratedPGlite } from "./helpers/pglite.js";
import { ensureUser, type Database } from "../src/db.js";
import { telegram } from "../src/telegram.js";
import { readConfig } from "../src/config.js";
import { Assistant } from "../src/agent.js";
import { JobTools } from "../src/tools.js";
import { sendCodePrompt } from "../src/telegram-library-code.js";

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const pg = await migratedPGlite();
  closeAfter(t, pg);
  const db = pg as unknown as Database;
  let turns = 0;
  const tools = new JobTools(db, { call: async () => ({}) });
  const commands: unknown[][] = [];
  // The library account actions; the real code route and its 15-minute approval window
  // are tested in library-approval.test.ts.
  (tools as any).libraryActions = {
    command: async (...args: unknown[]) => {
      commands.push(args);
      return args[1] === "code" && !args[2]
        ? {
            text: "Reply to this message with the 8-digit code Libby shows, or send /library code 12345678.",
            askCode: true,
          }
        : { text: "Libby did not accept that code. Nothing was changed." };
    },
  };
  const assistant = new Assistant(
    db,
    {
      run: async (req) => {
        turns++;
        return { reply: "model", history: req.history };
      },
    },
    tools,
  );
  const bot = telegram(
    readConfig({
      DATABASE_URL: "postgres://x:x@localhost/x",
      TELEGRAM_BOT_TOKEN: "123:long-test-token",
      TELEGRAM_ALLOWED_USER_IDS: "123,456",
    }),
    assistant,
    db,
  );
  const calls: { method: string; payload: any }[] = [];
  let id = 800;
  bot.api.config.use(async (_prev, method, payload: any) => {
    calls.push({ method, payload });
    if (method === "getMe")
      return {
        ok: true,
        result: { id: 999, is_bot: true, first_name: "T", username: "t_bot" },
      } as any;
    if (method === "sendMessage")
      return {
        ok: true,
        result: {
          message_id: ++id,
          date: 0,
          chat: { id: Number(payload.chat_id), type: "private" },
          text: payload.text,
        },
      } as any;
    return { ok: true, result: true } as any;
  });
  await bot.init();
  let update = 1;
  const send = (
    text: string,
    replyTo?: number,
    from = 123,
    message_id = 100 + update,
  ) =>
    bot.handleUpdate({
      update_id: update++,
      message: {
        message_id,
        date: 0,
        chat: { id: from, type: "private" },
        from: { id: from, is_bot: false, first_name: "Owner" },
        text,
        ...(replyTo
          ? {
              reply_to_message: {
                message_id: replyTo,
                date: 0,
                chat: { id: from, type: "private" },
                from: { id: 999, is_bot: true, first_name: "T" },
                text: "prompt",
              },
            }
          : {}),
      },
    } as any);
  return { db, pg, bot, calls, commands, send, turns: () => turns };
}

test("the library code request carries a ForceReply prompt, and an 8-digit reply to it is handled and deleted like /library code", async (t) => {
  const f = await fixture(t);
  await f.send("/library code");
  const prompt = f.calls.filter((c) => c.method === "sendMessage").at(-1)!;
  assert.deepEqual(prompt.payload.reply_markup, {
    force_reply: true,
    input_field_placeholder: "8-digit code",
  });
  const promptId = 801;
  await f.send("1234 5678", promptId, 123, 555);
  assert.deepEqual(f.commands.at(-1)!.slice(0, 3), ["123", "code", "12345678"]);
  // The bare /library code is deleted as before, and so is the reply with the code.
  const deleted = f.calls.filter((c) => c.method === "deleteMessage");
  assert.deepEqual(
    deleted.map((c) => c.payload.message_id),
    [101, 555],
  );
  assert.equal(f.turns(), 0, "the code never reaches the model");
});

test("eight digits that do not answer this owner's recent prompt stay ordinary text", async (t) => {
  const f = await fixture(t);
  await f.send("/library code");
  // A reply to some other message.
  await f.send("12345678", 42);
  // Not eight digits.
  await f.send("1234567", 801);
  // Another owner's reply to this owner's prompt.
  await f.send("12345678", 801, 456);
  assert.equal(f.turns(), 3);
  // Only the bare /library code itself was deleted.
  assert.equal(f.calls.filter((c) => c.method === "deleteMessage").length, 1);
  assert.equal(f.commands.length, 1);
  // A stale prompt no longer counts.
  await f.db.query(
    "UPDATE events SET created_at=now()-interval '1 hour' WHERE type='telegram.library_code_prompt'",
  );
  await f.send("12345678", 801);
  assert.equal(f.turns(), 4);
  assert.equal(f.commands.length, 1);
});

test("after the display direction expires, the code is asked for with a ForceReply prompt in the card's thread", async (t) => {
  const f = await fixture(t);
  await ensureUser(f.db, "123");
  const sent: any[] = [];
  await sendCodePrompt(
    {
      sendMessage: async (...args: any[]) => {
        sent.push(args);
        return { message_id: 321 } as any;
      },
    },
    f.db,
    "123",
    77,
  );
  assert.equal(sent[0][0], "123");
  assert.equal(sent[0][2].message_thread_id, 77);
  assert.equal(sent[0][2].reply_markup.input_field_placeholder, "8-digit code");
  await f.send("87654321", 321, 123, 600);
  assert.deepEqual(f.commands.at(-1)!.slice(0, 3), ["123", "code", "87654321"]);
  assert.equal(
    f.calls.filter((c) => c.method === "deleteMessage")[0]!.payload.message_id,
    600,
  );
  // A failed prompt send is logged, never thrown into the ceremony.
  await sendCodePrompt(
    {
      sendMessage: async () => {
        throw new Error("network");
      },
    },
    f.db,
    "123",
  );
});
