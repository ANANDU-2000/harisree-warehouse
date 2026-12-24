# Runs every 2 min (scheduled task HarisreeWatchdog, SYSTEM). Restarts what is down. Logs to logs\watchdog.log. Prints no secrets.
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$log = Join-Path $Root 'logs\watchdog.log'
function Log($m) { Add-Content $log ("{0} {1}" -f (Get-Date -Format 's'), $m); if ((Get-Item $log).Length -gt 2MB) { Move-Item $log "$log.old" -Force } }
foreach ($s in 'postgresql-x64-16','HarisreeBackend','HarisreeWeb','HarisreeRunner','Tailscale') {
  $svc = Get-Service $s -ErrorAction SilentlyContinue
  if ($svc -and $svc.Status -ne 'Running') { Log "$s was $($svc.Status) - starting"; Start-Service $s -ErrorAction SilentlyContinue }
}
# An update changed the web settings: restart the web service, only after the new settings are checked.
$conf = Join-Path $PSScriptRoot 'Caddyfile'
$web = Get-Process caddy -ErrorAction SilentlyContinue | Select-Object -First 1
if ($web -and $web.Path -and (Get-Item $conf).LastWriteTime -gt $web.StartTime) {
  & $web.Path validate --config $conf --adapter caddyfile *> $null
  if ($LASTEXITCODE -eq 0) { Log 'web settings changed - restarting web'; & nssm restart HarisreeWeb | Out-Null; Start-Sleep 3 } else { Log 'new web settings are not valid - keeping the old ones' }
}
$ok = $false
try { $ok = (Invoke-RestMethod http://127.0.0.1:8080/health/ready -TimeoutSec 15).schema_ok -eq $true } catch {}
if (-not $ok) {
  Start-Sleep 20
  try { $ok = (Invoke-RestMethod http://127.0.0.1:8080/health/ready -TimeoutSec 15).schema_ok -eq $true } catch {}
  if (-not $ok) { Log 'health failed twice - restarting backend and web'; & nssm restart HarisreeBackend | Out-Null; Start-Sleep 10; & nssm restart HarisreeWeb | Out-Null }
}
$ts = 'C:\Program Files\Tailscale\tailscale.exe'
$tsState = if (Test-Path $ts) { try { ((& $ts status --json 2>$null | Out-String) | ConvertFrom-Json).BackendState } catch { '' } }
if ($tsState -eq 'NeedsLogin') { if ((Get-Date).Minute -lt 2) { Log 'Tailscale is logged out - the public address is down. Run the GitHub task tailscale-connect' } }
elseif ($tsState -eq 'Stopped') { Log 'Tailscale was off - connecting'; & $ts up --unattended --timeout=30s 2>&1 | Out-Null }
elseif (Test-Path $ts) { if (-not ((& $ts funnel status 2>&1) -match 'Funnel on')) { Log 'funnel was off - enabling'; & $ts funnel --bg 8080 | Out-Null } }
