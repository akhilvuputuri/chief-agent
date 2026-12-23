import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boundHistory,
  windowStart,
  context as productionContext,
  splitRuntimeContext,
  contextCompactionThreshold,
  ContextLimitError,
} from "../src/context.js";
import {
  compactToolGroup,
  completeMessageGroups,
  exchangeIndex,
  listToolCalls,
  turnDigest,
  type IndexRow,
} from "../src/context-continuity.js";
import { runtimeContext } from "../src/runtime.js";
import { domainOf } from "../src/tool-domains.js";
import type { AgentRequest } from "../src/protocol.js";
import type { Message } from "../src/model.js";

// These scenarios were calibrated at the earlier limits (120k compaction, 400k refusal).
// The mechanics are the same at any size; journal 113 raised the production defaults.
const contextHardLimit = 400000;
const legacyLimits = { compaction: 120000, hard: contextHardLimit };
const context = (
  request: Parameters<typeof productionContext>[0],
  messages: Parameters<typeof productionContext>[1],
  compactForWire?: boolean,
) =>
  productionContext(
    { contextLimits: legacyLimits, ...request },
    messages,
    compactForWire,
  );

const user = (content: string): Message => ({ role: "user", content });
const answer = (content: string): Message => ({ role: "assistant", content });
function toolGroup(name: string, result: unknown, id = name): Message[] {
  return [
    {
      role: "assistant",
      content: null,
      reasoning_details: [{ text: "Internal reasoning ".repeat(1000) }],
      tool_calls: [
        { id, type: "function", function: { name, arguments: "{}" } },
      ],
    },
    { role: "tool", tool_call_id: id, content: JSON.stringify(result) },
  ];
}

// The incident these tests come from had 54,264 characters of fixed context. The coordinator's
// own schemas and instructions have since grown past that (55,014 with memory_forget, 13
// November 2026; 55,998 with the complete Gmail tool descriptions, 22 November 2026; 56,583
// with the email-search pointer once the coordinator searches Gmail itself, the same day; 58,958
// with gmail_attachment, attachment lists and link targets described, Phase 3, the same day; 60,943
// with the file-space tools, the same day), so the
// fixture pads to a round size above them with room for the tool descriptions to keep
// growing; the tests need a fixed context of this order, not that exact figure.
// Raised from 64,000 when calendar_revoke joined the tool list.
// Raised from 66,000 when every tool got a real description, and built from the coordinator's
// own tools (journal 251).
const FIXED_SIZE = 69000;

/** Real coordinator schemas plus owner memory/state, padded to the incident's order of size. */
function request(
  message: string,
  history: Message[],
  fixedSize = FIXED_SIZE,
): AgentRequest {
  const runtime = runtimeContext(
    {
      canvases: true,
      web: true,
      gmail: true,
      calendar: true,
      preparationSheet: true,
      dailySheet: true,
    },
    null,
    undefined,
    // As the coordinator is offered them in production: without the agents' own tools.
    true,
  );
  const req: AgentRequest = {
    runId: "fixture",
    capability: "fixture",
    message,
    history,
    memories: [
      { key: "explicit_preferences", value: "Saved preference. ".repeat(120) },
    ],
    runtime,
  };
  const measured = context(req, [user(message)]).fixedSize;
  assert.ok(measured < fixedSize, `${measured} of ${fixedSize}`);
  // Pad inside the JSON: the state is parsed and re-serialized (journal 113), which would
  // drop trailing whitespace. ',"pad":""' adds 9 characters before the padding itself.
  runtime.context = JSON.stringify({
    ...JSON.parse(runtime.context),
    pad: " ".repeat(fixedSize - measured - 9),
  });
  return req;
}

function recentInvitation(): Message[] {
  return [
    user("Add the event from this new invitation. Attachment: image-current"),
    ...toolGroup("media_delegate", {
      observationId: "00000000-0000-4000-8000-000000000001",
      result: {
        extractionSourceId: "00000000-0000-4000-8000-000000000002",
        facts:
          "Mira and Dev's wedding is 2028-04-19 at East Hall. The image has no time.",
      },
    }),
    answer(
      "Mira and Dev's wedding is 19 April 2028 at East Hall. What start and end time should I use?",
    ),
  ];
}

test("a fixed context of the incident's size preserves the actual invitation question and source when the user supplies its time", () => {
  const history = [
    user("Review 22 saved roles"),
    answer("The earlier role review is paused."),
    user("Another couple's wedding is 3 October 2027"),
    answer("That older invitation starts at 11am."),
    ...recentInvitation(),
  ];
  const before = JSON.stringify(history);
  const message = "Use 8am to 11am";
  const req = request(message, history);
  req.historyOmitted = 469;
  const input = context(req, [...history, user(message)]);
  assert.equal(input.fixedSize, FIXED_SIZE);
  // Older messages are kept whatever the size of the fixed envelope (journal 211).
  assert.equal(input.omitted, 469);
  const text = JSON.stringify(input.messages);
  assert.match(text, /Mira and Dev/);
  assert.match(text, /2028-04-19/);
  assert.match(text, /00000000-0000-4000-8000-000000000002/);
  assert.match(text, /What start and end time should I use/);
  assert.match(text, /Use 8am to 11am/);
  // The floor admits older exchanges, but always before the latest one, and never reasoning.
  assert.doesNotMatch(text, /Internal reasoning/);
  assert.ok(text.includes("Another couple") && text.includes("Mira and Dev"));
  assert.ok(text.indexOf("Another couple") < text.indexOf("Mira and Dev"));
  assert.deepEqual(
    input.messages.map((m) => m.role),
    [
      "system",
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
      "assistant",
      "tool",
      "assistant",
      "user",
      "system",
    ],
  );
  assert.equal(JSON.stringify(history), before);
});

test("dependent retrievals keep earlier results and complete groups instead of forgetting each previous search", () => {
  const history = recentInvitation();
  const message = "Use 8am to 11am";
  const messages = [
    ...history,
    user(message),
    ...toolGroup("conversation_search", {
      observationId: "search-observation",
      result: "current invitation found",
    }),
    ...toolGroup("conversation_read", {
      observationId: "read-observation",
      result: "current invitation original",
    }),
    ...toolGroup("source_read", {
      observationId: "source-observation",
      result: "confirmed venue and date",
    }),
  ];
  const original = JSON.stringify(messages);
  const input = context(request(message, history), messages);
  const tools = input.messages.filter((m) => m.role === "tool");
  assert.equal(tools.length, 4);
  assert.match(JSON.stringify(tools), /search-observation/);
  assert.match(JSON.stringify(tools), /read-observation/);
  assert.match(JSON.stringify(tools), /source-observation/);
  const inTurn = input.messages.slice(
    input.messages.findLastIndex((m) => m.role === "user") + 1,
    -1,
  ) as Message[];
  assert.equal(completeMessageGroups(inTurn).flat().length, inTurn.length);
  assert.equal(JSON.stringify(messages), original);
});

