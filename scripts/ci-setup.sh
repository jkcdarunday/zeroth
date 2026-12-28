#!/bin/sh
# Gets a fresh Ubuntu at GitHub ready for the tests: what the app needs to run, and a hidden display.
set -e
export DEBIAN_FRONTEND=noninteractive
sudo apt-get update -qq
sudo apt-get install -y -qq --no-install-recommends bubblewrap socat ripgrep git jq xvfb openbox xdotool x11-utils imagemagick scrot fonts-inter fonts-jetbrains-mono fonts-noto-color-emoji \
  libnss3 libgtk-3-0t64 libasound2t64 libgbm1 libxss1 libxtst6 libnotify4 libsecret-1-0 xdg-utils >/dev/null
# Ubuntu forbids programs a box of their own unless each is named. Both Chromium's and the one for commands need it.
sudo sysctl -qw kernel.apparmor_restrict_unprivileged_userns=0 2>/dev/null || true
