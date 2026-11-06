/**
 * The AI import pipeline.
 *
 * The whole pipeline is tested with a FAKE language model — no API key, no
 * network, no database.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { fakeLlm, withStub } = require("./_helpers");

const importer = require("../../src/services/ai_import.service");

const TENANT = 5;

/* -------------------------------------------------------------------------- */
/* The pure stages                                                             */
/* -------------------------------------------------------------------------- */

test("the source kind is detected", () => {
  assert.equal(importer.detectSourceKind({ text: "a,b\n1,2" }), "csv");
  assert.equal(importer.detectSourceKind({ text: "just some text" }), "text");
  assert.equal(importer.detectSourceKind({ base64: "AAA", mimeType: "image/png" }), "image");
  assert.equal(importer.detectSourceKind({ base64: "AAA", mimeType: "application/pdf" }), "pdf");
  assert.equal(importer.detectSourceKind({}), "unknown");
});

test("a delimited text is parsed with its headers and rows", () => {
  const parsed = importer.parseDelimited("Dish,Price\nPaneer Tikka,250\nDal Makhani,180");
  assert.deepEqual(parsed.headers, ["Dish", "Price"]);
  assert.equal(parsed.rows.length, 2);
  assert.deepEqual(parsed.rows[0], ["Paneer Tikka", "250"]);
});

test("a quoted field with a delimiter inside survives the parser", () => {
  const parsed = importer.parseDelimited('Name,Price\n"Paneer, Special",250');
  assert.deepEqual(parsed.rows[0], ["Paneer, Special", "250"]);
});

test("the columns are mapped automatically", () => {
  const { mapping, unmapped } = importer.autoMapColumns(
    ["Dish Name", "Rate", "Menu Section"],
    importer.MENU_FIELDS
  );
  assert.equal(mapping.name, "Dish Name");
  assert.equal(mapping.price, "Rate");
  assert.equal(mapping.category, "Menu Section");
  assert.deepEqual(unmapped, ["description", "tax"]);
});

test("an unknown header needs a human", () => {
  const { mapping } = importer.autoMapColumns(["Column A", "Column B"], importer.MENU_FIELDS);
  assert.ok(importer.mappingNeedsReview(importer.MENU_FIELDS, mapping));
  assert.equal(importer.mappingNeedsReview(importer.MENU_FIELDS, { name: "A", price: "B" }), false);
});

test("the records are normalised into minor units and validated", () => {
  const rows = importer.applyColumnMapping(
    ["Dish Name", "Rate"],
    [["Paneer Tikka", "250"], ["", "abc"]],
    importer.MENU_FIELDS,
    { name: "Dish Name", price: "Rate" }
  );
  const records = importer.validateRecords(importer.normalizeRecords(rows, importer.MENU_FIELDS), importer.MENU_FIELDS);

  assert.equal(records[0].values.price_minor, 25000);
  assert.equal(records[0].valid, true);
  assert.equal(records[1].valid, false);
  assert.ok(records[1].issues.some((issue) => issue.field === "name"));
});

test("an ingredient is matched exactly", () => {
  const match = importer.matchInventoryItem("Tomato", [
    { id: 1, title: "Tomato" },
    { id: 2, title: "Onion" },
  ]);
  assert.equal(match.method, "exact");
  assert.equal(match.id, 1);
  assert.equal(match.confidence, 1);
});

test("an ingredient is matched fuzzily", () => {
  const match = importer.matchInventoryItem("Tomatoes", [{ id: 1, title: "Tomato" }]);
  assert.equal(match.method, "fuzzy");
  assert.equal(match.id, 1);
  assert.ok(match.confidence >= 0.6);
});

test("an unknown ingredient is not matched", () => {
  const match = importer.matchInventoryItem("Dragon fruit", [{ id: 1, title: "Tomato" }]);
  assert.equal(match.method, "none");
  assert.equal(match.id, null);
});

/* -------------------------------------------------------------------------- */
/* The pipeline                                                                */
/* -------------------------------------------------------------------------- */

test("a CSV with known headers goes straight to the review", async () => {
  const llm = fakeLlm({ answer: { mapping: {} } });
  const result = await importer.runImportPipeline({
    source: { text: "Dish Name,Rate\nPaneer Tikka,250\nDal Makhani,180" },
    llm,
    fields: importer.MENU_FIELDS,
  });

  assert.equal(result.phase, "review");
  assert.equal(result.records.length, 2);
  assert.equal(result.records[0].values.name, "Paneer Tikka");
  assert.equal(result.records[0].values.price_minor, 25000);
});

test("a CSV with unknown headers asks for a mapping", async () => {
  const llm = fakeLlm({ answer: { mapping: { name: "Column A", price: "Column B" } } });
  const result = await importer.runImportPipeline({
    source: { text: "Column A,Column B\nPaneer Tikka,250" },
    llm,
    fields: importer.MENU_FIELDS,
  });

  assert.equal(result.phase, "review");
  assert.equal(result.mappingSource, "llm");
  assert.equal(result.records[0].values.name, "Paneer Tikka");
  assert.equal(result.records[0].values.price_minor, 25000);
});

