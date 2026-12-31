; An installer ends a running Zeroth by force, which cuts off what it was writing. So it is asked to quit first; the usual way comes after that.
; Versions before 0.0.4 only show their window when asked, and are ended as before.
!include "getProcessInfo.nsh"
Var pid
!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
  ${if} $R0 == 0
  ${andIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${ifNot} ${isUpdated}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "Zeroth is running. OK closes it.$\r$\n$\r$\nAgents that are still working stop, and can go on afterwards." /SD IDOK IDOK +2
      Quit
    ${endIf}
    DetailPrint "$(appClosing)"
    nsExec::Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --quit'
    Pop $R0
    ; All in one PowerShell, since starting one can take seconds: waits up to 15 s, then ends what is left.
    ${if} $IsPowerShellAvailable == 0
      nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "function left { Get-Process | ? { $$_.Path -and $$_.Path.StartsWith('$INSTDIR\', 'CurrentCultureIgnoreCase') } }; foreach ($$i in 1..30) { if (-not (left)) { exit }; Start-Sleep -Milliseconds 500 }; left | Stop-Process -Force; Start-Sleep 1"`
      Pop $R0
    ${else}
      Sleep 5000
    ${endIf}
  ${endIf}
  !insertmacro _CHECK_APP_RUNNING
!macroend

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
