# Really installs an older version, opens it, lets it update itself, opens the new one, and removes it again.
param([Parameter(Mandatory)][string]$OldSetup, [Parameter(Mandatory)][string]$New, [Parameter(Mandatory)][string]$NewVersion, [string]$Python = 'python', [int]$Port = 8099)
$ErrorActionPreference = 'Stop'
$home1 = Join-Path $env:LOCALAPPDATA 'HarisreeWarehouse'
if (Test-Path -LiteralPath $home1) { throw 'Harisree is already installed here: this test would remove it' }
$site = Join-Path $env:TEMP "harisree-site-$PID"; New-Item -ItemType Directory -Force (Join-Path $site 'download') | Out-Null
Copy-Item (Join-Path $New '*') (Join-Path $site 'download')
'<title>Harisree test page</title><script>chrome.webview.postMessage("Harisree\nSUGAR is out\n/notifications")</script>hello' | Out-File -Encoding utf8 (Join-Path $site 'index.html')
$exe = Join-Path $home1 'current\HarisreeWarehouse.exe'
function Wait-For([string]$what, [scriptblock]$ok, [int]$s = 60) { foreach ($i in 1..$s) { if (& $ok) { Write-Host "ok: $what"; return }; Start-Sleep 1 }; throw "Did not happen: $what" }
function Get-Page { try { @(Invoke-RestMethod "http://127.0.0.1:9333/json" -TimeoutSec 3) | ForEach-Object { $_ } | Where-Object type -eq 'page' | Select-Object -First 1 } catch { } }
function Get-Installed { (Get-Item -LiteralPath $exe -ErrorAction SilentlyContinue).VersionInfo.FileVersion }
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9333'
$server = Start-Process $Python -ArgumentList '-m', 'http.server', $Port, '--bind', '127.0.0.1', '--directory', "`"$site`"" -PassThru -WindowStyle Hidden
$app = $null
try {
  Start-Process $OldSetup '--silent' -Wait
  Wait-For 'installed' { Test-Path -LiteralPath $exe }
  $was = Get-Installed; if ($was -like "$NewVersion*") { throw 'The old version is not older' }

  $env:HARISREE_TEST_ADDRESS = "http://127.0.0.1:$Port/"
  $app = Start-Process $exe -PassThru
  Wait-For 'the page opens in it' { (Get-Page).title -eq 'Harisree test page' } 120
  Wait-For 'the newer version came by itself' { Test-Path (Join-Path $home1 "packages\*$NewVersion-full.nupkg") } 90
  $second = Start-Process $exe -PassThru; if (-not $second.WaitForExit(15000)) { $second.Kill(); throw 'It opened twice' }
  Start-Sleep 5
  if ($app.HasExited -or (Get-Installed) -ne $was) { throw 'A second start replaced the open app' }; Write-Host 'ok: a second start leaves the open one alone'
  $app.Refresh(); if (-not $app.CloseMainWindow() -or -not $app.WaitForExit(20000)) { throw 'The window did not close' }
  Wait-For "updated from $was to $NewVersion" { (Get-Installed) -like "$NewVersion*" } 90

  $env:HARISREE_TEST_ADDRESS = ''
  Start-Sleep 2
  $app = Start-Process $exe -PassThru
  Wait-For 'the live app opens in it' { $p = Get-Page; $p.url -like 'https://dc.tailcd67a8.ts.net/*' -and $p.title -like '*Harisree*' }
  $app.Refresh(); [void]$app.CloseMainWindow(); if (-not $app.WaitForExit(20000)) { throw 'The window did not close' }
  Start-Process (Join-Path $home1 'Update.exe') '--uninstall', '--silent' -Wait
  Wait-For 'removed' { -not (Test-Path -LiteralPath $exe) }
} catch {
  # What a person at the screen would see, so a failure on GitHub can be understood.
  Write-Host "Failed: $_"
  if ($app) { $app.Refresh(); Write-Host "The app: closed=$($app.HasExited) code=$(if ($app.HasExited) { $app.ExitCode }) window='$($app.MainWindowTitle)'" }
  foreach ($a in "http://127.0.0.1:$Port/", 'http://127.0.0.1:9333/json') { try { $w = Invoke-WebRequest $a -UseBasicParsing -TimeoutSec 5; Write-Host "$a -> $($w.StatusCode) $($w.Content)" } catch { Write-Host "$a -> $($_.Exception.Message)" } }
  Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Select-Object -First 1 | ForEach-Object { Write-Host "WebView2 $($_.FileVersion) $($_.Path)" }
  Get-WinEvent -FilterHashtable @{ LogName = 'Application'; Level = 2; StartTime = (Get-Date).AddMinutes(-5) } -MaxEvents 5 -ErrorAction SilentlyContinue | Where-Object Message -match 'Harisree|WebView' | ForEach-Object { Write-Host $_.Message }
  try {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height
    if ($env:GITHUB_ACTIONS) { [Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save((Join-Path $PSScriptRoot 'failed.png')) }
  } catch { Write-Host "No picture: $_" }
  throw
} finally {
  if ($app -and -not $app.HasExited) { $app.Kill() }
  if (Test-Path (Join-Path $home1 'Update.exe')) { Start-Process (Join-Path $home1 'Update.exe') '--uninstall', '--silent' -Wait }
  if (-not $server.HasExited) { $server.Kill() }
  Remove-Item -LiteralPath $site -Recurse -Force -ErrorAction SilentlyContinue
}
