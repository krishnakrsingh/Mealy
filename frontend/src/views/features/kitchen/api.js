/**
 * Kitchen and printing screens — API layer.
 *
 * The API of the area lives in `kitchenApi.js`; this module re-exports it so
 * that every feature area exposes the same `api` entry point.
 */

import * as kitchenApi from "./kitchenApi";

export { kitchenApi as default };
export * from "./kitchenApi";
