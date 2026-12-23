import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SecretStore,
  secret,
  secretCommand,
  HOME_SECRETS_ABOUT,
} from "../src/home-secrets.js";
import { clearSecretValues, redactSecretValues } from "../src/secret-values.js";
import { HomeHistory } from "../src/home-history.js";
import { ShellTool, shellEnvironment } from "../src/shell-tool.js";
import { splitRuntimeContext } from "../src/context.js";
import { runtimeContext } from "../src/runtime.js";

// Synthetic values only.
const VALUE = "synthetic-maps-key-0123456789abcdef";
const temp = () => realpathSync(mkdtempSync(join(tmpdir(), "chief-secrets-")));
const remove = (path: string) =>
  rmSync(path, { recursive: true, force: true, maxRetries: 3 });

test("the store keeps one owner-only file per secret and lists names with times", () => {
  const home = temp();
  try {
    const store = new SecretStore(home);
    assert.deepEqual(store.list(), []);
    store.set("GOOGLE_MAPS_API_KEY", VALUE);
    const dir = join(home, ".secrets");
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(
      statSync(join(dir, "GOOGLE_MAPS_API_KEY")).mode & 0o777,
      0o600,
    );
    assert.equal(store.get("GOOGLE_MAPS_API_KEY"), VALUE);
    assert.deepEqual(
      store.list().map((s) => s.name),
      ["GOOGLE_MAPS_API_KEY"],
    );
    assert.ok(store.list()[0]!.setAt instanceof Date);
    // A file Chief wrote with echo: the line end is not part of the value.
    writeFileSync(join(dir, "OTHER_KEY"), "another-synthetic-value-42\n");
    assert.equal(store.get("OTHER_KEY"), "another-synthetic-value-42");
    assert.throws(() => store.set("bad name", VALUE));
    assert.equal(store.get("../etc"), undefined);
    assert.equal(store.remove("GOOGLE_MAPS_API_KEY"), true);
    assert.equal(store.remove("GOOGLE_MAPS_API_KEY"), false);
    assert.equal(store.get("GOOGLE_MAPS_API_KEY"), undefined);
  } finally {
    remove(home);
  }
});

test("a stored value is redacted once set, and every stored value on registerAll", () => {
  clearSecretValues();
  const home = temp();
  try {
    const store = new SecretStore(home);
    store.set("GOOGLE_MAPS_API_KEY", VALUE);
    assert.equal(
      redactSecretValues(`key=${VALUE}`),
      "key=[REDACTED_CREDENTIAL]",
    );
    clearSecretValues();
    writeFileSync(join(home, ".secrets", "WRITTEN_BY_CHIEF"), VALUE + "-b");
    assert.deepEqual(store.registerAll(), [
      "GOOGLE_MAPS_API_KEY",
      "WRITTEN_BY_CHIEF",
    ]);
    assert.doesNotMatch(redactSecretValues(`${VALUE} ${VALUE}-b`), /synthetic/);
  } finally {
    clearSecretValues();
    remove(home);
  }
});

test("secret() prefers the environment, then reads the home at call time", () => {
  const home = temp();
  try {
    assert.equal(secret("GOOGLE_MAPS_API_KEY", { env: {}, home }), undefined);
    // Set after the first lookup: no restart is needed.
    new SecretStore(home).set("GOOGLE_MAPS_API_KEY", VALUE);
    assert.equal(secret("GOOGLE_MAPS_API_KEY", { env: {}, home }), VALUE);
    assert.equal(
      secret("GOOGLE_MAPS_API_KEY", { env: { CHIEF_HOME: home } }),
      VALUE,
    );
    assert.equal(
      secret("GOOGLE_MAPS_API_KEY", {
        env: { GOOGLE_MAPS_API_KEY: "from-environment", CHIEF_HOME: home },
      }),
      "from-environment",
    );
    // Without a home only the environment counts.
    assert.equal(secret("GOOGLE_MAPS_API_KEY", { env: {} }), undefined);
  } finally {
    remove(home);
  }
});

const git = (home: string, ...args: string[]) =>
  execFileSync("git", args, { cwd: home, encoding: "utf8" });

test("a secret is never committed to the home's history, in a new home or an existing one", async () => {
  for (const existing of [false, true]) {
    const home = temp();
    try {
      const ownLines = "# Chief's own rules\nnotes/private/\n";
      if (existing) writeFileSync(join(home, ".gitignore"), ownLines);
      new SecretStore(home).set("GOOGLE_MAPS_API_KEY", VALUE);
      writeFileSync(join(home, "script.sh"), "echo hi\n");
      const history = new HomeHistory(home, shellEnvironment(home));
      assert.ok(await history.snapshot("test: first"));
      const ignore = readFileSync(join(home, ".gitignore"), "utf8");
      assert.match(ignore, /^\/\.secrets\/$/m);
      if (existing) assert.ok(ignore.startsWith(ownLines), ignore);
      const tracked = git(home, "ls-files");
      assert.match(tracked, /script\.sh/);
      assert.doesNotMatch(tracked, /\.secrets/);
      // Even with the ignore line taken out, the host does not record the folder.
      writeFileSync(join(home, ".gitignore"), ownLines);
      new SecretStore(home).set("ANOTHER_KEY", VALUE + "-2");
      await history.snapshot("test: second");
      assert.doesNotMatch(git(home, "ls-files"), /\.secrets/);
      assert.doesNotMatch(git(home, "log", "-p", "--all"), /synthetic-maps/);
    } finally {
      remove(home);
    }
  }
});

