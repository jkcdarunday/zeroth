// Gives the app another name: node scripts/rename.mjs "New Name" [--id newname] [--in FOLDER] [--dry]
// The ID (folders, links, commands, packages) is the name in small letters unless given. --in works on a copy of the project, --dry only lists.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2), take = (k) => { const i = args.indexOf(k); return i < 0 ? undefined : args.splice(i, 2)[1] }
const dry = args.includes('--dry') && !!args.splice(args.indexOf('--dry'), 1), root = path.resolve(take('--in') ?? '.'), given = take('--id'), name = args[0]
const stop = (m) => { console.error(m); process.exit(1) }
if (!name || args.length > 1) stop('Usage: node scripts/rename.mjs "New Name" [--id newname] [--in FOLDER] [--dry]')
const id = given ?? name.toLowerCase().replace(/[^a-z0-9]/g, '')
// It becomes a package of Java and the start of environment variables; the name stands in code between quotes.
if (!/^[a-z][a-z0-9]{2,29}$/.test(id)) stop(`"${id}" cannot be the ID: 3 to 30 small letters and digits, a letter first. Give one with --id.`)
if (!/^[\p{L}\d][\p{L}\d .-]{0,38}[\p{L}\d]$/u.test(name)) stop('The name may have letters, digits, spaces, dots and hyphens.')

const BRAND = 'src/shared/brand.ts', brand = readFileSync(path.join(root, BRAND), 'utf8')
const oldName = /NAME = '(.+)'/.exec(brand)[1], oldId = /ID = '(.+)'/.exec(brand)[1], former = [...(/FORMER.*= \[(.*)\]/.exec(brand)[1].matchAll(/'(.+?)'/g))].map((m) => m[1])
if (name === oldName && id === oldId) stop('That is its name already.')
const cap = (s) => s[0].toUpperCase() + s.slice(1)

const SKIP = new Set(['node_modules', 'local', 'out', 'dist', 'release', '.artifacts', '.git', '.venv', 'native-build', 'rename.mjs', 'brand.ts'])
// Named by hand here, as these stay: what threads and browser data hang on.
const KEEP = /refs\/zeroth\/|persist:zeroth-browser/g
const files = []
const walk = (dir) => { for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) if (!SKIP.has(e.name)) { const f = path.posix.join(dir, e.name); if (e.isDirectory()) walk(f); else if (e.isFile()) files.push(f) } }
walk('.')

