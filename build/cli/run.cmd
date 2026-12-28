@echo off
rem "0th" and "zeroth" in a terminal. Alone it opens the app; with words it works without a window.
setlocal
if "%~1"=="" (start "" "%~dp0..\..\zeroth.exe" & exit /b 0)
set ELECTRON_RUN_AS_NODE=1
"%~dp0..\..\zeroth.exe" "%~dp0..\app.asar\out\server\index.mjs" %*
