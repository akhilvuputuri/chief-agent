import { test } from "node:test";
import assert from "node:assert/strict";
import { GrammyError } from "grammy";
import { fixture, startCard } from "./helpers/coding-fixture.js";
import { migratedPGlite } from "./helpers/pglite.js";
import { TelegramTopics } from "../src/telegram-topics.js";
import {
  CodingJobTopics,
  jobForThread,
  jobTopicName,
  withoutTopicJob,
} from "../src/coding/job-topics.js";
import { recordCodingSent } from "../src/telegram-sent.js";
import { ensureUser, type Database } from "../src/db.js";
import type { Destination } from "../src/delivery-routing.js";
import { telegram } from "../src/telegram.js";
import { readConfig } from "../src/config.js";
import { Assistant } from "../src/agent.js";
import { JobTools } from "../src/tools.js";
import {
  inQuietHours,
  parseQuietHours,
  type QuietHours,
} from "../src/coding/notices.js";

type F = Awaited<ReturnType<typeof fixture>>;
const hour = 3600000;
/** Milliseconds from `from` to the next hh:00 in Asia/Singapore (UTC+8). */
const untilSingapore = (from: Date, h: number) => {
  const local = (from.getTime() + 8 * hour) % (24 * hour);
  return (h * hour - local + 24 * hour) % (24 * hour) || 24 * hour;
};
const clock = (f: F) => (f.c as unknown as { clock: () => Date }).clock();

const refused = (description: string, method = "createForumTopic") =>
  new GrammyError(
    `Call to '${method}' failed!`,
    { ok: false, error_code: 400, description },
    method,
    {},
  );

/** A fake Bot API for the fixed topics (Coding is thread 41) and the job topics after them. */
function botApi(options: { topics?: boolean } = {}) {
  let thread = 40;
  let message = 700;
  const created: { name: string; icon_color?: number }[] = [];
  const renames: { thread: number; name?: string }[] = [];
  const sent: { thread?: number; text: string; extra: any }[] = [];
  let failCreate: Error | undefined;
  let failRename: Error | undefined;
  const api = {
    getMe: async () => ({ has_topics_enabled: options.topics ?? true }) as any,
    createForumTopic: async (
      _chat: string | number,
      name: string,
      other?: { icon_color?: number },
    ) => {
      if (failCreate && !["News", "Markets", "Coding", "Main"].includes(name))
        throw failCreate;
      created.push({ name, icon_color: other?.icon_color });
      return { message_thread_id: ++thread, name, icon_color: 0 } as any;
    },
    editForumTopic: async (
      _chat: string | number,
      id: number,
      other?: { name?: string },
    ) => {
      if (failRename) {
        const error = failRename;
        failRename = undefined;
        throw error;
      }
      renames.push({ thread: id, name: other?.name });
      return true as const;
    },
    sendMessage: async (_chat: string | number, text: string, extra?: any) => {
      sent.push({ thread: extra?.message_thread_id, text, extra });
      return { message_id: ++message } as any;
    },
  };
  return {
    api,
    created,
    renames,
    sent,
    failCreate: (error: Error) => {
      failCreate = error;
    },
    failRename: (error: Error) => {
      failRename = error;
    },
  };
}

async function setup(
  f: F,
  options: { topics?: boolean; create?: boolean } = {},
) {
  const bot = botApi(options);
  const topics = new TelegramTopics(f.db, bot.api as any);
  // Coding is 41: the fixed topics are made first, as at startup.
  if (options.topics !== false) await topics.thread("a", "coding");
  const jobTopics = new CodingJobTopics(f.db, topics, bot.api as any, {
    create: options.create ?? true,
    allowed: (user) => user === "a",
    username: () => "chief_test_bot",
  });
  const sends: { target: Destination; text: string; approval?: any }[] = [];
  let receipt = 500;
  const send = async (
    _user: string,
    target: Destination,
    text: string,
    approval?: unknown,
  ) => {
    sends.push({ target, text, approval });
    return { message_id: ++receipt };
  };
  const deliver = (quietHours?: QuietHours) =>
    f.c.deliver(send, {
      edit: async () => undefined,
      route: (job) => jobTopics.route(job),
      ...(quietHours ? { quietHours } : {}),
    });
  return { bot, topics, jobTopics, sends, deliver };
}

const saved = async (f: F, job: string) =>
  (
    await f.db.query(
      "SELECT payload FROM coding_events WHERE job_id=$1 AND event_key='telegram-topic'",
      [job],
    )
  ).rows[0]?.payload;

