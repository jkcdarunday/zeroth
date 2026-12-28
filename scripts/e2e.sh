#!/bin/sh
# Builds the app and runs the named UI tests (all without a name) in the container; failures go to the screen.
cd "$(dirname "$0")/.." || exit 1
files=$(for n in "$@"; do printf 'e2e/%s.test.ts ' "$n"; done)
docker compose exec -T -e SNAP="$SNAP" desktop sh -c "npm run build 2>&1 | grep -iE 'error|failed'; mkdir -p .artifacts/runs; NO_COLOR=1 npx vitest run ${files:-e2e} --no-file-parallelism --testTimeout=150000 --hookTimeout=60000 > .artifacts/runs/e2e.txt 2>&1; grep -A18 '^ FAIL' .artifacts/runs/e2e.txt | cut -c1-300; tail -5 .artifacts/runs/e2e.txt"
