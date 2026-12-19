# One-off master-data import (items + suppliers) on the server. Dry run by default; -Apply backs up first, then writes.
# The client's files travel on a temporary private branch `import-data` (deleted after the import) and are removed from disk afterwards.
param([switch]$Apply)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$tmp = Join-Path $Root 'import-tmp'
$py = Join-Path $Root 'backend\.venv\Scripts\python.exe'
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
New-Item -ItemType Directory $tmp | Out-Null
try {
  & git -C $Root fetch origin import-data
  if ($LASTEXITCODE) { throw 'git fetch import-data failed' }
  & git -C $Root archive origin/import-data -o (Join-Path $tmp 'data.zip')
  if ($LASTEXITCODE) { throw 'git archive failed' }
  Expand-Archive (Join-Path $tmp 'data.zip') -DestinationPath $tmp -Force
  $products = Join-Path $tmp 'Products list.xlsx'
  $customers = Join-Path $tmp 'Customer List.csv'
  foreach ($f in $products, $customers) { if (-not (Test-Path $f)) { throw "missing $f" } }

  if ($Apply) {
    "== backup before import"
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'backup.ps1')
    if ($LASTEXITCODE) { throw 'backup failed - not importing' }
  }

  $argv = @('-I', 'scripts\import_master_data.py', '--products', $products, '--customers', $customers, '--report', (Join-Path $Root 'logs\import-report.txt'))
  if ($Apply) { $argv += '--apply' }
  New-Item -ItemType Directory -Force (Join-Path $Root 'logs') | Out-Null
  $env:PYTHONIOENCODING = 'utf-8'; $env:PYTHONWARNINGS = 'ignore'
  Push-Location (Join-Path $Root 'backend')
  $ErrorActionPreference = 'Continue'
  & $py @argv 2>&1 | ForEach-Object { "$_" } | Where-Object { $_ -notmatch 'Deprecat|noload|results by|configure_mappers' }
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  Pop-Location
  if ($code) { throw "import script exited $code (nothing was committed)" }

  if ($Apply) {
    "== restarting backend so cached lists refresh"
    & nssm restart HarisreeBackend | Out-Null
    $ok = $false
    foreach ($i in 1..30) {
      Start-Sleep 2
      try { if ((Invoke-WebRequest 'http://127.0.0.1:8080/health/ready' -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200) { $ok = $true; break } } catch { }
    }
    "health after restart: $ok"
    if (-not $ok) { throw 'backend not healthy after restart' }
  }
}
finally {
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  "client files removed from the server temp folder"
}