test("a started job gets its own topic: its status and question go there, Coding gets one silent pointer", async (t) => {
  const f = await fixture(t);
  const job = await f.start();
  await f.c.tick();
  const s = await setup(f);
  const j = await f.row(job.id);
  await f.c.progress(j, {
    key: "build",
    stage: "implementing",
    summary: "Implementation started",
  });
  await s.deliver();
  // The topic is named from the job's goal, in Coding's colour, and stored with the job.
  assert.deepEqual(s.bot.created.at(-1), {
    name: "Fix a synthetic bug",
    icon_color: 0xffd67e,
  });
  const topic = await saved(f, job.id);
  assert.equal(topic.state, "open");
  assert.equal(topic.threadId, 42);
  assert.deepEqual(s.sends[0]!.target, { kind: "thread", threadId: 42 });
  assert.match(s.sends[0]!.text, /Implementation started/);
  // Coding stays the index: one silent line with a link to the topic.
  const pointer = s.bot.sent.find((m) => m.text.startsWith("Started:"))!;
  assert.equal(pointer.text, "Started: Fix a synthetic bug → its own topic");
  assert.equal(pointer.thread, 41);
  assert.equal(pointer.extra.disable_notification, true);
  assert.deepEqual(pointer.extra.reply_markup.inline_keyboard, [
    [{ text: "Open topic", url: "https://t.me/chief_test_bot/42" }],
  ]);
  // A question card lands in the same topic, and its receipt binds the answer as before.
  const running = await f.row(job.id);
  await f.c.finish(running, {
    kind: "awaiting_input",
    summary: "Needs a decision",
    question: "Which file should change?",
    options: ["a.ts", "b.ts"],
    checkpoint: running.checkpoint,
    checks: [],
  } as any);
  await s.deliver();
  const question = s.sends.at(-1)!;
  assert.deepEqual(question.target, { kind: "thread", threadId: 42 });
  assert.equal(question.approval?.kind, "ask");
  const card = (
    await f.db.query("SELECT payload FROM coding_events WHERE id=$1", [
      question.approval.id,
    ])
  ).rows[0].payload;
  assert.equal(Number(card.telegramMessageId), 502);
  // One topic per job, one pointer.
  assert.equal(s.bot.created.length, 2);
  assert.equal(
    s.bot.sent.filter((m) => m.text.startsWith("Started:")).length,
    1,
  );
});

test("the Start card stays in Coding: no topic before the owner starts the job", async (t) => {
  const f = await fixture(t);
  const s = await setup(f);
  const bot = s.bot;
  // startCard delivers with its own send, which asserts the Coding destination.
  const original = f.c.deliver.bind(f.c);
  (f.c as any).deliver = (send: any, options: any = {}) =>
    original(send, {
      ...options,
      route: (job: any) => s.jobTopics.route(job),
    });
  const { jobId } = await startCard(f);
  assert.equal(await saved(f, jobId), undefined);
  assert.deepEqual(
    bot.created.map((c) => c.name),
    ["Coding"],
  );
});

test("if the topic cannot be made, the job's messages go to Coding and creation is not retried", async (t) => {
  for (const [error, state] of [
    [refused("Bad Request: the chat is not a forum"), "failed"],
    [new Error("network down"), "uncertain"],
  ] as const) {
    const f = await fixture(t);
    const job = await f.start();
    await f.c.tick();
    const s = await setup(f);
    s.bot.failCreate(error);
    const j = await f.row(job.id);
    await f.c.progress(j, {
      key: "build",
      stage: "implementing",
      summary: "Implementation started",
    });
    await s.deliver();
    assert.deepEqual(s.sends[0]!.target, { kind: "topic", topic: "coding" });
    assert.equal((await saved(f, job.id)).state, state);
    const running = await f.row(job.id);
    await f.c.finish(running, {
      kind: "awaiting_input",
      summary: "Needs a decision",
      question: "Which file should change?",
      checkpoint: running.checkpoint,
      checks: [],
    } as any);
    await s.deliver();
    assert.deepEqual(s.sends[1]!.target, { kind: "topic", topic: "coding" });
    assert.deepEqual(
      s.bot.created.map((c) => c.name),
      ["Coding"],
    );
    assert.equal(
      s.bot.sent.filter((m) => m.text.startsWith("Started:")).length,
      0,
    );
  }
});

