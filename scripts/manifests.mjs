// Writes what package managers need to know about the packages in release/: a cask for Homebrew, a manifest for winget
// a PKGBUILD for Arch, and latest.json, by which Zeroth finds new versions. NOTES is a file with what is new. WHERE is the address of the folder that the packages will be downloaded from.
//   WHERE=https://example.com/zeroth/0.0.1 node scripts/manifests.mjs
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync('package.json', 'utf8')), where = (process.env.WHERE ?? `https://github.com/jkcdarunday/zeroth/releases/download/v${version}`).replace(/\/+$/, ''), out = 'release/manifests'
const sum = (f) => (existsSync(`release/${f}`) ? createHash('sha256').update(readFileSync(`release/${f}`)).digest('hex') : undefined)
mkdirSync(out, { recursive: true })
const put = (name, needs, text) => { const missing = needs.filter((f) => !sum(f)); if (missing.length) console.log(`${name} left out: no release/${missing.join(', release/')}`); else { writeFileSync(`${out}/${name}`, text()); console.log(`${out}/${name}`) } }

const [arm, intel] = [`zeroth-${version}-arm64-mac.zip`, `zeroth-${version}-mac.zip`]
put('zeroth.rb', [arm, intel], () => `cask "zeroth" do
  arch arm: "arm64-mac", intel: "mac"

  version "${version}"
  sha256 arm:   "${sum(arm)}",
         intel: "${sum(intel)}"

  url "${where}/zeroth-#{version}-#{arch}.zip"
  name "Zeroth"
  desc "Desktop agent for local language models"
  homepage "https://github.com/jkcdarunday/zeroth"

  app "zeroth.app"
  binary "#{appdir}/zeroth.app/Contents/Resources/bin/0th"
  binary "#{appdir}/zeroth.app/Contents/Resources/bin/zeroth"

  zap trash: ["~/Library/Application Support/zeroth", "~/Library/Logs/zeroth"]
end
`)
const setup = `zeroth-${version}-setup.exe`
put('zeroth.winget.yaml', [setup], () => `# winget install --manifest zeroth.winget.yaml
PackageIdentifier: jkcdarunday.Zeroth
PackageVersion: ${version}
PackageLocale: en-US
Publisher: Zeroth
PackageName: Zeroth
License: Apache-2.0
ShortDescription: Desktop agent for local language models
Installers:
- Architecture: x64
  InstallerType: nullsoft
  Scope: user
  InstallerUrl: ${where}/${setup}
  InstallerSha256: ${sum(setup).toUpperCase()}
ManifestType: singleton
ManifestVersion: 1.6.0
`)
const debs = { x86_64: `zeroth_${version}_amd64.deb`, aarch64: `zeroth_${version}_arm64.deb` }
put('PKGBUILD', Object.values(debs), () => `pkgname=zeroth-bin
pkgver=${version}
pkgrel=1
pkgdesc='Desktop agent for local language models'
arch=(x86_64 aarch64)
license=(Apache-2.0)
depends=(bubblewrap socat ripgrep git libnotify nss gtk3 alsa-lib mesa libxss libxtst xdg-utils)
provides=(zeroth)
conflicts=(zeroth)
source_x86_64=("${where}/${debs.x86_64}")
source_aarch64=("${where}/${debs.aarch64}")
sha256sums_x86_64=(${sum(debs.x86_64)})
sha256sums_aarch64=(${sum(debs.aarch64)})
package() { bsdtar -xf data.tar.* -C "$pkgdir"; ln -s /opt/zeroth/resources/bin/zeroth "$pkgdir/usr/bin/zeroth"; }
`)

// --all: a release is not complete with packages missing.
if (process.argv.includes('--all') && readdirSync(out).length < 3) { console.error('Some packages are missing.'); process.exit(1) }

const v = version, kinds = {
  'linux-x64-deb': `zeroth_${v}_amd64.deb`, 'linux-arm64-deb': `zeroth_${v}_arm64.deb`, 'linux-x64-rpm': `zeroth-${v}.x86_64.rpm`, 'linux-arm64-rpm': `zeroth-${v}.aarch64.rpm`,
  'linux-x64-pacman': `zeroth-${v}.pacman`, 'linux-arm64-pacman': `zeroth-${v}-aarch64.pacman`, 'linux-x64-appimage': `zeroth-${v}.AppImage`, 'linux-arm64-appimage': `zeroth-${v}-arm64.AppImage`,
  'win32-x64-exe': setup, 'darwin-arm64-zip': arm, 'darwin-x64-zip': intel,
}
const files = Object.fromEntries(Object.entries(kinds).filter(([, f]) => sum(f)).map(([k, name]) => [k, { name, sha256: sum(name), size: statSync(`release/${name}`).size }]))
writeFileSync('release/latest.json', JSON.stringify({ version, notes: process.env.NOTES ? readFileSync(process.env.NOTES, 'utf8') : '', files }, null, 1))
if (process.argv.includes('--all') && Object.keys(files).length < Object.keys(kinds).length) { console.error(`Missing: ${Object.values(kinds).filter((f) => !sum(f)).join(', ')}`); process.exit(1) }
console.log(`release/latest.json: ${Object.keys(files).length} packages`)
