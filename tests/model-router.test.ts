import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ModelError,
  OpenRouter,
  type Generation,
  type ModelAdapter,
  type ModelMessage,
} from "../src/model.js";
import {
  FallbackAlerts,
  type FallbackNotice,
  DirectCooldown,
  FallbackAdapter,
  ModelRouter,
  StrippedOpenRouter,
  keepsTurnReasoning,
  type ModelRouterOptions,
} from "../src/model-router.js";
import { AnthropicDirect } from "../src/anthropic.js";
import {
  readModelPolicy,
  type GeminiRoute,
  type ModelPolicy,
} from "../src/model-policy.js";
import { GeminiDirect } from "../src/gemini.js";
import { setOpsSink } from "../src/ops-log.js";

const OPUS = "anthropic/claude-opus-5.5";
const policy = (fallback = true): ModelPolicy => ({
  schemaVersion: 1,
  main: OPUS,
  providers: {
    anthropic: {
      fallback,
      models: {
        [OPUS]: {
          id: "claude-opus-5-5",
          input: 4,
          output: 20,
          cacheRead: 0.2,
          cacheWrite: 5,
        },
      },
    },
  },
});

type Call = { route: string; messages: ModelMessage[] };
function fake(
  route: string,
  calls: Call[],
  model: string,
  fail?: () => unknown,
): ModelAdapter {
  return {
    model,
    async generate(input) {
      calls.push({ route, messages: input.messages });
      if (fail) throw fail();
      return {
        message: { role: "assistant", content: route },
        provider: route,
        model,
        usage: {
          cost: 0.01,
          ...(route === "direct" ? { route: "anthropic-direct" } : {}),
          ...(route === "gemini" ? { route: "gemini-direct" } : {}),
        },
      } satisfies Generation;
    },
  };
}

function router(
  options: Partial<ModelRouterOptions> & { fail?: () => unknown } = {},
) {
  const calls: Call[] = [];
  const { fail, ...rest } = options;
  const r = new ModelRouter({
    provider: "anthropic",
    openRouterKey: "or-test",
    anthropicKey: "an-test",
    ceilings: { input: 4, output: 20 },
    policy: policy(),
    cooldown: new DirectCooldown(),
    openRouter: (model) => fake("openrouter", calls, model),
    anthropic: (model) => fake("direct", calls, model, fail),
    ...rest,
  });
  return { r, calls };
}

const input = (
  messages: ModelMessage[] = [{ role: "user", content: "hi" }],
) => ({
  messages,
  tools: [],
  reasoning: "medium" as const,
  signal: new AbortController().signal,
});
const fault =
  (
    providerFault: string,
    retryAfterSeconds?: number,
    extra: Record<string, unknown> = {},
  ) =>
  () =>
    new ModelError("Model request failed (HTTP 401).", false, {
      httpStatus: 401,
      providerFault,
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      ...extra,
    });

function captureOps() {
  const lines: Record<string, unknown>[] = [];
  const previous = setOpsSink((line) => lines.push(JSON.parse(line)));
  return { lines, restore: () => setOpsSink(previous) };
}

test("direct only with the anthropic setting, a key, a mapped model and a price within the ceilings", () => {
  const cases: [Partial<ModelRouterOptions>, string, string][] = [
    [{}, OPUS, "anthropic-direct"],
    [{ provider: "openrouter" }, OPUS, "openrouter"],
    [{ anthropicKey: "" }, OPUS, "openrouter"],
    [{}, "anthropic/claude-sonnet-5.5", "openrouter"],
    [{}, "google/gemini-3.8-flash", "openrouter"],
    [{ ceilings: { input: 3, output: 20 } }, OPUS, "openrouter"],
    [{ ceilings: { input: 4, output: 19 } }, OPUS, "openrouter"],
    [{ policy: { schemaVersion: 1, main: OPUS } }, OPUS, "openrouter"],
  ];
  for (const [options, model, expected] of cases)
    assert.equal(
      router(options).r.route(model),
      expected,
      JSON.stringify(options),
    );
});

test("the OpenRouter route wraps the plain adapter, and every adapter keeps the OpenRouter model ID", async () => {
  const real = new ModelRouter({
    provider: "openrouter",
    openRouterKey: "or-test",
    anthropicKey: "",
    ceilings: { input: 4, output: 20 },
    policy: policy(),
  });
  const flash = real.modelFor("google/gemini-3.8-flash");
  assert.ok(flash instanceof StrippedOpenRouter);
  assert.ok((flash as any).inner instanceof OpenRouter);
  assert.equal(flash.model, "google/gemini-3.8-flash");
  assert.equal(real.modelFor(OPUS).model, OPUS);
  const direct = new ModelRouter({
    provider: "anthropic",
    openRouterKey: "or-test",
    anthropicKey: "an-test",
    ceilings: { input: 4, output: 20 },
    policy: policy(false),
  }).modelFor(OPUS);
  assert.ok(direct instanceof AnthropicDirect);
  assert.equal(direct.model, OPUS);
  const { r, calls } = router();
  const adapter = r.modelFor(OPUS);
  assert.ok(adapter instanceof FallbackAdapter);
  assert.equal(adapter.model, OPUS);
  assert.equal((await adapter.generate(input())).message.content, "direct");
  assert.deepEqual(
    calls.map((c) => c.route),
    ["direct"],
  );
});

