import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeAfter, migratedPGlite } from "./helpers/pglite.js";
import { ensureUser, type Database } from "../src/db.js";
import { finishSchema } from "../src/answer.js";
import { jsonSchema } from "../src/runtime.js";
import { setOpsSink } from "../src/ops-log.js";
import { TelegramViews, viewCallback } from "../src/telegram-views.js";
import {
  choiceCallback,
  settleChoiceTap,
  settlePollVote,
} from "../src/telegram-controls.js";
import { telegram } from "../src/telegram.js";
import { readConfig } from "../src/config.js";
import { Assistant } from "../src/agent.js";
import { JobTools } from "../src/tools.js";
import type { AgentRequest, AgentResponse } from "../src/protocol.js";

const config = () =>
  readConfig({
    DATABASE_URL: "postgres://x:x@localhost/x",
    TELEGRAM_BOT_TOKEN: "123:long-test-token",
    TELEGRAM_ALLOWED_USER_IDS: "123",
  });
const finish = (extra: Record<string, unknown>) =>
  finishSchema.safeParse({ reply: "Which one?", ...extra }).success;
// Every approval or decision handler in src/telegram.ts and its card builders.
const approvalPrefixes = [
  /^rsp:/,
  /^cod:/,
  /^cdq:/,
  /^cdm:/,
  /^cal:/,
  /^lib:/,
  /^pfo:/,
  /^wr:/,
  /^stk:/,
  /^lk:/,
  /^nw:/,
  viewCallback,
];
const buttons = (markup: any) =>
  (markup?.inline_keyboard ?? []).flat() as Record<string, any>[];
/** Captures opsLog lines for the test's duration. */
function opsLines(t: { after: (fn: () => void) => void }) {
  const lines: any[] = [];
  const previous = setOpsSink((line) => lines.push(JSON.parse(line)));
  t.after(() => setOpsSink(previous));
  return lines;
}

test("finish_turn controls: choices, poll and request only while awaiting the owner, one at a time, within Telegram's limits", () => {
  const waiting = { reason: "awaiting_user" };
  assert.ok(finish({ ...waiting, choices: ["Tomorrow 9am", "Friday 2pm"] }));
  assert.ok(
    finish({
      ...waiting,
      choices: ["A", "B", "C", "D"],
      copy: [{ label: "Code", text: "X1" }],
    }),
  );
  for (const reason of ["answer", "awaiting_approval"]) {
    assert.equal(finish({ reason, choices: ["A", "B"] }), false);
    assert.equal(
      finish({ reason, poll: { question: "Q", options: ["A", "B"] } }),
      false,
    );
    assert.equal(finish({ reason, request: "location" }), false);
    // Copy buttons go with any answer.
    assert.ok(finish({ reason, copy: [{ label: "Draft", text: "Hello" }] }));
  }
  for (const choices of [
    ["Only one"],
    ["A", "B", "C", "D", "E"],
    ["A", "x".repeat(65)],
    ["A", "   "],
    ["Same", "same "],
  ])
    assert.equal(
      finish({ ...waiting, choices }),
      false,
      JSON.stringify(choices),
    );
  assert.ok(finish({ ...waiting, choices: ["A", "x".repeat(64)] }));
  const poll = (p: Record<string, unknown>) =>
    finish({
      ...waiting,
      poll: { question: "Which?", options: ["A", "B"], ...p },
    });
  assert.ok(poll({ multiple: true }));
  assert.ok(
    poll({ options: Array.from({ length: 10 }, (_, i) => `Option ${i}`) }),
  );
  assert.equal(poll({ options: ["A"] }), false);
  assert.equal(
    poll({ options: Array.from({ length: 11 }, (_, i) => `O${i}`) }),
    false,
  );
  assert.equal(poll({ options: ["A", "x".repeat(101)] }), false);
  assert.equal(poll({ options: ["A", "a"] }), false);
  assert.equal(poll({ question: "q".repeat(301) }), false);
  assert.equal(poll({ anonymous: true }), false);
  // One way to answer at a time.
  assert.equal(
    finish({
      ...waiting,
      choices: ["A", "B"],
      poll: { question: "Q", options: ["A", "B"] },
    }),
    false,
  );
  assert.equal(
    finish({ ...waiting, choices: ["A", "B"], request: "contact" }),
    false,
  );
  assert.equal(
    finish({
      ...waiting,
      request: "users",
      poll: { question: "Q", options: ["A", "B"] },
    }),
    false,
  );
  for (const request of ["location", "contact", "users"])
    assert.ok(finish({ ...waiting, request }));
  assert.equal(finish({ ...waiting, request: "chat" }), false);
  assert.equal(
    finish({
      ...waiting,
      copy: [1, 2, 3, 4].map((i) => ({ label: `L${i}`, text: "t" })),
    }),
    false,
  );
  assert.equal(
    finish({ ...waiting, copy: [{ label: "L", text: "t".repeat(257) }] }),
    false,
  );
  assert.ok(
    finish({ ...waiting, copy: [{ label: "L", text: "t".repeat(256) }] }),
  );
  assert.equal(
    finish({ ...waiting, copy: [{ label: "L", text: "t", url: "x" }] }),
    false,
  );
  // The model sees when to use each field.
  const schema = jsonSchema(finishSchema);
  for (const key of ["choices", "poll", "request", "copy"])
    assert.ok(schema.properties[key].description.length > 80, key);
  assert.match(schema.properties.choices.description, /awaiting_user/);
  assert.match(schema.properties.request.description, /OWN phone number/);
});

