/**
 * Money-invariant regression test.
 *
 * The rule: a request handler may never take the amount a bill should settle
 * for from the client. Every payable total MUST be derived from the database
 * (`order_items` / `menu_items` / `taxes` / configuration), otherwise a cashier
 * can complete a table for any amount they like.
 *
 * This has already been the bug twice:
 *   - `POST /pos/checkout` trusted `netTotal`           (MON-01)
 *   - `POST /orders/complete-and-pay-order` trusted
 *     `subTotal` / `taxTotal` / `serviceChargeTotal` / `total`
 *
 * The scan below is intentionally blunt: it looks for any bill-total-shaped
 * value read out of `req.body` in `src/controllers`. Only two preview
 * endpoints may do so, and they are allow-listed by *function name* so a
 * settlement path cannot inherit the exemption by accident. A second test
 * proves each allow-listed function is only mounted under a `/preview` route.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const { SRC_DIR } = require("./_scanner");

const CONTROLLERS_DIR = path.join(SRC_DIR, "controllers");
const ROUTES_DIR = path.join(SRC_DIR, "routes");

/**
 * Field names that mean "the bill's total". Normalised to lowercase with no
 * separators, so `sub_total`, `subTotal` and `SUBTOTAL` all collapse to
 * `subtotal`.
 */
const MONEY_FIELDS = new Set([
  "total",
  "subtotal",
  "taxtotal",
  "servicetchargetotal",
  "servicechargetotal",
  "grandtotal",
  "nettotal",
  "totalamount",
  "totalminor",
  "payable",
  "payabletotal",
  "amountdue",
  "roundoff",
  "discounttotal",
  "invoiceamount",
  /* aggregator payouts: gross/commission/fees/net/actual are settlement
     money — a handler may never take them from the client as the amount
     to settle (the payout service re-validates net ≈ gross − commission
     − fees server-side) */
  "grossamount",
  "gross",
  "expectedcommission",
  "commission",
  "expectedfees",
  "expectednet",
  "actualreceived",
]);

/** Lowercase and strip `_` / `-` so casing conventions do not matter. */
function normalise(name) {
  return String(name).toLowerCase().replace(/[_-]/g, "");
}

/** Is this field a bill total? */
function isMoneyField(name) {
  return MONEY_FIELDS.has(normalise(name));
}

/**
 * Preview-only exemptions, keyed by `file:functionName`.
 *
 * These endpoints compute a *hypothetical* plan from numbers the client sends
 * and persist nothing, so taking a total as input cannot move money.
 */
const ALLOWED_PREVIEW_READS = {
  "split.controller.js:previewSplit": ["total_minor"],
  "payment_method_discount.controller.js:preview": ["total_minor"],
};

/* -------------------------------------------------------------------------- */
/* helpers                                                                      */
/* -------------------------------------------------------------------------- */

