// TEMPORARY diagnostic, removed before merge: hosted Linux runners report an uncaught
// "write EPIPE" after an oversized request has been answered. This prints what each side of
// the connection was doing, so the cause can be read from the run's log.
import { test } from "node:test";
import { request } from "node:http";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import type { Socket } from "node:net";
import { ToolBridge } from "../src/tool-bridge.js";

test("probe: an oversized request, then close", async () => {
  const say = (...parts: unknown[]) =>
    console.log("PROBE", ...parts.map((p) => JSON.stringify(p)));
  const socket = join(tmpdir(), `cb-${randomBytes(5).toString("hex")}.sock`);
  const bridge = new ToolBridge(socket, {
    tools: () => [],
    call: async () => ({ result: null }),
  });
  await bridge.listen();
  const server = (bridge as unknown as { server: Server }).server;
  const serverSockets: Socket[] = [];
  server.on("connection", (s) => {
    serverSockets.push(s);
    say("server connection", serverSockets.length);
    s.on("error", (e: NodeJS.ErrnoException) =>
      say("server socket error", e.code, e.message),
    );
    s.on("close", () =>
      say("server socket close", {
        read: s.bytesRead,
        written: s.bytesWritten,
      }),
    );
  });
  server.on("request", (req) => say("server request", req.method, req.url));
  const token = bridge.grant({ user: "o", run: "r" }).CHIEF_TOOLS_TOKEN;
  const started = Date.now();
  const at = () => Date.now() - started;
  const seen: string[] = [];
  const onUncaught = (e: Error) => {
    seen.push(e.message);
    say("UNCAUGHT", e.message, at());
  };
  process.on("uncaughtException", onUncaught);
  await new Promise<void>((done) => {
    const req = request(
      {
        socketPath: socket,
        method: "POST",
        path: "/tool",
        headers: { authorization: `Bearer ${token}` },
      },
      (res) => {
        say("client response", res.statusCode, at(), res.headers);
        res.resume();
        res.on("end", () => {
          say("client response end", at(), {
            writableFinished: req.writableFinished,
            reqWritableLength: req.writableLength,
            socketBytesWritten: req.socket?.bytesWritten,
            socketWritableLength: req.socket?.writableLength,
            socketDestroyed: req.socket?.destroyed,
          });
          done();
        });
      },
    );
    req.on("socket", (s) => {
      say("client socket assigned", at());
      s.on("error", (e: NodeJS.ErrnoException) =>
        say("client socket error", e.code, e.message, at(), {
          bytesWritten: s.bytesWritten,
          writableLength: s.writableLength,
        }),
      );
      s.on("close", () =>
        say("client socket close", at(), {
          bytesWritten: s.bytesWritten,
          bytesRead: s.bytesRead,
        }),
      );
    });
    req.on("error", (e) => say("client req error", e.message, at()));
    req.on("finish", () => say("client req finish", at()));
    req.end(Buffer.alloc(3 * 1024 * 1024, "a"));
  });
  // Does anything fail before the server closes?
  await new Promise((r) => setTimeout(r, 300));
  say("before close", at(), { uncaught: seen });
  await bridge.close();
  await new Promise((r) => setTimeout(r, 300));
  say("after close", at(), { uncaught: seen });
  process.off("uncaughtException", onUncaught);
});
