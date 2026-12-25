# Builds the Windows app and its installer into apps\windows\Releases. Needs the .NET SDK; gets the packing tool (vpk) by itself.
param([Parameter(Mandatory)][string]$Version, [string]$To = 'Releases', [string]$Tools = (Join-Path $env:TEMP 'harisree-vpk'))
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
  $vpk = Join-Path $Tools 'vpk.exe'
  if (-not (Test-Path -LiteralPath $vpk)) { dotnet tool install vpk --version 1.2.161 --tool-path $Tools; if ($LASTEXITCODE) { throw 'vpk' } }
  dotnet build -c Release -o out "-p:Version=$Version" -v q --nologo; if ($LASTEXITCODE) { throw 'build' }
  & $vpk pack --packId HarisreeWarehouse --packVersion $Version --packDir out --mainExe HarisreeWarehouse.exe --packTitle 'Harisree Warehouse' --packAuthors 'Harisree' --icon app.ico --framework webview2 --noPortable --outputDir $To
  if ($LASTEXITCODE) { throw 'pack' }
} finally { Pop-Location }
