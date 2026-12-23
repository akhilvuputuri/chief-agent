import {
  ModelError,
  OpenRouter,
  type Generation,
  type ModelAdapter,
  type ModelMessage,
} from "./model.js";
import { AnthropicDirect, stripAnthropicDirectReasoning } from "./anthropic.js";
import {
  GEMINI_ROUTE,
  GeminiDirect,
  stripGeminiDirectReasoning,
} from "./gemini.js";
import {
  readModelPolicy,
  resolveAnthropicModel,
  resolveGeminiModel,
  type AnthropicRoute,
  type GeminiRoute,
  type ModelPolicy,
} from "./model-policy.js";
import { opsLog } from "./ops-log.js";

export type ModelRoute = "anthropic-direct" | "gemini-direct" | "openrouter";
export type ProviderFault =
  | "auth"
  | "permission"
  | "billing"
  | "rate_limit"
  | "unavailable"
  | "not_found"
  | "rejected";
const FAULTS = new Set<string>([
  "auth",
  "permission",
  "billing",
  "rate_limit",
  "unavailable",
  "not_found",
  "rejected",
]);
/** A rejected request that will fail every direct call until the account is enrolled. */
const NOT_ENROLLED = "organization_not_enrolled_in_beta";
type Generate = ModelAdapter["generate"];

/** The fault class of a direct failure that produced no output, else undefined. */
export function providerFault(error: unknown): ProviderFault | undefined {
  const fault =
    error instanceof ModelError ? error.diagnostics.providerFault : undefined;
  return typeof fault === "string" && FAULTS.has(fault)
    ? (fault as ProviderFault)
    : undefined;
}

/**
 * Faults that say nothing about other models, so they cool only the failing one. Anthropic
 * limits each model separately, so a rate limit on Haiku must not send Opus to OpenRouter
 * (journal 164).
 */
const MODEL_ONLY = new Set<ProviderFault>([
  "not_found",
  "permission",
  "rate_limit",
]);

/**
 * Per-process memory of a failing direct pathway, so a dead key or exhausted credits costs
 * one failed request per window rather than one on every call. Key, billing and
 * beta-enrollment faults apply to every model; a rate limit, an unknown model or a refused
 * (permission) model to that model only. An outage or an ordinary rejected request (400) falls back that call only.
 */
export class DirectCooldown {
  private until = new Map<string, { at: number; fault: ProviderFault }>();
  constructor(private now: () => number = Date.now) {}
  /** Seconds a fault keeps the direct pathway off; 0 falls back for that one call. */
  static seconds(
    fault: ProviderFault,
    retryAfter?: unknown,
    errorCode?: unknown,
  ) {
    if (fault === "unavailable") return 0;
    if (fault === "rejected") return errorCode === NOT_ENROLLED ? 600 : 0;
    if (fault !== "rate_limit") return 600;
    const hint =
      typeof retryAfter === "number" && Number.isFinite(retryAfter)
        ? retryAfter
        : 30;
    return Math.min(120, Math.max(5, Math.ceil(hint)));
  }
  /** Records a fault and returns its cooldown in seconds. */
  remember(
    model: string,
    fault: ProviderFault,
    retryAfter?: unknown,
    errorCode?: unknown,
  ) {
    const seconds = DirectCooldown.seconds(fault, retryAfter, errorCode);
    if (seconds > 0)
      this.until.set(MODEL_ONLY.has(fault) ? model : "*", {
        at: this.now() + seconds * 1000,
        fault,
      });
    return seconds;
  }
  /** The fault still holding the direct pathway off for this model, if any. */
  active(model: string): ProviderFault | undefined {
    for (const key of [model, "*"]) {
      const entry = this.until.get(key);
      if (!entry) continue;
      if (entry.at > this.now()) return entry.fault;
      this.until.delete(key);
    }
    return undefined;
  }
}
// One cooldown per direct provider: an Anthropic key or billing fault ("*") never cools Gemini.
const sharedCooldown = new DirectCooldown();
const sharedGeminiCooldown = new DirectCooldown();

/** One direct failure that moved to the next step: structural fields only, never provider text. */
export type FallbackNotice = {
  model: string;
  reason: ProviderFault;
  cooldownS: number;
  httpStatus?: unknown;
  /** The step that failed and the step that serves the retry. */
  from: ModelRoute;
  /** The slug that served the failed step: a Gemini stand-in, or the requested slug. */
  fromModel: string;
  to: ModelRoute;
  /** The slug that serves the retry: a Gemini stand-in, or the requested slug. */
  toModel: string;
};

