import { ChevronLeft, ChevronRight, Copy, Download, MessageSquare, X, ZoomIn, ZoomOut } from 'lucide-react'
import { type PointerEvent, useEffect, useRef, useState } from 'react'
import type { ImageData } from '../../shared/types'
import { api } from './api'
import { useGiveBack } from './focus'
import { base64 } from './share'

export interface Picture { src: string; name: string; part?: ImageData['part'] }
export const pictureOf = (i: ImageData, name = 'Picture'): Picture => ({ src: `data:${i.mime};base64,${i.base64}`, name, part: i.part })
/** Leaves out the frame around what a picture shows. */
export const cut = (p: ImageData['part']) => (p && { objectViewBox: `inset(0 ${100 - (p.width / p.side) * 100}% ${100 - (p.height / p.side) * 100}% 0)` })
/** Shows pictures large, from anywhere in the window. */
export const view = (pictures: Picture[], at = 0) => window.dispatchEvent(new CustomEvent('view-pictures', { detail: { pictures, at } }))

/** Any picture as PNG, drawings included, at twice their size so that they stay sharp. */
export async function toPng(src: string, part?: ImageData['part']): Promise<Blob> {
  const img = new Image()
  img.src = src
  await img.decode()
  const k = src.startsWith('data:image/svg') ? 2 : 1, c = document.createElement('canvas')
  c.width = part?.width ?? img.naturalWidth * k; c.height = part?.height ?? img.naturalHeight * k
  if (part) c.getContext('2d')!.drawImage(img, 0, 0)
  else c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return new Promise((yes, no) => c.toBlob((b) => (b ? yes(b) : no(new Error('The picture could not be made.'))), 'image/png'))
}
export const base64Of = (b: Blob) => new Promise<string>((yes, no) => { const r = new FileReader(); r.onload = () => yes(String(r.result).split(',')[1]!); r.onerror = () => no(r.error); r.readAsDataURL(b) })
export const copyPicture = async (src: string, part?: ImageData['part']) => navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(src, part) })])
/** What a data address holds. Fetching one is not allowed in this window. */
function within(src: string): string {
  const [head, data] = [src.slice(0, src.indexOf(',')), src.slice(src.indexOf(',') + 1)]
  return head.endsWith(';base64') ? data : base64(decodeURIComponent(data))
}
export async function savePicture({ src, name, part }: Picture) {
  const mime = part ? 'image/png' : /^data:([^;,]+)/.exec(src)?.[1] ?? 'image/png', end = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' }[mime] ?? 'png'
  await api.saveAs(`${(name.split('/').pop() ?? 'picture').replace(/\.\w+$/, '')}.${end}`, part ? await base64Of(await toPng(src, part)) : within(src))
}

export function Viewer({ pictures, at, onMark, onClose, onError }: { pictures: Picture[]; at: number; onMark(i: ImageData): void; onClose(): void; onError(e: unknown): void }) {
  useGiveBack()
  const [index, setIndex] = useState(at), [zoom, setZoom] = useState(1), [by, setBy] = useState({ x: 0, y: 0 }), [said, setSaid] = useState('')
  const now = pictures[index]!, box = useRef<HTMLDivElement>(null), from = useRef<{ x: number; y: number }>(undefined)
  const go = (n: number) => { setIndex((index + n + pictures.length) % pictures.length); setZoom(1); setBy({ x: 0, y: 0 }) }
  const scale = (k: number) => setZoom((z) => { const n = Math.min(16, Math.max(0.2, z * k)); if (n <= 1) setBy({ x: 0, y: 0 }); return n })
  useEffect(() => box.current?.focus(), [])
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    const run = { Escape: onClose, ArrowLeft: () => go(-1), ArrowRight: () => go(1), '+': () => scale(1.25), '=': () => scale(1.25), '-': () => scale(0.8), '0': () => { setZoom(1); setBy({ x: 0, y: 0 }) } }[e.key]
    if (run) { e.preventDefault(); run() }
  }
  const drag = (e: PointerEvent) => { if (from.current) setBy({ x: e.clientX - from.current.x, y: e.clientY - from.current.y }) }
  const tell = (job: Promise<unknown>, done: string) => void job.then(() => { setSaid(done); setTimeout(() => setSaid(''), 1500) }, onError)
  return (
    <div className="viewer" role="dialog" aria-label="Picture" tabIndex={-1} ref={box} onKeyDown={key}>
      <header><span>{now.name}{pictures.length > 1 && <small>{index + 1} of {pictures.length}</small>}</span>{said && <small>{said}</small>}
        <button className="icon" aria-label="Smaller" title="Smaller (-)" onClick={() => scale(0.8)}><ZoomOut /></button><small className="zoom">{Math.round(zoom * 100)}%</small><button className="icon" aria-label="Larger" title="Larger (+)" onClick={() => scale(1.25)}><ZoomIn /></button>
        <button className="icon" aria-label="Comment on this picture" title="Comment on this picture" onClick={() => void toPng(now.src, now.part).then(base64Of).then((base64) => onMark({ mime: 'image/png', base64 }), onError)}><MessageSquare /></button>
        <button className="icon" aria-label="Copy the picture" title="Copy" onClick={() => tell(copyPicture(now.src, now.part), 'Copied')}><Copy /></button>
        <button className="icon" aria-label="Save the picture" title="Save" onClick={() => tell(savePicture(now), '')}><Download /></button>
        <button className="icon" aria-label="Close" title="Close" onClick={onClose}><X /></button></header>
      <div className="viewer-stage" onWheel={(e) => scale(e.deltaY < 0 ? 1.15 : 0.87)} onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
        <img src={now.src} alt={now.name} draggable={false} style={{ ...cut(now.part), transform: `translate(${by.x}px, ${by.y}px) scale(${zoom})`, cursor: zoom > 1 ? 'grab' : 'zoom-in' }} onDoubleClick={() => (zoom === 1 ? scale(2.5) : scale(1 / zoom))}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); from.current = { x: e.clientX - by.x, y: e.clientY - by.y } }} onPointerMove={drag} onPointerUp={() => (from.current = undefined)} />
        {pictures.length > 1 && <><button className="icon prev" aria-label="Previous picture" title="Previous picture" onClick={() => go(-1)}><ChevronLeft /></button><button className="icon next" aria-label="Next picture" title="Next picture" onClick={() => go(1)}><ChevronRight /></button></>}
      </div>
    </div>
  )
}
