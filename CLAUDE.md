# Harisree Warehouse — Flutter → React migration

Read `AGENTS.md` before any work. It holds the plan, the parity checklist and the rules.

## Layout
- `source/` — removed after the port; a backup copy is in Documents/warehouse-old-backup.
- `backend/` — the FastAPI backend, copied from the source unchanged (Phase 0). Edit only when a fix is required.
- `web/` — the new React PWA. All frontend work goes here.
- `deploy/windows/` — scripts and configs for the client's Windows server.

## Commands
- Backend: `cd backend; .venv\Scripts\python -m uvicorn app.main:app --reload --port 8010` (port 8000 is used by another app on this PC) · tests: `.venv\Scripts\python -m pytest -q`
- Web: `cd web; npm run dev` · `npm run typecheck` · `npm run lint` · `npm test` · `npm run e2e`
- API types: `cd web; npm run gen:api` (regenerates `src/api/schema.ts` from `http://127.0.0.1:8010/openapi.json`)

## Hard rules
- Port each screen from its Dart file. Never from memory or guesswork. Every field, button, validation, permission check and API call in the Dart screen must exist in the React screen.
- Never change the API contract or the DB schema to fit the frontend. Any schema change is an additive Alembic migration that the user has approved.
- Backend is the source of truth for money, totals, stock and permissions. The frontend only formats values (₹, en_IN).
- Never print or commit secrets. The `.txt` files in the root and every `.env` file stay out of git.
- A screen is done only when its row in the AGENTS.md checklist is ticked with evidence: e2e test passing and checked against the running API.
- No extra markdown docs. Plan and status live in AGENTS.md only.
