import { type Token, type Tokens, marked } from 'marked'
import { Fault, type Raw, calculator } from './formula'
import { writeZip } from './zip'

// Word, PowerPoint and Excel files from Markdown and tables, with nothing but the parts that those programs need.

export interface Picture { data: Uint8Array; type: 'png' | 'jpeg'; width: number; height: number }
/** Finds a picture named in the text. */
export type Pictures = (name: string) => Promise<Picture | undefined>
export interface Sheet { name?: string; rows: unknown[][]; header?: boolean }

const x = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PKG = 'http://schemas.openxmlformats.org/package/2006'
const rels = (list: [string, string, string, boolean?][]) => `${HEAD}<Relationships xmlns="${PKG}/relationships">${list.map(([id, type, target, out]) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${x(target)}"${out ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`
const types = (parts: [string, string][]) => `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>${parts.map(([p, t]) => `<Override PartName="${p}" ContentType="application/vnd.openxmlformats-officedocument.${t}+xml"/>`).join('')}</Types>`
const web = (href: string) => /^(https?|mailto):/i.test(href)
const plain = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

interface Look { b?: boolean; i?: boolean; s?: boolean; code?: boolean; href?: string }
type Piece = { text: string; look: Look } | { picture: string; alt: string } | { br: true }
/** Text with its looks, as one flat list. */
function pieces(tokens: Token[] = [], look: Look = {}): Piece[] {
  return tokens.flatMap((t): Piece[] => {
    switch (t.type) {
      case 'strong': return pieces((t as Tokens.Strong).tokens, { ...look, b: true })
      case 'em': return pieces((t as Tokens.Em).tokens, { ...look, i: true })
      case 'del': return pieces((t as Tokens.Del).tokens, { ...look, s: true })
      case 'link': return pieces((t as Tokens.Link).tokens, { ...look, href: (t as Tokens.Link).href })
      case 'codespan': return [{ text: plain((t as Tokens.Codespan).text), look: { ...look, code: true } }]
      case 'image': return [{ picture: (t as Tokens.Image).href, alt: (t as Tokens.Image).text }]
      case 'br': return [{ br: true }]
      case 'checkbox': return [{ text: (t as { checked?: boolean }).checked ? '☑ ' : '☐ ', look }]
      case 'html': return /^<br/i.test(t.raw) ? [{ br: true }] : []
    }
    const inner = (t as { tokens?: Token[] }).tokens
    return inner ? pieces(inner, look) : [{ text: plain(((t as { text?: string }).text ?? t.raw).replace(/\n/g, ' ')), look }]
  })
}
const fit = (p: Picture, w: number, h: number) => { const k = Math.min(1, w / (p.width * 9525), h / (p.height * 9525)); return [Math.round(p.width * 9525 * k), Math.round(p.height * 9525 * k)] as const }
const graphic = (id: number, rid: string, alt: string, cx: number, cy: number) => `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}" descr="${x(alt)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`

