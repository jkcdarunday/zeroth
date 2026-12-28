#!/bin/sh
# Builds the helper that runs inside Android. Needs a JDK, and the platform and build tools of Android:
#   ANDROID_JAR=…/android.jar D8=…/d8 scripts/android-helper.sh
set -e
cd "$(dirname "$0")/.."
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
javac -encoding UTF-8 -nowarn -Xlint:-options -source 11 -target 11 -classpath "$ANDROID_JAR" -d "$out" native/android/Helper.java 2>&1 | grep -v "^Note:\|^warning\|^1 warning" || true
"$D8" --release --min-api 28 --lib "$ANDROID_JAR" --output "$out/helper.jar" "$out"/zeroth/*.class
mkdir -p build/android; cp "$out/helper.jar" build/android/helper.jar; ls -l build/android/helper.jar
