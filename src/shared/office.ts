import { Fault, type Table, calculator } from './formula'
import { readZip, zipText } from './zip'

/** Files of Word, Excel and PowerPoint, and what others save in their formats. */
export const officeKind = (name: string) => /\.(docx|xlsx|pptx)$/i.exec(name)?.[1]?.toLowerCase() as 'docx' | 'xlsx' | 'pptx' | undefined

const plain = (xml: string) => xml.replace(/<[^>]*>/g, '').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const attr = (tag: string, name: string) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m && plain(m[1]!) }
const elements = (xml: string, name: string) => xml.match(new RegExp(`<${name}(?=[\\s/>])(?:[^>]*/>|[\\s\\S]*?</${name}>)`, 'g')) ?? []
const byNumber = (a: string, b: string) => Number(/\d+/.exec(a.split('/').pop()!)?.[0]) - Number(/\d+/.exec(b.split('/').pop()!)?.[0])

/** The words in such a file, for a model. */
export async function officeText(name: string, data: Uint8Array): Promise<string> {
  const files = readZip(data), kind = officeKind(name), list = (re: RegExp) => [...files.keys()].filter((f) => re.test(f)).sort(byNumber)
  if (kind === 'docx') {
    const body = (await zipText(files, 'word/document.xml')).replace(/<w:del [\s\S]*?<\/w:del>/g, '')
    const words = (p: string) => plain(p.replace(/<w:tab\/>/g, '\t').replace(/<w:br\b[^>]*\/>/g, '\n').replace(/<w:instrText[\s\S]*?<\/w:instrText>/g, ''))
    const paragraph = (p: string) => {
      const level = /<w:pStyle w:val="(?:Heading|berschrift|Titre)(\d)"/.exec(p)?.[1], t = words(p).trim()
      return t && `${level ? `${'#'.repeat(Number(level))} ` : /<w:numPr>/.test(p) || /<w:pStyle w:val="List/.test(p) ? '- ' : ''}${t}`
    }
    // Tables first, so that their paragraphs are not taken for ones of the text.
    const parts = body.split(/(<w:tbl>[\s\S]*?<\/w:tbl>)/).flatMap((part) => part.startsWith('<w:tbl>')
      ? [elements(part, 'w:tr').map((r) => `| ${elements(r, 'w:tc').map((c) => elements(c, 'w:p').map(words).join(' ').trim().replace(/\|/g, '\\|')).join(' | ')} |`).join('\n')] : elements(part, 'w:p').map(paragraph))
    return parts.filter(Boolean).join('\n\n')
  }
  if (kind === 'pptx') {
    const out: string[] = []
    for (const [i, f] of list(/^ppt\/slides\/slide\d+\.xml$/).entries()) {
      const notes = /ppt\/slides\/_rels/.test(f) ? '' : /Target="\.\.\/(notesSlides\/[^"]+)"/.exec(await zipText(files, `ppt/slides/_rels/${f.split('/').pop()}.rels`))?.[1]
      const say = (xml: string) => elements(xml, 'a:p').map((p) => plain(p.replace(/<a:br\b[^>]*\/?>/g, '\n'))).filter((t) => t.trim()).join('\n')
      const said = notes ? say(await zipText(files, `ppt/${notes}`)) : ''
      out.push(`[Slide ${i + 1}]\n${say(await zipText(files, f))}${said && !/^\d+$/.test(said) ? `\n[Notes]\n${said}` : ''}`)
    }
    return out.join('\n\n')
  }
  const book = await readBook(data)
  return book.map((s) => `[Sheet ${s.name}]\n${s.rows.map((r) => r.map((c) => (c?.formula ? `${c.text} (=${c.formula})` : c?.text ?? '').replace(/[\t\n]/g, ' ')).join('\t').trimEnd()).join('\n')}`).join('\n\n')
}

export interface Cell { text: string; formula?: string; number?: boolean; span?: { rows: number; cols: number }; covered?: boolean }
export interface Sheet { name: string; rows: (Cell | undefined)[][]; left: number }
const MAX_ROWS = 2000, MAX_COLS = 200
export const columnName = (i: number): string => (i >= 26 ? columnName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26))
const place = (ref: string) => { const m = /^([A-Z]+)(\d+)$/.exec(ref); return m ? { col: [...m[1]!].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1, row: Number(m[2]) - 1 } : undefined }

