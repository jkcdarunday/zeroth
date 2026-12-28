import { readZip, zipText } from '../../shared/zip'

// Word and PowerPoint files as pages: not every detail, but text, pictures, tables and where things are.

const parse = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml')
const kids = (e: Element | null | undefined, name?: string) => [...(e?.children ?? [])].filter((c) => !name || c.localName === name)
const kid = (e: Element | null | undefined, ...names: string[]): Element | undefined => names.reduce<Element | undefined>((x, n) => kids(x, n)[0], e ?? undefined)
const all = (e: Element | Document | undefined, name: string) => [...(e?.getElementsByTagNameNS('*', name) ?? [])]
const val = (e: Element | undefined, name = 'val') => e && [...e.attributes].find((a) => a.localName === name)?.value
const on = (e: Element | undefined) => !!e && !['0', 'false', 'none'].includes(val(e) ?? '1')
const el = (name: string, style?: Partial<CSSStyleDeclaration>, ...inside: (Node | string)[]) => { const e = document.createElement(name); Object.assign(e.style, style); e.append(...inside); return e }
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp' }

type Files = ReturnType<typeof readZip>
/** What a part refers to by ID, with paths from the root of the archive. */
async function relations(files: Files, part: string) {
  const cut = part.lastIndexOf('/'), dir = part.slice(0, cut)
  const doc = parse(await zipText(files, `${dir}/_rels/${part.slice(cut + 1)}.rels`) || '<x/>')
  return new Map(all(doc, 'Relationship').map((r) => {
    const target = r.getAttribute('Target') ?? ''
    return [r.getAttribute('Id')!, { type: r.getAttribute('Type')?.split('/').pop() ?? '', target: r.getAttribute('TargetMode') === 'External' ? target : target.startsWith('/') ? target.slice(1) : new URL(target, `http://x/${dir}/`).pathname.slice(1) }]
  }))
}
async function picture(files: Files, name: string | undefined): Promise<HTMLImageElement | undefined> {
  const type = TYPES[name?.split('.').pop()?.toLowerCase() ?? ''], data = name && type && (await files.get(name)?.())
  if (!data) return undefined
  const img = document.createElement('img')
  img.src = `data:${type};base64,${btoa(Array.from({ length: Math.ceil(data.length / 8192) }, (_, i) => String.fromCharCode(...data.subarray(i * 8192, (i + 1) * 8192))).join(''))}`
  return img
}

