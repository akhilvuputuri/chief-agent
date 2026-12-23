// Secrets in Chief's home (journal 244): one file per secret at ~/.secrets/NAME, set by the
// owner with /secret in Telegram. Before this, the only place a credential could live was a
// new environment line in Compose, and a PR that touches Compose is never merged or
// released by Chief, so a tool that needed a new API key could not reach production by
// Chief's own coding path.
//
// A value is readable by any command Chief runs; that is the owner's position of 30 November
// (docs/shell.md). What this module adds is practical: the values stay out of the home's git
// history (src/home-history.ts), are removed by exact match from what tools return
// (src/secret-values.ts), and never pass through the conversation.

import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { registerSecretValue } from "./secret-values.js";

/** An environment-style name, as the environment variable it stands in for. */
export const SECRET_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
/** The largest value /secret accepts. */
export const SECRET_MAX_BYTES = 8 * 1024;
export const SECRETS_DIR = ".secrets";

/** Told to the model beside the names, and only when Chief has a home. */
export const HOME_SECRETS_ABOUT =
  "Keys the owner stored with /secret (names only). A script or tool reads one from ~/.secrets/NAME. Never print or send a value. When a key is missing, ask the owner to send /secret NAME value; never ask them to paste a key into ordinary chat.";

/** The value in its file, without the line end a shell's echo adds. */
function readValue(path: string) {
  try {
    const value = readFileSync(path, "utf8").replace(/\r?\n$/, "");
    return value || undefined;
  } catch {
    return undefined;
  }
}

export class SecretStore {
  readonly directory: string;
  constructor(readonly home: string) {
    this.directory = join(home, SECRETS_DIR);
  }
  /** The stored names with when each was last set, by name. */
  list(): { name: string; setAt: Date }[] {
    let names: string[];
    try {
      names = readdirSync(this.directory).filter((n) => SECRET_NAME.test(n));
    } catch {
      return [];
    }
    return names.sort().flatMap((name) => {
      try {
        return [{ name, setAt: statSync(join(this.directory, name)).mtime }];
      } catch {
        return [];
      }
    });
  }
  get(name: string) {
    return SECRET_NAME.test(name)
      ? readValue(join(this.directory, name))
      : undefined;
  }
  /** Stores a value (0600, in a 0700 folder) and registers it for redaction. */
  set(name: string, value: string) {
    if (!SECRET_NAME.test(name)) throw new Error("Invalid secret name");
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    chmodSync(this.directory, 0o700);
    // Written whole, then renamed, so a reader never sees half a value.
    const temporary = join(this.directory, `.${randomUUID()}`);
    writeFileSync(temporary, value, { mode: 0o600 });
    renameSync(temporary, join(this.directory, name));
    registerSecretValue(value);
  }
  /** True when there was one to remove. */
  remove(name: string) {
    if (!SECRET_NAME.test(name)) return false;
    const path = join(this.directory, name);
    try {
      statSync(path);
    } catch {
      return false;
    }
    rmSync(path, { force: true });
    return true;
  }
  /**
   * Registers every stored value for redaction, including one Chief wrote itself with the
   * shell, and returns the names. Run at start-up and as each turn starts.
   */
  registerAll() {
    const names = this.list().map((s) => s.name);
    for (const name of names) {
      const value = this.get(name);
      if (value) registerSecretValue(value);
    }
    return names;
  }
}

/**
 * A credential for gateway code: the environment variable of that name if set, else the
 * owner's stored secret in the home (CHIEF_HOME), else undefined. Read at call time, so a
 * secret set with /secret is used without a restart.
 */
export function secret(
  name: string,
  options: { env?: Record<string, string | undefined>; home?: string } = {},
) {
  const env = options.env ?? process.env;
  const fromEnv = env[name];
  if (fromEnv) return fromEnv;
  const home = options.home ?? env.CHIEF_HOME;
  return home ? new SecretStore(home).get(name) : undefined;
}

const when = (date: Date) =>
  date.toISOString().slice(0, 16).replace("T", " ") + " UTC";

/**
 * The owner's /secret command. `text` is what followed "/secret". `hasValue` tells the
 * caller the message carried a value, so it deletes the message from the chat. The reply
 * never contains a value.
 */
export function secretCommand(
  store: SecretStore | undefined,
  text: string,
): { reply: string; hasValue: boolean } {
  const rest = text.trim();
  const space = rest.search(/\s/);
  const name = space < 0 ? rest : rest.slice(0, space);
  const value = space < 0 ? "" : rest.slice(space).trim();
  // Anything but a valid name alone, or a name and "remove", may hold a key: a value sent
  // without its name is parsed as the name.
  const hasValue =
    rest !== "" &&
    !(SECRET_NAME.test(name) && (value === "" || value === "remove"));
  if (!store)
    return {
      reply:
        "Secrets need Chief's persistent home, which this server does not have, so nothing was stored.",
      hasValue,
    };
  const usage =
    "Set one with /secret NAME value, see one with /secret NAME, remove one with /secret NAME remove.";
  if (!name) {
    const all = store.list();
    return {
      reply: all.length
        ? `Stored secrets (names only):\n${all.map((s) => `- ${s.name}, set ${when(s.setAt)}`).join("\n")}\n${usage}`
        : `No secrets are stored. ${usage}`,
      hasValue,
    };
  }
  if (!SECRET_NAME.test(name))
    return {
      reply: `${hasValue ? "I deleted that message in case it held a key. " : ""}A name is capital letters, digits and _, starting with a letter, 2 to 64 characters, such as GOOGLE_MAPS_API_KEY. Nothing was stored. ${usage}`,
      hasValue,
    };
  if (value === "remove")
    return {
      reply: store.remove(name)
        ? `Removed ${name}.`
        : `${name} is not set, so nothing was removed.`,
      hasValue,
    };
  if (!value) {
    const found = store.list().find((s) => s.name === name);
    return {
      reply: found
        ? `${name} is set (since ${when(found.setAt)}). Replace it with /secret ${name} new-value, or remove it with /secret ${name} remove.`
        : `${name} is not set. Set it with /secret ${name} value.`,
      hasValue,
    };
  }
  if (Buffer.byteLength(value) > SECRET_MAX_BYTES)
    return {
      reply: `That value is longer than 8 KiB, so ${name} was not stored.`,
      hasValue,
    };
  const replaced = store.get(name) !== undefined;
  store.set(name, value);
  // The exact-match redaction leaves out values this short (src/secret-values.ts).
  const short =
    value.length < 12
      ? " This value is too short for Chief to hide automatically if a script prints it."
      : "";
  return {
    reply: `Saved ${name}${replaced ? ", replacing the earlier value" : ""}. Chief's tools and scripts can read it at ~/.secrets/${name}.${short}`,
    hasValue,
  };
}
