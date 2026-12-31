#!/bin/sh
# Runs the Mac build on a Mac with someone signed in, over SSH: scripts/mac.sh HOST [helper | check | update FIRST NEXT | remove]
#   helper  compiles native/desktop-mac.m there, for both kinds of processors, into build/native/
#   check   signs release/zeroth-VERSION-mac.zip for that Mac only and drives it through scripts/mac-check.ts
#   update  takes the zips of two versions: puts the second in the place of the first while that works, see scripts/update-check.ts
# Everything goes into the folder zeroth-test of that user. Needs Apple's command line tools there, but no Node.
set -e
cd "$(dirname "$0")/.."
host=$1; opts='-o BatchMode=yes -o LogLevel=ERROR'
case "$2" in
helper)
  ssh $opts "$host" 'mkdir -p zeroth-test'
  scp -q $opts native/desktop-mac.m scripts/mac-helper.sh "$host":zeroth-test/
  ssh $opts "$host" 'cd zeroth-test && sh mac-helper.sh'
  mkdir -p build/native; scp -q $opts "$host":zeroth-test/desktop-mac build/native/desktop-mac ;;
check)
  docker compose exec -T desktop sh -c 'mkdir -p .artifacts/mac; npx rolldown ./scripts/mac-check.ts --platform node --format esm --external playwright-core --file .artifacts/mac/check.mjs >/dev/null
    rm -rf .artifacts/mac/node_modules; mkdir -p .artifacts/mac/node_modules; cp -r node_modules/playwright-core .artifacts/mac/node_modules/; cd .artifacts/mac && rm -f check.tar && tar cf check.tar check.mjs node_modules'
  ssh $opts "$host" 'mkdir -p zeroth-test && cd zeroth-test && rm -rf out data work check.mjs node_modules'
  scp -q $opts release/zeroth-*-mac.zip .artifacts/mac/check.tar "$host":zeroth-test/
  ssh $opts "$host" 'cd zeroth-test && tar xf check.tar && case "$(uname -m)" in arm64) z=$(ls zeroth-*-arm64-mac.zip);; *) z=$(ls zeroth-*-mac.zip | grep -v arm64);; esac && sum=$(shasum "$z")
    # Permissions belong to one signed build, so the same one stays in place.
    if [ "$sum" != "$(cat app.sum 2>/dev/null)" ]; then rm -rf app; mkdir app; ditto -xk "$z" app && codesign --force --deep -s - app/zeroth.app 2>&1 | tail -1; echo "$sum" > app.sum; fi
    ROOT="$PWD" ELECTRON_RUN_AS_NODE=1 app/zeroth.app/Contents/MacOS/zeroth check.mjs 2>&1' || status=$?
  rm -rf .artifacts/mac/out; scp -q -r $opts "$host":zeroth-test/out .artifacts/mac/out || true
  exit ${status:-0} ;;
update)
  docker compose exec -T desktop sh -c 'mkdir -p .artifacts/mac/node_modules; npx rolldown ./scripts/update-check.ts --platform node --format esm --external playwright-core --file .artifacts/mac/check.mjs >/dev/null
    cp -r node_modules/playwright-core .artifacts/mac/node_modules/; cd .artifacts/mac && tar cf check.tar check.mjs node_modules'
  ssh $opts "$host" 'mkdir -p zeroth-test'
  scp -q $opts "$3" "$host":zeroth-test/first.zip; scp -q $opts "$4" "$host":zeroth-test/next.zip; scp -q $opts .artifacts/mac/check.tar "$host":zeroth-test/
  # The check runs in a copy, since the app itself is replaced.
  ssh $opts "$host" 'cd zeroth-test && rm -rf app next runner app.sum && tar xf check.tar && mkdir app next runner && ditto -xk first.zip app && ditto -xk next.zip next &&
    codesign --force --deep -s - app/zeroth.app next/zeroth.app && ditto app/zeroth.app runner/zeroth.app &&
    ROOT="$PWD" NEXT="$PWD/next/zeroth.app" ELECTRON_RUN_AS_NODE=1 runner/zeroth.app/Contents/MacOS/zeroth check.mjs' 2>&1 ;;
remove) ssh $opts "$host" 'rm -rf zeroth-test' ;;
*) sed -n '2,6p' "$0"; exit 1 ;;
esac
