; Links that begin with zeroth:// open the installed app. electron-builder does this for macOS and Linux only.
!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\zeroth" "" "URL:zeroth"
  WriteRegStr SHELL_CONTEXT "Software\Classes\zeroth" "URL Protocol" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\zeroth\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\zeroth\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  ; The commands 0th and zeroth.
  nsExec::Exec '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\bin\path.ps1" add'
  Pop $0
!macroend
!macro customUnInstall
  nsExec::Exec '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\bin\path.ps1" remove'
  Pop $0
  DeleteRegKey SHELL_CONTEXT "Software\Classes\zeroth"
!macroend