const REASONS: Record<ProviderFault, string> = {
  auth: "the API key was refused",
  permission: "the key may not use this model",
  billing: "a billing or credit limit was reached",
  rate_limit: "a rate limit was reached",
  unavailable: "Anthropic was unavailable",
  not_found: "the model was not found",
  rejected: "the request was rejected",
};

/**
 * Tells the owner when a direct call fails and Chief retries it on the next provider, so a
 * fallback is never silent (owner request, 11 November 2026, journal 164). At most one message
 * per fault, model and failing provider an hour; the next one counts the fallbacks it held back.
 * `send` is set once Telegram is ready.
 */
export class FallbackAlerts {
  send: (text: string) => Promise<void> = async () => {};
  private last = new Map<string, { at: number; held: number }>();
  constructor(
    private now: () => number = Date.now,
    private intervalMs = 3_600_000,
  ) {}
  notice(n: FallbackNotice) {
    // Per fault and model: a rate limit cools one model, so another model's must still be told.
    // Per failing provider too: a Gemini failure after a Claude one is news of its own. The
    // model is the one that served the failed step, so one Gemini fault met through several
    // Claude slugs is told once.
    const key = `${n.reason}:${n.fromModel}:${n.from}`;
    const previous = this.last.get(key);
    if (previous && this.now() - previous.at < this.intervalMs) {
      previous.held++;
      return;
    }
    this.last.set(key, { at: this.now(), held: 0 });
    const gemini = n.from === "gemini-direct";
    const reason =
      n.reason === "unavailable" && gemini
        ? "Gemini was unavailable"
        : REASONS[n.reason];
    const status =
      typeof n.httpStatus === "number" ? ` (HTTP ${n.httpStatus})` : "";
    const next =
      n.to === "gemini-direct"
        ? `Chief is retrying it on Gemini (${n.toModel}) with your Gemini credit.`
        : "Chief is retrying it through OpenRouter, which uses OpenRouter credit.";
    const retry = n.cooldownS
      ? `For the next ${Math.max(1, Math.round(n.cooldownS / 60))} min this model's calls go straight to ${n.to === "gemini-direct" ? "Gemini" : "OpenRouter"}.`
      : `The next call tries ${gemini ? "Gemini" : "Claude"} directly again.`;
    const held = previous?.held
      ? ` ${previous.held} more direct ${previous.held === 1 ? "attempt" : "attempts"} for this model failed the same way in the hour before.`
      : "";
    void this.send(
      `A direct ${gemini ? "Gemini" : "Claude"} call failed: ${reason}${status}, model ${n.model}. ${next} ${retry}${held} To stop falling back, set "fallback": false in config/model-policy.json; to skip direct Claude, set MODEL_PROVIDER to gemini in config/runtime.json, or to openrouter to use OpenRouter for everything.`,
    ).catch(() => {});
  }
}

// Direct-produced reasoning is bound to that provider's account, so OpenRouter never gets
// Anthropic's or Gemini's; OpenRouter's own entries stay, and messages without direct entries
// pass as the same objects.
const forOpenRouter = (messages: ModelMessage[]) =>
  stripGeminiDirectReasoning(stripAnthropicDirectReasoning(messages));
const openRouterInput = (input: Parameters<Generate>[0]) => {
  const messages = forOpenRouter(input.messages);
  return messages === input.messages ? input : { ...input, messages };
};

/**
 * Any model on OpenRouter. A conversation that used the direct route can continue on another
 * model too (a model switch, a tier, a judge reading history), so every OpenRouter call strips.
 */
export class StrippedOpenRouter implements ModelAdapter {
  constructor(
    readonly model: string,
    private inner: ModelAdapter,
  ) {}
  generate(input: Parameters<Generate>[0]) {
    return this.inner.generate(openRouterInput(input));
  }
}

/** One provider in a model's chain. Direct steps carry their provider's cooldown. */
export type ChainStep = {
  route: ModelRoute;
  adapter: ModelAdapter;
  /** The slug that serves on this step (a Gemini stand-in differs from the requested one). */
  servedModel: string;
  cooldown?: DirectCooldown;
};

/**
 * A model's providers in order (Anthropic direct, Gemini direct, OpenRouter), each tried once.
 * Only a failure before any model output (a ModelError with providerFault) moves to the next
 * step, and never once the caller has aborted, so no output is ever repeated. Progress can be:
 * a direct adapter reports progress on received wire bytes (pings included) before any output,
 * so a caller may see progress from a failed direct attempt and then from the next step.
 */
