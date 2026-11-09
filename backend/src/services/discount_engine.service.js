/**
 * Facade: pure discount engine lives in ./discount/pure (no DB access).
 * Re-exported here so existing callers/tests are unaffected.
 */
module.exports = require("./discount/pure");
