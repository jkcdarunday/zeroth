// One version for the app and its extensions. Writes it everywhere, and gives the changes under "Next" in CHANGELOG.md its number.
//   node scripts/version.mjs 0.1.0 | patch | minor | major   set it
//   node scripts/version.mjs check [v0.1.0]                  fail when the files disagree, or a tag names another one
//   node scripts/version.mjs notes                           what CHANGELOG.md says about this version
import { readFileSync, writeFileSync } from 'node:fs'

const read = (f) => readFileSync(f, 'utf8'), now = JSON.parse(read('package.json')).version
/** File, and what stands around its version. In the lock file the first two are the app's own. */
const PLACES = [
  ['package.json', /^( {2}"version": ")([^"]+)/m], ['package-lock.json', /^( {2}"version": ")([^"]+)/m], ['package-lock.json', /^( {6}"version": ")([^"]+)/m],
  ['editor/package.json', /^( {2}"version": ")([^"]+)/m], ['browser-extension/manifest.json', /^( {2}"version": ")([^"]+)/m], ['jetbrains/META-INF/plugin.xml', /(<version>)([^<]+)/],
  ['android/AndroidManifest.xml', /(android:versionName=")([^"]+)/],
]
const fail = (text) => { console.error(text); process.exit(1) }
const notes = (v) => new RegExp(`^## ${v.replaceAll('.', '\\.')}\\b.*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(read('CHANGELOG.md'))?.[1].trim()

const [what, tag] = process.argv.slice(2)
if (what === 'check') {
  for (const [f, at] of PLACES) { const is = at.exec(read(f))?.[2]; if (is !== now) fail(`${f} says ${is}, package.json ${now}. Run: node scripts/version.mjs ${now}`) }
  if (tag && tag !== `v${now}`) fail(`The tag is ${tag}, but the version is ${now}.`)
  if (tag && !notes(now)) fail(`CHANGELOG.md says nothing about ${now}.`)
  console.log(now)
} else if (what === 'notes') console.log(notes(now) ?? fail(`CHANGELOG.md says nothing about ${now}.`))
else {
  const [a, b, c] = now.split('.').map(Number), next = { patch: `${a}.${b}.${c + 1}`, minor: `${a}.${b + 1}.0`, major: `${a + 1}.0.0` }[what] ?? what
  // Browser extensions and Windows take only numbers, so there are no names such as -beta.
  if (!/^\d+\.\d+\.\d+$/.test(next ?? '')) fail('Give patch, minor, major or a version such as 0.1.0.')
  for (const [f, at] of PLACES) writeFileSync(f, read(f).replace(at, `$1${next}`))
  // Android takes only a higher number for an update.
  const [x, y, z] = next.split('.').map(Number), manifest = 'android/AndroidManifest.xml'
  writeFileSync(manifest, read(manifest).replace(/(android:versionCode=")\d+/, `$1${x * 1e6 + y * 1e3 + z}`))
  if (!notes(next)) {
    const log = read('CHANGELOG.md'), ahead = /^## Next\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(log)?.[1].trim()
    if (!ahead) fail(`The files say ${next} now, but there is nothing under "## Next" in CHANGELOG.md to publish.`)
    writeFileSync('CHANGELOG.md', log.replace('## Next\n', `## Next\n\n## ${next} (${new Date().toISOString().slice(0, 10)})\n`))
  }
  console.log(next)
}
