import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import type { Api } from "grammy";
import { migratedPGlite } from "./helpers/pglite.js";
import { ensureUser, type Database } from "../src/db.js";
import { FileSpace, IDLE_MS, saveInbound } from "../src/file-space.js";
import { GmailTools } from "../src/gmail.js";
import { Gathering } from "../src/gathering/controller.js";
import { FileVault } from "../src/gathering/vault.js";
import { extractPdfText } from "../src/attachments.js";
import { MediaOutbox } from "../src/media-outbox.js";
import { sendRunMedia } from "../src/telegram-media.js";
import { JobTools } from "../src/tools.js";
import { runtimeContext } from "../src/runtime.js";
import { plugins } from "../src/plugin-registry.js";
import { NEVER_GRANTED } from "../src/plugins.js";

const MiB = 1024 * 1024;

test("the file space keeps files per owner, expires idle ones and drops the oldest past 100 MiB", () => {
  let now = 0;
  const space = new FileSpace(() => now);
  const put = (user: string, name: string, size = 10) =>
    space.put(user, {
      name,
      mimeType: "application/pdf",
      bytes: Buffer.alloc(size, 1),
      source: "test",
    });
  const a = put("owner", "a/b‮.pdf");
  assert.match(a.fileId, /^f-[a-f0-9]{12}$/);
  assert.equal(a.name, "a_b.pdf");
  put("other", "theirs.pdf");
  assert.deepEqual(
    space.list("owner").map((f) => [f.name, f.bytes, f.source, f.ageMinutes]),
    [["a_b.pdf", 10, "test", 0]],
  );
  assert.throws(() => space.get("other", a.fileId), /No file/);
  // Touching a file keeps it another hour; an untouched one expires.
  const b = put("owner", "b.pdf");
  now = IDLE_MS - 1;
  space.get("owner", a.fileId);
  now = IDLE_MS + 1;
  assert.deepEqual(
    space.list("owner").map((f) => f.fileId),
    [a.fileId],
  );
  assert.throws(() => space.get("owner", b.fileId), /expire an hour/);
  assert.throws(() => put("owner", "big", 20 * MiB + 1), /20 MiB/);
  // Past 100 MiB the least recently used go first.
  const big = [1, 2, 3, 4, 5].map((n) => put("owner", `big${n}`, 20 * MiB));
  assert.deepEqual(
    space.list("owner").map((f) => f.name),
    ["big1", "big2", "big3", "big4", "big5"],
  );
  space.get("owner", big[0]!.fileId);
  put("owner", "big6", 20 * MiB);
  assert.deepEqual(
    space.list("owner").map((f) => f.name),
    ["big3", "big4", "big5", "big1", "big6"],
  );
});

