import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { PageAsk, PageChange, PageMeta } from '../shared/pages'
import type { Engine } from './engine'
import { pictureOf } from './tools/document'
import { type Tool, clip } from './tools/types'

const GAP = 10 * 60_000

/** Pages and slides of the user: an index, a Markdown file for each, and its earlier states. */
export class Pages {
  private index?: Promise<PageMeta[]>
  private writing = Promise.resolve()
  private asking?: AbortController

  constructor(private dir: string, private engine: Engine, private changed: (pages: PageMeta[]) => void) {}

  private at = (id: string, ...rest: string[]) => { if (!/^[\w-]{8,40}$/.test(id)) throw new Error('There is no such page.'); return path.join(this.dir, id, ...rest) }
  list = () => (this.index ??= readFile(path.join(this.dir, 'pages.json'), 'utf8').then((t) => JSON.parse(t) as PageMeta[], () => []))
  private async meta(id: string) { const m = (await this.list()).find((p) => p.id === id); if (!m) throw new Error('There is no such page.'); return m }
  private async put(file: string, text: string) { await mkdir(path.dirname(file), { recursive: true, mode: 0o700 }); await writeFile(`${file}.new`, text, { mode: 0o600 }); await rename(`${file}.new`, file) }
  private async save() {
    const list = await this.list()
    this.writing = this.writing.catch(() => {}).then(() => this.put(path.join(this.dir, 'pages.json'), JSON.stringify(list)))
    await this.writing
    this.changed(list)
  }

  async read(id: string): Promise<{ meta: PageMeta; text: string }> { const meta = await this.meta(id); return { meta, text: await readFile(this.at(id, 'page.md'), 'utf8').catch(() => '') } }
  async create(kind: PageMeta['kind'], title: string, text: string, agent = false): Promise<PageMeta> {
    const now = Date.now(), m: PageMeta = { id: randomUUID(), title: title.trim().slice(0, 200) || 'Untitled', kind, made: now, changed: now, agent, words: words(text) }
    await this.put(this.at(m.id, 'page.md'), text);
    (await this.list()).unshift(m)
    await this.save()
    return m
  }
  /** What was there is kept, unless the same hand changed it a moment ago. */
  async write(id: string, text: string, agent = false): Promise<PageMeta> {
    const { meta, text: before } = await this.read(id)
    if (before === text) return meta
    const last = (await this.versions(id)).at(0)
    if (before.trim() && (!!meta.agent !== agent || agent || !last || Date.now() - last > GAP)) await this.put(this.at(id, 'versions', `${Date.now()}.md`), before)
    for (const old of (await this.versions(id)).slice(80)) await rm(this.at(id, 'versions', `${old}.md`), { force: true })
    await this.put(this.at(id, 'page.md'), text)
    Object.assign(meta, { changed: Date.now(), agent, words: words(text) })
    await this.save()
    return meta
  }
  async change(id: string, c: PageChange) { Object.assign(await this.meta(id), c); await this.save() }
  async remove(id: string) { const list = await this.list(), m = await this.meta(id); list.splice(list.indexOf(m), 1); await this.save(); await rm(this.at(id), { recursive: true, force: true }) }
  async versions(id: string): Promise<number[]> { return (await readdir(this.at(id, 'versions')).catch(() => [] as string[])).map((f) => Number.parseInt(f)).filter(Number.isFinite).sort((a, b) => b - a) }
  version = (id: string, at: number) => readFile(this.at(id, 'versions', `${Number(at)}.md`), 'utf8')

  /** Pictures are files next to the page, named by what is in them. */
  async addPicture(id: string, base64: string): Promise<string> {
    const data = Buffer.from(base64, 'base64'), pic = pictureOf(data)
    if (!pic || data.length > 20e6) throw new Error('Only PNG and JPEG pictures up to 20 MB fit in a page.')
    const name = `${createHash('sha256').update(data).digest('hex').slice(0, 16)}.${pic.type}`
    await this.meta(id)
    await mkdir(this.at(id), { recursive: true, mode: 0o700 })
    await writeFile(this.at(id, name), data, { mode: 0o600 })
    return name
  }
  async picture(id: string, name: string): Promise<string | undefined> {
    if (!/^[0-9a-f]{16}\.(png|jpeg)$/.test(name)) return undefined
    return readFile(this.at(id, name)).then((d) => `data:image/${name.split('.')[1]};base64,${d.toString('base64')}`, () => undefined)
  }

