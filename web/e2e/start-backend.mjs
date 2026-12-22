// Starts the local backend for e2e on port 8010 with a throwaway SQLite DB (no secrets needed).
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { resolve } from 'node:path'

const backend = resolve(import.meta.dirname, '../../backend')
const db = resolve(backend, 'e2e.db')
try { rmSync(db) } catch { /* first run */ }
const py = resolve(backend, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python')
const child = spawn(py, ['-m', 'uvicorn', 'app.main:app', '--port', '8010'], {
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
