# Nightly pg_dump to C:\Warehouse-Backups (keeps 14 days). Copy that folder off this machine regularly (USB / another PC).
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$dest = 'C:\Warehouse-Backups'; New-Item -ItemType Directory -Force $dest | Out-Null
$env:PGPASSWORD = (Get-Content (Join-Path $Root 'deploy\windows\.pgpass.local') -Raw).Trim()
$dump = (Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_dump.exe' | Select-Object -Last 1).FullName
$file = Join-Path $dest ("harisree-{0:yyyyMMdd-HHmm}.dump" -f (Get-Date))
& $dump -U postgres -h 127.0.0.1 -Fc -f $file harisree
if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed' }
Get-ChildItem $dest -Filter *.dump | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-14) } | Remove-Item -Force
