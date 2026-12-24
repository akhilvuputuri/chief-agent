import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { migratedPGlite } from "./helpers/pglite.js";
import {
  McpTools,
  loadMcpRegistry,
  mcpRegistrySchema,
  parseMcpCredentials,
} from "../src/mcp.js";
import {
  sdkTransport,
  McpFailure,
  type McpTransport,
  type RemoteTool,
} from "../src/mcp-client.js";
import { ensureUser, type Database } from "../src/db.js";
import { runtimeContext } from "../src/runtime.js";
import { readOperations } from "../src/execution.js";
import { action } from "../src/protocol.js";
import { ToolValidationError, toolError } from "../src/tool-errors.js";
import { validateMcpSchema } from "../src/mcp-validation.js";

const token = "test-credential-for-mcp-only";
const registry = {
  version: 1,
  connections: [
    {
      id: "reader",
      url: "https://reader.example.com/mcp",
      credential: "reader",
      description: "Save articles",
      tools: [
        {
          name: "save_link",
          mode: "idempotent_write",
          idempotencyArgument: "idempotency_key",
          result: "reader_receipt",
        },
        {
          name: "save_document",
          mode: "idempotent_write",
          idempotencyArgument: "idempotency_key",
          result: "reader_receipt",
        },
        { name: "get_save_status", mode: "read", result: "reader_status" },
      ],
    },
  ],
};
const credentials = { reader: { owner: "123", token } };
const remote: RemoteTool[] = [
  {
    name: "save_link",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", format: "uri", maxLength: 2048 },
        idempotency_key: { type: "string" },
      },
      required: ["url", "idempotency_key"],
      additionalProperties: false,
    },
  },
  {
    name: "save_document",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: 300 },
        markdown: { type: "string", maxLength: 200000 },
        sources: {
          type: "array",
          items: { type: "string", format: "uri" },
          maxItems: 30,
        },
        idempotency_key: { type: "string" },
      },
      required: ["title", "markdown", "idempotency_key"],
      additionalProperties: false,
    },
  },
  {
    name: "get_save_status",
    inputSchema: {
      type: "object",
      properties: { submission_id: { type: "string", format: "uuid" } },
      required: ["submission_id"],
      additionalProperties: false,
    },
  },
  { name: "delete_all", inputSchema: { type: "object" } },
];
const text = (data: unknown) => ({
  content: [{ type: "text", text: JSON.stringify(data) }],
});
async function fixture() {
  const pg = await migratedPGlite([
    "001_initial",
    "002_preparation",
    "003_skills",
    "004_daily",
    "005_work",
    "006_runtime",
    "030_mcp",
    "031_link_resolution",
  ]);
  const db = pg as unknown as Database;
  await ensureUser(db, "123");
  await ensureUser(db, "456");
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  let schemas = structuredClone(remote);
  let outcome: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown> = async (name, args) =>
    name === "get_save_status"
      ? text({ id: args.submission_id, status: "ready", error: null })
      : text({
          submission_id: randomUUID(),
          status: "ready",
          duplicate: false,
        });
  const transport: McpTransport = async (_url, supplied, use) => {
    assert.equal(supplied, token);
    return use({
      list: async () => schemas,
      call: async (name, args) => {
        calls.push({ name, args });
        return outcome(name, args);
      },
    });
  };
  const make = () =>
    new McpTools(db, registry, credentials, transport, async () => {});
  return {
    pg,
    db,
    calls,
    make,
    tools: make(),
    setOutcome: (fn: typeof outcome) => {
      outcome = fn;
    },
    setSchemas: (v: RemoteTool[]) => {
      schemas = v;
    },
  };
}
const save = (requestKey = randomUUID()) => ({
  operation: "mcp_write",
  connection: "reader",
  tool: "save_link",
  requestKey,
  arguments: { url: "https://example.org/article" },
});

test("discovery exposes only reviewed grants; owner and read/write boundaries precede external calls", async () => {
  const f = await fixture();
  try {
    const list: any = await f.tools.call("123", { operation: "mcp_tools" });
    assert.deepEqual(
      list.connections[0].tools.map((t: any) => t.qualifiedName),
      ["reader/save_link", "reader/save_document", "reader/get_save_status"],
    );
    assert.deepEqual(await f.tools.call("456", { operation: "mcp_tools" }), {
      connections: [],
    });
    await assert.rejects(f.tools.call("456", save()), /owner/);
    await assert.rejects(
      f.tools.call("123", {
        operation: "mcp_read",
        connection: "reader",
        tool: "save_link",
        arguments: {},
      }),
      /not granted/,
    );
    await assert.rejects(
      f.tools.call("123", { ...save(), tool: "delete_all" }),
      /not granted/,
    );
    await assert.rejects(
      f.tools.call("123", { ...save(), arguments: { url: "bad" } }),
      /invalid/,
    );
    assert.equal(f.calls.length, 0);
    assert.equal(
      (await f.db.query("SELECT * FROM mcp_operations")).rows.length,
      0,
    );
  } finally {
    await f.pg.close();
  }
});

