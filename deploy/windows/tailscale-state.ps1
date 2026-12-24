# Why is the public address down? Prints the state of Tailscale on this server (GitHub Actions task "tailscale"). Changes nothing. Prints no accounts or keys.
$ts = 'C:\Program Files\Tailscale\tailscale.exe'
"running as: $([Security.Principal.WindowsIdentity]::GetCurrent().Name)"
"service: $((Get-Service Tailscale -ErrorAction SilentlyContinue).Status)"
if (-not (Test-Path $ts)) { 'tailscale.exe is missing'; exit 0 }
try {
  $s = (& $ts status --json 2>$null | Out-String) | ConvertFrom-Json
  "state: $($s.BackendState)   online: $($s.Self.Online)   address: $($s.Self.DNSName)   login needed: $([bool]$s.AuthURL)"
  foreach ($h in $s.Health) { "health: $h" }
} catch { 'status: could not be read' }
try { $p = (& $ts debug prefs 2>$null | Out-String) | ConvertFrom-Json; "wants to run: $($p.WantRunning)   logged out: $($p.LoggedOut)   runs unattended: $($p.ForceDaemon)" } catch { 'prefs: could not be read' }
"funnel on: $([bool]((& $ts funnel status 2>&1) -match 'Funnel on'))"
"people signed in to Windows: $(@(Get-Process explorer -ErrorAction SilentlyContinue).Count)"
"started: $((Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToString('s'))"
try { "app on this server: schema_ok=$((Invoke-RestMethod http://127.0.0.1:8080/health/ready -TimeoutSec 15).schema_ok)" } catch { 'app on this server: does not answer' }
$log = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'logs\watchdog.log'
if (Test-Path $log) { '--- watchdog, last lines ---'; Get-Content $log -Tail 12 }
exit 0