export class FallbackAdapter implements ModelAdapter {
  readonly routes: ModelRoute[];
  constructor(
    readonly model: string,
    private steps: ChainStep[],
    private onFallback?: (notice: FallbackNotice) => void,
  ) {
    this.routes = steps.map((s) => s.route);
  }
  async generate(input: Parameters<Generate>[0]): Promise<Generation> {
    // The first step that failed or was skipped names the fallback, as before Gemini.
    let first:
      { route: ModelRoute; fault: ProviderFault; cooling: boolean } | undefined;
    const tried: ModelRoute[] = [];
    for (const [index, step] of this.steps.entries()) {
      const next = this.steps[index + 1];
      // Keyed by the model that serves the step: every stand-in shares one Gemini model and
      // its limits, so one fault cools them all. On the other steps it is the requested slug.
      const cooling = next && step.cooldown?.active(step.servedModel);
      if (cooling) {
        first ??= { route: step.route, fault: cooling, cooling: true };
        tried.push(step.route);
        continue;
      }
      let generation: Generation;
      try {
        generation = await step.adapter.generate(
          step.route === "openrouter" ? openRouterInput(input) : input,
        );
      } catch (error) {
        const fault = providerFault(error);
        if (!fault || !next || input.signal.aborted) throw error;
        const { diagnostics } = error as ModelError;
        const cooldownS =
          step.cooldown?.remember(
            step.servedModel,
            fault,
            diagnostics.retryAfterSeconds,
            diagnostics.errorCode,
          ) ?? 0;
        // Structural fields only: no content, no key, no provider text. errorType and
        // errorCode are the API's enum values, already filtered by the adapter.
        opsLog("model.provider_fallback", "warn", {
          model: this.model,
          reason: fault,
          cooldownS,
          httpStatus: diagnostics.httpStatus,
          errorType: diagnostics.errorType,
          errorCode: diagnostics.errorCode,
          from: step.route,
          to: next.route,
        });
        try {
          this.onFallback?.({
            model: this.model,
            reason: fault,
            cooldownS,
            httpStatus: diagnostics.httpStatus,
            from: step.route,
            fromModel: step.servedModel,
            to: next.route,
            toModel: next.servedModel,
          });
        } catch {
          // A failing notice never changes the call.
        }
        first ??= { route: step.route, fault, cooling: false };
        tried.push(step.route);
        continue;
      }
      if (!first) return generation;
      return {
        ...generation,
        usage: {
          ...generation.usage,
          fallback_from: first.route,
          fallback_reason: first.fault,
          ...(first.cooling ? { fallback_cooldown: true } : {}),
          ...(tried.length > 1 ? { fallback_chain: tried } : {}),
        },
      };
    }
    // Unreachable: the last step is never skipped and its failure is thrown above.
    throw new Error("Model chain has no steps");
  }
}

/**
 * Whether earlier steps of the current turn keep their reasoning (src/context.ts). Anthropic
 * models keep it so each call extends the cached prefix (journal 108). Gemini validates the
 * thought signatures of every function-call step of the current turn, so a model that Gemini
 * direct may serve keeps it too. A model that only ever goes to OpenRouter is unchanged.
 */
export function keepsTurnReasoning(adapter: ModelAdapter) {
  return (
    (adapter.model ?? "").startsWith("anthropic/") ||
    adapter instanceof GeminiDirect ||
    (adapter instanceof FallbackAdapter &&
      adapter.routes.includes(GEMINI_ROUTE))
  );
}

export type ModelRouterOptions = {
  /** Where the fixed order Anthropic direct, Gemini direct, OpenRouter starts. */
  provider: "openrouter" | "anthropic" | "gemini";
  openRouterKey: string;
  anthropicKey: string;
  /** ANTHROPIC_WORKSPACE_ID: sent as anthropic-workspace-id when set (unscoped keys). */
  anthropicWorkspaceId?: string;
  geminiKey?: string;
  /** The effective provider price ceilings (resolvePriceCeilings). */
  ceilings: { input: number; output: number };
  policy?: ModelPolicy;
  cooldown?: DirectCooldown;
  geminiCooldown?: DirectCooldown;
  /** Called once for each direct failure that falls back (not for calls skipped in a cooldown). */
  onFallback?: (notice: FallbackNotice) => void;
  /** Test seams; production builds the real adapters. */
  openRouter?: (model: string) => ModelAdapter;
  anthropic?: (model: string, route: AnthropicRoute) => ModelAdapter;
  gemini?: (model: string, route: GeminiRoute) => ModelAdapter;
};

