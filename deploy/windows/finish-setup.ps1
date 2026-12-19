# One-shot server housekeeping, run from GitHub Actions (workflow_dispatch) or by hand. Safe to re-run. Prints no secrets.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$envFile = Join-Path $Root 'backend\.env'
$lines = [System.Collections.Generic.List[string]](Get-Content $envFile)
function Set-EnvKey($k, $v) {
  $i = $lines.FindIndex({ param($l) $l -like "$k=*" })
  if ($i -ge 0) { $lines[$i] = "$k=$v" } else { $lines.Add("$k=$v") }
}
function Get-EnvKey($k) { ($lines | Where-Object { $_ -like "$k=*" } | Select-Object -First 1) -replace "^$k=", '' }
$changed = $false

# 1. users count (needs the owner account first)
$env:PGPASSWORD = (Get-Content (Join-Path $Root 'deploy\windows\.pgpass.local') -Raw).Trim()
$psql = (Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' | Select-Object -Last 1).FullName
$users = [int](& $psql -U postgres -h 127.0.0.1 -d harisree -tAc 'select count(*) from users').Trim()
Write-Host "users: $users"

# 2. close public registration once an owner exists
if ($users -gt 0) {
  if ((Get-EnvKey 'ALLOW_PUBLIC_REGISTRATION') -ne '0') { Set-EnvKey 'ALLOW_PUBLIC_REGISTRATION' '0'; $changed = $true; Write-Host 'registration: closed now' }
  else { Write-Host 'registration: already closed' }
} else { Write-Host 'registration: STILL OPEN (no owner yet - create the owner first)' }

# 3. VAPID keys for push (only when empty)
if (-not (Get-EnvKey 'VAPID_PRIVATE_KEY') -or -not (Get-EnvKey 'VAPID_PUBLIC_KEY')) {
  $py = Join-Path $Root 'backend\.venv\Scripts\python.exe'
  $out = & $py -c "import base64;from cryptography.hazmat.primitives.asymmetric import ec;from cryptography.hazmat.primitives import serialization as s;k=ec.generate_private_key(ec.SECP256R1());b=lambda x:base64.urlsafe_b64encode(x).rstrip(b'=').decode();print(b(k.private_numbers().private_value.to_bytes(32,'big')));print(b(k.public_key().public_bytes(s.Encoding.X962,s.PublicFormat.UncompressedPoint)))"
  Set-EnvKey 'VAPID_PRIVATE_KEY' $out[0]; Set-EnvKey 'VAPID_PUBLIC_KEY' $out[1]; Set-EnvKey 'VAPID_SUBJECT' 'mailto:admin@harisree.local'
  $changed = $true; Write-Host 'push keys: generated'
} else { Write-Host 'push keys: already set' }

# 2b. skip the broken startup stock backfill (it rewrites stock on every start; an empty DB needs nothing)
if ((Get-EnvKey 'AUTO_STOCK_BACKFILL_ON_START') -ne '0') { Set-EnvKey 'AUTO_STOCK_BACKFILL_ON_START' '0'; $changed = $true; Write-Host 'startup stock backfill: disabled' }

if ($changed) {
  Set-Content $envFile $lines -Encoding ascii
  nssm restart HarisreeBackend | Out-Null; Start-Sleep 8
}

# 4. checks
foreach ($s in 'HarisreeBackend','HarisreeWeb','HarisreeRunner') { "{0}: {1}" -f $s, (Get-Service $s -ErrorAction SilentlyContinue).Status }
$r = Invoke-RestMethod http://127.0.0.1:8080/health/ready -TimeoutSec 10
"health: schema_ok=$($r.schema_ok)"
"push keys configured: $([bool]((Get-EnvKey 'VAPID_PRIVATE_KEY') -and (Get-EnvKey 'VAPID_PUBLIC_KEY')))"
"registration setting: ALLOW_PUBLIC_REGISTRATION=$(Get-EnvKey 'ALLOW_PUBLIC_REGISTRATION')"
(Get-ChildItem C:\Warehouse-Backups -Filter *.dump | Sort-Object LastWriteTime | Select-Object -Last 1 | ForEach-Object { "latest backup: $($_.Name) $($_.Length) bytes" })

# 5. read-only report: folders, database, ports (no secrets, no file contents)
"--- folders (C:\Warehouse) ---"
Get-ChildItem $Root -Force | Where-Object { $_.Name -notin '.git','node_modules' } | ForEach-Object { "{0}{1}" -f $_.Name, $(if ($_.PSIsContainer) { '\' } else { '' }) }
"backend\.env exists: $(Test-Path $envFile)  web\dist exists: $(Test-Path (Join-Path $Root 'web\dist\index.html'))  logs: $((Get-ChildItem (Join-Path $Root 'logs') -ErrorAction SilentlyContinue | Measure-Object).Count) files"
"--- database harisree ---"
& $psql -U postgres -h 127.0.0.1 -d harisree -tAc "select 'size: '||pg_size_pretty(pg_database_size('harisree'))||', tables: '||count(*) from information_schema.tables where table_schema='public'"
& $psql -U postgres -h 127.0.0.1 -d harisree -tAc "select 'alembic head: '||version_num from alembic_version"
$cnt = "select table_name||': '||(xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I', table_name), false, true, '')))[1]::text from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1"
(& $psql -U postgres -h 127.0.0.1 -d harisree -tAc $cnt) | Where-Object { $_ -match 'users:|businesses:|catalog_items:|suppliers:|brokers:|trade_purchases:|stock' }
"users by role:"; & $psql -U postgres -h 127.0.0.1 -d harisree -tAc "select coalesce(role,'?')||': '||count(*) from users group by 1"
"--- ports listening ---"
Get-NetTCPConnection -State Listen -LocalPort 5432,8010,8080 -ErrorAction SilentlyContinue | Sort-Object LocalPort | ForEach-Object { "{0} {1}" -f $_.LocalPort, $_.LocalAddress }
"--- public ---"
(& tailscale funnel status 2>&1) | Select-Object -First 4
"disk C: free GB: $([math]::Round((Get-PSDrive C).Free/1GB))"

# 6. watchdog task + service auto-recovery
$act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$Root\deploy\windows\watchdog.ps1`""
$trg = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskName 'HarisreeWatchdog' -Action $act -Trigger $trg -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
foreach ($s in 'postgresql-x64-16','HarisreeBackend','HarisreeWeb','HarisreeRunner') { sc.exe failure $s reset= 86400 actions= restart/5000/restart/10000/restart/30000 | Out-Null }
"watchdog task: $((Get-ScheduledTask HarisreeWatchdog).State)"

# 7. lock the secret files to SYSTEM + Administrators
foreach ($f in $envFile, (Join-Path $Root 'deploy\windows\.pgpass.local')) {
  if (Test-Path $f) { icacls $f /inheritance:r /grant:r 'SYSTEM:(F)' 'BUILTIN\Administrators:(F)' | Out-Null; "locked: $(Split-Path $f -Leaf)" }
}
