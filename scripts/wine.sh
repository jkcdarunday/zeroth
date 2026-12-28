#!/bin/sh
# Runs the Windows build under Wine, in a container of its own.
#   scripts/wine.sh setup   make the container (Wine from winehq.org, Git for Windows)
#   scripts/wine.sh check   drive release/win-unpacked through scripts/windows-check.ts
#   scripts/wine.sh installer   make release/zeroth-VERSION-setup.exe from release/win-unpacked; making it runs a Windows program
#   scripts/wine.sh remove
set -e
cd "$(dirname "$0")/.."
[ -f .env ] && . ./.env
name=zeroth-wine
case "$1" in
setup)
  docker run -d --name $name --shm-size 1g -u root --entrypoint tini -v "$PWD":/workspace:ro "${ZEROTH_IMAGE:-zeroth-desktop:dev}" -- sleep infinity >/dev/null
  docker exec -i $name bash -e <<'IN'
export DEBIAN_FRONTEND=noninteractive
cat > /tmp/get.mjs <<'JS'
import { writeFileSync } from 'node:fs'
const [, , url, to, pick] = process.argv
let from = url
if (pick) from = (await (await fetch(url)).json()).assets.find((a) => new RegExp(pick).test(a.name)).browser_download_url
const r = await fetch(from)
if (!r.ok) throw new Error(`${from}: ${r.status}`)
writeFileSync(to, Buffer.from(await r.arrayBuffer()))
JS
mkdir -p /etc/apt/keyrings /tmp/dl
node /tmp/get.mjs https://dl.winehq.org/wine-builds/winehq.key /etc/apt/keyrings/winehq-archive.key
node /tmp/get.mjs https://dl.winehq.org/wine-builds/debian/dists/bookworm/winehq-bookworm.sources /etc/apt/sources.list.d/winehq.sources
apt-get update >/dev/null
# The packages for 32-bit programs do not install here, and are not needed.
cd /tmp/dl && apt-get download wine-devel wine-devel-amd64 >/dev/null 2>&1
apt-get install -y p7zip-full ./wine-devel-amd64_*.deb >/tmp/wine.log 2>&1 || { tail /tmp/wine.log; exit 1; }
dpkg -x wine-devel_*.deb /
# The installer is a 32-bit program. Its libraries for Windows are enough.
dpkg --add-architecture i386; apt-get update >/dev/null 2>&1; apt-get download wine-devel-i386:i386 >/dev/null 2>&1
dpkg -x wine-devel-i386_*.deb /tmp/dl/x; cp -rn /tmp/dl/x/opt/wine-devel/lib/wine/i386-windows /opt/wine-devel/lib/wine/
cat > /tmp/env.sh <<'E'
export WINEPREFIX=/tmp/pfx WINEDEBUG=-all DISPLAY=:77 WINEDLLOVERRIDES="mscoree,mshtml=" PATH=/opt/wine-devel/bin:$PATH
pgrep Xvfb >/dev/null || { setsid Xvfb :77 -screen 0 1400x900x24 >/dev/null 2>&1 </dev/null & sleep 1; }
E
. /tmp/env.sh
wineboot -i >/dev/null 2>&1 </dev/null
# In a desktop of its own Wine handles windows like Windows does; otherwise it leaves that to X.
wine reg add 'HKCU\Software\Wine\Explorer' /v Desktop /d Default /f >/dev/null </dev/null
wine reg add 'HKCU\Software\Wine\Explorer\Desktops' /v Default /d 1400x900 /f >/dev/null </dev/null
wineserver -k
node /tmp/get.mjs https://api.github.com/repos/git-for-windows/git/releases/latest git.exe '^PortableGit-.*-64-bit\.7z\.exe$'
7z x -y -o"/tmp/pfx/drive_c/Program Files/Git" git.exe >/dev/null
echo Ready.
IN
  ;;
check)
  docker exec $name bash -c '. /tmp/env.sh; rm -rf /tmp/pfx/drive_c/app /tmp/windows; mkdir -p /tmp/pfx/drive_c/app; cp -r /workspace/release/win-unpacked/. /tmp/pfx/drive_c/app/; cd /workspace; timeout 400 node scripts/windows-check.ts' && status=0 || status=$?
  rm -rf .artifacts/windows; docker cp -q $name:/tmp/windows .artifacts/windows
  exit $status ;;
installer)
  docker exec $name bash -c '. /tmp/env.sh; rm -rf /tmp/nsis; mkdir -p /tmp/nsis; cd /tmp/nsis; cp -r /workspace/package.json /workspace/electron-builder.yml /workspace/build /workspace/scripts .; ln -s /workspace/node_modules node_modules; cp -r /workspace/release/win-unpacked app
    WINEPREFIX=/tmp/pfx32 timeout 900 npx electron-builder --win nsis --prepackaged app 2>&1 | tail -5; ls -la release/*setup.exe'
  docker cp -q $name:/tmp/nsis/release/. .artifacts/nsis; rm -f release/*setup.exe; mv .artifacts/nsis/*setup.exe release/ ;;
remove) docker rm -f $name ;;
*) sed -n '2,7p' "$0"; exit 1 ;;
esac
