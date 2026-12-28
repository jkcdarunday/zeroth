import { type ReactNode, useEffect, useRef, useState } from 'react'
import { type Sheet, columnName, officeKind, readBook } from '../../shared/office'
import { PageFrame } from './Blocks'
import { Button } from './Button'
import { Markdown } from './Timeline'
import { type Slide, docxPage, pptxSlides } from './office'

export const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
/** Files that are shown as what they are instead of as text. */
export const previewable = (file: string) => /\.(docx|xlsx|pptx|pdf)$/i.test(file)
export const readable = (file: string) => /\.(ipynb|csv|tsv|tex)$/i.test(file)

/** Lets a node made elsewhere stand in the page. */
function Node({ of, className, style }: { of: HTMLElement; className?: string; style?: React.CSSProperties }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.replaceChildren(of) }, [of])
  return <div ref={box} className={className} style={style} />
}

export function Preview({ file, data }: { file: string; data: string }) {
  const [view, setView] = useState<ReactNode>(<p className="hint">Opening…</p>)
  useEffect(() => {
    let live = true
    const show = async (): Promise<ReactNode> => {
      const kind = officeKind(file), raw = bytes(data)
      if (kind === 'docx') return <Node className="paper" of={await docxPage(raw)} />
      if (kind === 'pptx') return <Slides slides={await pptxSlides(raw)} />
      if (kind === 'xlsx') return <Book sheets={await readBook(raw)} />
      const { Pdf } = await import('./Pdf')
      return <Pdf data={raw} />
    }
    show().then((v) => live && setView(v), (e: Error) => live && setView(<p className="hint">This file could not be shown: {e.message}</p>))
    return () => { live = false }
  }, [file, data])
  return view
}

function Slides({ slides }: { slides: Slide[] }) {
  const box = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(600)
  useEffect(() => { const o = new ResizeObserver(([e]) => setWide(e!.contentRect.width)); o.observe(box.current!); return () => o.disconnect() }, [])
  return <div ref={box} className="slides">{slides.map((s, i) => { const k = wide / s.width; return <section key={i} data-place={`slide ${i + 1}`}><small>Slide {i + 1} of {slides.length}</small><div className="slide" style={{ height: s.height * k }}><Node of={s.page} style={{ transform: `scale(${k})`, transformOrigin: '0 0', width: s.width, height: s.height, position: 'relative' }} /></div>{s.notes && <p className="notes">{s.notes}</p>}</section> })}</div>
}

function Book({ sheets }: { sheets: Sheet[] }) {
  const [at, setAt] = useState(0)
  const s = sheets[at]
  return <>{sheets.length > 1 && <div className="tabs sheets" role="tablist">{sheets.map((x, i) => <Button key={i} role="tab" aria-selected={i === at} className={i === at ? 'on' : ''} onClick={() => setAt(i)}>{x.name}</Button>)}</div>}{s ? <Grid rows={s.rows} left={s.left} sheet={sheets.length > 1 ? s.name : undefined} /> : <p className="hint">This file has no sheets.</p>}</>
}

export function Grid({ rows, left, sheet }: { rows: Sheet['rows']; left: number; sheet?: string }) {
  const cols = Math.max(1, ...rows.map((r) => r.length))
  return (
    <div className="grid"><table><thead><tr><th />{Array.from({ length: cols }, (_, i) => <th key={i}>{columnName(i)}</th>)}</tr></thead>
      <tbody>{rows.map((r, y) => <tr key={y}><th>{y + 1}</th>{Array.from({ length: cols }, (_, x) => { const c = r[x]; return c?.covered ? null : <td key={x} data-place={`${sheet ? `${sheet}!` : 'cell '}${columnName(x)}${y + 1}`} className={c?.number ? 'number' : ''} title={c?.formula && `=${c.formula}`} rowSpan={c?.span?.rows} colSpan={c?.span?.cols}>{c?.text || (c?.formula && <small translate="no">={c.formula}</small>)}</td> })}</tr>)}</tbody></table>
      {left > 0 && <p className="hint">{left} more rows are not shown.</p>}</div>
  )
}

export function parseCsv(text: string, sep = ','): string[][] {
  const rows: string[][] = [[]]
  let cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') quoted = false; else cell += c }
    else if (c === '"' && !cell) quoted = true
    else if (c === sep) { rows.at(-1)!.push(cell); cell = '' }
    else if (c === '\n') { rows.at(-1)!.push(cell.replace(/\r$/, '')); cell = ''; rows.push([]) }
    else cell += c
  }
  if (cell || rows.at(-1)!.length) rows.at(-1)!.push(cell); else rows.pop()
  return rows
}

/** Text files with a shape of their own. */
export function Readable({ file, text }: { file: string; text: string }) {
  if (/\.ipynb$/i.test(file)) return <Notebook text={text} />
  if (/\.tex$/i.test(file)) return <div className="plan-doc"><Markdown text={texToMarkdown(text)} /></div>
  const all = parseCsv(text, /\.tsv$/i.test(file) ? '\t' : (text.split('\n')[0]!.match(/;/g)?.length ?? 0) > (text.split('\n')[0]!.match(/,/g)?.length ?? 0) ? ';' : ',')
  return <Grid rows={all.slice(0, 2000).map((r) => r.map((t) => ({ text: t, number: t !== '' && !Number.isNaN(Number(t)) })))} left={Math.max(0, all.length - 2000)} />
}

