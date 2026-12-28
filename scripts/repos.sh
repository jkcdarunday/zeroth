#!/bin/sh
# Makes the repositories for pacman, apt and dnf from the packages of a release: scripts/repos.sh FROM TO
# TO/files goes into the release "packages", next to which pacman and apt find their lists. TO/pages goes to GitHub Pages, since dnf wants a folder.
# Signs with the only secret key of gpg. Needs pacman-package-manager makepkg apt-utils createrepo-c rpm gnupg (Ubuntu). FILES and PAGES are where people reach the two.
set -eu
from=$1; to=$2; root=$(cd "$(dirname "$0")/.." && pwd)
FILES=${FILES:-https://github.com/jkcdarunday/zeroth/releases/download/packages}; PAGES=${PAGES:-https://jkcdarunday.github.io/zeroth}
key=$(gpg --list-secret-keys --with-colons | awk -F: '$1 == "fpr" { print $10; exit }')
[ -n "$key" ] || { echo 'There is no key to sign with.' >&2; exit 1; }
# People were told to trust the key in the project, so no other one may be used by mistake.
gpg --show-keys --with-colons "$root/build/packages.asc" | grep -q "^fpr:.*:$key:" || { echo 'The key is not the one in build/packages.asc.' >&2; exit 1; }
rm -rf "$to"; mkdir -p "$to/files" "$to/pages/rpm"; to=$(cd "$to" && pwd)
sign() { gpg --batch --yes --local-user "$key" "$@"; }

# pacman. Arch itself is for x64 only, and one list cannot hold a package twice.
for f in "$from"/zeroth-*.pacman; do
  info=$(bsdtar -xOf "$f" .PKGINFO); of() { echo "$info" | sed -n "s/^$1 = //p"; }
  [ "$(of arch)" = x86_64 ] || continue
  p="$to/files/zeroth-$(of pkgver)-x86_64.pkg.tar.xz"; cp "$f" "$p"; sign --detach-sign "$p"
  (cd "$to/files" && repo-add --quiet --sign --key "$key" zeroth.db.tar.gz "$p")
done
# Links do not survive an upload.
for f in zeroth.db zeroth.files; do for s in '' .sig; do rm -f "$to/files/$f$s"; mv "$to/files/$f.tar.gz$s" "$to/files/$f$s"; done; done

# apt
cp "$from"/zeroth_*.deb "$to/files/"
(
  cd "$to/files"
  apt-ftparchive packages . | sed 's|^Filename: \./|Filename: |' > Packages; gzip -9kn Packages
  apt-ftparchive -o APT::FTPArchive::Release::Origin=Zeroth -o APT::FTPArchive::Release::Label=Zeroth -o APT::FTPArchive::Release::Suite=stable \
    -o 'APT::FTPArchive::Release::Architectures=amd64 arm64' -o 'APT::FTPArchive::Release::Patterns::=Packages*' release . > ../Release
  mv ../Release Release; sign --clearsign --output InRelease Release; rm Release
)

# dnf
for f in "$from"/zeroth-*.rpm; do cp "$f" "$to/files/"; rpmsign --define "_gpg_name $key" --define "__gpg $(command -v gpg)" --addsign "$to/files/$(basename "$f")" >/dev/null; done
mkdir "$to/rpms"; mv "$to"/files/*.rpm "$to/rpms/"
createrepo_c --quiet --baseurl "$FILES/" --outputdir "$to/pages/rpm" "$to/rpms"; mv "$to"/rpms/*.rpm "$to/files/"; rmdir "$to/rpms"
sign --armor --detach-sign "$to/pages/rpm/repodata/repomd.xml"
cp "$root/build/packages.asc" "$to/pages/zeroth.asc"
cat > "$to/pages/zeroth.repo" <<END
[zeroth]
name=Zeroth
baseurl=$PAGES/rpm
gpgkey=$PAGES/zeroth.asc
gpgcheck=1
repo_gpgcheck=1
END
ls -l "$to/files" "$to/pages" "$to/pages/rpm/repodata"
