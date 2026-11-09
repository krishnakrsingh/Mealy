const test = require("node:test");
const assert = require("node:assert/strict");

const escpos = require("../../src/services/escpos.service");
const formatter = require("../../src/services/print_formatter.service");
const pool = require("../../src/db/pool");
const printJobService = require("../../src/services/print_job.service");

const { EscposBuilder, encodeText, renderDocument } = escpos;

const ESC = 0x1b;
const GS = 0x1d;

function containsCommandByte(buffer, byte) {
  // Count injected command sequences that only user text could create.
  // The renderer intentionally emits ESC/GS for styles/cuts, so callers
  // assert on the text segment with the payload only. This helper counts
  // raw bytes in a text-only builder buffer (no styles/cuts emitted).
  return [...buffer].includes(byte);
}

/* -------------------------------------------------------------------------- */
/* ESC-POS injection                                                          */
/* -------------------------------------------------------------------------- */

test("print security: escpos text() strips ESC and GS control bytes", () => {
  const builder = new EscposBuilder();
  builder.text("Paneer\x1b@\x1dV\x00");
  const bytes = builder.build();
  // Initialise/cut commands are only emitted by explicit builder methods;
  // a text-only buffer must contain no ESC/GS/NUL at all.
  assert.equal(containsCommandByte(bytes, ESC), false, "ESC must not survive");
  assert.equal(containsCommandByte(bytes, GS), false, "GS must not survive");
  assert.equal(containsCommandByte(bytes, 0x00), false, "NUL must not survive");
  assert.ok(bytes.includes(0x50), "printable ASCII is preserved (P)");
  assert.ok(bytes.includes(0x6e), "printable ASCII is preserved (n)");
});

test("print security: escpos encodeText() strips control bytes but keeps glyphs", () => {
  assert.deepEqual([...encodeText("\x1b\x1d", "cp437")], []);
  assert.deepEqual([...encodeText("é", "cp437")], [0x82], "code page glyphs survive");
  assert.deepEqual([...encodeText("Hi", "cp437")], [0x48, 0x69]);
});

test("print security: escpos row() and divider() do not amplify injection", () => {
  const builder = new EscposBuilder({ charWidth: 10 });
  builder.row("A\x1bB", "C\x1dD");
  builder.divider("\x1b");
  const bytes = builder.build();
  assert.equal(containsCommandByte(bytes, ESC), false);
  assert.equal(containsCommandByte(bytes, GS), false);
  // Divider falls back to "-" when the supplied char is a command byte.
  assert.ok(bytes.includes(0x2d), "fallback divider char is printed");
});

test("print security: renderDocument strips injected commands from user blocks", () => {
  const document = {
    blocks: [
      { type: "text", text: "x\x1b@\x1dV\x00 cut" },
      { type: "row", left: "y\x1b", right: "z\x1d" },
      { type: "divider", char: "\x1d" },
    ],
  };
  const buffer = renderDocument(document, { paperSize: 80, encoding: "cp437", cut: "none" });
  // Drop the renderer's trailing feed (ESC d 3); every ESC/GS outside the
  // fixed init/codepage/style preamble would be payload injection.
  const trimmed = buffer.subarray(0, buffer.length - 3);
  const text = trimmed.toString("latin1");
  const bodyStart = text.indexOf("x");
  const body = text.slice(bodyStart);
  assert.equal(body.includes("\x1b"), false, "no ESC in rendered body");
  assert.equal(body.includes("\x1d"), false, "no GS in rendered body");
  assert.ok(body.includes("cut"), "printable tail survives");
});

test("print security: formatter strips controls from titles/notes/customer/table", () => {
  const document = formatter.formatReceipt(
    {
      store: { name: "A\x1b\x1dB" },
      order: { id: 1, token_no: 1, customer_name: "C\x1bD", table_title: "T\x1d1" },
      items: [{ title: "Paneer\x1b\x1d", quantity: 1, price_minor: 100, notes: "spicy\x1b@burn" }],
      subtotal_minor: 100,
      total_minor: 100,
    },
    { width: 42 }
  );
  const joined = document.lines.join("\n");
  assert.equal(joined.includes("\x1b"), false);
  assert.equal(joined.includes("\x1d"), false);
  assert.ok(joined.includes("Paneer"), "printable title survives");
  assert.ok(joined.includes("spicy"), "printable note survives");
  assert.ok(joined.includes("Customer: CD"), "customer name survives sanitised");
});

test("print security: formatter KOT strips controls from station/items/notes", () => {
  const document = formatter.formatKot(
    {
      station: { id: 1, name: "Grill\x1b", code: "G" },
      order: { id: 1, token_no: 1 },
      batch: { kot_number: "K\x1d1" },
      items: [{ title: "Tikka\x1b", quantity: 1, notes: "no\x1d onion" }],
    },
    { width: 42 }
  );
  const joined = document.lines.join("\n");
  assert.equal(joined.includes("\x1b"), false);
  assert.equal(joined.includes("\x1d"), false);
  assert.ok(joined.includes("Tikka"));
});