test("a CSV with unknown headers and no answer still asks for a mapping", async () => {
  const llm = fakeLlm({ answer: { mapping: {} } });
  const result = await importer.runImportPipeline({
    source: { text: "Column A,Column B\nPaneer Tikka,250" },
    llm,
    fields: importer.MENU_FIELDS,
  });

  assert.equal(result.phase, "mapping_required");
  assert.equal(result.records.length, 0);
  assert.deepEqual(result.headers, ["Column A", "Column B"]);
});

test("a confirmed mapping is used as it is", async () => {
  const llm = fakeLlm({ answer: { mapping: {} } });
  const result = await importer.runImportPipeline({
    source: { text: "Column A,Column B\nPaneer Tikka,250" },
    llm,
    fields: importer.MENU_FIELDS,
    mapping: { name: "Column A", price: "Column B" },
  });

  assert.equal(result.phase, "review");
  assert.equal(result.records.length, 1);
  assert.equal(llm.calls.length, 0, "a confirmed mapping needs no model call");
});

test("an unsupported source is refused", async () => {
  await assert.rejects(
    () => importer.runImportPipeline({ source: {}, llm: fakeLlm({ answer: {} }) }),
    (error) => {
      assert.equal(error.code, "AI_IMPORT_UNSUPPORTED");
      return true;
    }
  );
});

test("a menu photo is read into dish proposals", async () => {
  const llm = fakeLlm({
    answer: {
      items: [
        { name: "Paneer Tikka", price: 250, category: "Starters" },
        { name: "Dal Makhani", price: 180 },
      ],
    },
  });

  const proposals = await importer.extractMenuFromImage({ image: "AAA", llm });

  assert.equal(proposals.length, 2);
  assert.equal(proposals[0].name, "Paneer Tikka");
  assert.equal(proposals[0].price_minor, 25000);
  assert.equal(proposals[0].valid, true);
  assert.equal(llm.calls.length, 1);
  assert.equal(llm.calls[0].task, "vision");
});

test("a recipe photo is read into ingredient proposals and matched against the stock", async () => {
  const llm = fakeLlm({
    answer: {
      ingredients: [
        { dish: "Paneer Tikka", ingredient: "Tomato", quantity: 0.2, unit: "kg" },
        { dish: "Paneer Tikka", ingredient: "Dragon fruit", quantity: 1, unit: "pc" },
      ],
    },
  });

  const proposals = await importer.extractRecipeFromImage({
    image: "AAA",
    llm,
    inventoryItems: [{ id: 1, title: "Tomato" }],
  });

  assert.equal(proposals.length, 2);
  assert.equal(proposals[0].inventory_item_id, 1);
  assert.equal(proposals[0].match_method, "exact");
  assert.equal(proposals[1].inventory_item_id, null);
  assert.equal(proposals[1].match_method, "none");
});

test("the image never reaches the database — only the extracted rows are staged", async () => {
  await withStub(
    { rules: [{ match: "INSERT INTO ai_import_staged", rows: [{ id: 9 }] }] },
    async (stub) => {
      const llm = fakeLlm({ answer: { items: [{ name: "Paneer Tikka", price: 250 }] } });
      const proposals = await importer.extractMenuFromImage({ image: "AAA", llm });

      const staged = await importer.stageImport({
        tenantId: TENANT,
        username: "chef",
        kind: "menu",
        sourceKind: "image",
        records: proposals.map((proposal) => ({ values: proposal, issues: [], valid: proposal.valid })),
      });

      assert.equal(staged.id, 9);
      const insert = stub.calls.find((call) => call.sql.includes("INSERT INTO ai_import_staged"));
      assert.ok(insert);
      assert.ok(!insert.sql.includes("image"), "the image must never be stored");
      assert.ok(!String(insert.params[3]).includes("AAA"), "the image must never be stored");
    }
  );
});

test("a confirmed import is applied in one transaction", async () => {
  await withStub({}, async (stub) => {
    const result = await importer.commitImport({
      tenantId: TENANT,
      username: "chef",
      kind: "menu",
      stagedId: 3,
      records: [
        { values: { name: "Paneer Tikka", price_minor: 25000, description: "Spicy" }, valid: true },
        { values: { name: "", price_minor: 0 }, valid: false },
      ],
    });

    assert.equal(result.count, 1);
    const insert = stub.calls.find((call) => call.sql.includes("INSERT INTO menu_items"));
    assert.ok(insert, "the dish must be created");
    assert.equal(insert.params[0], "Paneer Tikka");
    assert.equal(insert.params[1], 250, "the price is stored in major units");
    assert.equal(insert.params[5], TENANT);
  });
});

test("a recipe import writes into menu_item_recipes", async () => {
  await withStub({}, async (stub) => {
    await importer.commitImport({
      tenantId: TENANT,
      kind: "recipe",
      records: [{ values: { menu_item_id: 4, inventory_item_id: 1, quantity: 0.2 }, valid: true }],
    });

    const insert = stub.calls.find((call) => call.sql.includes("INSERT INTO menu_item_recipes"));
    assert.ok(insert);
    assert.deepEqual(insert.params, [4, 1, 0.2, TENANT]);
  });
});
