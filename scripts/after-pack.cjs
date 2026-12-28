// The part of node-pty made for this computer's processor does not fit others.
const { chmodSync, copyFileSync } = require('node:fs'), path = require('node:path')
exports.default = async ({ arch, electronPlatformName, appOutDir, packager }) => {
  // It comes without the right to be run, and then no terminal opens.
  if (electronPlatformName === 'darwin') for (const cpu of ['x64', 'arm64']) chmodSync(path.join(appOutDir, `${packager.appInfo.productFilename}.app/Contents/Resources/app.asar.unpacked/node_modules/node-pty/prebuilds/darwin-${cpu}/spawn-helper`), 0o755)
  if (electronPlatformName !== 'linux' || arch !== 3) return // 3 is arm64
  copyFileSync(path.join(__dirname, '../build/native/pty-arm64.node'), path.join(appOutDir, 'resources/app.asar.unpacked/node_modules/node-pty/build/Release/pty.node'))
}
