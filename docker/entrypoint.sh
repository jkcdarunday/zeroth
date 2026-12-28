#!/usr/bin/env bash
# Starts the virtual desktop, then either idles (default) or runs the given command in it.
set -euo pipefail

log() { echo "[desktop] $*"; }

rm -f "/tmp/.X${DISPLAY#:}-lock"
Xvfb "$DISPLAY" -screen 0 "$SCREEN_GEOMETRY" -nolisten tcp +extension GLX >/tmp/xvfb.log 2>&1 &
for _ in $(seq 50); do xdpyinfo >/dev/null 2>&1 && break; sleep 0.1; done
xdpyinfo >/dev/null 2>&1 || { log "Xvfb failed to start"; cat /tmp/xvfb.log; exit 1; }

eval "$(dbus-launch --sh-syntax)"
export DBUS_SESSION_BUS_ADDRESS
# docker exec shells do not inherit our env; leave it where scripts can source it.
echo "export DBUS_SESSION_BUS_ADDRESS='$DBUS_SESSION_BUS_ADDRESS'" >/tmp/desktop.env

xsetroot -solid '#15171c' || true
openbox --config-file /etc/xdg/openbox/zeroth-rc.xml >/tmp/openbox.log 2>&1 &

# VNC listens inside the container only; websockify is the single exposed surface.
# Without cursor_drag, the pointer keeps its shape while a button is held, such as the wheel for scrolling.
x11vnc -cursor_drag -display "$DISPLAY" -localhost -forever -shared -nopw -quiet -rfbport 5900 >/tmp/x11vnc.log 2>&1 &
websockify --web=/usr/share/novnc 6080 localhost:5900 >/tmp/websockify.log 2>&1 &
log "noVNC ready on container port 6080 (/vnc.html?autoconnect=1&resize=scale)"

# Host LLM, reachable here at the same address it has on the host (see llm-bridge in compose).
socat "TCP-LISTEN:${ZEROTH_LLM_PORT:-8084},bind=127.0.0.1,fork,reuseaddr" UNIX-CONNECT:/bridge/llm.sock >/tmp/llm-bridge.log 2>&1 &

if [ "$#" -gt 0 ]; then
  exec "$@"
fi
wait -n
log "a desktop process exited; shutting down"
exit 1
