const test = require("node:test");
const assert = require("node:assert/strict");

const escpos = require("../../src/services/escpos.service");
const formatter = require("../../src/services/print_formatter.service");
const printJobService = require("../../src/services/print_job.service");

const { renderStripDocument, renderSplitDocuments } = escpos;
const { resolvePrintMode, chooseDocumentSet } = printJobService;

const PARTIAL_CUT = [0x1d, 0x56, 0x01];
const FULL_CUT = [0x1d, 0x56, 0x00];

function countSequence(bytes, seq) {
  let count = 0;
  for (let i = 0; i <= bytes.length - seq.length; i += 1) {
    if (seq.every((value, offset) => bytes[i + offset] === value)) count += 1;
  }
  return count;
}

function indexOfText(buffer, text) {
  return buffer.indexOf(Buffer.from(text, "ascii"));
}

const RECEIPT_DOC = formatter.formatReceipt(
  {
    store: { name: "Test Diner" },
    order: { id: 9, token_no: 42, table_title: "T5" },
    items: [{ title: "Paneer Tikka", quantity: 2, price_minor: 35000 }],
    subtotal_minor: 70000,
    total_minor: 70000,
  },
  { width: 42 }
);

function kotDoc(n) {
  return formatter.formatKot(
    {
      station: { id: 1, name: "Grill", code: "GRILL" },
      order: { id: 9, token_no: 42 },
      batch: { kot_number: `GRILL-20261022-00${n}`, priority: "normal", sent_at: new Date() },
      items: [{ title: `Dish ${n}`, quantity: 1 }],
    },
    { width: 42 }
  );
}

test("print modes: strip mode prints receipt then KOT1 then KOTN with partial cuts between and a full cut at the end", () => {
  const buffer = renderStripDocument([RECEIPT_DOC, kotDoc(1), kotDoc(2)], { paperSize: 80 });
  const bytes = [...buffer];

  // Order: the receipt body appears before the first KOT body, which appears
  // before the second KOT body.
  const receiptAt = indexOfText(buffer, "Thank you");
  const kot1At = indexOfText(buffer, "KOT: GRILL-20261022-001");
  const kot2At = indexOfText(buffer, "KOT: GRILL-20261022-002");
  assert.ok(receiptAt !== -1, "strip contains the receipt body");
  assert.ok(kot1At !== -1, "strip contains KOT 1 body");
  assert.ok(kot2At !== -1, "strip contains KOT 2 body");
  assert.ok(receiptAt < kot1At && kot1At < kot2At, "receipt -> KOT1 -> KOT2 order");

  // One partial cut between each pair of sections (3 sections -> 2 cuts),
  // and exactly one full cut, at the very end.
  assert.equal(countSequence(bytes, PARTIAL_CUT), 2, "partial cuts between sections");
  assert.equal(countSequence(bytes, FULL_CUT), 1, "exactly one full cut");
  assert.deepEqual(bytes.slice(-3), FULL_CUT, "the strip ends with the full cut");
});

test("print modes: strip mode with a single document has no partial cut", () => {
  const buffer = renderStripDocument([RECEIPT_DOC], { paperSize: 80 });
  const bytes = [...buffer];
  assert.equal(countSequence(bytes, PARTIAL_CUT), 0);
  assert.deepEqual(bytes.slice(-3), FULL_CUT);
});

test("print modes: split mode produces one document per print, bill full cut + KOTs partial cut", () => {
  const buffers = renderSplitDocuments([RECEIPT_DOC, kotDoc(1), kotDoc(2)], { paperSize: 80 });
  assert.equal(buffers.length, 3);

  const bill = [...buffers[0]];
  assert.deepEqual(bill.slice(-3), FULL_CUT, "the bill is a full-cut document");
  assert.ok(indexOfText(buffers[0], "Thank you") !== -1, "bill contains the receipt body");
  assert.equal(indexOfText(buffers[0], "KOT: GRILL"), -1, "the bill does not contain KOT bodies");

  for (let i = 1; i < buffers.length; i += 1) {
    const bytes = [...buffers[i]];
    assert.deepEqual(bytes.slice(-3), PARTIAL_CUT, `KOT document ${i} is a partial-cut document`);
    assert.ok(indexOfText(buffers[i], "KITCHEN TICKET") !== -1);
    assert.equal(indexOfText(buffers[i], "Thank you"), -1);
  }
});

test("print modes: resolvePrintMode precedence is override > template > printer > default split", () => {
  assert.equal(resolvePrintMode({}), "split");
  assert.equal(resolvePrintMode({ printerMode: "strip" }), "strip");
  assert.equal(resolvePrintMode({ printerMode: "strip", templateMode: "single" }), "single");
  assert.equal(resolvePrintMode({ printerMode: "strip", templateMode: "single", override: "split" }), "split");
  assert.equal(resolvePrintMode({ printerMode: "nonsense" }), "split");
  assert.equal(resolvePrintMode({ override: "STRIP" }), "strip");
});

test("print modes: chooseDocumentSet picks the document set per mode", () => {
  const kots = [kotDoc(1), kotDoc(2)];

  const strip = chooseDocumentSet("strip", RECEIPT_DOC, kots);
  assert.equal(strip.mode, "strip");
  assert.equal(strip.documents.length, 3);
  assert.equal(strip.strip, true);

  const split = chooseDocumentSet("split", RECEIPT_DOC, kots);
  assert.equal(split.mode, "split");
  assert.equal(split.documents.length, 3);
  assert.equal(split.strip, false);

  const single = chooseDocumentSet("single", RECEIPT_DOC, kots);
  assert.equal(single.mode, "single");
  assert.equal(single.documents.length, 1);
  assert.equal(single.includeKots, false);

  const fallback = chooseDocumentSet("bogus", RECEIPT_DOC, kots);
  assert.equal(fallback.mode, "split");
});