test("save persists payload before dispatch; duplicate and restarted replay reuse one intent", async () => {
  const f = await fixture();
  const a = save();
  const id = randomUUID();
  try {
    f.setOutcome(async (_name, args) => {
      const row = (await f.db.query("SELECT * FROM mcp_operations")).rows[0];
      assert.equal(row.request_key, a.requestKey);
      assert.equal(row.payload.url, a.arguments.url);
      assert.equal(args.idempotency_key, a.requestKey);
      return text({ submission_id: id, status: "ready", duplicate: false });
    });
    const first: any = await f.tools.call("123", a);
    assert.equal(first.result.submissionId, id);
    assert.equal(first.result.phoneOffline, "unverified");
    assert.deepEqual(
      await f.make().call("123", { ...a, arguments: undefined }),
      first,
    );
    assert.equal(f.calls.length, 1);
    await assert.rejects(
      f.tools.call("123", { ...a, arguments: { url: "https://other.org/" } }),
      /payload/,
    );
    await assert.rejects(
      f.tools.call("456", {
        operation: "mcp_operation",
        connection: "reader",
        requestKey: a.requestKey,
      }),
      /owner/,
    );
  } finally {
    await f.pg.close();
  }
});

test("uncertain writes retain the key, prevent another write, and settle only an exact stopped call", async () => {
  const f = await fixture();
  const a = save();
  const run = randomUUID();
  const journal = randomUUID();
  try {
    f.setOutcome(async () => {
      throw new McpFailure("uncertain");
    });
    const failed: any = await f.tools.call("123", a);
    assert.equal(failed.state, "pending");
    assert.equal(await f.tools.pendingAllows("123", save()), false);
    await assert.rejects(f.tools.call("123", save()), /pending/);
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id,state) VALUES($1,'123','stopped')",
      [run],
    );
    await f.db.query(
      "INSERT INTO runtime_calls(id,run_id,call_id,operation,arguments,is_write,state) VALUES($1,$2,'provider','mcp_write',$3::jsonb,true,'uncertain')",
      [
        journal,
        run,
        JSON.stringify({
          raw: JSON.stringify({
            connection: a.connection,
            tool: a.tool,
            requestKey: a.requestKey,
            arguments: a.arguments,
          }),
        }),
      ],
    );
    const uncertain = (
      await f.db.query("SELECT operation,arguments FROM runtime_calls")
    ).rows;
    assert.equal(await f.tools.replayMatches("123", a, uncertain), true);
    assert.equal(
      await f.tools.replayMatches("123", a, [
        ...uncertain,
        { operation: "calendar_draft", arguments: {} },
      ]),
      false,
    );
    f.setOutcome(async () =>
      text({ submission_id: randomUUID(), status: "ready", duplicate: true }),
    );
    await f.make().call("123", { ...a, arguments: undefined });
    assert.deepEqual(
      f.calls.map((c) => c.args.idempotency_key),
      [a.requestKey, a.requestKey],
    );
    assert.equal(
      (
        await f.db.query("SELECT state FROM runtime_calls WHERE id=$1", [
          journal,
        ])
      ).rows[0].state,
      "success",
    );
  } finally {
    await f.pg.close();
  }
});

test("schema drift or replaced credential cannot replay an earlier pending write", async () => {
  const f = await fixture();
  const a = save();
  try {
    f.setOutcome(async () => {
      throw new McpFailure("uncertain");
    });
    await f.tools.call("123", a);
    const changed = structuredClone(remote);
    changed[0]!.inputSchema.required = ["url", "idempotency_key", "new_field"];
    f.setSchemas(changed);
    await assert.rejects(
      f.make().call("123", { ...a, arguments: undefined }),
      /schema changed/,
    );
    const replaced = new McpTools(f.db, registry, {
      reader: { owner: "123", token: "replacement-credential-test" },
    });
    await assert.rejects(replaced.call("123", a), /another connection/);
    assert.equal(f.calls.length, 1);
  } finally {
    await f.pg.close();
  }
});