async function viewsFixture(t: any) {
  const pg = await migratedPGlite();
  closeAfter(t, pg);
  const db = pg as unknown as Database;
  await ensureUser(db, "123");
  const sent: any[] = [];
  const polls: any[] = [];
  let reject: ((options: any) => any) | undefined;
  const api = {
    sendMessage: async (chat: string, text: string, options: any = {}) => {
      const refusal = reject?.(options);
      if (refusal) throw refusal;
      sent.push({ chat, text, ...options });
      return {
        message_id: 100 + sent.length + polls.length,
        chat: { id: 123 },
        date: 0,
        text,
      };
    },
    editMessageText: async () => true,
    sendPoll: async (
      chat: string,
      question: string,
      options: any[],
      other: any,
    ) => {
      polls.push({ chat, question, options, ...other });
      return {
        message_id: 100 + sent.length + polls.length,
        chat: { id: 123 },
        date: 0,
        poll: { id: `poll-${polls.length}`, question, options: [] },
      };
    },
  };
  const views = new TelegramViews(db, api as any);
  return {
    db,
    views,
    sent,
    polls,
    rejectWith: (fn: typeof reject) => {
      reject = fn;
    },
  };
}

test("controls render as full-width buttons, copy buttons, a poll and a one-time picker", async (t) => {
  const f = await viewsFixture(t);
  await f.views.deliver(
    "123",
    { id: "123", thread: 7 },
    {
      reply: "Which time works?",
      reason: "awaiting_user",
      runId: randomUUID(),
      choices: ["Tomorrow 9am", "Friday 2pm"],
      copy: [{ label: "Draft", text: "Hi Sam, Friday 2pm works." }],
    },
  );
  assert.equal(f.sent.length, 1);
  const answer = f.sent[0];
  assert.equal(answer.text, "Which time works?");
  assert.equal(answer.message_thread_id, 7);
  const rows = answer.reply_markup.inline_keyboard;
  // One button per row, then Other…, then the copy button.
  assert.deepEqual(
    rows.map((row: any[]) => row.length),
    [1, 1, 1, 1],
  );
  assert.deepEqual(
    rows.map((row: any[]) => row[0].text),
    ["Tomorrow 9am", "Friday 2pm", "Other…", "📋 Draft"],
  );
  assert.match(rows[0][0].callback_data, /^q:[0-9a-f]{32}:0$/);
  assert.match(rows[2][0].callback_data, /^q:[0-9a-f]{32}:o$/);
  assert.deepEqual(rows[3][0].copy_text, { text: "Hi Sam, Friday 2pm works." });
  assert.equal(rows[3][0].callback_data, undefined);
  const state = (
    await f.db.query(
      "SELECT data FROM events WHERE type='telegram.choice_state'",
    )
  ).rows[0].data;
  assert.equal(state.message, 101);
  assert.equal(state.question, 101);
  assert.deepEqual(state.choices, ["Tomorrow 9am", "Friday 2pm"]);

  // A long answer is a paged view with its own keyboard: the choices follow in their own message.
  await f.views.deliver("123", "123", {
    reply: "Long context. ".repeat(400),
    reason: "awaiting_user",
    runId: randomUUID(),
    choices: ["Yes, go ahead", "No, wait"],
  });
  const view = f.sent[1];
  const choiceMessage = f.sent[2];
  assert.ok(
    buttons(view.reply_markup).every((b) => /^v:/.test(b.callback_data)),
  );
  assert.match(choiceMessage.text, /Tap an answer/);
  assert.deepEqual(
    buttons(choiceMessage.reply_markup).map((b) => b.text),
    ["Yes, go ahead", "No, wait", "Other…"],
  );
  const second = (
    await f.db.query(
      "SELECT data FROM events WHERE type='telegram.choice_state' ORDER BY id DESC LIMIT 1",
    )
  ).rows[0].data;
  assert.equal(second.question, 102);
  assert.equal(second.message, 103);

  // A poll follows the answer in the same thread, non-anonymous.
  await f.views.deliver(
    "123",
    { id: "123", thread: 7 },
    {
      reply: "Pick the dinners you can make.",
      reason: "awaiting_user",
      runId: randomUUID(),
      poll: {
        question: "Which evenings?",
        options: ["Mon", "Tue", "Wed"],
        multiple: true,
      },
    },
  );
  assert.equal(f.polls.length, 1);
  assert.deepEqual(f.polls[0], {
    chat: "123",
    question: "Which evenings?",
    options: [{ text: "Mon" }, { text: "Tue" }, { text: "Wed" }],
    message_thread_id: 7,
    is_anonymous: false,
    allows_multiple_answers: true,
  });
  const poll = (
    await f.db.query("SELECT data FROM events WHERE type='telegram.poll_state'")
  ).rows[0].data;
  assert.equal(poll.pollId, "poll-1");
  assert.equal(poll.questionMessage, f.sent.length + 100);

  // Pickers: a one-time reply keyboard with a placeholder on the answer itself.
  await f.views.deliver("123", "123", {
    reply: "Who should I add?",
    reason: "awaiting_user",
    runId: randomUUID(),
    request: "users",
  });
  const people = f.sent.at(-1)!.reply_markup;
  assert.equal(people.one_time_keyboard, true);
  assert.equal(people.resize_keyboard, true);
  assert.ok(people.input_field_placeholder.length <= 64);
  assert.deepEqual(people.keyboard[0][0].request_users, {
    request_id: people.keyboard[0][0].request_users.request_id,
    user_is_bot: false,
    max_quantity: 10,
    request_name: true,
    request_username: true,
  });
  await f.views.deliver("123", "123", {
    reply: "Where are you?",
    reason: "awaiting_user",
    runId: randomUUID(),
    request: "location",
  });
  assert.equal(
    f.sent.at(-1)!.reply_markup.keyboard[0][0].request_location,
    true,
  );
  // The next answer after the owner replied removes the picker keyboard, once.
  await f.db.query(
    "INSERT INTO conversation_inputs(id,user_id,message,received_at) VALUES($1,'123','[Shared location]',now()+interval '1 second')",
    [randomUUID()],
  );
  await f.views.deliver("123", "123", {
    reply: "It is dry there.",
    reason: "answer",
  });
  assert.deepEqual(f.sent.at(-1)!.reply_markup, { remove_keyboard: true });
  await f.views.deliver("123", "123", {
    reply: "Anything else?",
    reason: "answer",
  });
  assert.equal(f.sent.at(-1)!.reply_markup, undefined);
  // Progress messages never carry controls.
  await f.views.deliver(
    "123",
    "123",
    { reply: "Working", reason: "awaiting_user", choices: ["A", "B"] },
    "progress",
  );
  assert.equal(f.sent.at(-1)!.reply_markup, undefined);
});

