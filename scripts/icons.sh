#!/bin/sh
# Makes every size of the icon from build/icon.svg, icon-small.svg and icon-tray.svg, in the container.
cd "$(dirname "$0")/.." || exit 1
docker compose exec -T desktop sh -ec 'mkdir -p build/icons; Xvfb :118 >/dev/null 2>&1 & x=$!; trap "kill $x" EXIT; sleep 1
DISPLAY=:118 timeout 60 node_modules/electron/dist/electron --no-sandbox scripts/icons.mjs
cd build/icons && convert 16x16.png 24x24.png 32x32.png 48x48.png 64x64.png 256x256.png ../icon.ico'