test("quiet hours still hold new progress, and no topic or pointer appears until it is sent", async (t) => {
  const quietHours = parseQuietHours("23:00-08:00")!;
  const f = await fixture(t);
  const job = await f.start();
  await f.c.tick();
  const s = await setup(f);
  f.advance(untilSingapore(clock(f), 2));
  assert.equal(inQuietHours(clock(f), quietHours), true);
  await f.c.progress(await f.row(job.id), {
    key: "night",
    stage: "implementing",
    summary: "Implementation started",
  });
  await s.deliver(quietHours);
  assert.equal(s.sends.length, 0);
  assert.equal(await saved(f, job.id), undefined);
  assert.equal(s.bot.sent.length, 0);
  f.advance(untilSingapore(clock(f), 9));
  await s.deliver(quietHours);
  assert.deepEqual(s.sends[0]!.target, { kind: "thread", threadId: 42 });
  assert.equal(
    s.bot.sent.filter((m) => m.text.startsWith("Started:")).length,
    1,
  );
});

test("with threaded mode off or the switch off, coding messages stay in Coding as today", async (t) => {
  for (const options of [{ topics: false }, { create: false }]) {
    const f = await fixture(t);
    const job = await f.start();
    await f.c.tick();
    const s = await setup(f, options);
    const j = await f.row(job.id);
    await f.c.progress(j, {
      key: "build",
      stage: "implementing",
      summary: "Implementation started",
    });
    await s.deliver();
    assert.deepEqual(s.sends[0]!.target, { kind: "topic", topic: "coding" });
    assert.equal(await saved(f, job.id), undefined);
  }
});

test("a finished job's topic gets a status mark, and loses it if the job reopens", async (t) => {
  const f = await fixture(t);
  const job = await f.start();
  await f.c.tick();
  const s = await setup(f);
  const j = await f.row(job.id);
  await f.c.progress(j, {
    key: "build",
    stage: "implementing",
    summary: "Implementation started",
  });
  await s.deliver();
  await s.jobTopics.sweep();
  assert.deepEqual(s.bot.renames, []);
  const set = (state: string, stage: string) =>
    f.db.query("UPDATE coding_jobs SET state=$2,stage=$3 WHERE id=$1", [
      job.id,
      state,
      stage,
    ]);
  await set("failed", "failed");
  await s.jobTopics.sweep();
  await s.jobTopics.sweep();
  assert.deepEqual(s.bot.renames, [
    { thread: 42, name: "❗️ Fix a synthetic bug" },
  ]);
  // Resumed: the mark goes; then merged and deployed: done.
  await set("queued", "queued");
  await s.jobTopics.sweep();
  await set("pr_ready", "deployed");
  await s.jobTopics.sweep();
  await set("cancelled", "queued");
  await s.jobTopics.sweep();
  assert.deepEqual(
    s.bot.renames.slice(1).map((r) => r.name),
    ["Fix a synthetic bug", "🟢 Fix a synthetic bug", "💤 Fix a synthetic bug"],
  );
  // A failed rename waits and is tried again; it never deletes or recreates the topic.
  await set("pr_ready", "merged_on_github");
  s.bot.failRename(new Error("network down"));
  await s.jobTopics.sweep();
  assert.equal(s.bot.renames.length, 4);
  await f.db.query(
    "UPDATE coding_events SET payload=payload || jsonb_build_object('retryAt',(now()-interval '1 second')::text) WHERE job_id=$1 AND event_key='telegram-topic'",
    [job.id],
  );
  await s.jobTopics.sweep();
  assert.equal(s.bot.renames.at(-1)!.name, "🟢 Fix a synthetic bug");
  assert.equal(s.bot.created.length, 2);
});