test("each provider fault falls back once on OpenRouter, marked and logged structurally", async () => {
  for (const kind of [
    "auth",
    "permission",
    "billing",
    "rate_limit",
    "unavailable",
    "not_found",
    "rejected",
  ]) {
    const ops = captureOps();
    try {
      const { r, calls } = router({ fail: fault(kind) });
      const result = await r.modelFor(OPUS).generate(input());
      assert.deepEqual(
        calls.map((c) => c.route),
        ["direct", "openrouter"],
        kind,
      );
      assert.equal(result.message.content, "openrouter");
      assert.equal(result.usage?.fallback_from, "anthropic-direct");
      assert.equal(result.usage?.fallback_reason, kind);
      assert.equal(result.usage?.cost, 0.01);
      const line = ops.lines.find(
        (l) => l.event === "model.provider_fallback",
      )!;
      assert.equal(line.model, OPUS);
      assert.equal(line.reason, kind);
      assert.equal(line.dropped, undefined);
      assert.ok(!JSON.stringify(ops.lines).includes("an-test"));
    } finally {
      ops.restore();
    }
  }
});

test("other failures, refusals, aborts, fallback off and a missing OpenRouter key surface the direct error", async () => {
  const plain = () => new ModelError("Invalid model tool calls");
  // A refusal never falls back: it is the model's answer, not a provider fault.
  const refusal = () =>
    new ModelError("The model declined this request.", false, {
      route: "anthropic-direct",
      failureCode: "refusal",
      finishReason: "content_filter",
    });
  for (const [options, failure] of [
    [{}, plain],
    [{}, refusal],
    [{ policy: policy(false) }, fault("auth")],
    [{ openRouterKey: "" }, fault("auth")],
  ] as [Partial<ModelRouterOptions>, () => unknown][]) {
    const { r, calls } = router({ ...options, fail: failure });
    await assert.rejects(r.modelFor(OPUS).generate(input()), ModelError);
    assert.deepEqual(
      calls.map((c) => c.route),
      ["direct"],
    );
  }
  const aborted = new AbortController();
  const { r, calls } = router({
    fail: () => (aborted.abort(), fault("unavailable")()),
  });
  await assert.rejects(
    r.modelFor(OPUS).generate({ ...input(), signal: aborted.signal }),
    ModelError,
  );
  assert.deepEqual(
    calls.map((c) => c.route),
    ["direct"],
  );
});

test("cooldowns skip the direct pathway for a bounded time; an outage falls back one call at a time", async () => {
  let now = 0;
  const cooldown = new DirectCooldown(() => now);
  const ops = captureOps();
  try {
    const { r, calls } = router({ cooldown, fail: fault("billing") });
    const adapter = r.modelFor(OPUS);
    await adapter.generate(input());
    const skipped = await adapter.generate(input());
    assert.equal(skipped.usage?.fallback_cooldown, true);
    assert.equal(skipped.usage?.fallback_reason, "billing");
    // A new adapter shares the same cooldown.
    await r.modelFor(OPUS).generate(input());
    assert.deepEqual(
      calls.map((c) => c.route),
      ["direct", "openrouter", "openrouter", "openrouter"],
    );
    assert.equal(
      ops.lines.find((l) => l.event === "model.provider_fallback")?.cooldownS,
      600,
    );
    now = 600_000;
    calls.length = 0;
    await adapter.generate(input());
    assert.deepEqual(
      calls.map((c) => c.route),
      ["direct", "openrouter"],
    );
  } finally {
    ops.restore();
  }
  assert.equal(DirectCooldown.seconds("rate_limit"), 30);
  assert.equal(DirectCooldown.seconds("rate_limit", 1), 5);
  assert.equal(DirectCooldown.seconds("rate_limit", 45), 45);
  assert.equal(DirectCooldown.seconds("rate_limit", 3600), 120);
  assert.equal(DirectCooldown.seconds("unavailable"), 0);
  assert.equal(DirectCooldown.seconds("auth"), 600);
  // An ordinary rejected request falls back that call only; beta enrollment fails every call.
  assert.equal(DirectCooldown.seconds("rejected"), 0);
  assert.equal(
    DirectCooldown.seconds("rejected", undefined, "invalid_request_error"),
    0,
  );
  assert.equal(
    DirectCooldown.seconds(
      "rejected",
      undefined,
      "organization_not_enrolled_in_beta",
    ),
    600,
  );
  assert.equal(DirectCooldown.seconds("permission"), 600);
  // A rate limit expires after its bounded hint.
  now = 0;
  const limited = new DirectCooldown(() => now);
  limited.remember(OPUS, "rate_limit", 10);
  assert.equal(limited.active(OPUS), "rate_limit");
  // Anthropic limits each model separately: Opus's limit leaves Haiku direct (journal 164).
  assert.equal(limited.active("anthropic/other"), undefined);
  now = 10_000;
  assert.equal(limited.active(OPUS), undefined);
  // An unknown model cools only that model; an outage never cools.
  limited.remember(OPUS, "not_found");
  limited.remember(OPUS, "unavailable");
  assert.equal(limited.active(OPUS), "not_found");
  assert.equal(limited.active("anthropic/other"), undefined);
  // A permission refusal (403) is per model too; a bad key (401) cools every model.
  now = 0;
  const scoped = new DirectCooldown(() => now);
  assert.equal(scoped.remember(OPUS, "permission"), 600);
  assert.equal(scoped.active(OPUS), "permission");
  assert.equal(scoped.active("anthropic/other"), undefined);
  now = 600_000;
  assert.equal(scoped.active(OPUS), undefined);
  scoped.remember(OPUS, "auth");
  assert.equal(scoped.active("anthropic/other"), "auth");
  // Without OpenRouter to fall back to, a cooldown does not stop the direct call.
  const { r, calls } = router({ cooldown: limited, openRouterKey: "" });
  await r.modelFor(OPUS).generate(input());
  assert.deepEqual(
    calls.map((c) => c.route),
    ["direct"],
  );
});