/** Names of the controller functions that take `(req, res)`. */
function handlerDeclarations(lines) {
  const declarations = [];
  const at = (line) => {
    const exportMatch = line.match(
      /^\s*(?:exports|module\.exports)\.([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\s*)?\(?\s*(?:req|request)\s*[,)]/
    );
    if (exportMatch) return exportMatch[1];
    const constMatch = line.match(
      /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(?\s*(?:req|request)\s*[,)]/
    );
    if (constMatch) return constMatch[1];
    const functionMatch = line.match(
      /^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(\s*(?:req|request)\s*[,)]/
    );
    if (functionMatch) return functionMatch[1];
    return null;
  };

  lines.forEach((line, index) => {
    const name = at(line);
    if (name) declarations.push({ name, index });
  });
  return declarations;
}

/** The handler whose body contains `lineIndex`, or null. */
function enclosingHandler(declarations, lineIndex) {
  let current = null;
  for (const declaration of declarations) {
    if (declaration.index > lineIndex) break;
    current = declaration;
  }
  return current ? current.name : null;
}

/**
 * Names destructured out of `req.body` where the assignment ends on
 * `bodyLineIndex`.
 *
 * Finds the destructuring `{` by walking backwards from the `=` with brace
 * depth tracking, then forwards to its match, so a multi-line destructure is
 * read in full. Plain `const x = req.body.total` reads are handled separately.
 */
function destructuredNames(lines, bodyLineIndex) {
  const source = lines.join("\n");
  const lineStarts = [];
  let offset = 0;
  for (const line of lines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }

  const lineStart = lineStarts[bodyLineIndex];
  const line = lines[bodyLineIndex];
  const eqInLine = line.search(/=\s*req\.body\b/);
  if (eqInLine === -1) return [];
  const eqOffset = lineStart + eqInLine;

  /* Nearest `{` that closes an unmatched `}` between it and the `=`. */
  let depth = 0;
  let open = -1;
  for (let i = eqOffset - 1; i >= 0; i -= 1) {
    if (source[i] === "}") {
      depth += 1;
    } else if (source[i] === "{") {
      if (depth === 0) break;
      depth -= 1;
      if (depth === 0) {
        open = i;
        break;
      }
    }
  }
  if (open === -1) return [];

  /* Only a destructuring pattern starts a statement or an argument list. */
  const preceding = source.slice(Math.max(0, open - 40), open);
  if (!/(?:^|[\s;])(?:const|let|var)\s*$|[,(]\s*$/.test(preceding)) return [];

  let close = -1;
  depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        close = i;
        break;
      }
    }
  }
  if (close === -1 || close > eqOffset) return [];

  const inner = source.slice(open + 1, close);
  const names = [];
  let part = "";
  let nesting = 0;
  for (const ch of inner) {
    if (ch === "," && nesting === 0) {
      names.push(part);
      part = "";
      continue;
    }
    if ("{[(".includes(ch)) nesting += 1;
    if ("}])".includes(ch)) nesting -= 1;
    part += ch;
  }
  if (part.trim()) names.push(part);

  return names
    .map((entry) => {
      /* `total_minor = 0` -> `total_minor`; `total: alias` -> `total`. */
      const match = entry.match(/^\s*([A-Za-z_$][\w$]*)/);
      return match ? match[1] : null;
    })
    .filter(Boolean);
}

