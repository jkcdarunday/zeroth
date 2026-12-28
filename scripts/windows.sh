#!/bin/sh
# Runs the Windows build on a Windows machine with someone signed in, over SSH: scripts/windows.sh HOST [check | remove]
# WSL=NAME before it also works in that Linux, see scripts/windows-check.ts.
# Everything goes into the folder zeroth-test of that user. The app has to appear on the visible desktop, which a program
# started over SSH cannot do, so a scheduled task starts it, without administrator rights, and is removed again.
set -e
cd "$(dirname "$0")/.."
version=$(sed -n 's/^  \"version\": \"\(.*\)\",/\1/p' package.json)
host=$1; task=zeroth-test
on() { ssh -o BatchMode=yes -o LogLevel=ERROR "$host" powershell -NoProfile -NonInteractive -EncodedCommand "$(printf '%s' "\$ProgressPreference='SilentlyContinue'; $1" | iconv -t UTF-16LE | base64 -w0)" 2>&1; }
case "$2" in
check)
  docker compose exec -T desktop sh -c 'npx rolldown ./scripts/windows-check.ts --platform node --format esm --external playwright-core --file .artifacts/win/check.mjs >/dev/null
    rm -rf .artifacts/win/node_modules; mkdir -p .artifacts/win/node_modules; cp -r node_modules/playwright-core .artifacts/win/node_modules/; cd .artifacts/win && rm -f check.tar && tar cf check.tar check.mjs node_modules'
  on "New-Item -Force -ItemType Directory ~/zeroth-test | Out-Null; Remove-Item -Recurse -Force -ErrorAction Ignore ~/zeroth-test/app, ~/zeroth-test/out, ~/zeroth-test/data, ~/zeroth-test/work; exit 0"
  scp -q -o LogLevel=ERROR -o BatchMode=yes release/zeroth-$version-win.zip .artifacts/win/check.tar "$host":zeroth-test/
  cat > .artifacts/win/run.cmd <<'CMD'
@echo off
cd /d "%~dp0"
set ROOT=%~dp0.
set OUT=%~dp0out
set WSL=WSLNAME
node check.mjs > log.txt 2>&1
echo exit %errorlevel%>> log.txt
CMD
  sed -i "s/WSLNAME/$WSL/; s/\$/\r/" .artifacts/win/run.cmd
  scp -q -o LogLevel=ERROR -o BatchMode=yes .artifacts/win/run.cmd "$host":zeroth-test/
  on "cd ~/zeroth-test; New-Item -Force -ItemType Directory app | Out-Null; tar -xf zeroth-$version-win.zip -C app; tar -xf check.tar; Remove-Item -ErrorAction Ignore log.txt;
    \$a = New-ScheduledTaskAction -Execute (Resolve-Path run.cmd).Path; \$p = New-ScheduledTaskPrincipal -UserId \$env:USERNAME -LogonType Interactive -RunLevel Limited;
    Register-ScheduledTask -Force -TaskName $task -Action \$a -Principal \$p | Out-Null; Start-ScheduledTask $task;
    foreach (\$i in 1..200) { Start-Sleep 2; if ((Test-Path log.txt) -and (Select-String -Quiet '^exit' log.txt)) { break } }
    Unregister-ScheduledTask -Confirm:\$false $task; Get-Content -Encoding utf8 log.txt"
  rm -rf .artifacts/windows; mkdir -p .artifacts/windows; scp -q -o LogLevel=ERROR -r -o BatchMode=yes "$host":zeroth-test/out/. .artifacts/windows/ ;;
remove) on "Unregister-ScheduledTask -Confirm:\$false -ErrorAction Ignore $task; Remove-Item -Recurse -Force ~/zeroth-test" ;;
*) sed -n '2,5p' "$0"; exit 1 ;;
esac