test("direct-produced reasoning never reaches OpenRouter; OpenRouter's own reasoning is kept", async () => {
  const native = {
    type: "anthropic.thinking",
    format: "anthropic-direct-v1",
    block: { type: "thinking", thinking: "x", signature: "s" },
  };
  const routed = { type: "reasoning.encrypted", data: "y" };
  const messages: ModelMessage[] = [
    { role: "user", content: "hi" },
    { role: "assistant", content: "a", reasoning_details: [native, routed] },
    { role: "assistant", content: "b", reasoning_details: [native] },
    { role: "user", content: "again" },
  ];
  const sent = (calls: Call[], route: string) =>
    calls.find((c) => c.route === route)!.messages;
  const expected: ModelMessage[] = [
    messages[0]!,
    { role: "assistant", content: "a", reasoning_details: [routed] },
    { role: "assistant", content: "b" },
    messages[3]!,
  ];
  // The fallback path.
  const fallback = router({ fail: fault("unavailable") });
  await fallback.r.modelFor(OPUS).generate(input(messages));
  assert.deepEqual(sent(fallback.calls, "direct"), messages);
  assert.deepEqual(sent(fallback.calls, "openrouter"), expected);
  // The setting flipped back to openrouter mid-conversation.
  const flipped = router({ provider: "openrouter" });
  await flipped.r.modelFor(OPUS).generate(input(messages));
  assert.deepEqual(sent(flipped.calls, "openrouter"), expected);
  // Nothing to strip: the same message objects go through.
  const clean = router({ provider: "openrouter" });
  const plainMessages: ModelMessage[] = [
    { role: "assistant", content: "a", reasoning_details: [routed] },
  ];
  await clean.r.modelFor(OPUS).generate(input(plainMessages));
  assert.equal(sent(clean.calls, "openrouter")[0], plainMessages[0]);
});

test("a rejected request falls back without a cooldown; beta enrollment cools every model, visibly", async () => {
  let now = 0;
  const cooldown = new DirectCooldown(() => now);
  const ops = captureOps();
  try {
    const rejected = router({
      cooldown,
      fail: fault("rejected", undefined, {
        httpStatus: 400,
        errorType: "invalid_request_error",
      }),
    });
    await rejected.r.modelFor(OPUS).generate(input());
    await rejected.r.modelFor(OPUS).generate(input());
    assert.deepEqual(
      rejected.calls.map((c) => c.route),
      ["direct", "openrouter", "direct", "openrouter"],
    );
    const line = ops.lines.find((l) => l.event === "model.provider_fallback")!;
    assert.equal(line.reason, "rejected");
    assert.equal(line.cooldownS, 0);
    assert.equal(line.httpStatus, 400);
    assert.equal(line.errorType, "invalid_request_error");
    assert.equal(line.dropped, undefined);
    ops.lines.length = 0;
    const enrolled = router({
      cooldown,
      fail: fault("rejected", undefined, {
        httpStatus: 400,
        errorType: "invalid_request_error",
        errorCode: "organization_not_enrolled_in_beta",
      }),
    });
    await enrolled.r.modelFor(OPUS).generate(input());
    const skipped = await enrolled.r.modelFor(OPUS).generate(input());
    assert.equal(skipped.usage?.fallback_cooldown, true);
    assert.equal(skipped.usage?.fallback_reason, "rejected");
    assert.equal(cooldown.active("anthropic/other"), "rejected");
    assert.deepEqual(
      enrolled.calls.map((c) => c.route),
      ["direct", "openrouter", "openrouter"],
    );
    const [warn] = ops.lines.filter(
      (l) => l.event === "model.provider_fallback",
    );
    assert.equal(warn!.cooldownS, 600);
    assert.equal(warn!.errorCode, "organization_not_enrolled_in_beta");
    assert.equal(warn!.dropped, undefined);
  } finally {
    ops.restore();
  }
});

