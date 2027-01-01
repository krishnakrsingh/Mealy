# Known Issues & Next Refactors

An honest list of real remaining debt (zero fake statuses).

## 1. Completed Refactors & Brand Assets

- **All 10/10 feature `ui.jsx` kits consolidated**:
  - `billing`, `workforce`, `payments`, `inventory` → `frontend/src/components/ui/featurePrimitives.jsx`
  - `accounting`, `ai`, `analytics`, `dataops` → `frontend/src/components/ui/sectionPrimitives.jsx`
  - `customer`, `dining` → `frontend/src/components/ui/StateBlock.jsx`
- **Brand artwork replaced**: Mealy vector SVGs (`logo.svg`, `LogoDark.svg`) and all 9 PNG/PWA icons (`favicon.png`, `logo.png`, `logo_192.png`, `apple-touch-icon.png`, `pwa-64x64.png`, `pwa-192x192.png`, `pwa-512x512.png`, `pwa-512x512-maskable.png`, `assets/logo_dark.png`).
- **God-file splits completed**:
  - `backend/src/services/ai_tools.service.js`: `2,121` → `96`-line facade (`ai_tools/{pure,sales_menu_orders,ops_tools,finance_shift_res}.js`).
  - `backend/src/services/pos.service.js`: `1,624` → `1,441` lines (`pos/qr_orders.js`; `idPlaceholders()` kept inline to satisfy `sql-injection.test.js`).
  - `frontend/src/components/Navbar.jsx`: `1,336` → `333` lines (`navConfig.jsx`).
  - `frontend/src/views/ReservationPage.jsx`: `1,151` → `944` lines (`ReservationStatusBoard.jsx`).
  - Fixed misnamed default export inside `frontend/src/views/SuperAdmin/SuperAdminPlansPage.jsx`.

## 2. Unimplemented Provider Hooks (`NOT_IMPLEMENTED`)

These methods intentionally fail with typed errors or explicit skip statuses rather than silently faking success:
- `backend/src/services/integration.service.js` — unregistered integration runners return `{ status: "skipped", reason: "NOT_IMPLEMENTED" }`.
- `backend/src/services/payment_provider.service.js` — base interface methods throw `PROVIDER_NOT_IMPLEMENTED` when a provider lacks intents/capture/settlement/refunds.
- `backend/src/services/payment_provider.mpesa.js` — unimplemented capability raises `PROVIDER_NOT_IMPLEMENTED`.
- `backend/src/services/payment_provider.telebirr.js` — unimplemented capability raises `PROVIDER_NOT_IMPLEMENTED`.
- `backend/src/services/gateway_credential/pure.js` — unsupported provider specs raise `PROVIDER_NOT_IMPLEMENTED`.

## 3. Remaining Large Files (Future Incremental Splits)

- `backend/src/services/guest_order.service.js` (~1,519 lines), `sync.service.js` (~1,499 lines), `kot.service.js` (~1,372 lines), `purchase.service.js` (~1,280 lines), `pos.service.js` (`createPosCheckoutDB` transaction body).
- `frontend/src/views/SuperAdmin/SuperAdminPlansPage.jsx` (~1,741 lines), `SettingsViews/MenuItemViewPage.jsx` (~1,521 lines), `OrdersPage.jsx` (~1,110 lines).

## 4. Environment & Dependency Notes

- **Live MySQL required for 1 test**: `test/security/permission_parity.test.js` ("Database permissions table has 100% parity with manifest") connects to a real MySQL instance; all other `2,247` backend tests run DB-free.
- **Security tests require `JWT_SECRET`** (and `ENCRYPTION_KEY` / `CREDENTIAL_ENCRYPTION_KEY` for crypto tests).
- **Node v25+ `SlowBuffer` polyfill**: `backend/index.js` shims `buffer.SlowBuffer` for `buffer-equal-constant-time` (`jsonwebtoken` transitive dependency).
- **`xlsx` dependency**: `frontend/package.json` pins SheetJS via `cdn.sheetjs.com` tarball; consider mirroring if offline/reproducible CI requires npm-registry-only installs.
- **`frontend/e2e/zz-*.spec.ts`**: 11 ad-hoc walkthrough Playwright specs remain kept alongside the 6 core specs (`smoke`, `roles`, `route-matrix`, `workflows`, `feature-interactions`, `guest-offline`).
- **Database/cookie rename migration note**: Existing production deployments migrating from the old prefix should invalidate active sessions (`mealy__authenticated`, `mealy__csrf`, `mealy:*` JWT audiences) and rename/alias the MySQL DB/user in `.env`.