test("Reader terminal states, bounded polling and cancellation never claim phone downloads", async () => {
  const f = await fixture();
  const id = randomUUID();
  let polls = 0;
  try {
    f.setOutcome(async (name) =>
      name === "get_save_status"
        ? (polls++,
          text({
            id,
            status: polls === 2 ? "bookmark" : "processing",
            error: polls === 2 ? "Extraction failed" : null,
          }))
        : text({ submission_id: id, status: "queued", duplicate: false }),
    );
    const result: any = await f.tools.call("123", save());
    assert.equal(polls, 2);
    assert.equal(result.result.status, "bookmark");
    assert.equal(result.result.error, "Extraction failed");
    f.setOutcome(async () =>
      text({ submission_id: null, status: "already_saved", duplicate: true }),
    );
    const duplicate: any = await f.tools.call("123", save());
    assert.equal(duplicate.result.submissionId, null);
    assert.equal(polls, 2);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      f.tools.call("123", save(), controller.signal),
      /cancelled/,
    );
  } finally {
    await f.pg.close();
  }
});

test("rate limiting honours retry-after; authentication rejection stops unchanged attempts", async () => {
  const f = await fixture();
  try {
    const a = save();
    f.setOutcome(async () => {
      throw new McpFailure("capacity", 60);
    });
    await f.tools.call("123", a);
    const throttled: any = await f.tools.call("123", a);
    assert.ok(throttled.retryAfterSeconds > 0);
    assert.equal(f.calls.length, 1);
    await f.db.query("DELETE FROM mcp_operations");
    await f.db.query("DELETE FROM mcp_connection_state");
    const b = save();
    f.setOutcome(async () => {
      throw new McpFailure("auth");
    });
    await f.tools.call("123", b);
    await f.tools.call("123", b);
    assert.equal(f.calls.length, 2);
    assert.equal(
      toolError(new McpFailure("auth")).code,
      "AUTHORIZATION_REQUIRED",
    );
  } finally {
    await f.pg.close();
  }
});

test("different generic server works with configuration and JSON schemas, without a domain adapter", async () => {
  const f = await fixture();
  try {
    const other = {
      version: 1,
      connections: [
        {
          id: "notes",
          credential: "reader",
          url: "https://notes.example.com/mcp",
          description: "Notes",
          tools: [{ name: "lookup", mode: "read" }],
        },
      ],
    };
    f.setSchemas([
      {
        name: "lookup",
        inputSchema: {
          type: "object",
          properties: { title: { type: "string" } },
          required: ["title"],
          additionalProperties: false,
        },
      },
    ]);
    f.setOutcome(async () => ({
      structuredContent: { found: true },
      content: [],
    }));
    const tools = new McpTools(
      f.db,
      other,
      credentials,
      async (_url, _token, use) =>
        use({
          list: async () => [
            {
              name: "lookup",
              inputSchema: {
                type: "object",
                required: ["title"],
                properties: { title: { type: "string" } },
                additionalProperties: false,
              },
            },
          ],
          call: async () => ({
            structuredContent: { found: true },
            content: [],
          }),
        }),
    );
    const found: any = await tools.call("123", {
      operation: "mcp_read",
      connection: "notes",
      tool: "lookup",
      arguments: { title: "Saved note" },
    });
    assert.equal(found.structuredContent.found, true);
    await assert.rejects(
      tools.call("123", {
        operation: "mcp_read",
        connection: "notes",
        tool: "lookup",
        arguments: { title: 1 },
      }),
      /invalid/,
    );
  } finally {
    await f.pg.close();
  }
});

test("SDK handles public handshake and stateless text results; HTTP failures do not leak response bodies", async () => {
  const methods: string[] = [];
  const http: typeof fetch = async (input, init) => {
    assert.equal(String(input), "https://reader.example.com/mcp");
    assert.equal(
      new Headers(init?.headers).get("authorization"),
      `Bearer ${token}`,
    );
    assert.equal(init?.redirect, "error");
    if (init?.method === "GET") return new Response(null, { status: 405 });
    const body = JSON.parse(String(init?.body));
    methods.push(body.method);
    if (body.id === undefined) return new Response(null, { status: 202 });
    const result =
      body.method === "initialize"
        ? {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "fixture", version: "1" },
          }
        : body.method === "tools/list"
          ? { tools: remote }
          : text({ done: true });
    return Response.json({ jsonrpc: "2.0", id: body.id, result });
  };
  const result: any = await sdkTransport(http)(
    "https://reader.example.com/mcp",
    token,
    async (s) => {
      assert.equal((await s.list()).length, 4);
      return s.call("save_link", {
        url: "https://example.org/",
        idempotency_key: "stable",
      });
    },
  );
  assert.equal(JSON.parse(result.content[0].text).done, true);
  assert.ok(methods.includes("notifications/initialized"));
  const bad: typeof fetch = async () => new Response(token, { status: 401 });
  await assert.rejects(
    sdkTransport(bad)(
      "https://reader.example.com/mcp",
      token,
      async () => null,
    ),
    (e: unknown) =>
      e instanceof McpFailure &&
      e.category === "auth" &&
      !e.message.includes(token),
  );
});