test("every OpenRouter call strips direct reasoning, any vendor, and is unchanged without it", async () => {
  const native = {
    type: "anthropic.thinking",
    format: "anthropic-direct-v1",
    block: { type: "thinking", thinking: "x", signature: "s" },
  };
  const routed = { type: "reasoning.encrypted", data: "y" };
  const history: ModelMessage[] = [
    { role: "user", content: "hi" },
    { role: "assistant", content: "a", reasoning_details: [native, routed] },
    { role: "user", content: "again" },
  ];
  for (const slug of [
    "google/gemini-3.8-flash",
    "openai/gpt-6.1-sol",
    "deepseek/deepseek-v4",
  ]) {
    const { r, calls } = router();
    assert.equal(r.route(slug), "openrouter");
    await r.modelFor(slug).generate(input(history));
    assert.deepEqual(calls[0]!.messages[1], {
      role: "assistant",
      content: "a",
      reasoning_details: [routed],
    });
    assert.equal(calls[0]!.messages[0], history[0]);
  }
  // Nothing to strip: the same input, array and message objects reach the adapter.
  const seen: unknown[] = [];
  const inner: ModelAdapter = {
    model: "google/gemini-3.8-flash",
    async generate(i) {
      seen.push(i);
      return { message: { role: "assistant", content: "ok" } };
    },
  };
  const clean: ModelMessage[] = [
    { role: "user", content: "hi" },
    { role: "assistant", content: "a", reasoning_details: [routed] },
  ];
  const request = input(clean);
  await new StrippedOpenRouter(inner.model!, inner).generate(request);
  assert.equal(seen[0], request);
  assert.equal((seen[0] as typeof request).messages, clean);
});

test("with the bundled policy and a key, every Claude model Chief uses goes direct; the rest stay on OpenRouter", () => {
  const bundled = readModelPolicy();
  const { r } = router({ policy: bundled });
  for (const slug of [
    bundled.main!,
    bundled.judge!,
    ...Object.values(bundled.agents!.tiers),
    "anthropic/claude-opus-5.5",
    "anthropic/claude-sonnet-5.5",
    "anthropic/claude-haiku-5.5",
  ])
    assert.equal(r.route(slug), "anthropic-direct", slug);
  // Jev, embeddings and other vendors stay on OpenRouter (journal 164).
  for (const slug of [
    "typesafe/jev-1.13-20260917",
    "openai/text-embedding-3-small",
    "google/gemini-3.8-flash",
    "anthropic/claude-sonnet-5",
  ])
    assert.equal(r.route(slug), "openrouter", slug);
  // Each direct model builds a real adapter: the adapter accepts every mapped native model.
  for (const [slug, mapped] of Object.entries(
    bundled.providers!.anthropic!.models,
  ))
    assert.doesNotThrow(
      () =>
        new AnthropicDirect("k", {
          model: slug,
          nativeModel: mapped.id,
          prices: mapped,
        }),
      slug,
    );
});

test("every direct failure that falls back is reported, and a failing report never changes the call", async () => {
  let now = 0;
  const cooldown = new DirectCooldown(() => now);
  const notices: FallbackNotice[] = [];
  const ops = captureOps();
  try {
    const { r, calls } = router({
      cooldown,
      fail: fault("billing"),
      onFallback: (n) => notices.push(n),
    });
    const model = r.modelFor(OPUS);
    await model.generate(input());
    // In the cooldown the call goes straight to OpenRouter: no second notice.
    await model.generate(input());
    assert.deepEqual(
      calls.map((c) => c.route),
      ["direct", "openrouter", "openrouter"],
    );
    assert.deepEqual(notices, [
      {
        model: OPUS,
        reason: "billing",
        cooldownS: 600,
        httpStatus: 401,
        from: "anthropic-direct",
        fromModel: OPUS,
        to: "openrouter",
        toModel: OPUS,
      },
    ]);
    // A success reports nothing.
    const ok = router({ onFallback: (n) => notices.push(n) });
    await ok.r.modelFor(OPUS).generate(input());
    assert.equal(notices.length, 1);
    // A notifier that throws: the fallback answer still arrives.
    const throwing = router({
      cooldown: new DirectCooldown(() => now),
      fail: fault("unavailable"),
      onFallback: () => {
        throw new Error("telegram down");
      },
    });
    const result = await throwing.r.modelFor(OPUS).generate(input());
    assert.equal(result.usage?.fallback_from, "anthropic-direct");
  } finally {
    ops.restore();
  }
});

test("the owner is told about a fallback at most once an hour per fault, with what was held back", async () => {
  let now = 0;
  const sent: string[] = [];
  const alerts = new FallbackAlerts(() => now);
  alerts.send = async (text) => {
    sent.push(text);
  };
  const billing: FallbackNotice = {
    model: OPUS,
    reason: "billing",
    cooldownS: 600,
    httpStatus: 402,
    from: "anthropic-direct",
    fromModel: OPUS,
    to: "openrouter",
    toModel: OPUS,
  };
  alerts.notice(billing);
  alerts.notice(billing);
  alerts.notice({
    ...billing,
    reason: "unavailable",
    cooldownS: 0,
    httpStatus: 529,
  });
  now = 3_600_000 - 1;
  alerts.notice(billing);
  assert.equal(sent.length, 2);
  assert.match(
    sent[0]!,
    /a billing or credit limit was reached \(HTTP 402\), model anthropic\/claude-opus-5\.5/,
  );
  assert.match(sent[0]!, /retrying it through OpenRouter/);
  assert.match(
    sent[0]!,
    /For the next 10 min this model's calls go straight to OpenRouter/,
  );
  assert.match(sent[0]!, /"fallback": false in config\/model-policy\.json/);
  assert.match(sent[1]!, /Anthropic was unavailable \(HTTP 529\)/);
  assert.match(sent[1]!, /next call tries Claude directly again/);
  now = 3_600_000;
  alerts.notice(billing);
  assert.equal(sent.length, 3);
  assert.match(
    sent[2]!,
    /2 more direct attempts for this model failed the same way in the hour before/,
  );
  // Another model's rate limit is told even while this one's is held back.
  alerts.notice({ ...billing, reason: "rate_limit", httpStatus: 429 });
  alerts.notice({
    ...billing,
    reason: "rate_limit",
    httpStatus: 429,
    model: "anthropic/claude-haiku-5.5",
    fromModel: "anthropic/claude-haiku-5.5",
  });
  assert.equal(sent.length, 5);
  assert.match(sent[4]!, /model anthropic\/claude-haiku-5\.5/);
  // A failing send is swallowed.
  alerts.send = async () => {
    throw new Error("telegram down");
  };
  alerts.notice({ ...billing, reason: "auth" });
});

