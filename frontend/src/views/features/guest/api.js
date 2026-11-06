/**
 * Guest (QR) screens — API layer.
 *
 * The API of the area lives in `guestApi.js`; this module re-exports it so
 * that every feature area exposes the same `api` entry point.
 */

import * as guestApi from "./guestApi";

export { guestApi as default };
export * from "./guestApi";
