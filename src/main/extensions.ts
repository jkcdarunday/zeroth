import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Session } from 'electron'
import type { BrowserExtension } from '../shared/types'
import { readZip } from '../shared/zip'

/** Unpacks a .zip or .crx into a folder of its own, since Chromium loads only folders. */
export async function unpackExtension(file: string, root: string): Promise<string> {
  let data: Buffer = await readFile(file)
  // A .crx is a zip archive behind a signature.
  if (data.toString('latin1', 0, 4) === 'Cr24') data = data.subarray(data.readUInt32LE(4) === 2 ? 16 + data.readUInt32LE(8) + data.readUInt32LE(12) : 12 + data.readUInt32LE(8))
  const files = readZip(data), manifest = [...files.keys()].filter((f) => /(^|\/)manifest\.json$/.test(f)).sort((a, b) => a.length - b.length)[0]
  if (!manifest) throw new Error('There is no extension in this file.')
  const base = manifest.slice(0, -'manifest.json'.length), to = path.join(root, path.parse(file).name.replace(/[^\w.-]+/g, '-').replace(/^\.+/, '') || 'extension')
  await rm(to, { recursive: true, force: true })
  for (const [name, read] of files) {
    if (!name.startsWith(base) || name.endsWith('/')) continue
    const at = path.resolve(to, name.slice(base.length))
    if (!at.startsWith(to + path.sep)) throw new Error('This file is not a proper extension.')
    await mkdir(path.dirname(at), { recursive: true })
    await writeFile(at, await read())
  }
  return to
}

/** Extensions of Chrome in the built-in browser. Electron runs those that work on pages, not those that need the toolbar. */
export class Extensions {
  private problems = new Map<string, string>()
  constructor(private sessions: () => Session[], private wanted: () => { path: string; on: boolean }[]) {}

  /** Brings what runs in line with the settings. */
  async apply() {
    for (const ses of this.sessions()) await this.applyTo(ses)
  }
  private async applyTo({ extensions }: Session) {
    const wanted = this.wanted().filter((e) => e.on).map((e) => path.resolve(e.path)), running = extensions.getAllExtensions()
    for (const e of running) if (!wanted.includes(path.resolve(e.path))) extensions.removeExtension(e.id)
    for (const p of wanted) {
      if (running.some((e) => path.resolve(e.path) === p)) continue
      await extensions.loadExtension(p).then(() => this.problems.delete(p), (e: Error) => this.problems.set(p, e.message))
    }
  }
  async list(): Promise<BrowserExtension[]> {
    const running = this.sessions()[0]!.extensions.getAllExtensions()
    return Promise.all(this.wanted().map(async ({ path: p, on }) => {
      type Manifest = { name?: string; version?: string; default_locale?: string; options_page?: string; options_ui?: { page?: string }; action?: { default_popup?: string }; browser_action?: { default_popup?: string } }
      const live = running.find((e) => path.resolve(e.path) === path.resolve(p))
      const m = (live?.manifest ?? await readFile(path.join(p, 'manifest.json'), 'utf8').then((t) => JSON.parse(t.replace(/^\uFEFF/, '')), () => ({}))) as Manifest
      const popup = m.action?.default_popup ?? m.browser_action?.default_popup, page = m.options_ui?.page ?? m.options_page ?? m.action?.default_popup ?? m.browser_action?.default_popup
      return { path: p, on, name: live?.name ?? (m.name?.startsWith('__MSG_') ? path.basename(p) : m.name ?? path.basename(p)), version: m.version ?? '', id: live?.id, problem: this.problems.get(path.resolve(p)), ...(live && popup && { popup: `chrome-extension://${live.id}/${popup.replace(/^\//, '')}` }), ...(live && page && { options: `chrome-extension://${live.id}/${page.replace(/^\//, '')}` }) }
    }))
  }
}