test("a rename Telegram calls not modified is in place; one it keeps refusing is stopped, an unknown outcome never counts", async (t) => {
  const f = await fixture(t);
  const job = await f.start();
  await f.c.tick();
  const s = await setup(f);
  await f.c.progress(await f.row(job.id), {
    key: "build",
    stage: "implementing",
    summary: "Implementation started",
  });
  await s.deliver();
  const set = (state: string, stage: string) =>
    f.db.query("UPDATE coding_jobs SET state=$2,stage=$3 WHERE id=$1", [
      job.id,
      state,
      stage,
    ]);
  const due = () =>
    f.db.query(
      "UPDATE coding_events SET payload=payload || jsonb_build_object('retryAt',(now()-interval '1 second')::text) WHERE job_id=$1 AND event_key='telegram-topic'",
      [job.id],
    );
  const refused = (description: string) =>
    Object.assign(new Error(description), { error_code: 400, description });
  // Already named so: the mark is saved and not tried again.
  await set("failed", "failed");
  s.bot.failRename(refused("Bad Request: TOPIC_NOT_MODIFIED"));
  await s.jobTopics.sweep();
  assert.equal((await saved(f, job.id)).mark, "❗️");
  await s.jobTopics.sweep();
  assert.deepEqual(s.bot.renames, []);
  // Refused three times, with a network error between that does not count: stopped.
  await set("cancelled", "queued");
  const counts: unknown[] = [];
  for (const error of [
    refused("Bad Request: TOPIC_CLOSED"),
    new Error("network down"),
    refused("Bad Request: TOPIC_CLOSED"),
    refused("Bad Request: TOPIC_CLOSED"),
  ]) {
    s.bot.failRename(error);
    await s.jobTopics.sweep();
    counts.push((await saved(f, job.id)).renameRefusals);
    await due();
  }
  assert.deepEqual(counts, [1, 1, 2, 3]);
  const stopped = await saved(f, job.id);
  assert.equal(stopped.renameRefusals, 3);
  assert.equal(stopped.renameStopped, true);
  assert.equal(stopped.mark, "❗️");
  await s.jobTopics.sweep();
  assert.deepEqual(s.bot.renames, []);
  assert.equal(stopped.state, "open");
});

test("a deleted job topic sends to Coding and is not used again", async (t) => {
  const f = await fixture(t);
  const job = await f.start();
  await f.c.tick();
  const s = await setup(f);
  const j = await f.row(job.id);
  await f.c.progress(j, {
    key: "build",
    stage: "implementing",
    summary: "Implementation started",
  });
  await s.deliver();
  const threads: (number | undefined)[] = [];
  const result = await s.jobTopics.deliver(
    "a",
    { kind: "thread", threadId: 42 },
    async (extra) => {
      threads.push(extra.message_thread_id);
      if (extra.message_thread_id === 42)
        throw refused("Bad Request: message thread not found", "sendMessage");
      return "sent";
    },
  );
  assert.equal(result, "sent");
  assert.deepEqual(threads, [42, 41]);
  assert.equal((await saved(f, job.id)).state, "missing");
  assert.equal(await s.jobTopics.route(await f.row(job.id)), undefined);
  // An unknown outcome is not retried anywhere.
  await assert.rejects(
    s.jobTopics.deliver("a", { kind: "thread", threadId: 42 }, async () => {
      throw new Error("socket hang up");
    }),
    /socket hang up/,
  );
});

test("job topic names follow the goal's first line within Telegram's limit", () => {
  assert.equal(
    jobTopicName({ id: "abc", objective: "\n  Add retry  to the sync\nmore" }),
    "Add retry to the sync",
  );
  assert.equal(
    jobTopicName({ id: "0123456789", objective: "  " }),
    "Coding job 01234567",
  );
  const long = jobTopicName({ id: "x", objective: "🙂".repeat(100) });
  assert(long.length <= 120);
  assert.equal(long, "🙂".repeat(60));
});

