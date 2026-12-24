# Deploy the latest main: pull, install, migrate, build, restart, health check; rolls the code back if the health check fails.
# Run by the GitHub Actions self-hosted runner after CI passes, or by hand:  powershell -File deploy\windows\update.ps1
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $Root
$before = (git rev-parse HEAD).Trim()
# Lets the server read the code when the repository is private: a key that GitHub makes for this one run.
if ($env:GH_TOKEN) {
  $env:GIT_CONFIG_COUNT = '1'; $env:GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraheader'
  $env:GIT_CONFIG_VALUE_0 = 'AUTHORIZATION: basic ' + [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:$($env:GH_TOKEN)"))
}
$env:GIT_TERMINAL_PROMPT = '0'
git fetch origin main
if ($LASTEXITCODE -ne 0) { throw 'Could not read the code from GitHub - not deploying' }
Remove-Item Env:GH_TOKEN, Env:GIT_CONFIG_COUNT, Env:GIT_CONFIG_KEY_0, Env:GIT_CONFIG_VALUE_0 -ErrorAction SilentlyContinue
git merge --ff-only origin/main
$after = (git rev-parse HEAD).Trim()
if ($before -eq $after) { Write-Host "Already at $after"; exit 0 }
Write-Host "Deploying $before -> $after"
powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'backup.ps1')   # safety dump before any migration
if ($LASTEXITCODE -ne 0) { throw "Pre-deploy backup failed - not deploying" }

Push-Location backend
.\.venv\Scripts\python -m pip install -q -r requirements.txt
.\.venv\Scripts\python -m alembic upgrade head   # migrations are additive, so the previous build still runs on the new schema
if ($LASTEXITCODE -ne 0) { throw "Migration failed" }
Pop-Location
Push-Location web; npm ci; npm run build; Pop-Location

nssm restart HarisreeBackend
$ok = $false
foreach ($i in 1..20) { Start-Sleep 3; try { Invoke-RestMethod http://127.0.0.1:8010/health/ready -TimeoutSec 5 | Out-Null; $ok = $true; break } catch { } }
if (-not $ok) {
  Write-Warning "Health check failed - rolling back to $before"
  git reset --hard $before
  Push-Location backend; .\.venv\Scripts\python -m pip install -q -r requirements.txt; Pop-Location
  Push-Location web; npm ci; npm run build; Pop-Location
  nssm restart HarisreeBackend
  exit 1
}
Write-Host "Deployed $after"
