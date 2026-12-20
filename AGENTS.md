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
Source: Refero reference screens (Shopify-style mobile inventory: white list rows, thin borders, one green accent, inline quantity fields, filter/sort icons beside search, 4–6 tab bottom bar). Refero filter `app_id=41` did not narrow results, so the reference is the verified inventory screens, not a confirmed app 41.
- Surfaces: page `#fafafa`, cards white, 1px border `#e1e3e5`, no gradients, no heavy shadows (`0 1px 0 rgba(0,0,0,.05)`). Radius: cards 12, inputs/buttons 10, chips full.
- Colour: primary `#008060` (pressed `#006e52`, soft `#f1f8f5`), text `#1a1a1a`, body `#4a4a4a`, muted `#6d7175`, error `#b42318`, warning `#8f5f08`, info `#245f94`. Colour carries meaning only (status), never decoration.
- Type: Inter, tabular numbers. Page title 18/20px bold, section 15px semibold, body 14–16px, label 12px. Money and quantities bold.
- Layout: phone header 52px + bottom nav 64px; tablet/desktop sidebar 68/224px (collapsible) + 56px top bar. Content padding 16/24px, card padding 14/16px, max width 1440 (forms 760). Inputs 52px phone / 44–48px desktop, touch targets ≥44px.
- Icons: Lucide only, stroke 1.75, sizes 18/20/24. SVG empty-state art lives in `web/src/ui/` and is reused.
- Motion: ≤200ms, ease-out, tied to meaning (sheet, toast, row feedback); honour `prefers-reduced-motion`. Sound optional, off until the user enables it, only for save/scan/error.
- Reference palette (read from Refero Shopify screens): page #F9F9F9/#FAFAFA, green #008060 for primary actions and the active tab, link blue #3874CA for secondary text links ("Select products", "Add customer" style), grey text #5E6060, placeholder #A4AAB1, danger rose #CD5B77 (ours #B42318 for contrast). Token `--color-link`.
- Reference icons: thin outline set (Lucide, one weight via `svg.lucide`): back arrow, filter, sort, search, cart, pencil, bell, home, orders, products, store; badges are small red dots/numbers.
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
| 20-21 | Settings | /settings, business, users(+:id), backup, credentials, help, /notifications | REVIEWING (settings, backup, business, users; credentials is a placeholder) |
| 22 | Remaining | /sales*, /assistant, /barcode/* (6), catalog duplicates/missing-codes/setup-reorder, /scan/:token | REVIEWING (fit the shell; no redesign) |
Known gaps: staff Home duplicate header; IntegrityError on `/operations/checklist/today` in SQLite e2e (uninvestigated); nothing verified on a real phone; AI keys not yet on the live server.
Open owner asks: DB manager/query tools and API-key manager (needs approved migration); staff 6-tab bar; import review (23 bag items as kg, 56 items no cost, 9 shared-GST supplier pairs).
Last task: full owner+staff sweep at 3 viewports: 0 overflow after purchase list fix. Next: second independent review of all groups, chart redesign (group 16), purchase entry as sectioned sheet, stock row quantity box, credentials page (needs migration approval).