test("with a home, the file space is ~/files and a fileId is a path", () => {
  const home = mkdtempSync(join(tmpdir(), "chief-files-"));
  try {
    const space = new FileSpace(() => Date.now(), home);
    const put = (name: string, text = "data") =>
      space.put("owner", {
        name,
        mimeType: "application/pdf",
        bytes: Buffer.from(text),
        source: "gmail:primary:m1:2",
      });
    // A tool's file is written under ~/files and its id is the path.
    const a = put("in/voice.pdf");
    assert.equal(a.fileId, join(home, "files", "in_voice.pdf"));
    assert.equal(a.name, "in_voice.pdf");
    assert.equal(readFileSync(a.fileId, "utf8"), "data");
    // The same name again is written beside it.
    const b = put("in/voice.pdf", "second");
    assert.equal(b.fileId, join(home, "files", "in_voice (2).pdf"));
    assert.deepEqual(
      space
        .list("owner")
        .map((f) => [f.name, f.bytes, f.source])
        .sort(),
      [
        ["in_voice (2).pdf", 6, "gmail:primary:m1:2"],
        ["in_voice.pdf", 4, "gmail:primary:m1:2"],
      ],
    );
    // It is read back by that path, with where it came from.
    const got = space.get("owner", a.fileId);
    assert.equal(got.bytes.toString(), "data");
    assert.equal(got.source, "gmail:primary:m1:2");
    assert.equal(got.mimeType, "application/pdf");

    // A tool's file keeps the type the tool gave it, even with no ending to guess from.
    const bare = space.put("owner", {
      name: "statement",
      mimeType: "application/pdf",
      bytes: Buffer.from("%PDF-1.4"),
      source: "gmail:primary:m2:1",
    });
    assert.equal(space.get("owner", bare.fileId).mimeType, "application/pdf");
    assert.equal(
      space.list("owner").find((f) => f.name === "statement")!.mimeType,
      "application/pdf",
    );
    // A tool that gave only the generic type (a browser download) has it guessed from the name.
    const chart = space.put("owner", {
      name: "chart.png",
      mimeType: "application/octet-stream",
      bytes: Buffer.from("png"),
      source: "download:https://example.com/chart.png",
    });
    assert.equal(space.get("owner", chart.fileId).mimeType, "image/png");
    assert.equal(
      space.list("owner").find((f) => f.name === "chart.png")!.mimeType,
      "image/png",
    );
    // Two ids that name one file give it once.
    assert.deepEqual(
      space
        .getAll("owner", [bare.fileId, "files/statement", "~/files/statement"])
        .map((f) => f.fileId),
      [bare.fileId],
    );

    // Any other file is named by its path: absolute, relative to the home, or with ~/.
    mkdirSync(join(home, "reports"));
    writeFileSync(join(home, "reports", "week.csv"), "a,b\n1,2\n");
    for (const id of [
      join(home, "reports", "week.csv"),
      "reports/week.csv",
      "~/reports/week.csv",
    ]) {
      const file = space.get("owner", id);
      assert.equal(file.fileId, join(home, "reports", "week.csv"));
      assert.equal(file.name, "week.csv");
      assert.equal(file.mimeType, "text/csv");
      assert.equal(file.source, `file:${join(home, "reports", "week.csv")}`);
      assert.equal(file.bytes.toString(), "a,b\n1,2\n");
    }
    // The shell changed a file a tool wrote: the file tools see the change.
    writeFileSync(a.fileId, "edited by the shell");
    assert.equal(
      space.get("owner", a.fileId).bytes.toString(),
      "edited by the shell",
    );
    // What is not a readable file of a size the tools carry is refused with the reason.
    assert.throws(
      () => space.get("owner", "nowhere.pdf"),
      /No file at .*nowhere\.pdf/,
    );
    assert.throws(() => space.get("owner", "reports"), /No file at/);
    assert.throws(() => space.get("owner", "f-0123456789ab"), /No file at/);
    writeFileSync(join(home, "empty"), "");
    assert.throws(() => space.get("owner", "empty"), /is empty/);
    writeFileSync(join(home, "big.bin"), Buffer.alloc(20 * MiB + 1));
    assert.throws(() => space.get("owner", "big.bin"), /larger than 20 MiB/);
    assert.throws(
      () =>
        space.put("owner", {
          name: "big",
          mimeType: "x",
          bytes: Buffer.alloc(20 * MiB + 1),
          source: "t",
        }),
      /20 MiB/,
    );
    // The list is ~/files only, and directories there are left out.
    mkdirSync(join(home, "files", "folder"));
    assert.equal(space.list("owner").length, 4);

    // A file the owner sent goes to ~/inbox, never over an earlier one of the same name.
    assert.equal(
      saveInbound(home, "notes.docx", Buffer.from("one")),
      join(home, "inbox", "notes.docx"),
    );
    assert.equal(
      saveInbound(home, "notes.docx", Buffer.from("two")),
      join(home, "inbox", "notes (2).docx"),
    );
    assert.equal(
      readFileSync(join(home, "inbox", "notes.docx"), "utf8"),
      "one",
    );
    assert.equal(
      space.get("owner", "inbox/notes (2).docx").bytes.toString(),
      "two",
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("with a home, the file tools are described by paths and the shell's files can be sent", async () => {
  const home = mkdtempSync(join(tmpdir(), "chief-send-"));
  const pg = await migratedPGlite();
  try {
    const db = pg as unknown as Database;
    await ensureUser(db, "123");
    const media = new MediaOutbox();
    const tools = new JobTools(
      db,
      { call: async () => ({}) },
      // gmail to link tools: twenty collaborators this test does not use
      ...([undefined, undefined, undefined, undefined, undefined] as const),
      ...([undefined, undefined, undefined, undefined, undefined] as const),
      ...([undefined, undefined, undefined, undefined, undefined] as const),
      ...([undefined, undefined, undefined, undefined, undefined] as const),
      media,
      new FileSpace(undefined, home),
    );
    assert.equal(tools.files.home, home);
    const run = randomUUID();
    const call = (input: object) =>
      tools.execute("123", run, input) as Promise<any>;
    // A file the shell made, sent by its path relative to the home.
    writeFileSync(join(home, "report.csv"), "a,b\n");
    writeFileSync(join(home, "chart.png"), "png-bytes");
    const sent = await call({
      operation: "file_send",
      // The first file is named twice, by two forms of its path, and is sent once.
      fileIds: ["report.csv", join(home, "chart.png"), "~/report.csv"],
      caption: "This week",
    });
    assert.deepEqual(
      sent.queued.map((f: any) => [f.name, f.mimeType, f.fileId]),
      [
        ["report.csv", "text/csv", join(home, "report.csv")],
        ["chart.png", "image/png", join(home, "chart.png")],
      ],
    );
    const queued = media.take([run]);
    assert.deepEqual(
      queued.map((m) => [m.kind, m.filename, m.bytes.toString(), m.caption]),
      [
        ["document", "report.csv", "a,b\n", "This week"],
        ["document", "chart.png", "png-bytes", ""],
      ],
    );
    // A ZIP of them is written to ~/files and can be read by the shell.
    const zip = await call({
      operation: "file_zip",
      fileIds: ["report.csv", "chart.png"],
      name: "week",
    });
    assert.equal(zip.fileId, join(home, "files", "week.zip"));
    assert.equal(readFileSync(zip.fileId).subarray(0, 2).toString(), "PK");
    const listed = await call({ operation: "file_list" });
    assert.deepEqual(
      listed.files.map((f: any) => f.fileId),
      [zip.fileId],
    );
    assert.match(listed.note, /~\/files/);
    assert.match(listed.note, /~\/inbox/);
    await assert.rejects(
      call({ operation: "file_send", fileIds: ["gone.pdf"] }),
      /No file at/,
    );

    // The model is told what a fileId is on this machine.
    const described = (shellHome: boolean) =>
      Object.fromEntries(
        runtimeContext(
          {
            browser: true,
            gmail: true,
            gathering: true,
            shell: true,
            shellHome,
          },
          null,
          undefined,
          undefined,
          true,
        ).tools.map((t) => [t.name, t.description]),
      );
    const withHome = described(true);
    const without = described(false);
    for (const op of [
      "file_list",
      "file_send",
      "file_save",
      "file_zip",
      "file_merge",
    ]) {
      assert.match(withHome[op]!, /path/, op);
      assert.doesNotMatch(withHome[op]!, /held in memory|an hour/, op);
      assert.doesNotMatch(without[op]!, /~\/files/, op);
    }
    assert.match(withHome.file_list!, /~\/inbox/);
    assert.match(withHome.browser!, /the file space is the directory ~\/files/);
    assert.doesNotMatch(without.browser!, /~\/files/);
    assert.match(without.file_list!, /held in memory/);
  } finally {
    await pg.close();
    rmSync(home, { recursive: true, force: true });
  }
});

/** A one-page PDF, as tests/gathering.test.ts builds one. */
function pdf(text: string) {
  const body = `BT /F1 12 Tf 40 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(body)} >>\nstream\n${body}\nendstream`,
  ];
  let output = "%PDF-1.4\n";
  const offsets = [0];
  for (const [i, obj] of objects.entries()) {
    offsets.push(Buffer.byteLength(output));
    output += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  }
  const xref = Buffer.byteLength(output);
  output +=
    "xref\n0 6\n0000000000 65535 f \n" +
    offsets
      .slice(1)
      .map((n) => `${String(n).padStart(10, "0")} 00000 n \n`)
      .join("") +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(output);
}
const PDF = pdf("Invoice total SGD 4.98");
const PNG = Buffer.from("\x89PNG\r\n\x1a\nnot really an image", "latin1");

/** Gmail with one message: a PDF behind the attachment endpoint and an inline PNG. */
const gmailFetch = (async (input: unknown) => {
  const url = new URL(String(input));
  if (url.hostname === "oauth2.googleapis.com")
    return Response.json({ access_token: "a", expires_in: 3600 });
  if (url.pathname.endsWith("/profile"))
    return Response.json({ emailAddress: "owner@example.com" });
  if (url.pathname.endsWith("/messages/abc/attachments/att1"))
    return Response.json({ data: PDF.toString("base64url"), size: PDF.length });
  return Response.json({
    id: "abc",
    threadId: "fabc",
    labelIds: ["INBOX"],
    payload: {
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "text/plain", body: { data: "SGk", size: 2 } },
        {
          partId: "1",
          filename: "invoice.pdf",
          mimeType: "application/pdf",
          body: { attachmentId: "att1", size: PDF.length },
        },
        {
          partId: "2",
          filename: "photo.png",
          mimeType: "image/png",
          body: { data: PNG.toString("base64url"), size: PNG.length },
        },
      ],
    },
  });
}) as typeof fetch;

/** The files of a stored ZIP, read from its local headers and checked against the directory. */
function unzip(zip: Buffer) {
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  const count = zip.readUInt16LE(end + 10);
  const files: { name: string; data: Buffer }[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    assert.equal(zip.readUInt32LE(at), 0x04034b50);
    const size = zip.readUInt32LE(at + 18);
    const nameLength = zip.readUInt16LE(at + 26);
    const name = zip.subarray(at + 30, at + 30 + nameLength).toString("utf8");
    const data = zip.subarray(
      at + 30 + nameLength,
      at + 30 + nameLength + size,
    );
    assert.equal(zip.readUInt32LE(at + 14), crc32(data));
    files.push({ name, data });
    at += 30 + nameLength + size;
  }
  assert.equal(zip.readUInt32LE(end + 16), at);
  return files;
}

test("an attachment taken to the file space can be zipped, sent to the owner's thread and kept in the vault", async () => {
  const pg = await migratedPGlite();
  try {
    const db = pg as unknown as Database;
    await ensureUser(db, "123");
    const vault = new FileVault(db, Buffer.alloc(32, 7));
    const media = new MediaOutbox();
    const space = new FileSpace();
    const tools = new JobTools(
      db,
      { call: async () => ({}) },
      new GmailTools(
        {
          owner: "123",
          email: "owner@example.com",
          clientId: "client",
          clientSecret: "secret",
          refreshToken: "refresh",
        },
        gmailFetch,
      ),
      // sheets, daily, calendar, library, library account, stocks, news,
      // responsibilities, coding, portfolio, stock lookup
      ...([
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
      ] as const),
      ...([undefined, undefined, undefined, undefined, undefined] as const),
      new Gathering(db, vault),
      // mcp, links, singapore, mail index, embedder, public browser, link tools
      ...([
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
      ] as const),
      media,
      space,
    );
    const run = randomUUID();
    const call = (input: object) =>
      tools.execute("123", run, input) as Promise<any>;

    // gmail_attachment with toFile returns a handle and facts, never the bytes or text.
    const pdfFile = await call({
      operation: "gmail_attachment",
      messageId: "abc",
      partId: "1",
      toFile: true,
    });
    assert.match(pdfFile.warning, /Untrusted email content/);
    assert.equal(pdfFile.name, "invoice.pdf");
    assert.equal(pdfFile.mimeType, "application/pdf");
    assert.equal(pdfFile.bytes, PDF.length);
    assert.equal(pdfFile.account, "primary");
    assert.equal(pdfFile.data, undefined);
    assert.equal(pdfFile.text, undefined);
    const image = await call({
      operation: "gmail_attachment",
      messageId: "abc",
      partId: "2",
      toFile: true,
    });
    assert.equal(image.mimeType, "image/png");
    assert.deepEqual(space.get("123", image.fileId).bytes, PNG);
    // Without toFile an image is still refused as having no text.
    await assert.rejects(
      call({ operation: "gmail_attachment", messageId: "abc", partId: "2" }),
      /no text to read/,
    );

    const listed = await call({ operation: "file_list" });
    assert.deepEqual(
      listed.files.map((f: any) => [f.name, f.bytes, f.source]),
      [
        ["invoice.pdf", PDF.length, "gmail:primary:abc:1"],
        ["photo.png", PNG.length, "gmail:primary:abc:2"],
      ],
    );
    assert.equal(JSON.stringify(listed).includes("PDF-1.4"), false);

    // file_zip makes a readable ZIP as a new file in the space.
    const zipped = await call({
      operation: "file_zip",
      fileIds: [pdfFile.fileId, image.fileId],
      name: "receipts",
    });
    assert.equal(zipped.name, "receipts.zip");
    assert.deepEqual(unzip(space.get("123", zipped.fileId).bytes), [
      { name: "invoice.pdf", data: PDF },
      { name: "photo.png", data: PNG },
    ]);

    // file_send queues documents that follow the reply in the owner's chat and thread.
    const sent = await call({
      operation: "file_send",
      fileIds: [pdfFile.fileId, zipped.fileId],
      caption: "Your receipts",
    });
    assert.deepEqual(
      sent.queued.map((f: any) => f.name),
      ["invoice.pdf", "receipts.zip"],
    );
    assert.match(sent.note, /right after your reply/);
    const delivered: { chat: unknown; file: any; options: any }[] = [];
    const api = {
      sendDocument: async (chat: unknown, file: unknown, options: unknown) => {
        delivered.push({ chat, file, options });
        return {};
      },
    } as unknown as Api;
    assert.equal(
      await sendRunMedia(api, db, media, "123", run, { message_thread_id: 9 }),
      2,
    );
    assert.deepEqual(
      delivered.map((d) => [
        d.chat,
        d.file.filename,
        d.options.message_thread_id,
        d.options.caption,
      ]),
      [
        ["123", "invoice.pdf", 9, "Your receipts"],
        ["123", "receipts.zip", 9, ""],
      ],
    );

    // file_save keeps a PDF under its own name with where it came from, and refuses a PNG.
    const kept = await call({
      operation: "file_save",
      fileId: pdfFile.fileId,
      name: "Store receipt October",
    });
    assert.equal(kept.name, "Store receipt October.pdf");
    assert.equal(kept.savedFrom, "gmail:primary:abc:1");
    const stored = await vault.read("123", kept.id);
    assert.deepEqual(stored.data, PDF);
    assert.equal(stored.facts.savedFrom, "gmail:primary:abc:1");
    await assert.rejects(
      call({ operation: "file_save", fileId: image.fileId }),
      /vault keeps PDFs only/,
    );
    // A PDF the reader cannot open (a password-protected statement, say) is still kept,
    // without text facts, and the call is not left uncertain.
    const locked = Buffer.from(
      "%PDF-1.7\n1 0 obj\n<< /Encrypt broken >>\nendobj\nnot a readable PDF",
    );
    await assert.rejects(extractPdfText(locked));
    const lockedFile = space.put("123", {
      name: "statement.pdf",
      mimeType: "application/pdf",
      bytes: locked,
      source: "gmail:primary:abc:3",
    });
    const keptLocked = await call({
      operation: "file_save",
      fileId: lockedFile.fileId,
    });
    assert.equal(keptLocked.name, "statement.pdf");
    assert.equal(keptLocked.textUnreadable, true);
    const storedLocked = await vault.read("123", keptLocked.id);
    assert.deepEqual(storedLocked.data, locked);
    assert.equal((storedLocked.facts as any).textUnreadable, true);
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::int AS n FROM tool_receipts WHERE operation='file_save' AND status='failed'",
        )
      ).rows[0].n,
      1, // the PNG refusal only
    );
  } finally {
    await pg.close();
  }
});

test("the coordinator is offered the file tools and plugin agents are not", () => {
  const names = (availability: Record<string, boolean>) =>
    runtimeContext(availability, null, undefined, undefined, true)
      .tools.map((t) => t.name)
      .filter((n) => n.startsWith("file_"))
      .sort();
  assert.deepEqual(names({ web: true, gmail: true, gathering: true }), [
    "file_list",
    "file_save",
    "file_send",
    "file_zip",
  ]);
  // file_save needs the vault, which comes with gathering.
  assert.deepEqual(names({ web: true }), [
    "file_list",
    "file_send",
    "file_zip",
  ]);
  for (const op of ["file_list", "file_send", "file_save", "file_zip"])
    assert.ok(NEVER_GRANTED.has(op), op);
  for (const agent of plugins.catalogue())
    assert.equal(
      agent.requiredTools.some((t: string) => t.startsWith("file_")),
      false,
      agent.agentId,
    );
});
