# One-time server setup. Run in an ADMINISTRATOR PowerShell from the repo clone:
#   git clone https://github.com/ANANDU-2000/harisree-warehouse.git C:\Warehouse
#   cd C:\Warehouse; powershell -ExecutionPolicy Bypass -File deploy\windows\install.ps1
# Installs Postgres 16, Python 3.12, Node, Caddy, NSSM; creates the database and backend\.env with fresh random secrets;
# builds the web app; registers two Windows services (backend, web) that start on boot; schedules a nightly DB backup.
# Safe to re-run: it never overwrites an existing backend\.env or the database password.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$Logs = Join-Path $Root 'logs'; New-Item -ItemType Directory -Force $Logs | Out-Null
function Rand($n) { -join ((1..$n) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) }) }
function RefreshPath { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }

Write-Host '1/7 Chocolatey + tools'
if (-not (Get-Command choco -ErrorAction SilentlyContinue)) {
  Set-ExecutionPolicy Bypass -Scope Process -Force
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-Expression ((New-Object Net.WebClient).DownloadString('https://community.chocolatey.org/install.ps1'))
  RefreshPath
}
$pgFile = Join-Path $Root 'deploy\windows\.pgpass.local'   # gitignored; holds the generated DB password
if (-not (Test-Path $pgFile)) { Set-Content $pgFile (Rand 24) -Encoding ascii }
$pgPass = (Get-Content $pgFile -Raw).Trim()
choco install -y python312 nodejs-lts git caddy nssm
if (-not (Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue)) { choco install -y postgresql16 --params "/Password:$pgPass" }
RefreshPath

Write-Host '2/7 Database'
$psql = (Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' | Select-Object -Last 1).FullName
$env:PGPASSWORD = $pgPass
$has = & $psql -U postgres -h 127.0.0.1 -tAc "SELECT 1 FROM pg_database WHERE datname='harisree'"
if ($has -ne '1') { & $psql -U postgres -h 127.0.0.1 -c 'CREATE DATABASE harisree' }

Write-Host '3/7 backend\.env'
$envFile = Join-Path $Root 'backend\.env'
if (-not (Test-Path $envFile)) {
  @"
APP_ENV=production
DEV_RETURN_OTP=false
DATABASE_URL=postgresql+asyncpg://postgres:$pgPass@127.0.0.1:5432/harisree
REDIS_URL=
JWT_SECRET=$(Rand 64)
JWT_REFRESH_SECRET=$(Rand 64)
# Set to 0 once the owner account exists, then: nssm restart HarisreeBackend
ALLOW_PUBLIC_REGISTRATION=1
# Web Push (optional): generate with  backend\.venv\Scripts\vapid --gen  then paste the keys here.
VAPID_PRIVATE_KEY=
VAPID_PUBLIC_KEY=
VAPID_SUBJECT=mailto:owner@harisreeagency.online
"@ | Set-Content $envFile -Encoding ascii
}

Write-Host '4/7 Backend'
Push-Location (Join-Path $Root 'backend')
if (-not (Test-Path '.venv')) { python -m venv .venv }
.\.venv\Scripts\python -m pip install -q --upgrade pip
.\.venv\Scripts\python -m pip install -q -r requirements.txt
.\.venv\Scripts\python -m alembic upgrade head
if ($LASTEXITCODE -ne 0) { throw "Database migration failed - see the error above" }
Pop-Location

Write-Host '5/7 Web build'
Push-Location (Join-Path $Root 'web'); npm ci; npm run build; Pop-Location

Write-Host '6/7 Services'
$py = Join-Path $Root 'backend\.venv\Scripts\python.exe'
$caddy = (Get-Command caddy).Source
foreach ($s in 'HarisreeBackend', 'HarisreeWeb') { if (Get-Service $s -ErrorAction SilentlyContinue) { nssm stop $s | Out-Null; nssm remove $s confirm | Out-Null } }
# One worker keeps in-memory state consistent; 20 users do not need more.
nssm install HarisreeBackend $py '-m' 'uvicorn' 'app.main:app' '--host' '127.0.0.1' '--port' '8010' '--workers' '1'
nssm set HarisreeBackend AppDirectory (Join-Path $Root 'backend')
nssm set HarisreeBackend AppStdout (Join-Path $Logs 'backend.log'); nssm set HarisreeBackend AppStderr (Join-Path $Logs 'backend.log')
nssm set HarisreeBackend AppRotateFiles 1; nssm set HarisreeBackend AppRotateBytes 10485760; nssm set HarisreeBackend Start SERVICE_AUTO_START
nssm install HarisreeWeb $caddy 'run' '--config' (Join-Path $Root 'deploy\windows\Caddyfile') '--adapter' 'caddyfile'
nssm set HarisreeWeb AppDirectory $Root
nssm set HarisreeWeb AppStdout (Join-Path $Logs 'web.log'); nssm set HarisreeWeb AppStderr (Join-Path $Logs 'web.log'); nssm set HarisreeWeb Start SERVICE_AUTO_START
New-NetFirewallRule -DisplayName 'Harisree Web 8080 (LAN)' -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow -Profile Private,Domain -ErrorAction SilentlyContinue | Out-Null
nssm start HarisreeBackend; nssm start HarisreeWeb

Write-Host '7/7 Nightly backup (02:00)'
$act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $Root 'deploy\windows\backup.ps1')`""
Register-ScheduledTask -TaskName 'HarisreeBackup' -Action $act -Trigger (New-ScheduledTaskTrigger -Daily -At 2am) -User 'SYSTEM' -RunLevel Highest -Force | Out-Null

Start-Sleep 6
try { $r = Invoke-RestMethod http://127.0.0.1:8080/health/ready -TimeoutSec 10; Write-Host "READY: $($r | ConvertTo-Json -Compress)" } catch { Write-Warning "Not ready yet - see $Logs\backend.log" }
Write-Host 'Done. Open http://localhost:8080 on this server, or http://<server-ip>:8080 from the office network.'
