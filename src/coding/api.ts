import { errorFields, opsLog } from "../ops-log.js";
import { SandboxAcknowledgementPending, WorkerRefused } from "./provider.js";
import { rejectionReason } from "./rejection-reason.js";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { boundedArray } from "../bounded-array.js";
import type { CodingController } from "./controller.js";
import { ModelError } from "../model.js";
import { CodingModelFailure } from "./model-failure.js";
import { purposeHeader } from "@chief-agent/pi-runtime";
import { candidateHeader } from "./schema.js";

const message = z
  .object({
    role: z.enum(["system", "user", "assistant", "tool"]),
    content: z.string().max(1_000_000).nullable(),
    reasoning_details: boundedArray(z.record(z.unknown())).optional(),
    tool_call_id: z.string().max(200).optional(),
    tool_calls: boundedArray(
      z
        .object({
          id: z.string().max(200),
          type: z.literal("function"),
          // OpenRouter may return this ordering metadata in a complete response.
          // The Python worker preserves it in the next assistant message.
          index: z.number().int().nonnegative().optional(),
          function: z
            .object({
              name: z.string().max(100),
              arguments: z.string().max(1_000_000),
            })
            .strict(),
        })
        .strict(),
      { max: 20 },
    ).optional(),
  })
  .strict();
/** The legacy runtimes' model request; a Pi job uses the Messages route. */
export const generation = z
  .object({
    callId: z.string().uuid(),
    role: z.enum(["leader", "coder", "reviewer"]),
    messages: boundedArray(message, { max: 120 }),
    tools: boundedArray(
      z
        .object({
          name: z.string().max(100),
          description: z.string().max(2000),
          parameters: z.record(z.unknown()),
        })
        .strict(),
      { max: 12 },
    ),
  })
  .strict();

/** A lost connection or a database shutting down says nothing about the worker, so it may try again. */
const hostFailure = (error: unknown) => {
  if (error instanceof CodingModelFailure) return false;
  const code = (error as { code?: unknown })?.code;
  return (
    (typeof code === "string" &&
      /^(ECONN|EPIPE$|ETIMEDOUT$|EAI_AGAIN$|ENOTFOUND$|08|57P0|53300$|40P01$|40001$)/.test(
        code,
      )) ||
    /Connection terminated|pool after calling end/.test(
      String((error as { message?: unknown })?.message),
    )
  );
};

