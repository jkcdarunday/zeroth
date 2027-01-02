#!/bin/sh
# Records the pictures in motion of the README again: scripts/demo.sh [agent] [phone]. `app` takes those of the phone app instead. Needs a build, and ffmpeg and gifsicle in the container.
# With LIVE_LLAMA=http://127.0.0.1:8084 a real model does the work, which is how those in the README were made. LIVE_NAME is what it is called in them.
# Waiting for the model is then shown 10 times as fast, and what it does at its real speed. MEDIA is where they go.
cd "$(dirname "$0")/.." || exit 1
if [ "$1" = app ]; then
  exec docker compose exec -T -e DEMO_APP=1 -e E2E_PROJECT=webshop -e E2E_DISPLAY=:87 desktop sh -c 'npx vitest run e2e/demo-app.test.ts && python3 scripts/demo-app.py'
fi
MEDIA=${MEDIA:-docs/media}; mkdir -p "$MEDIA"; n=6
for d in ${@:-agent phone}; do
  n=$((n+1))
  docker compose exec -T -e DEMO="$d" -e MEDIA="$MEDIA" -e LIVE_LLAMA="$LIVE_LLAMA" -e LIVE_NAME="${LIVE_NAME:-qwen4-35b-a3b}" -e E2E_SIZE=1280x800 -e E2E_PROJECT=focus -e E2E_DISPLAY=":8$n" desktop sh -c '
    rm -f .artifacts/demo/$DEMO.speed
    NO_COLOR=1 npx vitest run e2e/demo.test.ts > .artifacts/demo-$DEMO.txt 2>&1 || { tail -40 .artifacts/demo-$DEMO.txt; exit 1; }
    f=.artifacts/demo/$DEMO.mkv; speed=$(cat .artifacts/demo/$DEMO.speed 2>/dev/null || echo T)
    ffmpeg -y -loglevel error -i $f -vf "setpts='\''($speed)/TB'\'',fps=12,mpdecimate,scale=1100:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" -fps_mode vfr .artifacts/demo/$DEMO.gif
    gifsicle -O3 --lossy=40 .artifacts/demo/$DEMO.gif -o $MEDIA/$DEMO.gif; ls -la $MEDIA/$DEMO.gif; for x in $f $MEDIA/$DEMO.gif; do ffprobe -v error -show_entries format=duration -of csv=p=0 $x; done' &
  # A server of one user answers one after the other.
  [ -z "$LIVE_LLAMA" ] || wait
done; wait
