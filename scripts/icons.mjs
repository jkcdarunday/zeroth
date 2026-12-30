// Draws build/icon.svg, icon-small.svg and icon-tray.svg in every size that systems ask for. Run through scripts/icons.sh, with Electron.
import { app, BrowserWindow } from 'electron'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
app.setPath('userData', '/tmp/zeroth-icons')
app.whenReady().then(async () => {
  const page = new BrowserWindow({ show: false }), url = (f) => `data:image/svg+xml;base64,${readFileSync(f).toString('base64')}`
  await page.loadURL('data:text/html,<p>')
  const draw = async (f, size, to) => writeFileSync(to, Buffer.from(await page.webContents.executeJavaScript(`new Promise((ok, no) => { const i = new Image(); i.onerror = () => no(new Error('not a picture')); i.onload = () => { const c = document.createElement('canvas'); c.width = c.height = ${size}; c.getContext('2d').drawImage(i, 0, 0, ${size}, ${size}); ok(c.toDataURL('image/png').split(',')[1]) }; i.src = ${JSON.stringify(url(f))} })`), 'base64'))
  for (const n of [16, 24, 32, 48, 64, 128, 256, 512]) await draw(n > 32 ? 'build/icon.svg' : 'build/icon-small.svg', n, `build/icons/${n}x${n}.png`)
  await draw('build/icon-tray.svg', 88, 'build/tray.png')
  for (const to of ['build/icon.png', 'editor/icon.png', 'browser-extension/icon.png']) copyFileSync('build/icons/512x512.png', to)
  copyFileSync('build/icons/32x32.png', 'browser-extension/icon-small.png')
  app.quit()
}).catch((e) => { console.error(e); app.exit(1) })