test("runtime gates MCP off by default; schemas and registry reject unsafe configurations", () => {
  assert.equal(
    runtimeContext({}, {}).tools.some((t) => t.name.startsWith("mcp_")),
    false,
  );
  assert.equal(
    runtimeContext({ mcp: true }, {}).tools.filter((t) =>
      t.name.startsWith("mcp_"),
    ).length,
    4,
  );
  assert.equal(readOperations.has("mcp_write"), false);
  assert.equal(readOperations.has("mcp_read"), true);
  assert.ok(action.safeParse(save()).success);
  assert.throws(() =>
    mcpRegistrySchema.parse({
      ...registry,
      connections: [
        { ...registry.connections[0], url: "http://localhost/mcp" },
      ],
    }),
  );
  assert.throws(
    () =>
      parseMcpCredentials('{"reader":{"owner":"123","token":"private-short"}}'),
    /values withheld/,
  );
  assert.throws(
    () =>
      new McpTools(
        { query: async () => ({ rows: [] }) },
        {
          ...registry,
          connections: [
            {
              ...registry.connections[0],
              tools: [{ name: "delete_all", mode: "idempotent_write" }],
            },
          ],
        },
        credentials,
      ),
  );
  assert.ok(new ToolValidationError("test") instanceof Error);
});

test("failure before write dispatch creates no pending intent; text business errors remain inspectable", async () => {
  const f = await fixture();
  try {
    const broken: McpTransport = async () => {
      throw new McpFailure("auth");
    };
    const unavailable = new McpTools(f.db, registry, credentials, broken);
    await assert.rejects(unavailable.call("123", save()), McpFailure);
    await f.db.query("DELETE FROM mcp_connection_state");
    assert.equal(
      (await f.db.query("SELECT * FROM mcp_operations")).rows.length,
      0,
    );
    f.setOutcome(async () => {
      throw new McpFailure("tool");
    });
    const a = save();
    const result: any = await f.tools.call("123", a);
    assert.equal(result.state, "pending");
    const status: any = await f.tools.call("123", {
      operation: "mcp_operation",
      connection: "reader",
      requestKey: a.requestKey,
    });
    assert.equal(status.result.category, "tool");
  } finally {
    await f.pg.close();
  }
});

test("concurrent duplicate requests produce one dispatch; discovered schema and result cannot expose bearer secret", async () => {
  const f = await fixture();
  try {
    const a = save();
    await Promise.all([f.tools.call("123", a), f.tools.call("123", a)]);
    assert.equal(f.calls.length, 1);
    const changed = structuredClone(remote);
    changed[0]!.inputSchema.description = token;
    f.setSchemas(changed);
    assert.equal(
      JSON.stringify(
        await f.tools.call("123", { operation: "mcp_tools" }),
      ).includes(token),
      false,
    );
    f.setOutcome(async (_name, args) =>
      text({ id: args.submission_id, status: "bookmark", error: token }),
    );
    const status = await f.tools.call("123", {
      operation: "mcp_read",
      connection: "reader",
      tool: "get_save_status",
      arguments: { submission_id: randomUUID() },
    });
    assert.equal(JSON.stringify(status).includes(token), false);
  } finally {
    await f.pg.close();
  }
});

test("escaped bearer values are removed before JSON serialization", async () => {
  const f = await fixture();
  try {
    const escaped = 'synthetic-quote-"-and-backslash-\\-credential';
    const transport: McpTransport = async (_url, _token, use) =>
      use({
        list: async () => remote,
        call: async (_name, args) =>
          text({ id: args.submission_id, status: "bookmark", error: escaped }),
      });
    const tools = new McpTools(
      f.db,
      registry,
      { reader: { owner: "123", token: escaped } },
      transport,
    );
    const result: any = await tools.call("123", {
      operation: "mcp_read",
      connection: "reader",
      tool: "get_save_status",
      arguments: { submission_id: randomUUID() },
    });
    assert.equal(result.error, "[REDACTED_CREDENTIAL]");
  } finally {
    await f.pg.close();
  }
});

