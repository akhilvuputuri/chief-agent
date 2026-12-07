import { HistoryStore } from "./history.js";
import { finishSchema, type Answer } from "./answer.js";
import * as otel from "./otel.js";
import { jsonSchema } from "./runtime.js";
import { runAlignment } from "./alignment.js";
import { randomUUID } from "node:crypto";
import { runAgentType } from "./agents.js";
import { resolveAgentModel } from "./model-policy.js";
import { projectObservation } from "./observations.js";
import { action } from "./protocol.js";
import { modelInput, REPORT_OPERATIONS } from "./agent-schema.js";
import type { AgentRequest, AgentResponse } from "./protocol.js";
import type { Agent } from "./agent.js";
import { context, ContextLimitError } from "./context.js";
import {
  CHIEF_MAX_OUTPUT_TOKENS,
  ModelError,
  type ModelAdapter,
  type Message,
  type ModelMessage,
  type ReasoningEffort,
  type ToolDefinition,
} from "./model.js";
import {
  Stop,
  externalWrites,
  machineWrites,
  readOperations,
  type StopReason,
} from "./execution.js";
import {
  toolError,
  NotDispatchedError,
  OUTCOME_UNKNOWN,
  RepeatedFailureError,
  ToolValidationError,
  WriteBlockedError,
} from "./tool-errors.js";
/** The agent type an agent_run call names, or "" when its arguments do not parse. */
function agentType(raw: string) {
  try {
    const type = (JSON.parse(raw) as { type?: unknown } | null)?.type;
    return typeof type === "string" ? type : "";
  } catch {
    return "";
  }
}
/** Model steps, with no successful call between them, in which one call form failed the same way before it is refused. */
const REPEAT_LIMIT = 3;
/**
 * An operation plus its argument names: listing without an id is a different form than
 * reading one. A write's target id is part of its form: refusals of distinct targets (a
 * bulk cancel where some jobs have a PR) are separate decisions, not one guess repeated.
 */
function callForm(op: string, raw: string) {
  try {
    const args = JSON.parse(raw);
    // One tool with many commands: a failing open must not use up snapshot's attempts.
    if (op === "public_browser") return `${op}(${args?.command?.kind ?? "?"})`;
    if (op === "browser") return `${op}(${args?.action ?? "?"})`;
    const target =
      !readOperations.has(op) &&
      args &&
      typeof args === "object" &&
      typeof args.id === "string"
        ? `@${args.id}`
        : "";
    return `${op}(${args && typeof args === "object" ? Object.keys(args).sort().join(",") : ""})${target}`;
  } catch {
    return `${op}(?)`;
  }
}
/** Times one exact call (operation and argument values) may be refused in a turn before it is no longer made. */
const IDENTICAL_LIMIT = 2;
/** An operation plus its exact argument values, independent of key order. */
function exactCall(op: string, raw: string) {
  const order = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(order)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([k, x]) => [k, order(x)]),
          )
        : v;
  try {
    return `${op}:${JSON.stringify(order(JSON.parse(raw)))}`;
  } catch {
    return `${op}:${raw}`;
  }
}
import { domainOf } from "./tool-domains.js";
import { runFamily } from "./run-family.js";
import { liveReplyTracker } from "./live-reply.js";
import { higher as higherEffort } from "./effort.js";
/** The tools a child run reports with; a child's last model call is offered only this. */
const REPORT_TOOLS = new Set([
  "agent_report",
  "research_report",
  "media_report",
  "job_alignment_report",
]);
/** A child with this little time left reports now rather than start another lookup. */
const FINAL_CALL_MS = 20000;
/**
 * A host notice for a child running low on its allocation, or undefined. On the last model
 * call (or when the time or tool allocation could not cover another round) the child is
 * offered only its report tool; one call earlier it is told to report while a rejected report
 * can still be fixed. Without this, a child spent its last calls on lookups or a rejected
 * report and returned nothing (journal 116).
 */
