import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { migratedPGlite } from "./helpers/pglite.js";
import { Gathering } from "../src/gathering/controller.js";
import { FileVault } from "../src/gathering/vault.js";
import { action } from "../src/gathering/schema.js";
import { SpamOrTrashMessage } from "../src/tool-errors.js";
import { ensureUser, type Database } from "../src/db.js";
import { WorkTools } from "../src/work.js";
import { collectionZip, crc32 } from "../src/gathering/zip.js";
import { invoiceFacts, privateInvoiceIntake } from "../src/gathering/facts.js";
import { publicAddress, readUrl } from "../src/browser/policy.js";
import { SubscriptionTools } from "../src/subscriptions.js";
let pg: PGlite, db: Database, vault: FileVault, gather: Gathering;
function pdf(text: string) {
  const body = `BT /F1 12 Tf 40 720 Td (${text.replace(/[\\()]/g, (c) => "\\" + c)}) Tj ET`;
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
before(async () => {
  pg = await migratedPGlite();
  db = pg as unknown as Database;
  vault = new FileVault(db, Buffer.alloc(32, 7));
  gather = new Gathering(db, vault);
  await ensureUser(db, "alice");
  await ensureUser(db, "bob");
});
after(async () => pg.close());
async function turn(user = "alice", request = "Gather invoices") {
  const run = randomUUID();
  await db.query(
    "INSERT INTO work_turns(run_id,user_id,request) VALUES($1,$2,$3)",
    [run, user, request],
  );
  return run;
}
async function fixture(
  label = "ChatGPT",
  month = "2026-09",
  text = "OpenAI ChatGPT Invoice number INV-001 Invoice date September 5, 2026 USD 20.00",
) {
  const f = await vault.put(
    "alice",
    await vault.prepare("alice", "original.pdf", pdf(text)),
  );
  const run = await turn("alice", "Gather invoice " + f.id);
  const c = await gather.call(
    "alice",
    run,
    action.parse({
      operation: "gather_start",
      requestKey: randomUUID(),
      objective: "Gather the selected invoice",
      targets: [{ key: "one", label, month }],
      sources: ["provided"],
      providedFiles: [f.id],
    }),
  );
  return { f, run, c };
}
test("PDF clues keep dates and amounts without payer/card/address content", () => {
  const f = invoiceFacts(
    "OpenAI ChatGPT Invoice number INV-7 September 5, 2026 USD 20.00 Bill to Alex Private 123 Main Street Account 1234567890 Card 4111 1111 1111 1111",
    1,
    false,
    ["ChatGPT"],
  );
  const text = JSON.stringify(f);
  assert.deepEqual(f.issuerLabels, ["ChatGPT"]);
  assert.ok(f.dates.includes("2026-09-05"));
  assert.doesNotMatch(text, /Alex Private|Main Street|1234567890|4111/);
  const service = invoiceFacts(
    "DigitalOcean Final invoice for September 2026 billing period Invoice date October 1, 2026 USD 12.00",
    1,
    false,
    ["DigitalOcean"],
  );
  assert.ok(service.serviceMonths.includes("2026-09"));
});
test("a PDF goes to the private vault on the owner's word or an active collection, not on its content alone", () => {
  // Journal 219: two uncaptioned travel PDFs with invoice-like content went to the vault,
  // and the document reader could not open them.
  const invoiceLike = invoiceFacts(
    "Invoice number INV-42 Booking reference ZX81 Departure December 14, 2026 Return December 20, 2026 Total USD 640.00",
    1,
    false,
    [],
  );
  assert.ok(invoiceLike.invoiceHeading && invoiceLike.amounts.length > 0);
  assert.equal(privateInvoiceIntake("", invoiceLike, false), false);
  assert.equal(
    privateInvoiceIntake("put these dates in my calendar", invoiceLike, false),
    false,
  );
  assert.equal(privateInvoiceIntake("", invoiceLike, true), true);
  assert.equal(
    privateInvoiceIntake("here is the invoice", invoiceLike, false),
    true,
  );
  assert.equal(privateInvoiceIntake("my resume", invoiceLike, false), false);
});
test("vault stores encrypted bytes, enforces owner binding and deduplicates exact PDFs", async () => {
  const f = await vault.prepare(
    "alice",
    "123 Main Street.pdf",
    pdf(
      "OpenAI ChatGPT Invoice number INV-99 September 5, 2026 USD 20.00 4111111111111111",
    ),
  );
  const a = await vault.put("alice", f),
    b = await vault.put("alice", f);
  assert.equal(a.id, b.id);
  assert.match(a.name, /^invoice-[a-f0-9]{16}\.pdf$/);
  const row = (
    await db.query("SELECT encrypted,facts FROM file_artifacts WHERE id=$1", [
      a.id,
    ])
  ).rows[0];
  assert.equal(
    Buffer.from(row.encrypted).includes(Buffer.from("4111111111111111")),
    false,
  );
  await assert.rejects(() => vault.read("bob", a.id), /unavailable/);
  assert.ok(
    (await vault.read("alice", a.id)).data.includes(Buffer.from("Invoice")),
  );
});
test("collection capture, scope coverage and completion are distinct and idempotent", async () => {
  const { f, run, c } = await fixture();
  const requestKey = randomUUID(),
    capture = action.parse({
      operation: "gather_capture",
      id: c.id,
      targetKey: "one",
      requestKey,
      source: { kind: "provided", artifactId: f.id },
    });
  const captured = await gather.call("alice", run, capture);
  assert.equal(captured.artifactId, f.id);
  assert.equal((await gather.call("alice", run, capture)).duplicate, true);
  await assert.rejects(
    () =>
      gather.call(
        "alice",
        run,
        action.parse({ ...capture, targetKey: "other" }),
      ),
    /Request key/,
  );
  await assert.rejects(() => gather.call("bob", awaitRun(), capture));
  function awaitRun() {
    return randomUUID();
  }
  const match = action.parse({
    operation: "gather_match",
    id: c.id,
    targetKey: "one",
    requestKey: randomUUID(),
    artifactId: f.id,
    date: "2026-09-05",
    dateBasis: "invoice_date",
  });
  await gather.call("alice", run, match);
  assert.equal((await gather.status("alice", c.id)).counts.covered, 0);
  assert.equal(
    (
      await gather.call(
        "alice",
        run,
        action.parse({
          operation: "gather_finish",
          id: c.id,
          requestKey: randomUUID(),
        }),
      )
    ).complete,
    false,
  );
  await gather.call(
    "alice",
    run,
    action.parse({
      operation: "gather_check",
      id: c.id,
      targetKey: "one",
      requestKey: randomUUID(),
      source: "provided",
    }),
  );
  assert.equal((await gather.status("alice", c.id)).counts.covered, 1);
  const finished = await gather.call(
    "alice",
    run,
    action.parse({
      operation: "gather_finish",
      id: c.id,
      requestKey: randomUUID(),
    }),
  );
  assert.equal(finished.complete, true);
  assert.equal(
    (await new WorkTools(db).snapshot("alice", c.taskId))?.task.status,
    "done",
  );
});
test("cross-task capture and invented document dates are refused", async () => {
  const { f, run, c } = await fixture();
  await assert.rejects(
    async () =>
      gather.call(
        "alice",
        await turn(),
        action.parse({
          operation: "gather_capture",
          id: c.id,
          targetKey: "one",
          requestKey: randomUUID(),
          source: { kind: "provided", artifactId: f.id },
        }),
      ),
    /not active/,
  );
  await gather.call(
    "alice",
    run,
    action.parse({
      operation: "gather_capture",
      id: c.id,
      targetKey: "one",
      requestKey: randomUUID(),
      source: { kind: "provided", artifactId: f.id },
    }),
  );
  await assert.rejects(
    () =>
      gather.call(
        "alice",
        run,
        action.parse({
          operation: "gather_match",
          id: c.id,
          targetKey: "one",
          requestKey: randomUUID(),
          artifactId: f.id,
          date: "2026-09-20",
          dateBasis: "invoice_date",
        }),
      ),
    /recorded/,
  );
  await assert.rejects(
    () =>
      new WorkTools(db).call("alice", run, {
        operation: "work_step",
        id: c.taskId,
        key: "one",
        status: "done",
        result: "pretend",
        proofs: [],
      }),
    /host-checked/,
  );
});
test("owner scope revision preserves files while invalidating old scope proofs", async () => {
  const { f, run, c } = await fixture();
  await gather.call(
    "alice",
    run,
    action.parse({
      operation: "gather_capture",
      id: c.id,
      targetKey: "one",
      requestKey: randomUUID(),
      source: { kind: "provided", artifactId: f.id },
    }),
  );
  await gather.call(
    "alice",
    run,
    action.parse({
      operation: "gather_match",
      id: c.id,
      targetKey: "one",
      requestKey: randomUUID(),
      artifactId: f.id,
      date: "2026-09-05",
      dateBasis: "invoice_date",
    }),
  );
  const revised = await gather.call(
    "alice",
    run,
    action.parse({
      operation: "gather_revise",
      id: c.id,
      baseRevision: 1,
      requestKey: randomUUID(),
      objective: "Gather October instead",
      targets: [{ key: "one", label: "ChatGPT", month: "2026-10" }],
      sources: ["provided"],
      providedFiles: [f.id],
    }),
  );
  assert.equal(revised.revision, 2);
  const snapshot = await gather.status("alice", c.id);
  assert.equal(snapshot.counts.covered, 0);
  assert.equal(snapshot.targets[0]?.month, "2026-10");
  assert.equal(snapshot.targets[0]?.state, "pending");
  assert.equal(snapshot.counts.expected, 1);
  assert.equal(snapshot.targets[0]?.files.length, 0);
  assert.ok(await vault.read("alice", f.id));
  await assert.rejects(
    () =>
      gather.call(
        "alice",
        run,
        action.parse({
          operation: "gather_match",
          id: c.id,
          targetKey: "one",
          requestKey: randomUUID(),
          artifactId: f.id,
          date: "2026-10-05",
          dateBasis: "invoice_date",
        }),
      ),
    /recorded/,
  );
});
test("service-period months can be matched without inventing an invoice day", async () => {
  const { f, run, c } = await fixture(
    "DigitalOcean",
    "2026-09",
    "DigitalOcean Invoice number DO-9 Final invoice for September 2026 billing period Invoice date October 1, 2026 USD 12.00",
  );
  await gather.call(
    "alice",
    run,
    action.parse({
      operation: "gather_revise",
      id: c.id,
      baseRevision: 1,
      requestKey: randomUUID(),
      objective: "Gather September usage",
      targets: [
        {
          key: "one",
          label: "DigitalOcean",
          month: "2026-09",
          dateBasis: "service_period",
        },
      ],
      sources: ["provided"],
      providedFiles: [f.id],
    }),
  );
  await gather.call(
    "alice",
    run,
    action.parse({
      operation: "gather_capture",
      id: c.id,
      targetKey: "one",
      requestKey: randomUUID(),
      source: { kind: "provided", artifactId: f.id },
    }),
  );
  await gather.call(
    "alice",
    run,
    action.parse({
      operation: "gather_match",
      id: c.id,
      targetKey: "one",
      requestKey: randomUUID(),
      artifactId: f.id,
      date: "2026-09",
      dateBasis: "service_period",
    }),
  );
  assert.equal(
    (await gather.status("alice", c.id)).targets[0]?.files[0]?.date,
    "2026-09",
  );
});
test("ZIP contains only current-scope matched files and correct CRCs", async () => {
  const { f, run, c } = await fixture();
  await gather.call(
    "alice",
    run,
    action.parse({
      operation: "gather_capture",
      id: c.id,
      targetKey: "one",
      requestKey: randomUUID(),
      source: { kind: "provided", artifactId: f.id },
    }),
  );
  const empty = Buffer.concat(
    await Array.fromAsync(collectionZip(gather, "alice", c.id)),
  );
  assert.equal(empty.readUInt16LE(8), 0);
  await gather.call(
    "alice",
    run,
    action.parse({
      operation: "gather_match",
      id: c.id,
      targetKey: "one",
      requestKey: randomUUID(),
      artifactId: f.id,
      date: "2026-09-05",
      dateBasis: "invoice_date",
    }),
  );
  const zip = Buffer.concat(
    await Array.fromAsync(collectionZip(gather, "alice", c.id)),
  );
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  const raw = await vault.read("alice", f.id);
  assert.equal(zip.readUInt32LE(14), crc32(raw.data));
});
test("public egress and agent navigation refuse private/special ranges and account actions", () => {
  for (const ip of [
    "127.0.0.1",
    "10.0.0.1",
    "169.254.169.254",
    "172.16.0.2",
    "192.168.0.1",
    "100.64.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "::1",
    "fc00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "2001:db8::1",
    "2002:7f00:1::1",
  ])
    assert.equal(publicAddress(ip), false, ip);
  for (const ip of ["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111"])
    assert.equal(publicAddress(ip), true, ip);
  for (const url of [
    "https://billing.example.com/cancel",
    "https://billing.example.com/a?mutation=delete",
    "https://127.0.0.1/a",
  ])
    assert.throws(() => readUrl(url));
  assert.equal(
    readUrl("https://billing.example.com/invoices"),
    "https://billing.example.com/invoices",
  );
});
test("a match reports the tracked price; only a background pass queues one alert", async () => {
  await db.query(
    "UPDATE work_tasks SET status='done' WHERE user_id='alice' AND status IN ('active','queued','running','paused')",
  );
  const owner = await turn("alice", "Track ChatGPT");
  await new SubscriptionTools(db).call("alice", owner, {
    operation: "subscription_record",
    requestKey: randomUUID(),
    fields: {
      label: "ChatGPT",
      merchant: "OpenAI",
      status: "active",
      amount: "18.00",
      currency: "USD",
    },
  } as any);
  const { f, run, c } = await fixture();
  await gather.call(
    "alice",
    run,
    action.parse({
      operation: "gather_capture",
      id: c.id,
      targetKey: "one",
      requestKey: randomUUID(),
      source: { kind: "provided", artifactId: f.id },
    }),
  );
  const match = () =>
    gather.call(
      "alice",
      run,
      action.parse({
        operation: "gather_match",
        id: c.id,
        targetKey: "one",
        requestKey: randomUUID(),
        artifactId: f.id,
        date: "2026-09-05",
        dateBasis: "invoice_date",
      }),
    );
  const alerts = async () =>
    (
      await db.query(
        "SELECT content FROM daily_schedules WHERE user_id='alice' AND subscription_id IS NULL AND kind='reminder'",
      )
    ).rows;
  const foreground = await match();
  assert.equal(foreground.matched, true);
  assert.equal(foreground.trackerPriceCheck.status, "differs");
  assert.equal(foreground.trackerPriceCheck.alertQueued, false);
  assert.equal((await alerts()).length, 0);
  await db.query("UPDATE work_turns SET background=true WHERE run_id=$1", [
    run,
  ]);
  assert.equal((await match()).trackerPriceCheck.alertQueued, true);
  assert.equal((await match()).trackerPriceCheck.alertQueued, false);
  const queued = await alerts();
  assert.equal(queued.length, 1);
  assert.match(
    queued[0].content,
    /ChatGPT: possible price change.*18\.00 USD.*20\.00 USD/,
  );
  await db.query("UPDATE work_tasks SET status='done' WHERE id=$1", [c.taskId]);
});
test("gathering never takes spam or trash: rows are dropped, a metadata-less row is checked at inspection, coverage and pages still hold", async () => {
  // Gmail honours in:spam in a query even inside quotes (measured, journal 204), so a
  // target label can pull spam in; the host filters by folder instead.
  const searched: unknown[] = [];
  const gmail = {
    async call(...a: unknown[]) {
      searched.push(a[2]);
      return a[3] === "p2"
        ? { results: [{ id: "e2", threadId: "f2", folder: "spam" }] }
        : {
            results: [
              { id: "a1", threadId: "f1", folder: "inbox", subject: "Invoice" },
              { id: "b1", threadId: "f1", folder: "spam", subject: "Invoice" },
              { id: "c1", threadId: "f1", folder: "trash", subject: "Invoice" },
              {
                id: "d1",
                threadId: "f1",
                detail: "not retrieved: unavailable",
              },
            ],
            nextPageToken: "p2",
          };
    },
    async attachmentInfo(_user: string, id: string) {
      // d1's folder was unknown from the search; the message itself says spam.
      if (id === "d1") throw new SpamOrTrashMessage("spam");
      return [];
    },
    async attachmentBytes(_user: string, id: string): Promise<never> {
      throw id === "d1" ? new SpamOrTrashMessage("spam") : new Error("unused");
    },
  };
  const g = new Gathering(db, vault, gmail as any);
  const run = await turn("alice", "Gather invoices from email");
  const c = await g.call(
    "alice",
    run,
    action.parse({
      operation: "gather_start",
      requestKey: randomUUID(),
      objective: "Gather the September invoice from email",
      targets: [{ key: "one", label: "Acme in:spam", month: "2026-09" }],
      sources: ["email"],
      mailboxes: ["primary"],
    }),
  );
  const search = (pageToken?: string) =>
    g.call(
      "alice",
      run,
      action.parse({
        operation: "gather_search",
        id: c.id,
        targetKey: "one",
        account: "primary",
        ...(pageToken ? { pageToken } : {}),
      }),
    );
  const first = await search();
  assert.match(String(searched[0]), /in:spam/);
  assert.deepEqual(
    first.results.map((r: any) => r.id),
    ["a1", "d1"],
  );
  assert.match(first.notice, /2 spam or trash messages were left out/);
  const recorded = (
    await db.query("SELECT metadata FROM gather_attempts WHERE id=$1", [
      first.attemptId,
    ])
  ).rows[0].metadata;
  assert.deepEqual(recorded.messageIds, ["a1", "d1"]);
  assert.equal(recorded.excludedSpamTrash, 2);
  assert.equal(recorded.nextPageToken, "p2");
  const files = (messageId: string) =>
    g.call(
      "alice",
      run,
      action.parse({
        operation: "gather_email_files",
        id: c.id,
        targetKey: "one",
        searchId: first.attemptId,
        messageId,
      }),
    );
  // A dropped row is not a result of the search, so it cannot be inspected or captured.
  await assert.rejects(files("b1"), /not a result of an authorized search/);
  const capture = (messageId: string) =>
    g.call(
      "alice",
      run,
      action.parse({
        operation: "gather_capture",
        id: c.id,
        targetKey: "one",
        requestKey: randomUUID(),
        source: {
          kind: "email",
          searchId: first.attemptId,
          messageId,
          partKey: "0.1",
        },
      }),
    );
  await assert.rejects(capture("c1"), /not a result of an authorized search/);
  // The metadata-less row turns out to be spam: inspected with no files, never captured.
  const unknown = await files("d1");
  assert.deepEqual(unknown.files, []);
  assert.match(unknown.notice, /in spam/);
  await assert.rejects(capture("d1"), /spam or trash/);
  await files("a1");
  const check = () =>
    g.call(
      "alice",
      run,
      action.parse({
        operation: "gather_check",
        id: c.id,
        targetKey: "one",
        requestKey: randomUUID(),
        source: "email",
      }),
    );
  // Pagination still has to be followed, though page 2 holds only spam.
  await assert.rejects(check(), /remaining scoped email pages/);
  const second = await search("p2");
  assert.deepEqual(second.results, []);
  assert.match(second.notice, /1 spam or trash message was left out/);
  assert.equal((await check()).checked, true);
});

test("gather_search keeps its ten-hit page and its query text unrewritten", async () => {
  const calls: unknown[][] = [];
  const gmail = {
    async call(...a: unknown[]) {
      calls.push(a);
      return { results: [] };
    },
    async attachmentInfo() {
      return [];
    },
    async attachmentBytes(): Promise<never> {
      throw new Error("unused");
    },
  };
  const g = new Gathering(db, vault, gmail as any);
  const run = await turn("alice", "Gather invoices from email");
  const c = await g.call(
    "alice",
    run,
    action.parse({
      operation: "gather_start",
      requestKey: randomUUID(),
      objective: "Gather the September invoice from email",
      targets: [{ key: "one", label: "ChatGPT", month: "2026-09" }],
      sources: ["email"],
      mailboxes: ["primary"],
    }),
  );
  await g.call(
    "alice",
    run,
    action.parse({
      operation: "gather_search",
      id: c.id,
      targetKey: "one",
      account: "primary",
      query: "receipt",
    }),
  );
  assert.equal(calls.length, 1);
  const [user, operation, query, pageToken, , account, options] = calls[0]!;
  assert.equal(user, "alice");
  assert.equal(operation, "gmail_search");
  assert.match(String(query), /^after:\d+ before:\d+ .*receipt$/);
  assert.equal(pageToken, undefined);
  assert.equal(account, "primary");
  assert.deepEqual(options, {
    pageSize: 10,
    singaporeDates: false,
    spamTrash: false,
  });
  // The model's own words cannot carry an operator: the schema refuses a colon. (A target
  // label can, which is why the host filters spam and trash rows by folder.)
  for (const query of ["in:spam", "receipt in:anywhere", "label:trash"])
    assert.equal(
      action.safeParse({
        operation: "gather_search",
        id: c.id,
        targetKey: "one",
        account: "primary",
        query,
      }).success,
      false,
      query,
    );
  // A target label is model-written too; it reaches Gmail as one quoted phrase, which
  // Gmail still reads operators inside (measured), so quoting is not the spam guard.
  const other = await turn("alice", "Gather invoices from email");
  const odd = await g.call(
    "alice",
    other,
    action.parse({
      operation: "gather_start",
      requestKey: randomUUID(),
      objective: "Gather the September invoice from email",
      targets: [{ key: "two", label: 'Acme" in:spam (x', month: "2026-09" }],
      sources: ["email"],
      mailboxes: ["primary"],
    }),
  );
  await g.call(
    "alice",
    other,
    action.parse({
      operation: "gather_search",
      id: odd.id,
      targetKey: "two",
      account: "primary",
    }),
  );
  assert.match(String(calls.at(-1)![2]), /\{"acme in:spam x"\}/);
});
