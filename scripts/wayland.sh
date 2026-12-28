#!/bin/sh
# Checks desktop control on Wayland, away from the user's own desktop.
#   scripts/wayland.sh sway     the built app, in the desktop container
#   scripts/wayland.sh setup    make a virtual machine with KDE Plasma, seen at http://127.0.0.1:47691/vnc.html
#   scripts/wayland.sh kde      installs the Arch package there and checks it; with LIVE_LLAMA also with the real model
#   scripts/wayland.sh shot FILE
#   scripts/wayland.sh remove
set -e
cd "$(dirname "$0")/.."
[ -f .env ] && . ./.env
name=zeroth-kde
case "$1" in
sway)
  docker compose exec -T desktop bash -s <<'IN'
export XDG_RUNTIME_DIR=$(mktemp -d); export HOME=$XDG_RUNTIME_DIR XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=sway QT_QPA_PLATFORM=wayland WLR_BACKENDS=x11 WLR_RENDERER=pixman
# Sway gets its mouse and keyboard from a hidden X display. Without any, programs would take no clicks.
Xvfb :96 -screen 0 1600x1000x24 -nolisten tcp >/dev/null 2>&1 & x=$!
sleep 1
printf 'output * resolution 1600x1000 position 0 0\nfor_window [title=".*"] floating enable\n' > $XDG_RUNTIME_DIR/config
DISPLAY=:96 sway -c $XDG_RUNTIME_DIR/config >$XDG_RUNTIME_DIR/log 2>&1 </dev/null &
sway=$!
sleep 2; unset DISPLAY
export WAYLAND_DISPLAY=$(cd $XDG_RUNTIME_DIR; ls -d wayland-? | head -1) SWAYSOCK=$(ls $XDG_RUNTIME_DIR/sway-ipc.*.sock)
timeout 150 node scripts/wayland-check.ts featherpad foot 'DISPLAY=:96 xdotool key ctrl+alt+Escape'; status=$?
kill $sway $x; sleep 1; rm -rf $XDG_RUNTIME_DIR
exit $status
IN
  ;;
setup)
  docker run -d --init --name $name --device /dev/kvm --shm-size 1g -p 127.0.0.1:47691:6080 -v "$PWD":/workspace:ro -v "${COMPOSE_PROJECT_NAME:-zeroth}_llm-bridge":/bridge --user root --entrypoint sleep "${ZEROTH_IMAGE:-zeroth-desktop:dev}" infinity >/dev/null
  docker exec $name /workspace/scripts/kde/vm.sh setup
  ;;
kde)
  docker exec -i $name /workspace/scripts/kde/vm.sh run "LIVE_LLAMA=$LIVE_LLAMA bash -se" <<'IN'
app=$(ls -t /workspace/release/zeroth-*.pacman | head -1)
sudo pacman -U --noconfirm "$app" >/tmp/install.log 2>&1 </dev/null || { tail /tmp/install.log; exit 1; }
hand() { printf '#!/bin/bash\ncat </dev/tcp/10.0.2.100/%s\n' "$1" > "$2"; chmod +x "$2"; }
hand 55 /tmp/press-stop; hand 56 /tmp/allow
rm -rf /tmp/data
check() { systemd-run --user --pipe --wait -q --working-directory=/workspace -E LANG=C.UTF-8 -E APP=/opt/zeroth/zeroth -E DATA=/tmp/data "$@" timeout 600 node scripts/wayland-check.ts kwrite konsole /tmp/press-stop </dev/null; }
check -E ALLOW=/tmp/allow
[ -z "$LIVE_LLAMA" ] || check -E LIVE_LLAMA="$LIVE_LLAMA"
IN
  ;;
shot) docker exec $name python3 /workspace/scripts/kde/hand.py shot /vm/shot.png >/dev/null; docker cp -q $name:/vm/shot.png "$2" ;;
remove) docker rm -fv $name ;;
*) sed -n '2,7p' "$0"; exit 1 ;;
esac