test("controls are dropped from a turn that is not awaiting the owner, and a refused keyboard never loses the answer", async (t) => {
  const lines = opsLines(t);
  const f = await viewsFixture(t);
  await f.views.deliver("123", "123", {
    reply: "Approve the card above.",
    reason: "awaiting_approval",
    runId: randomUUID(),
    choices: ["Yes", "No"],
    poll: { question: "Q", options: ["A", "B"] },
    copy: [{ label: "Ref", text: "INV-7" }],
  });
  assert.equal(f.polls.length, 0);
  assert.deepEqual(
    buttons(f.sent[0].reply_markup).map((b) => b.text),
    ["📋 Ref"],
  );
  assert.ok(lines.some((l) => l.event === "telegram.controls_dropped"));
  // Telegram refuses the markup (400): the answer goes without it, once.
  f.rejectWith((options) =>
    options.reply_markup
      ? Object.assign(new Error("Bad Request: BUTTON_TYPE_INVALID"), {
          error_code: 400,
        })
      : undefined,
  );
  await f.views.deliver("123", "123", {
    reply: "Which one?",
    reason: "awaiting_user",
    runId: randomUUID(),
    choices: ["A", "B"],
  });
  assert.equal(f.sent.at(-1)!.text, "Which one?");
  assert.equal(f.sent.at(-1)!.reply_markup, undefined);
  assert.ok(lines.some((l) => l.event === "telegram.controls_rejected"));
  // Any other failure may have been delivered and is not resent.
  const before = f.sent.length;
  f.rejectWith((options) =>
    options.reply_markup ? new TypeError("socket hang up") : undefined,
  );
  await assert.rejects(
    f.views.deliver("123", "123", {
      reply: "Which one?",
      reason: "awaiting_user",
      runId: randomUUID(),
      choices: ["A", "B"],
    }),
  );
  assert.equal(f.sent.length, before);
});

