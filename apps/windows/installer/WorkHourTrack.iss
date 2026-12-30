; WorkHourTrack Windows 11 x64 Installer (Inno Setup 6)
; Build via scripts\build-windows.ps1 after publishing WorkHourTrack.Desktop and WorkHourTrack.NativeHost.

#define MyAppName "WorkHourTrack"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "WorkHourTrack"
#define MyAppExeName "WorkHourTrack.Desktop.exe"

[Setup]
AppId={{8F2A9F84-6E3B-4A6A-9D8C-24E1E67B0001}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
OutputDir=output
OutputBaseFilename=WorkHourTrack-Setup-x64-{#MyAppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Files]
Source: "..\publish\desktop\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\publish\nativehost\WorkHourTrack.NativeHost.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\publish\nativehost\manifests\com.workhourtrack.native_bridge.chrome.json"; DestDir: "{app}\manifests"; Flags: ignoreversion
Source: "..\publish\nativehost\manifests\com.workhourtrack.native_bridge.edge.json"; DestDir: "{app}\manifests"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional shortcuts:"

[Registry]
; Register Chrome & Edge Native Messaging Hosts for current user (cleanly removed on uninstall)
Root: HKCU; Subkey: "Software\Google\Chrome\NativeMessagingHosts\com.workhourtrack.native_bridge"; ValueType: string; ValueData: "{app}\manifests\com.workhourtrack.native_bridge.chrome.json"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Microsoft\Edge\NativeMessagingHosts\com.workhourtrack.native_bridge"; ValueType: string; ValueData: "{app}\manifests\com.workhourtrack.native_bridge.edge.json"; Flags: uninsdeletekey

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch {#MyAppName}"; Flags: nowait postinstall skipifsilent
