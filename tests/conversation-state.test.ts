import { test } from "node:test";
import assert from "node:assert/strict";
import { migratedPGlite } from "./helpers/pglite.js";
import { randomUUID } from "node:crypto";
import { HistoryStore } from "../src/history.js";
import { projectObservation } from "../src/observations.js";
import type { Delivery } from "../src/answer.js";
import { deliveredText } from "../src/delivery-routing.js";
import { context } from "../src/context.js";
import type { AgentRequest } from "../src/protocol.js";
import { conversationState } from "../src/conversation-state.js";
import { ensureUser, type Database } from "../src/db.js";
import type { Message } from "../src/model.js";

test("conversation state builds the exchange index from stored rows with observation IDs", async () => {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  try {
    await ensureUser(db, "owner");
    const history = new HistoryStore(db);
    let count = 0;
    const run = async (messages: Message[]) => {
      const id = randomUUID();
      await db.query(
        "INSERT INTO runtime_runs(id,user_id,state) VALUES($1,'owner','stopped')",
        [id],
      );
      await history.append("owner", null, count, messages, id);
      count += messages.length;
      return id;
    };
    await ensureUser(db, "other");
    const otherRun = async () => {
      const id = randomUUID();
      await db.query(
        "INSERT INTO runtime_runs(id,user_id,state) VALUES($1,'other','stopped')",
        [id],
      );
      return id;
    };
    const observation = randomUUID();
    await run([
      { role: "user", content: "any wedding invites?" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "c1",
            type: "function",
            function: { name: "gmail_search", arguments: "{}" },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: "c1",
        content: JSON.stringify(
          projectObservation(
            "gmail_search",
            { receiptId: "r-1", result: ["invite"] },
            observation,
          ),
        ),
      },
      { role: "assistant", content: "Two invites." },
    ]);
    // A background job's delivery is appended by a different run.
    await run([
      { role: "assistant", content: "Your laptop comparison is ready." },
    ]);
    await run([
      { role: "user", content: "thanks" },
      { role: "assistant", content: "Welcome." },
    ]);
    // In the history itself the delivery is told apart from the answer before it, by a label
    // that is not part of the stored text.
    const recent = await history.recent("owner");
    const delivered = recent.messages.findIndex(
      (m) => m.content === "Your laptop comparison is ready.",
    );
    assert.match(
      recent.labels[delivered]!,
      /^\[Background update, \w{3}, \d{1,2} \w+ \d{4}, \d{2}:\d{2} Singapore time\]$/,
    );
    assert.equal(recent.labels[delivered - 1], undefined);
    assert.equal(recent.labels.filter(Boolean).length, 3);
    // A message whose stored text already names its source and time gets no second label,
    // whether a run or a script sent it (journal 255).
    const named = deliveredText({
      reply: "Back up finished.",
      sourceLabel: "Backup routine:",
    } as Delivery);
    await history.append(
      "other",
      null,
      0,
      [{ role: "user", content: "hello" }],
      await otherRun(),
    );
    await history.append(
      "other",
      null,
      1,
      [{ role: "assistant", content: named }],
      await otherRun(),
    );
    await history.appendSent("other", named);
    assert.deepEqual(
      (await history.recent("other")).labels.map((l) => !!l),
      [true, false, false],
    );
    const sent = context(
      {
        message: "And now?",
        turnStart: recent.messages.length,
        memories: [],
        historyLabels: recent.labels,
      } as unknown as AgentRequest,
      [...recent.messages, { role: "user", content: "And now?" }],
    ).messages.map((m) => m.content);
    assert.ok(
      sent.includes(
        `${recent.labels[delivered]}\nYour laptop comparison is ready.`,
      ),
    );
    assert.ok(sent.includes("Two invites."));
    // The turn's own history starts at "thanks": the index covers what lies before it.
    const { summary } = await conversationState(
      db,
      "owner",
      undefined,
      count - 2,
    );
    // Nothing lies before a history sent from the first message.
    assert.equal((await conversationState(db, "owner")).summary, "");
    const lines = summary.split("\n");
    assert.equal(lines.length, 3);
    assert.match(lines[1]!, /you: "any wedding invites\?" → "Two invites\."/);
    assert.ok(lines[1]!.includes(`gmail_search obs=${observation}`));
    assert.match(
      lines[2]!,
      /background update → "Your laptop comparison is ready\."/,
    );
    assert.doesNotMatch(summary, /thanks|Welcome/);
  } finally {
    await pg.close();
  }
});

test("the latest answer for feedback skips the saved-details pointer; the prompt's reply does not", async () => {
  const pg = await migratedPGlite();
  const db = pg as unknown as Database;
  try {
    await ensureUser(db, "owner");
    const history = new HistoryStore(db);
    const id = randomUUID();
    await db.query(
      "INSERT INTO runtime_runs(id,user_id,state) VALUES($1,'owner','stopped')",
      [id],
    );
    await history.append(
      "owner",
      null,
      0,
      [
        { role: "user", content: "rain later?" },
        { role: "assistant", content: "No rain expected; 31°C." },
        { role: "assistant", content: "[Saved answer details: sources]" },
      ],
      id,
    );
    await db.query(
      "INSERT INTO conversation_contexts(user_id,run_id) VALUES('owner',$1)",
      [id],
    );
    const state = await conversationState(db, "owner");
    assert.equal(
      state.lastExchangeHere?.reply,
      "[Saved answer details: sources]",
    );
    assert.equal(state.lastAnswerHere, "No rain expected; 31°C.");
  } finally {
    await pg.close();
  }
});
