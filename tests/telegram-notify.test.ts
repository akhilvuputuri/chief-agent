import test from "node:test";
import assert from "node:assert/strict";
import { Bot, GrammyError, HttpError } from "grammy";
import { parseQuietHours } from "../src/coding/notices.js";
import {
  currentNotifyKind,
  notificationTiers,
  notifying,
  notifyingByDefault,
  rings,
  workNotifyKind,
  type NotifyKind,
} from "../src/telegram-notify.js";
import {
  FLOOD_RETRIES,
  FLOOD_WAIT_MAX_S,
  retryFloodControl,
} from "../src/telegram-retry.js";
import {
  TelegramSendWithheld,
  withTelegramSendGuard,
} from "../src/telegram-topics.js";
import { readConfig } from "../src/config.js";

/** A Singapore wall-clock time on an ordinary day (UTC+8, no daylight saving). */
const sgt = (hhmm: string) => new Date(`2026-12-07T${hhmm}:00+08:00`);

test("every delivery kind has its tier, and quiet hours silence all but replies and reminders", () => {
  const expected: Record<NotifyKind, [day: boolean, night: boolean]> = {
    reply: [true, true],
    reminder: [true, true],
    approval: [true, false],
    briefing: [true, false],
    report: [true, false],
    // Operational warnings that need the owner (polling outage, IBKR access ended, boxes).
    warning: [true, false],
    progress: [false, false],
    status: [false, false],
    background: [false, false],
    feed: [false, false],
    notice: [false, false],
  };
  for (const [kind, [day, night]] of Object.entries(expected)) {
    assert.equal(rings(kind as NotifyKind, false), day, `${kind} by day`);
    assert.equal(rings(kind as NotifyKind, true), night, `${kind} at night`);
  }
  // Background work: routines and owner-started work report; the rest is Chief's own.
  assert.equal(workNotifyKind({ reply: "x" } as any), "report");
  assert.equal(
    workNotifyKind({ sourceLabel: "From routine 'Morning check':" }),
    "report",
  );
  assert.equal(
    workNotifyKind({ sourceLabel: "From a command Chief ran:" }),
    "background",
  );
  assert.equal(
    workNotifyKind({ sourceLabel: "From background work:" }),
    "background",
  );
  assert.equal(workNotifyKind("notice text"), "background");
});

test("notifying scopes nest: a reply turn's cards ring as replies, silent kinds stay silent, closed scopes fall back", async () => {
  assert.equal(currentNotifyKind(), "notice", "no scope is Chief's own");
  let leaked: Promise<NotifyKind> | undefined;
  await notifying("reply", async () => {
    assert.equal(currentNotifyKind(), "reply");
    await notifying("approval", async () =>
      assert.equal(currentNotifyKind(), "reply"),
    );
    await notifying("progress", async () =>
      assert.equal(currentNotifyKind(), "progress"),
    );
    // Work a handler leaves running is no longer a reply once the handler returned.
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    leaked = gate.then(() => currentNotifyKind());
    setImmediate(go);
  });
  assert.equal(await leaked, "notice");
  await notifying("report", async () => {
    await notifying("approval", async () =>
      assert.equal(currentNotifyKind(), "approval"),
    );
    await notifying("status", async () =>
      assert.equal(currentNotifyKind(), "status"),
    );
  });
  // The coding transport's default applies only where no scope chose a kind already.
  await notifyingByDefault("report", async () =>
    assert.equal(currentNotifyKind(), "report"),
  );
  await notifying("status", () =>
    notifyingByDefault("report", async () =>
      assert.equal(currentNotifyKind(), "status"),
    ),
  );
});

function tieredBot(clock: () => Date, quiet = "23:00-07:00") {
  const bot = new Bot("123:long-test-token");
  const calls: { method: string; payload: any }[] = [];
  bot.api.config.use(async (_previous, method, payload) => {
    calls.push({ method, payload });
    return { ok: true, result: { message_id: calls.length } } as any;
  });
  notificationTiers(bot.api, new Set(["123"]), parseQuietHours(quiet), clock);
  const silent = () => calls.at(-1)!.payload.disable_notification === true;
  return { bot, calls, silent };
}

