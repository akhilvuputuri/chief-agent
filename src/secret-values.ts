// The host's own secret values, so text that leaves a tool as a failure reason can have them
// removed by exact match. Pattern scrubbing (src/trace-scrub.ts) only knows credential
// shapes; a database password or an encryption key has none.

const REDACTED = "[REDACTED_CREDENTIAL]";
/** Shorter values are too likely to be ordinary words or settings. */
const MIN_LENGTH = 12;
const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIALS/i;
/** Whether an environment variable holds a secret, by its name; DATABASE_URL carries a password. */
export const isSecretName = (name: string) =>
  name.toUpperCase() === "DATABASE_URL" || SECRET_NAME.test(name);
const values = new Set<string>();

function add(value: unknown) {
  if (typeof value === "string") {
    const text = value.trim();
    if (text.length >= MIN_LENGTH) values.add(text);
    // A multi-line value (a PEM key) can be quoted one line at a time.
    if (text.includes("\n"))
      for (const line of text.split("\n"))
        if (line.trim().length >= 40) values.add(line.trim());
  } else if (Array.isArray(value)) value.forEach(add);
  else if (value && typeof value === "object")
    Object.values(value).forEach(add);
}

/**
 * Records every secret in the environment: variables whose name says so, the password in
 * DATABASE_URL, and the string values inside a JSON secret such as MCP_CREDENTIALS_JSON.
 * Called once at startup; values are never logged.
 */
export function registerSecretValues(
  env: Record<string, string | undefined> = process.env,
) {
  for (const [name, value] of Object.entries(env)) {
    if (!value) continue;
    if (name === "DATABASE_URL") {
      try {
        const password = new URL(value).password;
        add(password);
        add(decodeURIComponent(password));
      } catch {
        // Not a URL: nothing to record.
      }
      continue;
    }
    if (!SECRET_NAME.test(name)) continue;
    add(value);
    if (/^\s*[[{]/.test(value))
      try {
        add(JSON.parse(value));
      } catch {
        // Not JSON: the whole value is already recorded.
      }
  }
  return values.size;
}

/** Records one value, such as a secret the owner stored in the home (src/home-secrets.ts). */
export function registerSecretValue(value: string) {
  add(value);
}

/** The text with every recorded secret value replaced. */
export function redactSecretValues(text: string) {
  // Longest first: a short secret that occurs inside a longer one must not break the
  // longer one up before it is matched.
  for (const value of [...values].sort((a, b) => b.length - a.length))
    if (text.includes(value)) text = text.split(value).join(REDACTED);
  return text;
}

/**
 * A copy of a value, as JSON would store it, with every recorded secret value replaced in
 * each string. The value is put through JSON first, so a Date is its ISO string and a Buffer
 * its JSON form, as they are when stored without redaction; walking the object itself would
 * turn a Date into an empty object.
 */
export function redactSecretValuesIn(value: unknown): unknown {
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return redactSecretValues(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v).map(([k, item]) => [k, walk(item)]),
      );
    return v;
  };
  const text = JSON.stringify(value);
  return text === undefined ? value : walk(JSON.parse(text));
}

/** For tests. */
export function clearSecretValues() {
  values.clear();
}