export async function docxPage(data: Uint8Array): Promise<HTMLElement> {
  const files = readZip(data), rels = await relations(files, 'word/document.xml'), body = all(parse(await zipText(files, 'word/document.xml')), 'body')[0]
  const styles = new Map(all(parse(await zipText(files, 'word/styles.xml') || '<x/>'), 'style').map((s) => [val(s, 'styleId')!, s]))
  const numbering = parse(await zipText(files, 'word/numbering.xml') || '<x/>'), abstract = new Map(all(numbering, 'abstractNum').map((a) => [val(a, 'abstractNumId'), a]))
  const formats = new Map(all(numbering, 'num').map((n) => [val(n, 'numId'), abstract.get(val(kid(n, 'abstractNumId')))]))
  const levels = (num: string | undefined, level: number) => val(kid(kids(formats.get(num), 'lvl')[level], 'numFmt'))
  /** A property of the paragraph or of the styles it is based on. */
  const styled = (id: string | undefined, get: (s: Element) => Element | undefined): Element | undefined => { for (let s = styles.get(id ?? ''), n = 0; s && n < 10; s = styles.get(val(kid(s, 'basedOn')) ?? ''), n++) { const hit = get(s); if (hit) return hit } }

  const run = async (r: Element, base?: string): Promise<Node[]> => {
    const p = kid(r, 'rPr'), has = (n: string) => on(kid(p, n) ?? styled(val(kid(p, 'rStyle')), (s) => kid(s, 'rPr', n)) ?? styled(base, (s) => kid(s, 'rPr', n)))
    const out = el('span'), color = val(kid(p, 'color')), light = val(kid(p, 'highlight'))
    if (has('b')) out.style.fontWeight = '600'
    if (has('i')) out.style.fontStyle = 'italic'
    if (kid(p, 'u') || kid(p, 'strike')) out.style.textDecoration = [on(kid(p, 'u')) && 'underline', on(kid(p, 'strike')) && 'line-through'].filter(Boolean).join(' ')
    if (color && /^[0-9a-f]{6}$/i.test(color) && color !== '000000') out.style.color = `#${color}`
    if (light && light !== 'none') out.style.background = '#fff2a8'
    if (val(kid(p, 'vertAlign')) === 'superscript') out.style.verticalAlign = 'super'
    for (const c of kids(r)) {
      if (c.localName === 't') out.append(c.textContent ?? '')
      else if (c.localName === 'tab') out.append('\t')
      else if (c.localName === 'br' || c.localName === 'cr') out.append(el('br'))
      else if (c.localName === 'drawing' || c.localName === 'pict') {
        const id = [...all(c, 'blip'), ...all(c, 'imagedata')].map((b) => val(b, 'embed') ?? val(b, 'id'))[0], img = await picture(files, rels.get(id ?? '')?.target)
        const wide = Number(all(c, 'extent')[0]?.getAttribute('cx')) / 9525
        if (img) { if (wide) img.style.width = `${wide}px`; out.append(img) }
      }
    }
    return out.childNodes.length ? [out] : []
  }
  const inline = async (p: Element, base?: string): Promise<Node[]> => {
    const out: Node[] = []
    for (const c of kids(p)) {
      if (c.localName === 'r') out.push(...await run(c, base))
      else if (c.localName === 'hyperlink') { const a = el('a', {}, ...await inline(c, base)), to = rels.get(val(c, 'id') ?? '')?.target; if (to && /^https?:/.test(to)) (a as HTMLAnchorElement).href = to; out.push(a) }
      else if (['ins', 'smartTag', 'sdt', 'sdtContent', 'fldSimple'].includes(c.localName)) out.push(...await inline(c, base))
    }
    return out
  }
  const blocks = async (parent: Element, into: HTMLElement) => {
    const lists: HTMLElement[] = []
    for (const c of kids(parent)) {
      if (c.localName === 'sdt') { await blocks(kid(c, 'sdtContent') ?? c, into); continue }
      if (c.localName === 'tbl') {
        lists.length = 0
        const table = el('table')
        for (const tr of kids(c, 'tr')) {
          const row = el('tr')
          for (const tc of kids(tr, 'tc')) {
            const cell = el('td') as HTMLTableCellElement, fill = val(kid(tc, 'tcPr', 'shd'), 'fill')
            cell.colSpan = Number(val(kid(tc, 'tcPr', 'gridSpan')) ?? 1)
            if (fill && /^[0-9a-f]{6}$/i.test(fill)) cell.style.background = `#${fill}`
            await blocks(tc, cell)
            row.append(cell)
          }
          table.append(row)
        }
        into.append(table)
        continue
      }
      if (c.localName !== 'p') continue
      const p = kid(c, 'pPr'), style = val(kid(p, 'pStyle')), name = val(kid(styles.get(style ?? ''), 'name'))?.toLowerCase() ?? ''
      const num = kid(p, 'numPr') ?? styled(style, (s) => kid(s, 'pPr', 'numPr')), id = val(kid(num, 'numId')), inside = await inline(c, style)
      const heading = /^heading (\d)$/.exec(name)?.[1] ?? (name === 'title' ? '1' : undefined), align = val(kid(p, 'jc') ?? styled(style, (s) => kid(s, 'pPr', 'jc')))
      if (id && id !== '0' && !heading) {
        const level = Number(val(kid(num, 'ilvl')) ?? 0), ordered = !['bullet', 'none'].includes(levels(id, level) ?? 'bullet')
        lists.length = Math.min(lists.length, level + 1)
        while (lists.length <= level) { const l = el(ordered ? 'ol' : 'ul'); (lists.at(-1)?.lastElementChild ?? into).append(l); lists.push(l) }
        lists[level]!.append(el('li', {}, ...inside))
        continue
      }
      lists.length = 0
      into.append(el(heading ? `h${Math.min(6, Number(heading))}` : 'p', align === 'center' || align === 'right' ? { textAlign: align } : {}, ...(inside.length ? inside : [el('br')])))
    }
  }
  const page = el('div')
  if (body) await blocks(body, page)
  return page
}

