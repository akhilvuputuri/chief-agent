import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { selectCodingBackend } from "../src/coding/backend.js";
import { boxSettings, loadBoxesFile } from "../src/boxes/config.js";
import {
  BoxSandbox,
  CODING_TASK_COMMAND,
  codingSandbox,
} from "../src/coding/box-sandbox.js";
import type { BoxController } from "../src/boxes/controller.js";
import type { Database } from "../src/db.js";
import { nativeModel } from "@chief-agent/pi-runtime";
import {
  readModelPolicy,
  resolveAnthropicModel,
  resolveGeminiModel,
} from "../src/model-policy.js";

const json = (path: string) =>
  JSON.parse(
    readFileSync(new URL(`../config/${path}`, import.meta.url), "utf8"),
  );

// The reviewed configuration must pass the gateway's own startup checks, so a mismatch
// fails here rather than stopping production at release.
test("the reviewed coding and box configuration passes the coding sandbox startup checks", async () => {
  const settings = selectCodingBackend(
    json("coding-backend.json"),
    json("coding.json"),
    json("coding-pi.json"),
  );
  const file = loadBoxesFile(new URL("../config/boxes.json", import.meta.url));
  const { config } = boxSettings(file, "123456789012");
  assert.deepEqual(file.ec2.coding?.taskCommand, CODING_TASK_COMMAND);
  const stranded = { query: async () => ({ rows: [] }) } as unknown as Database;
  const sandbox = await codingSandbox({
    db: stranded,
    settings,
    boxes: { config } as unknown as BoxController,
    taskCommand: file.ec2.coding?.taskCommand,
  });
  assert.ok(sandbox instanceof BoxSandbox);
});

// A new model needs three things in order (journal 246): the policy maps its slug, or the
// controller refuses the job; Pi's catalogue lists its id, or the worker refuses it; and only
// then may the configuration name it. This fails when the configuration runs ahead of the
// policy or of the Pi this repository installs. It cannot see which Pi the pinned image
// carries: an image older than the installed Pi passes here and fails in the box.
test("the coding configuration's Claude models are in the reviewed policy, and their ids and stand-ins in Pi's catalogue", async () => {
  const policy = readModelPolicy();
  const pi = json("coding-pi.json");
  for (const slug of new Set<string>([pi.model, pi.reviewerModel])) {
    const anthropic = resolveAnthropicModel(slug, policy);
    assert.ok(anthropic, `${slug} has no Anthropic mapping in the policy`);
    assert.equal(
      (await nativeModel({ model: anthropic.nativeModel })()).model.api,
      "anthropic-messages",
    );
    // The route a job takes with MODEL_PROVIDER gemini or without the Anthropic key.
    const gemini = resolveGeminiModel(slug, policy);
    assert.ok(
      gemini,
      `${slug} has no Gemini mapping or stand-in in the policy`,
    );
    assert.equal(
      (await nativeModel({ model: gemini.nativeModel })()).model.api,
      "google-generative-ai",
    );
  }
  // The legacy Python squad's reviewer is called through the gateway's own adapter.
  assert.ok(resolveAnthropicModel(json("coding.json").reviewerModel, policy));
});
