; Meshy-Setup.exe: the same folder as in the ZIP, put in its place, with an icon.
;
;     iscc /DVersion="2027.01.05-60" tools\setup.iss      after: python -m tools.package
;
; GitHub runs this (.github/workflows/package.yml) with Inno Setup. It installs for one person and
; asks for no administrator. Meshy then updates itself, as it does from the ZIP (updates.py).
; It is not signed, so Windows warns about it once. docs/download.md says what to press.

#ifndef Version
  #define Version "Own build"
#endif
#ifndef Output
  #define Output "Meshy-Setup"
#endif

[Setup]
AppId={{6E0B5B0E-6C0F-4B3C-9B6E-3D1D7C5A2F41}
AppName=Meshy
AppVersion={#Version}
AppVerName=Meshy
AppPublisher=Meshy
AppPublisherURL=https://github.com/corilo-dave/meshy
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Meshy
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
SourceDir=..\dist
OutputDir=.
OutputBaseFilename={#Output}
SetupIconFile=Meshy\meshy.ico
UninstallDisplayIcon={app}\meshy.ico
UninstallDisplayName=Meshy
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
CloseApplications=yes
RestartApplications=no

[Messages]
WelcomeLabel1=Meshy
FinishedLabel=Meshy is on this computer. It opens in your browser and helps you with the rest.%n%nA black window called Meshy opens, too. Keep it open: closing it stops Meshy.

[Tasks]
Name: desktop; Description: "An icon on the desktop"
Name: startup; Description: "Start Meshy whenever I sign in to this computer"; Flags: unchecked

; An older version may have files that are no longer there. Settings and messages are never touched.
[InstallDelete]
Type: filesandordirs; Name: "{app}\meshy"
Type: filesandordirs; Name: "{app}\python"

[Files]
Source: "Meshy\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{userprograms}\Meshy"; Filename: "{app}\start.bat"; WorkingDir: "{app}"; IconFilename: "{app}\meshy.ico"
Name: "{userdesktop}\Meshy"; Filename: "{app}\start.bat"; WorkingDir: "{app}"; IconFilename: "{app}\meshy.ico"; Tasks: desktop
Name: "{userstartup}\Meshy"; Filename: "{app}\start.bat"; WorkingDir: "{app}"; IconFilename: "{app}\meshy.ico"; Tasks: startup

[Run]
Filename: "{app}\start.bat"; Description: "Start Meshy"; WorkingDir: "{app}"; Flags: postinstall shellexec nowait skipifsilent

; Updates bring files that this does not know of. "data" and config.toml stay.
[UninstallDelete]
Type: filesandordirs; Name: "{app}\meshy"
Type: filesandordirs; Name: "{app}\python"
Type: filesandordirs; Name: "{app}\tools"
Type: filesandordirs; Name: "{app}\update"

[Code]
procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
  if (Step = usPostUninstall) and DirExists(ExpandConstant('{app}\data')) and not UninstallSilent then
    MsgBox('Meshy is removed. Your messages and settings are still in the folder' + #13#10 +
      ExpandConstant('{app}') + #13#10 + 'Delete that folder if you no longer want them.', mbInformation, MB_OK);
end;
