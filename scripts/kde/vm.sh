#!/bin/bash
# Inside the container that scripts/wayland.sh makes: a virtual machine with Arch and KDE Plasma. It has a graphics card of its
# own, made of software, since KWin takes no pictures without one and the real card is busy with the user's model.
#   vm.sh setup | start | run [COMMAND]
set -e
image=Arch-Linux-x86_64-cloudimg.qcow2
mkdir -p /vm; cd /vm
in_vm() { ssh -q -i /vm/key -p 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=5 "${more[@]}" u@127.0.0.1 "$@"; }
until_ready() { for _ in $(seq 90); do in_vm "$1" </dev/null >/dev/null 2>&1 && return; sleep 2; done; echo "The virtual machine did not get ready: $1"; tail -5 /vm/log; exit 1; }
start() {
  pgrep -f 'websockify.*6080' >/dev/null || setsid websockify --web /usr/share/novnc 6080 127.0.0.1:5900 >/dev/null 2>&1 </dev/null &
  pgrep qemu-system >/dev/null && return
  # Calls to 10.0.2.100 in there are the hands of a person out here.
  setsid qemu-system-x86_64 -enable-kvm -cpu host -smp 6 -m 5G -display none -vnc 127.0.0.1:0 \
    -vga none -device virtio-vga,xres=1600,yres=1000 -device qemu-xhci -device usb-tablet -device usb-kbd \
    -drive file=disk.qcow2,if=virtio,cache=unsafe -drive file=seed.iso,media=cdrom,readonly=on \
    -nic 'user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2222-:22,guestfwd=tcp:10.0.2.100:55-cmd:/workspace/scripts/kde/hand.py key ctrl-alt-esc,guestfwd=tcp:10.0.2.100:56-cmd:/workspace/scripts/kde/hand.py click 872 559' \
    -virtfs local,path=/workspace,mount_tag=workspace,security_model=none,readonly=on,multidevs=remap \
    -qmp unix:/vm/qmp,server,nowait >/vm/log 2>&1 </dev/null &
}
case "$1" in
setup)
  (apt-get update && apt-get install -y --no-install-recommends qemu-system-x86 qemu-utils genisoimage openssh-client) >/tmp/apt.log 2>&1 || { tail /tmp/apt.log; exit 1; }
  for f in $image $image.SHA256; do curl -sSfL -O https://geo.mirror.pkgbuild.com/images/latest/$f; done
  sha256sum -c $image.SHA256
  qemu-img create -q -f qcow2 -b $image -F qcow2 disk.qcow2 24G
  ssh-keygen -q -t ed25519 -N '' -f key
  mkdir -p seed; echo 'instance-id: kde' > seed/meta-data
  printf '#cloud-config\nhostname: kde\nusers:\n  - name: u\n    shell: /bin/bash\n    sudo: ALL=(ALL) NOPASSWD:ALL\n    ssh_authorized_keys: ["%s"]\n' "$(cat key.pub)" > seed/user-data
  genisoimage -quiet -output seed.iso -volid cidata -joliet -rock seed/user-data seed/meta-data
  start; until_ready 'sudo cloud-init status --wait'
  in_vm 'bash -se' <<'IN'
sudo pacman -Syu --noconfirm --needed plasma-desktop sddm spectacle konsole kwrite xdg-desktop-portal-kde nodejs ttf-dejavu noto-fonts gtk3 nss alsa-lib git >/tmp/pacman.log 2>&1 </dev/null || { tail /tmp/pacman.log; exit 1; }
sudo mkdir -p /etc/sddm.conf.d /workspace ~/.config; sudo chown u ~/.config
printf '[Autologin]\nUser=u\nSession=plasma\n' | sudo tee /etc/sddm.conf.d/auto.conf >/dev/null
echo 'workspace /workspace 9p trans=virtio,version=9p2000.L,ro,nofail 0 0' | sudo tee -a /etc/fstab >/dev/null
printf '[Daemon]\nAutolock=false\nLockOnResume=false\n' > ~/.config/kscreenlockerrc
sudo systemctl -q enable sddm; sudo systemctl -q set-default graphical.target
sudo systemctl poweroff
IN
  for _ in $(seq 60); do pgrep qemu-system >/dev/null || break; sleep 1; done
  start; until_ready 'pgrep plasmashell'
  echo Ready. ;;
start) start; until_ready 'pgrep plasmashell' ;;
run) shift; more=(-R 127.0.0.1:8084:/bridge/llm.sock); start; until_ready 'pgrep plasmashell'; in_vm "$@" ;;
esac