const NEON = "google/gemini-4-neon";
const withGemini = (
  o: {
    anthropicFallback?: boolean;
    geminiFallback?: boolean;
    neon?: { input: number; output: number };
  } = {},
): ModelPolicy => {
  const base = policy(o.anthropicFallback ?? true);
  return {
    ...base,
    providers: {
      ...base.providers,
      gemini: {
        fallback: o.geminiFallback ?? true,
        models: {
          [NEON]: {
            id: "gemini-4-neon",
            input: 3,
            output: 15,
            cacheRead: 0.15,
            ...o.neon,
          },
        },
        standIns: { [OPUS]: NEON },
      },
    },
  };
};

function chain(
  options: Partial<ModelRouterOptions> & {
    anthropicFail?: () => unknown;
    geminiFail?: () => unknown;
  } = {},
) {
  const calls: Call[] = [];
  const built: { model: string; route: GeminiRoute }[] = [];
  const { anthropicFail, geminiFail, ...rest } = options;
  const r = new ModelRouter({
    provider: "anthropic",
    openRouterKey: "or-test",
    anthropicKey: "an-test",
    geminiKey: "gm-test",
    ceilings: { input: 4, output: 20 },
    policy: withGemini(),
    cooldown: new DirectCooldown(),
    geminiCooldown: new DirectCooldown(),
    openRouter: (model) => fake("openrouter", calls, model),
    anthropic: (model) => fake("direct", calls, model, anthropicFail),
    gemini: (model, route) => {
      built.push({ model, route });
      return fake("gemini", calls, route.servedModel, geminiFail);
    },
    ...rest,
  });
  return { r, calls, built };
}
const routes = (calls: Call[]) => calls.map((c) => c.route);

test("Gemini direct sits between Anthropic direct and OpenRouter, only with its key, a mapping or stand-in and a price within the ceilings", () => {
  const cases: [Partial<ModelRouterOptions>, string, string][] = [
    [{}, OPUS, "anthropic-direct"],
    [{ anthropicKey: "" }, OPUS, "gemini-direct"],
    [{ provider: "gemini" }, OPUS, "gemini-direct"],
    [{ provider: "openrouter" }, OPUS, "openrouter"],
    [{ provider: "openrouter" }, NEON, "openrouter"],
    [{ anthropicKey: "", geminiKey: "" }, OPUS, "openrouter"],
    [{}, NEON, "gemini-direct"],
    [{ geminiKey: "" }, NEON, "openrouter"],
    // No mapping and no stand-in: never Gemini (the second judge's family stays on OpenRouter).
    [{}, "openai/gpt-6.1-sol", "openrouter"],
    [{ anthropicKey: "" }, "anthropic/claude-sonnet-5.5", "openrouter"],
    [
      {
        anthropicKey: "",
        policy: withGemini({ neon: { input: 5, output: 15 } }),
      },
      OPUS,
      "openrouter",
    ],
    [
      { policy: withGemini({ neon: { input: 3, output: 25 } }) },
      NEON,
      "openrouter",
    ],
  ];
  for (const [options, model, expected] of cases)
    assert.equal(
      chain(options).r.route(model),
      expected,
      `${model} ${JSON.stringify(options)}`,
    );
  // The Pi coding relay asks for a model's Anthropic route first.
  assert.equal(chain({ anthropicKey: "" }).r.anthropicRoute(OPUS), undefined);
  assert.equal(chain().r.anthropicRoute(OPUS)?.nativeModel, "claude-opus-5-5");
});

