# AGENTS.md — Migration contract and plan

Goal: replace the Flutter web app (140k lines of Dart, about 80 screens) with a React PWA that runs on phone, tablet and PC, with **zero feature loss**. Keep the FastAPI + Postgres backend (196 endpoints, 4 roles, 255+ tests) and its API contract unchanged. Host everything on the client's Windows server for about 20 concurrent users.

## Decisions (approved by user, 2026-12-17)
- Scope: frontend only. Backend and DB are reused as-is.
- Stack: React PWA. Hosting: client Windows server.
- Order: Core ops → Barcode → Reports/Exports → AI/OCR/WhatsApp. All four phases ship.

## Stack (web/)
| Concern | Choice | Why |
|---|---|---|
| Build | Vite + React 19 + TypeScript `strict` | Output is static files, so no Node server is needed on the client box |
| API types | `openapi-typescript` generated from FastAPI `/openapi.json` | Field names come from the backend, so fields cannot go missing |
| Server state | TanStack Query (one QueryClient) | Dedupes requests and invalidates after writes, matching the old rules |
| Local state | Zustand only for the purchase draft and scan session | |
| Forms | react-hook-form + zod | Validation is mirrored from the backend Pydantic schemas |
| Routing | React Router, paths identical to the Flutter GoRouter paths | Links and bookmarks keep working |
| UI | Tailwind with tokens from `source/redesign-v2/DESIGN.md`, Plus Jakarta Sans self-hosted | |
| Barcode scan | Native `BarcodeDetector` first, `@zxing/browser` fallback; USB/Bluetooth scanners read as keyboard input | |
| Labels | `bwip-js` + `jspdf`, matching `barcode_pdf_service.dart` layouts | |
| Charts | Recharts | |
| PWA | `vite-plugin-pwa` (installable, offline shell, cached static files only; API data is never cached offline) | |
| Tests | Vitest (units), Playwright (e2e at 393px, 768px and 1280px) | |

## Architecture rules
- `web/src/api/` holds a single fetch client: base URL `/v1`, bearer token, single-flight refresh on 401, request id. Screens never call `fetch` directly.
- `web/src/features/<feature>/` mirrors `source/redesign-v2/flutter_app/lib/features/<feature>/`, so each Dart file has an obvious counterpart.
- Permissions: `usePermission('stock_edit')` reads `/v1/me` together with the membership permissions. The UI hides or disables actions; the backend still enforces with 403. The keys are exactly those in `backend/app/services/permissions.py`: stock_edit, purchase_create, purchase_edit, barcode_print, reports_access, export_access, user_manage, delete_access, analytics_access. Roles: owner, admin, manager, staff. Staff get the `/staff/*` shell.
- Responsive breakpoints are copied from DESIGN.md: phone <600px, tablet 600–1023px, desktop ≥1024px. Phone uses a bottom nav, tablet and desktop use a side rail. Desktop list screens use a master-detail layout.
- Staff UX: minimum text 16px, tap targets 48px, the Save button stays pinned above the keyboard, and lists over 50 rows are virtualized.
- Writes: optimistic updates only for counts and toggles, with rollback on failure. Stock edits send `version` and handle a 409 by refetching and showing the conflict. Purchase create sends an idempotency key.
- Every request sends `X-Requested-With: harisree-app` (backend CSRF guard in `main.py` rejects browser writes without it). Network failure during token refresh is not a sign-out: keep tokens, show Retry.
- Debounce search inputs by 250 ms. Show skeletons, not spinners. Cold load makes at most 4 API calls.

## Backend changes required (the only ones allowed in Phase 0)
In-memory state breaks once more than one worker runs behind the load balancer. Move it to Redis, with an in-memory fallback kept for dev:
- `services/trade_purchase_service.py` `_idempotency_purchase_ids`. **Duplicate purchases otherwise.**
- `services/realtime_events.py` `_queues`. Already on Redis pub/sub upstream in redesign/v2 (`REALTIME_BACKEND=redis`); kept as is.
- `read_cache_generation.py` `_by_business`, `routers/stock/stock_barcode.py` `_barcode_lookup_cache`, `routers/reports_trade.py` `_trade_*_last_good`. Otherwise users see stale data.
Each of these needs a pytest that runs 2 workers, or simulates them with two app instances.

## Hosting (deploy/windows/)
- Caddy listens on 443 or sits behind Cloudflare Tunnel. It serves `web/dist` and reverse-proxies `/v1`, `/health` and `/public` to uvicorn. Same origin, so no CORS is needed.
- Services run under NSSM: `uvicorn app.main:app --workers 4 --port 8000`, Postgres 16 (Windows installer), Memurai (Redis), Caddy, cloudflared.
- Env: `PYTHONUTF8=1` (Windows cp1252 console breaks logging of ₹/arrow text: seen on /reports/home-overview), `REDIS_URL`, `RATE_LIMIT_BACKEND=redis`, `REALTIME_BACKEND=redis`, `TRUSTED_PROXY_COUNT` = 1 behind Caddy, 2 with cloudflared in front. Login is capped at 20/min per client IP (`routers/auth.py`); all devices behind one office NAT share that cap.
- DB pool: workers × (pool 5 + overflow 5) ≤ 60, against Postgres `max_connections` 100.
- `AUTO_MIGRATE=1` runs `alembic upgrade head` on boot. After that, `/health/ready` must return `schema_ok: true`.
- A scheduled task runs a nightly `pg_dump` to a second disk with 30 days of retention. A restore is tested once before go-live.
- Load gate: a k6 script runs 20 VUs for 10 minutes covering login, stock list, barcode lookup, purchase create and stock edit. Pass when p95 < 800 ms, 0 errors and no duplicate purchases.

