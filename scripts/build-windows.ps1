$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$winRoot = Join-Path $repoRoot "apps\windows"
$sln = Join-Path $winRoot "WorkHourTrack.sln"

if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
  throw ".NET 10 SDK (dotnet) is not installed on PATH. Install .NET 10 SDK x64 first."
}

Write-Host "Running .NET unit tests..." -ForegroundColor Cyan
dotnet test $sln -c Release -p:Platform=x64
if ($LASTEXITCODE -ne 0) { throw ".NET unit tests failed." }

$pubDesktop = Join-Path $winRoot "publish\desktop"
$pubHost = Join-Path $winRoot "publish\nativehost"
New-Item -ItemType Directory -Force -Path $pubDesktop, $pubHost | Out-Null

Write-Host "Publishing WorkHourTrack.Desktop (win-x64)..." -ForegroundColor Cyan
dotnet publish (Join-Path $winRoot "src\WorkHourTrack.Desktop\WorkHourTrack.Desktop.csproj") `
  -c Release -r win-x64 --self-contained false -o $pubDesktop
if ($LASTEXITCODE -ne 0) { throw "Desktop publish failed." }

Write-Host "Publishing WorkHourTrack.NativeHost (win-x64)..." -ForegroundColor Cyan
dotnet publish (Join-Path $winRoot "src\WorkHourTrack.NativeHost\WorkHourTrack.NativeHost.csproj") `
  -c Release -r win-x64 --self-contained false -o $pubHost
if ($LASTEXITCODE -ne 0) { throw "NativeHost publish failed." }

Copy-Item -Recurse -Force (Join-Path $winRoot "src\WorkHourTrack.NativeHost\manifests") (Join-Path $pubHost "manifests")

$iscc = "C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
if (Test-Path $iscc) {
  Write-Host "Building Inno Setup installer..." -ForegroundColor Cyan
  & $iscc (Join-Path $winRoot "installer\WorkHourTrack.iss")
  if ($LASTEXITCODE -ne 0) { throw "Inno Setup compilation failed." }
  Write-Host "Installer generated under: $(Join-Path $winRoot 'installer\output')" -ForegroundColor Green
} else {
  Write-Warning "Inno Setup 6 not found at '$iscc'. Published binaries are ready under $pubDesktop and $pubHost; install Inno Setup 6 to compile WorkHourTrack-Setup-x64-1.0.0.exe."
}
