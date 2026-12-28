#!/bin/sh
# Compiles the helper for desktop control on a Mac, for both kinds of processors. scripts/mac.sh runs it over SSH.
set -e
[ -f native/desktop-mac.m ] && { mkdir -p build/native; from=native/desktop-mac.m; to=build/native/desktop-mac; } || { from=desktop-mac.m; to=desktop-mac; }
cc -fobjc-arc -O2 -Wall -Wextra -mmacosx-version-min=12.0 -arch x86_64 -arch arm64 -framework AppKit -framework ApplicationServices -framework Carbon -o "$to" "$from"
strip -x "$to" && codesign -f -s - "$to" && file "$to"