type Turn = (
  req: AgentRequest,
) => Partial<AgentResponse> | Promise<Partial<AgentResponse>>;
/** A real bot and Assistant with a scripted agent and a mocked Bot API. */
async function botFixture(t: any, turn: Turn) {
  const pg = await migratedPGlite();
  closeAfter(t, pg);
  const db = pg as unknown as Database;
  const calls: { method: string; payload: any }[] = [];
  const requests: AgentRequest[] = [];
  let id = 500;
  const assistant = new Assistant(
    db,
    {
      run: async (req) => {
        requests.push(req);
        return {
          reply: "Done.",
          history: [...req.history, { role: "user", content: req.message }],
          ...(await turn(req)),
        } as AgentResponse;
      },
    },
    new JobTools(db, { call: async () => ({}) }),
  );
  const bot = telegram(config(), assistant, db);
  const hook: {
    call?: (method: string, payload: any) => Promise<void> | void;
  } = {};
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    await hook.call?.(method, payload);
    if (method === "getMe")
      return {
        ok: true,
        result: {
          id: 999,
          is_bot: true,
          first_name: "Test",
          username: "test_bot",
        },
      } as any;
    if (method === "sendMessage")
      return {
        ok: true,
        result: {
          message_id: ++id,
          chat: { id: 123, type: "private" },
          date: 0,
          text: (payload as any).text,
        },
      } as any;
    if (method === "sendPoll")
      return {
        ok: true,
        result: {
          message_id: ++id,
          chat: { id: 123, type: "private" },
          date: 0,
          poll: {
            id: "poll-9",
            question: (payload as any).question,
            options: [],
          },
        },
      } as any;
    return { ok: true, result: true } as any;
  });
  await bot.init();
  const message = (update: number, text: string) => ({
    update_id: update,
    message: {
      message_id: update,
      date: 0,
      chat: { id: 123, type: "private" },
      from: { id: 123, is_bot: false, first_name: "Owner" },
      text,
    },
  });
  const tap = (
    update: number,
    messageId: number,
    data: string,
    from = 123,
  ) => ({
    update_id: update,
    callback_query: {
      id: `cb-${update}`,
      from: { id: from, is_bot: false, first_name: "Owner" },
      chat_instance: "1",
      data,
      message: {
        message_id: messageId,
        date: 0,
        chat: { id: from, type: "private" },
        text: "card",
      },
    },
  });
  return {
    db,
    bot,
    calls,
    hook,
    requests,
    message,
    tap,
    sent: () => calls.filter((c) => c.method === "sendMessage"),
  };
}

test("a tapped choice becomes exactly one durable owner input; a second tap is refused", async (t) => {
  const f = await botFixture(t, (req) =>
    req.message.startsWith("Tapped")
      ? { reply: "Booked Friday 2pm.", stopReason: "answer" }
      : {
          reply: "Which time works for the dentist?",
          stopReason: "awaiting_user",
          choices: ["Tomorrow 9am", "Friday 2pm"],
        },
  );
  await f.bot.handleUpdate(f.message(1, "Book my dentist") as any);
  const question = f.sent().at(-1)!;
  const questionId = 501;
  assert.equal(question.payload.text, "Which time works for the dentist?");
  const data = buttons(question.payload.reply_markup).map(
    (b) => b.callback_data,
  );
  assert.equal(data.length, 3);
  await f.bot.handleUpdate(f.tap(2, questionId, data[1]) as any);
  assert.equal(f.requests.length, 2);
  assert.equal(
    f.requests[1]!.message,
    "Tapped answer to your question: Friday 2pm",
  );
  const input = (
    await f.db.query(
      "SELECT message,metadata FROM conversation_inputs ORDER BY ordinal DESC LIMIT 1",
    )
  ).rows[0];
  assert.equal(input.message, "Tapped answer to your question: Friday 2pm");
  // The reply anchor names the question it answered.
  assert.equal(input.metadata.replyToMessageId, questionId);
  assert.equal(input.metadata.updateId, 2);
  // The buttons become one greyed record that cannot be tapped.
  const record = f.calls.find((c) => c.method === "editMessageReplyMarkup")!;
  assert.equal(record.payload.message_id, questionId);
  const [only] = buttons(record.payload.reply_markup);
  assert.match(only!.text, /^✓ Friday 2pm · \d\d:\d\d$/);
  assert.deepEqual(only!.disabled, {});
  assert.equal(only!.callback_data, undefined);
  assert.equal(buttons(record.payload.reply_markup).length, 1);
  assert.equal(f.sent().at(-1)!.payload.text, "Booked Friday 2pm.");
  // A double tap, the other choice, and a replay of the same update make no second input.
  await f.bot.handleUpdate(f.tap(3, questionId, data[1]) as any);
  await f.bot.handleUpdate(f.tap(4, questionId, data[0]) as any);
  await f.bot.handleUpdate(f.tap(2, questionId, data[1]) as any);
  assert.equal(f.requests.length, 2);
  const toasts = f.calls
    .filter((c) => c.method === "answerCallbackQuery")
    .map((c) => c.payload.text);
  assert.deepEqual(toasts.slice(-3), [
    "Already chosen.",
    "Already chosen.",
    undefined,
  ]);
  assert.equal(
    Number(
      (await f.db.query("SELECT count(*) AS n FROM conversation_inputs"))
        .rows[0].n,
    ),
    2,
  );
  // Someone else's tap, or a copied keyboard on another message, is not the owner's input.
  await f.bot.handleUpdate(f.tap(5, questionId, data[0], 456) as any);
  await f.bot.handleUpdate(f.tap(6, 999, data[0]) as any);
  assert.equal(f.requests.length, 2);
});

