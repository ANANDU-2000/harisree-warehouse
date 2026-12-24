# Connects this server to Tailscale as part of Windows, so it stays connected when nobody is signed in (GitHub Actions task "tailscale-connect").
# Uses the one-time key in the GitHub secret TAILSCALE_AUTH_KEY, which the owner of the Tailscale account makes. Never prints the key or a login page.
$ts = 'C:\Program Files\Tailscale\tailscale.exe'
function State { try { (& $ts status --json 2>$null | Out-String) | ConvertFrom-Json } catch { $null } }
if ((State).BackendState -eq 'Running') { "already connected: $((State).Self.DNSName)"; exit 0 }
if (-not $env:TS_KEY) { 'no key: the owner adds the GitHub secret TAILSCALE_AUTH_KEY first'; exit 1 }
$f = [IO.Path]::GetTempFileName()
try {
  [IO.File]::WriteAllText($f, $env:TS_KEY.Trim())
  $out = & $ts up --unattended --hostname=dc --timeout=60s "--auth-key=file:$f" 2>&1
  $code = $LASTEXITCODE
} finally { Remove-Item $f -Force -ErrorAction SilentlyContinue }
if ($code -ne 0) { "not connected (code $code): " + (($out | Out-String) -replace 'https?://\S+', '[page hidden]' -replace 'tskey-\S+', '[key hidden]'); exit 1 }
& $ts funnel --bg 8080 2>&1 | Out-Null
"connected: $((State).Self.DNSName)   funnel on: $([bool]((& $ts funnel status 2>&1) -match 'Funnel on'))"
