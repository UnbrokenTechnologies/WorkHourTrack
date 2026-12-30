param(
  [Parameter(Mandatory = $true)][string]$NativeHostExePath,
  [string]$ChromeExtensionId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  [string]$EdgeExtensionId = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
)

$ErrorActionPreference = "Stop"
if (-not (Test-Path $NativeHostExePath)) {
  throw "NativeHost executable not found at $NativeHostExePath"
}

$manifestDir = Join-Path $env:LOCALAPPDATA "WorkHourTrack\NativeMessaging"
New-Item -ItemType Directory -Force -Path $manifestDir | Out-Null

$chromeManifest = Join-Path $manifestDir "com.workhourtrack.native_bridge.chrome.json"
$edgeManifest = Join-Path $manifestDir "com.workhourtrack.native_bridge.edge.json"

@{
  name            = "com.workhourtrack.native_bridge"
  description     = "WorkHourTrack Browser Extension Native Messaging Bridge"
  path            = (Resolve-Path $NativeHostExePath).Path
  type            = "stdio"
  allowed_origins = @("chrome-extension://$ChromeExtensionId/")
} | ConvertTo-Json | Set-Content -Path $chromeManifest -Encoding UTF8

@{
  name            = "com.workhourtrack.native_bridge"
  description     = "WorkHourTrack Browser Extension Native Messaging Bridge"
  path            = (Resolve-Path $NativeHostExePath).Path
  type            = "stdio"
  allowed_origins = @("chrome-extension://$EdgeExtensionId/")
} | ConvertTo-Json | Set-Content -Path $edgeManifest -Encoding UTF8

New-Item -Path "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.workhourtrack.native_bridge" -Force | Out-Null
Set-ItemProperty -Path "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.workhourtrack.native_bridge" -Name "(Default)" -Value $chromeManifest

New-Item -Path "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.workhourtrack.native_bridge" -Force | Out-Null
Set-ItemProperty -Path "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.workhourtrack.native_bridge" -Name "(Default)" -Value $edgeManifest

Write-Host "Registered Chrome & Edge Native Messaging Hosts for current user." -ForegroundColor Green