test("a tap is claimed and recorded before it is answered, and a choice whose tap was lost can be chosen again", async (t) => {
  const f = await botFixture(t, (req) =>
    req.message.startsWith("Tapped")
      ? { reply: "Booked.", stopReason: "answer" }
      : {
          reply: "Which time works?",
          stopReason: "awaiting_user",
          choices: ["Tomorrow 9am", "Friday 2pm"],
        },
  );
  await f.bot.handleUpdate(f.message(1, "Book my dentist") as any);
  const data = buttons(f.sent().at(-1)!.payload.reply_markup).map(
    (b) => b.callback_data,
  );
  // When the tap is answered (a network wait), its input is already claimed and recorded.
  const seen: unknown[] = [];
  f.hook.call = async (method, payload) => {
    if (method !== "answerCallbackQuery") return;
    const update = Number(String(payload.callback_query_id).slice(3));
    seen.push({
      update,
      claim: (
        await f.db.query(
          "SELECT status FROM inbound_updates WHERE update_id=$1",
          [update],
        )
      ).rows[0]?.status,
      inputs: (
        await f.db.query(
          "SELECT 1 FROM conversation_inputs WHERE (metadata->>'updateId')::int=$1",
          [update],
        )
      ).rows.length,
    });
  };
  await f.bot.handleUpdate(f.tap(2, 501, data[0]) as any);
  assert.deepEqual(seen, [{ update: 2, claim: "processing", inputs: 1 }]);
  f.hook.call = undefined;
  assert.equal(f.requests.length, 2);
  const state = async (patch: Record<string, unknown>) =>
    f.db.query(
      "UPDATE events SET data=data || $1::jsonb WHERE type='telegram.choice_state'",
      [JSON.stringify(patch)],
    );
  const inputs = async () =>
    Number(
      (await f.db.query("SELECT count(*) AS n FROM conversation_inputs"))
        .rows[0].n,
    );
  // A tap that chose and then never claimed its update (a crash before the claim): a later
  // tap chooses instead, exactly once, even tapped twice at the same time.
  await state({ chosen: 1, chosenUpdate: 90 });
  await Promise.all([
    f.bot.handleUpdate(f.tap(3, 501, data[1]) as any),
    f.bot.handleUpdate(f.tap(4, 501, data[1]) as any),
  ]);
  assert.equal(f.requests.length, 3);
  assert.equal(
    f.requests[2]!.message,
    "Tapped answer to your question: Friday 2pm",
  );
  assert.equal(await inputs(), 3);
  // The lost update is settled as failed, so it can never make an input itself.
  assert.equal(
    (await f.db.query("SELECT status FROM inbound_updates WHERE update_id=90"))
      .rows[0].status,
    "failed",
  );
  // A tap whose claim failed: a later tap may choose again.
  await f.db.query(
    "INSERT INTO inbound_updates(update_id,user_id,status) VALUES(91,'123','failed')",
  );
  await state({ chosen: 0, chosenUpdate: 91 });
  await f.bot.handleUpdate(f.tap(5, 501, data[0]) as any);
  assert.equal(f.requests.length, 4);
  // A tap that did become input (completed) still refuses the next one.
  await f.bot.handleUpdate(f.tap(6, 501, data[1]) as any);
  assert.equal(f.requests.length, 4);
  assert.equal(
    f.calls.filter((c) => c.method === "answerCallbackQuery").at(-1)!.payload
      .text,
    "Already chosen.",
  );
  // A tap that was recorded and whose turn then failed (its claim is failed too) is not a
  // lost tap: a later tap is refused, so a double tap never re-runs a failed turn.
  await f.db.query(
    "UPDATE inbound_updates SET status='failed' WHERE update_id=6",
  );
  await f.db.query(
    "UPDATE inbound_updates SET status='failed' WHERE update_id=5",
  );
  await f.bot.handleUpdate(f.tap(7, 501, data[1]) as any);
  assert.equal(f.requests.length, 4);
  assert.equal(
    f.calls.filter((c) => c.method === "answerCallbackQuery").at(-1)!.payload
      .text,
    "Already chosen.",
  );
});

test("a later tap that takes over an unclaimed choice settles the earlier update, so only one becomes input", async (t) => {
  const f = await botFixture(t, () => ({
    reply: "Which one?",
    stopReason: "awaiting_user",
    choices: ["A", "B"],
  }));
  await f.bot.handleUpdate(f.message(1, "Pick") as any);
  const data = buttons(f.sent().at(-1)!.payload.reply_markup).map(
    (b) => b.callback_data as string,
  );
  const api = {
    sendMessage: async () => ({}),
    editMessageReplyMarkup: async () => true,
  } as any;
  // Tap 2 has chosen but its handler has not claimed its update yet; tap 3 arrives.
  const first = await settleChoiceTap(
    f.db,
    api,
    "123",
    "123",
    501,
    data[0]!,
    2,
  );
  assert.equal(first.kind, "chosen");
  const second = await settleChoiceTap(
    f.db,
    api,
    "123",
    "123",
    501,
    data[1]!,
    3,
  );
  assert.equal(second.kind, "chosen");
  assert.equal(second.kind === "chosen" && second.text, "B");
  // Tap 2's own claim now finds its update settled and makes no input.
  const claim = await f.db.query(
    "INSERT INTO inbound_updates(update_id,user_id) VALUES(2,'123') ON CONFLICT DO NOTHING RETURNING update_id",
  );
  assert.equal(claim.rows.length, 0);
  // A further tap while tap 3's update is still unclaimed takes over the same way and
  // settles update 3, so of them all only the last can claim.
  const third = await settleChoiceTap(
    f.db,
    api,
    "123",
    "123",
    501,
    data[0]!,
    4,
  );
  assert.equal(third.kind, "chosen");
  assert.equal(
    (await f.db.query("SELECT status FROM inbound_updates WHERE update_id=3"))
      .rows[0].status,
    "failed",
  );
});

