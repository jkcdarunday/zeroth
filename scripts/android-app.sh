#!/bin/sh
# Builds the Android app in android/ into release/zeroth-android-VERSION.apk, with Android's own tools and a JDK: scripts/android-app.sh [arm64-v8a | x86_64]…
# Phones are arm64-v8a, the emulator is x86_64, which goes into the name. Addons must not ask for more than Bare Kit has: see "overrides" in android/package.json.
# ANDROID_JAR names the platform, BUILD_TOOLS the folder with aapt2 and d8, KEYSTORE with KEYSTORE_PASSWORD a key for signing. Without them it takes the one in android/signing, which is not in Git, or makes one for tests.
set -e
cd "$(dirname "$0")/../android"
kit=2.5.5 sum=fc68740347c8532ba49d45bf61fae9ca1f1040dc7d6c99f2f92dc30c40e84e46
cache=${XDG_CACHE_HOME:-$HOME/.cache}/zeroth-android-app bare=$cache/bare-kit-$kit/android/bare-kit archs=${*:-arm64-v8a}
if [ ! -d "$bare" ]; then
  mkdir -p "$cache"; curl -fL -o "$cache/prebuilds.zip" "https://github.com/holepunchto/bare-kit/releases/download/v$kit/prebuilds.zip"
  echo "$sum  $cache/prebuilds.zip" | sha256sum -c -
  unzip -q "$cache/prebuilds.zip" 'android/*' -d "$cache/bare-kit-$kit"
fi
# Reads the code of the pairing link.
zxing=$cache/zxing-core-3.5.4.jar
if [ ! -f "$zxing" ]; then
  curl -fL -o "$zxing.part" https://repo1.maven.org/maven2/com/google/zxing/core/3.5.4/core-3.5.4.jar
  echo "71de5d89341b5fcf5dd89da7f44e84d825d0e084cdf3ec77c9abe26b0f0ceb13  $zxing.part" | sha256sum -c -
  mv "$zxing.part" "$zxing"
fi
[ -d node_modules ] || npm ci
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
mkdir -p "$out/classes" "$out/res/mipmap-xxxhdpi" "$out/apk/assets" "$out/apk/lib" ../release
cp -r res/* "$out/res/"; cp ../build/icon.png "$out/res/mipmap-xxxhdpi/logo.png"
hosts=; for a in $archs; do case $a in arm64-v8a) h=android-arm64;; x86_64) h=android-x64;; *) echo "No such processor: $a"; exit 1;; esac; hosts="$hosts --host $h"; done
npx bare-pack $hosts --linked --out "$out/apk/assets/app.bundle" js/app.mjs
npx bare-link $hosts --out "$out/addons" js/app.mjs
for a in $archs; do mkdir -p "$out/apk/lib/$a"; cp "$bare/jni/$a/"*.so "$out/addons/$a/"*.so "$out/apk/lib/$a/"; done
"$BUILD_TOOLS/aapt2" compile --dir "$out/res" -o "$out/res.zip"
"$BUILD_TOOLS/aapt2" link -I "$ANDROID_JAR" --manifest AndroidManifest.xml --java "$out/gen" --custom-package zeroth -o "$out/app.apk" "$out/res.zip"
javac -encoding UTF-8 -nowarn -Xlint:-options -source 11 -target 11 -classpath "$ANDROID_JAR:$bare/classes.jar:$zxing" -d "$out/classes" src/zeroth/*.java "$out/gen/zeroth/R.java"
"$BUILD_TOOLS/d8" --release --min-api 29 --lib "$ANDROID_JAR" --output "$out/apk" $(find "$out/classes" -name '*.class') "$bare/classes.jar" "$zxing"
jar uMf "$out/app.apk" -C "$out/apk" .
"$BUILD_TOOLS/zipalign" -f 4 "$out/app.apk" "$out/aligned.apk"
if [ -z "$KEYSTORE" ] && [ -f signing/zeroth.jks ]; then KEYSTORE=signing/zeroth.jks KEYSTORE_PASSWORD=$(cat signing/password); fi
if [ -z "$KEYSTORE" ]; then KEYSTORE=$cache/test.jks; [ -f "$KEYSTORE" ] || keytool -genkeypair -keystore "$KEYSTORE" -storepass android -alias zeroth -keyalg RSA -keysize 3072 -validity 10000 -dname CN=Test; KEYSTORE_PASSWORD=android; fi
apk=../release/zeroth-android-$(sed -n 's/.*versionName="\([^"]*\)".*/\1/p' AndroidManifest.xml)$([ "$archs" = arm64-v8a ] || echo "-$archs" | tr ' ' -).apk
export KEYSTORE_PASSWORD; "$BUILD_TOOLS/apksigner" sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASSWORD --out "$apk" "$out/aligned.apk"
ls -l "$apk"
