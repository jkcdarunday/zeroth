import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

// The extension carries the same pages as the app, without the policy meant for them.
const to = 'out/browser-extension'
rmSync(to, { recursive: true, force: true })
cpSync('out/renderer', to, { recursive: true })
cpSync('browser-extension', to, { recursive: true })
writeFileSync(`${to}/panel.html`, readFileSync(`${to}/index.html`, 'utf8').replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]*>/, ''))
rmSync(`${to}/index.html`)
