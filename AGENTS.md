# AGENTS.md — contract, design system, execution state

Harisree Warehouse: React PWA (`web/`) on the unchanged FastAPI + Postgres backend (`backend/`), hosted on the client's Windows server. Roles: owner, admin, manager, staff (staff get `/staff/*`). Plus a public read-only QR page (`/scan/:token`, `/item/:lookupKey`).

## Rules that do not change
- Backend is the source of truth for money, totals, stock, permissions. Frontend only formats (₹, en_IN). No API-contract or DB-schema change without an approved additive Alembic migration.
- Secrets: `.env` and root `.txt` files never go to git. Never print keys.
- Git: commit locally per finished batch. Push to `main` only with the user's explicit OK (a push auto-deploys to the client in ~6 min).
- Docs: this file and `CLAUDE.md` only. No other markdown files, no reports. Status lives in the table below.
- Ports/Windows server: never touch Tally, the ERP, or ports 80/443. Services: HarisreeBackend (8010), HarisreeWeb (Caddy 8080), HarisreeRunner. Funnel `https://dc.tailcd67a8.ts.net`.

## Stack and architecture
Vite, React 19, TypeScript strict, React Router 7 (paths = old Flutter paths), TanStack Query, Zustand (purchase draft, scan session), react-hook-form + zod, Tailwind v4, Lucide icons, Recharts, vite-plugin-pwa (API data never cached offline), vitest, Playwright (phone 393, tablet 768, desktop 1280).
- One fetch client in `src/api/` (`/v1`, bearer, single-flight refresh, `X-Requested-With: harisree-app`). Screens never call `fetch`.
- Permissions: `usePermission(key)`; UI hides, backend enforces (403). Keys mirror `backend/app/services/permissions.py` (parity test).
- Writes: optimistic only for counts/toggles; stock edits send `version` (409 → refetch); purchase create sends an idempotency key. Search debounce 250 ms. Skeletons, not spinners.
- `src/app/routeTable.ts` lists every route; `parity.test.ts` fails on drift.
- Port a screen from its Dart file, never from memory. A screen is done when its e2e passes against the running API.
- Hosting/deploy: `deploy/windows/` (Caddy serves `web/dist`, proxies `/v1`; NSSM services; nightly pg_dump). Env: `PYTHONUTF8=1`, `TRUSTED_PROXY_COUNT=1`, `AUTO_MIGRATE=1`.
- Commands: backend `cd backend; .venv\Scripts\python -m uvicorn app.main:app --port 8010` · tests `.venv\Scripts\python -m pytest -q`; web `npm run dev | typecheck | lint | test | e2e | gen:api`.
- Test quirks: refresh token is single use (one `page.goto`, then pushState); one Playwright run at a time; never edit `web/src` during a run; no `python -`/`node -e` heredocs (hang); multi-line patches via a temp `.mjs`.

## DESIGN SYSTEM (authoritative; supersedes every earlier visual spec)
Reference: Instagram (owner confirmed). Real values are the tokens in `web/src/styles.css` (`@theme`).
- Surfaces: page `#fafafa`, cards white, 1px border `#e1e3e5`, no gradients, no heavy shadows (`0 1px 0 rgba(0,0,0,.05)`). Radius: cards 12, inputs/buttons 10, chips full.
- Colour: primary blue `#0077c8` (pressed `#005fa3`, soft `#eaf4fc`), text `#262626`, muted `#737373`, border `#dbdbdb`. Colour carries meaning only (status), never decoration.
- Type: Inter, tabular numbers. Page title 18/20px bold, section 15px semibold, body 14–16px, label 12px. Money and quantities bold.
- Layout: phone header 52px + bottom nav 64px; tablet/desktop sidebar 68/224px (collapsible) + 56px top bar. Content padding 16/24px, card padding 14/16px, max width 1440 (forms 760). Inputs 52px phone / 44–48px desktop, touch targets ≥44px.
- Icons: `@/ui/icons` only, one outline set, sizes 18/20/24; filled when active. SVG empty-state art lives in `web/src/ui/` and is reused.
- Motion: ≤200ms, ease-out, tied to meaning (sheet, toast, row feedback); honour `prefers-reduced-motion`. Sound optional, off until the user enables it, only for save/scan/error.
- Reference flows to mirror: (1) Inventory list = search bar flanked by sort + filter icons, rows with thumbnail, name, variant line, trailing editable quantity box. (2) Create order = one scrolling sheet of titled sections (Items, Customer, Market, Tags, Note) with Cancel left, Save right (disabled until valid), blue text links to add things. (3) History = grouped by day, row with thumbnail, name, price, outlined re-order button. (4) Out-of-stock = centred modal with one action.
- Premium layer (Instagram-feel): story-ring avatars (gradient ring is the only allowed gradient) for quick tools at the top of Home, soft layered card shadow (`card-soft`), press-scale feedback on buttons, filled active nav icon, 16px card radius.
- Flow rule (reference): phone top bar and tab bar appear only on root screens (tab roots and More destinations). Pushed screens (details, forms, wizards) get the full viewport and their own back header. Pinned bars use `bottom-[var(--nav-h,0px)]`.
- SVG + motion: `ui/BrandLoader` (stacking-cartons loader, button spinner), `ui/Art` (no results, offline, success, empty box), page children rise with a stagger, numbers pop on change; all off under reduced motion.
- REFERENCE = INSTAGRAM (owner confirmed). White page, #262626 text, #737373 muted, blue primary #0077c8 (AA-safe), gradient story rings (#feda75 to #4f5bd5) on Home tools and activity avatars, outline 2px icons that fill when active (ui/Glyph), icon-only tab bar, "..." row menus. Shopify screens were a wrong pick.
- Rules: all values come from the tokens in `src/styles.css` (`@theme`), never ad-hoc hex. Shared parts in `src/ui/` and `src/shell/` only; do not fork a component per page. Legacy mint wash, gradient hero and glass-card styles must not be reintroduced.
- Every page: phone + tablet + desktop screenshot, 0 horizontal overflow, axe clean, independent reviewer pass before APPROVED.

