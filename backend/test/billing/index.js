/**
 * Test entry point for the billing suite.
 *
 * Node's test runner resolves a directory argument to `index.js`, so this file
 * makes `node --test test/billing/` work on every Node version. It simply
 * loads every `*.test.js` file of the folder.
 */

require("./discount_engine.test.js");
require("./gst.test.js");
require("./number_policy.test.js");
require("./split.test.js");
