import { test } from "node:test";
import assert from "node:assert/strict";
import { InputFile } from "grammy";
import { closeAfter, migratedPGlite } from "./helpers/pglite.js";
import { ensureUser, type Database } from "../src/db.js";
import { telegram } from "../src/telegram.js";
import { readConfig } from "../src/config.js";
import { Assistant } from "../src/agent.js";
import { JobTools } from "../src/tools.js";
import { TelegramViews } from "../src/telegram-views.js";
import {
  BriefingAudio,
  listenCallback,
  spokenBriefing,
} from "../src/briefing-audio.js";
import type { Delivery } from "../src/answer.js";

const briefing: Delivery = {
  reply:
    "Review my to-do list — 07/12/2026\n\nOpen tasks:\n• File taxes\n\nOpen Sections for Calendar — next 24 hours (up to 8).",
  sections: [
    { title: "Open tasks (up to 10)", body: "• File taxes" },
    { title: "Calendar — next 24 hours (up to 8)", body: "• Dentist — 10:00" },
  ],
};
const approvalPrefixes = /^(cal|cod|cdq|cdm|rsp|lib|pfo|wr|stk|lk|nw|v):/;

test("the spoken briefing is its own stored text, without the Sections pointer", () => {
  const text = spokenBriefing(briefing);
  assert.match(text, /^Review my to-do list/);
  assert.match(text, /• File taxes/);
  assert.match(text, /Calendar — next 24 hours \(up to 8\)\n• Dentist — 10:00/);
  assert.doesNotMatch(text, /Open Sections/);
});

test("a briefing shows 🎧 Listen only when text-to-speech is configured, and the button survives view navigation", async (t) => {
  const pg = await migratedPGlite();
  closeAfter(t, pg);
  const db = pg as unknown as Database;
  await ensureUser(db, "123");
  const sent: any[] = [];
  const api = {
    sendMessage: async (chat: string, text: string, options: any) => {
      sent.push({ method: "sendMessage", chat, text, options });
      return { message_id: 40 + sent.length };
    },
    editMessageText: async (...args: any[]) => {
      sent.push({ method: "editMessageText", args });
      return true;
    },
  } as any;
  const views = new TelegramViews(db, api);
  const off = new BriefingAudio(
    db,
    {
      synthesisReady: false,
      speak: async () => {
        throw new Error("no TTS");
      },
    },
    {} as any,
  );
  assert.equal(await off.button("123", briefing), undefined);
  await views.deliver("123", "123", briefing, "schedule", undefined, undefined);
  const plain = sent[0].options.reply_markup.inline_keyboard.flat();
  assert.ok(
    plain.every((b: any) => !String(b.callback_data).startsWith("brf:")),
  );
  const on = new BriefingAudio(
    db,
    { synthesisReady: true, speak: async () => ({}) as any },
    {} as any,
  );
  const listen = await on.button("123", briefing);
  assert.equal(listen?.length, 1);
  const [button] = listen![0]!;
  assert.equal(button!.text, "🎧 Listen");
  const data = (button as { callback_data: string }).callback_data;
  assert.match(data, listenCallback);
  assert.doesNotMatch(data, approvalPrefixes);
  await views.deliver("123", "123", briefing, "schedule", undefined, listen);
  const keyboard = sent[1].options.reply_markup.inline_keyboard;
  assert.deepEqual(keyboard.at(-1), listen![0]);
  // Navigating the view keeps Listen under the view's own buttons.
  const sections = keyboard
    .flat()
    .find((b: any) => b.text === "Sections").callback_data;
  assert.equal(await views.navigate("123", "123", 42, sections), undefined);
  const edited = sent.at(-1).args[3].reply_markup.inline_keyboard;
  assert.deepEqual(edited.at(-1), listen![0]);
});

