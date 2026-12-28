#!/bin/sh
# "0th" and "zeroth" in a terminal. Alone it opens the app; with words it works without a window, and needs no display.
at=$0
while [ -L "$at" ]; do to=$(readlink "$at"); case $to in /*) at=$to ;; *) at=$(dirname "$at")/$to ;; esac; done
res=$(cd "$(dirname "$at")/.." && pwd)
app=$res/../zeroth; [ -x "$app" ] || app=$res/../MacOS/zeroth
[ $# = 0 ] && exec "$app"
case $1 in zeroth://*) exec "$app" "$@" ;; esac
ELECTRON_RUN_AS_NODE=1 exec "$app" "$res/app.asar/out/server/index.mjs" "$@"
