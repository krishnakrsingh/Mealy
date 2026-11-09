# Changelog

All notable changes to RestroPro POS are documented here.
For the full audit checklist, see [PROBLEMS.md](PROBLEMS.md).

## [Unreleased]

### Wave 7–8 hardening (2026-11-09)

- KOT fire is idempotent: a double-fire replays existing tickets
  (`replayed: true`, no second batches/print jobs); `Idempotency-Key` /
  `client_request_id` accepted on `POST /api/v1/kot/fire`. Recall writes
  `recalled_by` / `recall_reason` in the same transaction.
- Print jobs are idempotent: browser picks claim under `FOR UPDATE`,
  `completed` is terminal, retries require a reason (max 500 chars) +
  permission and are capped at 10 attempts.
- ESC-POS injection is stripped end to end (`escpos.service` +
  `print_formatter.service`); `template_format` allowlisted to
  `text`/`html`/`json`. Prep-stage seed is idempotent per `batch_item_id`.
- Kitchen `KitchenPage.jsx` guards in-flight ticket/bulk actions
  (`pendingRef`); remaining pure splits complete the facade set
  (`kot`, `print_job`, `prep_stage` + Wave 8 facades) with identical
  export surfaces.
- `InventoryPage.jsx` (699 lines) renders all 5 dialogs as extracted
  presentational components, including `BulkInventoryDialog` and
  `DeleteInventoryDialog`.
- Final counts: 53 add-ons; backend 2206 tests (2205 pass / 1 skipped),
  security 119/119, lint 786 files, routes 117/117 (209 paths), e2e 5/5,
  43 migrations. No new migrations in Waves 4–8: `2026_11_07_001` /
  `2026_11_07_002` remain required and `REDIS_URL` stays opt-in (see
  [docs/planning/DEPLOYMENT.md](docs/planning/DEPLOYMENT.md) § 9).
