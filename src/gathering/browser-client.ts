import { createHmac, randomUUID } from "node:crypto";
import { z } from "zod";
import { setTimeout as delay } from "node:timers/promises";
import { discardBody, readBody } from "../http-body.js";
export type BrowserCommand = { kind: string; [key: string]: unknown };
export interface BrowserClient {
  call(
    user: string,
    session: string,
    command: BrowserCommand,
    signal?: AbortSignal,
  ): Promise<Record<string, any>>;
  /** Waits for a restarting browser service to answer; false if it did not come back. */
  ready?(signal?: AbortSignal): Promise<boolean>;
}
/** The browser service is not running, or stopped while a command was with it. */
export class BrowserGone extends Error {
  /** `sent` is whether the command may have reached the browser, and so may have run. */
  constructor(readonly sent: boolean) {
    super(
      sent
        ? "The browser stopped while this command was running and is restarting, so the command may or may not have run. Memory is the usual reason"
        : "The browser is not running, most likely because it was stopped and is restarting, so this command did not reach it",
    );
  }
}
// No connection was made, so nothing was sent. Docker drops a stopped container's name.
const NOT_SENT = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);
const CUT_OFF = new Set(["ECONNRESET", "EPIPE", "UND_ERR_SOCKET"]);
/** What a failed fetch says about the browser service, by the code of its cause. */
function goneOr(error: unknown) {
  const code = String(
    (error as { cause?: { code?: unknown } } | undefined)?.cause?.code,
  );
  if (NOT_SENT.has(code)) return new BrowserGone(false);
  if (CUT_OFF.has(code)) return new BrowserGone(true);
  return error;
}
/**
 * How long a call waits for a stopped browser. Docker restarts the container at once and the
 * service listens about a second later; this is as long as one page may take to load.
 */
const READY_MS = 30_000;
export class BrowserSessionMissing extends Error {
  constructor() {
    super("Browser session needs restoration");
  }
}
export class BrowserRpc implements BrowserClient {
  constructor(
    private endpoint: string,
    private key: string,
    private request: typeof fetch = fetch,
  ) {}
  /** Asks the same address as the container's own health check. */
  async ready(signal?: AbortSignal) {
    const until = Date.now() + READY_MS;
    while (Date.now() < until) {
      signal?.throwIfAborted();
      const answer = await this.request(new URL("/healthz", this.endpoint), {
        signal: AbortSignal.any([
          ...(signal ? [signal] : []),
          AbortSignal.timeout(3000),
        ]),
        redirect: "error",
      }).catch(() => undefined);
      if (answer) await discardBody(answer);
      if (answer?.ok) return true;
      await delay(250, undefined, { signal });
    }
    return false;
  }
  async call(
    user: string,
    session: string,
    command: BrowserCommand,
    signal?: AbortSignal,
  ) {
    try {
      return await this.exchange(user, session, command, signal);
    } catch (error) {
      throw goneOr(error);
    }
  }
  private async exchange(
    user: string,
    session: string,
    command: BrowserCommand,
    signal?: AbortSignal,
  ) {
    const body = JSON.stringify({ user, session, command }),
      time = String(Date.now()),
      nonce = randomUUID();
    const signature = createHmac("sha256", this.key)
      .update(time + "\n" + nonce + "\n" + body)
      .digest("hex");
    const response = await this.request(new URL("/rpc", this.endpoint), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-browser-time": time,
        "x-browser-nonce": nonce,
        "x-browser-signature": signature,
      },
      body,
      signal: AbortSignal.any([
        ...(signal ? [signal] : []),
        AbortSignal.timeout(45000),
      ]),
      redirect: "error",
    });
    if (response.status === 404) {
      await discardBody(response);
      throw new BrowserSessionMissing();
    }
    if (!response.ok) {
      await discardBody(response);
      throw new Error(
        "Browser request could not be completed; inspect status before retrying",
      );
    }
    if (!response.body) throw new Error("Browser is unavailable");
    const bytes = await readBody(
      response,
      29_000_000,
      () => new Error("Browser response is too large"),
    );
    return z.record(z.unknown()).parse(JSON.parse(bytes.toString("utf8")));
  }
}