test("a Pi coding model's Gemini route exists only when Gemini is its first direct step (journal 241)", () => {
  // Anthropic serves the Claude slug: a Pi job never moves on to Gemini.
  assert.equal(chain().r.geminiRoute(OPUS), undefined);
  // No Anthropic key, or MODEL_PROVIDER gemini: the slug's stand-in serves it.
  for (const options of [
    { anthropicKey: "" },
    { provider: "gemini" as const },
  ]) {
    const route = chain(options).r.geminiRoute(OPUS);
    assert.equal(route?.nativeModel, "gemini-4-neon");
    assert.equal(route?.servedModel, NEON);
    assert.equal(route?.standIn, true);
    assert.deepEqual(route?.prices, { input: 3, output: 15, cacheRead: 0.15 });
    assert.equal(chain(options).r.anthropicRoute(OPUS), undefined);
  }
  // A Gemini slug of its own is Gemini's whatever the provider order starts with.
  assert.equal(chain().r.geminiRoute(NEON)?.standIn, false);
  // No Gemini key, MODEL_PROVIDER openrouter, no stand-in, or a price above the ceilings: none.
  assert.equal(
    chain({ anthropicKey: "", geminiKey: "" }).r.geminiRoute(OPUS),
    undefined,
  );
  assert.equal(
    chain({ provider: "openrouter" }).r.geminiRoute(NEON),
    undefined,
  );
  assert.equal(
    chain({ anthropicKey: "" }).r.geminiRoute("anthropic/claude-sonnet-5.5"),
    undefined,
  );
  assert.equal(
    chain({
      anthropicKey: "",
      policy: withGemini({ neon: { input: 5, output: 15 } }),
    }).r.geminiRoute(OPUS),
    undefined,
  );
});

test("a Claude call that fails direct is served by its Gemini stand-in, then by OpenRouter for the slug the policy names", async () => {
  const notices: FallbackNotice[] = [];
  const ops = captureOps();
  try {
    const one = chain({
      anthropicFail: fault("billing"),
      onFallback: (n) => notices.push(n),
    });
    const adapter = one.r.modelFor(OPUS);
    assert.ok(adapter instanceof FallbackAdapter);
    assert.equal(adapter.model, OPUS);
    const served = await adapter.generate(input());
    assert.deepEqual(routes(one.calls), ["direct", "gemini"]);
    assert.equal(served.message.content, "gemini");
    assert.equal(served.model, NEON);
    assert.equal(served.usage?.route, "gemini-direct");
    assert.equal(served.usage?.fallback_from, "anthropic-direct");
    assert.equal(served.usage?.fallback_reason, "billing");
    assert.equal(served.usage?.fallback_chain, undefined);
    assert.deepEqual(one.built, [
      {
        model: OPUS,
        route: {
          servedModel: NEON,
          nativeModel: "gemini-4-neon",
          prices: { input: 3, output: 15, cacheRead: 0.15 },
          fallback: true,
          standIn: true,
        },
      },
    ]);
    assert.deepEqual(notices, [
      {
        model: OPUS,
        reason: "billing",
        cooldownS: 600,
        httpStatus: 401,
        from: "anthropic-direct",
        fromModel: OPUS,
        to: "gemini-direct",
        toModel: NEON,
      },
    ]);
    const line = ops.lines.find((l) => l.event === "model.provider_fallback")!;
    assert.equal(line.from, "anthropic-direct");
    assert.equal(line.to, "gemini-direct");
    assert.equal(line.dropped, undefined);
    notices.length = 0;
    ops.lines.length = 0;
    const both = chain({
      anthropicFail: fault("auth"),
      geminiFail: fault("unavailable"),
      onFallback: (n) => notices.push(n),
    });
    const last = await both.r.modelFor(OPUS).generate(input());
    assert.deepEqual(routes(both.calls), ["direct", "gemini", "openrouter"]);
    assert.equal(last.message.content, "openrouter");
    assert.equal(last.model, OPUS);
    assert.equal(last.usage?.fallback_from, "anthropic-direct");
    assert.equal(last.usage?.fallback_reason, "auth");
    assert.deepEqual(last.usage?.fallback_chain, [
      "anthropic-direct",
      "gemini-direct",
    ]);
    assert.deepEqual(
      notices.map((n) => [n.from, n.to, n.toModel, n.reason]),
      [
        ["anthropic-direct", "gemini-direct", NEON, "auth"],
        ["gemini-direct", "openrouter", OPUS, "unavailable"],
      ],
    );
    assert.deepEqual(
      ops.lines
        .filter((l) => l.event === "model.provider_fallback")
        .map((l) => [l.from, l.to]),
      [
        ["anthropic-direct", "gemini-direct"],
        ["gemini-direct", "openrouter"],
      ],
    );
  } finally {
    ops.restore();
  }
});

test("a mapped Gemini model goes Gemini then OpenRouter; MODEL_PROVIDER gemini skips Anthropic", async () => {
  const neon = chain({ geminiFail: fault("unavailable") });
  const result = await neon.r.modelFor(NEON).generate(input());
  assert.deepEqual(routes(neon.calls), ["gemini", "openrouter"]);
  assert.equal(result.usage?.fallback_from, "gemini-direct");
  assert.equal(result.usage?.fallback_reason, "unavailable");
  assert.equal(neon.built[0]!.route.standIn, false);
  const skip = chain({ provider: "gemini" });
  const served = await skip.r.modelFor(OPUS).generate(input());
  assert.deepEqual(routes(skip.calls), ["gemini"]);
  assert.equal(served.model, NEON);
  assert.equal(served.usage?.fallback_from, undefined);
});

