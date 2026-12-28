#!/usr/bin/env bash
# Drives the desktop from the host. Usage: scripts/ui.sh click X Y | type TEXT | key KEY | shot NAME | snap NAME (numbered progress snapshot) | start | stop | log
set -euo pipefail
cd "$(dirname "$0")/.."
in_box() { docker compose exec -T desktop "$@"; }
case "$1" in
  click) in_box xdotool mousemove "$2" "$3" click 1 ;;
  type) in_box xdotool type --delay 4 -- "$2" ;;
  key) in_box xdotool key "$2" ;;
  shot) mkdir -p .artifacts; in_box scrot -z -o "/workspace/.artifacts/$2.png"; echo ".artifacts/$2.png" ;;
  snap)
    [ -d local ] || { echo 'no folder local/ for it'; exit 1; }; dir=local/references/progress; mkdir -p "$dir"
    last=$(ls "$dir" | grep -oE '^[0-9]{3}' | sort -n | tail -1 || true)
    file="$dir/$(printf '%03d' $((10#${last:-0} + 1)))-$2.png"
    in_box scrot -z -o "/workspace/$file"; echo "$file" ;;
  start) docker compose exec -d desktop bash -c 'source /tmp/desktop.env; exec node_modules/.bin/electron . >/tmp/app.log 2>&1' ;;
  stop) in_box pkill -TERM -f '^/workspace/node_modules/electron/dist/electron \.$' || true ;;
  log) in_box cat /tmp/app.log ;;
  *) sed -n 2p "$0"; exit 1 ;;
esac