export async function makeDocx(markdown: string, title: string, find: Pictures): Promise<Uint8Array> {
  const links: [string, string, string, boolean?][] = [['s', 'styles', 'styles.xml'], ['n', 'numbering', 'numbering.xml']], media: [string, Uint8Array][] = []
  let n = 0, lists = 1
  const starts: number[] = []
  const run = async (list: Piece[]): Promise<string> => {
    let out = ''
    for (const p of list) {
      if ('br' in p) { out += '<w:r><w:br/></w:r>'; continue }
      if ('picture' in p) {
        const pic = await find(p.picture)
        if (!pic) { out += `<w:r><w:t xml:space="preserve">[${x(p.alt || p.picture)}]</w:t></w:r>`; continue }
        const id = ++n, [cx, cy] = fit(pic, 5_900_000, 7_000_000)
        media.push([`word/media/p${id}.${pic.type}`, pic.data]); links.push([`p${id}`, 'image', `media/p${id}.${pic.type}`])
        out += `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${x(p.alt)}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">${graphic(id, `p${id}`, p.alt, cx, cy)}</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
        continue
      }
      const { b, i, s, code, href } = p.look, link = href && web(href)
      const props = `${link ? '<w:rStyle w:val="Hyperlink"/>' : code ? '<w:rStyle w:val="Code"/>' : ''}${b ? '<w:b/>' : ''}${i ? '<w:i/>' : ''}${s ? '<w:strike/>' : ''}`
      const r = `<w:r>${props && `<w:rPr>${props}</w:rPr>`}<w:t xml:space="preserve">${x(p.text)}</w:t></w:r>`
      if (link) { const id = `h${++n}`; links.push([id, 'hyperlink', href, true]); out += `<w:hyperlink r:id="${id}">${r}</w:hyperlink>` } else out += r
    }
    return out
  }
  const para = async (list: Piece[], props = '') => `<w:p>${props && `<w:pPr>${props}</w:pPr>`}${await run(list)}</w:p>`
  const style = (s: string) => `<w:pStyle w:val="${s}"/>`
  const blocks = async (tokens: Token[], props = ''): Promise<string> => {
    let out = ''
    for (const t of tokens) switch (t.type) {
      case 'heading': out += await para(pieces((t as Tokens.Heading).tokens), style(`Heading${Math.min(4, (t as Tokens.Heading).depth)}`)); break
      case 'code': out += (t as Tokens.Code).text.split('\n').map((l) => `<w:p><w:pPr>${style('CodeBlock')}</w:pPr><w:r><w:t xml:space="preserve">${x(l)}</w:t></w:r></w:p>`).join(''); break
      case 'blockquote': out += await blocks((t as Tokens.Blockquote).tokens, style('Quote')); break
      case 'hr': out += /page/i.test(t.raw) ? '' : '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BBBBBB"/></w:pBdr></w:pPr></w:p>'; break
      case 'list': out += await list(t as Tokens.List, 0); break
      case 'table': {
        const { header, rows, align } = t as Tokens.Table
        const row = async (cells: Tokens.TableCell[], head: boolean) => `<w:tr>${head ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${(await Promise.all(cells.map(async (c, i) => `<w:tc><w:tcPr><w:tcW w:w="${Math.floor(9300 / header.length)}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF1F5"/>' : ''}</w:tcPr>${await para(pieces(c.tokens, head ? { b: true } : {}), `<w:spacing w:before="40" w:after="40"/>${align[i] ? `<w:jc w:val="${align[i]}"/>` : ''}`)}</w:tc>`))).join('')}</w:tr>`
        let body = await row(header, true)
        for (const r of rows) body += await row(r, false)
        out += `<w:tbl><w:tblPr><w:tblStyle w:val="Grid"/><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid>${header.map(() => `<w:gridCol w:w="${Math.floor(9300 / header.length)}"/>`).join('')}</w:tblGrid>${body}</w:tbl><w:p/>`
        break
      }
      case 'space': case 'def': break
      case 'html': if (/page-?break/i.test(t.raw)) out += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'; break
      default: { const p = pieces((t as { tokens?: Token[] }).tokens ?? [t]); if (p.length) out += await para(p, props) }
    }
    return out
  }
  const list = async (l: Tokens.List, depth: number): Promise<string> => {
    // Every numbered list counts from its own start.
    let num = 1
    if (l.ordered) { num = ++lists; starts.push(Number(l.start) || 1) }
    let out = ''
    for (const item of l.items) {
      let first = true
      for (const t of item.tokens) {
        if (t.type === 'list') out += await list(t as Tokens.List, depth + 1)
        else if (t.type !== 'space') { out += t.type === 'text' || t.type === 'paragraph' || t.type === 'checkbox' ? await para(pieces((t as { tokens?: Token[] }).tokens ?? [t]), first ? `<w:numPr><w:ilvl w:val="${Math.min(depth, 5)}"/><w:numId w:val="${num}"/></w:numPr><w:spacing w:after="60"/>` : `<w:ind w:left="${720 + depth * 360}"/>`) : await blocks([t]); first = false }
      }
    }
    return out
  }
  const body = await blocks(marked.lexer(markdown))
  const level = (ordered: boolean) => Array.from({ length: 6 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${ordered ? ['decimal', 'lowerLetter', 'lowerRoman'][i % 3] : 'bullet'}"/><w:lvlText w:val="${ordered ? `%${i + 1}.` : '•◦▪'[i % 3]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + i * 360}" w:hanging="360"/></w:pPr></w:lvl>`).join('')
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
  const pstyle = (id: string, name: string, p: string, r: string) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>${p}</w:pPr><w:rPr>${r}</w:rPr></w:style>`
  const heading = (i: number, size: number) => pstyle(`Heading${i}`, `heading ${i}`, `<w:keepNext/><w:spacing w:before="${360 - i * 40}" w:after="100"/><w:outlineLvl w:val="${i - 1}"/>`, `<w:b/><w:color w:val="1F2A44"/><w:sz w:val="${size}"/>`)
  return writeZip([
    ['[Content_Types].xml', types([['/word/document.xml', 'wordprocessingml.document.main'], ['/word/styles.xml', 'wordprocessingml.styles'], ['/word/numbering.xml', 'wordprocessingml.numbering']])],
    ['_rels/.rels', rels([['d', 'officeDocument', 'word/document.xml']]).replace('</Relationships>', `<Relationship Id="c" Type="${PKG}/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`)],
    ['docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="${PKG}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${x(title)}</dc:title></cp:coreProperties>`],
    ['word/document.xml', `${HEAD}<w:document ${W} xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1300" w:bottom="1300" w:left="1300" w:header="700" w:footer="700" w:gutter="0"/></w:sectPr></w:body></w:document>`],
    ['word/_rels/document.xml.rels', rels(links)],
    ['word/numbering.xml', `${HEAD}<w:numbering ${W}><w:abstractNum w:abstractNumId="0">${level(false)}</w:abstractNum><w:abstractNum w:abstractNumId="1">${level(true)}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${starts.map((s, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/>${Array.from({ length: 6 }, (_, l) => `<w:lvlOverride w:ilvl="${l}"><w:startOverride w:val="${s}"/></w:lvlOverride>`).join('')}</w:num>`).join('')}</w:numbering>`],
    ['word/styles.xml', `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading(1, 36)}${heading(2, 28)}${heading(3, 24)}${heading(4, 22)}${pstyle('Quote', 'Quote', '<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="C5CBD6"/></w:pBdr><w:ind w:left="360"/>', '<w:i/><w:color w:val="555555"/>')}${pstyle('CodeBlock', 'Code Block', '<w:shd w:val="clear" w:color="auto" w:fill="F4F5F7"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/>', '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/>')}<w:style w:type="character" w:styleId="Code"><w:name w:val="Code"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/></w:rPr></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1F5FC4"/><w:u w:val="single"/></w:rPr></w:style><w:style w:type="table" w:styleId="Grid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="C5CBD6"/>`).join('')}</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`],
    ...media,
  ])
}