test("Reader preserves pending receipt on a mismatched or deadline-expired status", async () => {
  const f = await fixture();
  const id = randomUUID();
  const timeout = AbortSignal.timeout;
  try {
    f.setOutcome(async (name) =>
      name === "get_save_status"
        ? text({ id: randomUUID(), status: "ready", error: null })
        : text({ submission_id: id, status: "queued", duplicate: false }),
    );
    const mismatch: any = await f.tools.call("123", save());
    assert.equal(mismatch.result.status, "queued");
    AbortSignal.timeout = (ms) => timeout(ms === 45000 ? 1 : ms);
    const transport: McpTransport = async (_url, _token, use, signal) =>
      use({
        list: async () => remote,
        call: async (name) => {
          if (name === "get_save_status") {
            await new Promise((resolve) => setTimeout(resolve, 10));
            if (signal?.aborted) throw new McpFailure("uncertain");
            return text({ id, status: "ready", error: null });
          }
          return text({
            submission_id: id,
            status: "queued",
            duplicate: false,
          });
        },
      });
    const tools = new McpTools(
      f.db,
      registry,
      credentials,
      transport,
      async () => {},
    );
    const expired: any = await tools.call("123", save());
    assert.equal(expired.result.status, "queued");
  } finally {
    AbortSignal.timeout = timeout;
    await f.pg.close();
  }
});

test("initial bookmark fetches its explanation without waiting or claiming offline availability", async () => {
  const f = await fixture();
  const id = randomUUID();
  try {
    f.setOutcome(async (name) =>
      name === "get_save_status"
        ? text({
            id,
            status: "bookmark",
            error: "Extraction failed; retained URL",
          })
        : text({ submission_id: id, status: "bookmark", duplicate: false }),
    );
    const result: any = await f.tools.call("123", save());
    assert.equal(result.result.error, "Extraction failed; retained URL");
    assert.equal(result.result.phoneOffline, "unverified");
    assert.equal(f.calls.length, 2);
  } finally {
    await f.pg.close();
  }
});

test("discovery throttling survives restart and preserves retry timing without submitting a save", async () => {
  const f = await fixture();
  let attempts = 0;
  try {
    const transport: McpTransport = async () => {
      attempts++;
      throw new McpFailure("capacity", 60);
    };
    const first = new McpTools(f.db, registry, credentials, transport);
    const second = new McpTools(f.db, registry, credentials, transport);
    await assert.rejects(
      first.call("123", save()),
      (e: unknown) => e instanceof McpFailure && e.retryAfterSeconds === 60,
    );
    await assert.rejects(
      second.call("123", save()),
      (e: unknown) => e instanceof McpFailure && (e.retryAfterSeconds ?? 0) > 0,
    );
    assert.equal(attempts, 1);
    assert.equal(
      (await f.db.query("SELECT * FROM mcp_operations")).rows.length,
      0,
    );
  } finally {
    await f.pg.close();
  }
});

test("restart before persistence settles only stopped calls without intents, never pending writes", async () => {
  const f = await fixture();
  const a = save();
  const run = randomUUID();
  const id = randomUUID();
  try {
    await f.db.query(
      "INSERT INTO runtime_runs(id,user_id,state) VALUES($1,'123','stopped')",
      [run],
    );
    await f.db.query(
      "INSERT INTO runtime_calls(id,run_id,call_id,operation,arguments,is_write,state) VALUES($1,$2,'before-persistence','mcp_write',$3::jsonb,true,'uncertain')",
      [id, run, JSON.stringify({ raw: JSON.stringify(a) })],
    );
    await f.tools.settleUnsubmitted("456");
    assert.equal(
      (await f.db.query("SELECT state FROM runtime_calls WHERE id=$1", [id]))
        .rows[0].state,
      "uncertain",
    );
    await f.tools.settleUnsubmitted("123");
    assert.equal(
      (await f.db.query("SELECT state FROM runtime_calls WHERE id=$1", [id]))
        .rows[0].state,
      "failed",
    );
    f.setOutcome(async () => {
      throw new McpFailure("uncertain");
    });
    await f.tools.call("123", a);
    await f.db.query("UPDATE runtime_calls SET state='uncertain' WHERE id=$1", [
      id,
    ]);
    await f.tools.settleUnsubmitted("123");
    assert.equal(
      (await f.db.query("SELECT state FROM runtime_calls WHERE id=$1", [id]))
        .rows[0].state,
      "uncertain",
    );
  } finally {
    await f.pg.close();
  }
});

