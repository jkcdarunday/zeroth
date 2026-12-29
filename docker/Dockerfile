# Zeroth dev desktop: Node + Electron runtime libs + Xvfb/openbox/x11vnc/noVNC
FROM node:24-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends \
    # virtual desktop
    xvfb x11vnc novnc websockify openbox xterm dbus-x11 x11-utils x11-xserver-utils \
    # UI automation + screenshots
    xdotool sway grim wtype foot featherpad qtwayland5 scrot imagemagick xclip ffmpeg gifsicle \
    # Electron runtime libraries
    libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libgtk-3-0 \
    libgbm1 libasound2 libxss1 libxtst6 libxshmfence1 libnotify4 libsecret-1-0 xdg-utils \
    # fonts
    fonts-inter fonts-jetbrains-mono fonts-noto-color-emoji fonts-dejavu-core \
    # stands in for the user's own Chrome in tests
    chromium \
    # tools the agent and the build use
    git ripgrep jq less procps python3 python3-venv build-essential bubblewrap tini socat \
    # stands in for another machine in tests
    openssh-server \
    # keeps the passwords of the browser in tests
    gnome-keyring latexmk texlive-latex-base rpm g++-aarch64-linux-gnu espeak-ng \
    # containers of projects, without a daemon; file capabilities instead of setuid, which this container does not honour
    podman crun uidmap slirp4netns fuse-overlayfs libcap2-bin \
    # packaging (electron-builder deb/AppImage)
    fakeroot dpkg rpm libarchive-tools file zstd \
    # the plugin for JetBrains, and Android
    openjdk-17-jdk-headless \
    # builds the desktop helper of the Windows package
    gcc-mingw-w64-x86-64 \
  && chmod u-s /usr/bin/newuidmap /usr/bin/newgidmap && setcap cap_setuid+ep /usr/bin/newuidmap && setcap cap_setgid+ep /usr/bin/newgidmap \
  && rm -rf /var/lib/apt/lists/*

# Match the host user so bind-mounted files keep the right ownership.
ARG UID=1000
ARG GID=1000
RUN if [ "$(id -u node)" != "$UID" ] || [ "$(id -g node)" != "$GID" ]; then \
      groupmod -o -g "$GID" node && usermod -o -u "$UID" -g "$GID" node; \
    fi \
  && mkdir -p /workspace /home/node/.cache /home/node/.config /home/node/.npm /bridge \
  && chown -R "$UID:$GID" /home/node /workspace /bridge

COPY docker/entrypoint.sh /usr/local/bin/zeroth-entrypoint
COPY docker/openbox-rc.xml /etc/xdg/openbox/zeroth-rc.xml
RUN chmod +x /usr/local/bin/zeroth-entrypoint

COPY docker/containers.conf docker/storage.conf /etc/containers/

ENV DISPLAY=:99 \
    SCREEN_GEOMETRY=1600x1000x24 \
    ELECTRON_CACHE=/home/node/.cache/electron \
    npm_config_update_notifier=false

USER node
WORKDIR /workspace
EXPOSE 6080
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/zeroth-entrypoint"]