const DAY = /^(\d{4})-(\d\d)-(\d\d)$/, PERCENT = /^-?\d+(\.\d+)?%$/
const serial = (t: string) => { const d = DAY.exec(t); return d && Number(d[1]) >= 1901 ? Math.round(Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3])) / 864e5) + 25569 : undefined }
const share = (t: string) => (PERCENT.test(t) ? Number((Number(t.slice(0, -1)) / 100).toPrecision(12)) : undefined)
/** What a cell holds for formulas that point at it. */
const rawOf = (v: unknown): Raw | undefined => (v === null || v === undefined || v === '' ? undefined : typeof v === 'number' || typeof v === 'boolean' ? { value: v } : /^=\S/.test(String(v)) ? { formula: String(v).slice(1) } : { value: serial(String(v)) ?? share(String(v)) ?? String(v) })
const column = (n: number): string => (n >= 26 ? column(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26))
export async function makeXlsx(sheets: Sheet[]): Promise<Uint8Array> {
  if (!sheets.length || sheets.some((s) => !Array.isArray(s.rows))) throw new Error('Give sheets, each with rows.')
  const used = new Set<string>(), names = sheets.map((s, i) => { const base = String(s.name || `Sheet${i + 1}`).replace(/[[\]:*?/\\]/g, ' ').slice(0, 28).trim() || `Sheet${i + 1}`; let n = base, k = 2; while (used.has(n.toLowerCase())) n = `${base} ${k++}`; used.add(n.toLowerCase()); return n })
  // Results go along, for viewers that show files without working them out.
  const result = calculator(sheets.map((s, i) => ({ name: names[i]!, rows: s.rows.map((r) => (Array.isArray(r) ? r : [r]).map(rawOf)) })))
  const cell = (v: unknown, ref: string, head: boolean, at: [number, number, number]) => {
    const s = head ? ' s="1"' : ''
    if (v === null || v === undefined || v === '') return head ? `<c r="${ref}"${s}/>` : ''
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`
    if (typeof v === 'boolean') return `<c r="${ref}" t="b"${s}><v>${v ? 1 : 0}</v></c>`
    const t = String(v), day = serial(t), percent = share(t)
    if (/^=\S/.test(t)) {
      const r = result(...at), [type, value] = r instanceof Fault ? [' t="e"', r.code] : typeof r === 'string' ? [' t="str"', r] : typeof r === 'boolean' ? [' t="b"', r ? 1 : 0] : ['', r]
      return `<c r="${ref}"${type}${s}><f>${x(t.slice(1))}</f>${value === undefined ? '' : `<v>${x(value)}</v>`}</c>`
    }
    if (day !== undefined) return `<c r="${ref}" s="2"><v>${day}</v></c>`
    if (percent !== undefined) return `<c r="${ref}" s="3"><v>${percent}</v></c>`
    return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${x(t.slice(0, 32_000))}</t></is></c>`
  }
  const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const page = (s: Sheet, at: number) => {
    const head = s.header !== false && s.rows.length > 1, wide = Math.max(1, ...s.rows.map((r) => (Array.isArray(r) ? r.length : 1)))
    const width = (c: number) => Math.min(60, Math.max(9, ...s.rows.slice(0, 500).map((r) => { const v = Array.isArray(r) ? r[c] : r; return String(v ?? '').startsWith('=') ? 12 : String(v ?? '').length + 2 })))
    return `${HEAD}<worksheet xmlns="${M}"><sheetViews><sheetView workbookViewId="0">${head ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews><cols>${Array.from({ length: wide }, (_, c) => `<col min="${c + 1}" max="${c + 1}" width="${width(c)}" customWidth="1"/>`).join('')}</cols><sheetData>${s.rows.map((r, i) => `<row r="${i + 1}">${(Array.isArray(r) ? r : [r]).map((v, c) => cell(v, `${column(c)}${i + 1}`, head && i === 0, [at, i, c])).join('')}</row>`).join('')}</sheetData>${head ? `<autoFilter ref="A1:${column(wide - 1)}${s.rows.length}"/>` : ''}</worksheet>`
  }
  return writeZip([
    ['[Content_Types].xml', types([['/xl/workbook.xml', 'spreadsheetml.sheet.main'], ['/xl/styles.xml', 'spreadsheetml.styles'], ...sheets.map((_, i): [string, string] => [`/xl/worksheets/sheet${i + 1}.xml`, 'spreadsheetml.worksheet'])])],
    ['_rels/.rels', rels([['w', 'officeDocument', 'xl/workbook.xml']])],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${M}" xmlns:r="${R}"><sheets>${names.map((n, i) => `<sheet name="${x(n)}" sheetId="${i + 1}" r:id="s${i + 1}"/>`).join('')}</sheets><calcPr calcId="0" fullCalcOnLoad="1"/></workbook>`],
    ['xl/_rels/workbook.xml.rels', rels([...sheets.map((_, i): [string, string, string] => [`s${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]), ['st', 'styles', 'styles.xml']])],
    ['xl/styles.xml', `${HEAD}<styleSheet xmlns="${M}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F5"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf xfId="0"/><xf fontId="1" fillId="2" applyFont="1" applyFill="1" xfId="0"/><xf numFmtId="14" applyNumberFormat="1" xfId="0"/><xf numFmtId="10" applyNumberFormat="1" xfId="0"/></cellXfs></styleSheet>`],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, page(s, i)]),
  ])
}

const SW = 12_192_000, SH = 6_858_000, EDGE = 700_000
/** Slides begin at every heading of the first or second level, and at every line of dashes. */
export async function makePptx(markdown: string, title: string, find: Pictures, accent = '2F5FD0', /** Only lines of dashes divide. */ strict = false): Promise<Uint8Array> {
  const color = /^#?([0-9a-f]{6})$/i.exec(accent)?.[1]!.toUpperCase() ?? '2F5FD0'
  const slides: { title?: Piece[]; big: boolean; body: Token[] }[] = []
  for (const t of marked.lexer(markdown)) {
    if (t.type === 'space') continue
    if (t.type === 'hr') { slides.push({ big: false, body: [] }); continue }
    if (t.type === 'heading' && (t as Tokens.Heading).depth <= 2) {
      const last = slides.at(-1), h = t as Tokens.Heading
      if (strict && last && (last.title || last.body.length)) { last.body.push(t); continue }
      if (last && !last.title && !last.body.length) Object.assign(last, { title: pieces(h.tokens), big: h.depth === 1 })
      else slides.push({ title: pieces(h.tokens), big: h.depth === 1, body: [] })
    } else { if (!slides.length) slides.push({ big: false, body: [] }); slides.at(-1)!.body.push(t) }
  }
  const all = slides.filter((s) => s.title || s.body.length)
  if (!all.length) throw new Error('There is nothing to put on slides.')
  const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`
  const media: [string, Uint8Array][] = [], pages: string[] = [], links: string[] = [], said: string[] = []
  let n = 0
  const run = (p: Piece, size: number, extra: string, own: [string, string, string, boolean?][]) => {
    if ('br' in p) return '<a:br/>'
    if ('picture' in p) return ''
    const { b, i, s, code, href } = p.look
    let link = ''
    if (href && web(href)) { const id = `h${++n}`; own.push([id, 'hyperlink', href, true]); link = `<a:hlinkClick r:id="${id}"/>` }
    return `<a:r><a:rPr lang="en-US" sz="${size}"${b ? ' b="1"' : ''}${i ? ' i="1"' : ''}${s ? ' strike="sngStrike"' : ''}>${extra}${code ? '<a:latin typeface="Consolas"/>' : ''}${link}</a:rPr><a:t>${x(p.text)}</a:t></a:r>`
  }
  for (const [index, s] of all.entries()) {
    // What the speaker says comes last, after "Notes:".
    const from = s.body.findIndex((t) => t.type === 'paragraph' && /^notes?:/i.test(t.raw))
    said.push(from < 0 ? '' : s.body.splice(from).map((t) => t.raw).join('').replace(/^notes?:\s*/i, '').trim())
    const own: [string, string, string, boolean?][] = [['l', 'slideLayout', '../slideLayouts/slideLayout1.xml']]
    if (said.at(-1)) own.push(['n', 'notesSlide', `../notesSlides/notesSlide${index + 1}.xml`])
    const cover = s.big && (index === 0 || !s.body.some((t) => t.type !== 'paragraph')) && !JSON.stringify(s.body).includes('"type":"image"')
    const found: { pic: Picture; alt: string }[] = [], lines: { list: Piece[]; bullet?: string; depth: number; kind?: 'code' | 'quote' | 'head' }[] = [], tables: Tokens.Table[] = []
    const walk = async (tokens: Token[], depth: number) => {
      for (const t of tokens) {
        if (t.type === 'space' || t.type === 'html') continue
        if (t.type === 'table') tables.push(t as Tokens.Table)
        else if (t.type === 'code') for (const l of (t as Tokens.Code).text.split('\n')) lines.push({ list: [{ text: l, look: { code: true } }], depth, kind: 'code' })
        else if (t.type === 'blockquote') { const from = lines.length; await walk((t as Tokens.Blockquote).tokens, depth); for (const l of lines.slice(from)) l.kind = 'quote' }
        else if (t.type === 'list') for (const [i, item] of (t as Tokens.List).items.entries()) {
          const rest = item.tokens.filter((x) => x.type !== 'list')
          lines.push({ list: rest.flatMap((r) => pieces((r as { tokens?: Token[] }).tokens ?? [r])), bullet: (t as Tokens.List).ordered ? String((Number((t as Tokens.List).start) || 1) + i) : '•', depth })
          await walk(item.tokens.filter((x) => x.type === 'list'), depth + 1)
        } else {
          const list = pieces((t as { tokens?: Token[] }).tokens ?? [t])
          for (const p of list) if ('picture' in p) { const pic = await find(p.picture); if (pic) found.push({ pic, alt: p.alt }) }
          const words = list.filter((p) => !('picture' in p))
          if (words.some((p) => 'text' in p && p.text.trim())) lines.push({ list: words, depth, kind: t.type === 'heading' ? 'head' : undefined })
        }
      }
    }
    await walk(s.body, 0)
    let shapes = ''
    const box = (name: string, id: number, [bx, by, w, h]: number[], paras: string, anchor: string, holder = '') => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${holder}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${bx}" y="${by}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`
    const fill = (c: string) => `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`
    if (s.title) shapes += box('Title', 2, cover ? [EDGE, 2_000_000, SW - 2 * EDGE, 1_500_000] : [EDGE, 450_000, SW - 2 * EDGE, 850_000], `<a:p>${s.title.map((p) => run({ ...p, ...('text' in p && { look: { ...p.look, b: true } }) }, cover ? 4800 : 3200, fill('1B2233'), own)).join('')}</a:p>`, cover ? 'b' : 'ctr', '<p:ph type="title"/>')
    shapes += `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Accent"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${cover ? EDGE : 0}" y="${cover ? 3_650_000 : 0}"/><a:ext cx="${cover ? 1_100_000 : 110_000}" cy="${cover ? 60_000 : SH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill(color)}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`
    const top = cover ? 3_900_000 : s.title ? 1_500_000 : 700_000, height = SH - top - 550_000, beside = lines.length > 0 && found.length + tables.length > 0 && !cover
    const half = (SW - 2 * EDGE - 400_000) / 2
    // Fewer words get larger letters.
    const chars = lines.reduce((k, l) => k + Math.max(beside ? 34 : 70, l.list.reduce((m, p) => m + ('text' in p ? p.text.length : 0), 0)), 0) / (beside ? 34 : 70), size = cover ? 2200 : chars > 16 ? 1300 : chars > 11 ? 1600 : chars > 7 ? 1900 : 2200
    if (lines.length) shapes += box('Text', 4, [EDGE, top, beside ? half : SW - 2 * EDGE, height], lines.map((l) => `<a:p><a:pPr${l.bullet ? ` marL="${342_900 * (l.depth + 1)}" indent="-342900"` : ''}><a:spcAft><a:spcPts val="${l.kind === 'code' ? 0 : Math.round(size / 2.6)}"/></a:spcAft>${l.bullet ? `<a:buClr><a:srgbClr val="${color}"/></a:buClr>${l.bullet === '•' ? '<a:buFont typeface="Arial"/><a:buChar char="•"/>' : `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"${l.bullet === '1' ? '' : ''}/>`}` : '<a:buNone/>'}</a:pPr>${l.list.map((p) => run(l.kind === 'head' && 'text' in p ? { ...p, look: { ...p.look, b: true } } : l.kind === 'quote' && 'text' in p ? { ...p, look: { ...p.look, i: true } } : p, l.kind === 'code' ? Math.min(size, 1400) : l.depth ? size - 200 : size, fill(cover || l.kind === 'quote' ? '5B6475' : '2B3245'), own)).join('')}</a:p>`).join(''), 't')
    const areas = found.length + tables.length, left = beside ? EDGE + half + 400_000 : EDGE, wide = beside ? half : SW - 2 * EDGE, each = (height - (areas - 1) * 200_000) / Math.max(1, areas)
    let y = top, id = 10
    for (const { pic, alt } of found) {
      const k = ++n, scale = Math.min(wide / pic.width, each / pic.height), cx = Math.round(pic.width * scale), cy = Math.round(pic.height * scale)
      media.push([`ppt/media/p${k}.${pic.type}`, pic.data]); own.push([`p${k}`, 'image', `../media/p${k}.${pic.type}`])
      shapes += `<p:pic><p:nvPicPr><p:cNvPr id="${++id}" name="Picture ${k}" descr="${x(alt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="p${k}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${Math.round(left + (wide - cx) / 2)}" y="${Math.round(y)}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
      y += each + 200_000
    }
    for (const t of tables) {
      const rows = [t.header, ...t.rows], w = Math.floor(wide / t.header.length), h = Math.min(460_000, Math.floor(each / rows.length)), sz = h < 330_000 ? 1100 : 1500
      shapes += `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${++id}" name="Table ${id}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${left}" y="${Math.round(y)}"/><a:ext cx="${w * t.header.length}" cy="${h * rows.length}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${t.header.map(() => `<a:gridCol w="${w}"/>`).join('')}</a:tblGrid>${rows.map((r, i) => `<a:tr h="${h}">${r.map((c, j) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr${t.align[j] ? ` algn="${{ left: 'l', right: 'r', center: 'ctr' }[t.align[j]!]}"` : ''}/>${pieces(c.tokens, i ? {} : { b: true }).map((p) => run(p, sz, fill(i ? '2B3245' : 'FFFFFF'), own)).join('')}</a:p></a:txBody><a:tcPr anchor="ctr">${fill(i ? (i % 2 ? 'FFFFFF' : 'F1F4F9') : color)}</a:tcPr></a:tc>`).join('')}</a:tr>`).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
      y += each + 200_000
    }
    if (!cover) shapes += box('Number', 5, [SW - EDGE - 900_000, SH - 430_000, 900_000, 250_000], `<a:p><a:pPr algn="r"/>${run({ text: String(index + 1), look: {} }, 1100, fill('8A93A5'), own)}</a:p>`, 'ctr')
    pages.push(`${HEAD}<p:sld ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`)
    links.push(rels(own))
  }
  const empty = '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>'
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', line = `<a:ln w="9525">${solid}</a:ln>`, none = '<a:effectStyle><a:effectLst/></a:effectStyle>'
  const scheme = Object.entries({ dk1: '1B2233', lt1: 'FFFFFF', dk2: '2B3245', lt2: 'F1F4F9', accent1: color, accent2: 'E07A3F', accent3: '3E9C6B', accent4: '9A5BC4', accent5: 'C9A227', accent6: '4AA3B5', hlink: '1F5FC4', folHlink: '6B4FA0' }).map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join('')
  const noted = said.some(Boolean)
  const font = '<a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/>'
  const theme = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="zeroth"><a:themeElements><a:clrScheme name="zeroth">${scheme}</a:clrScheme><a:fontScheme name="zeroth"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="zeroth"><a:fillStyleLst>${solid.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${none.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${solid.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`
  const map = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
  const part = (id: number, name: string, holder: string, [bx, by, w, h]: number[], text = '') => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"${text ? '' : ' noRot="1" noChangeAspect="1"'}/></p:cNvSpPr><p:nvPr>${holder}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${bx}" y="${by}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${text && `<p:txBody><a:bodyPr/><a:lstStyle/>${text}</p:txBody>`}</p:sp>`
  const sheet = (text: string) => empty.replace('<p:grpSpPr/>', `<p:grpSpPr/>${part(2, 'Slide', '<p:ph type="sldImg"/>', [685_800, 1_143_000, 5_486_400, 3_086_100])}${part(3, 'Notes', '<p:ph type="body" idx="1"/>', [685_800, 4_400_550, 5_486_400, 3_600_450], text)}`)
  const notes: [string, string][] = [
    ['ppt/theme/theme2.xml', theme],
    ['ppt/notesMasters/notesMaster1.xml', `${HEAD}<p:notesMaster ${NS}>${sheet('<a:p><a:endParaRPr lang="en-US"/></a:p>')}${map}</p:notesMaster>`],
    ['ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([['t', 'theme', '../theme/theme2.xml']])],
    ...said.flatMap((t, i): [string, string][] => (t ? [
      [`ppt/notesSlides/notesSlide${i + 1}.xml`, `${HEAD}<p:notes ${NS}>${sheet(t.split('\n').map((l) => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${x(l)}</a:t></a:r></a:p>`).join(''))}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`],
      [`ppt/notesSlides/_rels/notesSlide${i + 1}.xml.rels`, rels([['m', 'notesMaster', '../notesMasters/notesMaster1.xml'], ['s', 'slide', `../slides/slide${i + 1}.xml`]])],
    ] : [])),
  ]
  return writeZip([
    ['[Content_Types].xml', types([...(noted ? [['/ppt/notesMasters/notesMaster1.xml', 'presentationml.notesMaster'], ['/ppt/theme/theme2.xml', 'theme'], ...said.flatMap((t, i) => (t ? [[`/ppt/notesSlides/notesSlide${i + 1}.xml`, 'presentationml.notesSlide']] : []))] as [string, string][] : []), ['/ppt/presentation.xml', 'presentationml.presentation.main'], ['/ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster'], ['/ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout'], ['/ppt/theme/theme1.xml', 'theme'], ...pages.map((_, i): [string, string] => [`/ppt/slides/slide${i + 1}.xml`, 'presentationml.slide'])])],
    ['_rels/.rels', rels([['p', 'officeDocument', 'ppt/presentation.xml']]).replace('</Relationships>', `<Relationship Id="c" Type="${PKG}/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`)],
    ['docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="${PKG}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${x(title)}</dc:title></cp:coreProperties>`],
    ['ppt/presentation.xml', `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="m"/></p:sldMasterIdLst>${noted ? '<p:notesMasterIdLst><p:notesMasterId r:id="n"/></p:notesMasterIdLst>' : ''}<p:sldIdLst>${pages.map((_, i) => `<p:sldId id="${256 + i}" r:id="s${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${SW}" cy="${SH}"/><p:notesSz cx="${SH}" cy="${SW}"/></p:presentation>`],
    ['ppt/_rels/presentation.xml.rels', rels([['m', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['t', 'theme', 'theme/theme1.xml'], ...(noted ? [['n', 'notesMaster', 'notesMasters/notesMaster1.xml'] as [string, string, string]] : []), ...pages.map((_, i): [string, string, string] => [`s${i + 1}`, 'slide', `slides/slide${i + 1}.xml`])])],
    ['ppt/slideMasters/slideMaster1.xml', `${HEAD}<p:sldMaster ${NS}>${empty.replace('<p:cSld>', '<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>')}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="l"/></p:sldLayoutIdLst></p:sldMaster>`],
    ['ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['l', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['t', 'theme', '../theme/theme1.xml']])],
    ['ppt/slideLayouts/slideLayout1.xml', `${HEAD}<p:sldLayout ${NS} type="blank">${empty.replace('<p:cSld>', '<p:cSld name="Blank">')}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`],
    ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['m', 'slideMaster', '../slideMasters/slideMaster1.xml']])],
    ['ppt/theme/theme1.xml', theme],
    ...(noted ? notes : []),
    ...pages.flatMap((p, i): [string, string][] => [[`ppt/slides/slide${i + 1}.xml`, p], [`ppt/slides/_rels/slide${i + 1}.xml.rels`, links[i]!]]),
    ...media,
  ])
}