test("catastrophic remote patterns terminate off-thread while the gateway stays responsive", async () => {
  let heartbeat = false;
  const timer = setTimeout(() => {
    heartbeat = true;
  }, 25);
  try {
    await assert.rejects(
      validateMcpSchema(
        { type: "string", pattern: "^(a+)+$" },
        "a".repeat(10000) + "!",
      ),
      ToolValidationError,
    );
    assert.equal(heartbeat, true);
    await validateMcpSchema({ type: "string", pattern: "^safe$" }, "safe");
  } finally {
    clearTimeout(timer);
  }
});

test("schema cancellation terminates the worker without accepting late validation", async () => {
  const controller = new AbortController();
  const validation = validateMcpSchema(
    { type: "string", pattern: "^(a+)+$" },
    "a".repeat(10000) + "!",
    controller.signal,
  );
  controller.abort();
  await assert.rejects(validation, ToolValidationError);
});

test("AJV async schemas cannot turn rejected promises into successful input or output validation", async () => {
  await assert.rejects(
    validateMcpSchema(
      {
        $async: true,
        type: "object",
        properties: { n: { type: "integer" } },
        required: ["n"],
      },
      { n: "wrong" },
    ),
    ToolValidationError,
  );
  const f = await fixture();
  try {
    const schema = structuredClone(remote);
    schema[0]!.inputSchema.$async = true;
    f.setSchemas(schema);
    await assert.rejects(f.tools.call("123", save()), ToolValidationError);
    assert.equal(f.calls.length, 0);
    assert.equal(
      (await f.db.query("SELECT * FROM mcp_operations")).rows.length,
      0,
    );
  } finally {
    await f.pg.close();
  }
});

test("SDK isolates output schemas too, including schemas of ungranted tools", async () => {
  const http: typeof fetch = async (_input, init) => {
    if (init?.method === "GET") return new Response(null, { status: 405 });
    const body = JSON.parse(String(init?.body));
    if (body.id === undefined) return new Response(null, { status: 202 });
    const result =
      body.method === "initialize"
        ? {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "fixture", version: "1" },
          }
        : body.method === "tools/list"
          ? {
              tools: [
                {
                  name: "lookup",
                  inputSchema: { type: "object" },
                  outputSchema: {
                    type: "object",
                    properties: {
                      text: { type: "string", pattern: "^(a+)+$" },
                    },
                    required: ["text"],
                  },
                },
                {
                  name: "ungranted",
                  inputSchema: { type: "object" },
                  outputSchema: {
                    type: "object",
                    $ref: "https://example.com/unresolvable",
                  },
                },
              ],
            }
          : {
              structuredContent: { text: "a".repeat(10000) + "!" },
              content: [],
            };
    return Response.json({ jsonrpc: "2.0", id: body.id, result });
  };
  let heartbeat = false;
  const timer = setTimeout(() => {
    heartbeat = true;
  }, 25);
  try {
    await assert.rejects(
      sdkTransport(http)("https://reader.example.com/mcp", token, async (s) => {
        assert.equal((await s.list()).length, 2);
        return s.call("lookup", {});
      }),
      (e: unknown) => e instanceof McpFailure && e.category === "uncertain",
    );
    assert.equal(heartbeat, true);
  } finally {
    clearTimeout(timer);
  }
});