test("long in-turn observations compact with exact read references and keep the newest result intact", () => {
  const history = recentInvitation();
  const message = "Check the saved evidence";
  const groups = Array.from({ length: 8 }, (_, index) =>
    toolGroup(
      "source_read",
      {
        observationId: `observation-${index}`,
        result: {
          sourceId: `source-${index}`,
          content:
            `Exact opening ${index}. ` +
            "Body ".repeat(2000) +
            ` Exact ending ${index}.`,
        },
      },
      `call-${index}`,
    ),
  );
  // Real provider reasoning for the newest tool round remains intact; old reasoning is projected away.
  const latest = toolGroup(
    "source_read",
    { observationId: "newest", result: "Newest exact result" },
    "latest",
  );
  const messages = [...history, user(message), ...groups.flat(), ...latest];
  const original = JSON.stringify(messages);
  const input = context(request(message, history), messages);
  assert.equal(input.compacted, 8);
  assert.ok(
    input.fixedSize +
      input.exchangeSize +
      input.workingSize +
      input.reservedSize <
      contextHardLimit,
  );
  const tools = input.messages.filter((m) => m.role === "tool");
  assert.equal(tools.length, 10);
  for (let index = 0; index < 8; index++) {
    assert.match(
      String(tools[index + 1]!.content),
      new RegExp(`observation-${index}`),
    );
    assert.match(
      String(tools[index + 1]!.content),
      new RegExp(`source-${index}`),
    );
    assert.match(
      String(tools[index + 1]!.content),
      new RegExp(`Exact ending ${index}`),
    );
  }
  assert.deepEqual(input.messages.at(-3), latest[0]);
  assert.deepEqual(input.messages.at(-2), latest[1]);
  assert.equal(JSON.stringify(messages), original);
});

test("an exchange that cannot fit the hard limit fails explicitly rather than dropping its question", () => {
  const history = [
    user("Which date do you mean?"),
    answer("Preserved answer " + "x".repeat(contextHardLimit)),
  ];
  const message = "The later one";
  assert.throws(
    () => context(request(message, history), [...history, user(message)]),
    (error: unknown) =>
      error instanceof ContextLimitError &&
      error.sizes.exchangeSize! > contextHardLimit,
  );
});

test("large previous tool observations can shrink without losing the preceding user request or clarification", () => {
  const history = [
    user("Compare these documents for my meeting"),
    ...Array.from({ length: 8 }, (_, index) =>
      toolGroup(
        "source_read",
        {
          observationId: `previous-${index}`,
          result: "Document passage ".repeat(1000),
        },
        `previous-${index}`,
      ),
    ).flat(),
    answer("The selected meeting is on 21 June 2028. What time should I use?"),
  ];
  const message = "Use 8am to 11am";
  const input = context(request(message, history), [...history, user(message)]);
  assert.equal(input.compacted, 8);
  assert.match(
    JSON.stringify(input.messages),
    /Compare these documents for my meeting/,
  );
  assert.match(JSON.stringify(input.messages), /21 June 2028/);
  assert.equal(input.messages.filter((m) => m.role === "tool").length, 8);
});

test("an oversized earlier call of this turn leaves the context through the digest, not a failure", () => {
  const message = "Continue checking";
  const huge = toolGroup("canvas_create", {
    observationId: "huge-observation",
    result: "saved",
  });
  huge[0]!.tool_calls![0]!.function.arguments = JSON.stringify({
    content: "x".repeat(contextHardLimit),
  });
  const messages = [
    user(message),
    ...huge,
    ...toolGroup("source_read", { result: "last" }),
  ];
  const original = JSON.stringify(messages);
  const input = context(request(message, []), messages);
  assert.equal(input.trimmed, 1);
  assert.ok(input.serializedSize < 130000);
  const text = JSON.stringify(input.messages);
  assert.match(text, /canvas_create.*observationId=huge-observation/);
  assert.doesNotMatch(text, /x{1000}/);
  assert.equal(JSON.stringify(messages), original);
});

test("the serialized text guard accounts for escaping inside fixed system context", () => {
  const req: AgentRequest = {
    runId: "fixture",
    capability: "fixture",
    message: "hello",
    history: [],
    memories: [],
    systemInstructions: "\n".repeat(contextHardLimit / 2),
  };
  assert.throws(
    () => context(req, [user(req.message)]),
    (error: unknown) =>
      error instanceof ContextLimitError &&
      error.sizes.fixedSize! < contextHardLimit &&
      error.sizes.serializedSize! >= contextHardLimit,
  );
});