test("a shell command reads ~/.secrets/NAME, and the value is redacted from its output", async () => {
  clearSecretValues();
  const home = temp();
  try {
    const shell = new ShellTool(home, true);
    new SecretStore(home).set("GOOGLE_MAPS_API_KEY", VALUE);
    const result = await shell.run({
      command:
        'k=$(cat ~/.secrets/GOOGLE_MAPS_API_KEY); echo "key=$k"; echo "length=${#k}"; echo "$k" >&2',
    });
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /key=\[REDACTED_CREDENTIAL\]/);
    assert.match(result.stdout, new RegExp(`length=${VALUE.length}`));
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-maps/);
    assert.doesNotMatch(git(home, "log", "-p", "--all"), /synthetic-maps/);
  } finally {
    clearSecretValues();
    remove(home);
  }
});

test("/secret stores, lists, describes and removes, and never replies with a value", () => {
  const home = temp();
  try {
    const store = new SecretStore(home);
    let out = secretCommand(store, "");
    assert.equal(out.hasValue, false);
    assert.match(out.reply, /No secrets are stored/);
    out = secretCommand(store, ` GOOGLE_MAPS_API_KEY   ${VALUE}  `);
    assert.equal(out.hasValue, true);
    assert.equal(
      out.reply,
      "Saved GOOGLE_MAPS_API_KEY. Chief's tools and scripts can read it at ~/.secrets/GOOGLE_MAPS_API_KEY.",
    );
    assert.equal(store.get("GOOGLE_MAPS_API_KEY"), VALUE);
    out = secretCommand(store, `GOOGLE_MAPS_API_KEY ${VALUE}-new`);
    assert.match(out.reply, /replacing the earlier value/);
    assert.match(secretCommand(store, "").reply, /- GOOGLE_MAPS_API_KEY, set /);
    out = secretCommand(store, "GOOGLE_MAPS_API_KEY");
    assert.equal(out.hasValue, false);
    assert.match(out.reply, /is set .*remove it with \/secret/);
    assert.match(secretCommand(store, "MISSING_KEY").reply, /is not set/);
    // A bad name with a value is not stored, and the message is still deleted.
    out = secretCommand(store, `maps ${VALUE}`);
    assert.equal(out.hasValue, true);
    assert.match(out.reply, /Nothing was stored/);
    out = secretCommand(store, `BIG_KEY ${"x".repeat(8 * 1024 + 1)}`);
    assert.equal(out.hasValue, true);
    assert.match(out.reply, /longer than 8 KiB/);
    assert.equal(store.get("BIG_KEY"), undefined);
    assert.equal(
      secretCommand(store, "GOOGLE_MAPS_API_KEY remove").reply,
      "Removed GOOGLE_MAPS_API_KEY.",
    );
    for (const text of [
      "",
      `X_KEY ${VALUE}`,
      "X_KEY",
      `maps ${VALUE}`,
      "X_KEY remove",
    ])
      assert.doesNotMatch(secretCommand(store, text).reply, /synthetic/);
    // A key sent without its name is parsed as the name: the message is still deleted.
    out = secretCommand(store, VALUE);
    assert.equal(out.hasValue, true);
    assert.match(out.reply, /deleted that message.*\/secret NAME value/);
    assert.equal(secretCommand(store, "GOOGLE_MAPS_API_KEY").hasValue, false);
    assert.equal(
      secretCommand(store, "GOOGLE_MAPS_API_KEY remove").hasValue,
      false,
    );
    // A value too short for the exact-match redaction is stored, and the reply says so.
    assert.match(
      secretCommand(store, "SHORT_KEY abc123").reply,
      /^Saved SHORT_KEY\..*too short for Chief to hide/,
    );
    assert.doesNotMatch(
      secretCommand(store, `LONG_KEY ${VALUE}`).reply,
      /too short/,
    );
    // Without a persistent home the feature is off and says so.
    out = secretCommand(undefined, `GOOGLE_MAPS_API_KEY ${VALUE}`);
    assert.equal(out.hasValue, true);
    assert.match(out.reply, /persistent home/);
  } finally {
    remove(home);
  }
});

test("secret names are stable context, and coding_start points keys at the store", () => {
  const { stable } = splitRuntimeContext(
    JSON.stringify({
      availability: {},
      homeSecrets: { about: HOME_SECRETS_ABOUT, names: ["X_KEY"] },
      work: null,
    }),
  );
  assert.deepEqual(Object.keys(JSON.parse(stable)), [
    "availability",
    "homeSecrets",
  ]);
  const start = runtimeContext({ coding: true }, null).tools.find(
    (t) => t.name === "coding_start",
  );
  assert.match(start!.description, /~\/\.secrets\/NAME.*Compose/);
});