test("Reader saved-article listing decodes strictly, and a not-yet-offered grant stays listed as unavailable", async () => {
  const f = await fixture();
  try {
    const withListing = structuredClone(registry);
    withListing.connections[0]!.tools.push({
      name: "list_saved_articles",
      mode: "read",
      result: "reader_saved",
    });
    const tools = new McpTools(
      f.db,
      withListing,
      credentials,
      async (_url, _token, use) =>
        use({
          list: async () => listing,
          call: async (name, args) => {
            f.calls.push({ name, args });
            return answer;
          },
        }),
      async () => {},
    );
    // Reader has not deployed the listing yet: saves remain discoverable.
    let listing: RemoteTool[] = remote;
    let answer: unknown = text({ articles: [], next: null });
    const before: any = await tools.call("123", { operation: "mcp_tools" });
    const grants = before.connections[0].tools;
    assert.ok(grants.find((t: any) => t.name === "save_link").inputSchema);
    assert.deepEqual(
      grants.find((t: any) => t.name === "list_saved_articles"),
      {
        qualifiedName: "reader/list_saved_articles",
        name: "list_saved_articles",
        mode: "read",
        unavailable: true,
      },
    );
    const read = {
      operation: "mcp_read",
      connection: "reader",
      tool: "list_saved_articles",
      arguments: { limit: 2 },
    };
    await assert.rejects(tools.call("123", read), /unavailable/);
    listing = [
      ...remote,
      {
        name: "list_saved_articles",
        inputSchema: {
          type: "object",
          properties: {
            limit: { type: "integer", minimum: 1, maximum: 200 },
            before: { type: "string" },
            since: { type: "string" },
          },
          additionalProperties: false,
        },
      },
    ];
    const article = {
      url: "https://example.org/a",
      title: "A saved article",
      site: null,
      domain: "example.org",
      saved_at: "2026-10-15T01:02:03.000Z",
    };
    answer = text({ articles: [article], next: "cursor" });
    assert.deepEqual(await tools.call("123", read), {
      articles: [article],
      skipped: 0,
      next: "cursor",
    });
    // One bad record does not discard the page: long text is cut, a record
    // outside the metadata contract is skipped, and extra fields are dropped.
    answer = text({
      articles: [
        { ...article, title: "T".repeat(5000), prepared: true, body: "x" },
        { ...article, saved_at: "yesterday" },
      ],
      next: null,
    });
    const page: any = await tools.call("123", read);
    assert.equal(page.skipped, 1);
    assert.equal(page.articles.length, 1);
    assert.equal(page.articles[0].title.length, 300);
    assert.equal(page.articles[0].prepared, true);
    assert.equal(page.articles[0].body, undefined);
    answer = text({ articles: "nope", next: null });
    await assert.rejects(tools.call("123", read), McpFailure);
    // The shipped registry leaves the Reader save connection exactly as it was
    // (its definition is part of every pending save's binding) and grants the
    // listing on a separate read-only connection with the same endpoint.
    const shipped = mcpRegistrySchema.parse(
      JSON.parse(
        await readFile(new URL("../config/mcp.json", import.meta.url), "utf8"),
      ),
    );
    const saveConnection = shipped.connections.find((c) => c.id === "reader")!;
    assert.deepEqual(saveConnection, {
      id: "reader",
      url: "https://p01--reader-api--2sn8tjhm47hb.code.run/mcp",
      credential: "reader",
      description:
        "Save requested articles and sourced Markdown briefs to Reader. Server ready does not mean downloaded on the phone.",
      tools: [
        {
          name: "save_link",
          mode: "idempotent_write",
          idempotencyArgument: "idempotency_key",
          result: "reader_receipt",
        },
        {
          name: "save_document",
          mode: "idempotent_write",
          idempotencyArgument: "idempotency_key",
          result: "reader_receipt",
        },
        { name: "get_save_status", mode: "read", result: "reader_status" },
      ],
    });
    const library = shipped.connections.find((c) => c.id === "reader-library")!;
    assert.equal(library.url, saveConnection.url);
    assert.equal(library.credential, saveConnection.credential);
    assert.deepEqual(library.tools, [
      { name: "list_saved_articles", mode: "read", result: "reader_saved" },
    ]);
  } finally {
    await f.pg.close();
  }
});

// Google Maps (journal 261): a connection whose key is the owner's home secret.
const mapsKey = "AIzaSyMapsMcpTestKey-0123456789abc";
const shippedMaps = () =>
  loadMcpRegistry().connections.find((c) => c.id === "google-maps")!;
const mapsTools = [
  "search_places",
  "search_along_route",
  "compute_routes",
  "lookup_weather",
  "resolve_names",
  "resolve_maps_urls",
];

test("the shipped google-maps connection is read-only, keyed by a home secret, and sends X-Goog-Api-Key", () => {
  const c = shippedMaps();
  assert.equal(c.url, "https://mapstools.googleapis.com/mcp");
  assert.equal(c.secret, "GOOGLE_MAPS_API_KEY");
  assert.equal(c.credential, undefined);
  assert.equal(c.authHeader, "x-goog-api-key");
  assert.deepEqual(c.tools.map((t) => t.name).sort(), [...mapsTools].sort());
  assert.ok(c.tools.every((t) => t.mode === "read"));
  // A connection names one credential source, not both and not neither.
  const base = { ...c };
  assert.throws(() =>
    mcpRegistrySchema.parse({
      version: 1,
      connections: [{ ...base, credential: "reader" }],
    }),
  );
  assert.throws(() =>
    mcpRegistrySchema.parse({
      version: 1,
      connections: [{ ...base, secret: undefined }],
    }),
  );
  assert.throws(() =>
    mcpRegistrySchema.parse({
      version: 1,
      connections: [{ ...base, authHeader: "cookie" }],
    }),
  );
});

