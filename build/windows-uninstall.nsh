; Uninstalling Record.md removes its Open at login entry, which Electron writes under the app ID.
; Not when the uninstaller runs as part of an update: the new version keeps the person's choice.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "io.videodb.recordmd"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "io.videodb.recordmd"
  ${endIf}
!macroend
