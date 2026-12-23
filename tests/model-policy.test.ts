import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import {
  readModelPolicy,
  resolveAgentModel,
  resolveJudgeModel,
  resolveJudgeSecondModel,
  resolveMainModel,
  resolveAnthropicModel,
  resolveGeminiModel,
  resolvePriceCeilings,
} from "../src/model-policy.js";
import { AnthropicDirect } from "../src/anthropic.js";

test("a tracked model overrides an injected production environment value", () => {
  assert.equal(
    resolveMainModel("openai/gpt-5.6-sol", {
      schemaVersion: 1,
      main: "openai/gpt-6-sol",
    }),
    "openai/gpt-6-sol",
  );
});

test("the initial null policy preserves the existing environment model", () => {
  assert.equal(
    resolveMainModel("openai/gpt-5.6-sol", { schemaVersion: 1, main: null }),
    "openai/gpt-5.6-sol",
  );
  assert.equal(readModelPolicy().schemaVersion, 1);
});

test("a missing or invalid bundled policy fails closed", () => {
  const directory = mkdtempSync(join(tmpdir(), "chief-model-policy-"));
  const file = join(directory, "model-policy.json");
  try {
    assert.throws(() => readModelPolicy(pathToFileURL(file)), {
      message: "Invalid bundled model policy",
    });
    for (const invalid of [
      { schemaVersion: 1, main: "not-a-model-id" },
      { schemaVersion: 1, main: "openai/gpt-6-sol", extra: "ignored" },
      { schemaVersion: 2, main: null },
    ]) {
      writeFileSync(file, JSON.stringify(invalid));
      assert.throws(() => readModelPolicy(pathToFileURL(file)), {
        message: "Invalid bundled model policy",
      });
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("reviewed policy price ceilings replace the environment's, and stay bounded", () => {
  const environment = { input: 2, output: 10 };
  assert.deepEqual(
    resolvePriceCeilings(environment, { schemaVersion: 1, main: null }),
    environment,
  );
  assert.deepEqual(
    resolvePriceCeilings(environment, {
      schemaVersion: 1,
      main: "anthropic/claude-opus-5.5",
      priceCeilings: { input: 4, output: 20 },
    }),
    { input: 4, output: 20 },
  );
  // The bundled policy names a main model whose listed price fits its own ceilings.
  const bundled = readModelPolicy();
  assert.equal(bundled.main, "anthropic/claude-opus-5.6");
  // The judge was another family so it would not grade its own work. On 11 November 2026 the
  // owner chose Opus 5.5, the main and learner model, for its judgement (journal 164); it moved
  // to Opus 5.6 with the main model on 23 December 2026 (journal 245). Without one in the
  // policy it uses the standard tier.
  assert.equal(resolveJudgeModel("main/model"), "anthropic/claude-opus-5.6");
  // The cross-check of a nightly sample is another family than the judge, or it checks
  // nothing the judge's own repeats do not; without one in the policy there is none.
  assert.equal(resolveJudgeSecondModel(), "openai/gpt-6.1-sol");
  assert.notEqual(
    resolveJudgeSecondModel()!.split("/")[0],
    resolveJudgeModel("main/model").split("/")[0],
  );
  assert.equal(
    resolveJudgeSecondModel({ ...bundled, judgeSecond: undefined }),
    undefined,
  );
  assert.equal(
    resolveJudgeModel("main/model", { ...bundled, judge: undefined }),
    resolveAgentModel("standard", "main/model").model,
  );
  assert.deepEqual(bundled.priceCeilings, { input: 4, output: 20 });
  const directory = mkdtempSync(join(tmpdir(), "chief-model-policy-"));
  const file = join(directory, "model-policy.json");
  try {
    for (const priceCeilings of [
      { input: 0, output: 20 },
      { input: 4 },
      { input: 4, output: 20, cached: 1 },
      { input: 1000, output: 20 },
    ]) {
      writeFileSync(
        file,
        JSON.stringify({ schemaVersion: 1, main: null, priceCeilings }),
      );
      assert.throws(() => readModelPolicy(pathToFileURL(file)), {
        message: "Invalid bundled model policy",
      });
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the reviewed Anthropic map lists native IDs and first-party prices, and nothing is derived", () => {
  const bundled = readModelPolicy();
  // Opus 5.6 and Sonnet 5.6, released 21 December 2026, at the 5.5 prices (journal 245).
  assert.deepEqual(
    resolveAnthropicModel("anthropic/claude-opus-5.6", bundled),
    {
      nativeModel: "claude-opus-5-6",
      prices: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
      fallback: true,
    },
  );
  assert.deepEqual(
    resolveAnthropicModel("anthropic/claude-sonnet-5.6", bundled),
    {
      nativeModel: "claude-sonnet-5-6",
      prices: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
      fallback: true,
    },
  );
  assert.deepEqual(
    resolveAnthropicModel("anthropic/claude-opus-5.5", bundled),
    {
      nativeModel: "claude-opus-5-5",
      prices: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
      fallback: true,
    },
  );
  assert.deepEqual(
    resolveAnthropicModel("anthropic/claude-sonnet-5.5", bundled),
    {
      nativeModel: "claude-sonnet-5-5",
      prices: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
      fallback: true,
    },
  );
  assert.deepEqual(
    resolveAnthropicModel("anthropic/claude-haiku-5.5", bundled),
    {
      nativeModel: "claude-haiku-5-5",
      prices: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
      fallback: true,
    },
  );
  // Every Claude model the policy uses is mapped, so it can go direct.
  for (const slug of [
    bundled.main!,
    bundled.judge!,
    ...Object.values(bundled.agents!.tiers),
  ])
    assert(resolveAnthropicModel(slug, bundled), slug);
  assert.equal(
    resolveAnthropicModel("google/gemini-3.8-flash", bundled),
    undefined,
  );
  assert.equal(resolveAnthropicModel("anthropic/toString", bundled), undefined);
  assert.equal(
    resolveAnthropicModel("anthropic/claude-opus-5.5", {
      schemaVersion: 1,
      main: null,
    }),
    undefined,
  );
  // Every mapped model is one the direct adapter supports, so a key never fails startup,
  // and its list price fits the reviewed ceilings, so it would actually route direct.
  for (const [slug, entry] of Object.entries(
    bundled.providers!.anthropic!.models,
  )) {
    const { id, ...prices } = entry;
    assert.doesNotThrow(
      () =>
        new AnthropicDirect("test", { model: slug, nativeModel: id, prices }),
      slug,
    );
    assert.ok(prices.input <= bundled.priceCeilings!.input, slug);
    assert.ok(prices.output <= bundled.priceCeilings!.output, slug);
  }
  const directory = mkdtempSync(join(tmpdir(), "chief-model-policy-"));
  const file = join(directory, "model-policy.json");
  const entry = {
    id: "claude-opus-5-5",
    input: 4,
    output: 20,
    cacheRead: 0.2,
    cacheWrite: 5,
  };
  try {
    for (const providers of [
      { anthropic: { models: { "anthropic/claude-opus-5.5": entry } } },
      {
        anthropic: {
          fallback: true,
          models: { "google/gemini-3.8-flash": entry },
        },
      },
      {
        anthropic: {
          fallback: true,
          models: { "anthropic/claude-opus-5.5": { ...entry, id: "Opus" } },
        },
      },
      {
        anthropic: {
          fallback: true,
          models: { "anthropic/claude-opus-5.5": { ...entry, cacheWrite: 0 } },
        },
      },
      {
        anthropic: {
          fallback: true,
          models: { "anthropic/claude-opus-5.5": { ...entry, batch: 2 } },
        },
      },
      { anthropic: { fallback: "yes", models: {} } },
      // A provider the policy does not know is refused.
      { openai: { fallback: true, models: {} } },
    ]) {
      writeFileSync(
        file,
        JSON.stringify({ schemaVersion: 1, main: null, providers }),
      );
      assert.throws(
        () => readModelPolicy(pathToFileURL(file)),
        {
          message: "Invalid bundled model policy",
        },
        JSON.stringify(providers),
      );
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the reviewed Gemini map names native IDs, prices and stand-ins, and rejects anything else", () => {
  const bundled = readModelPolicy();
  const neon = {
    servedModel: "google/gemini-4-neon",
    nativeModel: "gemini-4-neon",
    prices: { input: 3, output: 15, cacheRead: 0.15 },
    fallback: true,
  };
  assert.deepEqual(resolveGeminiModel("google/gemini-4-neon", bundled), {
    ...neon,
    standIn: false,
  });
  // Every Claude model the policy uses has a Gemini stand-in: Neon for Opus and Sonnet, the
  // cheaper Hydrogen for Haiku (owner, 13 December 2026), and since 23 December 2026 Helium,
  // the newer Gemini model at Hydrogen's price (journal 245).
  const helium = {
    servedModel: "google/gemini-helium",
    nativeModel: "gemini-helium",
    prices: { input: 1.5, output: 7.5, cacheRead: 0.075 },
    fallback: true,
  };
  assert.deepEqual(resolveGeminiModel("google/gemini-helium", bundled), {
    ...helium,
    standIn: false,
  });
  for (const slug of [
    bundled.main!,
    bundled.judge!,
    ...Object.values(bundled.agents!.tiers),
    "anthropic/claude-sonnet-5.6",
    // Still mapped: the coding configuration names them until it moves to 5.6.
    "anthropic/claude-opus-5.5",
    "anthropic/claude-sonnet-5.5",
  ])
    assert.deepEqual(
      resolveGeminiModel(slug, bundled),
      {
        ...(slug === "anthropic/claude-haiku-5.5" ? helium : neon),
        standIn: true,
      },
      slug,
    );
  assert.equal(bundled.agents!.tiers.fast, "anthropic/claude-haiku-5.5");
  // The second judge is another family on purpose: no stand-in, never Gemini.
  assert.equal(resolveGeminiModel(bundled.judgeSecond!, bundled), undefined);
  assert.equal(resolveGeminiModel("google/toString", bundled), undefined);
  assert.equal(resolveGeminiModel("anthropic/toString", bundled), undefined);
  assert.equal(
    resolveGeminiModel("google/gemini-4-neon", {
      schemaVersion: 1,
      main: null,
    }),
    undefined,
  );
  // Its list price fits the reviewed ceilings, so it would actually route direct.
  for (const entry of Object.values(bundled.providers!.gemini!.models)) {
    assert.ok(entry.input <= bundled.priceCeilings!.input);
    assert.ok(entry.output <= bundled.priceCeilings!.output);
  }
  const directory = mkdtempSync(join(tmpdir(), "chief-model-policy-"));
  const file = join(directory, "model-policy.json");
  const entry = { id: "gemini-4-neon", input: 3, output: 15, cacheRead: 0.15 };
  const write = (gemini: unknown) =>
    writeFileSync(
      file,
      JSON.stringify({ schemaVersion: 1, main: null, providers: { gemini } }),
    );
  try {
    write({
      fallback: false,
      models: { "google/gemini-4-neon": entry },
      standIns: { "anthropic/claude-opus-5.5": "google/gemini-4-neon" },
    });
    assert.equal(
      resolveGeminiModel(
        "anthropic/claude-opus-5.5",
        readModelPolicy(pathToFileURL(file)),
      )?.fallback,
      false,
    );
    for (const gemini of [
      { models: { "google/gemini-4-neon": entry } },
      { fallback: true, models: { "anthropic/claude-opus-5.5": entry } },
      {
        fallback: true,
        models: { "google/gemini-4-neon": { ...entry, id: "claude-opus-5-5" } },
      },
      {
        fallback: true,
        models: { "google/gemini-4-neon": { ...entry, id: "Gemini 4" } },
      },
      {
        fallback: true,
        models: { "google/gemini-4-neon": { ...entry, cacheWrite: 1 } },
      },
      {
        fallback: true,
        models: { "google/gemini-4-neon": entry },
        standIns: { "anthropic/claude-opus-5.5": "google/gemini-9" },
      },
      { fallback: true, models: {}, extra: 1 },
    ]) {
      write(gemini);
      assert.throws(
        () => readModelPolicy(pathToFileURL(file)),
        { message: "Invalid bundled model policy" },
        JSON.stringify(gemini),
      );
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
