import { ArrowDown, ArrowUp, PanelLeft, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from './Button'
import { type PdfDoc, drawPage, openPdf, pageText } from './pdf'

/** Draws a page once it comes near, and lets go of it when it is far away. */
function Page({ doc, n, wide, small, hit, onSeen }: { doc: PdfDoc; n: number; wide: number; small?: boolean; hit?: string; onSeen?(n: number): void }) {
  const box = useRef<HTMLDivElement>(null), [near, setNear] = useState(false), ratio = doc.sizes[n - 1] ?? doc.sizes[0]!
  useEffect(() => {
    const o = new IntersectionObserver(([e]) => setNear(e!.isIntersecting), { rootMargin: '900px 0px' })
    const seen = onSeen && new IntersectionObserver(([e]) => { if (e!.isIntersecting) onSeen(n) }, { rootMargin: '-45% 0px -50% 0px' })
    o.observe(box.current!); seen?.observe(box.current!)
    return () => { o.disconnect(); seen?.disconnect() }
  }, [n])
  useEffect(() => {
    if (!near) return void box.current?.replaceChildren()
    let live = true
    void drawPage(doc, n, wide * Math.min(2, devicePixelRatio || 1), !small).then((parts) => {
      if (!live) return
      box.current?.replaceChildren(...parts)
      if (hit) for (const s of box.current?.querySelectorAll('.textLayer span') ?? []) s.classList.toggle('hit', s.textContent!.toLowerCase().includes(hit))
    }, () => {})
    return () => { live = false }
  }, [near, doc, n, wide, hit])
  return <div ref={box} data-page={n} data-place={small ? undefined : `page ${n}`} className="pdf-page" style={{ width: wide, aspectRatio: String(ratio) }} />
}

export function Pdf({ data }: { data: Uint8Array }) {
  const [doc, setDoc] = useState<PdfDoc>(), [problem, setProblem] = useState<string>(), [at, setAt] = useState(1), [zoom, setZoom] = useState(1), [wide, setWide] = useState(600)
  const [thumbs, setThumbs] = useState(() => localStorage.getItem('pdf-pages') === 'on'), [query, setQuery] = useState(''), [hits, setHits] = useState<number[]>([]), texts = useRef<string[]>([])
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let live = true, mine: PdfDoc | undefined
    texts.current = []
    openPdf(data).then((d) => { mine = d; if (live) setDoc(d); else void d.close() }, (e: Error) => live && setProblem(e.message))
    return () => { live = false; void mine?.close() }
  }, [data])
  useEffect(() => { if (!box.current) return; const o = new ResizeObserver(([e]) => setWide(Math.max(200, Math.round(e!.contentRect.width - 28)))); o.observe(box.current); return () => o.disconnect() }, [doc, thumbs])
  const go = (n: number) => { if (doc) box.current?.querySelector(`[data-page="${Math.min(doc.count, Math.max(1, n))}"]`)?.scrollIntoView({ block: 'start' }) }
  const word = query.trim().toLowerCase()
  useEffect(() => {
    if (!doc || word.length < 2) return setHits([])
    let live = true
    const timer = setTimeout(async () => {
      const found: number[] = []
      for (let n = 1; n <= doc.count && live; n++) if ((texts.current[n] ??= (await pageText(doc, n)).toLowerCase()).includes(word)) found.push(n)
      if (live) { setHits(found); if (found[0]) go(found.find((n) => n >= at) ?? found[0]) }
    }, 250)
    return () => { live = false; clearTimeout(timer) }
  }, [word, doc])
  const pages = useMemo(() => Array.from({ length: doc?.count ?? 0 }, (_, i) => i + 1), [doc])
  if (problem) return <p className="hint">This file could not be shown: {problem}</p>
  if (!doc) return <p className="hint">Opening…</p>
  const next = (by: number) => { const to = by > 0 ? hits.find((n) => n > at) ?? hits[0] : hits.findLast((n) => n < at) ?? hits.at(-1); if (to) go(to) }
  return (
    <div className="pdf">
      <div className="bar">
        <button className={`icon ${thumbs ? 'pressed' : ''}`} aria-label="Small pages" title="Small pages" aria-pressed={thumbs} onClick={() => { setThumbs(!thumbs); localStorage.setItem('pdf-pages', thumbs ? 'off' : 'on') }}><PanelLeft /></button>
        <input className="number" aria-label="Page" value={at} onFocus={(e) => e.target.select()} onChange={(e) => { const n = Number(e.target.value); if (n) go(n) }} /><small>of {doc.count}</small>
        <button className="icon" aria-label="Smaller" title="Smaller" onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))}><ZoomOut /></button><Button className="flat" title="Fit the width" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</Button><button className="icon" aria-label="Larger" title="Larger" onClick={() => setZoom((z) => Math.min(4, z * 1.25))}><ZoomIn /></button>
        <span className="grow" /><input type="search" aria-label="Find in the PDF" placeholder="Find" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') next(e.shiftKey ? -1 : 1) }} />
        {word.length > 1 && <><small>{hits.length ? `on ${hits.length} page${hits.length > 1 ? 's' : ''}` : 'Nothing found'}</small><button className="icon" aria-label="Previous page with it" title="Previous page with it" onClick={() => next(-1)}><ArrowUp /></button><button className="icon" aria-label="Next page with it" title="Next page with it" onClick={() => next(1)}><ArrowDown /></button></>}
      </div>
      <div className="pdf-row">
        {thumbs && <div className="thumbs">{pages.map((n) => <button key={n} className={n === at ? 'on' : ''} aria-label={`Page ${n}`} onClick={() => go(n)}><Page doc={doc} n={n} wide={104} small /><small>{n}</small></button>)}</div>}
        <div className="pages" ref={box}>{pages.map((n) => <Page key={n} doc={doc} n={n} wide={Math.round(wide * zoom)} hit={word.length > 1 ? word : undefined} onSeen={setAt} />)}</div>
      </div>
    </div>
  )
}
