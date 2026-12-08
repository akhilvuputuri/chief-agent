import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

/** One thing the bot put in the chat, as the owner's Telegram app would show it. */
export type Shown = {
  messageId: number;
  chat: number;
  /** The topic it was sent in, when the chat has topics. */
  thread?: number;
  kind:
    "text" | "document" | "photo" | "voice" | "animation" | "audio" | "poll";
  /** The message text, or a file's caption. */
  text: string;
  /** The rows of buttons under it. */
  buttons: { text: string; data?: string; url?: string }[][];
  /** A sent file's name. */
  fileName?: string;
  edited: boolean;
  deleted: boolean;
  /** The bot's reaction on this message, when it set one. */
  reaction?: string;
  pinned?: boolean;
};

export type FakeTelegram = Awaited<ReturnType<typeof fakeTelegram>>;

const BOT = {
  id: 7000000001,
  is_bot: true,
  first_name: "Chief self-test",
  username: "chief_selftest_bot",
};

/**
 * A stand-in for Telegram's Bot API on this machine: the methods Chief calls, and no more.
 * Chief's own Telegram code talks to it over HTTP exactly as it talks to Telegram (set
 * TELEGRAM_API_ROOT to `root`), and `owner(id)` plays a person in a private chat with the
 * bot: sending messages and files, tapping buttons, reading what the bot showed.
 *
 * It keeps everything in memory and knows nothing about Telegram's own rules (rate limits,
 * message length, formatting errors). A method Chief calls that is not here is answered with
 * an error and listed in `unknown`, so a gap shows up as a failure and not as a silent pass.
 */