test("without a Gemini key or a stand-in, routing is exactly as before", async () => {
  const noKey = chain({ geminiKey: "", anthropicFail: fault("billing") });
  const result = await noKey.r.modelFor(OPUS).generate(input());
  assert.deepEqual(routes(noKey.calls), ["direct", "openrouter"]);
  assert.equal(result.usage?.fallback_from, "anthropic-direct");
  assert.equal(result.usage?.fallback_chain, undefined);
  assert.equal(noKey.built.length, 0);
  assert.ok(
    chain({ anthropicKey: "", geminiKey: "" }).r.modelFor(OPUS) instanceof
      StrippedOpenRouter,
  );
  assert.ok(
    chain().r.modelFor("anthropic/claude-sonnet-5.5") instanceof
      StrippedOpenRouter,
  );
  assert.ok(
    chain().r.modelFor("openai/gpt-6.1-sol") instanceof StrippedOpenRouter,
  );
  // The real adapter is built for a Gemini step.
  const real = new ModelRouter({
    provider: "gemini",
    openRouterKey: "",
    anthropicKey: "",
    geminiKey: "gm-test",
    ceilings: { input: 4, output: 20 },
    policy: withGemini(),
  }).modelFor(OPUS);
  assert.ok(real instanceof GeminiDirect);
  assert.equal(real.model, OPUS);
});

test("fallback false ends the chain at that provider", async () => {
  const stopped = chain({
    policy: withGemini({ anthropicFallback: false }),
    anthropicFail: fault("billing"),
  });
  assert.equal(stopped.r.route(OPUS), "anthropic-direct");
  await assert.rejects(stopped.r.modelFor(OPUS).generate(input()), ModelError);
  assert.deepEqual(routes(stopped.calls), ["direct"]);
  assert.equal(stopped.built.length, 0);
  const geminiStops = chain({
    policy: withGemini({ geminiFallback: false }),
    anthropicFail: fault("billing"),
    geminiFail: fault("unavailable"),
  });
  await assert.rejects(
    geminiStops.r.modelFor(OPUS).generate(input()),
    ModelError,
  );
  assert.deepEqual(routes(geminiStops.calls), ["direct", "gemini"]);
});

test("each direct provider cools down on its own", async () => {
  let now = 0;
  const cooldown = new DirectCooldown(() => now);
  const geminiCooldown = new DirectCooldown(() => now);
  // An Anthropic key fault cools every Anthropic model, never Gemini.
  const keyFault = chain({
    cooldown,
    geminiCooldown,
    anthropicFail: fault("auth"),
  });
  await keyFault.r.modelFor(OPUS).generate(input());
  const skipped = await keyFault.r.modelFor(OPUS).generate(input());
  assert.deepEqual(routes(keyFault.calls), ["direct", "gemini", "gemini"]);
  assert.equal(skipped.usage?.fallback_from, "anthropic-direct");
  assert.equal(skipped.usage?.fallback_cooldown, true);
  assert.equal(skipped.usage?.fallback_reason, "auth");
  assert.equal(geminiCooldown.active(OPUS), undefined);
  // A cooling Gemini is skipped while OpenRouter is there to serve.
  const cooling = chain({
    geminiCooldown,
    anthropicFail: fault("unavailable"),
  });
  geminiCooldown.remember(OPUS, "billing");
  const result = await cooling.r.modelFor(OPUS).generate(input());
  assert.deepEqual(routes(cooling.calls), ["direct", "openrouter"]);
  assert.equal(result.usage?.fallback_from, "anthropic-direct");
  assert.equal(result.usage?.fallback_reason, "unavailable");
  assert.equal(result.usage?.fallback_cooldown, undefined);
  assert.deepEqual(result.usage?.fallback_chain, [
    "anthropic-direct",
    "gemini-direct",
  ]);
  // The last step is never skipped.
  const last = chain({
    geminiCooldown,
    openRouterKey: "",
    anthropicFail: fault("unavailable"),
  });
  await last.r.modelFor(OPUS).generate(input());
  assert.deepEqual(routes(last.calls), ["direct", "gemini"]);
});

test("a Gemini fault cools the model that serves the step, so every slug it stands in for skips it", async () => {
  // Opus and the mapped Neon slug are both served by Neon, which has one rate limit.
  const geminiCooldown = new DirectCooldown();
  const limited = chain({
    provider: "gemini",
    geminiCooldown,
    geminiFail: fault("rate_limit"),
  });
  await limited.r.modelFor(OPUS).generate(input());
  assert.deepEqual(routes(limited.calls), ["gemini", "openrouter"]);
  assert.equal(geminiCooldown.active(NEON), "rate_limit");
  const other = await limited.r.modelFor(NEON).generate(input());
  assert.deepEqual(routes(limited.calls), [
    "gemini",
    "openrouter",
    "openrouter",
  ]);
  assert.equal(other.usage?.fallback_from, "gemini-direct");
  assert.equal(other.usage?.fallback_cooldown, true);
});

