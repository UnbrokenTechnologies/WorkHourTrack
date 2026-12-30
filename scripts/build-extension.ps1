$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
  Write-Host "Building WorkHourTrack MV3 Extension..." -ForegroundColor Cyan
  npm --workspace=apps/extension run build
  if ($LASTEXITCODE -ne 0) { throw "Extension build failed." }

  $distDir = Join-Path $repoRoot "apps\extension\dist"
  $zipOutDir = Join-Path $repoRoot "apps\extension\dist-zip"
  New-Item -ItemType Directory -Force -Path $zipOutDir | Out-Null

  $zipPath = Join-Path $zipOutDir "workhourtrack-extension-1.0.0.zip"
  if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::CreateFromDirectory($distDir, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $false)
  Write-Host "Extension ZIP created at: $zipPath" -ForegroundColor Green
}
finally {
  Pop-Location
}