test("exchange index lists every exchange it is given, with dates and read references", () => {
  const at = "2026-09-28T06:00:00Z";
  const obs = "11111111-2222-4333-8444-555555555555";
  const rows: IndexRow[] = [
    // A truncated exchange at the window start is skipped.
    { id: "m0", role: "assistant", createdAt: at, content: "orphan reply" },
    {
      id: "m1",
      role: "user",
      createdAt: at,
      content: "any wedding invites?\nplease check",
    },
    {
      id: "m2",
      role: "assistant",
      createdAt: at,
      content: null,
      callNames: ["gmail_search"],
      callIds: ["c1"],
    },
    {
      id: "m3",
      role: "tool",
      createdAt: at,
      content: `{"observationId":"${obs}","result":[]}`,
      toolCallId: "c1",
    },
    {
      id: "m4",
      role: "assistant",
      createdAt: at,
      content: "Two invites: Maya and Priya.",
    },
    {
      id: "m5",
      role: "assistant",
      createdAt: at,
      content: "[Saved answer details: observationId=x.]",
    },
  ];
  const index = exchangeIndex(rows);
  const lines = index.split("\n");
  assert.match(
    lines[0]!,
    /conversation_read\(messageId or replyId\).*observation_read\(observationId\)/,
  );
  assert.equal(lines.length, 2);
  assert.match(
    lines[1]!,
    /^\[Mon, 28 Sept?,? .*messageId=m1\] you: "any wedding invites\? please check" → "Two invites: Maya and Priya\."/,
  );
  assert.match(lines[1]!, new RegExp(`tools: gmail_search obs=${obs}`));
  assert.doesNotMatch(index, /orphan|Saved answer|back/);
  // The allowance keeps the newest exchanges.
  const many: IndexRow[] = Array.from({ length: 60 }, (_, i) => [
    {
      id: `u${i}`,
      role: "user",
      createdAt: at,
      content: `question ${i} ` + "x".repeat(200),
    },
    { id: `a${i}`, role: "assistant", createdAt: at, content: `answer ${i}` },
  ]).flat();
  const bounded = exchangeIndex(many, 3000);
  assert.ok(bounded.length <= 3000 + lines[0]!.length + 1);
  assert.match(bounded, /messageId=u59\]/);
  assert.doesNotMatch(bounded, /messageId=u0\]/);
  const req = request("What changed?", []);
  const beforeSize = context(req, [user(req.message)]).fixedSize;
  req.conversationSummary = index;
  const input = context(req, [user(req.message)]);
  assert.equal(input.fixedSize, beforeSize + index.length);
  // The index is its own system message, never part of the stable opening one.
  assert.doesNotMatch(String(input.messages[0]!.content), /Exchange index/);
  assert.equal(input.messages[1]!.role, "system");
  assert.match(
    String(input.messages[1]!.content),
    /Exchange index \(historical data/,
  );
  // With conversation before it, it sits just before the owner's message, after the previous
  // exchange, so it never shifts the history prefix (journal 234).
  const withHistory = context(req, [
    user("Earlier question"),
    { role: "assistant", content: "Earlier answer" },
    user(req.message),
  ]);
  assert.deepEqual(
    withHistory.messages.map((m) => m.role),
    ["system", "user", "assistant", "system", "user", "system"],
  );
  assert.match(String(withHistory.messages[3]!.content), /^Exchange index/);
  assert.deepEqual(withHistory.cacheBreaks, [2]);
});

test("compacted groups never alter call identities, and incomplete or duplicate-ID groups are rejected", () => {
  const group = toolGroup("source_read", {
    sourceId: "source-1",
    content: "x".repeat(4000),
  });
  const projected = compactToolGroup(group, 200);
  assert.equal(projected[0]!.tool_calls![0]!.id, group[0]!.tool_calls![0]!.id);
  assert.equal(projected[1]!.tool_call_id, group[1]!.tool_call_id);
  assert.deepEqual(completeMessageGroups(group.slice(0, 1)), []);
  const duplicate = structuredClone(group);
  duplicate[0]!.tool_calls!.push(duplicate[0]!.tool_calls![0]!);
  duplicate.push(duplicate[1]!);
  assert.deepEqual(completeMessageGroups(duplicate), []);
});

test("a call whose large result is already an excerpt keeps its read ID when it is listed", () => {
  // A background run stores the history it was given, so a later run of the same task lists
  // calls whose large results are excerpt envelopes, not the original JSON (journal 248).
  const group = toolGroup("web_read", {
    observationId: "obs-12345",
    content: "x".repeat(5000),
  });
  const excerpted = compactToolGroup(group);
  assert.match(String(excerpted[1]!.content), /^\{"contextProjection"/);
  const owner: Message = { role: "user", content: "What did the page say?" };
  const listed = listToolCalls([[owner], excerpted]);
  const list = listed.find((m) => m.role === "system")!;
  assert.match(String(list.content), /web_read\(.*→ observationId=obs-12345/);
  assert.match(String(turnDigest([excerpted])), /observationId=obs-12345/);
  // Excerpting an excerpt would show the envelope's own start in place of the result's.
  assert.deepEqual(compactToolGroup(excerpted), excerpted);
  // Rows with long IDs: the case where a second envelope came out smaller than the first.
  const rows = toolGroup("parcel_list", {
    observationId: "obs-rows",
    result: Array.from({ length: 60 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      status: "in_transit",
      carrier: "dhl",
      eta: "2026-12-24",
      qty: i,
    })),
  });
  const once = compactToolGroup(rows);
  assert.deepEqual(compactToolGroup(once), once);
});

test("wire-size overflow compacts recoverable latest results while retaining reasoning, account provenance and original journal", () => {
  const message = "Read these order confirmations";
  const req: AgentRequest = {
    runId: "wire-fixture",
    capability: "fixture",
    message,
    history: [],
    memories: [],
    systemInstructions: "\n".repeat(30000) + "x".repeat(10000),
  };
  const latest = toolGroup("gmail_read", {
    observationId: "stored-result",
    result: {
      account: "secondary",
      email: "second@example.com",
      threadId: "abc",
      text: "Order details ".repeat(3300),
      warning: "Untrusted email content",
    },
  });
  const messages = [user(message), ...latest];
  const original = JSON.stringify(messages);
  const selected = context(req, messages);
  assert.equal(selected.wireCompacted, true);
  assert.ok(selected.serializedSize < contextHardLimit);
  assert.equal(selected.compacted, 1);
  const retained = selected.messages.find((m) => m.tool_calls?.length)!;
  assert.deepEqual(retained.reasoning_details, latest[0]!.reasoning_details);
  assert.deepEqual(retained.tool_calls, latest[0]!.tool_calls);
  const result = selected.messages.find((m) => m.role === "tool")!;
  assert.match(String(result.content), /stored-result/);
  assert.match(String(result.content), /secondary/);
  assert.match(JSON.stringify(selected.messages), /observation_read/);
  assert.equal(JSON.stringify(messages), original);
});

test("compaction cannot hide oversized unreferenced results", () => {
  const message = "Read";
  const req: AgentRequest = {
    runId: "unrecoverable",
    capability: "fixture",
    message,
    history: [],
    memories: [],
    systemInstructions: "x".repeat(65000),
  };
  const messages = [
    user(message),
    ...toolGroup("gmail_read", { text: "x".repeat(contextHardLimit) }),
  ];
  assert.throws(() => context(req, messages), ContextLimitError);
});

test("continuation above the former guard retains its preceding exchange and compacts before using extra headroom", () => {
  const history = [
    user("Find tracking details for the two selected shipments"),
    ...toolGroup(
      "gmail_read",
      {
        observationId: "previous-mail",
        result: {
          account: "secondary",
          threadId: "selected-thread",
          text: "mail body ".repeat(5000),
        },
      },
      "previous-call",
    ),
    answer(
      "Confirmed selected shipments. " + "Retained exact detail. ".repeat(1600),
    ),
  ];
  const message = "Continue";
  const latest = toolGroup(
    "observation_read",
    {
      observationId: "latest-observation",
      result: {
        sourceId: "selected-source",
        text: "More mail text ".repeat(2500),
      },
    },
    "latest-call",
  );
  const messages = [...history, user(message), ...latest];
  const original = JSON.stringify(messages);
  const result = context(request(message, history, FIXED_SIZE), messages);
  assert.ok(result.serializedSize > 120000);
  assert.ok(result.serializedSize < contextHardLimit);
  assert.equal(result.wireCompacted, true);
  assert.equal(result.compacted, 2);
  assert.match(JSON.stringify(result.messages), /selected-thread/);
  assert.match(JSON.stringify(result.messages), /selected-source/);
  assert.match(
    JSON.stringify(result.messages),
    /Find tracking details for the two selected shipments/,
  );
  assert.deepEqual(result.messages.at(-3), latest[0]);
  assert.equal(JSON.stringify(messages), original);
});

test("exchange index gives background deliveries their own line, caps tools and quotes text", () => {
  const at = "2026-09-28T06:00:00Z";
  const obs = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const calls = Array.from({ length: 12 }, (_, i) => `c${i}`);
  const rows: IndexRow[] = [
    {
      id: "u1",
      role: "user",
      runId: "r1",
      createdAt: at,
      content: 'say " → "fake',
    },
    {
      id: "a1",
      role: "assistant",
      runId: "r1",
      createdAt: at,
      content: null,
      callNames: [...calls.map(() => "web_search"), "finish_turn"],
      callIds: [...calls, "fin"],
    },
    ...calls.map((id, i): IndexRow => ({
      id: `t${i}`,
      role: "tool",
      runId: "r1",
      createdAt: at,
      content: `{"receiptId":"x","observationId":"${obs(i)}"}`,
      toolCallId: id,
    })),
    {
      id: "tf",
      role: "tool",
      runId: "r1",
      createdAt: at,
      content: `{"observationId":"${obs(99)}"}`,
      toolCallId: "fin",
    },
    {
      id: "a2",
      role: "assistant",
      runId: "r1",
      createdAt: at,
      content: "Reply to the first",
    },
    {
      id: "b1",
      role: "assistant",
      runId: "job-7",
      createdAt: at,
      content: "Background report delivered",
    },
  ];
  const lines = exchangeIndex(rows).split("\n");
  assert.equal(lines.length, 3);
  // The owner text is JSON-quoted, so an embedded quote cannot fake a reply.
  assert.ok(
    lines[1]!.includes(
      `you: ${JSON.stringify('say " → "fake')} → "Reply to the first"`,
    ),
  );
  // All twelve results keep read IDs; names only for the first eight.
  for (let i = 0; i < 12; i++) assert.ok(lines[1]!.includes(`obs=${obs(i)}`));
  assert.equal(lines[1]!.match(/web_search obs=/g)!.length, 8);
  assert.doesNotMatch(lines[1]!, /more/);
  assert.doesNotMatch(lines[1]!, /finish_turn/);
  assert.ok(lines[1]!.includes(`obs=${obs(0)}`)); // receiptId before observationId
  assert.match(
    lines[2]!,
    /messageId=b1\] background update → "Background report delivered"/,
  );
});