const EMU = 9525
export interface Slide { width: number; height: number; page: HTMLElement; notes: string }
export async function pptxSlides(data: Uint8Array): Promise<Slide[]> {
  const files = readZip(data), show = parse(await zipText(files, 'ppt/presentation.xml')), rels = await relations(files, 'ppt/presentation.xml')
  const size = all(show, 'sldSz')[0], width = Number(size?.getAttribute('cx') ?? 9144000) / EMU, height = Number(size?.getAttribute('cy') ?? 6858000) / EMU
  const out: Slide[] = []
  for (const s of all(show, 'sldId')) {
    const part = rels.get([...s.attributes].find((a) => a.name.endsWith(':id'))?.value ?? '')?.target
    if (!part) continue
    const own = await relations(files, part), to = (m: Map<string, { type: string; target: string }>, type: string) => [...m.values()].find((r) => r.type === type)?.target
    const layoutPart = to(own, 'slideLayout'), layoutRels = layoutPart ? await relations(files, layoutPart) : new Map<string, { type: string; target: string }>(), masterPart = to(layoutRels, 'slideMaster')
    const masterRels = masterPart ? await relations(files, masterPart) : new Map<string, { type: string; target: string }>()
    const read = async (p: string | undefined) => parse((p && await zipText(files, p)) || '<x/>')
    const [slide, layout, master, theme] = [await read(part), await read(layoutPart), await read(masterPart), await read(to(masterRels, 'theme'))]
    const scheme = new Map(kids(all(theme, 'clrScheme')[0]).map((c) => [c.localName, c.firstElementChild?.getAttribute('lastClr') ?? c.firstElementChild?.getAttribute('val')]))
    const color = (fill: Element | undefined): string | undefined => {
      const c = fill?.firstElementChild, name = c?.getAttribute('val') ?? ''
      const hex = c?.localName === 'srgbClr' ? name : c?.localName === 'schemeClr' ? scheme.get(({ bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' } as Record<string, string>)[name] ?? name) : undefined
      return hex && /^[0-9a-f]{6}$/i.test(hex) ? `#${hex}` : undefined
    }
    const background = [slide, layout, master].map((d) => color(kid(all(d, 'bg')[0], 'bgPr', 'solidFill')) ?? color(all(d, 'bgRef')[0])).find(Boolean) ?? '#fff'
    const page = el('div', { width: `${width}px`, height: `${height}px`, background, color: color(all(theme, 'dk1')[0]) ?? '#000' })
    const place = (sp: Element) => {
      const ph = all(sp, 'ph')[0], same = (d: Document) => ph && all(d, 'sp').find((x) => { const p = all(x, 'ph')[0]; return p && (ph.getAttribute('idx') ? p.getAttribute('idx') === ph.getAttribute('idx') : (p.getAttribute('type') ?? 'body').replace('ctrTitle', 'title') === (ph.getAttribute('type') ?? 'body').replace('ctrTitle', 'title')) })
      return [sp, same(layout), same(master)].filter((x): x is Element => !!x)
    }
    const general = (big: boolean, level: number) => kid(all(master, big ? 'titleStyle' : 'bodyStyle')[0], `lvl${level + 1}pPr`)
    const text = (body: Element | undefined, chain: Element[], big: boolean) => {
      const held = chain.some((c) => all(c, 'ph').length > 0)
      const box = el('div', { width: '100%' })
      for (const p of kids(body, 'p')) {
        const level = Number(kid(p, 'pPr')?.getAttribute('lvl') ?? 0), align = kid(p, 'pPr')?.getAttribute('algn') ?? chain.map((c) => kid(kid(c, 'txBody'), 'lstStyle', 'lvl1pPr')?.getAttribute('algn')).find(Boolean) ?? (held ? general(big, level)?.getAttribute('algn') : undefined)
        const inherited = chain.map((c) => all(kid(kid(c, 'txBody'), 'lstStyle', `lvl${level + 1}pPr`), 'defRPr')[0]?.getAttribute('sz')).find(Boolean) ?? (held ? kid(general(big, level), 'defRPr')?.getAttribute('sz') : undefined)
        const line = el('p', { margin: '0 0 .25em', paddingLeft: `${level * 1.2}em`, textAlign: align === 'ctr' ? 'center' : align === 'r' ? 'right' : '' })
        const bullet = kid(p, 'pPr', 'buChar')?.getAttribute('char')
        if (bullet) line.append(`${bullet} `)
        for (const r of kids(p)) {
          if (r.localName === 'br') line.append(el('br'))
          if (r.localName !== 'r' && r.localName !== 'fld') continue
          const rp = kid(r, 'rPr'), pt = Number(rp?.getAttribute('sz') ?? inherited ?? (big ? 4000 : 1800)) / 100
          line.append(el('span', { fontSize: `${pt * 96 / 72}px`, fontWeight: rp?.getAttribute('b') === '1' ? '600' : '', fontStyle: rp?.getAttribute('i') === '1' ? 'italic' : '', color: color(kid(rp, 'solidFill')) ?? '' }, kid(r, 't')?.textContent ?? ''))
        }
        if (!line.childNodes.length) line.append(el('br'))
        box.append(line)
      }
      return box
    }
    const draw = async (tree: Element | undefined, from: { x: number; y: number; k: number }) => {
      for (const sp of kids(tree)) {
        if (!['sp', 'pic', 'graphicFrame', 'grpSp', 'cxnSp'].includes(sp.localName)) continue
        const chain = place(sp), pr = (x: Element) => kid(x, 'spPr', 'xfrm') ?? kid(x, 'xfrm') ?? kid(x, 'grpSpPr', 'xfrm'), at = chain.map(pr).find(Boolean)
        const n = (e: Element | undefined, a: string) => Number(e?.getAttribute(a) ?? 0) / EMU
        const x = from.x + n(kid(at, 'off'), 'x') * from.k, y = from.y + n(kid(at, 'off'), 'y') * from.k, w = n(kid(at, 'ext'), 'cx') * from.k, h = n(kid(at, 'ext'), 'cy') * from.k
        if (sp.localName === 'grpSp') { const k = n(kid(at, 'chExt'), 'cx') ? w / n(kid(at, 'chExt'), 'cx') : from.k; await draw(sp, { x: x - n(kid(at, 'chOff'), 'x') * k, y: y - n(kid(at, 'chOff'), 'y') * k, k }); continue }
        const type = all(sp, 'ph')[0]?.getAttribute('type') ?? '', title = /title/i.test(type), line = kid(sp, 'spPr', 'ln'), anchor = chain.map((c) => kid(c, 'txBody', 'bodyPr')?.getAttribute('anchor')).find(Boolean)
        const box = el('div', { position: 'absolute', left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, boxSizing: 'border-box', background: color(kid(sp, 'spPr', 'solidFill')) ?? '', display: 'flex', alignItems: anchor === 'ctr' ? 'center' : anchor === 'b' ? 'flex-end' : 'flex-start',
          borderRadius: kid(sp, 'spPr', 'prstGeom')?.getAttribute('prst') === 'ellipse' ? '50%' : '', border: line && color(kid(line, 'solidFill')) ? `${Math.max(1, Number(line.getAttribute('w') ?? 9525) / EMU)}px solid ${color(kid(line, 'solidFill'))}` : '' })
        if (sp.localName === 'pic') {
          const img = await picture(files, own.get(val(all(sp, 'blip')[0], 'embed') ?? '')?.target)
          if (img) { Object.assign(img.style, { width: '100%', height: '100%' }); box.append(img) }
        } else if (sp.localName === 'graphicFrame') {
          const table = all(sp, 'tbl')[0]
          if (table) box.append(el('table', { width: '100%', borderCollapse: 'collapse' }, ...kids(table, 'tr').map((r) => el('tr', {}, ...kids(r, 'tc').map((c) => el('td', { border: '1px solid #aaa', padding: '4px 8px', background: color(kid(c, 'tcPr', 'solidFill')) ?? '' }, text(kid(c, 'txBody'), [], false)))))))
          else box.append(el('p', { margin: 'auto', color: '#888' }, '[Chart or drawing]'))
        } else if (kid(sp, 'txBody')) { box.style.padding = '5px 10px'; box.append(text(kid(sp, 'txBody'), chain, title)) }
        page.append(box)
      }
    }
    await draw(all(slide, 'spTree')[0], { x: 0, y: 0, k: 1 })
    const said = to(own, 'notesSlide')
    const notes = said ? all(await read(said), 'sp').filter((x) => all(x, 'ph')[0]?.getAttribute('type') === 'body').flatMap((x) => all(x, 'p').map((p) => p.textContent)).join('\n').trim() : ''
    out.push({ width, height, page, notes })
  }
  return out
}