const shown = []
/** Whether the word at `i` is meant for people, rather than part of a path, key or command. */
function forPeople(file, line, i) {
  const before = line.slice(0, i), after = line.slice(i + oldId.length), b = before.at(-1) ?? '', a = after[0] ?? ''
  if (/(?:"(?:displayName|title|category|name)": "|^\s*name "|PackageName: |<name>|<title>)$/.test(before) && /^["<]?/.test(after) && !/^[-\w]/.test(after)) return !/^package(?:-lock)?\.json$|^extensions\//.test(file)
  if (/[\w\-/\\:@$~%#={}[\]^*+|]/.test(b) || /[\w\-/\\@$~%#=*+|[]/.test(a)) return false
  if (b === '.' || (/[.:]/.test(a) && !/^[.:]+(?:[\s"'`)<\\]|$)/.test(after))) return false
  if (/['"`]/.test(b) && (a === b || (a === ':' && after[1] === b))) return false
  if (/^\??: /.test(after) && /interface|\{ $/.test(before) || (/\.sh$/.test(file) && !/#/.test(before)) || (b === '(' && a === ')')) return false
  if (a === ':' && (/[{,(]\s*$/.test(before) || /^: [{[]/.test(after))) return false
  if (/^ --|^ \[/.test(after) || (/^ (?:run|review|threads|models|serve)\b/.test(after) && !/[a-z] $/i.test(before))) return false
  if (/(?:\bName|CFBundleDisplayName|shortcutName|uninstallDisplayName): $/.test(before)) return true
  if (/\.ya?ml$/.test(file) && !/#/.test(before) && !/synopsis|description/.test(before)) return false
  if (/\.java$/.test(file) && /^(?:package|import) /.test(line)) return false
  if (/typeof $/.test(before)) return false
  // Greetings between programs.
  return !/EHLO|certificate\.ts$|server\/remote\.ts$/.test(before.includes('EHLO') ? 'EHLO' : file)
}
function change(file, text) {
  // Of the development desktop only the variables are renamed: its volumes hold data.
  if (/^docker/.test(file)) return text.replaceAll(oldId.toUpperCase(), id.toUpperCase())
  return text.split('\n').map((line) => {
    const kept = []
    let out = line.replace(KEEP, (m) => `\u0001${kept.push(m) - 1}\u0002`)
    // A name of its own can be told from the ID at once.
    if (oldName !== oldId) out = out.split(oldName).join('\u0003')
    out = out.replace(new RegExp(oldId, 'g'), (m, i, all) => {
      const people = oldName === oldId && forPeople(file, all, i)
      if (people) shown.push(`${file}: ${all.trim().slice(Math.max(0, i - 60 - (all.length - all.trimStart().length)), i + 60)}`)
      return people ? '\u0003' : id
    })
    out = out.replace(new RegExp(cap(oldId), 'g'), (m, i, all) => (!file.endsWith('.java') && / $/.test(all.slice(0, i)) && /^(?: |")/.test(all.slice(i + m.length)) ? cap(name) : cap(id)))
    return out.replaceAll(oldId.toUpperCase(), id.toUpperCase()).replaceAll('\u0003', name).replace(/\u0001(\d+)\u0002/g, (_, n) => kept[n])
  }).join('\n')
}

const work = files.map((f) => ({ f, data: readFileSync(path.join(root, f)) })).filter((x) => !x.data.includes(0)).map((x) => ({ f: x.f, was: x.data.toString('utf8') }))
if (id !== oldId) { const taken = work.filter((x) => new RegExp(id, 'i').test(x.was)).map((x) => x.f); if (taken.length) stop(`"${id}" already stands in the project, so it could not be told apart later: ${taken.slice(0, 8).join(', ')}. Choose another with --id.`) }
const edits = work.map((x) => ({ ...x, now: change(x.f, x.was) })).filter((x) => x.now !== x.was)
const moves = id === oldId ? [] : files.filter((f) => f.toLowerCase().includes(oldId) && !f.startsWith('docker'))
console.log(`${oldName} (${oldId}) becomes ${name} (${id}): ${edits.length} files change, ${moves.length} are renamed.`)
if (dry) { console.log(`\nWhere people read it:\n${shown.join('\n')}`); process.exit(0) }

// There may be nothing committed to go back to.
const kept = path.join(root, '.artifacts', `before-rename-${Date.now()}`)
for (const f of new Set([BRAND, ...edits.map((x) => x.f), ...moves])) { mkdirSync(path.dirname(path.join(kept, f)), { recursive: true }); cpSync(path.join(root, f), path.join(kept, f)) }
for (const x of edits) writeFileSync(path.join(root, x.f), x.now)
const old = id === oldId ? former : [oldId, ...former].filter((x) => x !== id)
writeFileSync(path.join(root, BRAND), brand.replace(/NAME = '.+'/, `NAME = '${name}'`).replace(/ID = '.+'/, `ID = '${id}'`).replace(/(FORMER.*= )\[.*\]/, `$1[${old.map((x) => `'${x}'`).join(', ')}]`))
for (const f of moves) { const to = f.replaceAll(oldId, id).replaceAll(cap(oldId), cap(id)); mkdirSync(path.dirname(path.join(root, to)), { recursive: true }); if (!existsSync(path.join(root, to))) renameSync(path.join(root, f), path.join(root, to)); if (!readdirSync(path.dirname(path.join(root, f))).length) rmdirSync(path.dirname(path.join(root, f))) }
console.log(`The files as they were: ${path.relative(root, kept)}
Now, in the Docker desktop:
  npm run check                       types, tests, build
  scripts/native.sh, android-helper.sh and mac.sh HOST helper    the helpers carry the name too
  npm run texts                       should leave src/renderer/src/i18n/texts.json as it is
By hand: the icon, the folder of the project, and the name in docker/ (its volumes hold data).`)
