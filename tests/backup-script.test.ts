import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = readFileSync(
  new URL("../deploy/backup-database.sh", import.meta.url),
  "utf8",
);
const encrypt = script
  .split("\n")
  .map((line) => line.trim())
  .find((line) => line.startsWith("openssl cms -encrypt"));

test("the backup encrypts the dump as a stream, and the documented restore command reads it", (t) => {
  // Without -stream OpenSSL holds the whole dump in memory before it writes anything
  // (journal 223: about 1 GB on a 2 GB host, every container unhealthy for 16 minutes).
  assert.ok(encrypt, "the script has an openssl cms -encrypt command");
  const options = encrypt.split(/\s+/).slice(1);
  assert.ok(options.includes("-stream"));
  if (spawnSync("openssl", ["version"]).status !== 0) {
    t.skip("openssl is not installed");
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "chief-backup-"));
  try {
    const key = join(dir, "key.pem");
    const cert = join(dir, "cert.pem");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        key,
        "-out",
        cert,
        "-days",
        "1",
        "-subj",
        "/CN=test",
      ],
      { stdio: "ignore" },
    );
    const plain = randomBytes(2 * 1024 * 1024);
    // The script's own options, with its output file and recipient certificate replaced.
    const args = options.map((option) =>
      option === '"$temporary"'
        ? join(dir, "backup.cms")
        : option === "/etc/hermes-backup-recipient.pem"
          ? cert
          : option,
    );
    assert.ok(args.includes(cert) && args.includes(join(dir, "backup.cms")));
    execFileSync("openssl", args, { input: plain });
    // The restore command in docs/backups.md.
    const restored = execFileSync(
      "openssl",
      [
        "cms",
        "-decrypt",
        "-binary",
        "-inform",
        "DER",
        "-in",
        join(dir, "backup.cms"),
        "-inkey",
        key,
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    );
    assert.ok(restored.equals(plain));
    assert.ok(
      !readFileSync(join(dir, "backup.cms")).includes(plain.subarray(0, 64)),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
