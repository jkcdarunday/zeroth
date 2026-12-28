// Collects the licences of everything that ends up in the program, for Settings, General.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const own = JSON.parse(readFileSync('package.json', 'utf8'))
/** Used only to build or test. */
const TOOLS = /^(@types\/|@vitejs\/|electron-builder|electron-vite|typescript|vite|vitest|playwright$)/
const seen = new Map(), queue = [...Object.keys(own.dependencies ?? {}), ...Object.keys(own.devDependencies ?? {})].filter((n) => !TOOLS.test(n))
while (queue.length) {
  const name = queue.pop(), dir = path.join('node_modules', name)
  if (seen.has(name) || !existsSync(path.join(dir, 'package.json'))) continue
  const p = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f))
  seen.set(name, `${name} ${p.version}\n${typeof p.license === 'string' ? p.license : ''}\n\n${file ? readFileSync(path.join(dir, file), 'utf8').trim() : p.homepage ?? ''}`)
  // The downloader of Electron is not part of what is shipped.
  if (name !== 'electron') queue.push(...Object.keys(p.dependencies ?? {}))
}
// Runs inside the Android phone and sends its picture.
seen.set('scrcpy', `scrcpy 5.2, the server\nApache-2.0\n\n${readFileSync('build/android/LICENSE-scrcpy.txt', 'utf8').trim()}`)
const ours = `Zeroth ${own.version}\n${own.license}\n\n${readFileSync('NOTICE', 'utf8').trim()}\n\n${readFileSync('LICENSE', 'utf8').trim()}`
writeFileSync('out/licences.txt', [['', ours], ...seen].sort(([a], [b]) => a.localeCompare(b)).map(([, t]) => t).join(`\n\n${'-'.repeat(60)}\n\n`))
console.log(`Licences of ${seen.size} packages`)
