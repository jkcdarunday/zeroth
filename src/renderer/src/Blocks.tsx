import { Copy, Download, Maximize2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { Button } from './Button'
import { copyPicture, savePicture, view } from './Viewer'

let count = 0
/** Drawn into an image, so nothing in the diagram can run or load anything. */
async function draw(text: string): Promise<{ src: string; width?: number }> {
  const { default: mermaid } = await import('mermaid')
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: document.documentElement.dataset.theme === 'light' ? 'default' : 'dark' })
  const { svg } = await mermaid.render(`diagram${++count}`, text)
  const width = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/.exec(svg)?.[1]
  return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, width: width ? Math.ceil(Number(width)) : undefined }
}

export function Diagram({ text }: { text: string }) {
  const [image, setImage] = useState<Awaited<ReturnType<typeof draw>>>()
  const [problem, setProblem] = useState<string>()
  const [source, setSource] = useState(false)
  useEffect(() => {
    let live = true
    draw(text).then((x) => live && setImage(x), (e: Error) => live && setProblem(e.message))
    return () => { live = false }
  }, [text])
  return (
    <figure className="block">
      <figcaption><span className="grow">Diagram{problem && ' (cannot be drawn)'}</span>{image && <><button className="icon" aria-label="Look at it closely" title="Look at it closely" onClick={() => view([{ src: image.src, name: 'Diagram' }])}><Maximize2 /></button><button className="icon" aria-label="Copy as a picture" title="Copy as a picture" onClick={() => void copyPicture(image.src)}><Copy /></button><button className="icon" aria-label="Save the drawing" title="Save" onClick={() => void savePicture({ src: image.src, name: 'diagram' })}><Download /></button></>}{!problem && <Button onClick={() => setSource(!source)}>{source ? 'Drawing' : 'Source'}</Button>}</figcaption>
      {problem || source ? <pre title={problem}><code>{text}</code></pre> : image && <div className="drawing"><img src={image.src} width={image.width} alt="Diagram" onClick={() => view([{ src: image.src, name: 'Diagram' }])} /></div>}
    </figure>
  )
}

// Tells the frame how tall the page is, since nobody outside can measure it.
const MEASURE = '<script>new ResizeObserver(()=>parent.postMessage({height:Math.ceil(document.documentElement.getBoundingClientRect().height)},"*")).observe(document.documentElement)</script>'

/** The page looks like the rest of the window unless it says otherwise. */
const start = () => { const s = getComputedStyle(document.documentElement); return `<!doctype html><style>:root{color-scheme:${document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'};color:${s.getPropertyValue('--text')};font:14px/1.5 system-ui,sans-serif}body{margin:4px 0}</style>` }

/** A page the agent wrote, in a frame without network, storage or access to Zeroth. */
/** Tells what the reader marked, for comments. The page has no other way to reach the app. */
const MARKED = `<script>addEventListener('mouseup',()=>{const t=String(getSelection()).trim();parent.postMessage({marked:t.slice(0,2000)},'*')})</script>`
export function PageFrame({ html, fit, onMarked }: { onMarked?(text: string): void; html: string; /** As tall as the page. */ fit?: boolean }) {
  const heard = useRef(onMarked)
  heard.current = onMarked
  const [src, setSrc] = useState<string>(), [problem, setProblem] = useState<string>(), [height, setHeight] = useState<number>(), frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => { let live = true; void api.showPage(fit ? start() + html + MEASURE : onMarked ? html + MARKED : html).then((s) => live && setSrc(s), (e: Error) => live && setProblem(e.message)); return () => { live = false } }, [html, fit])
  useEffect(() => {
    const hear = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || typeof e.data !== 'object' || !e.data) return
      const { height: tall, fill, marked } = e.data as { height?: unknown; fill?: unknown; marked?: unknown }
      if (typeof marked === 'string') heard.current?.(marked.slice(0, 2000))
      if (fit && typeof tall === 'number') setHeight(Math.min(900, Math.max(60, tall)))
      // Only right after a click, so that a page cannot write into the message by itself.
      if (typeof fill === 'string' && navigator.userActivation.isActive) window.dispatchEvent(new CustomEvent('insert-text', { detail: fill.slice(0, 4000) }))
    }
    window.addEventListener('message', hear)
    return () => window.removeEventListener('message', hear)
  }, [fit])
  if (problem) return <small className="nothing">{problem}</small>
  return src ? <iframe ref={frame} className="page-frame" style={height ? { height } : undefined} title="Page made by the agent" sandbox="allow-scripts" src={src} /> : null
}

export function PageBlock({ html, open }: { html: string; open?: boolean }) {
  const [shown, setShown] = useState(!!open)
  return (
    <figure className={`block ${open && shown ? 'live' : ''}`}>
      <figcaption><span className="grow">{open ? 'Interactive' : 'Page'}</span><Button onClick={() => setShown(!shown)}>{shown ? 'Source' : 'Show page'}</Button></figcaption>
      {shown ? <PageFrame html={html} fit={open} /> : <pre><code>{html}</code></pre>}
    </figure>
  )
}
