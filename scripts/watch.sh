#!/bin/sh
# A second screen for tests that a person wants to watch, at http://127.0.0.1:47691/vnc.html?autoconnect=1&resize=scale
# The app on port 47690 is left alone: tests run from a copy of the project.
# Usage: scripts/watch.sh (only opens the screen) | scripts/watch.sh NAME [PART OF A TEST'S NAME] | scripts/watch.sh stop
# LIVE_LLAMA, LIVE_ANDROID_SETUP, SYSTEM, LIVE_SEARCH, ARM_APK, XDG_CACHE_HOME and SNAP are handed on.
cd "$(dirname "$0")/.." || exit 1
box() { docker compose exec -T "$@"; }
if [ "$1" = stop ]; then
  docker compose --profile watch stop test-screen
  box desktop sh -c 'for f in /tmp/screen-97/*.pid; do [ -f "$f" ] && kill "$(cat "$f")" 2>/dev/null; rm -f "$f"; done'; exit 0
fi
box -d desktop sh -c '
  d=/tmp/screen-97; mkdir -p $d; export DISPLAY=:97
  xdpyinfo > /dev/null 2>&1 && exit 0
  rm -f /tmp/.X97-lock
  Xvfb :97 -screen 0 1600x1000x24 -nolisten tcp +extension GLX > $d/x.log 2>&1 & echo $! > $d/x.pid
  for i in $(seq 50); do xdpyinfo > /dev/null 2>&1 && break; sleep 0.1; done
  xsetroot -solid "#1f2a24"
  openbox --config-file /etc/xdg/openbox/zeroth-rc.xml > $d/openbox.log 2>&1 & echo $! > $d/openbox.pid
  x11vnc -cursor_drag -display :97 -localhost -forever -shared -nopw -quiet -rfbport 5901 > $d/vnc.log 2>&1 & echo $! > $d/vnc.pid
  websockify --web=/usr/share/novnc 6081 localhost:5901 > $d/web.log 2>&1 & echo $! > $d/web.pid
  wait'
docker compose --profile watch up -d --no-recreate --no-deps test-screen 2>&1 | grep -iE 'error|failed'
[ -n "$1" ] || exit 0
box -e LIVE_LLAMA="$LIVE_LLAMA" -e LIVE_ANDROID_SETUP="$LIVE_ANDROID_SETUP" -e SYSTEM="$SYSTEM" -e SNAP="$SNAP" -e LIVE_SEARCH="$LIVE_SEARCH" -e ARM_APK="$ARM_APK" ${PLAIN:+-e PLAIN="$PLAIN"} ${XDG_CACHE_HOME:+-e XDG_CACHE_HOME="$XDG_CACHE_HOME"} -e NAME="$1" -e PART="$2" desktop sh -c '
  d=/tmp/watch; mkdir -p $d && cd $d && rm -rf src e2e && (cd /workspace && tar cf - --exclude=node_modules --exclude=./local --exclude=release --exclude=.artifacts --exclude=.git --exclude=out --exclude=.venv .) | tar xf -
  ln -sfn /workspace/node_modules node_modules; ln -sfn /workspace/local local; ln -sfn /workspace/.artifacts .artifacts
  npm run build 2>&1 | grep -iE "\berror|failed"
  E2E_DISPLAY=:97 NO_COLOR=1 npx vitest run "e2e/$NAME.test.ts" ${PART:+-t "$PART"} --no-file-parallelism --testTimeout=150000 --hookTimeout=60000 2>&1 | grep -v "^$" | tail -120 | cut -c1-420'