  /** Words of the model for a page, for the user to take or leave. */
  async ask(o: PageAsk): Promise<string> {
    this.asking?.abort()
    const mine = this.asking = new AbortController()
    const system = `You write for a ${o.kind === 'slides' ? 'slide deck in Markdown. Slides are divided by a line with only ---. Each begins with a ## heading (the first with #) and has at most six short points, or a table. Words for the speaker come last on a slide, after a line that begins with "Notes:"' : 'document in Markdown'}. Answer only with the text itself, without a word about it and without a code fence around it. Invent no facts, numbers or names: leave a gap in [brackets] where one is needed. Keep the language of the text.`
    const prompt = [`Title: ${o.title}`, o.around?.trim() && `The text around it, for context only:\n<context>\n${clip(o.around.trim(), 24_000)}\n</context>`, o.part ? `The part to change:\n<part>\n${o.part}\n</part>\n\nChange that part so: ${o.wish}\nAnswer with the changed part only.` : `Write: ${o.wish}`].filter(Boolean).join('\n\n')
    const text = await this.engine.ask(undefined, system, prompt, { signal: mine.signal })
    return text.replace(/^```(?:markdown|md)?\n([\s\S]*?)\n```$/, '$1').trim()
  }
  stopAsking() { this.asking?.abort() }

  tool(): Tool {
    const s = (description: string) => ({ type: 'string', description })
    return {
      name: 'pages',
      description: 'The user\'s own pages and slide decks in this app, in Markdown; not files of the project. "list" (with "text" to search), "read", "create" (title, text, kind), "write" (replaces all), "edit" (replaces "old" with "text"), "append". Use it when the user speaks of their pages or slides, or asks for something to keep there. Earlier states are kept.',
      parameters: { type: 'object', required: ['action'], properties: { action: { type: 'string', enum: ['list', 'read', 'create', 'write', 'edit', 'append'] }, page: s('ID, or the exact title'), title: s('For create'), kind: { type: 'string', enum: ['page', 'slides'], description: 'For create. Slides are divided by lines of ---, with "Notes:" before words for the speaker' }, text: s('Markdown'), old: s('For edit: text that occurs once') } },
      run: async (args) => {
        const o = args as Record<string, string | undefined>, list = await this.list()
        if (o.action === 'list') {
          const q = o.text?.toLowerCase(), hits: PageMeta[] = []
          for (const p of list) if (!q || p.title.toLowerCase().includes(q) || (await this.read(p.id)).text.toLowerCase().includes(q)) hits.push(p)
          return { text: hits.slice(0, 100).map((p) => `${p.id.slice(0, 8)} ${p.title} (${p.kind}, ${p.words} words, changed ${new Date(p.changed).toLocaleString()})`).join('\n') || 'None.' }
        }
        if (o.action === 'create') { if (typeof o.title !== 'string' || typeof o.text !== 'string') throw new Error('Give "title" and "text".'); const m = await this.create(o.kind === 'slides' ? 'slides' : 'page', o.title, o.text, true); return { text: `Made "${m.title}", ID ${m.id.slice(0, 8)}. The user finds it under Pages.` } }
        const found = list.filter((p) => p.title === o.page || (o.page && o.page.length >= 6 && p.id.startsWith(o.page)))
        if (found.length !== 1) throw new Error(found.length ? 'Several pages have that title. Use the ID.' : 'There is no such page. Use "list".')
        const id = found[0]!.id, { text } = await this.read(id)
        if (o.action === 'read') return { text: text || '(empty)' }
        if (typeof o.text !== 'string') throw new Error('Give "text".')
        if (o.action === 'edit') { if (!o.old) throw new Error('Give "old".'); const n = text.split(o.old).length - 1; if (n !== 1) throw new Error(n ? `"old" occurs ${n} times. Give more of it.` : '"old" is not in the page. Read it again.'); await this.write(id, text.replace(o.old, () => o.text!), true) }
        else if (o.action === 'append') await this.write(id, `${text.trimEnd()}\n\n${o.text}\n`, true)
        else if (o.action === 'write') await this.write(id, o.text, true)
        else throw new Error('Unknown action')
        return { text: 'Saved.' }
      },
    }
  }
}
const words = (t: string) => t.match(/[\p{L}\p{N}]+/gu)?.length ?? 0