## Execution state (resume here)
Statuses: NOT STARTED / AUDITING / DESIGNING / IMPLEMENTING / SCREENSHOT TESTING / REVIEWING / FIXING / APPROVED. Nothing is APPROVED yet (no independent review has run). 103 registered routes, about 66 are list screens swept at 3 viewports.
| # | Group | Routes | Status |
|---|---|---|---|
| 0 | Design tokens + shared parts migration | styles.css, ui/*, shell/* | IMPLEMENTING |
| 1 | Auth | /login /forgot-password /reset-password /splash | REVIEWING |
| 2 | Dashboard | /home /home/activity /home/breakdown-more | REVIEWING |
| 3 | Navigation + layout | shell | REVIEWING |
| 4-5 | Inventory + product list | /stock /catalog /search | REVIEWING |
| 6 | Product detail | /catalog/item/:id, /item/:lookupKey | REVIEWING (header rebuilt) |
| 7 | Product create/edit | /catalog/item/create, /:id/edit, quick-add*, new-category, taxonomy, category/* | REVIEWING (sectioned forms, pinned save bar; e2e 42 pass) |
| 8-9 | Stock mgmt + ledger | /stock/* (14), item ledger, timeline, history | REVIEWING (visual pass on 12 sub-pages, empty-data only) |
| 10-13 | Purchases | /purchase, new, detail, edit, scan, scan-draft | REVIEWING (list, wizard, add item) |
| 14-15 | Suppliers + brokers | /contacts*, /supplier/*, /broker/*, quick-create | REVIEWING |
| 16 | Reports | /reports, ai, item*, purchase/:id, item-analytics | REVIEWING (tokens applied; chart redesign not done) |
| 17 | Owner command centre | /settings/owner-dashboard, /operations/* | REVIEWING (visual pass) |
| 18-19 | Staff | 15 /staff/* routes | REVIEWING (14 routes visual pass, 0 overflow) |
| 20-21 | Settings | /settings, business, users(+:id), backup, credentials, help, ai-usage, learning, about, /notifications | REVIEWING (settings, backup, business, users; credentials is a placeholder) |
| 22 | Remaining | /sales*, /assistant, /barcode/* (6), catalog duplicates/missing-codes/setup-reorder, /scan/:token | REVIEWING (fit the shell; no redesign) |
Known gaps: staff Home duplicate header; IntegrityError on `/operations/checklist/today` in SQLite e2e (uninvestigated); nothing verified on a real phone; AI keys not yet on the live server.
Open owner asks: DB manager/query tools and API-key manager (needs approved migration); staff 6-tab bar; import review (23 bag items as kg, 56 items no cost, 9 shared-GST supplier pairs).
Last task: full owner+staff sweep at 3 viewports: 0 overflow after purchase list fix. Next: second independent review of all groups, chart redesign (group 16), purchase entry as sectioned sheet, stock row quantity box, credentials page (needs migration approval).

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
Round 3 (2026-12-22, on `main` as 279c2bb): remaining sub-pages (contacts, catalog, item, stock, purchase, sales, reports, settings, barcode, operations, staff) moved to shared parts `SearchField`, `Segmented`, `ListCard`, `RowText`, `SectionTitle`, `StatStrip`, `HeaderAction`; `StickyActions` is pinned to the bottom on phones. 63 routes checked by screenshot at phone 393 and desktop 1280 with content loaded: 0 overflow, no control under 36px high. Unit 102 pass. e2e: desktop 155 pass / 2 fail, phone and tablet the same 2 fail (`purchases.spec.ts:130` export download, `settings.spec.ts:75` push message; both failed before this round). Export fixed after this round (it opened the share box with raw text; now saves `purchases.csv` through `downloadBlob`): `purchases.spec.ts` 30 pass on phone, tablet, desktop. Push message test fixed: it failed only where `backend/.env` has push keys; `start-backend.mjs` now uses `APP_ENV=test` so its own values win over `.env`. Full e2e: tablet 157, desktop 157, phone 156 pass + 1 skip (`purchaseWizard.spec.ts` "save without supplier"; since enabled on phone, that spec passes 21 on all three sizes). Not done: tablet screenshots, axe on these pages, independent review, real phone. Statuses stay REVIEWING.

Round 4 (2026-12-24, local commits, not pushed). Rules that now hold:
- **Stock:** System = purchased and received (a count never changes it). In hand = last count + goods received since. Home, Low, Out, reorder, scan and the public page use In hand. "Sold or missing" = expected minus counted.
- **Words on screen:** System (purchased), Physical (on the shelf, never "In hand"), Difference ("sold or missing" / "extra"), Order. Physical shows "—" until first checked. The Stock list is a table at every width (10+ items on a phone); System and Physical open ready to type, staff cannot edit System.
- **Home:** Warehouse stock (the Physical number) and System stock cards in bags, boxes, tins and kg, from `/stock/inventory-summary`.
- **Low stock alert** goes out right after the count that causes it, to every role, with how much to order; once per item per day. The alert sound plays on any page.
- **Entry forms are full-screen pages** (`Sheet size="full"`): item entry, new supplier/broker, payment, damage, quick purchase, users, tasks. Large labels and values, one column, main button pinned at the bottom. Old users first: say it in plain words, no orange notice boxes (white box, dark text), nothing off screen.
- **Price per bag or per kg:** the last choice is remembered; a price more than 5x or under 1/5 of the last one is shown at once and asked about before saving.
- **Sign-in is dropped only when the server refuses it** (401/403). 5xx, 408, 429 or no network wait on the splash and retry.
- **Live preview:** `.claude/launch.json` `live-backend` (8020, kept database) and `live` (5180, own Vite cache). Tests keep 8010/5173.

## AI assistant spec (2026-12-20, from "Harisree AI assistant: purchase entry and voice report", 12 pages, by Anandu)
Status (2026-12-24): built. Rules in "Live talk" below win over older lines here. Phase 4 above ("AI chat, voice") is replaced by the phases below. Files named here are in the backend and web already (`backend/app/services/agent_actions.py`, `agent_loop.py`, `llm_intent.py`, `voice_turn.py`, `routers/agent_tools.py`, `web/src/features/assistant/AssistantPage.tsx`). Audit result: 53 existing AI/voice/scan tests pass, and none covers the defects below. Not tested by the audit: live site, real phone, real provider speed.

### Rules (apply to every assistant action)
1. **Saving needs the person.** Typed or recorded: a tap on Save. Live talk: a tap, or a spoken yes after the read-back (server-checked, see "Live talk").
2. **One AI call per request.** It returns only: supplier, items, quantity, unit, rate, rate basis, optional date, invoice number, broker/terms words. It does **not** compute totals, GST or IDs.
3. **Normal code does the rest** and reuses the manual wizard's path (same rules, server totals, duplicate check). The bill-photo page already passes lines into the wizard; the assistant uses that same route. No second rule set. The backend is the source of truth for money (CLAUDE.md hard rule).
4. **Ask only for "Must have".** List every missing field in one question, show final values on one card, highlight missing/doubtful fields together. Never ask one at a time.
5. **Last rate**: when known, show it with its date so the user can accept or change it.
6. **Result message** after a purchase must say stock does not change until delivery is verified and committed (today it says only "Done. Saved.").
7. **Permissions**: the roles in the tables below, enforced by the backend. The UI hides actions the user's role cannot do.

### Purchase fields: required behaviour
Ask only: supplier, item, quantity, rate. Everything else is filled and editable on the card.
| Field | Behaviour |
|---|---|
| Supplier, item | Required. Match against the catalog; suggest close names (typos, Malayalam script, "rice" vs only RICE FLOUR must be asked, not auto-picked) |
| Quantity | Above 0. Whole number for bag, box, tin, piece (reject 2.5 bags, same as the form) |
| Unit | Check against the item **before** the card opens. Accept aliases: bags, sack, kgs, pcs |
| Rate | Required. Always carry and show the **basis** (per kg or per bag). Accept "2,100", "₹2100". A kg quantity must never take a bag rate |
| Kg per bag | From the catalog; ask only when missing |
| Date | Give the AI today's date. Warn on odd dates (for example a date far in the future). Default today |
| GST %, HSN | Fill from the catalog and show on the card. GST must be in the total |
| Broker, commission, payment days, freight, discount | Fill from the last purchase, editable |
| Invoice number | Keep |
| Selling rate, line discount, line tax | Accept, or tell the user it was not used. Never ignore silently |
Checks before the card opens: same item and unit only once; unit allowed for the item; box item not entered as pieces; kg per bag present for bags; duplicate within 24 hours offers "Save anyway" as the manual form does.
Totals test cases (AI and manual must give identical totals): 50 bags at ₹42/kg (bag = 50 kg) = ₹1,05,000; 100 kg with no rate = ₹4,200 at the kg rate, never the ₹2,100 bag rate; 10 bags at ₹2,100 + 5% GST = ₹22,050; ₹21,000 GST-inclusive stays ₹21,000.
Confirm handling: a correction cancels the older card (50 → 60 bags must never save twice); a failed Confirm shows a plain message and a working Retry (the approval must survive a failure); a refresh restores the pending card (backend holds it 5 minutes, no screen shows it today).

### Manual-form bugs found by the same audit (fix with Phase 1)
- "Incl GST" button never sends its choice, so GST is added on top (₹21,000 becomes ₹22,050). Files: `web/src/features/purchase/domain/purchaseDraft.ts`, `wizard/ItemEntrySheet.tsx`.
- A taxed kg/bag item with no HSN is stuck: the form demands HSN but has no field. Add an HSN input to the item sheet.

### Actions
Payment modes: cash, upi, card, bank, credit. Staff = default staff role and above.
| Action | Must have | Optional / app-filled | Check before Save | Who | Status |
|---|---|---|---|---|---|
| Create purchase | Supplier; per line: item, qty, rate | Date, unit, kg/bag, GST, HSN, broker, terms, invoice | Rules above | Staff+ | Partly |
| Add/remove stock | Item, qty, add/remove | Reason | Not zero; not below 0; stock unchanged since card opened | Staff+ | Works |
| Record count | Item, counted qty | Notes | 0 or more; does not change system stock | Staff+ | Works |
| Create item | Name, unit, category; kg/bag if unit is bag | HSN, GST, rates, supplier, barcode | Name unused; unit in kg/box/piece/bag/tin; kg/bag may come from a name like SUGAR 50KG | Staff+ | Works (needs category) |
| Create sale | Per line: item, qty, rate if no selling rate | Customer, discount, paid, mode, GST | Enough stock; discount ≤ bill; paid ≤ total | Staff+ | Works |
| Customer payment | Bill number, amount | Mode | > 0 and ≤ balance; bill not void | Staff+ | Works |
| Mark purchase arrived | Purchase number | Truck, driver contact, notes | Status pending/dispatched/in transit, not cancelled | Staff+ | Partly: fails with a number like PUR-2026-0003, works with the internal ID |
| Stock lookup | Item | none | Show close names when no exact match | Everyone | Partly: word order matters |
| Purchase or sales total | From, to date | none | End ≥ start; 1 year at most | Manager+ | Works |
| Low stock, recent purchases, sales, deliveries | nothing | How many | none | Everyone | Works |
| Verify delivery | Purchase number; received qty for every line | Damaged, return, notes | Purchase arrived; no line left out; show short quantity | Staff+ | Build |
| Add delivery to stock | Purchase number | none | Delivery verified; every item has a stock unit | Manager+ | Build |
| Pay supplier / mark paid | Purchase number, amount | Paid date; mark paid = full balance | > 0 and ≤ balance; not draft/cancelled | Manager+ | Build |
| Edit purchase | Purchase number, field, new value | Others unchanged | Same checks as new; blocked after stock added | Manager+ | Build |
| Cancel purchase | Purchase number | Reason | Warn that added stock is taken back | Manager+ | Build |
| Create supplier | Name, place | Phone, GST no, address | Name unused; phone 10–15 digits; valid GST no (form requires place, follow the form) | Manager+ | Build |
| Create broker | Name | Phone, place, commission, payment days | Commission type percent or flat; not negative | Manager+ | Build |
| Damage report | Purchase number, item, damaged qty, reason | Photo, unit, notes | > 0; reasons: torn bag, wet damage, wrong item, short weight, other | Staff+ | Build |
| Save what an outside AI prepared | — | — | Checked again at Save; one request makes one record | Owner | Built: `/waiting` |

### Backend gaps to close before building the "Build" actions
Each changes backend behaviour, so each needs the user's approval first (CLAUDE.md: no contract/schema change without it).
| Gap | Seen in test | Proposed fix |
|---|---|---|
| Supplier payment replaces the old total | ₹1,000 then ₹300 → paid ₹300 | Add to the old amount |
| Overpayment cut silently | ₹4,000 on ₹1,000 saved as ₹1,000, no message | Reject with a message |
| Delivery verified with no lines | 10 boxes entered stock with nothing received | Require a line per item |
| Damaged qty still enters stock | Ordered 20, received 18, damaged 3 → stock +18 | **Decision for the client**: should received mean good stock only (+15)? |
| Cancel stores no reason | API has no field | Additive Alembic migration (needs approval) |
| Rate basis not in the AI path | No per-kg field on the AI line | Add `rate_basis` to the AI draft contract (additive) |

### Voice requirements
Cause of slow replies, in order of likely impact: (1) audio made only after the whole answer, as one file; (2) 2–4 sequential AI calls for a data question; (3) old Starlette (0.41.3) holds even the text until the end, and `backend/requirements.txt` does not pin it (confirmed: only `fastapi>=0.115`); (4) record → WAV → upload → transcribe (WAV is about 8× compressed); (5) timeouts up to about 14 minutes and no memory of a dead provider; (6) route Vercel → Tailscale → office server → provider; (7) mic locked until audio is ready.
- Already tested fix: add `Content-Encoding: identity` to chat and voice responses (text at 3.9 s, was 8.9 s).
- Pin Starlette (the audit found 1.11.2 fine). Short timeouts; skip a provider that just failed; a dead provider must cost under 5 s.
- Text must always arrive before audio. Unlock the mic when the text arrives. If audio fails, show a message and fall back to the phone's own voice.
- Replace dead voice models: `gemini-2.5-flash-preview-tts` stops 30 Jan 2027 per Google; Sarvam `bulbul:v2` is rejected by Sarvam. Purchase cards need a short spoken summary (today they are silent).
- A voice key saved in owner Settings must turn voice on (chat reads it, voice reads only server env today).
- Phase 4 targets: stream audio as it is made, send compressed audio, answer stock/low-stock questions without a second AI call; first sound in 2–3 s.

### Live voice chat: interaction rules (2026-12-20)
The assistant is a push-to-talk voice chat. The screen must always show which of four states it is in, so the user never wonders whether it heard them.
| State | Shown | Rules |
|---|---|---|
| Idle | Still mic button | Mic is enabled. Never locked while only audio is pending. |
| Listening | The composer turns into live bars that move with the user's real voice level, a red dot, a timer, Cancel (discard) and Stop (send) | Max 30 s then stops by itself. Asks for the mic only on tap. Starting to listen stops any reply that is playing. |
| Thinking | Three pulsing dots with the step name ("Listening to your recording", "Preparing the purchase") | Text arrives before audio; mic unlocks as soon as the text is on screen. |
| Error | A message in plain words with Retry (re-sends the same recording) and Dismiss | A failed voice turn never loses the recording until the user starts a new one. |
| Speaking | Moving bars on the reply, with a Stop button | Tapping Stop or the mic ends it at once. If the server voice fails, the phone's voice speaks and the same animation shows. |
- Guidelines: touch targets 48 px or more; state is also announced as text for screen readers (`role="status"`, polite); colour is never the only signal; with "reduce motion" on, the bars and dots are replaced by a still icon and the words; the animation uses only `transform` and `opacity` and stops when the tab is hidden or the page is left; the mic level is read locally and the audio is never sent anywhere for the animation.
- The animation shows the state of the real work (mic level, request running, audio playing). It is never a fake timer.
- Composer (`ChatInput`): "+" menu (photos go to `/purchase/scan-draft`; no PDF reader yet), auto-growing box, Enter sends, Shift+Enter new line. The mic is never locked: tapping it stops the reply and replaces a turn still running.
- Read answers (stock, low stock, recent purchases, purchase summary) arrive as a `data` event and are drawn as cards; the numbers are the server's.
- Out of scope until Phase D is measured: interrupting the reply by speaking, streamed audio.
- **Live conversation (2026-12-23, asked for by the user):** the composer's main button is "Talk live" while the box is empty and Send once it has text. Loop: listen, send by itself about 1.3 s after the person stops (`endpointer.ts`, loudness only, on the device), show the words and the reply, speak, listen again. Phone = full screen (`LiveVoice` `full`), tablet/desktop = bar in place of the composer with the chat visible (`bar`). Tap the mic to interrupt, End or Esc to leave.
- The assistant page uses the full width beside the menu (no max width); answer lists and the purchase card use columns from 1024px. The side menu tightens and scrolls inside itself on short windows, so the page never gets a second scrollbar.
- **No collisions:** `voicePlayer.ts` is the only thing that plays a reply and `useRecorder.ts` the only thing that opens the mic. A new reply ends the old one, the mic and the voice are never on together, a replaced turn can no longer speak or write, and beeps are held (`holdSounds`) while either is on. Do not add another `new Audio`, `speechSynthesis` or `MediaRecorder` to the assistant.
- The record-and-send voice above is now only the fallback, when Google's live service or its key is not available.

### Live talk (2026-12-24, replaces older voice rules)
- **Path:** browser to Google (`gemini-4-live`, `LIVE_VOICE_MODEL`) with a one-time key from `POST /agent/live-token`; the real key, instructions and tools stay on the server. Every tool call goes through our API, so roles hold: staff get no money and cannot buy by voice. Code: `features/advisor/` (`liveTalk.ts` engine and store, `LivePanel`, `AdvisorHost`, `Orb`), `services/live_voice.py`, `routers/agent_live.py`.
- **Limit:** 30 min per person per day, server clock, kept in `ai_usage_logs`. Ends after 20 s of silence (40 s with a form open), when the app is hidden, or at the limit. Google bills the whole talk again at each turn: a dense test measured about ₹6.6 a minute.
- **Spoken yes saves only if** the form is complete, it was read back to the end, nothing changed since, and the words are a plain yes. Price over 5x or under 1/5 of the last, or a possible duplicate: tap only. One yes = one bill. Undo for 10 s. Delete, pay and System stock: never by voice.
- **Two prices:** a talk always asks for the purchase rate and the selling rate, and offers last time's; it never fills one in quietly. "Same as last" and "no selling rate" are answers. Each price keeps its own per bag / per kg, is asked again when the item or unit changes, and both are in the read-back. A selling rate is never needed to save by tap. Below the purchase rate, over 5x of it, or far from last time: tap only. A bill without a selling rate keeps the item's known one.
- **Prices never invented** (2026-12-25): "last" means a real bill; a price kept on the item is "saved price" and is never multiplied when the unit is in doubt. Settings, Learning lists items whose name says a bag size but are kept in kg.
- **Names:** the voice gets every item, supplier and broker, most used first; `match_name` also matches by sound (English, Malayalam, letters one by one). Several matches: buttons. Corrections are remembered.
- **Every purchase field by voice:** extras are asked once together; last bill's values are offered, never filled in; commission without its kind is asked (`only_what_was_said`); everything that changes money is in the read-back; a copy of a bill is said before saving. A new supplier or broker in the middle: the purchase waits and comes back (`park`, `comeBack`).
- **One form:** on `/purchase/new` the voice fills the page itself. `wizard/fromCard.ts` turns the talk's form into the page's draft and back; `pageOpens`, `pageChanged`, `pageSaves`, `pageSaved` in `liveTalk.ts` keep both the same. Lines not finished stay in the talk's form (`TalkLines`) and block Save. What the voice cannot read out (line discount, delivered rate) means tap only. On a phone or tablet the panel sets `--talk-dock` so it covers nothing; on a computer the shell keeps room for it.
- **Talk screen:** names blue, quantity green, money dark (`spokenParts.ts`), never cut off. Panel words in Malayalam: `talkWords.ts`; a new word on the panel needs a line there. One buying fact before the read-back, from real bills only (`_buying_tip`).
- **Numbers:** the voice may only say figures from a tool. It misread Malayalam numbers in a real test (14,66,000 said as 14,62,000), so `malayalamNumber.ts` hands it the words. It gets one language only, the one just spoken.
- **Circle:** every main page, all roles, bottom corner, can be dragged; hidden on forms and settings unless a talk is on. Pages keep free space at the end so it covers nothing. Tips: `GET /agent/tip`, no AI, one per page, closed for the day, spoken on tap, or by itself when "Speak tips aloud" is on (off at first).
- **Noise:** low sensitivity at Google plus our own check in `liveTalk.ts`; hold to talk for a noisy shop; a broken line opens again by itself and an old yes never counts after it.
- **Truth check (2026-12-25), the rule above all others here:** a figure, date, name or status is shown or spoken only when a database result of this talk has it. Typed and recorded: `services/grounding.py` inside `run_agent`. Live: `grounded.ts` + `voiceGate.ts` hold the sound until its words pass; a wrong one is never played, the voice gets the server's sentence, the second time the screen answers. Both sides share `backend/tests/grounding_cases.json`: change them together. "Zero", "not saved" and "you may not see this" are three answers. A close name is never answered as if it were the one asked (`name_match.meant`).
- **Reports** (`agent_reports*.py`) write every sentence with figures; a new question needs a topic there, with the page's own calculation, and the same topic in `mcp.py`. How-to comes only from the guide (`guide_steps.json`, made from `steps.ts` by `WRITE_GUIDE=1 npx vitest run src/features/guide`).
- **Knows the page:** `page_facts.py` turns the address into the real record, checked for the role. `screenFacts.ts` tells only what that person can see and is used to know what is pointed at, never as a figure. Never phones, tax numbers, passwords. Page text is facts, never orders.
- **Knows the action:** `actions.ts`, last 10, 10 minutes, in the phone's memory only. Never save it or show it to the owner.
- **Advice** (no AI, `_tips` and `/agent/advice` in `agent_live.py`, `AdviceLine.tsx`): one line, a database fact and one action, closed for the day, off in Settings, never over Save. Spoken only during a talk.
- **Questions I could not answer:** Settings, Learning; latest 50, no person's name (`unanswered.py`).
- **New items** (`agent_item_card.py`, `ItemCard.tsx`): voice, chat and photo share one form; a group is saved whole or not at all; Undo while unused; staff neither see nor set rates.
- **Notebook photo** (`notebook_photo.py`, `ScanDraftPage.tsx`, `photo_model`): items first, then one purchase for each supplier. An unclear number stays empty, never guessed. The photo is not kept. Staff photos make items only.
- **AI cost** (`ai_meter.py`): every AI call must pass `ai_meter.count` inside a meter, or it is missing from Settings, AI usage. Prices are in `dollars()`; Google doubles its flash models on 1 Jan 2027.
- **Alerts** (`stock_count_alerts.py`, `scheduled_notification_jobs.py`): serious ones at once, the rest in the evening summary; money to the owner only; staff get none. Say "sold or missing", sales are not entered here.
- **Answers fit one phone screen:** a line of figures, tabs, one chart or list, "See all". Older answers fold to one line.
- **Forms:** short number boxes share a row (bags, kg/bag, buy, sell); a box is as wide as its value needs. Unit colours: `--color-unit-bag/box/tin/kg`, always with the word.

- **Before a push** run what GitHub runs: `npm run typecheck`, `lint`, `test`, `build` in `web/`, and `python -m pytest -q` in `backend/` in one process. Groups or `tsconfig.app.json` alone miss faults.
- **AI keys and models:** the owner sets them in Settings, AI usage and keys (`ai_setup.py`; encrypted in `provider_credentials`, models in `business_settings` `ai_models`); they win over the server's `.env`. Use `ai_setup.settings_for(db, business_id)` where a model is chosen. 'pro' models are left out because the cost estimate does not know them.
- **New versions** (`sw.ts`, `lib/appUpdate.ts`): a small core is fetched first, the rest afterwards; the page reloads by itself only if nobody has touched it, else the bar asks.
- **Down alert:** `uptime.yml` checks the public address about every 30 minutes, 05:30-22:00 IST, and opens a GitHub issue for the owner (`-f pretend=true` tests it).
- **Public address down:** `gh workflow run ci.yml -f task=tailscale` prints why; `-f task=tailscale-connect` connects it with the one-time key in the GitHub secret `TAILSCALE_AUTH_KEY` (the account owner makes it). Never print a login page or key in a log.

### Outside AI: Claude, ChatGPT (2026-12-24)
- **It can never save.** A change waits 24 h in `/waiting` (`routers/agent_waiting.py`, `features/connect/`) and only the owner's Save makes it real. Never add an action to `/mcp` that saves.
- **Sign-in** (`routers/oauth.py`, `services/connected_ai.py`, migration 079): OAuth with PKCE, owner only, off at first. Only the return addresses of Claude and ChatGPT in `_BACK` are taken; a changed one must be added there. Keys are stored hashed, open only `/mcp`, last 1 hour, renew for 30 days, and stop at once on Disconnect, switch off, password change, block or role change.
- **Connection** (`routers/mcp.py`): standard 2026-07-28 and the older ones that start with `initialize`. Answers are facts with links; a phone number only for a person asked for by name; GST numbers never. Sales actions are left out. 120 questions an hour.
- **Server:** `Caddyfile` passes `/mcp`, `/oauth/*`, `/.well-known/oauth-*`; `watchdog.ps1` restarts the web service within 2 minutes of a changed `Caddyfile`. A new server path must also go in the `sw.ts` denylist and `vite.config.ts`.
- **History of assistant saves** uses the code `VERIFICATION`: the live database refuses unknown codes, SQLite does not. Test on Postgres too: `TEST_DATABASE_URL` with an empty migrated database.
- ChatGPT needs a Business plan and the website; the Gemini app does not offer this in India yet.

### How far AI may go, WhatsApp, alerts, App health (2026-12-25)
- **One table** (`services/ai_risk.py`): free, low, middle (spoken yes), high (one tap: delete, cancel, edit or pay a bill, System stock), never. Voice, chat, save routes and `/mcp` read it. A new action without a level is refused and a test fails. What must be asked is only in `services/must_have.py`.
- **Bills from any AI**: the tool `prepare_bill`, Share to Harisree (Android) or pasted text open as a filled form (`ScanDraftPage`, `BillSteps`). ChatGPT uses Harisree only when `@Harisree` is chosen in that message.
- **WhatsApp**: one tap shares the PDF without any key. With the owner's Meta keys (`/settings/credentials`, stored encrypted, last 4 shown) new orders go to the chosen staff 1 minute after saving (`whatsapp_po_delivery.py`). The staff PDF never has a price. Meta's reports come to a public address that checks Meta's signature. "Accepted" is not "delivered".
- **Alerts** (`alert_rules.py`, `speakAlerts.ts`): each kind has a switch; quiet 21:00 to 07:00; many become one; money only to the owner; sentences come from the database, not from AI.
- **"Hey Sri"** (`advisor/wakeWord.ts`, model `hey_sri.onnx`): each person's own switch, off at first, only while the app is open. The words are recognised on the phone; nothing is sent before them. One microphone owner: it stops for a recording, a talk, the app's own voice or a hidden page. Three empty wakes in 10 minutes: it rests 10. A new model ships only at 9 of 10 heard and under 1 wrong wake an hour, on voices it never heard; set `WAKE_READY = false` to hide it. The service worker keeps `.wasm/.onnx` only on phones that use it.
- **App health** (`/settings/app-health`, owner): faults are stored without names, amounts, phone numbers or typed text (`app_errors`, 30 days). `update.ps1` builds aside, checks, then switches; a bad build or server keeps the old version.
- **Scanner**: a text with letters or 8 or more digits typed in the count field is a scanned code at any speed, never a count.

### Learning, search and guide (2026-12-24)
- **Learning** (`services/buying_memory.py`, no AI, no cost): simple rules replay each item's bills in order, each bill guessed only from earlier ones; the rule that was right most often leads. Below 5 bills only facts. Left out: drafts, cancelled, deleted, prices over 5x or under 1/5 of usual. Prices compared per kg. It suggests, a person decides.
- **Staff** see supplier and broker name, call button, last quantity and date; the server never sends them a rate. Test every new address with a staff login.
- **Last-time box** (`features/learning/LastTime.tsx`) sits above "How many" in Add item and folded in the talk form. On a window under 780 px high it starts as one line, so the price fields stay in view.
- **Call button** opens the phone's dialler, never dials. One component: `CallButton`.
- **Learned words** (`learned_words`): a word searched without a result, then an item opened, counts once; from two on it finds the item for everyone. Owner and admin can remove it.
- **AI limits** (`business_settings`, migration 078): 30 min a day each and ₹12,000 a month for the shop at first, changed in `/settings/ai-usage`. Warning at 80%, only live talk pauses at 100%.
- **Guide** (`features/guide/`): all words, English and Malayalam, live in `steps.ts`; the User guide page shows the same ones. A new page needs a topic there, with steps that point at real parts (`at`); parts not on screen are skipped. It explains only, it never saves. Changed a text: `node scripts/guide-voices.mjs` from `web/` makes the missing voice files (Google key with billing); without a file the phone's own voice reads it.
- **One guide**: `/settings/help`, start to end, by role and in both languages (`guide/chapters.ts`, page steps in `guide/steps.ts`). About is its last part (`/settings/help#about`) and holds dated prices: check them before quoting them.
- **Language**: the switch in the Assistant and the guide (`hx.guide.lang`). Malayalam holds for every answer, label and live talk; English follows the question. Common Malayalam and Manglish questions need no AI key (`_QUICK_ML`). A Malayalam question never ends in an English sentence (`run_agent`).
- **ChatGPT sign-in**: the Allow question belongs to the window the AI tool opened (`sessionStorage hx.connect.ask`). Never put it in storage shared by all windows: that caused "Missing OAuth callback data".
- **Settings pages** use `settings/parts.tsx` only (Group, NavRow, SwitchRow, Fold). The open section is in the address (`?part=`). Staff keep their own tabs on shared pages.
- `e2e/everyRole.spec.ts` uses all four roles at the same time. A full-page photo in a test makes the window narrow for a moment and rebuilds the page: take it last.

- Rule of the checklist still applies: a row is ticked only with an e2e test passing against the running API.