test("a Listen tap speaks the stored text once, sends an audio file in the briefing's thread, and reuses its file_id", async (t) => {
  const pg = await migratedPGlite();
  closeAfter(t, pg);
  const db = pg as unknown as Database;
  await ensureUser(db, "123");
  const original = globalThis.fetch;
  const speech: any[] = [];
  globalThis.fetch = async (url, options) => {
    speech.push({ url: String(url), body: JSON.parse(String(options?.body)) });
    return new Response(new Uint8Array([73, 68, 51]));
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  const assistant = new Assistant(
    db,
    {
      run: async () => {
        throw new Error("No model call for a Listen tap");
      },
    },
    new JobTools(db, { call: async () => ({}) }),
  );
  const bot = telegram(
    readConfig({
      DATABASE_URL: "postgres://x:x@localhost/x",
      TELEGRAM_BOT_TOKEN: "123:long-test-token",
      TELEGRAM_ALLOWED_USER_IDS: "123",
      OPENAI_API_KEY: "test",
    }),
    assistant,
    db,
  );
  const calls: { method: string; payload: any }[] = [];
  bot.api.config.use(async (_prev, method, payload: any) => {
    calls.push({ method, payload });
    if (method === "getMe")
      return {
        ok: true,
        result: { id: 999, is_bot: true, first_name: "T", username: "t_bot" },
      } as any;
    if (method === "sendAudio")
      return {
        ok: true,
        result: {
          message_id: 70,
          date: 0,
          chat: { id: 123, type: "private" },
          audio: { file_id: "AUDIO-1", file_unique_id: "u", duration: 3 },
        },
      } as any;
    return { ok: true, result: true } as any;
  });
  await bot.init();
  const [[button]] = (await bot.briefingAudio.button("123", briefing))!;
  const data = (button as { callback_data: string }).callback_data;
  const tap = (update_id: number, from = 123) =>
    bot.handleUpdate({
      update_id,
      callback_query: {
        id: String(update_id),
        from: { id: from, is_bot: false, first_name: "Owner" },
        chat_instance: "c",
        data,
        message: {
          message_id: 42,
          date: 0,
          chat: { id: from, type: "private" },
          message_thread_id: 77,
          is_topic_message: true,
          text: "Review my to-do list",
        },
      },
    } as any);
  await tap(1, 456);
  await bot.listenIdle();
  assert.equal(calls.filter((c) => c.method === "sendAudio").length, 0);
  await tap(2);
  await bot.listenIdle();
  await tap(2); // the same update again
  await bot.listenIdle();
  const audio = calls.filter((c) => c.method === "sendAudio");
  assert.equal(audio.length, 1);
  assert.equal(speech.length, 1);
  assert.equal(speech[0].body.response_format, "mp3");
  assert.match(speech[0].body.input, /^Review my to-do list/);
  assert.ok(audio[0]!.payload.audio instanceof InputFile);
  assert.equal(audio[0]!.payload.chat_id, "123");
  assert.equal(audio[0]!.payload.message_thread_id, 77);
  assert.equal(audio[0]!.payload.performer, "Chief");
  assert.match(audio[0]!.payload.title, /^Briefing, \d{1,2} \w{3} \d{4}$/);
  // A later tap resends Telegram's copy without speaking again.
  await tap(3);
  await bot.listenIdle();
  const again = calls.filter((c) => c.method === "sendAudio");
  assert.equal(again.length, 2);
  assert.equal(again[1]!.payload.audio, "AUDIO-1");
  assert.equal(again[1]!.payload.message_thread_id, 77);
  assert.equal(speech.length, 1);
  assert.deepEqual(
    (
      await pg.query<{ status: string }>(
        "SELECT status FROM inbound_updates ORDER BY update_id",
      )
    ).rows.map((r) => r.status),
    ["completed", "completed"],
  );
});

test("a Listen tap whose speech fails says so and sends no audio", async (t) => {
  const pg = await migratedPGlite();
  closeAfter(t, pg);
  const db = pg as unknown as Database;
  await ensureUser(db, "123");
  const sent: any[] = [];
  const audio = new BriefingAudio(
    db,
    {
      synthesisReady: true,
      speak: async () => {
        throw new Error("Provider request failed (HTTP 500)");
      },
    },
    {
      sendAudio: async (...args: any[]) => {
        sent.push(args);
        return {} as any;
      },
    } as any,
  );
  const [[button]] = (await audio.button("123", briefing))!;
  const id = listenCallback.exec(
    (button as { callback_data: string }).callback_data,
  )![1]!;
  assert.match((await audio.listen("123", id))!, /couldn't make the audio/);
  assert.equal(sent.length, 0);
  // The lease was released, so a later tap can try again; another owner cannot use it.
  assert.match((await audio.listen("123", id))!, /couldn't make the audio/);
  assert.match((await audio.listen("456", id))!, /no longer available/);
});

test("a refused saved file_id is spoken again; a refused topic is not", async (t) => {
  const pg = await migratedPGlite();
  closeAfter(t, pg);
  const db = pg as unknown as Database;
  await ensureUser(db, "123");
  let spoken = 0;
  const sent: any[] = [];
  let refuse: Error | undefined;
  const audio = new BriefingAudio(
    db,
    {
      synthesisReady: true,
      speak: async () => {
        spoken++;
        return { bytes: new Uint8Array([1]), mime: "audio/mpeg" } as any;
      },
    },
    {
      sendAudio: async (...args: any[]) => {
        sent.push(args);
        if (refuse && typeof args[1] === "string") throw refuse;
        return { audio: { file_id: "AUDIO-1" } } as any;
      },
    } as any,
  );
  const [[button]] = (await audio.button("123", briefing))!;
  const id = listenCallback.exec(
    (button as { callback_data: string }).callback_data,
  )![1]!;
  assert.equal(await audio.listen("123", id, 77), undefined);
  assert.equal(spoken, 1);
  const refused = (description: string) =>
    Object.assign(new Error(description), { error_code: 400, description });
  // The briefing's topic is gone or closed: speaking again would be refused the same way.
  refuse = refused("Bad Request: message thread not found");
  assert.match((await audio.listen("123", id, 77))!, /Telegram refused/);
  refuse = refused("Bad Request: TOPIC_CLOSED");
  assert.match((await audio.listen("123", id, 77))!, /Telegram refused/);
  assert.equal(spoken, 1);
  // Telegram no longer knows the saved file: it is spoken and sent afresh.
  refuse = refused("Bad Request: wrong file identifier/HTTP URL specified");
  assert.equal(await audio.listen("123", id, 77), undefined);
  assert.equal(spoken, 2);
  assert.ok(sent.at(-1)[1] instanceof InputFile);
});