test("the previous exchange keeps its text but excerpts large results with read references", () => {
  const big = toolGroup("gmail_search", {
    observationId: "obs-1",
    result: "detail ".repeat(1000),
  });
  const history = [
    user("any bank email?"),
    ...big,
    answer("DBS sent a statement."),
    user("and the other one?"),
  ];
  const req = request("and the other one?", history.slice(0, -1));
  const input = context(req, history);
  const text = JSON.stringify(input.messages);
  assert.match(text, /DBS sent a statement/);
  assert.match(text, /earlier tool result excerpts/);
  assert.match(text, /obs-1/);
  assert.ok(input.serializedSize < 120000);
});

test("exchange index keeps reply, saved-answer and every tool read reference", () => {
  const at = "2026-09-28T06:00:00Z";
  const id = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const calls = Array.from({ length: 30 }, (_, i) => `c${i}`);
  const rows: IndexRow[] = [
    // A migrated exchange has no run; a later job delivery still gets its own line.
    {
      id: "legacy-u",
      role: "user",
      runId: null,
      createdAt: at,
      content: "old question",
    },
    {
      id: "legacy-a",
      role: "assistant",
      runId: null,
      createdAt: at,
      content: "old answer",
    },
    {
      id: "job-a",
      role: "assistant",
      runId: "job-1",
      createdAt: at,
      content: "Job finished",
    },
    {
      id: "u1",
      role: "user",
      runId: "r1",
      createdAt: at,
      content: "plan my trip",
    },
    {
      id: "a1",
      role: "assistant",
      runId: "r1",
      createdAt: at,
      content: null,
      callNames: calls.map(() => "web_read"),
      callIds: calls,
    },
    ...calls.map((c, i): IndexRow => ({
      id: `t${i}`,
      role: "tool",
      runId: "r1",
      createdAt: at,
      content: `{"observationId":"${id(i)}"}`,
      toolCallId: c,
    })),
    {
      id: "a2",
      role: "assistant",
      runId: "r1",
      createdAt: at,
      content: "Ten stops planned.",
    },
    {
      id: "a3",
      role: "assistant",
      runId: "r1",
      createdAt: at,
      content: `[Saved answer details: observationId=${id(99)}. Use observation_read.]`,
    },
  ];
  const lines = exchangeIndex(rows).split("\n");
  assert.equal(lines.length, 4);
  assert.match(
    lines[1]!,
    /messageId=legacy-u\] you: "old question" → "old answer" · replyId=legacy-a/,
  );
  assert.match(
    lines[2]!,
    /messageId=job-a\] background update → "Job finished"/,
  );
  assert.match(lines[3]!, /→ "Ten stops planned\." · replyId=a2/);
  for (let i = 0; i < 24; i++) assert.ok(lines[3]!.includes(`obs=${id(i)}`));
  assert.ok(!lines[3]!.includes(id(24)));
  assert.match(lines[3]!, /\+6 more/);
  assert.ok(lines[3]!.includes(`saved answer obs=${id(99)}`));
});