/** Every bill-total field read out of `req.body` in one file. */
function findBodyMoneyReads(file) {
  const source = fs.readFileSync(file, "utf8");
  const lines = source.split(/\r?\n/);
  const handlers = handlerDeclarations(lines);
  const reads = [];

  lines.forEach((line, index) => {
    /* `req.body.total`, `req.body?.total`, `req.body["total"]` */
    const direct = /req\.body\??\s*(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*["'`]([^"'`]+)["'`]\s*\])/g;
    let match;
    while ((match = direct.exec(line)) !== null) {
      const name = match[1] || match[2];
      if (!isMoneyField(name)) continue;
      reads.push({ line: index + 1, field: name, handler: enclosingHandler(handlers, index) });
    }

    /* `const { total, ... } = req.body` */
    if (!/=\s*req\.body\b/.test(line)) return;
    for (const name of destructuredNames(lines, index)) {
      if (!isMoneyField(name)) continue;
      reads.push({ line: index + 1, field: name, handler: enclosingHandler(handlers, index) });
    }
  });

  return reads;
}

/** Every controller file. */
function controllerFiles() {
  return fs
    .readdirSync(CONTROLLERS_DIR)
    .filter((file) => file.endsWith(".js"))
    .sort()
    .map((file) => path.join(CONTROLLERS_DIR, file));
}

/* -------------------------------------------------------------------------- */
/* tests                                                                        */
/* -------------------------------------------------------------------------- */

test("no controller takes a bill total from the request body", () => {
  const violations = [];

  for (const file of controllerFiles()) {
    const name = path.basename(file);
    for (const read of findBodyMoneyReads(file)) {
      const key = `${name}:${read.handler}`;
      const allowed = ALLOWED_PREVIEW_READS[key] || [];
      if (allowed.includes(read.field)) continue;
      violations.push(
        `${name}:${read.line} — ${read.handler || "<top level>"} reads req.body.${read.field}`
      );
    }
  }

  assert.deepEqual(
    violations,
    [],
    `A request handler is pricing a bill from client input:\n${violations.join("\n")}\n\n` +
      "Derive the amount from the database instead. If this really is a read-only " +
      "preview, allow-list it in ALLOWED_PREVIEW_READS — and mount it under /preview."
  );
});

/**
 * Split a route file into `{ verb, path, body }` blocks.
 *
 * Each block starts at `router.<verb>(` and ends at the next such call, so a
 * handler reference can be attributed to the path that mounts it.
 */
function routeBlocks(source, file) {
  const blocks = [];
  const splits = source.split(/\brouter\.(get|post|put|patch|delete)\s*\(/);

  for (let i = 1; i < splits.length; i += 2) {
    const verb = splits[i].toUpperCase();
    const body = splits[i + 1] || "";
    const pathMatch = body.match(/^\s*["'`]([^"'`]+)["'`]/);
    blocks.push({ file, verb, path: pathMatch ? pathMatch[1] : "<dynamic>", body });
  }

  return blocks;
}

/** Route blocks that mount `handler` on any controller export. */
function mountsOf(handler) {
  const pattern = new RegExp(`\\.${handler}\\b`);
  const mounts = [];

  for (const file of fs.readdirSync(ROUTES_DIR).filter((f) => f.endsWith(".js"))) {
    const source = fs.readFileSync(path.join(ROUTES_DIR, file), "utf8");
    for (const block of routeBlocks(source, file)) {
      if (pattern.test(block.body)) mounts.push(block);
    }
  }

  return mounts;
}

test("allow-listed money reads belong to preview-only endpoints", () => {
  const problems = [];

  for (const [key, fields] of Object.entries(ALLOWED_PREVIEW_READS)) {
    const [file, handler] = key.split(":");
    assert.ok(file && handler, `malformed allow-list key: ${key}`);
    assert.ok(fields.length, `${key} allow-lists no fields`);

    const mounts = mountsOf(handler);
    if (!mounts.length) {
      problems.push(`${key}: no route mounts ${handler}()`);
      continue;
    }

    for (const mount of mounts) {
      if (!/\/preview$/.test(mount.path)) {
        problems.push(`${key}: mounted at ${mount.file} ${mount.verb} ${mount.path} (not /preview)`);
      }
    }
  }

  assert.deepEqual(
    problems,
    [],
    `Money-reading controllers that are not preview-only:\n${problems.join("\n")}`
  );
});

test("the settlement paths price from the database, not the body", () => {
  const checks = [
    {
      file: "orders.controller.js",
      handler: "payAndCompleteKitchenOrder",
      mustCall: /settleKitchenOrdersDB\s*\(/,
    },
    {
      file: "pos.controller.js",
      handler: "createCheckout",
      mustCall: /createPosCheckoutDB\s*\(/,
    },
    {
      file: "pos.controller.js",
      handler: "createOrderAndInvoice",
      mustCall: /createPosCheckoutDB\s*\(/,
    },
  ];

  for (const check of checks) {
    const file = path.join(CONTROLLERS_DIR, check.file);
    const source = fs.readFileSync(file, "utf8");

    assert.match(
      source,
      new RegExp(`(?:exports\\.)?${check.handler}\\s*=`),
      `${check.file} must define ${check.handler}()`
    );
    assert.match(
      source,
      check.mustCall,
      `${check.file}:${check.handler} must delegate to the pricing service`
    );

    /* And nothing money-shaped may be read out of the body by that handler. */
    const reads = findBodyMoneyReads(file).filter((read) => read.handler === check.handler);
    assert.deepEqual(
      reads,
      [],
      `${check.file}:${check.handler} reads bill totals from the body:\n` +
        reads.map((read) => `  line ${read.line}: ${read.field}`).join("\n")
    );
  }
});
