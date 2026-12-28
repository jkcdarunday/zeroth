import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ShippedExtension } from '../../shared/types'
import { installNode, withHelpers } from '../helpers'

/** Extensions that come with Zeroth, but whose packages are too large to come along. */
export async function shippedExtensions(from?: string): Promise<ShippedExtension[]> {
  if (!from) return []
  const all = await Promise.all((await readdir(from).catch(() => [])).map(async (name) => {
    try { const { id, name: title, description, size, systems } = JSON.parse(await readFile(path.join(from, name, 'zeroth.json'), 'utf8')); return id === name ? { id, name: title, description, size, runs: !systems || systems.includes(`${process.platform}-${process.arch}`) } : undefined } catch { return undefined }
  }))
  return all.filter((x) => !!x)
}

function npm(args: string[], cwd: string, signal?: AbortSignal): Promise<void> {
  const env = withHelpers(process.env), win = process.platform === 'win32'
  return new Promise((ok, no) => execFile(win ? 'npm.cmd' : 'npm', args, { cwd, env, signal, shell: win, windowsHide: true, timeout: 1_800_000, maxBuffer: 20_000_000 }, (e, _out, err) => {
    if (!e) return ok()
    const line = err.split('\n').find((l) => /^npm (error|ERR!) (?!code|errno|syscall|network\b.*problem)/.test(l))
    no((e as NodeJS.ErrnoException).code === 'ENOENT' ? e : new Error(`npm could not install the packages: ${line?.replace(/^npm (error|ERR!) /, '') ?? e.message}`))
  }))
}
const hasNpm = () => npm(['--version'], process.cwd()).then(() => true, () => false)

/** Packages bring programs for every system; only those for this one are of use. */
export async function prune(dir: string, own = `${process.platform}-${process.arch}`): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue
    const at = path.join(dir, e.name)
    if (e.name !== 'prebuilds') await prune(at, own)
    else for (const p of await readdir(at)) if (/^(android|ios|darwin|linux|win32|web)\b/.test(p) && p !== own) await rm(path.join(at, p), { recursive: true, force: true })
  }
}

/** An installed extension is a copy, which a new version of the app leaves as it was. Its own files are renewed where it needs the same packages as before. */
export async function renewExtensions(from: string, to: string): Promise<void> {
  for (const { id } of await shippedExtensions(from)) {
    const here = path.join(from, id), there = path.join(to, id), same = async (f: string) => (await readFile(path.join(here, f), 'utf8')) === (await readFile(path.join(there, f), 'utf8'))
    try {
      if (await same('zeroth.json') || !(await same('package-lock.json')) || !(await same('package.json'))) continue
      // The manifest comes last, so that a renewal that broke off is done again.
      const files = (await readdir(here, { withFileTypes: true })).filter((f) => f.isFile()).map((f) => f.name).sort((a, b) => Number(a === 'zeroth.json') - Number(b === 'zeroth.json'))
      for (const f of files) { await writeFile(path.join(there, `${f}.new`), await readFile(path.join(here, f))); await rename(path.join(there, `${f}.new`), path.join(there, f)) }
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`extension ${id}: could not be renewed`, e) }
  }
}

/** Built up next to its place, so that a failure leaves nothing half done. */
export async function installExtension(from: string, to: string, id: string, signal?: AbortSignal) {
  const temp = path.join(to, `.${id}.new`), place = path.join(to, id)
  await rm(temp, { recursive: true, force: true })
  await mkdir(temp, { recursive: true })
  try {
    // Read one by one, since the app's own archive is no real folder.
    for (const f of await readdir(path.join(from, id), { withFileTypes: true })) if (f.isFile()) await writeFile(path.join(temp, f.name), await readFile(path.join(from, id, f.name)))
    if (existsSync(path.join(temp, 'package-lock.json'))) {
      if (!await hasNpm()) await installNode()
      await npm(['ci', '--ignore-scripts', '--no-audit', '--no-fund'], temp, signal)
      // npm leaves out optional packages without a word when their download fails.
      const { needs = [] } = JSON.parse(await readFile(path.join(temp, 'zeroth.json'), 'utf8')) as { needs?: string[] }
      for (const n of needs.map((x) => x.replace('{platform}', process.platform).replace('{arch}', process.arch))) if (!existsSync(path.join(temp, 'node_modules', n))) throw new Error(`${n} could not be fetched. It may not exist for this computer; otherwise try again.`)
      await prune(path.join(temp, 'node_modules'))
    }
    await rm(place, { recursive: true, force: true })
    await rename(temp, place)
  } finally { await rm(temp, { recursive: true, force: true }) }
}