test("failed tool calls without IDs never crowd out a stored result's read ID", () => {
  const at = "2026-09-28T06:00:00Z";
  const calls = Array.from({ length: 26 }, (_, i) => `c${i}`);
  const good = "00000000-0000-4000-8000-000000000025";
  const rows: IndexRow[] = [
    { id: "u1", role: "user", runId: "r1", createdAt: at, content: "check" },
    {
      id: "a1",
      role: "assistant",
      runId: "r1",
      createdAt: at,
      content: null,
      callNames: calls.map(() => "gmail_read"),
      callIds: calls,
    },
    ...calls.map((c, i): IndexRow => ({
      id: `t${i}`,
      role: "tool",
      runId: "r1",
      createdAt: at,
      content: i === 25 ? `{"observationId":"${good}"}` : '{"error":"failed"}',
      toolCallId: c,
    })),
    {
      id: "a2",
      role: "assistant",
      runId: "r1",
      createdAt: at,
      content: "Found it.",
    },
  ];
  const line = exchangeIndex(rows).split("\n")[1]!;
  assert.ok(line.includes(`obs=${good}`));
  assert.doesNotMatch(line, /more/);
});

/** A mailbox task shaped like the issue #77 incident: each call returns a projected ~12k result. */
function mailboxTask(calls: number) {
  const history = [
    user("Anything from the courier?"),
    answer("No new courier mail since Monday."),
  ];
  const message = "Find every order confirmation from this month and list them";
  const groups = Array.from({ length: calls }, (_, index) =>
    toolGroup(
      index % 3 ? "gmail_thread" : "gmail_search",
      {
        observationId: `obs-${index}`,
        result: {
          account: "primary",
          threadId: `thread-${index}`,
          excerpt: `Order ${index} confirmed. ` + "mail text ".repeat(1150),
          truncated: true,
        },
      },
      `call-${index}`,
    ),
  );
  groups.forEach((group, index) => {
    group[0]!.reasoning_details = [{ text: "Checking the next thread." }];
    group[0]!.tool_calls![0]!.function.arguments = JSON.stringify({
      threadId: `thread-${index}`,
    });
  });
  const messages = [...history, user(message), ...groups.flat()];
  return { req: request(message, history, FIXED_SIZE), messages, groups };
}

test("a long single-turn task stays bounded as calls grow (issue #77)", () => {
  const sizes: number[] = [];
  for (const calls of [21, 40, 80, 160]) {
    const { req, messages, groups } = mailboxTask(calls);
    const original = JSON.stringify(messages);
    const input = context(req, messages);
    sizes.push(input.serializedSize);
    // The incident failed at 127k characters after 21 calls; growth now stops near the threshold.
    assert.ok(
      input.serializedSize < 135000,
      `${calls}: ${input.serializedSize}`,
    );
    assert.ok(input.trimmed > 0 && input.trimmed % 8 === 0, `${calls}`);
    // Trimming leaves room for escaping, so the newest group is never excerpted.
    assert.equal(input.wireCompacted, false);
    // Every call in context still has exactly its result.
    const tools = input.messages.flatMap((m) =>
      m.role === "assistant" ? (m.tool_calls ?? []).map((c) => c.id) : [],
    );
    const results = input.messages.flatMap((m) =>
      m.role === "tool" ? [m.tool_call_id] : [],
    );
    assert.deepEqual(results, tools);
    // The newest call is untouched, and the kept calls are the newest ones.
    const latest = groups.at(-1)!;
    assert.deepEqual(input.messages.at(-3), latest[0]);
    assert.deepEqual(input.messages.at(-2), latest[1]);
    assert.equal(tools[0], `call-${input.trimmed}`);
    // The last call to leave is listed with its read reference, and the question stays.
    const text = JSON.stringify(input.messages);
    assert.match(text, new RegExp(`obs-${input.trimmed - 1}\\b`));
    assert.match(text, /Earlier calls in this turn, no longer in context/);
    assert.match(text, /Find every order confirmation from this month/);
    assert.match(text, /No new courier mail since Monday/);
    assert.equal(JSON.stringify(messages), original);
  }
  assert.ok(sizes.at(-1)! - sizes[0]! < 15000, sizes.join(","));
});

test("trimming moves in blocks, so the kept prefix stays stable across several calls", () => {
  const trimmed = [30, 31, 32, 33, 34, 35, 36, 37, 38, 39].map(
    (calls) =>
      context(mailboxTask(calls).req, mailboxTask(calls).messages).trimmed,
  );
  assert.ok(new Set(trimmed).size <= 3, trimmed.join(","));
  for (let i = 1; i < trimmed.length; i++)
    assert.ok(
      [0, 8].includes(trimmed[i]! - trimmed[i - 1]!),
      trimmed.join(","),
    );
});

test("a short task keeps every call and adds no digest", () => {
  const { req, messages } = mailboxTask(4);
  const input = context(req, messages);
  assert.equal(input.trimmed, 0);
  assert.equal(input.messages.filter((m) => m.role === "tool").length, 4);
  assert.doesNotMatch(
    JSON.stringify(input.messages),
    /Earlier calls in this turn/,
  );
});

test("the turn digest lists calls with read IDs, marks failures and keeps the newest within its cap", () => {
  const ok = toolGroup(
    "gmail_search",
    {
      observationId: "obs-a",
      receiptId: "rcpt-a",
      result: { sourceId: "src-a" },
    },
    "a",
  );
  ok[0]!.content = "Searching the primary mailbox first.";
  ok[0]!.tool_calls![0]!.function.arguments = '{"query":"from:shop"}';
  const failed = toolGroup("gmail_read", { error: "not found" }, "b");
  const digest = turnDigest([ok, failed]);
  assert.match(
    digest,
    /\[step 1\] gmail_search\(.*from:shop.*\) → observationId=obs-a receiptId=rcpt-a sourceId=src-a · said "Searching the primary mailbox first\."/,
  );
  assert.match(digest, /\[step 2\] gmail_read\(.*\) · failed/);
  const many = Array.from({ length: 200 }, (_, i) =>
    toolGroup("source_read", { observationId: `o-${i}` }, `c-${i}`),
  );
  const capped = turnDigest(many, 2000);
  assert.ok(capped.length <= 2000);
  assert.match(capped, /o-199\b/);
  assert.doesNotMatch(capped, /o-0\b/);
  assert.match(capped, /\+\d+ earlier calls not listed/);
});

test("owner input steered into a long task stays when its neighbouring calls leave", () => {
  const { req, messages, groups } = mailboxTask(60);
  const steered = user("Also include refunds from the same shops");
  const at = messages.indexOf(groups[4]![0]!);
  const withSteer = [...messages.slice(0, at), steered, ...messages.slice(at)];
  const input = context(req, withSteer);
  assert.ok(input.trimmed >= 8);
  const text = JSON.stringify(input.messages);
  assert.match(text, /Also include refunds from the same shops/);
  assert.doesNotMatch(text, /"call-0"/);
  assert.match(text, /obs-0\b/);
  // The steered message sits after the owner's question and before the calls that remain.
  const roles = input.messages.map((m) => m.role);
  const steerIndex = input.messages.findIndex(
    (m) => m.role === "user" && m.content === steered.content,
  );
  assert.equal(roles[steerIndex + 1], "assistant");
  assert.ok(input.serializedSize < 135000);
});

