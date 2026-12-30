# WorkHourTrack Windows Desktop & Browser Extension Guide

## 1. Prerequisites

- Windows 11 x64 (Build 22621 or newer recommended for Windows Graphics Capture border indicator support)
- .NET 10 SDK (x64)
- Node.js 22+ / 23+ (for building the MV3 browser extension)
- Inno Setup 6 (`C:\Program Files (x86)\Inno Setup 6\ISCC.exe`) for installer packaging

## 2. Configure Public Client Settings

Before building `apps/windows`:
1. Update `apps/windows/src/WorkHourTrack.Desktop/appsettings.json` with your public `SupabaseUrl` and `SupabasePublishableKey` (**never** put `service_role` or secret keys in `appsettings.json`).
2. Update `apps/windows/src/WorkHourTrack.NativeHost/manifests/com.workhourtrack.native_bridge.chrome.json` and `...edge.json` with your published Chrome/Edge 32-character extension IDs.

## 3. Build, Test & Package Windows App

Run from the repository root in PowerShell:

```powershell
.\scripts\build-windows.ps1
```

This script:
1. Runs `dotnet test apps\windows\WorkHourTrack.sln -c Release -p:Platform=x64`
2. Publishes `WorkHourTrack.Desktop` (`win-x64`) to `apps\windows\publish\desktop\`
3. Publishes `WorkHourTrack.NativeHost` (`win-x64`) to `apps\windows\publish\nativehost\`
4. Compiles `apps\windows\installer\WorkHourTrack.iss` (when Inno Setup 6 is installed) to `apps\windows\installer\output\WorkHourTrack-Setup-x64-1.0.0.exe`

> **Code Signing Prerequisites**: Obtain an EV or standard Authenticode code-signing certificate (`.pfx` or hardware token/Azure Trusted Signing) and sign `WorkHourTrack.Desktop.exe`, `WorkHourTrack.NativeHost.exe`, and `WorkHourTrack-Setup-x64-1.0.0.exe` via `signtool.exe timestamp /tr http://timestamp.digicert.com /td sha256 /fd sha256` before distributing outside development machines. Unsigned binaries are identified as unsigned in release notes.

## 4. Build & Package Browser Extension (Chrome & Edge MV3)

```powershell
.\scripts\build-extension.ps1
```

Outputs:
- Unpacked directory (development): `apps\extension\dist\`
- Store-ready ZIP (release): `apps\extension\dist-zip\workhourtrack-extension-1.0.0.zip`

## 5. Extension Installation & Native Messaging Registration

### Development Mode
1. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, click **Load unpacked**, and select `apps\extension\dist`.
2. Copy the assigned 32-character Extension ID.
3. Register the native messaging bridge for the current user:
   ```powershell
   .\scripts\register-native-host-dev.ps1 `
     -NativeHostExePath ".\apps\windows\publish\nativehost\WorkHourTrack.NativeHost.exe" `
     -ChromeExtensionId "<your-32-char-id>" `
     -EdgeExtensionId "<your-32-char-id>"
   ```

### Release Mode
- Package and distribute via Chrome Web Store / Edge Add-ons (private enterprise listing) so the 32-character extension ID is fixed and listed in `allowed_origins` of the installed manifests.
- Run `WorkHourTrack-Setup-x64-1.0.0.exe` which installs the app and registers both `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.workhourtrack.native_bridge` and `HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.workhourtrack.native_bridge`.

## 6. Pairing & Usage

1. Start **WorkHourTrack** desktop app, sign in, Check In, and accept the **Website** scope under **Start Monitoring...**.
2. Open the WorkHourTrack extension popup in your designated work browser profile, click **Pair Browser Profile**, and then click **Grant Approved Work Origins** to approve the displayed work domains via a user gesture.
3. Incognito windows are excluded (`"incognito": "not_allowed"`). Closing or disconnecting immediately stops domain reporting.

## 7. Upgrades & Clean Uninstall

- **Upgrades**: Install the newer `WorkHourTrack-Setup-x64-*.exe` over the existing installation; per-user DPAPI settings in `%LOCALAPPDATA%\WorkHourTrack` remain scoped to the Windows user SID.
- **Clean Uninstall**: Uninstall **WorkHourTrack** via **Windows Settings -> Apps -> Installed apps**. The Inno Setup `[Registry]` `uninsdeletekey` flags cleanly remove both Chrome and Edge `NativeMessagingHosts` keys. Delete `%LOCALAPPDATA%\WorkHourTrack` only if you want to wipe local pending-sync state after confirming sync is complete.
