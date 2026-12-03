// The tool bridge (docs/shell.md, journal 226): how a command Chief runs calls Chief's own
// tools. A command gets the path of a Unix socket and a token in its environment, and the
// `chief` command (bin/chief) sends the tool's name and arguments there. The gateway runs
// the tool itself, with the checks a model's call gets, so a script uses Gmail, the
// calendar or a keyed API without holding a credential, and an action that needs the
// owner's approval still waits for it.
//
// The socket is a file inside the gateway's container: nothing outside the container can
// reach it. The token is not a secret from the command (the command is Chief's own); it
// says which owner and which run the call belongs to, signed so that it cannot name
// another one. Its key is made when the gateway starts, so a token ends with the process,
// as does every command that held one.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, rmSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { errorFields, opsLog } from "./ops-log.js";

/** Whose call it is: the owner, and the run its record is kept under. */
export type BridgeScope = { user: string; run: string };
export type BridgeTool = {
  name: string;
  description: string;
  parameters: unknown;
};
/** What a call comes back as: the tool's result, or why it was not one. */
export type BridgeOutcome =
  | { result: unknown; receiptId?: string }
  | { error: { code: string; message: string } & Record<string, unknown> };
export type BridgeHost = {
  /** The tools a command may call here. */
  tools(): BridgeTool[];
  call(
    scope: BridgeScope,
    operation: string,
    args: unknown,
  ): Promise<BridgeOutcome>;
};

/** The largest request body read. The longest tool argument is a 200,000-character file. */
const BODY_MAX = 2 * 1024 * 1024;

export class ToolBridge {
  private key = randomBytes(32);
  private server?: Server;
  constructor(
    readonly socket: string,
    private host: BridgeHost,
  ) {}
  private sign(payload: string) {
    return createHmac("sha256", this.key).update(payload).digest("base64url");
  }
  /** What a command's environment gains so that `chief` can call tools as this scope. */
  grant(scope: BridgeScope): Record<string, string> {
    const payload = Buffer.from(
      JSON.stringify({ user: scope.user, run: scope.run }),
    ).toString("base64url");
    return {
      CHIEF_TOOLS_SOCKET: this.socket,
      CHIEF_TOOLS_TOKEN: `${payload}.${this.sign(payload)}`,
    };
  }
  /** The scope a token names, when this process signed it. */
  scope(token: string | undefined): BridgeScope | undefined {
    const [payload, signature, ...rest] = (token ?? "").split(".");
    if (!payload || !signature || rest.length) return undefined;
    const expected = Buffer.from(this.sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given))
      return undefined;
    try {
      const { user, run } = JSON.parse(
        Buffer.from(payload, "base64url").toString("utf8"),
      );
      return typeof user === "string" && typeof run === "string"
        ? { user, run }
        : undefined;
    } catch {
      return undefined;
    }
  }
  private async handle(request: IncomingMessage, response: ServerResponse) {
    const send = (status: number, body: unknown) => {
      const text = JSON.stringify(body);
      response.writeHead(status, {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(text),
      });
      response.end(text);
    };
    const refuse = (status: number, code: string, message: string) =>
      send(status, { error: { code, message } });
    const scope = this.scope(
      /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1],
    );
    if (!scope)
      return refuse(
        401,
        "UNAUTHORIZED",
        "This command's token is not one this gateway gave out. A command keeps its access until the gateway restarts; run the command again.",
      );
    const path = (request.url ?? "").split("?")[0]!;
    if (request.method === "GET" && path === "/tools")
      return send(200, {
        tools: this.host
          .tools()
          .map(({ name, description }) => ({ name, description })),
      });
    if (request.method === "GET" && path.startsWith("/tools/")) {
      const name = decodeURIComponent(path.slice("/tools/".length));
      const tool = this.host.tools().find((t) => t.name === name);
      return tool
        ? send(200, tool)
        : refuse(
            404,
            "UNKNOWN_TOOL",
            `No tool named ${name} can be called here; \`chief tools\` lists them.`,
          );
    }
    if (request.method !== "POST" || path !== "/tool")
      return refuse(404, "NOT_FOUND", "Unknown request");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      size += (chunk as Buffer).length;
      // Past the limit the rest is read and dropped, not kept: closing the connection
      // while the command is still sending would show it a broken pipe, not the reason.
      if (size <= BODY_MAX) chunks.push(chunk as Buffer);
    }
    if (size > BODY_MAX)
      return refuse(
        413,
        "INVALID_INPUT",
        `The arguments are ${size} bytes; the most a call can carry is ${BODY_MAX}. Pass a large input as a file's path instead.`,
      );
    let body: { operation?: unknown; arguments?: unknown };
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return refuse(400, "INVALID_INPUT", "The request is not JSON");
    }
    if (typeof body?.operation !== "string" || !body.operation)
      return refuse(400, "INVALID_INPUT", "The request names no tool");
    const outcome = await this.host.call(
      scope,
      body.operation,
      body.arguments ?? {},
    );
    // A tool that failed is an answer the command reads, as it is for the model.
    send("error" in outcome ? 422 : 200, outcome);
  }
  /** Starts listening. A socket file left by an earlier process is replaced. */
  async listen() {
    rmSync(this.socket, { force: true });
    const server = createServer((request, response) => {
      this.handle(request, response).catch((error) => {
        opsLog("bridge.request_failed", "warn", errorFields(error));
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    });
    await new Promise<void>((done, fail) => {
      server.once("error", fail);
      server.listen(this.socket, () => {
        server.off("error", fail);
        done();
      });
    });
    // The gateway's own user only.
    chmodSync(this.socket, 0o600);
    // Not a reason to keep the process alive.
    server.unref();
    this.server = server;
  }
  async close() {
    const server = this.server;
    this.server = undefined;
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(this.socket, { force: true });
  }
}