export function budgetNotice(
  left: { ms: number; models: number; tools: number },
  allocationMs: number,
  report: string,
) {
  const final =
    left.models <= 0 ||
    left.tools <= 1 ||
    left.ms <= Math.min(FINAL_CALL_MS, allocationMs / 4);
  if (final)
    return {
      final: true,
      text: `[Host notice] This is your last model call: your allocation is nearly used up. Call ${report} now with what you have found so far. Mark anything unfinished partial and say what is missing. Only ${report} is available on this call.`,
    };
  if (left.models === 1)
    return {
      final: false,
      text: `[Host notice] You have one model call left after this one. Call ${report} now if you can, so that if the host rejects an item you can still fix it on your last call.`,
    };
  return undefined;
}
const finishTool: ToolDefinition = {
  name: "finish_turn",
  description:
    "Pause with your natural reply and an explicit reason after completing any independent runnable work.",
  parameters: jsonSchema(finishSchema),
};
const squash = (text: string) => text.replace(/\s+/g, " ").trim();
/**
 * True when the reply the step will deliver contains `text`, ignoring whitespace: the last
 * valid finish_turn call is the one honoured, so only its reply counts. An invalid or
 * superseded finish_turn never hides text from the owner.
 */
export function repeatsFinishReply(
  text: string,
  calls: Array<{ function: { name: string; arguments: string } }>,
) {
  const said = squash(text);
  if (!said) return true;
  for (const c of [...calls].reverse()) {
    if (c.function.name !== "finish_turn") continue;
    try {
      const parsed = finishSchema.safeParse(JSON.parse(c.function.arguments));
      if (parsed.success) return squash(parsed.data.reply).includes(said);
    } catch {
      // Unparseable arguments are refused; an earlier finish_turn may still count.
    }
  }
  return false;
}
/** Image parts are replaced before tracing so model-input records never retain raw bytes. */
export function omitImages(messages: ModelMessage[]) {
  return messages.map((m) =>
    Array.isArray(m.content)
      ? {
          ...m,
          content: m.content.map((part) =>
            part.type === "image_url"
              ? {
                  type: "image_url" as const,
                  image_url: {
                    url: `[image omitted from trace: ${part.image_url.url.length} characters]`,
                  },
                }
              : part,
          ),
        }
      : m,
  );
}
/** Character size of each top-level runtime-context key; never the values themselves. */
export function runtimeParts(context: string | undefined) {
  try {
    const parsed = JSON.parse(context ?? "");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return undefined;
    return Object.fromEntries(
      Object.entries(parsed).map(([key, value]) => [
        key,
        JSON.stringify(value)?.length ?? 0,
      ]),
    );
  } catch {
    return undefined;
  }
}
export class CustomAgent implements Agent {
  constructor(
    private model: ModelAdapter,
    private specialists: { media?: ModelAdapter } = {},
    private modelFor?: (id: string) => ModelAdapter,
  ) {}
  /** The coordinator's model, for a /btw aside asked before any turn since the start. */
  get coordinatorModel() {
    return this.model;
  }
  async run(req: AgentRequest): Promise<AgentResponse> {
    if (req.childModel && !req.specialist)
      throw new Error("Only agent runs can select a model");
    // A child uses its host-resolved model, or the default agent tier (Haiku 5.5 in the bundled policy).
    // A runtime built without a model factory runs every agent on its one model.
    const childModel = !this.modelFor
      ? undefined
      : (req.childModel ??
        (req.specialist &&
        !(req.specialist === "media" && this.specialists.media)
          ? resolveAgentModel(undefined, this.model.model ?? "").model
          : undefined));
    const model =
      childModel && childModel !== this.model.model
        ? this.modelFor!(childModel)
        : req.specialist === "media" && this.specialists.media && !childModel
          ? this.specialists.media
          : this.model;
    // Raised mid-turn by req.escalateEffort; never lowered within a turn.
    let effort = req.effort ?? "medium";
    const execution = req.execution;
    if (!execution || !req.execute || !req.signal)
      throw new Error("Owner-scoped execution is required");
    const messages = [
      ...(req.history as Message[]),
      { role: "user", content: req.message } as Message,
    ];
    let tools = [...(req.runtime?.tools ?? []), finishTool];
    let enabled = new Set(tools.map((t) => t.name));
    const undeliveredMessageIndices: number[] = [];
    const histories = new HistoryStore(execution.db);
    const suppress = async (indices: number[]) => {
      undeliveredMessageIndices.push(...indices);
      await histories.excludeFromContext(
        execution.user,
        execution.run,
        indices,
      );
    };
    // Per call form: the last failure code, in how many model steps it recurred since the last success,
    // and the step that last counted. A model that keeps retrying the same failing form
    // is refused instead of looping; parallel calls in one step count once.
    const failures = new Map<
      string,
      { code: string; count: number; step: number }
    >();
    // Per exact call (operation and argument values): the last failure code, how many
    // steps it was refused in, and the step that last counted. Unlike the form guard,
    // successful reads do not reset it (20 October: a refused coding_cancel was retried
    // between status reads); only a successful write or new owner input can change the
    // state that refused it.
    const refusals = new Map<
      string,
      { code: string; count: number; step: number }
    >();
    let step = 0;
    // Operations the host refused because an earlier call of the same operation has an
    // unknown outcome, with the refusal text. A refusal holds for the rest of this turn:
    // that operation is refused without dispatch, and a successful read in between does
    // not reset it. Other operations are not affected (journal 209).
    const blockedOperations = new Map<string, string>();
    // Turn progress for effort escalation: counts and tool names only.
    let toolCalls = 0,
      failedCalls = 0;
    const toolsUsed = new Set<string>();
    let pendingEffort: Promise<ReasoningEffort | undefined> | undefined;
    // Starts an effort question for the next model call. A pending answer is kept: the
    // higher of the two applies, so a raise is never lost.
    const askEffort = (followUp = false) => {
      if (!req.escalateEffort || effort === "high") return;
      const earlier = pendingEffort;
      const asked = req
        .escalateEffort({
          step,
          toolCalls,
          failedCalls,
          tools: [...toolsUsed],
          current: effort,
          ...(followUp ? { followUp: true } : {}),
        })
        .catch(() => undefined);
      pendingEffort = earlier
        ? Promise.all([earlier, asked]).then(([a, b]) =>
            a && b ? higherEffort(a, b) : (a ?? b),
          )
        : asked;
    };
    const steer = async () => {
      if (req.signal!.aborted) throw new Stop("cancelled");
      if (!req.shouldYield?.()) return false;
      if (!req.steer) throw new Stop("interrupted");
      const inputs = await req.steer();
      for (const input of inputs) {
        messages.push({ role: "user", content: input.message });
        await execution.db.query(
          "UPDATE conversation_inputs SET message_index=$4 WHERE id=$1 AND user_id=$2 AND run_id=$3 AND state='running'",
          [input.id, execution.user, execution.run, messages.length - 1],
        );
      }
      if (inputs.length) {
        req.message = inputs.at(-1)!.message;
        // New owner input (for example the id the model asked for) can make a refused form valid.
        failures.clear();
        refusals.clear();
        // An absorbed follow-up can be harder than the message the effort was picked for.
        askEffort(true);
      }
      await execution.checkpoint(messages);
      if (inputs.length)
        await execution.trace("input.checkpointed", {
          inputs: inputs.map((input, index) => ({
            inputId: input.id,
            messageIndex: messages.length - inputs.length + index,
          })),
        });
      return true;
    };
    let answer: (Answer & { silent?: boolean }) | undefined;
    let reply = "",
      reason: StopReason = "answer";
    const prepareReply = async (indices: number[]) => {
      const approval =
        reason === "answer" &&
        (
          await execution.db.query(
            `SELECT 1 FROM approvals WHERE user_id=$1 AND run_id IN ${runFamily()} AND status='pending' AND expires_at>now() LIMIT 1`,
            [execution.user, execution.run],
          )
        ).rows.length;
      // The final journal/approval lookups can receive input too. Keep the full
      // response in this run, but omit any undelivered assistant text from chat.
      if (req.shouldYield?.() || req.signal!.aborted) {
        await suppress(indices);
        answer = undefined;
        reply = "";
        reason = "answer";
        await steer();
        return true;
      }
      if (approval) reason = "awaiting_approval";
      return false;
    };
    await execution.checkpoint(messages);
    // Older history stays the same for the whole turn, so the cached prefix does not shift.
    let historyAllowance: number | undefined;
    // The low-allocation notices a child has already been given (see budgetNotice).
    const noticed = new Set<boolean>();
    // Set for a child's last model call: the only tool its calls may dispatch.
    let onlyTool: string | undefined;
    try {
      turn: while (true) {
        if (await steer()) {
          // Newer owner input arrived first: the host's first step was for an older message.
          req.firstCall = undefined;
          continue;
        }
        let generation;
        let invocationId = "";
        const first = req.firstCall;
        req.firstCall = undefined;
        if (first) {
          // The host already knows the first step; save the model call that would only make it.
          invocationId = randomUUID();
          generation = {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: `host_${invocationId.replaceAll("-", "").slice(0, 24)}`,
                  type: "function",
                  function: { name: first.name, arguments: first.arguments },
                },
              ],
            } as Message,
          };
          messages.push(generation.message);
          await execution.checkpoint(messages);
          await execution.trace("route.first_call", {
            invocationId,
            operation: first.name,
            reason: first.reason,
          });
        }
        for (let attempt = 0; !first; attempt++) {
          // Asked while the previous step's tools ran; it delays this call only when the
          // tools finished first (at most the decision's timeout).
          if (pendingEffort) {
            const raised = await pendingEffort;
            pendingEffort = undefined;
            if (raised) effort = higherEffort(effort, raised);
          }
          const remaining = await execution.consume("models");
          const start = Date.now();
          invocationId = randomUUID();
          try {
            await execution.trace("model.started", {
              invocationId,
              model: model.model ?? null,
              attempt,
              effort,
            });
            await req.refreshContext?.();
            tools = [...(req.runtime?.tools ?? []), finishTool];
            enabled = new Set(tools.map((t) => t.name));
            // What this call offers. A child low on allocation is told so, and its last call
            // offers and dispatches only its report tool.
            let offered = tools;
            onlyTool = undefined;
            const reportTool = req.specialist
              ? tools.find((t) => REPORT_TOOLS.has(t.name))
              : undefined;
            if (reportTool) {
              const notice = budgetNotice(
                await execution.remaining(),
                execution.limits.ms,
                reportTool.name,
              );
              if (notice && !noticed.has(notice.final)) {
                noticed.add(notice.final);
                messages.push({ role: "user", content: notice.text });
                await execution.checkpoint(messages);
                await execution.trace("agent.budget_notice", {
                  version: 1,
                  invocationId,
                  final: notice.final,
                });
              }
              if (notice?.final) {
                offered = [reportTool];
                onlyTool = reportTool.name;
              }
            }
            const input = context(
              {
                ...req,
                ...(historyAllowance === undefined ? {} : { historyAllowance }),
                // Anthropic caches by exact prefix; earlier steps keep their reasoning (journal 108).
                keepTurnReasoning: (model.model ?? "").startsWith("anthropic/"),
                runtime: {
                  context: req.runtime?.context ?? "",
                  tools: offered,
                },
              },
              // Undelivered finals remain in the immutable journal, but must not
              // look like something the user already heard in subsequent context.
              messages.filter(
                (_, index) => !undeliveredMessageIndices.includes(index),
              ),
            );
            // Reused for the rest of the turn; 0 once the turn had to drop older history.
            historyAllowance = input.historyAllowance;
            await execution.trace("context.selected", {
              fixedSize: input.fixedSize,
              fixedParts: input.fixedParts,
              // Sizes only (characters per top-level key), for measuring the runtime state.
              runtimeParts: runtimeParts(req.runtime?.context),
              reservedSize: input.reservedSize,
              exchangeSize: input.exchangeSize,
              workingSize: input.workingSize,
              reasoningSize: input.reasoningSize,
              reasoningDropped: input.reasoningDropped,
              // Older history admitted before the preceding exchange (sizes only).
              historyAllowance: input.historyAllowance,
              historySize: input.historySize,
              historyMessages: input.historyMessages,
              trimmed: input.trimmed,
              compacted: input.compacted,
              wireCompacted: input.wireCompacted,
              serializedSize: input.serializedSize,
              omitted: input.omitted,
              messageCount: input.messages.length,
              inputCharacters:
                JSON.stringify(omitImages(input.messages)).length +
                JSON.stringify(offered).length,
            });
            if (input.omitted)
              await execution.trace("context.omitted", {
                messages: input.omitted,
              });
            if (req.specialist)
              await execution.trace("research.model_input", {
                version: 1,
                invocationId,
                messages: omitImages(input.messages),
                tools: offered,
                reasoning: effort,
                model: model.model ?? null,
                omitted: input.omitted,
              });
            // Context/journal writes are await points, so recheck before starting a model.
            if (req.signal.aborted) throw new Stop("cancelled");
            if (req.shouldYield?.()) continue turn;
            if (!req.specialist)
              req.onModelCall?.({
                model,
                messages: input.messages,
                cacheBreaks: input.cacheBreaks,
                tools: offered,
                effort,
                runtimeContext: req.runtime?.context ?? "",
              });
            // Live typing: each call is its own draft part, so a retry starts a fresh text.
            const onToolInput =
              req.draft && !req.specialist
                ? liveReplyTracker(
                    req.draft,
                    invocationId,
                    async () =>
                      !(
                        await execution.db.query(
                          `SELECT 1 FROM approvals WHERE user_id=$1 AND run_id IN ${runFamily()} AND status='pending' AND expires_at>now() LIMIT 1`,
                          [execution.user, execution.run],
                        )
                      ).rows.length,
                  )
                : undefined;
            generation = await model.generate({
              messages: input.messages,
              cacheBreaks: input.cacheBreaks,
              tools: offered,
              reasoning: effort,
              maxOutputTokens: CHIEF_MAX_OUTPUT_TOKENS,
              sessionId: req.runId,
              ...(req.cacheKey ? { cacheKey: req.cacheKey } : {}),
              ...(onToolInput ? { onToolInput } : {}),
              signal: AbortSignal.any([
                req.signal,
                ...(req.modelSignal ? [req.modelSignal] : []),
                AbortSignal.timeout(Math.max(1, remaining)),
              ]),
            });
            // Save the complete model response before dispatching any requested operation.
            messages.push(generation.message);
            await execution.checkpoint(
              messages,
              req.managedDelivery && !generation.message.tool_calls?.length
                ? [messages.length - 1]
                : [],
            );
            otel.modelContent(
              invocationId,
              input.messages,
              generation.message,
              generation.finishReason,
            );
            await execution.trace("model.completed", {
              invocationId,
              model: generation.model ?? model.model,
              requestedModel: model.model ?? null,
              provider: generation.provider,
              usage: generation.usage ?? null,
              finishReason: generation.finishReason ?? null,
              latencyMs: Date.now() - start,
              effort,
            });
            break;
          } catch (error) {
            await execution.trace("model.failed", {
              invocationId,
              model: model.model ?? null,
              ...(error instanceof ModelError
                ? { diagnostics: error.diagnostics, transient: error.transient }
                : error instanceof ContextLimitError
                  ? { contextSizes: error.sizes }
                  : {
                      // Bounded error identity; no user content is parsed on this path.
                      error:
                        error instanceof Error
                          ? `${error.name}: ${error.message.slice(0, 300)}`
                          : "unknown",
                    }),
              attempt,
              latencyMs: Date.now() - start,
            });
            if (req.signal.aborted) throw new Stop("cancelled");
            if (req.shouldYield?.()) continue turn;
            if (Date.now() - start >= remaining)
              throw new Stop("budget_exhausted");
            if (
              !(
                (error instanceof ModelError && error.transient) ||
                error instanceof TypeError
              ) ||
              attempt >= 2
            )
              throw error;
          } finally {
            await execution.elapsed(Date.now() - start);
          }
        }
        if (!generation) throw new Error("No model response");
        const calls = generation.message.tool_calls ?? [];
        const skipCalls = async (from: number, journal?: string) => {
          const result = {
            error:
              "Not dispatched: newer input or cancellation interrupted this turn",
            code: "NOT_DISPATCHED",
          };
          if (journal) await execution.endCall(journal, result, "interrupted");
          for (const pending of calls.slice(from))
            messages.push({
              role: "tool",
              tool_call_id: pending.id,
              content: JSON.stringify(result),
            });
          await execution.checkpoint(messages);
        };
        if (req.shouldYield?.() || req.signal.aborted) {
          if (calls.length) await skipCalls(0);
          else await suppress([messages.length - 1]);
          await steer();
          continue;
        }
        // Text that a finish_turn reply in this step already contains is the answer itself:
        // sending it as progress too showed the owner the same reply twice. Text that differs
        // from every reply (narration, or a reply that only points at it) is still sent.
        if (
          calls.length &&
          generation.message.content &&
          !repeatsFinishReply(generation.message.content, calls) &&
          req.progress
        ) {
          try {
            await req.progress(generation.message.content);
          } catch {
            await execution.trace("delivery.progress_failed", {});
          }
        }
        if (!calls.length) {
          reply = generation.message.content ?? "";
          if (await prepareReply([messages.length - 1])) continue;
          break;
        }
        let finish: (Answer & { reason: StopReason }) | undefined;
        let finishObservation: string | undefined;
        step++;
        // A step that only finishes the turn has no next model call to raise.
        const working = calls.some((c) => c.function.name !== "finish_turn");
        const failedBefore = failedCalls;
        // A watch's finding that failed to save in this step: a finish_turn in the same step
        // would end the run with nothing saved, so it does not end it.
        let reportFailed = false;
        if (working) askEffort();
        for (const [callIndex, call] of calls.entries()) {
          if (req.shouldYield?.() || req.signal.aborted) {
            await skipCalls(callIndex);
            await steer();
            continue turn;
          }
          const op = call.function.name;
          const form = callForm(op, call.function.arguments);
          const exact = exactCall(op, call.function.arguments);
          // A refusal is remembered per operation; for a delegation, per agent type.
          const blockKey =
            op === "agent_run"
              ? `agent_run:${agentType(call.function.arguments)}`
              : op;
          let result: unknown;
          let candidate: typeof finish;
          const start = Date.now();
          if (req.signal.aborted) throw new Stop("cancelled");
          if (op.startsWith("work_") && op !== "work_status")
            await execution.attach(true);
          // On a child's last call only its report runs. A refused call costs no tool unit,
          // so it cannot take the unit the report in the same step needs.
          const lastCallRefusal = !!onlyTool && op !== onlyTool;
          if (!lastCallRefusal) await execution.consume("tools");
          if (op !== "finish_turn") {
            toolCalls++;
            toolsUsed.add(op);
          }
          const journal = await execution.beginCall(call.id, op, {
            raw: call.function.arguments,
          });
          await execution.trace("tool.linked", {
            invocationId,
            observationId: journal,
            callId: call.id,
            operation: op,
          });
          let dispatched = false;
          try {
            // Budget/journal writes above are await points; check again before actual dispatch.
            if (req.shouldYield?.() || req.signal.aborted)
              throw new NotDispatchedError(
                req.signal.aborted ? "cancelled" : "interrupted",
              );
            const repeated = failures.get(form);
            // Refuse from the next step on, never the rest of the step that reached the limit.
            if (
              repeated &&
              repeated.count >= REPEAT_LIMIT &&
              repeated.step !== step
            )
              throw new RepeatedFailureError(op, repeated.code, repeated.count);
            const refused = refusals.get(exact);
            if (
              op !== "finish_turn" &&
              refused &&
              refused.count >= IDENTICAL_LIMIT &&
              refused.step !== step
            )
              throw new RepeatedFailureError(
                op,
                refused.code,
                refused.count,
                true,
              );
            // An operation the host already refused in this request is not dispatched
            // again, and neither is a second delegation to the agent type whose write was
            // refused: it could only repeat the refusal in another context. Everything
            // else, other delegations included, is unaffected.
            const blocked = blockedOperations.get(blockKey);
            if (blocked) throw new WriteBlockedError(blocked);
            // A child's last call may only report: another lookup could not be used.
            if (lastCallRefusal)
              throw new ToolValidationError(
                `Not dispatched: this was your last model call, so only ${onlyTool} runs; ${op} was not run. Report what you have now.`,
              );
            if (!enabled.has(op)) {
              // A known tool whose domain is not loaded yet: load the domain and
              // dispatch. Arguments are still validated and the owner-scoped
              // dispatcher still decides; offering a schema grants nothing.
              const domain = domainOf(op);
              if (req.loadTools && domain) {
                await req.loadTools([domain]);
                tools = [...(req.runtime?.tools ?? []), finishTool];
                enabled = new Set(tools.map((t) => t.name));
              }
              if (!enabled.has(op)) throw new Error("Operation unavailable");
            }
            const args = JSON.parse(call.function.arguments);
            if (op === "finish_turn" && reportFailed)
              throw new ToolValidationError(
                "Not finished: responsibility_report failed in this step, so no finding is saved. Fix and save the report, then finish.",
              );
            if (op === "finish_turn") {
              candidate = finishSchema.parse(args);
              const { reason: _reason, ...envelope } = candidate;
              result = { recorded: true, answer: envelope };
            } else {
              if (Object.hasOwn(args, "operation"))
                throw new Error("Operation must come from the tool name");
              const raw = { ...args, operation: op };
              const input = action.parse(
                REPORT_OPERATIONS.has(op) ? modelInput(action, raw) : raw,
              );
              for (let attempt = 0; ; attempt++) {
                try {
                  if (req.shouldYield?.() || req.signal.aborted)
                    throw new NotDispatchedError(
                      req.signal.aborted ? "cancelled" : "interrupted",
                    );
                  dispatched = true;
                  result =
                    op === "agent_run"
                      ? await runAgentType(
                          req,
                          input,
                          (child) => this.run(child),
                          this.model.model ?? "",
                        )
                      : [
                            "job_alignment_start",
                            "job_alignment_resume",
                            "job_alignment_read",
                          ].includes(op)
                        ? await runAlignment(req, input, (child) =>
                            this.run(child),
                          )
                        : op === "tools_load"
                          ? await (async () => {
                              if (!req.loadTools)
                                throw new Error("Operation unavailable");
                              return req.loadTools(
                                (input as { domains: string[] }).domains,
                              );
                            })()
                          : await req.execute(input);
                  if (
                    op === "research_report" ||
                    op === "media_report" ||
                    op === "job_alignment_report" ||
                    op === "agent_report"
                  )
                    candidate = {
                      reply: JSON.stringify(result),
                      reason: "answer",
                    };
                  break;
                } catch (error) {
                  // Only retry known transient reads; all writes have a single dispatch.
                  if (
                    !readOperations.has(op) ||
                    op === "agent_run" ||
                    // Its error text is page-controlled, and the call may be a click.
                    op === "public_browser" ||
                    op === "browser" ||
                    // A command or a file write may have acted before it failed; the host
                    // never repeats one.
                    machineWrites.has(op) ||
                    op.startsWith("job_alignment_") ||
                    attempt >= 2 ||
                    !(
                      error instanceof TypeError ||
                      (error instanceof Error &&
                        error.name === "TimeoutError") ||
                      /429|502|503|504|ETIMEDOUT|ECONNRESET/.test(String(error))
                    )
                  )
                    throw error;
                  await execution.consume("tools");
                }
              }
            }
            await execution.endCall(journal, result);
            if (
              op === "agent_run" &&
              !blockedOperations.has(blockKey) &&
              (result as { writesBlocked?: boolean })?.writesBlocked
            )
              blockedOperations.set(
                blockKey,
                "This agent's write was refused because an earlier call of the same operation has an unknown outcome",
              );
            // Any success is progress and may supply what a failing form lacked
            // (such as an id from parcel_match), so every count starts again.
            failures.clear();
            // Reads change nothing, so an identical refused call would be refused again.
            // The browser is the exception: its pages change, so the same call can now work.
            if (
              !readOperations.has(op) ||
              op === "agent_run" ||
              op === "public_browser" ||
              op === "browser" ||
              machineWrites.has(op)
            )
              refusals.clear();
            if (candidate) {
              finish = candidate;
              finishObservation = op === "finish_turn" ? journal : undefined;
            }
          } catch (error) {
            if (error instanceof NotDispatchedError) {
              await skipCalls(callIndex, journal);
              if (error.reason === "cancelled") throw new Stop("cancelled");
              continue turn;
            }
            if (error instanceof Stop) throw error;
            result = { error: toolError(error) };
            if (
              error instanceof WriteBlockedError &&
              !blockedOperations.has(blockKey)
            )
              blockedOperations.set(blockKey, error.message);
            // finish_turn stays available: refusing it would leave no way to answer.
            if (
              op !== "finish_turn" &&
              !(error instanceof RepeatedFailureError)
            ) {
              const code = (result as any).error.code as string;
              const last = failures.get(form);
              failures.set(form, {
                code,
                step,
                count:
                  last?.code !== code
                    ? 1
                    : last.step === step
                      ? last.count
                      : last.count + 1,
              });
              const prior = refusals.get(exact);
              refusals.set(exact, {
                code,
                step,
                count:
                  prior?.code !== code
                    ? 1
                    : prior.step === step
                      ? prior.count
                      : prior.count + 1,
              });
            }
            const failure = (result as any).error.code as string;
            // The action ran but its result could not be recorded: unknown for any write.
            const unrecorded =
              dispatched &&
              op !== "finish_turn" &&
              !readOperations.has(op) &&
              failure === "RESULT_UNRECORDED";
            // An unclassified failure of a write to another service: that service holds
            // the outcome. A write to Chief's own tables is only a failure (externalWrites).
            const unknown =
              dispatched && failure === "TOOL_FAILED" && externalWrites.has(op);
            if (unknown) (result as any).error.message += OUTCOME_UNKNOWN;
            if (op !== "finish_turn") failedCalls++;
            if (op === "responsibility_report") {
              reportFailed = true;
              if (finishObservation) {
                finish = undefined;
                finishObservation = undefined;
                (result as any).error.message +=
                  " The finish_turn earlier in this step did not end the run; save the report, then finish.";
              }
            }
            await execution.endCall(
              journal,
              result,
              unrecorded || unknown ? "uncertain" : "failed",
            );
            // The journal itself failed, so the run cannot continue on a sound record.
            // Every other failure, unknown outcome included, returns to the model below.
            if (unrecorded) throw new Stop("failed");
          } finally {
            await execution.elapsed(Date.now() - start);
          }
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify(
              result && typeof result === "object" && "error" in result
                ? result
                : projectObservation(op, result, journal),
            ),
          });
          await execution.checkpoint(messages);
          await execution.attach();
          req.afterTool?.(op);
        }
        // A failure in this step asks again now, so the recovering call can run higher.
        if (working && failedCalls > failedBefore && !finish) askEffort();
        if (await steer()) continue;
        if (finish) {
          answer = finish;
          reply = finish.reply;
          reason = finish.reason;
          const replyIndex = messages.length;
          messages.push({ role: "assistant", content: reply });
          if (
            finishObservation &&
            (finish.canvases?.length ||
              finish.sections?.length ||
              finish.records?.length ||
              finish.sources?.length ||
              finish.numbers?.length ||
              reply.length > 1800)
          ) {
            // A separate compact group survives omission of the large finish call/reply.
            messages.push({
              role: "assistant",
              content: `[Saved answer details: observationId=${finishObservation}. Use observation_read with offsets to retrieve the original answer envelope for follow-up questions.]`,
            });
          }
          await execution.checkpoint(
            messages,
            req.managedDelivery
              ? messages.flatMap((message, index) =>
                  index >= replyIndex && message.role === "assistant"
                    ? [index]
                    : [],
                )
              : [],
          );
          if (
            await prepareReply(
              messages.flatMap((message, index) =>
                index >= replyIndex && message.role === "assistant"
                  ? [index]
                  : [],
              ),
            )
          )
            continue;
          break;
        }
      }
    } catch (error) {
      reason =
        error instanceof Stop
          ? error.reason
          : req.signal.aborted
            ? "cancelled"
            : "failed";
      // These are operational notices, not replacements for model-written task reports.
      reply =
        reason === "interrupted"
          ? ""
          : reason === "budget_exhausted"
            ? "The execution budget is used up. Completed results are saved. Use /status to inspect progress and /continue to grant another allocation."
            : reason === "cancelled"
              ? "Cancelled. Completed actions remain recorded."
              : error instanceof ContextLimitError
                ? "I reached an internal context limit before I could finish. Your messages and retrieved results are saved; the request was not completed."
                : error instanceof ModelError
                  ? error.message
                  : execution.trackedTaskId
                    ? `Execution stopped after an error. Saved results are retained; inspect /status ${execution.trackedTaskId} before continuing this task.`
                    : "This request stopped after an error. It was not completed; saved results remain. Ask for help before repeating any write.";
    }
    await execution.finish(reason);
    return {
      ...answer,
      reply,
      history: messages,
      stopReason: reason,
      ...(undeliveredMessageIndices.length
        ? { undeliveredMessageIndices }
        : {}),
    };
  }
}