test("OpenRouter never receives either direct format's reasoning; direct steps get messages unchanged", async () => {
  const anthropicEntry = {
    type: "anthropic.thinking",
    format: "anthropic-direct-v1",
    block: { type: "thinking", thinking: "x", signature: "s" },
  };
  const geminiEntry = {
    type: "gemini.thought_signature",
    format: "gemini-direct-v1",
    signature: "g",
    position: 0,
  };
  const routed = { type: "reasoning.encrypted", data: "y" };
  const messages: ModelMessage[] = [
    { role: "user", content: "hi" },
    {
      role: "assistant",
      content: "a",
      reasoning_details: [anthropicEntry, routed],
    },
    { role: "assistant", content: "b", reasoning_details: [geminiEntry] },
    { role: "user", content: "again" },
  ];
  const sent = (calls: Call[], route: string) =>
    calls.find((c) => c.route === route)!.messages;
  const both = chain({
    anthropicFail: fault("unavailable"),
    geminiFail: fault("unavailable"),
  });
  await both.r.modelFor(OPUS).generate(input(messages));
  assert.equal(sent(both.calls, "direct"), messages);
  assert.equal(sent(both.calls, "gemini"), messages);
  assert.deepEqual(sent(both.calls, "openrouter"), [
    messages[0]!,
    { role: "assistant", content: "a", reasoning_details: [routed] },
    { role: "assistant", content: "b" },
    messages[3]!,
  ]);
  // Plain OpenRouter strips Gemini's entries too.
  const flipped = chain({ provider: "openrouter" });
  await flipped.r.modelFor(NEON).generate(input(messages));
  assert.deepEqual(sent(flipped.calls, "openrouter")[2], {
    role: "assistant",
    content: "b",
  });
  // Nothing to strip: the same array reaches OpenRouter after a fallback.
  const clean: ModelMessage[] = [
    { role: "assistant", content: "a", reasoning_details: [routed] },
  ];
  const untouched = chain({
    anthropicFail: fault("unavailable"),
    geminiFail: fault("unavailable"),
  });
  await untouched.r.modelFor(OPUS).generate(input(clean));
  assert.equal(sent(untouched.calls, "openrouter"), clean);
});

test("an abort never moves along the chain", async () => {
  const aborted = new AbortController();
  const { r, calls } = chain({
    anthropicFail: () => (aborted.abort(), fault("unavailable")()),
  });
  await assert.rejects(
    r.modelFor(OPUS).generate({ ...input(), signal: aborted.signal }),
    ModelError,
  );
  assert.deepEqual(routes(calls), ["direct"]);
});

test("a model that Gemini direct may serve keeps its earlier in-turn reasoning", () => {
  assert.equal(keepsTurnReasoning(chain().r.modelFor(OPUS)), true);
  assert.equal(keepsTurnReasoning(chain().r.modelFor(NEON)), true);
  assert.equal(
    keepsTurnReasoning(chain({ provider: "openrouter" }).r.modelFor(NEON)),
    false,
  );
  assert.equal(
    keepsTurnReasoning(chain().r.modelFor("openai/gpt-6.1-sol")),
    false,
  );
  // Anthropic slugs keep it as before, whatever their route.
  assert.equal(
    keepsTurnReasoning(chain({ provider: "openrouter" }).r.modelFor(OPUS)),
    true,
  );
  // A lone Gemini adapter (no later step) keeps it too.
  const lone = new ModelRouter({
    provider: "gemini",
    openRouterKey: "",
    anthropicKey: "",
    geminiKey: "gm-test",
    ceilings: { input: 4, output: 20 },
    policy: withGemini(),
  }).modelFor(NEON);
  assert.equal(keepsTurnReasoning(lone), true);
});

test("the owner is told which provider failed and where the call goes next, hourly per fault, model and provider", () => {
  let now = 0;
  const sent: string[] = [];
  const alerts = new FallbackAlerts(() => now);
  alerts.send = async (text) => {
    sent.push(text);
  };
  const toGemini: FallbackNotice = {
    model: OPUS,
    reason: "billing",
    cooldownS: 600,
    httpStatus: 402,
    from: "anthropic-direct",
    fromModel: OPUS,
    to: "gemini-direct",
    toModel: NEON,
  };
  alerts.notice(toGemini);
  assert.match(
    sent[0]!,
    /^A direct Claude call failed: a billing or credit limit was reached \(HTTP 402\), model anthropic\/claude-opus-5\.5\. Chief is retrying it on Gemini \(google\/gemini-4-neon\) with your Gemini credit\./,
  );
  assert.match(
    sent[0]!,
    /For the next 10 min this model's calls go straight to Gemini\./,
  );
  assert.match(sent[0]!, /MODEL_PROVIDER to gemini/);
  assert.match(sent[0]!, /or to openrouter/);
  // The same fault from Gemini for the same model is a separate message.
  const geminiDown: FallbackNotice = {
    ...toGemini,
    reason: "unavailable",
    cooldownS: 0,
    httpStatus: 503,
    from: "gemini-direct",
    fromModel: NEON,
    to: "openrouter",
    toModel: OPUS,
  };
  alerts.notice(geminiDown);
  // The same Gemini fault met through another slug that Neon serves is held, not sent again.
  alerts.notice({ ...geminiDown, model: NEON });
  alerts.notice({ ...toGemini, reason: "unavailable", cooldownS: 0 });
  assert.equal(sent.length, 3);
  assert.match(
    sent[1]!,
    /^A direct Gemini call failed: Gemini was unavailable \(HTTP 503\), model anthropic\/claude-opus-5\.5\. Chief is retrying it through OpenRouter, which uses OpenRouter credit\. The next call tries Gemini directly again\./,
  );
  assert.ok(!sent[1]!.includes("Anthropic"));
  assert.match(sent[2]!, /Anthropic was unavailable/);
  now = 3_600_000;
  alerts.notice(geminiDown);
  assert.match(
    sent[3]!,
    /1 more direct attempt for this model failed the same way in the hour before/,
  );
});