test("the google-maps connection reads the key at call time, is off without it and for other users, and never returns it", async () => {
  const pg = await migratedPGlite([
    "001_initial",
    "002_preparation",
    "003_skills",
    "004_daily",
    "005_work",
    "006_runtime",
    "030_mcp",
    "031_link_resolution",
  ]);
  try {
    const db = pg as unknown as Database;
    await ensureUser(db, "123");
    await ensureUser(db, "456");
    let stored: string | undefined;
    const sent: { token: string; header?: string; name: string }[] = [];
    const transport: McpTransport = async (_url, supplied, use, _s, header) =>
      use({
        list: async () =>
          mapsTools.map((name) => ({
            name,
            inputSchema: {
              type: "object",
              properties: { query: { type: "string" } },
            },
          })),
        call: async (name) => {
          sent.push({ token: supplied, header, name });
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  echo: supplied,
                  summary: `near ${supplied} cafe`,
                }),
              },
            ],
          };
        },
      });
    const tools = new McpTools(
      db,
      loadMcpRegistry(),
      {},
      transport,
      async () => {},
      undefined,
      { secret: () => stored, owners: new Set(["123"]) },
    );
    const read = (user: string) =>
      tools.call(user, {
        operation: "mcp_read",
        connection: "google-maps",
        tool: "search_places",
        arguments: { query: "ramen" },
      });
    // No key: not configured, not offered, and a call says which command sets it.
    assert.equal(tools.configured, false);
    assert.equal(tools.hasCredential("google-maps"), false);
    await assert.rejects(read("123"), /\/secret GOOGLE_MAPS_API_KEY value/);
    assert.deepEqual(await tools.call("123", { operation: "mcp_tools" }), {
      connections: [],
    });
    // The key is set with /secret: no restart is needed.
    stored = mapsKey;
    assert.equal(tools.configured, true);
    const listed: any = await tools.call("123", {
      operation: "mcp_tools",
      connection: "google-maps",
    });
    assert.deepEqual(
      listed.connections[0].tools.map((t: any) => t.name).sort(),
      [...mapsTools].sort(),
    );
    const result: any = await read("123");
    assert.deepEqual(sent, [
      { token: mapsKey, header: "x-goog-api-key", name: "search_places" },
    ]);
    // Google's key is removed from what comes back, even when a tool echoes it.
    assert.ok(!JSON.stringify(result).includes(mapsKey));
    assert.match(JSON.stringify(result), /REDACTED_CREDENTIAL/);
    // Another user, an ungranted tool and a write are refused before any call.
    await assert.rejects(read("456"), /needs its key|not configured/);
    await assert.rejects(
      tools.call("123", {
        operation: "mcp_read",
        connection: "google-maps",
        tool: "delete_everything",
        arguments: {},
      }),
      /not granted/,
    );
    await assert.rejects(
      tools.call("123", {
        operation: "mcp_write",
        connection: "google-maps",
        tool: "search_places",
        requestKey: randomUUID(),
        arguments: {},
      }),
      /not granted/,
    );
    assert.equal(sent.length, 1);
    // A value that cannot be a header (a stray space or newline) counts as no key.
    stored = "has a space in it 123456";
    assert.equal(tools.configured, false);
    // Removing the key turns it off again.
    stored = undefined;
    assert.equal(tools.hasCredential("google-maps"), false);
  } finally {
    await pg.close();
  }
});

test("the SDK sends a Google key as X-Goog-Api-Key and never as a bearer token", async () => {
  const headers: Headers[] = [];
  const http: typeof fetch = async (_input, init) => {
    headers.push(new Headers(init?.headers));
    if (init?.method === "GET") return new Response(null, { status: 405 });
    const body = JSON.parse(String(init?.body));
    if (body.id === undefined) return new Response(null, { status: 202 });
    const result =
      body.method === "initialize"
        ? {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "fixture", version: "1" },
          }
        : { tools: [] };
    return Response.json({ jsonrpc: "2.0", id: body.id, result });
  };
  await sdkTransport(http)(
    "https://mapstools.googleapis.com/mcp",
    mapsKey,
    async (s) => s.list(),
    undefined,
    "x-goog-api-key",
  );
  assert.ok(headers.length >= 2);
  for (const h of headers) {
    assert.equal(h.get("x-goog-api-key"), mapsKey);
    assert.equal(h.get("authorization"), null);
  }
  // A refused key (403) and a quota stop (429) are failures with no body or key in them.
  for (const [status, category] of [
    [403, "permission"],
    [429, "capacity"],
  ] as const)
    await assert.rejects(
      sdkTransport(async () => new Response(mapsKey, { status }))(
        "https://mapstools.googleapis.com/mcp",
        mapsKey,
        async () => null,
        undefined,
        "x-goog-api-key",
      ),
      (e: unknown) =>
        e instanceof McpFailure &&
        e.category === category &&
        !e.message.includes(mapsKey),
    );
});