/**
 * Chooses each model's providers. A model goes, in order, to Anthropic direct (Anthropic models
 * mapped in the policy, MODEL_PROVIDER anthropic and the key set), Gemini direct (a mapped
 * google/ model or a slug with a Gemini stand-in, MODEL_PROVIDER anthropic or gemini and the key
 * set) and OpenRouter, each direct step only while its list price fits the ceilings that
 * OpenRouter's max_price enforces. A provider whose policy section says "fallback": false ends
 * the chain. With no direct step it is the OpenRouter adapter, with direct-route reasoning
 * stripped. `model` stays the OpenRouter ID, so journals and settings see no difference.
 */
export class ModelRouter {
  private policy: ModelPolicy;
  constructor(private options: ModelRouterOptions) {
    this.policy = options.policy ?? readModelPolicy();
  }
  private fits(prices: { input: number; output: number }) {
    const { ceilings } = this.options;
    return prices.input <= ceilings.input && prices.output <= ceilings.output;
  }
  private direct(model: string) {
    const o = this.options;
    if (o.provider !== "anthropic" || !o.anthropicKey) return undefined;
    const route = resolveAnthropicModel(model, this.policy);
    return route && this.fits(route.prices) ? route : undefined;
  }
  /** The Gemini step for a model, unless an Anthropic step with fallback off ends the chain first. */
  private gemini(model: string) {
    const o = this.options;
    if (o.provider === "openrouter" || !o.geminiKey) return undefined;
    if (this.direct(model)?.fallback === false) return undefined;
    const route = resolveGeminiModel(model, this.policy);
    return route && this.fits(route.prices) ? route : undefined;
  }
  route(model: string): ModelRoute {
    return this.direct(model)
      ? "anthropic-direct"
      : this.gemini(model)
        ? GEMINI_ROUTE
        : "openrouter";
  }
  /** The direct Anthropic mapping a model is called through, or undefined if it goes elsewhere. */
  anthropicRoute(model: string): AnthropicRoute | undefined {
    return this.direct(model);
  }
  /**
   * The Gemini mapping a Pi coding job's model is called through: only when Gemini is the
   * first direct step for it, since a Pi job never moves between providers (journal 241).
   */
  geminiRoute(model: string): GeminiRoute | undefined {
    return this.direct(model) ? undefined : this.gemini(model);
  }
  private openRouter(model: string) {
    const o = this.options;
    return o.openRouter
      ? o.openRouter(model)
      : new OpenRouter(
          o.openRouterKey,
          model,
          o.ceilings.input,
          o.ceilings.output,
        );
  }
  modelFor(model: string): ModelAdapter {
    const o = this.options;
    const steps: ChainStep[] = [];
    const anthropic = this.direct(model);
    if (anthropic)
      steps.push({
        route: "anthropic-direct",
        servedModel: model,
        cooldown: o.cooldown ?? sharedCooldown,
        adapter: o.anthropic
          ? o.anthropic(model, anthropic)
          : new AnthropicDirect(o.anthropicKey, {
              model,
              nativeModel: anthropic.nativeModel,
              prices: anthropic.prices,
              workspaceId: o.anthropicWorkspaceId ?? "",
            }),
      });
    const gemini = this.gemini(model);
    if (gemini)
      steps.push({
        route: GEMINI_ROUTE,
        servedModel: gemini.servedModel,
        cooldown: o.geminiCooldown ?? sharedGeminiCooldown,
        adapter: o.gemini
          ? o.gemini(model, gemini)
          : new GeminiDirect(o.geminiKey!, {
              model,
              servedModel: gemini.servedModel,
              nativeModel: gemini.nativeModel,
              prices: gemini.prices,
            }),
      });
    if (!steps.length)
      return new StrippedOpenRouter(model, this.openRouter(model));
    const lastFallback = (gemini ?? anthropic)!.fallback;
    // OpenRouter serves the slug the policy names, never the stand-in.
    if (lastFallback && o.openRouterKey)
      steps.push({
        route: "openrouter",
        servedModel: model,
        adapter: this.openRouter(model),
      });
    if (steps.length === 1) return steps[0]!.adapter;
    return new FallbackAdapter(model, steps, o.onFallback);
  }
}