## Security
- Access token is held in memory. Refresh token is stored in localStorage and rotated on every refresh. Logout clears both and calls the backend.
- Login is rate-limited (Caddy plus the backend's existing limits). HTTPS only. `TRUSTED_HOSTS` and `CORS_ORIGINS` are set to the real host.
- No secrets in the `web/` bundle. Anything in `VITE_*` is public.
- Every permission-gated action has an e2e test that logs in as staff and expects the action to be hidden **and** the API to return 403.

## Parity guards (already enforced by `npm test`)
- `web/src/app/routeTable.ts` lists all 98 Flutter routes with their Dart source file. `parity.test.ts` fails if `app_router.dart` has a route the table lacks. A route that is not ported renders `<NotMigrated/>` naming its Dart file. To port one, register it in `PORTED` in `web/src/app/router.tsx`.
- `parity.test.ts` also fails if `web/src/auth/permissions.ts` drifts from `backend/app/services/permissions.py`.
- `web/src/auth/routeAccess.ts` is a line-for-line port of the GoRouter redirect rules (staff allow-list), unit-tested.

## Per-screen porting procedure (follow it every time)
1. Open the Dart page plus its widgets, providers and the API calls it makes (`flutter_app/lib/core/api`).
2. Write the inventory into the checklist row: fields (name, type, required, validation), actions, API endpoints, permission keys, empty/loading/error states, and the phone/tablet/desktop layout.
3. Build the React screen to match the inventory exactly. Use generated API types only.
4. Write a Playwright test for the main path and for each permission edge.
5. Run it against the local backend with seeded data, then tick the row.

## Phase 0 — Foundation
- [x] Copy `source/redesign-v2/backend` to `backend/`, then run `pytest -q` green: 500 passed on redesign/v2 + fixes (SQLite; Postgres run still pending, needs local DB credentials)
- [x] Move the in-memory state to Redis (list above), with tests. Also guarded APScheduler jobs and the hourly loops so they run once, not once per worker
- [x] Scaffold `web/`: Vite, TS strict, Tailwind tokens, fonts, router, API client, `gen:api`, QueryClient, PWA
- [x] App shells: owner/admin/manager shell and staff shell, responsive nav
- [x] Shared UI kit: button, input, select, card, chip, status badge, bottom sheet / side panel, table, skeleton, toast, confirm dialog
- [ ] Seed script and Playwright fixtures for the owner, admin, manager and staff test users (owner + staff done in `web/e2e/seed.ts`; admin, manager and catalog/stock sample data pending)

## Phase 1 — Core ops
Auth: [x] /splash [x] /login [x] /forgot-password [x] /reset-password [x] /get-started (alias of /login, as in app_router.dart). Biometric sign-in not ported: `BiometricLogin.isAvailable` returns false on web.
Home: [x] /home [x] /dashboard (alias to /home) [x] home breakdown list (/home/breakdown-more) [x] home warehouse activity (/home/activity)
Catalog: [x] /catalog [x] /catalog/taxonomy [x] /catalog/new-category [x] /catalog/category/:id [x] new-subcategory [x] type/:typeId [x] type add-item [x] /catalog/item/create [ ] /catalog/quick-add [x] /catalog/item/:id [x] item edit [x] item ledger [x] item purchase-history [x] item timeline [ ] /catalog/duplicates [ ] /catalog/missing-codes [ ] /catalog/setup-reorder-levels [ ] batch item create [ ] variants
Contacts: [x] /contacts [ ] /contacts/category [x] /contacts/supplier/new [x] /suppliers/quick-create [x] /supplier/:id [ ] supplier ledger [ ] supplier batch-items [x] /brokers/quick-create [x] /broker/:id [ ] broker ledger
Purchase (highest risk): [x] /purchase (history and filters) [x] /purchase/new wizard: party step → fast items step (every line field: qty, unit, unit_type, box_mode, items_per_box, kg_per_unit, weight fields, purchase_rate, landing_cost, landing_cost_per_kg, selling_rate, discount, tax_percent and tax_mode, freight, delivered/billty rate, hsn, item_code) → terms step (payment_days, discount, commission, freight, invoice no) → review/tally step [x] local draft + resume notice + list WIP row (the Dart wizard never calls /draft; it stays unused) [x] preview-lines, validate, duplicate 409 → Save anyway, next-human-id, last-defaults [x] /purchase/edit/:id [x] /purchase/detail/:id with payment, mark-paid, delete, delivery actions, PDF (cancel + lifecycle-events have no UI in purchase_detail_page.dart) [x] damage report sheet
Delivery: [x] delivery pipeline [x] dispatch (truck, driver, note) → arrive → staff verify (received/damaged/return qty) → commit-stock / auto-commit [x] delivery timeline and badges
Stock: [x] /stock (list, compact, search, alerts) [x] stock detail and bundle [ ] physical count, physical update, verify count, opening stock, undo-last, notify owner (done: physical count, system update with version retry, undo-last, opening-stock sheet built; open: verify-count, notify owner, opening-stock entry on /stock/opening-setup) [x] /stock/:id/history [x] /stock/changes [x] /stock/low-stock [x] /stock/reorder [ ] reorder suggestions [x] /stock/opening-setup [ ] /stock/staff-purchases [ ] /stock/today-feed [ ] /stock/movement [ ] dead / slow / fast-moving [ ] /stock/intelligence/:id [ ] quick-purchase
Staff shell: [x] /staff/home [x] stock [x] items [x] search [x] low-stock [x] deliveries [x] receive (redirect to deliveries) [x] purchase-history and detail [x] tasks [x] tasks-board [x] activity [x] settings
Users and settings: [x] /settings [x] /settings/users (create, bulk, edit, reset password, permissions matrix; open: sessions, user ledger/purchases/adjustments) [x] /settings/business (branding; open: logo) [x] /settings/users/:id [x] /notifications [x] /search [ ] /history [ ] /entries [ ] realtime events
Operations: [x] /operations/checklist [x] /operations/usage [x] /operations/owner-tasks

## Phase 2 — Barcode
- [ ] /barcode/scan: phone full-screen camera with torch and haptic, desktop split pane, USB scanner via keyboard wedge (Enter-terminated, under 50 ms per char)
- [ ] Lookup by barcode then item_code. Show stock details, last purchase and an edit button gated by `stock_edit`. Handle `ambiguous_barcode` 409. An unknown code offers to create the item (/catalog/quick-add-from-scan) or assign it to an existing item
- [x] Assign or change barcode and item code (PATCH), generate code
- [x] /barcode/print/:id and /barcode/bulk-print with the same label sizes and PDF chunking as the Dart code, gated by `barcode_print`
- [x] /barcode/scan-history, /stock/missing-barcodes
- [ ] Stock audit: /barcode/audit-session (scan → count line), /barcode/audit-summary, approve lines, complete
- [x] /scan/:token public item page, /item/:lookupKey
- [x] /purchase/scan: scan items into the purchase wizard
- [ ] Device test on a real Android phone, an iPhone and a USB scanner before ticking

## Phase 3 — Reports and exports
- [x] /reports shell and every trade-* tab (summary, daily profit, items, suppliers, categories, types), period comparison, movement summary, activity feed, sales comparison
- [x] /reports/item/:id, /reports/purchase/:id, /reports/item-detail, /item-analytics/:key, /analytics
- [ ] Saved report views (CRUD)
- [x] /settings/owner-dashboard
- [ ] Exports: stock-inventory.xlsx, purchases-month.pdf, gated by `export_access`
- [ ] /settings/backup: backup, run, logs, export, restore dry-run → commit (owner only, with confirm)

## Phase 4 — AI, OCR and WhatsApp
- [ ] /purchase/scan-draft: bill photo → OCR → draft lines → user confirms. AI never saves a purchase on its own
- [ ] AI chat (streamed), voice input, if `ENABLE_AI`/`ENABLE_VOICE` are on
- [ ] /settings/credentials (provider keys, WhatsApp) and WhatsApp PO delivery

## Phase 5 — Go-live
- [ ] Full Playwright suite green at 3 viewports × 4 roles
- [ ] k6 load gate passed on the Windows server
- [ ] Side-by-side check: one real day's purchases entered in both apps give identical totals and stock
- [ ] Backup restore tested, rollback plan written into the `deploy/windows/` README
- [ ] Old Flutter app kept read-only for 2 weeks, then retired

## Status log
Add one line per finished item: `date · item · evidence (test name / commit)`.
- 2026-12-17 · Phase 0 backend copy · pytest 331 passed on the original code (SQLite)
- 2026-12-17 · Multi-worker state on Redis (idempotency + reservation, realtime pub/sub, cache epoch, trade generation, barcode cache, run-once jobs) · `tests/test_shared_state_multiworker.py` 9 passed; full suite 340 passed
- 2026-12-17 · Fixed: barcode lookup returned stale stock for 30s after a stock edit (cache was never invalidated) · `test_barcode_cache_dropped_after_write`
- 2026-12-17 · Web scaffold, shells, UI kit, route table, guards · `npm test` 13 passed; `npx playwright test` 15 passed (5 scenarios × phone/tablet/desktop); build 117 KB gzip
- 2026-12-17 · Port source switched to redesign/v2 + uncommitted (`source/redesign-v2`); backend rebuilt from it with multi-worker fixes reapplied · pytest 500 passed
- 2026-12-17 · Web resynced to redesign: v2 colour tokens + scenes, staff blocked from /reports and owner settings, /purchase/edit without purchase_edit opens detail, manager may open /settings/users (role rule), /assistant route added · `parity.test.ts` + `routeAccess.test.ts` 15 passed
- 2026-12-17 · Fixed: web client lacked `X-Requested-With`, so every browser write got 403 · STAFF_LOGIN activity e2e
- 2026-12-17 · Auth screens: splash, login, forgot, reset · `e2e/auth.spec.ts` + `e2e/password-reset.spec.ts` against the running API; full suite 69 passed twice (phone/tablet/desktop, 1 worker because the e2e DB is SQLite)
- 2026-12-17 · /purchase history ported from purchase_home_page.dart (chips, route sync, period + filters sheets, search, metrics, swipe/⋮ actions, PAY, COMMIT STOCK + unit-setup preflight, multi-select CSV/delete, desktop master-detail). Share PDF + full detail pending · `e2e/purchases.spec.ts` 27 passed (phone/tablet/desktop) against live API on :8010 · `purchaseDomain.test.ts` vitest 26 passed · typecheck + lint clean
- 2026-12-17 · /purchase/detail/:id ported from purchase_detail_page.dart + widgets (header, summary strip, delivery banner dispatch/arrive/verify/commit/revert, trail, lines, damage section + sheet, staff verification sheet, charges & balance, record payment, delete, staff money hidden) and purchase PDF (purchase_invoice_pdf_layout.dart via jsPDF; Export/Share/Print; FINAL TOTAL = server). Fix vs Dart: list Share loads the full purchase first (list rows have no lines). Offline arrive queue not ported (no offline queue yet) · `e2e/purchaseDetail.spec.ts` 8 + `purchases.spec.ts` 10 tests, full e2e 123 passed (phone/tablet/desktop) on live API :8010 · vitest 32 passed · typecheck, lint, build clean
- 2026-12-17 · Purchase wizard new/edit (party, terms, item sheet, review, saved sheet, local draft, exit dialog, list WIP row). Gaps vs Dart: no offline save queue, the desktop inline items table is replaced by list + item sheet, broker quick-create is a compact form until the contacts phase, no 'New catalog item…'. Fix vs Dart: Narration/ref is now sent as invoice_number · `purchaseWizard.spec.ts` 20 passed (phone/tablet/desktop, live API) + `purchaseDraft.test.ts` 7 passed; full suite 143 e2e + 39 unit passed, build OK
- 2026-12-17 · /home owner dashboard from home_page.dart (compact header, live status bar + Stock status sheet, resume-draft banner, data banner, period chips incl. custom range, alert chips, 4 KPIs, delivery pipeline card, purchase control center, Tools, recent activity) on one GET /reports/home-overview?shell_bundle + /stock/opening/missing + unread reorder_request notifications; 60s poll + refetch on focus. Gaps: no OS-level local notifications; the HomeQuickActionsGrid branch is unreachable (staff are routed to /staff/home) · `home.spec.ts` 15 passed (phone/tablet/desktop, exact numbers vs API) + `homeData.test.ts` 4 passed; full suite 158 e2e + 43 unit passed, build OK. e2e backend now runs with PYTHONUTF8=1
- 2026-12-17 · /home/activity from home_warehouse_activity_page.dart + home_warehouse_activity_row.dart: shared period chips, merged feed (trade-purchases limit 60 for the period + GET /stock/audit/recent?limit=250 + GET /stock/staff-purchases?limit=30; delivery-commit audits enrich their purchase, duplicate deliveries collapse, kinds filtered as Dart), delivery 3-column rows + generic rows, table header, detail sheet with "Open full record" (right-click = open), skeleton/error/empty. The home card now uses the same builder (bundled purchases + audits, 15 items). Gap: no businessWriteEvent live invalidation; 30s staleTime + refetch on focus instead · `homeActivity.spec.ts` 6 passed (3 viewports, checked vs the live audit API) + `activityFeed.test.ts` 3 passed; full suite 164 e2e + 45 unit passed, build OK
- 2026-12-17 · /home/breakdown-more?tab=category|subcategory|supplier|items from home_breakdown_list_page.dart: rows from the shared home-overview query (categories + home_shell; the dashboard and the breakdown now share one cached query), "Total:" header (units summed from shell items, else unit_totals; hidden while searching), 300ms debounced title/quantity search (not on Category), kg-only bag inference, Dart tap targets (catalog category/type, /supplier/:id, item ledger or /item-analytics/:name). Note: no Dart screen links here (URL-only route); subcategory rows carry no type/category ids from the API, so they open /catalog as in Dart. Gap: no Hive offline fallback · `homeBreakdown.spec.ts` 6 passed (3 viewports, vs the live API) + `breakdown.test.ts` 2 passed; full suite 170 e2e + 47 unit passed, build OK
- 2026-12-17 · /stock from stock_page.dart + widgets (top bar: period sheet, filters badge, search toggle, more menu PDF/Excel/Scan/Stock movement/Add item, owner-only exports; Stock|Activity tabs incl. ?tab=changes; status chips All/Low/Out/Not counted from shell-bundle status_counts or one scoped GET /stock/list; 180ms search into q + local prefix sort; delivery chips; table header + warehouse rows (System/Counted/Difference, delivery cue, meta line); infinite scroll via /stock/list pages, "Showing N of M"; empty/error states; operational filter sheet; row actions sheet + metric strip below desktop; desktop split with detail pane + /stock/{id}/activity; Activity tab = audit/recent + physical-counts/recent merged, period + today's-physical filters; PDF A4 landscape + CSV). Gaps: Update physical/system stock, Add purchase quantity, Delivery details, Barcode bulk print show a toast until their checklist rows are ported; subcategory/supplier pickers are native selects; no row-patch RAM cache · `stock.spec.ts` 12 passed (3 viewports, vs the live API) + `stockList.test.ts` 6 passed; full suite 182 e2e + 53 unit passed, build OK
- 2026-12-18 · Stock update sheet from quick_stock_action_sheet.dart + stock_update_mode_toggle + stock_undo_snackbar + opening_stock_set_sheet: Physical (POST /stock/{id}/physical-count) and System (PATCH /stock/{id} with last_seen_stock_version, 3-attempt stale-version retry, idempotency key), reason chips, live difference/variance banner, approval note, 12s Undo toast (POST /undo-last), stale/integrity messages; wired to row actions, desktop pane (Verify physical / Update system stock) and staff Activity-row tap. Opening-stock sheet built (POST /opening-stock, locked needs reason) but only reachable from /stock/opening-setup (not ported). Gaps: no notify-owner, no verify-count, no optimistic row patch, no local low-stock notification · `stock.spec.ts` 15 passed (3 viewports, vs the live API, checks ledger values and audit reason) + `stockUpdate.test.ts` 7 passed; full suite 185 e2e + 60 unit passed, build OK
- 2026-12-18 · Item history from item_history_page.dart + purchase_providers ledger (LedgerFlattenNotifier): /catalog/item/:itemId/purchase-history (GET /trade-purchases?catalog_item_id&include_lines, 24-row chunks, 8-row reveal, 300 ms search over item/supplier/bill/id, Load more, row tap -> /purchase/detail, row menu Edit/Delete with confirm). Redirects exactly as app_router.dart: /stock/:id/history -> /catalog/item/:id?tab=history[&name], /stock/changes -> /stock?tab=changes, /stock/reorder-suggestions -> /stock/reorder, /stock/intelligence/:id -> /catalog/item/:id?source=intelligence. Stock detail = desktop pane + row actions sheet + shell-bundle, covered by the /stock evidence above. Gaps: the catalog item page that the history/intelligence redirects land on is not ported yet (shows NotMigrated); long-press delete not covered on touch · itemHistory.spec.ts 9 passed (3 viewports, vs live API: amounts, kg, search, delete, redirects) + ledger.test.ts 3 passed; full suite 194 e2e + 63 unit passed, build OK
- 2026-12-18 · Catalog item page from item_detail_page.dart + item_detail_tab_matrix + item_stock_snapshot_card, item_physical_verification_card, item_analytics_section, item_ledger_section, item_purchase_history_section, item_supplier_intelligence_section, item_timeline_section, stock_item_history_panel, core/catalog/item_trade_history.dart: /catalog/item/:itemId (GET /stock/:id/bundle with per-call fallback; header + status chip, Edit/More, stock summary with reorder level sheet (PATCH /catalog-items/:id) + opening CTA, quick actions, sticky Physical/System/Add qty bar, tabs Overview | Purchases | Activity with ?tab aliases, staff = Overview+Activity, Verify (PATCH verification with version retry), 30-day analytics + reorder hint, ledger filters, purchase history ranges/totals/committed line, supplier intelligence + cheapest, stock change history filters, timeline search/kind/load more). Fix found by this e2e: the update sheet's late refresh overwrote a quantity the user had already typed. Gaps: /catalog/item/:id/edit, /ledger and /timeline pages not ported (links land on NotMigrated); Add qty and Export PDF show the next-step toast; desktop uses the same single-column layout (no two-pane); line money uses line_total/landing gross, not the Dart calc engine · itemDetail.spec.ts 15 passed (3 viewports, live API: summary vs /stock, reorder PATCH, purchase totals, history, physical count, staff view) + itemDetail.test.ts 13 passed; full suite 209 e2e + 73 unit passed, build OK
- 2026-12-18 · Item ledger + timeline from trade_ledger_page.dart (catalogItem kind), catalog_item_timeline_page.dart, item_statement_pdf.dart: /catalog/item/:itemId/ledger (GET /trade-purchases catalog_item_id, lines, limit 200; date chips This Month/3M/6M/All/Custom range sheet; search invoice/item/supplier/date/month; summary count, bill total, unit mix, est. profit, outstanding; supplier + broker call links, HSN; bill cards with line qty/rates; Edit/View, Delete with confirm; statement PDF download; refresh) and /catalog/item/:itemId/timeline (purchase lines + /stock/audit events newest first, Stock +/-N titles, empty/error states). Gaps: PDF downloads instead of the share sheet, no business address/logo on the PDF, broker/supplier kinds of the ledger belong to Contacts, line profit uses server profit else selling gross minus landing gross · itemLedger.spec.ts 12 passed (3 viewports, live API) + itemLedger.test.ts 5 passed; full suite 221 e2e + 78 unit passed, build OK
- 2026-12-18 · Catalog list from catalog_page.dart + quick_catalog_taxonomy_sheet.dart + catalog_fuzzy/search_highlight: /catalog (GET item-categories, catalog-items paged 500, category-types-index; fuzzy category search 150 ms debounce with highlighted matches and up to 6 suggestion chips; cards show N subcategories · N items; open category; Rename (PATCH) and Delete with confirm; Add category sheet with optional first subcategory incl. similar-name confirm (minScore 86), subcategory-only mode ready for reuse; quick categories, stock list and scan buttons). Gaps: /catalog/taxonomy, /catalog/category/:id and /barcode/scan targets not ported (NotMigrated); 2-column grid on desktop via CSS only · catalog.spec.ts 12 passed (3 viewports, live API: counts vs API, search/highlight/suggestions, create+rename+delete, validation) + catalogApi.test.ts 2 passed; full suite 233 e2e + 80 unit passed, build OK
- 2026-12-18 · Staff shell (home, deliveries, receive/stock-changes redirects, purchase-history, stock, low-stock, items gallery, activity, tasks-board, settings) + /search, /staff/search · `e2e/staffHome|staffDeliveries|staffLowGallery|search.spec.ts` pass on phone+desktop. Gaps: staff home warehouse stats card; low-stock has no PDF/CSV or desktop context panel; items gallery has no autocomplete; search item tile lacks the rich last-purchase facts.
- 2026-12-18 · Contacts (/contacts, supplier/broker create + quick-create, supplier/:id, broker/:id with metrics + linked suppliers) · `e2e/contacts.spec.ts`. Gaps: supplier/broker ledger, batch-items and /contacts/category not ported; edit is a Sheet (name/phone/place/commission/notes), not the Dart multi-step wizard (no broker links/defaults).
- 2026-12-18 · Settings hub, business profile (GSTIN/phone validators as Dart), users list/create/bulk, user profile (overview, activity, permissions, reset password), notifications · `e2e/settings.spec.ts`. Gaps: sessions/ledger tabs, logo field, client-derived alert cards, OS push (toggles are localStorage only); backup/credentials/owner-dashboard/help links point at unported routes.
- 2026-12-18 · Catalog create/edit: taxonomy hub, new category/subcategory, category + type pages (select, move, delete), item create (kg-in-name rules) and item edit defaults · `e2e/catalogForms.spec.ts`. Gaps: opening-stock section on edit, inline supplier/broker search on create, quick-add/batch create, duplicates, missing-codes, setup-reorder-levels.
- 2026-12-18 · /stock/reorder (tabs, search, Order/Ordered/Mark done/Remove) and /stock/opening-setup (GET /stock/opening/setup filters, per-item sheet, bulk set with same-unit + locked-reason rules) · `e2e/stockSetup.spec.ts`.
- 2026-12-18 · Operations: /operations/checklist + /staff/tasks (optimistic complete), /operations/usage, /operations/owner-tasks (arrange + team progress) · `e2e/operations.spec.ts`. Backend note: first-ever GET /operations/checklist/templates seeds defaults and can 409 when two first requests race (pre-existing; not changed).
- 2026-12-18 · Full run: typecheck, lint clean; vitest 80 passed; Playwright 3 projects 299 passed (3 tablet selector fixes re-run: 6 passed).

- 2026-12-18 · Catalog hygiene (duplicates, missing codes, setup reorder levels), supplier/broker ledgers, /contacts/category, batch items + quick-add redirect, quick purchase + staff purchase logs, realtime poll (25s) · e2e catalogHygiene, entityLedger, batchItems, quickPurchase; vitest realtime 3 passed
- 2026-12-18 · Barcode: /barcode/scan + /staff/scan (camera via BarcodeDetector with zxing fallback, wedge/manual lookup, recent chips, assign, create-from-scan), scan-history, print + bulk-print (bwip-js + jspdf, A4 sheet / roll, 3 sizes), audit session + summary, /stock/missing-barcodes (+ notify owner), public /item/:key and /scan/:token, /purchase/scan → wizard · e2e/barcode.spec.ts, labelPdf.test.ts. Gaps: torch/haptic, ambiguous_barcode 409 handling, audit line approve, no real-device camera test
- 2026-12-18 · Reports: /reports (periods, overview KPIs + daily, items/suppliers/categories tabs, CSV export), /reports/item/:id, /reports/purchase/:id and /item-analytics/:key redirects; /settings/owner-dashboard; /settings/backup (stock xlsx, purchases pdf, zip, json) · e2e reports.spec.ts, ownerPages.spec.ts. Gaps: charts, saved views, filter sheet, types tab, export_access gating, backup run/logs/restore, /reports/item-detail
- 2026-12-18 · NOT ported (need external services/keys, cannot be verified here): AI chat/voice, bill OCR draft (/purchase/scan-draft redirects to wizard), /settings/credentials, WhatsApp PO delivery log is shown on owner dashboard only. Also open: per-user sessions, logo field, staff home stats, low-stock PDF/CSV, gallery autocomplete, notification alert cards, search rich tiles. Variants: the Dart app has only a provider and API methods, no screen, so there is nothing to port; backend first-seed 409 race on checklist templates- 2026-12-19 · Stress-test fixes: refresh tokens are single-use (migration 074 used_refresh_tokens, jti claim, 30s retry grace, reuse after that returns 401 and bumps token_version; tests/test_refresh_reuse.py). Staff may create/edit items (catalog.py create/patch/batch/generate-code/item-code/from-scan; categories, types, archive, delete stay owner/admin/manager; tests updated) · e2e staffItems. Reports: recharts daily + top-items bars, filter sheet (unit, sort, supplier, category, min/max), saved views CRUD on /report-views, Types tab, /reports/item-detail?k= redirect · e2e reports. Supplier and broker statement PDFs from the ledger page (jsPDF, ports of supplier_statement_pdf.dart and broker_statement_pdf.dart) · e2e entityLedger + vitest. api() now repeats array query params.
- 2026-12-18 · Final full run: typecheck + lint clean; vitest 86 passed; Playwright 3 projects 332 passed (14.1m)
- 2026-12-19 · Stock/low-stock/scan/alerts pass: Stock table shows In system + Plan (pending truck or "~N to order" pill → prefilled purchase) on phone and desktop (`planCell`, `suggestOrderQty`); wizard deep link `/purchase/new?items=a,b&qty=N` reads catalog defaults (supplier, broker, unit, landing, kg/bag) and opens the item sheet — used by Low stock (multi-select + "Create purchase (N)"), Reorder, Scan, Item detail, Stock; scanner 1280x720 + continuous focus + torch + retail-format zxing hints (80 ms) + lookup cache/abort + https notice; create-from-scan verified for owner and staff; sounds/vibration (`lib/feedback.ts`, Settings switch, alert tone when unread rises, 30 s Home/low-stock polling); Web Push (migration 075 `push_subscriptions`, `/v1/push/*`, `pywebpush` from `emit_notification`, custom service worker `src/sw.ts`, Settings toggle; needs HTTPS + `VAPID_PRIVATE_KEY` / `VAPID_PUBLIC_KEY` / `VAPID_SUBJECT` in the server `.env`; generate with `vapid --gen`); offline physical-count queue (idempotent replay; fixed: transport errors are `ApiError(0)` so the save sheet now recognises "offline"); route error boundary; empty-state SVGs; `deploy/loadtest/smoke.js` (k6, run on the server). New specs: lowToPurchase, scanCreate, crudMatrix (owner + staff matrix, no backend defect found), stock offline, settings sound/push. Not verified here: real camera, real push delivery (needs HTTPS), Postgres, load numbers.
- 2026-12-19 · Final full run: typecheck + lint clean; vitest 98 passed; backend pytest 506 passed; Playwright 380 passed (16.9m)

## UI/UX research matrix (2026-12-20)
Source limits: aidesigner.ai/references/apps shows 13 app thumbnails (Android apps) before a sign-up wall; full-size screens and flows are gated and were not bypassed. Free site pages (Odoo, Stripe) opened: Odoo gave form, booking, search, product detail and POS screens; Stripe gave marketing sections only. "Seen" = looked at on the site; "Known" = established pattern (Apple HIG, Shopify Polaris, Square, Stripe, Linear), not viewed there.

| Module | Reference | Screen | Pattern | Change for Harisree |
|---|---|---|---|---|
| Dashboard | Wallet by BudgetBakers (seen) | Dashboard | Account card first, dismissible tips below, one add button | 3 key numbers, one alert strip, tool tiles; no stacked promos |
| Dashboard | Stripe (known) | Home | One headline number, period switch, sparkline | Period chips on one scrolling line |
| Inventory | Odoo (seen) | Product search | Left filters, list, sort control | Phone: filter sheet, status chips; desktop: split list/detail (exists) |
| Product detail | Odoo (seen), Strong (seen) | Detail | Title, key facts, primary actions, tabs | Title 2 lines, 4 stock tiles, bottom bar above tabs (done) |
| Categories | Shopify (known) | Collections | Row with count, chevron, kebab | Row min 44px, count under name |
| Suppliers | Gmail (seen) | Inbox | Avatar, name, one meta line, search on top | Paged list 40 rows (done), avatar + location + call |
| Brokers | Gmail (seen) | Inbox | Same row | Same row, commission as meta |
| Purchase creation | Odoo (seen) | Form, booking | Grouped sections, one primary action | Sections Details / Supplier / Terms / Products / Summary, no extra steps |
| Item entry | Spendee (seen) | Form | Amount first, optional fields collapsed | Item, unit, qty, rate visible; charges under "More"; footer above keyboard |
| Summary | Square (known) | Checkout | Total pinned, line items, one confirm | Pinned total, confirm button |
| History | Gmail (seen), ESPN (seen) | Inbox, table | Dense row, status chips, sticky filters | 2-line rows, one-line chip row (done) |
| Reports | Angi (seen), Stripe (known) | Analytics | KPI tiles, one chart per card, export | Tiles + chart cards; no invented data |
| Search | Samsung Food (seen), UNIQLO (seen) | Search | Recent, results with thumbnails, filters | Recent scans/searches, grouped results |
| Notifications | Gmail (seen) | Inbox | Unread dot, bulk read | Bell with count (done), unread style |
| Staff | Trello (seen) | Board | Cards by status | Task cards by status (exists) |
| Settings | Khan Academy (seen) | Settings | Grouped list with switches | Grouped list; sound/vibration/volume (done) |
| Owner admin | Linear (known) | Settings | Dangerous actions in a separate red group with confirm | Same; read-only SQL tool needs approved scope |
| Empty states | Nike Run Club (seen), Citymapper (seen) | Empty | Illustration, one line, one button | Scene SVGs on every empty list (partly done) |

## UI/UX audit (2026-12-20, 95 routes, phone/tablet/desktop, owner + staff)
Method: Playwright walk of every route with seeded data (pushState navigation, so the single-use refresh token survives), measuring overflow, tap targets under 44px, broken words, page errors, plus screenshots. Not covered: sheets/forms opened from a page, real keyboard, real phone.
| Area | Found | Status |
|---|---|---|
| Contacts | 1,497 rows rendered, page ~130,000px tall | Fixed: 40 per page + "Show 40 more" |
| Help, Assistant, Credentials | Leaked `flutter_app/lib/...` paths | Fixed: "Coming soon" card |
| Item page | Action bar hidden behind tab bar; title overflow; wrapped chips | Fixed |
| Home | Tools labels broke mid-word; duplicate bell; FAB over buttons | Fixed |
| Headers | Back was a text link on some pages and an arrow on others; Users title squeezed by buttons | Fixed: one 44px arrow (`BackBtn`), header wraps actions |
| Tap targets | 24-36px links/chips on Home, categories, item history, ledger | Fixed to 44px |
| Forms | Inputs 56px high, error text with no icon | Fixed: 48px, 14px labels, error icon |
| Wizard | No sense of progress on phone, title cut off, stale hint | Fixed: 3-step bar, wrapped title, hint |
| Sheets | Footer hidden by phone keyboard | Fixed: lifts above keyboard (code + tests; needs real-phone check) |
| Open | Staff bar has 6 tabs on phone; FAB/Add button overlaps last list row; sheets/forms not auto-audited | Not done |

## Information architecture (2026-12-20)
Decision: keep the structure from the Dart shell; it already matches the usage (5 primary tabs, rest under More). Nothing removed, no permission changed.
- Owner/admin/manager primary: Home, Stock, Reports, Purchases, Search. More ("Manage"): Catalog, Contacts, Barcode tools, Notifications, Settings, Help.
- Owner-only (inside Settings): users, backup, owner dashboard, business, credentials.
- Staff primary: Home, Stock, Scan, Search, Deliveries, Tasks (no money screens, no reports, no settings beyond sound/alerts).
- Quick actions: purchase FAB on owner pages; hidden on Catalog, item and purchase detail so it never covers actions.
- Dashboard shows today's numbers and what needs action; history, ledgers and per-item detail stay inside detail pages.
- Change proposed, not done: group staff tabs to 5 (merge Tasks into Home) after the client confirms.

## UI/UX redesign round 2 — status (2026-12-20, local commits, not pushed)
Shell: collapsible sidebar (68/224px, tooltips, `hx.sidebar`, `[`), 56px top bar, 52px phone header, 64px bottom nav; measured at 320–1920 with 0 horizontal overflow. Pages compacted: Home, Stock, Purchases/wizard/Add item, Contacts, page headers (auto back arrow on every non-top-level page).
Sweep (owner 52 routes + staff 14 routes × phone 393 / tablet 768 / desktop 1440, screenshots + overflow metrics): 0 overflow except phone `/purchase` (4px, fixed by dropping the Home icon from that header on phone). Fixed: missing back arrows, Home status row wrapping, wide desktop forms (now ≤760px), wizard "Dismiss" breaking, long item names in wizard lines, primary-soft contrast (4.48→4.7), avatar teal contrast.
Wizard flow checked at 320/393/430: supplier dropdown, validation error, filled sheet, More charges + focused input, items step, review — no clipping, 0 overflow.
axe (wcag2a+aa, 12 owner routes, phone): 0 violations except `/stock` nested-interactive (row `<button>` contains the Order `role=button`; needs the row split into sibling controls — open).
Open: item detail, login desktop layout, staff Home duplicate header, "Coming soon" pages (assistant, credentials, help), `/operations/checklist` backend IntegrityError on SQLite (staff_checklist_templates unique) seen in e2e logs, nothing verified on a real phone.
Round 2b (local): Stock row split into a row container plus separate Open/Order controls (axe: 0 violations on 8 routes, phone + desktop); supplier/broker stat numbers no longer wrap; login gets mint wash and roomier card. Merge note: `origin/Surag` (sales, assistant, catalog tidy) merges with main with one conflict, `web/src/shell/AppShell.tsx` (new shell vs his FAB/alert watcher edits).
