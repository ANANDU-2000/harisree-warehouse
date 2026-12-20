# Harisree Warehouse

Read `AGENTS.md` first: rules, the authoritative DESIGN SYSTEM, and the execution state (resume from its table). Work page by page in that order; update the table after each page.

- `backend/` FastAPI (edit only for a needed fix) · `web/` React PWA (all frontend work) · `deploy/windows/` client server scripts.
- Never print or commit secrets (`.env`, root `.txt`). No API/DB change without an approved additive Alembic migration. Backend owns money, stock, permissions.
- Commit locally per batch; push to `main` only with the user's explicit OK.
- The new design system in AGENTS.md overrides any older visual spec. No extra markdown files.