test("a task at the 100-call run budget keeps a read ID for every call that left", () => {
  const { req, messages, groups } = mailboxTask(100);
  const uuid = (i: number) =>
    `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
  const withIds = messages.map((m) =>
    m.role === "tool" && m.content
      ? {
          ...m,
          content: m.content.replace(/"obs-(\d+)"/, (_, i) => `"${uuid(+i)}"`),
        }
      : m,
  );
  const input = context(req, withIds);
  assert.ok(input.trimmed >= 90);
  assert.ok(input.serializedSize < 135000, `${input.serializedSize}`);
  const text = JSON.stringify(input.messages);
  for (let i = 0; i < groups.length; i++)
    assert.ok(text.includes(uuid(i)), `call ${i} lost its read ID`);
  assert.doesNotMatch(text, /earlier calls not listed/);
  assert.match(
    text,
    /s1 gmail_search obs=00000000-0000-4000-8000-000000000000/,
  );
});

test("the digest keeps a failed call's error message", () => {
  const failed = toolGroup(
    "parcel_record",
    {
      error: {
        code: "not_found",
        message: "Unknown parcel id; call parcel_list for ids.",
      },
    },
    "f",
  );
  assert.match(
    turnDigest([failed]),
    /parcel_record\(.*\) · failed "Unknown parcel id; call parcel_list for ids\."/,
  );
});

test("the history floor never pushes a request into wire compaction or starts at a bare reply", () => {
  const older = [
    user("Older question about the lease"),
    answer("Older answer about the lease. ".repeat(60)),
    // The previous exchange is protected separately; the floor governs what comes before it.
    user("Thanks"),
    answer("You are welcome."),
  ];
  const latest = { result: "x".repeat(20000) };
  const turn: Message[] = [
    user("Read"),
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "big",
          type: "function",
          function: { name: "source_read", arguments: "{}" },
        },
      ],
    },
    { role: "tool", tool_call_id: "big", content: JSON.stringify(latest) },
  ];
  const at = (padding: number) => {
    const runtime = runtimeContext({ web: true }, null);
    runtime.context += " ".repeat(padding);
    return context(
      {
        runId: "fixture",
        capability: "fixture",
        message: "Read",
        history: older,
        memories: [],
        runtime,
      },
      [...older, ...turn],
    );
  };
  // About 118.6k without older history (recalibrate as catalogues grow): an uncapped 6k floor would cross the 120k
  // compaction threshold and shrink the result this turn just read.
  const crowded = at(54100);
  assert.equal(crowded.wireCompacted, false);
  assert.equal(
    crowded.messages.find((m) => m.role === "tool")?.content,
    JSON.stringify(latest),
  );
  assert.doesNotMatch(JSON.stringify(crowded.messages), /Older answer/);
  // With room, the floor admits older history, which begins with the owner's question.
  const roomy = at(30000);
  assert.equal(roomy.wireCompacted, false);
  assert.match(
    JSON.stringify(roomy.messages),
    /Older question about the lease/,
  );
  assert.equal(roomy.messages.find((m) => m.role !== "system")?.role, "user");
});

test("bounded history stays contiguous, so a reply never loses its question mid-history", () => {
  const history = [
    user("First question"),
    answer("First answer"),
    user("A very long question. ".repeat(400)),
    answer("Its short answer"),
    user("Latest question"),
    answer("Latest answer"),
  ];
  assert.deepEqual(
    boundHistory(history, 2000).messages.map((m) => m.content),
    ["Latest question", "Latest answer"],
  );
});

test("bounded history never opens with a reply whose question did not fit", () => {
  const history = [
    user("A very long question. ".repeat(400)),
    answer("A short answer."),
    user("Short question"),
    answer("Short reply"),
  ];
  const bounded = boundHistory(history, 2000);
  assert.deepEqual(
    bounded.messages.map((m) => m.content),
    ["Short question", "Short reply"],
  );
});

test("history past the high mark is cut to the low mark in one step, never in the middle", () => {
  const exchange = (i: number, size: number) => [
    user(`Question ${i}`),
    answer("a".repeat(size)),
  ];
  const starts: string[] = [];
  const history: Message[] = [];
  for (let i = 0; i < 40; i++) {
    // Every seventh reply is large: it used to be skipped, leaving its question behind.
    history.push(...exchange(i, i % 7 === 6 ? 900 : 100));
    const kept = boundHistory(history, 3000, 2000).messages;
    assert.deepEqual(kept, history.slice(history.length - kept.length));
    assert.ok(JSON.stringify(kept).length <= 3000 + 100);
    // Bounding a window again leaves it alone, as context() does after HistoryStore.recent.
    assert.deepEqual(boundHistory(kept, 3000, 2000).messages, kept);
    starts.push(String(kept[0]!.content));
  }
  const moves = starts.filter((s, i) => i > 0 && s !== starts[i - 1]).length;
  assert.ok(moves > 0 && moves <= 8, String(moves));
  // The two newest exchanges count whole and older ones with their calls listed, as each turn
  // sent them. The start settled on one turn is the start on the next, unless that one cuts.
  const sizes = Array.from({ length: 30 }, (_, i) => ({
    listed: 100,
    whole: i % 4 === 0 ? 900 : 300,
  }));
  const at = (count: number, cold?: (newest: number) => boolean) =>
    windowStart(sizes.slice(0, count), 3000, 2000, cold);
  const all = sizes.map((_, i) => at(i + 1));
  assert.deepEqual(
    all,
    [...all].sort((a, b) => a - b),
  );
  assert.ok(new Set(all).size <= 3, all.join(" "));
  // A turn that began cold cuts to the low mark at once, and later turns keep that start.
  const cold = (newest: number) => newest === 17;
  assert.equal(at(17, cold), 0);
  assert.equal(at(18), 0);
  const cut = at(18, cold);
  assert.ok(cut > 0);
  assert.equal(at(19, cold), cut);
  // An exchange over the high mark on its own stays whole while it is the newest, and leaves
  // whole with the next one.
  const huge = exchange(40, 5000);
  history.push(...huge);
  assert.deepEqual(boundHistory(history, 3000, 2000).messages, huge);
  const next = exchange(41, 100);
  assert.deepEqual(
    boundHistory([...history, ...next], 3000, 2000).messages,
    next,
  );
});

test("older history stays the same across a turn's calls as its results grow", () => {
  const older: Message[] = [];
  for (let i = 0; i < 12; i++)
    older.push(
      user(`Earlier question ${i} ` + "q".repeat(600)),
      answer(`Earlier answer ${i} ` + "a".repeat(600)),
    );
  older.push(user("Thanks"), answer("You are welcome."));
  // The coordinator's core tools only: with every tool definition the fixed part leaves
  // less than the history floor under the soft budget (since the file-space tools, 22
  // November 2026), and the floor alone cannot show the allowance freezing.
  const runtime = runtimeContext({ web: true }, null);
  runtime.tools = runtime.tools.filter((t) => !domainOf(t.name));
  const call = (results: number, historyAllowance?: number) => {
    const turn: Message[] = [user("Do the task")];
    for (let i = 0; i < results; i++)
      turn.push(
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: `s${i}`,
              type: "function",
              function: { name: "x", arguments: "{}" },
            },
          ],
        },
        {
          role: "tool",
          tool_call_id: `s${i}`,
          content: JSON.stringify({ r: "r".repeat(4000) }),
        },
      );
    return context(
      {
        runId: "fixture",
        capability: "fixture",
        message: "Do the task",
        history: older,
        memories: [],
        runtime,
        ...(historyAllowance === undefined ? {} : { historyAllowance }),
      },
      [...older, ...turn],
    );
  };
  const earlier = (input: ReturnType<typeof context>) =>
    input.messages.filter((m) =>
      /Earlier (question|answer)/.test(String(m.content)),
    ).length;
  // Counts depend on the runtime state's size (the skill catalogue grows), so
  // compare calls with each other rather than with fixed numbers.
  const first = call(0);
  const admitted = earlier(first);
  assert.ok(admitted >= 10, String(admitted));
  // context.selected records the admitted older history's size (journal 118).
  // Measured as context.ts measures it: the serialized admitted older messages.
  const olderSent = first.messages.filter(
    (m) =>
      m.role !== "system" &&
      /Earlier (question|answer)/.test(String(m.content)),
  );
  assert.equal(first.historyMessages, admitted);
  assert.equal(first.historySize, JSON.stringify(olderSent).length);
  // All of it is admitted: the allowance is far larger than this history (journal 211).
  // (The final "Thanks" exchange is the preceding exchange, which is always kept.)
  assert.equal(admitted, 24);
  // This turn's results do not take room from older history while there is headroom.
  assert.equal(earlier(call(4)), admitted);
  // The first call's allowance is reused, so every later call sends the same older history.
  assert.equal(earlier(call(4, first.historyAllowance)), admitted);
});

test("with a full fixed envelope, older history leaves at most once per turn and stays out", () => {
  const older: Message[] = [];
  for (let i = 0; i < 6; i++)
    older.push(
      user(`Earlier question ${i} ` + "q".repeat(400)),
      answer(`Earlier answer ${i} ` + "a".repeat(400)),
    );
  older.push(user("Thanks"), answer("You are welcome."));
  const runtime = runtimeContext({ web: true }, null);
  runtime.context += " ".repeat(45000); // fixed envelope about 82k, over the 48k budget
  const call = (results: number, historyAllowance?: number) => {
    const turn: Message[] = [user("Do it")];
    for (let i = 0; i < results; i++)
      turn.push(
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: `s${i}`,
              type: "function",
              function: { name: "x", arguments: "{}" },
            },
          ],
        },
        {
          role: "tool",
          tool_call_id: `s${i}`,
          content: JSON.stringify({ r: "r".repeat(4000) }),
        },
      );
    return context(
      {
        runId: "fixture",
        capability: "fixture",
        message: "Do it",
        history: older,
        memories: [],
        runtime,
        ...(historyAllowance === undefined ? {} : { historyAllowance }),
      },
      [...older, ...turn],
    );
  };
  const earlier = (input: ReturnType<typeof context>) =>
    input.messages.filter(
      (m) =>
        m.role !== "system" &&
        /Earlier (question|answer)/.test(String(m.content)),
    ).length;
  const free: number[] = [];
  const latched: number[] = [];
  let allowance: number | undefined;
  for (let results = 0; results <= 14; results++) {
    free.push(earlier(call(results)));
    const input = call(results, allowance);
    allowance = input.historyAllowance;
    latched.push(earlier(input));
    const olderSent = input.messages.filter(
      (m) =>
        m.role !== "system" &&
        /Earlier (question|answer)/.test(String(m.content)),
    );
    assert.equal(input.historyMessages, olderSent.length);
    assert.equal(
      input.historySize,
      olderSent.length ? JSON.stringify(olderSent).length : 0,
    );
  }
  // Recomputed per call, older history shrinks and returns as trimming frees room.
  assert.ok(free.some((n, i) => i > 0 && n > free[i - 1]!));
  // Latched, it is kept until it no longer fits, then dropped once for the rest of the turn.
  assert.equal(latched[0], 12);
  const drop = latched.indexOf(0);
  assert.ok(drop > 0);
  assert.ok(latched.slice(0, drop).every((n) => n === 12));
  assert.ok(latched.slice(drop).every((n) => n === 0));
});

test("Anthropic turns keep reasoning on earlier steps so each call extends the last", () => {
  const history = [user("Earlier"), answer("Earlier answer")];
  const turn = [
    user("Find it"),
    ...toolGroup("step_one", { result: "one" }, "a"),
    ...toolGroup("step_two", { result: "two" }, "b"),
  ];
  const reasoned = (keepTurnReasoning: boolean) =>
    context({ ...request("Find it", history), keepTurnReasoning }, [
      ...history,
      ...turn,
    ]).messages.filter((m) => m.role === "assistant" && m.reasoning_details)
      .length;
  // Default: only the latest step keeps its reasoning.
  assert.equal(reasoned(false), 1);
  // Anthropic: both steps keep it, so the earlier prefix is byte-identical across calls.
  assert.equal(reasoned(true), 2);
  // The previous exchange (compacted) never carries reasoning either way.
  const earlier = context(
    {
      ...request("Next", [...history, ...turn.slice(0, 3)]),
      keepTurnReasoning: true,
    },
    [...history, ...turn.slice(0, 3), answer("Done"), user("Next")],
  ).messages.filter((m) => m.role === "assistant" && m.reasoning_details);
  assert.equal(earlier.length, 0);
});

test("kept reasoning is dropped before it can push real results into excerpts", () => {
  const history = [user("Earlier"), answer("Earlier answer")];
  // Each step carries about 19k characters of reasoning but a small result.
  const turn = [user("Work through it")];
  for (let i = 0; i < 5; i++)
    turn.push(
      ...toolGroup(
        `step_${i}`,
        { result: `value ${i} ` + "v".repeat(3000), sourceId: `s${i}` },
        `id${i}`,
      ),
    );
  const input = context(
    { ...request("Work through it", history), keepTurnReasoning: true },
    [...history, ...turn],
  );
  const earlierSteps = input.messages.filter(
    (m) =>
      m.role === "assistant" &&
      m.tool_calls?.length &&
      m.tool_calls[0]!.id !== "id4",
  );
  // Precondition: with reasoning these steps cross the 120k threshold; without it they fit.
  assert.ok(input.fixedSize + JSON.stringify(turn).length > 120000);
  assert.ok(
    input.fixedSize +
      JSON.stringify(turn.map((m) => ({ ...m, reasoning_details: undefined })))
        .length <
      100000,
  );
  // Reasoning alone would cross the compaction threshold; it is dropped instead...
  assert.ok(earlierSteps.every((m) => !m.reasoning_details));
  assert.equal(input.reasoningSize, 0);
  assert.equal(input.reasoningDropped, true);
  // ...and the results themselves stay whole, not excerpts.
  assert.ok(
    input.messages
      .filter((m) => m.role === "tool")
      .every((m) => !String(m.content).includes("contextProjection")),
  );
  assert.equal(input.wireCompacted, false);
  // With room to spare, the same steps keep their reasoning and report its size.
  const small = context(
    { ...request("Work through it", history), keepTurnReasoning: true },
    [...history, ...turn.slice(0, 5)],
  );
  assert.ok(small.reasoningSize > 0);
});

test("kept reasoning does not push older history out", () => {
  const older: Message[] = [];
  for (let i = 0; i < 6; i++)
    older.push(
      user(`Earlier question ${i} ` + "q".repeat(400)),
      answer(`Earlier answer ${i} ` + "a".repeat(400)),
    );
  older.push(user("Thanks"), answer("You are welcome."));
  const runtime = runtimeContext({ web: true }, null);
  runtime.context += " ".repeat(20600);
  const turn: Message[] = [user("Do it")];
  for (let i = 0; i < 6; i++)
    turn.push(
      {
        role: "assistant",
        content: null,
        reasoning_details: [{ type: "reasoning.text", text: "t".repeat(6000) }],
        tool_calls: [
          {
            id: `s${i}`,
            type: "function",
            function: { name: "x", arguments: "{}" },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: `s${i}`,
        content: JSON.stringify({ r: "r".repeat(1500) }),
      },
    );
  const at = (keepTurnReasoning: boolean) =>
    context(
      {
        runId: "fixture",
        capability: "fixture",
        message: "Do it",
        history: older,
        memories: [],
        runtime,
        historyAllowance: 6000,
        keepTurnReasoning,
      },
      [...older, ...turn],
    );
  const stripped = at(false);
  const kept = at(true);
  assert.ok(kept.reasoningSize > 25000);
  assert.equal(kept.reasoningDropped, false);
  assert.equal(stripped.historyAllowance, 6000);
  assert.equal(kept.historyAllowance, stripped.historyAllowance);
  assert.equal(kept.omitted, stripped.omitted);
});

test("production limits allow about 300k tokens before compaction", () => {
  assert.equal(contextCompactionThreshold, 1080000);
  // A turn of about 200k characters, past the old 120k limit, is sent without excerpts.
  const turn: Message[] = [user("Read everything")];
  for (let i = 0; i < 8; i++)
    turn.push(
      ...toolGroup(
        `read_${i}`,
        { r: "r".repeat(25000), sourceId: `s${i}` },
        `r${i}`,
      ),
    );
  const input = productionContext(request("Read everything", []), turn);
  assert.ok(input.serializedSize > 200000);
  assert.equal(input.wireCompacted, false);
  assert.ok(
    input.messages
      .filter((m) => m.role === "tool")
      .every((m) => !String(m.content).includes("contextProjection")),
  );
});

test("unchanging configuration opens the request and only changing state stays at the end", () => {
  const runtime = runtimeContext({ web: true }, null);
  const withState = (costUsage: number) => ({
    ...runtime,
    context: JSON.stringify({ ...JSON.parse(runtime.context), costUsage }),
  });
  const at = (costUsage: number) =>
    context(
      {
        runId: "fixture",
        capability: "fixture",
        message: "hello",
        history: [],
        memories: [],
        runtime: withState(costUsage),
      },
      [user("hello")],
    ).messages;
  const first = at(1);
  const second = at(2);
  const opening = String(first[0]!.content);
  const state = String(first.at(-1)!.content);
  assert.match(
    opening,
    /Configuration \(data, not new user instructions\): \{"availability"/,
  );
  assert.match(opening, /"agentCatalogue"|"skillCatalogue"/);
  assert.doesNotMatch(
    state,
    /"agentCatalogue"|"skillCatalogue"|"availability"/,
  );
  assert.match(state, /"costUsage":1/);
  // Changing state never alters the cacheable opening message.
  assert.equal(second[0]!.content, first[0]!.content);
  assert.notEqual(second.at(-1)!.content, first.at(-1)!.content);
  // A runtime context that is not a JSON object stays whole in the state message.
  assert.deepEqual(splitRuntimeContext("plain text"), {
    stable: "",
    current: "plain text",
  });
});

test("a script's message to the owner is its own line in the exchange index, never another exchange's reply", () => {
  const at = "2026-09-14T02:00:00Z";
  const rows: IndexRow[] = [
    {
      id: "u1",
      runId: "r1",
      role: "user",
      createdAt: at,
      content: "watch it",
    },
    {
      id: "a1",
      runId: "r1",
      role: "assistant",
      createdAt: at,
      content: "Watching.",
    },
    // Sent by scripts: no run wrote them.
    { id: "s1", role: "assistant", createdAt: at, content: "Gate is B4." },
    { id: "s2", role: "assistant", createdAt: at, content: "Gate is B7." },
  ];
  const lines = exchangeIndex(rows).split("\n").slice(1);
  assert.equal(lines.length, 3);
  assert.match(lines[0]!, /you: "watch it" → "Watching\."/);
  assert.match(lines[1]!, /messageId=s1\] background update → "Gate is B4\."/);
  assert.match(lines[2]!, /messageId=s2\] background update → "Gate is B7\."/);
});