/** Values as they are stored, with dates and percentages written out. */
export async function readBook(data: Uint8Array): Promise<Sheet[]> {
  const files = readZip(data), book = await zipText(files, 'xl/workbook.xml')
  const targets = new Map(elements(await zipText(files, 'xl/_rels/workbook.xml.rels'), 'Relationship').map((r) => [attr(r, 'Id'), attr(r, 'Target')!]))
  const shared = elements(await zipText(files, 'xl/sharedStrings.xml'), 'si').map((s) => plain(elements(s.replace(/<rPh[\s\S]*?<\/rPh>/g, ''), 't').join('')))
  const styles = await zipText(files, 'xl/styles.xml'), codes = new Map(elements(styles, 'numFmt').map((f) => [Number(attr(f, 'numFmtId')), attr(f, 'formatCode') ?? '']))
  const formats = elements(elements(styles, 'cellXfs')[0] ?? '', 'xf').map((x) => Number(attr(x, 'numFmtId') ?? 0))
  const late = /<workbookPr[^>]*date1904="(?:1|true)"/.test(book) ? 1462 : 0
  const show = (raw: string, style: number): string => {
    const id = formats[style] ?? 0, code = (codes.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''), n = Number(raw)
    if (!raw || Number.isNaN(n)) return raw
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[ymdhs]/i.test(code)) {
      const at = new Date(Math.round((n + late - 25569) * 86_400_000)).toISOString(), timed = n % 1 !== 0
      return n < 1 ? at.slice(11, 19) : timed ? `${at.slice(0, 10)} ${at.slice(11, 16)}` : at.slice(0, 10)
    }
    if (id === 9 || id === 10 || code.includes('%')) return `${Number((n * 100).toFixed(id === 9 ? 0 : 2))}%`
    if (code.includes('0.00') || id === 2 || id === 4) return n.toFixed(2)
    return String(Number(n.toPrecision(12)))
  }
  const out: Sheet[] = [], raws: Table[] = [], open: { sheet: number; row: number; col: number; cell: Cell; style: number }[] = []
  for (const s of elements(book, 'sheet')) {
    const target = targets.get(attr(s, 'r:id')) ?? '', xml = await zipText(files, target.startsWith('/') ? target.slice(1) : `xl/${target}`)
    if (!xml) continue
    const rows: Sheet['rows'] = [], raw: Table = { name: attr(s, 'name') ?? '', rows: [] }
    let left = 0, at = -1
    for (const r of elements(xml, 'row')) {
      at = Number(attr(r, 'r') ?? at + 2) - 1
      if (at >= MAX_ROWS) { left++; raw.maxRow = MAX_ROWS; continue }
      const row: Sheet['rows'][number] = [], values: Table['rows'][number] = (raw.rows[at] = [])
      let col = -1
      for (const c of elements(r, 'c')) {
        col = place(attr(c, 'r') ?? '')?.col ?? col + 1
        if (col >= MAX_COLS) { raw.maxCol = MAX_COLS; break }
        const type = /\st="(\w+)"/.exec(c.slice(0, c.indexOf('>')))?.[1], value = plain(elements(c, 'v')[0] ?? ''), formula = plain(elements(c, 'f')[0] ?? '')
        const text = type === 's' ? shared[Number(value)] ?? '' : type === 'inlineStr' ? plain(elements(c, 't').join('')) : type === 'b' ? (value === '1' ? 'TRUE' : 'FALSE') : type === 'str' || type === 'e' ? value : show(value, Number(attr(c, 's') ?? 0))
        if (!text && !formula) continue
        const cell = (row[col] = { text, formula: formula || undefined, number: !type || type === 'n' || undefined } as Cell)
        // Files that no spreadsheet program has saved yet carry formulas without results.
        const none = !!formula && !value
        values[col] = { formula: formula || undefined, value: none ? undefined : type === 'b' ? value === '1' : !type || type === 'n' ? Number(value) : text }
        if (none) open.push({ sheet: raws.length, row: at, col, cell, style: Number(attr(c, 's') ?? 0) })
      }
      rows[at] = row
    }
    for (const m of elements(xml, 'mergeCell')) {
      const [a, b] = (attr(m, 'ref') ?? '').split(':').map(place)
      if (!a || !b || a.row >= MAX_ROWS) continue
      for (let y = a.row; y <= Math.min(b.row, MAX_ROWS - 1); y++) for (let x = a.col; x <= Math.min(b.col, MAX_COLS); x++) ((rows[y] ??= [])[x] ??= { text: '' }).covered = true
      const first = rows[a.row]![a.col]!
      first.covered = undefined
      first.span = { rows: b.row - a.row + 1, cols: b.col - a.col + 1 }
    }
    raws.push(raw)
    out.push({ name: attr(s, 'name') ?? '', rows: Array.from(rows, (r) => Array.from(r ?? [])), left })
  }
  if (open.length) {
    const result = calculator(raws)
    for (const { sheet, row, col, cell, style } of open) {
      const v = result(sheet, row, col)
      cell.text = v instanceof Fault ? v.code : v === undefined ? '' : typeof v === 'boolean' ? String(v).toUpperCase() : typeof v === 'number' ? show(String(v), style) : v
      cell.number = typeof v === 'number' || undefined
    }
  }
  return out
}