test("the tier transformer sets disable_notification for owner sends by kind", async () => {
  const { bot, calls, silent } = tieredBot(() => sgt("12:00"));
  const send = (kind: NotifyKind | undefined, extra = {}) =>
    kind
      ? notifying(kind, () => bot.api.sendMessage("123", "x", extra))
      : bot.api.sendMessage("123", "x", extra);
  for (const kind of [
    "reply",
    "approval",
    "briefing",
    "reminder",
    "report",
  ] as const) {
    await send(kind);
    assert.equal(silent(), false, kind);
  }
  for (const kind of [
    "progress",
    "status",
    "background",
    "feed",
    "notice",
  ] as const) {
    await send(kind);
    assert.equal(silent(), true, kind);
  }
  await send(undefined);
  assert.equal(
    silent(),
    true,
    "a send outside any scope is Chief's own: silent",
  );
  // An explicit choice at the call site wins.
  await send("reply", { disable_notification: true });
  assert.equal(silent(), true);
  await send("feed", { disable_notification: false });
  assert.equal(silent(), false);
  // Other chats and methods without the parameter are untouched.
  await bot.api.sendMessage("456", "x");
  assert.equal(calls.at(-1)!.payload.disable_notification, undefined);
  await bot.api.sendChatAction("123", "typing");
  assert.equal(calls.at(-1)!.payload.disable_notification, undefined);
  // Media and voice follow the same tier.
  await notifying("feed", () =>
    bot.api.sendDocument("123", "file-id", { caption: "x" }),
  );
  assert.equal(silent(), true);
});

test("quiet hours: inside and outside the window, across midnight, and a reminder still rings", async () => {
  let now = sgt("23:30");
  const { bot, silent } = tieredBot(() => now);
  const send = (kind: NotifyKind) =>
    notifying(kind, () => bot.api.sendMessage("123", "x"));
  const at = async (hhmm: string, kind: NotifyKind) => {
    now = sgt(hhmm);
    await send(kind);
    return silent();
  };
  // Inside 23:00-07:00, on both sides of midnight.
  for (const time of ["23:00", "23:30", "00:00", "02:15", "06:59"]) {
    assert.equal(await at(time, "approval"), true, `approval at ${time}`);
    assert.equal(await at(time, "briefing"), true, `briefing at ${time}`);
    assert.equal(await at(time, "report"), true, `report at ${time}`);
    assert.equal(await at(time, "reminder"), false, `reminder at ${time}`);
    assert.equal(await at(time, "reply"), false, `reply at ${time}`);
  }
  // Outside the window.
  for (const time of ["07:00", "12:00", "22:59"]) {
    assert.equal(await at(time, "approval"), false, `approval at ${time}`);
    assert.equal(await at(time, "briefing"), false, `briefing at ${time}`);
    assert.equal(await at(time, "feed"), true, `feed at ${time}`);
  }
  // An empty setting turns quiet hours off.
  const off = tieredBot(() => sgt("02:00"), "");
  await notifying("approval", () => off.bot.api.sendMessage("123", "x"));
  assert.equal(off.silent(), false);
  // The reviewed default.
  assert.equal(
    readConfig({
      DATABASE_URL: "postgres://x:x@localhost/x",
      TELEGRAM_BOT_TOKEN: "123:long-test-token",
      TELEGRAM_ALLOWED_USER_IDS: "123",
    }).QUIET_HOURS,
    "23:00-07:00",
  );
});

