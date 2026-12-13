import { context } from "./context.js";
import { finishSchema } from "./answer.js";
import type { AgentRequest } from "./protocol.js";
import type {
  Message,
  ModelAdapter,
  ModelMessage,
  ReasoningEffort,
  ToolDefinition,
} from "./model.js";

/**
 * `/btw <question>`: a side question answered at once, beside whatever turn is running. It is
 * never recorded as a conversation input, so it cannot join, steer, supersede or delay that
 * turn or its delivery. Listed here so a command menu built from the handled commands can
 * offer it like the others.
 */
export const asideCommand = {
  command: "btw",
  description:
    "Ask a quick side question without interrupting the current work",
} as const;
const pattern = /^\/btw(?:@\w+)?(?:\s+([\s\S]*))?$/i;
/** The question of a typed `/btw` command ("" when it has none), undefined for anything else. */
export function asideQuestion(typed: string | undefined) {
  const match = typed === undefined ? null : pattern.exec(typed);
  return match ? (match[1] ?? "").trim() : undefined;
}

/** One coordinator model call, as custom-agent.ts sends it (AgentRequest.onModelCall). */
export type ModelCall = {
  model: ModelAdapter;
  /** The call's messages, its trailing per-call state message included. */
  messages: ModelMessage[];
  cacheBreaks: number[];
  tools: ToolDefinition[];
  effort: ReasoningEffort;
  /** The runtime context the call was built from; its stable part is in the opening message. */
  runtimeContext: string;
};
/**
 * The owner's latest coordinator call, kept so an aside can send the same prefix and read the
 * prompt cache that call wrote. `run` is the foreground turn that made it.
 */
export type ForkPoint = ModelCall & {
  user: string;
  run: string;
  cacheKey?: string;
  memories: AgentRequest["memories"];
  learned?: AgentRequest["learned"];
  systemInstructions?: string;
};

export function asideNote(now = new Date()) {
  return (
    "The owner's last message is a side question sent with /btw. Answer it now, briefly, from this conversation and what you already know. " +
    "It is a separate quick reply: any work in progress above carries on without it and will answer in its own reply, so do not continue, redo or report on that work beyond what the question asks. " +
    "Reply in plain text and call no tool: none will run here, so this reply cannot start work, look anything up, change or save anything, or ask for an approval. " +
    "If the question needs any of that, say so in a sentence and suggest sending it as a normal message.\nSingapore time: " +
    now.toLocaleString("en-SG", { timeZone: "Asia/Singapore" })
  );
}

/**
 * An aside during a running turn: that turn's latest call exactly as it was sent, without the
 * per-call state message, then the question and a trailing note. Everything before the
 * question is byte-identical to the coordinator's request, so the request reads the entry the
 * turn's last call wrote; only the question and the note are new.
 */
export function forkedRequest(fork: ModelCall, question: string, now?: Date) {
  const last = fork.messages.at(-1);
  const prefix =
    last?.role === "system" && fork.messages.length > 1
      ? fork.messages.slice(0, -1)
      : fork.messages;
  return {
    messages: [
      ...prefix,
      { role: "user" as const, content: question },
      { role: "system" as const, content: asideNote(now) },
    ] as ModelMessage[],
    cacheBreaks: fork.cacheBreaks.filter((b) => b < prefix.length),
  };
}

/**
 * An aside with no turn running: built as the next owner message would be (context.ts, from
 * the stored history), with the last call's opening message, configuration and tools. Its first
 * mark then reads the entry the last turn wrote at the end of its previous exchange (journal
 * 234), and its second writes the one the next turn reads.
 */
export function nextTurnRequest(
  base: Omit<ModelCall, "model" | "messages" | "cacheBreaks" | "effort"> & {
    memories: AgentRequest["memories"];
    learned?: AgentRequest["learned"];
    systemInstructions?: string;
  },
  history: Message[],
  historyOmitted: number,
  question: string,
  now?: Date,
) {
  const input = context(
    {
      runId: "aside",
      capability: "aside",
      message: question,
      history,
      historyOmitted,
      turnStart: history.length,
      memories: base.memories,
      learned: base.learned,
      systemInstructions: base.systemInstructions,
      runtime: { context: base.runtimeContext, tools: base.tools },
    },
    [...history, { role: "user", content: question }],
  );
  // The per-call state message (runtime state of the last turn) gives way to the aside note.
  return {
    messages: [
      ...input.messages.slice(0, -1),
      { role: "system" as const, content: asideNote(now) },
    ] as ModelMessage[],
    cacheBreaks: input.cacheBreaks,
  };
}

/**
 * The answer in a model response. Plain text, or the reply of a finish_turn call (the
 * coordinator's usual way to answer). No call is ever dispatched: any other requested call is
 * only named in `ignored`, and a response that asked for one gets no answer from its text,
 * which would read as if the work were being done.
 */
export function asideReply(message: Message) {
  const calls = message.tool_calls ?? [];
  const ignored = calls
    .map((c) => c.function.name)
    .filter((name) => name !== "finish_turn");
  let finished: string | undefined;
  for (const c of calls) {
    if (c.function.name !== "finish_turn") continue;
    try {
      const parsed = finishSchema.safeParse(JSON.parse(c.function.arguments));
      if (parsed.success) finished = parsed.data.reply;
    } catch {
      // An unparsable finish_turn gives no answer.
    }
  }
  const text = message.content?.trim() || undefined;
  const reply = finished ?? (ignored.length ? undefined : text);
  return { reply, ignored };
}

export const ASIDE_NEEDS_WORK =
  "That needs me to look something up or act, which a /btw side question cannot do. Send it as a normal message and I'll take it on.";

/** How an answered aside is kept in the conversation: one assistant message (see appendAside). */
export function asideMessage(question: string, answer: string): Message {
  return {
    role: "assistant",
    content: `[Side question the owner asked with /btw, answered apart from the main turn]\nOwner: ${question}\nChief: ${answer}`,
  };
}