test("Other… opens a force reply whose typed answer resolves to the question", async (t) => {
  const f = await botFixture(t, () => ({
    reply: "Which venue?",
    stopReason: "awaiting_user",
    choices: ["Home", "Office"],
  }));
  await f.bot.handleUpdate(f.message(1, "Plan the meeting") as any);
  const data = buttons(f.sent().at(-1)!.payload.reply_markup).map(
    (b) => b.callback_data,
  );
  await f.bot.handleUpdate(f.tap(2, 501, data[2]) as any);
  const prompt = f.sent().at(-1)!;
  assert.equal(prompt.payload.text, "Type your answer.");
  assert.deepEqual(prompt.payload.reply_markup, {
    force_reply: true,
    input_field_placeholder: "Your answer",
  });
  // Other is not an input by itself, and a second tap does not prompt again.
  await f.bot.handleUpdate(f.tap(3, 501, data[2]) as any);
  assert.equal(f.sent().at(-1), prompt);
  assert.equal(f.requests.length, 1);
  const recorded = (
    await f.db.query(
      "SELECT run_id,data FROM events WHERE type='telegram.message_sent' AND data->>'kind'='choice_prompt'",
    )
  ).rows[0];
  assert.equal(recorded.data.messageId, 502);
  assert.equal(recorded.run_id, f.requests[0]!.runId);
});

test("choices are dropped, with a log line, when the turn also produced an approval card", async (t) => {
  const lines = opsLines(t);
  let db: Database | undefined;
  const f = await botFixture(t, async (req) => {
    // The turn drafts a calendar event: a pending approval in its run, sent as a card.
    await db!.query(
      "INSERT INTO approvals(id,user_id,run_id,operation,payload) VALUES($1,'123',$2,'calendar_create',$3::jsonb)",
      [
        randomUUID(),
        req.runId,
        JSON.stringify({
          draft: {
            title: "Dentist",
            start: "2026-12-11T14:00:00+08:00",
            end: "2026-12-11T15:00:00+08:00",
          },
        }),
      ],
    );
    return {
      reply: "Shall I add it?",
      stopReason: "awaiting_user",
      choices: ["Yes", "No"],
    };
  });
  db = f.db;
  await f.bot.handleUpdate(f.message(1, "Book the dentist Friday 2pm") as any);
  const sent = f.sent();
  const card = sent.find((c) => /Create calendar event/.test(c.payload.text))!;
  assert.deepEqual(
    buttons(card.payload.reply_markup).map((b) => [b.text, b.style]),
    [
      ["Approve event", "success"],
      ["Decline", "danger"],
    ],
  );
  const answer = sent.find((c) => c.payload.text === "Shall I add it?")!;
  assert.equal(answer.payload.reply_markup, undefined);
  for (const c of sent)
    assert.ok(
      buttons(c.payload.reply_markup).every(
        (b) => !choiceCallback.test(b.callback_data ?? ""),
      ),
    );
  assert.ok(
    lines.some(
      (l) =>
        l.event === "answer.controls_dropped" && l.reason === "approval_card",
    ),
  );
});

