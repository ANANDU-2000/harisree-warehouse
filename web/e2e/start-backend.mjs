// Starts the local backend for e2e on port 8010 with a throwaway SQLite DB (no secrets needed).
// `node start-backend.mjs live` = port 8020 with its own database that is kept, so test runs never sign the preview out.
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { resolve } from 'node:path'

const backend = resolve(import.meta.dirname, '../../backend')
const live = process.argv[2] === 'live'
const slot = Number(process.env.E2E_SLOT ?? 0) // see playwright.config.ts
const db = resolve(backend, live ? 'live-preview.db' : `e2e${slot || ''}.db`)
if (!live) try { rmSync(db) } catch { /* first run */ }
const py = resolve(backend, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python')
// Tests of one file share a sign-in token for minutes; the app itself refuses reuse after 30 seconds (tests/test_refresh_reuse.py).
const boot = 'import datetime, uvicorn; from app.routers import auth; auth._REFRESH_REUSE_GRACE = datetime.timedelta(hours=1); uvicorn.run("app.main:app", port=' + (live ? 8020 : 8010 + slot) + ')'
const child = spawn(py, ['-c', boot], {
  cwd: backend,
  stdio: 'inherit',
  env: {
    ...process.env,
    // 'test' makes the values below win over backend/.env (see config.py).
    APP_ENV: 'test',
    // Windows consoles default to cp1252; backend logs contain ₹ and arrows.
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    HEXA_USE_SQLITE: '1',
    DATABASE_URL: `sqlite+aiosqlite:///${db.replaceAll('\\', '/')}`,
    REDIS_URL: '',
    // Tests never talk to the paid live voice; the kept preview does.
    ...(live ? {} : { LIVE_VOICE_MODEL: '' }),
    // e2e must never send real push alerts.
    VAPID_PRIVATE_KEY: '',
    VAPID_PUBLIC_KEY: '',
    // Each e2e test sends its own X-Forwarded-For so the 20/min login limit (auth.py) is per test, as it is per device behind Caddy.
    TRUSTED_PROXY_COUNT: '1',
    ALLOW_PUBLIC_REGISTRATION: '1',
    JWT_SECRET: 'e2e-only-secret-0123456789abcdef0123456789',
    JWT_REFRESH_SECRET: 'e2e-only-refresh-0123456789abcdef0123456789',
  },
})
const stop = () => child.kill()
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('exit', stop)