export async function fakeTelegram(options: { topics?: boolean } = {}) {
  const shown: Shown[] = [];
  const calls: { method: string; payload: Record<string, any> }[] = [];
  const unknown: string[] = [];
  /** Live-typing drafts the bot showed, in order: the draft's text and its chat. */
  const drafts: { chat: number; thread?: number; text: string }[] = [];
  /** Reactions the bot set on messages, including the owner's. */
  const reactions: { chat: number; messageId: number; emoji: string }[] = [];
  let commands: unknown[] = [];
  const answered = new Set<string>();
  const files = new Map<string, { path: string; bytes: Uint8Array }>();
  let nextMessage = 100;
  let nextUpdate = 1;
  let nextThread = 10;
  let nextFile = 1;
  let pending: any[] = [];
  let waiting: (() => void)[] = [];
  let closed = false;
  const wake = () => {
    for (const resolve of waiting.splice(0)) resolve();
  };
  const push = (update: Record<string, unknown>) => {
    pending.push({ update_id: nextUpdate++, ...update });
    wake();
  };

  const buttons = (markup: any): Shown["buttons"] =>
    (markup?.inline_keyboard ?? []).map((row: any[]) =>
      row.map((b) => ({
        text: String(b.text),
        ...(b.callback_data ? { data: String(b.callback_data) } : {}),
        ...(b.url || b.web_app?.url ? { url: b.url ?? b.web_app.url } : {}),
      })),
    );
  const json = (value: unknown) => {
    if (typeof value !== "string") return value;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  };
  const message = (s: Shown, extra: Record<string, unknown> = {}) => ({
    message_id: s.messageId,
    date: Math.floor(Date.now() / 1000),
    chat: { id: s.chat, type: "private", first_name: "Owner" },
    from: BOT,
    ...(s.thread
      ? { message_thread_id: s.thread, is_topic_message: true }
      : {}),
    ...(s.kind === "text"
      ? { text: s.text }
      : s.kind === "poll"
        ? {}
        : { caption: s.text }),
    ...extra,
  });
  const show = (kind: Shown["kind"], p: Record<string, any>) => {
    const entry: Shown = {
      messageId: nextMessage++,
      chat: Number(p.chat_id),
      ...(p.message_thread_id ? { thread: Number(p.message_thread_id) } : {}),
      kind,
      text: String(
        (kind === "text" || kind === "poll" ? p.text : p.caption) ?? "",
      ),
      buttons: buttons(json(p.reply_markup)),
      ...(p.fileName ? { fileName: p.fileName } : {}),
      edited: false,
      deleted: false,
    };
    shown.push(entry);
    return entry;
  };
  const find = (p: Record<string, any>) =>
    shown.find(
      (s) =>
        s.messageId === Number(p.message_id) && s.chat === Number(p.chat_id),
    );
  const missing = {
    ok: false,
    error_code: 400,
    description: "Bad Request: message to edit not found",
  };

  const methods: Record<string, (p: Record<string, any>) => unknown> = {
    getMe: () => ({
      ...BOT,
      can_join_groups: false,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
      has_topics_enabled: !!options.topics,
    }),
    deleteWebhook: () => true,
    setMyCommands: (p) => {
      commands = (json(p.commands) as unknown[]) ?? [];
      return true;
    },
    getMyCommands: () => commands,
    deleteMyCommands: () => {
      commands = [];
      return true;
    },
    sendChatAction: () => true,
    sendMessageDraft: (p) => {
      drafts.push({
        chat: Number(p.chat_id),
        ...(p.message_thread_id ? { thread: Number(p.message_thread_id) } : {}),
        text: String(p.text ?? ""),
      });
      return true;
    },
    setMessageReaction: (p) => {
      const emoji = (json(p.reaction) as { emoji?: string }[] | undefined)?.[0]
        ?.emoji;
      if (emoji)
        reactions.push({
          chat: Number(p.chat_id),
          messageId: Number(p.message_id),
          emoji,
        });
      const s = find(p);
      if (s) s.reaction = emoji;
      return true;
    },
    pinChatMessage: (p) => {
      const s = find(p);
      if (s) s.pinned = true;
      return true;
    },
    unpinChatMessage: (p) => {
      const s = find(p);
      if (s) s.pinned = false;
      return true;
    },
    sendPoll: (p) => {
      const s = show("poll", { ...p, text: p.question });
      return message(s, {
        poll: {
          id: `poll-${s.messageId}`,
          question: String(p.question ?? ""),
          options: ((json(p.options) as any[]) ?? []).map((o) => ({
            text: typeof o === "string" ? o : String(o.text),
            voter_count: 0,
          })),
          total_voter_count: 0,
          is_closed: false,
          is_anonymous: false,
          type: "regular",
          allows_multiple_answers: !!p.allows_multiple_answers,
        },
      });
    },
    sendAudio: (p) => {
      const s = show("audio", p);
      return message(s, {
        audio: {
          file_id: `sent-${s.messageId}`,
          file_unique_id: "u",
          duration: 1,
        },
      });
    },
    sendMessage: (p) => message(show("text", p)),
    sendDocument: (p) => {
      const s = show("document", p);
      return message(s, {
        document: { file_id: `sent-${s.messageId}`, file_unique_id: "u" },
      });
    },
    sendPhoto: (p) => {
      const s = show("photo", p);
      return message(s, {
        photo: [
          {
            file_id: `sent-${s.messageId}`,
            file_unique_id: "u",
            width: 1,
            height: 1,
          },
        ],
      });
    },
    sendVoice: (p) => {
      const s = show("voice", p);
      return message(s, {
        voice: {
          file_id: `sent-${s.messageId}`,
          file_unique_id: "u",
          duration: 1,
        },
      });
    },
    sendAnimation: (p) => {
      const s = show("animation", p);
      return message(s, {
        animation: {
          file_id: `sent-${s.messageId}`,
          file_unique_id: "u",
          width: 1,
          height: 1,
          duration: 1,
        },
      });
    },
    editMessageText: (p) => {
      const s = find(p);
      if (!s) return missing;
      s.text = String(p.text ?? "");
      if (p.reply_markup !== undefined)
        s.buttons = buttons(json(p.reply_markup));
      s.edited = true;
      return message(s);
    },
    editMessageReplyMarkup: (p) => {
      const s = find(p);
      if (!s) return missing;
      s.buttons = buttons(json(p.reply_markup));
      s.edited = true;
      return message(s);
    },
    deleteMessage: (p) => {
      const s = find(p);
      if (s) s.deleted = true;
      return true;
    },
    answerCallbackQuery: (p) => {
      answered.add(String(p.callback_query_id));
      return true;
    },
    createForumTopic: (p) => ({
      message_thread_id: nextThread++,
      name: String(p.name),
      icon_color: 7322096,
    }),
    editForumTopic: () => true,
    getFile: (p) => {
      const file = files.get(String(p.file_id));
      return file
        ? {
            file_id: p.file_id,
            file_unique_id: "u",
            file_size: file.bytes.length,
            file_path: file.path,
          }
        : {
            ok: false,
            error_code: 400,
            description: "Bad Request: file not found",
          };
    },
  };

  const body = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks);
    const type = req.headers["content-type"] ?? "";
    if (!raw.length) return {};
    if (type.includes("application/json")) return JSON.parse(raw.toString());
    // A file upload: the fields as text, and a file's name in place of its bytes.
    const form = await new Request("http://fake.invalid/", {
      method: "POST",
      headers: { "content-type": type },
      body: raw,
    }).formData();
    const fields: Record<string, any> = {};
    for (const [name, value] of form.entries())
      if (typeof value === "string") fields[name] = json(value);
      else fields.fileName = value.name;
    return fields;
  };

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://fake.invalid");
      const download = /^\/file\/bot[^/]+\/(.+)$/.exec(url.pathname);
      if (download) {
        const file = [...files.values()].find((f) => f.path === download[1]);
        res.writeHead(file ? 200 : 404);
        res.end(file ? Buffer.from(file.bytes) : "");
        return;
      }
      const method = /^\/bot[^/]+\/(\w+)$/.exec(url.pathname)?.[1] ?? "";
      const payload: Record<string, any> = {
        ...Object.fromEntries(
          [...url.searchParams].map(([k, v]) => [k, json(v)]),
        ),
        ...(await body(req)),
      };
      const reply = (result: any) => {
        const failed = result && result.ok === false;
        res.writeHead(failed ? result.error_code : 200, {
          "content-type": "application/json",
        });
        res.end(JSON.stringify(failed ? result : { ok: true, result }));
      };
      if (method === "getUpdates") {
        // Everything below the offset is confirmed. The long poll is answered as soon as
        // there is something, and otherwise after at most a second.
        pending = pending.filter(
          (u) => u.update_id >= Number(payload.offset ?? 0),
        );
        if (!pending.length && !closed)
          await new Promise<void>((resolve) => {
            waiting.push(resolve);
            setTimeout(resolve, 1000).unref();
          });
        reply(pending);
        return;
      }
      calls.push({ method, payload });
      const handler = methods[method];
      if (!handler) {
        unknown.push(method);
        reply({
          ok: false,
          error_code: 404,
          description: `Not Found: ${method} is not in the self-test's Telegram`,
        });
        return;
      }
      reply(handler(payload));
    })().catch(() => {
      res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    /** What TELEGRAM_API_ROOT is set to. */
    root,
    shown,
    calls,
    /** Bot API methods Chief called that this stand-in does not have. */
    unknown,
    drafts,
    reactions,
    /** True while an update is waiting to be fetched. */
    undelivered: () => pending.length > 0,
    /** A person with this Telegram id, in a private chat with the bot. */
    owner(id: number) {
      const from = { id, is_bot: false, first_name: "Owner" };
      const chat = { id, type: "private", first_name: "Owner" };
      const incoming = (
        extra: Record<string, unknown>,
        thread?: number,
      ): number => {
        const message_id = nextMessage++;
        push({
          message: {
            message_id,
            date: Math.floor(Date.now() / 1000),
            chat,
            from,
            ...(thread
              ? { message_thread_id: thread, is_topic_message: true }
              : {}),
            ...extra,
          },
        });
        return message_id;
      };
      return {
        id,
        /** Sends a text message; returns its message id. */
        send: (text: string, thread?: number) => incoming({ text }, thread),
        /** Sends a file, with an optional caption. */
        sendDocument(
          name: string,
          mimeType: string,
          bytes: Uint8Array,
          caption?: string,
          thread?: number,
        ) {
          const file_id = `in-${nextFile++}`;
          files.set(file_id, { path: `documents/${file_id}-${name}`, bytes });
          return incoming(
            {
              document: {
                file_id,
                file_unique_id: file_id,
                file_name: name,
                mime_type: mimeType,
                file_size: bytes.length,
              },
              ...(caption ? { caption } : {}),
            },
            thread,
          );
        },
        /** Taps the button with this label under a message; returns the query's id. */
        tap(on: Shown, label: string) {
          const button = on.buttons.flat().find((b) => b.text === label);
          if (!button?.data)
            throw new Error(`No button "${label}" to tap on that message`);
          const id = `q${nextUpdate}`;
          push({
            callback_query: {
              id,
              from,
              chat_instance: "self-test",
              data: button.data,
              message: message(on),
            },
          });
          return id;
        },
        /** What the bot has shown this person and not deleted, oldest first. */
        sees: () => shown.filter((s) => s.chat === id && !s.deleted),
      };
    },
    /** Whether the bot has answered this tap. */
    wasAnswered: (query: string) => answered.has(query),
    async close() {
      closed = true;
      wake();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