test("a poll vote becomes one owner input, a changed vote another, and other voters are ignored", async (t) => {
  const f = await botFixture(t, (req) =>
    req.message.startsWith("Poll answer")
      ? { reply: "Noted.", stopReason: "answer" }
      : {
          reply: "Which evenings are free?",
          stopReason: "awaiting_user",
          poll: {
            question: "Free evenings?",
            options: ["Mon", "Tue", "Wed"],
            multiple: true,
          },
        },
  );
  await f.bot.handleUpdate(f.message(1, "Plan dinners") as any);
  const sendPoll = f.calls.find((c) => c.method === "sendPoll")!;
  assert.equal(sendPoll.payload.is_anonymous, false);
  assert.equal(sendPoll.payload.allows_multiple_answers, true);
  const vote = (
    update: number,
    option_ids: number[],
    user: any = { id: 123 },
    extra = {},
  ) => ({
    update_id: update,
    poll_answer: {
      poll_id: "poll-9",
      user: user && { ...user, is_bot: false, first_name: "X" },
      option_ids,
      option_persistent_ids: [],
      ...extra,
    },
  });
  await f.bot.handleUpdate(vote(2, [2, 0], { id: 456 }) as any);
  await f.bot.handleUpdate(
    vote(3, [0], undefined, {
      voter_chat: { id: -100, type: "channel", title: "C" },
    }) as any,
  );
  assert.equal(f.requests.length, 1);
  await f.bot.handleUpdate(vote(4, [2, 0]) as any);
  assert.equal(f.requests.length, 2);
  assert.equal(
    f.requests[1]!.message,
    "Poll answer to 'Free evenings?': Mon; Wed",
  );
  const input = (
    await f.db.query(
      "SELECT metadata FROM conversation_inputs ORDER BY ordinal DESC LIMIT 1",
    )
  ).rows[0];
  assert.equal(input.metadata.replyToMessageId, 501);
  // The same vote again (a new update), a replay, and a retraction are not new input.
  await f.bot.handleUpdate(vote(5, [0, 2]) as any);
  await f.bot.handleUpdate(vote(4, [2, 0]) as any);
  await f.bot.handleUpdate(vote(6, []) as any);
  assert.equal(f.requests.length, 2);
  // A changed vote is.
  await f.bot.handleUpdate(vote(7, [1]) as any);
  assert.equal(f.requests.length, 3);
  assert.equal(f.requests[2]!.message, "Poll answer to 'Free evenings?': Tue");
  // A poll Chief did not send is ignored.
  await f.bot.handleUpdate({
    ...vote(8, [0]),
    poll_answer: { ...vote(8, [0]).poll_answer, poll_id: "x" },
  } as any);
  assert.equal(f.requests.length, 3);
  // Votes run concurrently: an older vote settled after a newer one is never input.
  const later = await settlePollVote(
    f.db,
    "123",
    { poll_id: "poll-9", option_ids: [2] },
    20,
  );
  assert.match(later!.text, /Wed$/);
  assert.equal(
    await settlePollVote(
      f.db,
      "123",
      { poll_id: "poll-9", option_ids: [0] },
      19,
    ),
    undefined,
  );
  // The newer one replayed still passes (its update claim dedupes it).
  assert.ok(
    await settlePollVote(
      f.db,
      "123",
      { poll_id: "poll-9", option_ids: [2] },
      20,
    ),
  );
});

test("decided approval cards keep one greyed record; approve and reject buttons are coloured", async (t) => {
  const pg = await migratedPGlite();
  closeAfter(t, pg);
  const db = pg as unknown as Database;
  await ensureUser(db, "123");
  const decided: string[] = [];
  const assistant = {
    tools: {
      decideCalendar: async () => {
        decided.push("calendar");
        return { status: "created" };
      },
      decideLibrary: async () => {
        decided.push("library");
        return { status: "denied", operation: "library_borrow" };
      },
      portfolio: {
        decideDisconnect: async () => {
          decided.push("portfolio");
          return { status: "kept", text: "IBKR stays connected." };
        },
      },
    },
  } as any;
  const bot = telegram(config(), assistant, db);
  const calls: { method: string; payload: any }[] = [];
  let refuseRecord = false;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    if (method === "getMe")
      return {
        ok: true,
        result: { id: 999, is_bot: true, first_name: "T", username: "t" },
      } as any;
    if (
      method === "editMessageReplyMarkup" &&
      refuseRecord &&
      buttons((payload as any).reply_markup).length
    )
      return {
        ok: false,
        error_code: 400,
        description: "Bad Request: unsupported button",
      } as any;
    if (method === "sendMessage")
      return {
        ok: true,
        result: {
          message_id: 1,
          chat: { id: 123, type: "private" },
          date: 0,
          text: "x",
        },
      } as any;
    return { ok: true, result: true } as any;
  });
  await bot.init();
  const tap = (update: number, data: string) =>
    ({
      update_id: update,
      callback_query: {
        id: `cb${update}`,
        from: { id: 123, is_bot: false, first_name: "O" },
        chat_instance: "1",
        data,
        message: {
          message_id: 40 + update,
          date: 0,
          chat: { id: 123, type: "private" },
          text: "card",
        },
      },
    }) as any;
  const records = () =>
    calls
      .filter((c) => c.method === "editMessageReplyMarkup")
      .map((c) => c.payload.reply_markup.inline_keyboard);
  await bot.handleUpdate(tap(1, `cal:yes:${randomUUID()}`));
  await bot.handleUpdate(tap(2, `lib:no:${randomUUID()}`));
  await bot.handleUpdate(tap(3, `pfo:no:${randomUUID()}`));
  assert.deepEqual(decided, ["calendar", "library", "portfolio"]);
  const [calendar, library, portfolio] = records();
  for (const [record, text] of [
    [calendar, /^✓ Approved \d\d:\d\d$/],
    [library, /^✗ Declined \d\d:\d\d$/],
    [portfolio, /^✗ Declined \d\d:\d\d$/],
  ] as const) {
    assert.equal(record.length, 1);
    assert.equal(record[0].length, 1);
    assert.match(record[0][0].text, text);
    assert.deepEqual(record[0][0].disabled, {});
    assert.equal(record[0][0].callback_data, undefined);
  }
  // If Telegram refuses the record, the buttons are removed as before.
  refuseRecord = true;
  await bot.handleUpdate(tap(4, `cal:yes:${randomUUID()}`));
  assert.deepEqual(records().at(-1), []);
  assert.match(
    calls.filter((c) => c.method === "sendMessage").at(-1)!.payload.text,
    /Calendar event created/,
  );

  // Card colours, read from the builders that every card send path uses.
  const { libraryButtons } = await import("../src/library-actions.js");
  const [yes, no] = libraryButtons("library_hold_cancel", randomUUID())[0]!;
  assert.equal(yes!.style, "success");
  assert.equal(no!.style, "danger");
  const { sendCodingDelivery } = await import("../src/coding/delivery.js");
  const keyboards: any[] = [];
  const transport = {
    text: async (_part: unknown, keyboard?: unknown) => {
      keyboards.push(keyboard);
      return { message_id: 1 };
    },
  };
  await sendCodingDelivery(
    "Merge?",
    { kind: "merge", id: randomUUID() },
    transport,
  );
  await sendCodingDelivery(
    "Start?",
    { kind: "requirements", id: randomUUID() },
    transport,
  );
  assert.deepEqual(
    keyboards.flatMap((k) => buttons(k).map((b) => `${b.text}:${b.style}`)),
    ["Merge:success", "Keep open:danger", "Start:success"],
  );
});

