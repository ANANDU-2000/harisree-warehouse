# Runs on the server after CI passes. Everything new is built and checked first; the old version keeps running until the new one is ready.
# Leaves logs\update.json for App health in the owner's Settings. Prints no secrets.
param([string]$Root = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)), [string]$Api = 'http://127.0.0.1:8010/health/ready', [string]$Site = 'http://127.0.0.1:8080/', [int]$Tries = 20, [int]$Wait = 3)
$ErrorActionPreference = 'Stop'
Set-Location $Root
$before = (git rev-parse HEAD).Trim()
$web = Join-Path $Root 'web'; $live = Join-Path $web 'dist'; $next = Join-Path $web 'dist-next'; $old = Join-Path $web 'dist-old'
$script:step = 'read the code'; $switched = $false; $restarted = $false

function Write-Result([bool]$ok, [string]$version) {
  $logs = Join-Path $Root 'logs'; New-Item -ItemType Directory -Force $logs | Out-Null
  $json = @{ ok = $ok; version = $version.Substring(0, 7); at = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz'); step = $script:step } | ConvertTo-Json -Compress
  [IO.File]::WriteAllText((Join-Path $logs 'update.json'), $json)
}
function Assert-Done([string]$what) { if ($LASTEXITCODE -ne 0) { throw "$what failed" } }
function Remove-Build([string]$dir) { if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force } }
# A file being read at that moment blocks the rename for an instant: try again.
function Move-Build([string]$from, [string]$to) {
  foreach ($i in 1..10) { try { Move-Item -LiteralPath $from -Destination $to -ErrorAction Stop; return } catch { if ($i -eq 10) { throw }; Start-Sleep -Milliseconds 500 } }
}
function Get-MainFile([string]$html) { if ($html -match 'assets/index-[\w-]+\.js') { $Matches[0] } else { '' } }
function Test-Server { foreach ($i in 1..$Tries) { Start-Sleep $Wait; try { Invoke-RestMethod $Api -TimeoutSec 5 | Out-Null; return $true } catch { } }; return $false }

if ($env:GH_TOKEN) {
  $env:GIT_CONFIG_COUNT = '1'; $env:GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraheader'
  $env:GIT_CONFIG_VALUE_0 = 'AUTHORIZATION: basic ' + [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:$($env:GH_TOKEN)"))
}
$env:GIT_TERMINAL_PROMPT = '0'
git fetch origin main
if ($LASTEXITCODE -ne 0) { throw 'Could not read the code from GitHub - not deploying' }
Remove-Item Env:GH_TOKEN, Env:GIT_CONFIG_COUNT, Env:GIT_CONFIG_KEY_0, Env:GIT_CONFIG_VALUE_0 -ErrorAction SilentlyContinue
git merge --ff-only origin/main
if ($LASTEXITCODE -ne 0) { throw 'The code on the server was changed by hand - not deploying' }
$after = (git rev-parse HEAD).Trim()
if ($before -eq $after) { Write-Host "Already at $after"; exit 0 }
Write-Host "Deploying $before -> $after"

try {
  $script:step = 'backup'
  powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'backup.ps1')   # safety dump before any migration
  Assert-Done 'Backup'

  $script:step = 'build the screens'
  Push-Location $web
  npm ci; Assert-Done 'npm ci'
  npm run build -- --outDir dist-next --emptyOutDir; Assert-Done 'Build'
  Pop-Location
  $main = Get-MainFile (Get-Content -LiteralPath (Join-Path $next 'index.html') -Raw)
  if (-not $main -or -not (Test-Path -LiteralPath (Join-Path $next $main)) -or -not (Test-Path -LiteralPath (Join-Path $next 'sw.js'))) { throw 'The new screens are not complete' }

  $script:step = 'update the server'
  Push-Location (Join-Path $Root 'backend')
  .\.venv\Scripts\python -m pip install -q -r requirements.txt; Assert-Done 'pip'
  .\.venv\Scripts\python -m alembic upgrade head; Assert-Done 'Migration'   # migrations only add, so the version before still runs on it
  Pop-Location
  $restarted = $true
  nssm restart HarisreeBackend
  if (-not (Test-Server)) { throw 'The server did not answer' }

  $script:step = 'switch the screens'
  Remove-Build $old
  if (Test-Path -LiteralPath $live) { Move-Build $live $old }
  $switched = $true
  Move-Build $next $live
  $page = ''
  foreach ($i in 1..5) { try { $page = (Invoke-WebRequest $Site -UseBasicParsing -TimeoutSec 5).Content; break } catch { Start-Sleep $Wait } }
  if ((Get-MainFile $page) -ne $main) { throw 'The opened page is not the new version' }

  $script:step = 'done'
  Write-Result $true $after
  Remove-Build $old
  Write-Host "Deployed $after"
} catch {
  Write-Warning "$($_.Exception.Message) at '$script:step' - keeping $($before.Substring(0, 7))"
  Set-Location $Root
  if ($switched -and (Test-Path -LiteralPath $old)) { Remove-Build $live; Move-Build $old $live }
  Remove-Build $next
  git reset --hard $before
  if ($restarted) {
    Push-Location (Join-Path $Root 'backend'); .\.venv\Scripts\python -m pip install -q -r requirements.txt; Pop-Location
    nssm restart HarisreeBackend
    if (-not (Test-Server)) { Write-Warning 'The old version does not answer either' }
  }
  Write-Result $false $after
  exit 1
}