test("print security: formatter keeps clean printable output unchanged", () => {
  const document = formatter.formatReceipt(
    {
      store: { name: "RestroPro" },
      order: { id: 1, token_no: 1, customer_name: "Ravi", table_title: "T-4" },
      items: [{ title: "Paneer Butter Masala", quantity: 1, price_minor: 25000 }],
      subtotal_minor: 25000,
      total_minor: 25000,
    },
    { width: 42 }
  );
  assert.ok(document.lines.includes("RestroPro"));
  assert.ok(document.lines.some((l) => l.includes("1 x Paneer Butter Masala")));
});

/* -------------------------------------------------------------------------- */
/* Print job idempotency + claim races                                        */
/* -------------------------------------------------------------------------- */

/**
 * Minimal in-memory print_jobs stub that understands the statements used by
 * completePrintJob / retryPrintJob / pickBrowserJobs.
 */
function installPrintJobsStub(rows) {
  const calls = [];
  const state = rows.map((r) => ({ ...r }));
  const find = (id, tenantId) => state.find((r) => Number(r.id) === Number(id) && Number(r.tenant_id) === Number(tenantId));

  async function run(sql, params = []) {
    calls.push({ sql: String(sql), params });
    const text = String(sql);

    // Transactional SELECT ... FOR UPDATE (complete / retry)
    if (text.includes("FROM print_jobs") && text.includes("FOR UPDATE") && text.includes("WHERE id = ?")) {
      const row = find(params[0], params[1]);
      return row ? [{ ...row }] : [];
    }

    // Browser pick SELECT ... FOR UPDATE (no id)
    if (text.includes("FROM print_jobs") && text.includes("FOR UPDATE")) {
      const limit = Number(params[params.length - 1]) || 5;
      return state
        .filter((r) => Number(r.tenant_id) === Number(params[0]) && r.status === "queued")
        .sort((a, b) => Number(a.id) - Number(b.id))
        .slice(0, limit)
        .map((r) => ({ ...r }));
    }

    // Complete outcome UPDATE
    if (text.includes("SET status = ?, attempts = ?, last_error = ?")) {
      const [status, attempts, lastError, printedAt, nextRetryAt, jobId, tenantId] = params;
      const row = find(jobId, tenantId);
      if (row && row.status !== "completed") {
        row.status = status;
        row.attempts = attempts;
        row.last_error = lastError;
        row.printed_at = printedAt;
        row.next_retry_at = nextRetryAt;
        return { affectedRows: 1 };
      }
      return { affectedRows: 0 };
    }

    // Browser pick claiming UPDATE (guard on UPDATE: JOB_COLUMNS also
    // contains the column name in plain SELECTs)
    if (text.includes("UPDATE print_jobs") && text.includes("browser_picked_at")) {
      const tenantId = params[0];
      const ids = params.slice(1).map(Number);
      let affected = 0;
      for (const row of state) {
        if (Number(row.tenant_id) === Number(tenantId) && ids.includes(Number(row.id)) && row.status === "queued") {
          row.status = "printing";
          row.attempts = (Number(row.attempts) || 0) + 1;
          affected += 1;
        }
      }
      return { affectedRows: affected };
    }

    // Retry UPDATE
    if (text.includes("last_error = NULL") && text.includes("max_attempts = ?")) {
      const [newMax, jobId, tenantId] = params;
      const row = find(jobId, tenantId);
      if (row && (row.status === "queued" || row.status === "failed")) {
        row.status = "queued";
        row.last_error = null;
        row.next_retry_at = null;
        row.max_attempts = newMax;
        return { affectedRows: 1 };
      }
      return { affectedRows: 0 };
    }

    // Plain SELECT by id (getPrintJob via queryOne)
    if (text.includes("FROM print_jobs") && text.includes("WHERE id = ?")) {
      const row = find(params[0], params[1]);
      return row ? [{ ...row }] : [];
    }

    return [];
  }

  pool.setPool({
    query: async (sql, params) => {
      const rowsResult = await run(sql, params);
      // Pool query() unwraps to rows for SELECTs; UPDATEs return OkPacket.
      if (rowsResult && !Array.isArray(rowsResult) && typeof rowsResult.affectedRows === "number") {
        return rowsResult;
      }
      return rowsResult;
    },
    queryOne: async (sql, params) => {
      const rowsResult = await run(sql, params);
      return Array.isArray(rowsResult) && rowsResult.length ? rowsResult[0] : null;
    },
    withTransaction: async (fn) => fn({ query: async (sql, params) => [await run(sql, params)] }),
  });

  return { calls, state };
}

