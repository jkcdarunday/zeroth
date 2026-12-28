#!/bin/sh
# Records the pictures in motion of the README again: scripts/demo.sh [agent] [phone]. Needs a build, and ffmpeg and gifsicle in the container.
cd "$(dirname "$0")/.." || exit 1
mkdir -p docs/media; n=6
for d in ${@:-agent phone}; do
  n=$((n+1))
  docker compose exec -T -e DEMO="$d" -e E2E_SIZE=1280x800 -e E2E_PROJECT=focus -e E2E_DISPLAY=":8$n" desktop sh -c '
    NO_COLOR=1 npx vitest run e2e/demo.test.ts > .artifacts/demo-$DEMO.txt 2>&1 || { tail -40 .artifacts/demo-$DEMO.txt; exit 1; }
    f=.artifacts/demo/$DEMO.mkv
    ffmpeg -y -loglevel error -i $f -vf "fps=12,mpdecimate,scale=1100:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" -fps_mode vfr .artifacts/demo/$DEMO.gif
    gifsicle -O3 --lossy=40 .artifacts/demo/$DEMO.gif -o docs/media/$DEMO.gif; ls -la docs/media/$DEMO.gif; ffprobe -v error -show_entries format=duration -of csv=p=0 $f' &
done; wait