function floodBot(
  answers: Array<
    { ok: true } | { code: number; retryAfter?: number } | { network: true }
  >,
) {
  const bot = new Bot("123:long-test-token");
  const calls: string[] = [];
  const waits: number[] = [];
  bot.api.config.use(async (_previous, method) => {
    calls.push(method);
    const answer = answers.shift() ?? { ok: true };
    if ("network" in answer)
      throw new HttpError("Network request failed", new Error("ECONNRESET"));
    if ("ok" in answer)
      return { ok: true, result: { message_id: calls.length } } as any;
    return {
      ok: false,
      error_code: answer.code,
      description: answer.code === 429 ? "Too Many Requests" : "Bad Request",
      ...(answer.retryAfter !== undefined
        ? { parameters: { retry_after: answer.retryAfter } }
        : {}),
    } as any;
  });
  retryFloodControl(bot.api, async (ms) => {
    waits.push(ms);
  });
  return { bot, calls, waits };
}

test("a 429 with retry_after is retried after the wait and then succeeds", async () => {
  const f = floodBot([{ code: 429, retryAfter: 3 }, { ok: true }]);
  const sent = await f.bot.api.sendMessage("123", "hello");
  assert.equal(sent.message_id, 2);
  assert.deepEqual(f.calls, ["sendMessage", "sendMessage"]);
  assert.deepEqual(f.waits, [3000]);
});

test("flood control gives up after 3 retries, on a long wait, and never retries other failures, getUpdates or best-effort presence calls", async () => {
  const always = floodBot(
    Array.from({ length: 10 }, () => ({ code: 429, retryAfter: 1 })),
  );
  await assert.rejects(
    always.bot.api.sendMessage("123", "hello"),
    (error: unknown) =>
      error instanceof GrammyError && error.error_code === 429,
  );
  assert.equal(always.calls.length, 1 + FLOOD_RETRIES);
  assert.equal(FLOOD_RETRIES, 3);

  const long = floodBot([{ code: 429, retryAfter: FLOOD_WAIT_MAX_S + 1 }]);
  await assert.rejects(long.bot.api.sendMessage("123", "hello"));
  assert.equal(long.calls.length, 1, "a wait over 10 s fails as before");

  const bare = floodBot([{ code: 429 }]);
  await assert.rejects(bare.bot.api.sendMessage("123", "hello"));
  assert.equal(
    bare.calls.length,
    1,
    "a 429 without retry_after is not retried",
  );

  const network = floodBot([{ network: true }, { ok: true }]);
  await assert.rejects(
    network.bot.api.sendMessage("123", "hello"),
    (error: unknown) => error instanceof HttpError,
  );
  assert.equal(network.calls.length, 1, "an uncertain send is never repeated");

  const refused = floodBot([{ code: 400 }, { ok: true }]);
  await assert.rejects(refused.bot.api.sendMessage("123", "hello"));
  assert.equal(refused.calls.length, 1);

  const polling = floodBot([{ code: 429, retryAfter: 1 }, { ok: true }]);
  await assert.rejects(polling.bot.api.getUpdates({ timeout: 0 }));
  assert.deepEqual(polling.calls, ["getUpdates"]);
  assert.deepEqual(polling.waits, []);

  // A live draft frame and the typing indicator stop at their first failure by design.
  const typing = floodBot([{ code: 429, retryAfter: 1 }, { ok: true }]);
  await assert.rejects(typing.bot.api.sendChatAction("123", "typing"));
  assert.deepEqual(typing.calls, ["sendChatAction"]);
  const draft = floodBot([{ code: 429, retryAfter: 1 }, { ok: true }]);
  await assert.rejects(draft.bot.api.sendMessageDraft(123, 7, "partial"));
  assert.deepEqual(draft.calls, ["sendMessageDraft"]);
  assert.deepEqual([...typing.waits, ...draft.waits], []);
});

test("a send whose delivery guard went stale during the wait is withheld, not sent late", async () => {
  const f = floodBot([{ code: 429, retryAfter: 2 }, { ok: true }]);
  let current = true;
  const sending = withTelegramSendGuard(
    async () => current,
    () => f.bot.api.sendMessage("123", "late reply"),
  );
  current = false;
  await assert.rejects(
    sending,
    (error) => error instanceof TelegramSendWithheld,
  );
  assert.deepEqual(f.calls, ["sendMessage"]);
});
