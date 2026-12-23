import {
  anthropicMessagesApi,
  googleGenerativeAIApi,
} from "@earendil-works/pi-ai/compat";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore, type Model } from "@earendil-works/pi-ai";
import type { ModelConfig } from "./types.js";

/** Names the request's purpose (agent turn, compaction summary or cache warming) for the host's call record. */
export const purposeHeader = "x-runtime-purpose";

export type ModelFactory = () => Promise<{
  runtime: ModelRuntime;
  model: Model<any>;
  reasoning?: ModelConfig["reasoning"];
  retry?: ModelConfig["retry"];
  setRequestPurpose?: (purpose: "agent" | "compaction") => void;
}>;

/**
 * The two protocols a job's model may speak. `catalogue` is the provider Pi lists the model
 * under and `client` Pi's own client for it. Google's client takes the API version as part
 * of its base URL (Pi's catalogue entry ends in /v1beta) where Anthropic's appends
 * /v1/messages itself, so a gateway origin gets `path` added.
 */
const families = {
  anthropic: {
    catalogue: "anthropic",
    api: "anthropic-messages",
    client: anthropicMessagesApi,
    path: "",
  },
  google: {
    catalogue: "google",
    api: "google-generative-ai",
    client: googleGenerativeAIApi,
    path: "/v1beta",
  },
} as const;
type Family = keyof typeof families;

/**
 * Pi's own client for a model in its catalogue, pointed at a gateway. Pi builds, streams and
 * replays every request exactly as it would against the provider; only the address, the key
 * (a gateway capability, never a provider key inside the box) and the purpose header differ.
 */
function catalogueModel(config: ModelConfig, family?: Family): ModelFactory {
  return async () => {
    let requestPurpose: "agent" | "compaction" = "agent";
    const runtime = await ModelRuntime.create({
      credentials: new InMemoryCredentialStore(),
      modelsPath: null,
      refreshOnCreate: false,
      allowModelNetwork: false,
    });
    const listed = (candidate: Family) => {
      const entry = runtime.getModel(
        families[candidate].catalogue,
        config.model,
      );
      return entry?.api === families[candidate].api ? entry : undefined;
    };
    // Model ids are the providers' own, so at most one catalogue lists a given id.
    const found = (
      family ? [family] : (Object.keys(families) as Family[])
    ).find(listed);
    if (!found)
      throw new Error(
        family === "anthropic"
          ? `Pi's catalogue has no Anthropic model ${config.model}`
          : `Pi's catalogue has no Anthropic or Google model ${config.model}`,
      );
    const known = listed(found)!;
    const { api, client, path } = families[found];
    const provider = "runtime";
    runtime.registerProvider(provider, {
      api,
      baseUrl: config.baseUrl ? `${config.baseUrl}${path}` : known.baseUrl,
      models: [
        {
          id: known.id,
          name: known.name,
          input: known.input,
          reasoning: known.reasoning,
          thinkingLevelMap: known.thinkingLevelMap,
          promptCache: known.promptCache,
          inputLimits: known.inputLimits,
          cost: known.cost,
          contextWindow: config.contextWindow ?? known.contextWindow,
          maxTokens:
            found === "google"
              ? // Google refuses a request for more output than the model has (65,536 for
                // Gemini 4 Neon), so a job's larger allowance stops at the model's limit.
                Math.min(config.maxTokens ?? known.maxTokens, known.maxTokens)
              : (config.maxTokens ?? known.maxTokens),
          compat: known.compat,
        },
      ],
      streamSimple: (model, context, options) =>
        client().streamSimple(model as never, context, {
          ...options,
          headers: {
            ...options?.headers,
            // Pi's cache warmer is the one caller that asks for a single output token
            // (pi-ai 1.11.0, cache-warming.js `getCacheWarmingRequestOptions`, which
            // pi-coding-agent's core/cache-warmer.js `refresh` sends): agent turns and, since
            // Pi 1.4.0, compaction use the model's output limit (journals 192 and 203). It
            // warms only models whose catalogue entry has a prompt-cache lifetime, which the
            // Google entries do not.
            [purposeHeader]:
              options?.maxTokens === 1 ? "cache_warm" : requestPurpose,
            // Caller-chosen headers, such as the candidate a review round is about.
            ...config.headers?.(),
          },
        }),
    });
    if (config.apiKey) await runtime.setRuntimeApiKey(provider, config.apiKey);
    return {
      runtime,
      model: runtime.getModel(provider, known.id)!,
      reasoning: config.reasoning ?? "high",
      ...(config.retry ? { retry: config.retry } : {}),
      setRequestPurpose: (purpose) => {
        requestPurpose = purpose;
      },
    };
  };
}

/** Pi's Anthropic Messages client for a Claude model in its catalogue. */
export function anthropicModel(config: ModelConfig): ModelFactory {
  return catalogueModel(config, "anthropic");
}

/**
 * Pi's own client for whichever provider's catalogue lists the model: the Anthropic Messages
 * client for a Claude id, the Google Generative AI client for a Gemini id (journal 241).
 */
export function nativeModel(config: ModelConfig): ModelFactory {
  return catalogueModel(config);
}
