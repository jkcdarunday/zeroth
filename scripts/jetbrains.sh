#!/bin/sh
# Builds the plugin for the IDEs of JetBrains into release/zeroth-jetbrains.zip. Runs in the Docker desktop, after npm run build.
# IDEA is the folder of an unpacked IntelliJ IDEA of the oldest version to support; needs a JDK 17 or newer.
set -e
cd "$(dirname "$0")/.."
idea=${IDEA:-/opt/idea}; to=$(mktemp -d)
javac -nowarn --release 17 -d "$to/classes" -cp "$idea/lib/*:$idea/lib/modules/*" jetbrains/src/zeroth/*.java
cp -r jetbrains/META-INF jetbrains/icons "$to/classes/"; cp LICENSE NOTICE "$to/classes/META-INF/"; cp -r out/renderer "$to/classes/ui"
mkdir -p "$to/zeroth/lib" release; jar cf "$to/zeroth/lib/zeroth.jar" -C "$to/classes" .
rm -f release/zeroth-jetbrains.zip; (cd "$to" && jar cfM zeroth.zip zeroth); cp "$to/zeroth.zip" release/zeroth-jetbrains.zip; rm -rf "$to"
ls -la release/zeroth-jetbrains.zip