/** Worker capabilities authorise one attempt, never an owner session or general tools. */
export async function codingApi(
  app: FastifyInstance,
  controller: CodingController,
) {
  await app.register(
    async (api) => {
      for (const [method, path] of [
        ["GET", "assignment"],
        ["POST", "heartbeat"],
        ["POST", "progress"],
        ["POST", "checkpoint"],
        ["POST", "finish"],
        ["POST", "publish"],
        ["POST", "model"],
        ["POST", "logs"],
        ["POST", "github-token"],
        ["POST", "pi-session"],
        ["GET", "pi-session"],
        // Pi's Anthropic client posts to {baseUrl}/v1/messages (journal 190).
        ["POST", "pi/coder/v1/messages"],
        ["POST", "pi/reviewer/v1/messages"],
        // Pi's Google client posts to {baseUrl}/models/{model}:streamGenerateContent, with
        // the API version in its base URL (journal 241). `:call` is that last segment.
        ["POST", "pi/coder/v1beta/models/:call"],
        ["POST", "pi/reviewer/v1beta/models/:call"],
      ] as const) {
        const messages =
          path === "pi/coder/v1/messages" || path === "pi/reviewer/v1/messages";
        const generate =
          path === "pi/coder/v1beta/models/:call" ||
          path === "pi/reviewer/v1beta/models/:call";
        // A model request in the provider's own protocol, relayed as a stream.
        const native = messages || generate;
        // Each client sends its API key, here the worker capability, in its provider's header.
        const keyHeader = messages ? "x-api-key" : "x-goog-api-key";
        const diagnosticPhase =
          path === "pi-session" || path === "github-token"
            ? "checkpoint"
            : native
              ? "model"
              : path === "publish"
                ? "finish"
                : path;
        api.route({
          method,
          url: `/:id/${path}`,
          // Pi report/checkpoint documents plus the existing bounded patch/files.
          // Worst-case JSON escaping of every allowed string fits within 64 MB.
          // Messages requests may be as large as Anthropic's own 32 MB request limit; Google's
          // is 20 MB, which Pi's client keeps to itself.
          bodyLimit:
            path === "checkpoint" || path === "finish" || path === "publish"
              ? 64_000_000
              : native
                ? 32 * 1024 * 1024
                : 8_000_000,
          // Authenticate the larger routes before parsing their bodies.
          onRequest: async (req, reply) => {
            if (
              path !== "checkpoint" &&
              path !== "finish" &&
              path !== "publish" &&
              !native
            )
              return;
            if (
              !z
                .string()
                .uuid()
                .safeParse((req.params as { id: string }).id).success
            )
              return reply
                .code(401)
                .send({ error: "Invalid worker capability" });
            try {
              await controller.authenticate(
                (req.params as { id: string }).id,
                native
                  ? String(req.headers[keyHeader] ?? "")
                  : (req.headers.authorization?.replace(/^Bearer /, "") ?? ""),
                path === "finish",
              );
            } catch (error) {
              if (
                !(error instanceof WorkerRefused) &&
                !(error instanceof SandboxAcknowledgementPending)
              )
                opsLog("coding.worker_request_unavailable", "warn", {
                  ...errorFields(error),
                });
              return reply
                .code(error instanceof WorkerRefused ? 401 : 503)
                .send({ error: "Worker capability unavailable" });
            }
          },
          handler: async (req, reply) => {
            const id = (req.params as { id: string }).id;
            if (!z.string().uuid().safeParse(id).success)
              return reply
                .code(401)
                .send({ error: "Invalid worker capability" });
            let job;
            const acknowledgementUntil = Date.now() + 120000;
            // A worker that goes away stops its model call, including while it waits here.
            const gone = new AbortController();
            if (native)
              reply.raw.on("close", () => {
                if (!reply.raw.writableFinished) gone.abort();
              });
            // Pi's Anthropic client sends its key (the worker capability) as x-api-key, and its
            // Google client as x-goog-api-key.
            const capability = native
              ? String(req.headers[keyHeader] ?? "")
              : (req.headers.authorization?.replace(/^Bearer /, "") ?? "");
            while (true) {
              try {
                job = await controller.authenticate(
                  id,
                  capability,
                  path === "finish",
                );
                break;
              } catch (error) {
                if (error instanceof SandboxAcknowledgementPending) {
                  // The immutable Pi client does not retry HTTP errors. Hold only
                  // its valid bootstrap read while the launch receipt is pending.
                  if (
                    path === "assignment" &&
                    !reply.raw.destroyed &&
                    Date.now() < acknowledgementUntil
                  ) {
                    await new Promise((resolve) =>
                      setTimeout(
                        resolve,
                        Math.min(250, acknowledgementUntil - Date.now()),
                      ),
                    );
                    continue;
                  }
                  return reply.code(503).send({
                    error: "Sandbox launch acknowledgement is pending",
                  });
                }
                if (!(error instanceof WorkerRefused))
                  opsLog("coding.worker_request_unavailable", "warn", {
                    taskId: id,
                    ...errorFields(error),
                  });
                return error instanceof WorkerRefused
                  ? reply.code(401).send({ error: "Invalid worker capability" })
                  : reply
                      .code(503)
                      .send({ error: "Worker capability unavailable" });
              }
            }
            try {
              if (
                job.settings.runtime !== "pi" &&
                req.body !== undefined &&
                Buffer.byteLength(JSON.stringify(req.body)) > 800000
              )
                return reply.code(413).send({
                  error: "Legacy worker request exceeds supported size",
                });
              if (path === "pi-session") {
                if (method === "POST")
                  return await controller.piSessionAppend(job, req.body);
                const query = req.query as { scope?: string; offset?: string };
                return await controller.piSessionRead(
                  job,
                  query.scope ?? "",
                  Number(query.offset ?? 0),
                );
              }
              if (messages) {
                const response = await controller.piMessages(
                  job,
                  path.startsWith("pi/reviewer/") ? "reviewer" : "coder",
                  req.body,
                  {
                    betas: req.headers["anthropic-beta"],
                    version: req.headers["anthropic-version"],
                    purpose: req.headers[purposeHeader],
                    candidate: req.headers[candidateHeader],
                    signal: gone.signal,
                  },
                );
                reply.code(response.status).headers(response.headers);
                return reply.send(
                  typeof response.body === "string"
                    ? response.body
                    : Readable.fromWeb(response.body as WebReadableStream),
                );
              }
              if (generate) {
                // The last URL segment is "<model>:streamGenerateContent".
                const call = String((req.params as { call?: string }).call);
                const model = call.endsWith(":streamGenerateContent")
                  ? call.slice(0, -":streamGenerateContent".length)
                  : "";
                const response = await controller.piGenerate(
                  job,
                  path.startsWith("pi/reviewer/") ? "reviewer" : "coder",
                  req.body,
                  {
                    model,
                    purpose: req.headers[purposeHeader],
                    candidate: req.headers[candidateHeader],
                    signal: gone.signal,
                  },
                );
                reply.code(response.status).headers(response.headers);
                return reply.send(
                  typeof response.body === "string"
                    ? response.body
                    : Readable.fromWeb(response.body as WebReadableStream),
                );
              }
              if (path === "assignment") return controller.assignment(job);
              if (path === "heartbeat") return await controller.heartbeat(job);
              if (path === "progress")
                return await controller.progress(job, req.body);
              if (path === "checkpoint")
                return await controller.save(job, req.body);
              if (path === "finish")
                return await controller.finish(job, req.body);
              if (path === "publish")
                return await controller.approvePublication(job, req.body);
              if (path === "logs") return await controller.logs(job, req.body);
              if (path === "github-token")
                return await controller.githubToken(job);
              if (path === "model") {
                if (Buffer.byteLength(JSON.stringify(req.body)) > 4_000_000) {
                  await controller
                    .recordRejection(job, {
                      phase: diagnosticPhase,
                      code: "model_context_limit",
                      httpStatus: 413,
                    })
                    .catch(() => {});
                  return reply.code(413).send({
                    error: "Model input exceeds coding context limit",
                    code: "model_context_limit",
                  });
                }
                return await controller.generate(
                  job,
                  generation.parse(req.body),
                );
              }
            } catch (error) {
              if (!native && path !== "model" && hostFailure(error)) {
                opsLog("coding.worker_request_unavailable", "warn", {
                  taskId: id,
                  ...errorFields(error),
                });
                return reply
                  .code(503)
                  .send({ error: "Coding host unavailable" });
              }
              const code =
                error instanceof CodingModelFailure
                  ? error.code
                  : error instanceof z.ZodError
                    ? "invalid_worker_payload"
                    : error instanceof ModelError
                      ? "model_provider_failed"
                      : "worker_request_rejected";
              await controller
                .recordRejection(job, {
                  phase: diagnosticPhase,
                  code,
                  httpStatus: native ? 400 : 409,
                  ...(code === "worker_request_rejected"
                    ? { reason: rejectionReason(error) }
                    : {}),
                  ...(error instanceof CodingModelFailure ? error.details : {}),
                })
                .catch(() => false);
              if (generate)
                // In Google's shape; Pi's client does not retry a 400.
                return reply.code(400).send({
                  error: {
                    code: 400,
                    message:
                      "Coding request rejected; inspect job state before retrying",
                    status: "INVALID_ARGUMENT",
                  },
                });
              if (messages)
                // In Anthropic's shape, so Pi's client reports it and does not retry.
                return reply
                  .code(400)
                  .header("x-should-retry", "false")
                  .send({
                    type: "error",
                    error: {
                      type: "invalid_request_error",
                      message:
                        "Coding request rejected; inspect job state before retrying",
                    },
                  });
              return reply.code(409).send({
                error:
                  "Coding request rejected; inspect job state before retrying",
                code,
              });
            }
          },
        });
      }
    },
    { prefix: "/coding/worker" },
  );
}
