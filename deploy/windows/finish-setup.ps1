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

if ($changed) {
  Set-Content $envFile $lines -Encoding ascii
  nssm restart HarisreeBackend | Out-Null; Start-Sleep 8
}

# 4. checks
foreach ($s in 'HarisreeBackend','HarisreeWeb','HarisreeRunner') { "{0}: {1}" -f $s, (Get-Service $s -ErrorAction SilentlyContinue).Status }
$r = Invoke-RestMethod http://127.0.0.1:8080/health/ready -TimeoutSec 10
"health: schema_ok=$($r.schema_ok)"
$pk = (Invoke-RestMethod http://127.0.0.1:8080/v1/push/public-key).public_key
"push public key served: $([bool]$pk)"
"registration setting: ALLOW_PUBLIC_REGISTRATION=$(Get-EnvKey 'ALLOW_PUBLIC_REGISTRATION')"
(Get-ChildItem C:\Warehouse-Backups -Filter *.dump | Sort-Object LastWriteTime | Select-Object -Last 1 | ForEach-Object { "latest backup: $($_.Name) $($_.Length) bytes" })