const joined = (x: unknown) => (Array.isArray(x) ? x.join('') : typeof x === 'string' ? x : '')
function Notebook({ text }: { text: string }) {
  let cells: any[]
  let lang = 'python'
  try { const n = JSON.parse(text); cells = n.cells ?? []; lang = n.metadata?.kernelspec?.language ?? n.metadata?.language_info?.name ?? lang } catch { return <p className="hint">This notebook is damaged.</p> }
  return <div className="notebook">{cells.map((c, i) => c.cell_type === 'markdown' ? <Markdown key={i} text={joined(c.source)} /> : (
    <section key={i} data-place={`cell ${i + 1}`}><i className="count">[{c.execution_count ?? ' '}]</i><Markdown text={`~~~${lang}\n${joined(c.source)}\n~~~`} />{(c.outputs ?? []).map((o: any, j: number) => {
      const d = o.data ?? {}, image = ['image/png', 'image/jpeg'].find((t) => d[t])
      if (image) return <img key={j} src={`data:${image};base64,${joined(d[image]).replace(/\s/g, '')}`} alt="Output" />
      if (d['text/markdown'] || d['text/latex']) return <Markdown key={j} text={joined(d['text/markdown'] ?? d['text/latex'])} />
      if (d['image/svg+xml']) return <img key={j} src={`data:image/svg+xml;utf8,${encodeURIComponent(joined(d['image/svg+xml']))}`} alt="Output" />
      if (d['application/json']) return <pre key={j}>{JSON.stringify(d['application/json'], null, 1).slice(0, 20_000)}</pre>
      if (d['text/html'] && !/<table/i.test(joined(d['text/html']))) return <PageFrame key={j} html={joined(d['text/html'])} fit />
      if (d['text/html'] && /<table/i.test(joined(d['text/html']))) return <Markdown key={j} text={joined(d['text/html']).replace(/\n\s*\n/g, '\n')} />
      const out = joined(o.text ?? d['text/plain']) || (o.traceback ?? []).join('\n')
      return out && <pre key={j} className={o.output_type === 'error' ? 'bad' : ''}>{out.replace(/\x1b\[[\d;]*m/g, '')}</pre>
    })}</section>))}</div>
}

/** Enough of LaTeX to read a text without having it installed. */
export function texToMarkdown(tex: string): string {
  const title = /\\title\{([^}]*)\}/.exec(tex)?.[1], author = /\\author\{([^}]*)\}/.exec(tex)?.[1]
  const body = /\\begin\{document\}([\s\S]*?)(?:\\end\{document\}|$)/.exec(tex)?.[1] ?? tex
  const maths: string[] = [], keep = (m: string) => `\u0001${maths.push(m) - 1}\u0001`
  return body.replace(/(^|[^\\])%.*$/gm, '$1')
    .replace(/\\begin\{(equation|align|gather|multline|eqnarray)(\*?)\}([\s\S]*?)\\end\{\1\2\}/g, (_, n, _s, m) => `\n\n${keep(`$$${/^(align|eqnarray)/.test(n) ? `\\begin{aligned}${m.replace(/\\(?:label\{[^}]*\}|nonumber)/g, '')}\\end{aligned}` : m.replace(/\\label\{[^}]*\}/g, '')}$$`)}\n\n`)
    .replace(/\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$/g, (_, a, b) => `\n\n${keep(`$$${a ?? b}$$`)}\n\n`).replace(/\\\(([\s\S]*?)\\\)|\$([^$]+)\$/g, (_, a, b) => keep(`$${a ?? b}$`))
    .replace(/\\begin\{(?:verbatim|lstlisting)\}(?:\[[^\]]*\])?\n?([\s\S]*?)\\end\{(?:verbatim|lstlisting)\}/g, (_, c) => keep(`\n~~~\n${c}\n~~~\n`))
    .replace(/\\maketitle/, () => `# ${title ?? ''}\n\n${author ? `*${author}*` : ''}\n\n`)
    .replace(/\\(chapter|section|subsection|subsubsection|paragraph)\*?\{((?:[^{}]|\{[^{}]*\})*)\}/g, (_, k, t) => `\n\n${'#'.repeat({ chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5 }[k as 'section'])} ${t}\n\n`)
    .replace(/\\begin\{(itemize|enumerate|description)\}(?:\[[^\]]*\])?([\s\S]*?)\\end\{\1\}/g, (_, k, l) => `\n\n${l.replace(/\n\s*/g, ' ').replace(/\s*\\item(?:\[([^\]]*)\])?\s*/g, (_m: string, n?: string) => `\n${k === 'enumerate' ? '1.' : '-'} ${n ? `**${n}** ` : ''}`)}\n\n`)
    .replace(/\\(?:textbf|bfseries)\{([^{}]*)\}/g, '**$1**').replace(/\\(?:emph|textit)\{([^{}]*)\}/g, '*$1*').replace(/\\texttt\{([^{}]*)\}/g, '`$1`').replace(/\\href\{([^}]*)\}\{([^}]*)\}/g, '[$2]($1)').replace(/\\url\{([^}]*)\}/g, '<$1>')
    .replace(/\\(?:cite|ref|eqref|autoref)[pt]?\*?(?:\[[^\]]*\])*\{([^}]*)\}/g, '[$1]').replace(/\\footnote\{([^{}]*)\}/g, ' ($1)').replace(/\\caption\{([^{}]*)\}/g, '\n\n*$1*\n\n').replace(/\\(?:begin|end)\{[^}]*\}(?:\[[^\]]*\])?|\\(?:label|includegraphics|vspace|hspace|bibliographystyle|bibliography)(?:\[[^\]]*\])?\{[^}]*\}|\\(?:centering|noindent|newpage|clearpage|tableofcontents|today|small|large)\b/g, '')
    .replace(/\\\\/g, '  \n').replace(/``|''/g, '"').replace(/~/g, ' ').replace(/\\([%&$#_{}])/g, '$1').replace(/\u0001(\d+)\u0001/g, (_, i) => maths[Number(i)]!)
}