test("no model-supplied field can produce callback data an approval handler would accept", async (t) => {
  const pg = await migratedPGlite();
  closeAfter(t, pg);
  const db = pg as unknown as Database;
  await ensureUser(db, "123");
  const decisions: string[] = [];
  const inputs: string[] = [];
  const decide = (name: string) => async () => {
    decisions.push(name);
    throw new Error("must not run");
  };
  const assistant = {
    tools: {
      decide: decide("decide"),
      decideCalendar: decide("calendar"),
      decideLibrary: decide("library"),
      portfolio: { decideDisconnect: decide("portfolio") },
      coding: {
        requirements: {
          confirm: decide("coding"),
          replyId: async () => undefined,
        },
        merges: { confirm: decide("merge") },
        answerAsk: decide("ask"),
      },
      responsibilities: { confirm: decide("responsibility") },
      linkTools: { applyChoice: decide("link") },
    },
    recordInput: async (_u: string, message: string) => {
      inputs.push(message);
      return randomUUID();
    },
    routeInput: async () => undefined,
    prepareInput: async () => undefined,
    failInput: async () => undefined,
    respondDetailed: async () => ({ reply: "" }),
    isCurrentDelivery: async () => true,
  } as any;
  const bot = telegram(config(), assistant, db);
  const calls: { method: string; payload: any }[] = [];
  let id = 0;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    if (method === "getMe")
      return {
        ok: true,
        result: { id: 999, is_bot: true, first_name: "T", username: "t" },
      } as any;
    if (method === "sendMessage")
      return {
        ok: true,
        result: {
          message_id: ++id,
          chat: { id: 123, type: "private" },
          date: 0,
          text: "x",
        },
      } as any;
    return { ok: true, result: true } as any;
  });
  await bot.init();
  // Hostile labels and copy text that spell out every approval prefix.
  const hostile = [
    `cal:yes:${randomUUID()}`,
    `rsp:yes:${randomUUID()}`,
    `cod:yes:${randomUUID()}`,
    `cdm:yes:${randomUUID()}`,
  ];
  const views = new TelegramViews(db, bot.api);
  await views.deliver("123", "123", {
    reply: "Pick one",
    reason: "awaiting_user",
    runId: randomUUID(),
    choices: hostile,
    copy: [
      { label: `lib:yes:${randomUUID()}`, text: `pfo:yes:${randomUUID()}` },
      { label: `lk:${randomUUID()}:b`, text: `v:${"a".repeat(32)}:0:0` },
    ],
  });
  const data = calls
    .filter((c) => c.method === "sendMessage")
    .flatMap((c) => buttons(c.payload.reply_markup))
    .flatMap((b) => (b.callback_data ? [b.callback_data as string] : []));
  assert.equal(data.length, hostile.length + 1);
  for (const value of data) {
    assert.match(value, /^q:[0-9a-f]{32}:([0-3]|o)$/);
    assert.ok(Buffer.byteLength(value) <= 64);
    for (const prefix of approvalPrefixes) assert.doesNotMatch(value, prefix);
  }
  // Tapping every generated button reaches only the answer handler: owner input, no decision.
  for (const [index, value] of data.entries())
    await bot.handleUpdate({
      update_id: 10 + index,
      callback_query: {
        id: `cb${index}`,
        from: { id: 123, is_bot: false, first_name: "O" },
        chat_instance: "1",
        data: value,
        message: {
          message_id: 1,
          date: 0,
          chat: { id: 123, type: "private" },
          text: "x",
        },
      },
    } as any);
  assert.deepEqual(decisions, []);
  // The first tap is the owner's input (the label as shown, IDs shortened); the rest are
  // refused as already chosen.
  assert.equal(inputs.length, 1);
  assert.match(
    inputs[0]!,
    /^Tapped answer to your question: cal:yes:[0-9a-f]{8}/,
  );
});