test("print security: pickBrowserJobs claims rows under FOR UPDATE in a transaction", async () => {
  const stub = installPrintJobsStub([
    { id: 1, tenant_id: 1, status: "queued", attempts: 0, max_attempts: 3, payload: "AA==", document_data: null, printer_id: null },
  ]);
  try {
    const jobs = await printJobService.pickBrowserJobs(1, { limit: 5 });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].id, 1);
    assert.ok(
      stub.calls.some((c) => c.sql.includes("FOR UPDATE")),
      "browser pick must use SELECT ... FOR UPDATE"
    );
    assert.equal(stub.state[0].status, "printing", "job is claimed");
    assert.equal(stub.state[0].attempts, 1);
  } finally {
    pool.setPool(null);
  }
});

test("print security: completePrintJob never flips a completed job back to queued", async () => {
  const stub = installPrintJobsStub([
    { id: 7, tenant_id: 1, status: "completed", attempts: 1, max_attempts: 3, payload: "AA==", job_type: "receipt" },
  ]);
  try {
    const job = await printJobService.completePrintJob(1, 7, { success: false, error: "late failure" });
    assert.equal(job.status, "completed", "completed is terminal");
    assert.equal(stub.state[0].status, "completed");
    assert.ok(
      stub.calls.some((c) => c.sql.includes("FOR UPDATE")),
      "completion must lock the row"
    );
  } finally {
    pool.setPool(null);
  }
});

test("print security: completeBrowserJob never flips a completed job back to queued", async () => {
  const stub = installPrintJobsStub([
    { id: 8, tenant_id: 1, status: "completed", attempts: 1, max_attempts: 3, payload: "AA==", job_type: "receipt" },
  ]);
  try {
    const job = await printJobService.completeBrowserJob(1, 8, { success: false, error: "late failure" });
    assert.equal(job.status, "completed");
    assert.equal(stub.state[0].status, "completed");
  } finally {
    pool.setPool(null);
  }
});

test("print security: completePrintJob still records a genuine failure", async () => {
  const stub = installPrintJobsStub([
    { id: 9, tenant_id: 1, status: "printing", attempts: 1, max_attempts: 3, payload: "AA==", job_type: "receipt" },
  ]);
  try {
    const job = await printJobService.completePrintJob(1, 9, { success: false, error: "paper jam" });
    assert.equal(job.status, "queued", "a printing failure returns to the queue while budget remains");
    assert.equal(stub.state[0].last_error, "paper jam");
  } finally {
    pool.setPool(null);
  }
});

test("print security: retryPrintJob requires a reason", async () => {
  const stub = installPrintJobsStub([
    { id: 11, tenant_id: 1, status: "failed", attempts: 3, max_attempts: 3, payload: "AA==" },
  ]);
  try {
    await assert.rejects(() => printJobService.retryPrintJob(1, 11), (error) => error.code === "RETRY_REASON_REQUIRED");
    await assert.rejects(
      () => printJobService.retryPrintJob(1, 11, { reason: "   " }),
      (error) => error.code === "RETRY_REASON_REQUIRED"
    );
    assert.equal(stub.state[0].status, "failed", "missing reason must not requeue");
  } finally {
    pool.setPool(null);
  }
});

test("print security: retryPrintJob caps the attempt budget", async () => {
  const stub = installPrintJobsStub([
    { id: 12, tenant_id: 1, status: "failed", attempts: 9, max_attempts: 10, payload: "AA==" },
  ]);
  try {
    const job = await printJobService.retryPrintJob(1, 12, { reason: "paper reloaded" });
    assert.equal(job.status, "queued");
    assert.ok(job.max_attempts <= printJobService.MAX_TOTAL_ATTEMPTS, "max_attempts is capped");
    // The hard ceiling: a job already at MAX_TOTAL_ATTEMPTS cannot be retried.
    stub.state[0].attempts = printJobService.MAX_TOTAL_ATTEMPTS;
    stub.state[0].status = "failed";
    await assert.rejects(
      () => printJobService.retryPrintJob(1, 12, { reason: "again" }),
      (error) => error.code === "PRINT_JOB_RETRY_LIMIT"
    );
  } finally {
    pool.setPool(null);
  }
});

test("print security: retryPrintJob cannot resurrect a completed job", async () => {
  const stub = installPrintJobsStub([
    { id: 13, tenant_id: 1, status: "completed", attempts: 1, max_attempts: 3, payload: "AA==" },
  ]);
  try {
    await assert.rejects(
      () => printJobService.retryPrintJob(1, 13, { reason: "duplicate" }),
      (error) => error.code === "PRINT_JOB_NOT_RETRYABLE"
    );
    assert.equal(stub.state[0].status, "completed");
  } finally {
    pool.setPool(null);
  }
});