test("an owner message typed in a job topic carries that job; the fixed topics route as before", async () => {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  try {
    await ensureUser(db, "123");
    const fixed = new TelegramTopics(db, botApi().api as any);
    await fixed.ensure("123"); // News 41, Markets 42, Coding 43, Main 44
    const job = (
      await db.query(
        `INSERT INTO coding_jobs(id,user_id,request_key,request_hash,origin_run,objective,context,mode,state,stage,summary,checkpoint,base_sha,settings)
         VALUES(gen_random_uuid(),'123','k','h',gen_random_uuid(),'Add retry to the IBKR sync','c','implement','running','implementing','s','{}'::jsonb,$1,'{}'::jsonb) RETURNING id`,
        ["a".repeat(40)],
      )
    ).rows[0].id as string;
    await db.query(
      "INSERT INTO coding_events(job_id,event_key,payload,delivery) VALUES($1,'telegram-topic',$2::jsonb,'suppressed')",
      [
        job,
        JSON.stringify({
          state: "open",
          threadId: 77,
          name: "Add retry to the IBKR sync",
          mark: "",
        }),
      ],
    );
    assert.equal((await jobForThread(db, "123", 77))?.jobId, job);
    assert.equal(await jobForThread(db, "123", 43), undefined);
    assert.equal(await jobForThread(db, "other", 77), undefined);
    const contexts: string[] = [];
    const tools = new JobTools(db, { call: async () => ({}) });
    Object.defineProperty(tools, "coding", { value: {} });
    const assistant = new Assistant(
      db,
      {
        run: async (req) => {
          contexts.push(req.runtime?.context ?? "");
          return {
            reply: "ok",
            history: [...req.history, { role: "user", content: req.message }],
          };
        },
      },
      tools,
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
    const replies: any[] = [];
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === "getMe")
        return {
          ok: true,
          result: {
            id: 999,
            is_bot: true,
            first_name: "T",
            username: "t_bot",
            has_topics_enabled: true,
          },
        } as any;
      if (method === "sendMessage") {
        replies.push(payload);
        return {
          ok: true,
          result: { message_id: 900 + replies.length },
        } as any;
      }
      return { ok: true, result: true } as any;
    });
    await bot.init();
    const update = (id: number, thread?: number) =>
      ({
        update_id: id,
        message: {
          message_id: id,
          date: 0,
          chat: { id: 123, type: "private" },
          from: { id: 123, is_bot: false, first_name: "T" },
          text: `message ${id}`,
          ...(thread
            ? { is_topic_message: true, message_thread_id: thread }
            : {}),
        },
      }) as any;
    await bot.handleUpdate(update(1, 77));
    await bot.handleUpdate(update(2, 43));
    await bot.handleUpdate(update(3, 41));
    await bot.handleUpdate(update(4));
    const rows = (
      await db.query(
        "SELECT metadata->>'topic' AS topic,metadata->>'threadId' AS thread,metadata->'codingJob' AS job FROM conversation_inputs ORDER BY ordinal",
      )
    ).rows;
    assert.deepEqual(
      rows.map((r) => [r.topic, r.thread]),
      [
        [null, "77"],
        ["coding", "43"],
        ["news", "41"],
        ["main", "44"],
      ],
    );
    assert.deepEqual(rows[0].job, {
      jobId: job,
      title: "Add retry to the IBKR sync",
      state: "running",
      stage: "implementing",
      finished: false,
    });
    assert.deepEqual(
      rows.slice(1).map((r) => r.job),
      [null, null, null],
    );
    // The model is told which job the owner means; the other topics carry no job.
    const first = JSON.parse(contexts[0]!);
    assert.equal(first.topic.name, "coding job");
    assert.deepEqual(
      { ...first.topic.job },
      {
        kind: "coding",
        id: job,
        title: "Add retry to the IBKR sync",
        stateAtIntake: "running",
        stageAtIntake: "implementing",
        finished: false,
      },
    );
    for (const context of contexts.slice(1, 4))
      assert.equal(JSON.parse(context).topic?.job, undefined);
    // A reply in the job topic to one of the job's own messages: the reply target names the
    // message, the topic names the job, and the job is not repeated in the reply target.
    await recordCodingSent(
      db,
      "123",
      { message_id: 950, message_thread_id: 77 },
      77,
      [job],
    );
    await bot.handleUpdate({
      update_id: 5,
      message: {
        message_id: 5,
        date: 0,
        chat: { id: 123, type: "private" },
        from: { id: 123, is_bot: false, first_name: "T" },
        text: "why?",
        is_topic_message: true,
        message_thread_id: 77,
        reply_to_message: {
          message_id: 950,
          date: 0,
          chat: { id: 123, type: "private" },
          text: "Coding job: tests failing",
        },
      },
    } as any);
    const replied = JSON.parse(contexts[4]!);
    assert.equal(replied.topic.job.id, job);
    const target = replied.conversation.replyTarget;
    assert.equal(target.messageId, 950);
    assert.equal(target.kind, "coding");
    assert.equal(target.text, "Coding job: tests failing");
    assert.equal(target.jobs, undefined);
    assert.equal(target.job, "the job in topic.job");
    const anchor = replied.conversation.feedAnchor;
    assert.equal(anchor.kind, "sent");
    assert.equal(anchor.jobs, undefined);
    assert.equal(anchor.job, "the job in topic.job");
    assert.equal(
      withoutTopicJob({ jobs: [{ kind: "coding", id: "other" }] }, job).jobs
        .length,
      1,
      "a different job named by the reply stays",
    );
    // Answered in place, in the job's topic.
    assert.equal(replies[0].message_thread_id, 77);
  } finally {
    await pg.close();
  }
});
