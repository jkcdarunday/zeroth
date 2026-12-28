import { type PointerEvent, useEffect, useRef, useState } from 'react'
import type { ImageData } from '../../shared/types'
import { Button } from './Button'

type Box = { x: number; y: number; w: number; h: number }

/** Mark part of a picture and say something about it. The marked picture goes along with the message. */
export function Annotate({ image, onDone, onClose }: { image: ImageData; onDone(image: ImageData, text: string): void; onClose(): void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const picture = useRef<HTMLImageElement>(undefined)
  const [boxes, setBoxes] = useState<Box[]>([])
  const [ready, setReady] = useState(false)
  const start = useRef<{ x: number; y: number }>(undefined)
  const [text, setText] = useState('')
  useEffect(() => {
    const img = new Image()
    img.onload = () => { picture.current = img; setReady(true) }
    img.src = `data:${image.mime};base64,${image.base64}`
  }, [image])
  useEffect(() => {
    const c = canvas.current, img = picture.current
    if (!c || !img) return
    if (c.width !== img.naturalWidth) { c.width = img.naturalWidth; c.height = img.naturalHeight }
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    const unit = Math.max(2, Math.round(img.naturalWidth / 400))
    boxes.forEach((b, i) => {
      g.strokeStyle = '#ff2d55'; g.lineWidth = unit
      g.strokeRect(b.x, b.y, b.w, b.h)
      if (boxes.length < 2) return
      g.font = `bold ${unit * 7}px sans-serif`; g.fillStyle = '#ff2d55'
      g.fillRect(b.x, b.y, unit * 8, unit * 8); g.fillStyle = '#fff'; g.fillText(String(i + 1), b.x + unit * 2, b.y + unit * 6.5)
    })
  }, [boxes, ready])
  const at = (e: PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect(), scale = canvas.current!.width / r.width
    return { x: Math.min(r.width, Math.max(0, e.clientX - r.x)) * scale, y: Math.min(r.height, Math.max(0, e.clientY - r.y)) * scale }
  }
  const drag = (e: PointerEvent, last: boolean) => {
    if (!start.current) return
    const p = at(e), s = start.current
    const box = { x: Math.min(p.x, s.x), y: Math.min(p.y, s.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) }
    // The box being drawn is the last one until the pointer is released.
    setBoxes((b) => [...b.slice(0, -1), ...(last && box.w < 6 && box.h < 6 ? [] : [box])])
    if (last) start.current = undefined
  }
  const done = () => {
    const base64 = canvas.current!.toDataURL('image/jpeg', 0.9).split(',')[1]!
    const what = boxes.length > 1 ? 'the numbered red boxes in the attached picture' : boxes.length ? 'the red box in the attached picture' : 'the attached picture'
    const places = boxes.map((b) => `[${[b.x, b.y, b.w, b.h].map(Math.round).join(', ')}]`).join(', ')
    onDone({ mime: 'image/jpeg', base64 }, `About ${what}${boxes.length ? ` (x, y, width, height: ${places})` : ''}: ${text.trim()}`)
  }
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose() }}>
      <div className="dialog annotate" role="dialog" aria-label="Comment on a picture">
        <canvas ref={canvas} aria-label="Picture" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = at(e); setBoxes((b) => [...b, { ...start.current!, w: 0, h: 0 }]) }} onPointerMove={(e) => drag(e, false)} onPointerUp={(e) => drag(e, true)} />
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (text.trim()) done() }}>
          <input className="grow" aria-label="Comment on the picture" autoFocus placeholder="Draw a box around something and say what you want" value={text} onChange={(e) => setText(e.target.value)} />
          {boxes.length > 0 && <Button type="button" onClick={() => setBoxes(boxes.slice(0, -1))}>Remove box</Button>}
          <Button type="button" onClick={onClose}>Cancel</Button>
          <Button kind="primary" disabled={!text.trim() || !ready}>Add to message</Button>
        </form>
      </div>
    </div>
  )
}
