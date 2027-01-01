#!/bin/sh
# Builds the helpers that the Windows package needs. Runs in the Docker desktop.
set -e
mkdir -p build/native
x86_64-w64-mingw32-gcc -std=c11 -O2 -Wall -Wextra -s -mconsole -o build/native/desktop-windows.exe native/desktop-windows.c -ldwmapi -lole32
x86_64-w64-mingw32-gcc -std=c11 -O2 -Wall -Wextra -s -mconsole -o build/native/zeroth-run.exe native/run-windows.c -ladvapi32
# The terminal part of node-pty for Linux on ARM64, against the headers node-gyp fetched for this Node (its interface is the same everywhere).
pty=node_modules/node-pty; napi=$(node -p "require('$PWD/$pty/node_modules/node-addon-api').include_dir" 2>/dev/null || node -p "require('node-addon-api').include_dir")
headers=$(ls -d "$HOME"/.cache/node-gyp/*/include/node 2>/dev/null | tail -n1); [ -n "$headers" ] || headers=$(dirname "$(dirname "$(command -v node)")")/include/node
aarch64-linux-gnu-g++ -std=c++20 -O2 -s -shared -fPIC -static-libstdc++ -static-libgcc -DNAPI_VERSION=7 -DNODE_GYP_MODULE_NAME=pty -DBUILDING_NODE_EXTENSION \
  -I"$headers" -I"$napi" -o build/native/pty-arm64.node $pty/src/unix/pty.cc -lutil
