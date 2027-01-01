import { Eraser, Undo2 } from 'lucide-react'
import { type PointerEvent, useEffect, useRef, useState } from 'react'
import { Button } from './Button'
import { Overlay } from './Overlay'

const INKS = { Black: '#16171b', Red: '#d64545', Blue: '#2b6fd6', Green: '#2f9e5f' }, WIDTH = 960, HEIGHT = 600
interface Stroke { ink: string; size: number; points: [number, number][] }

/** Something drawn by hand, to go along with a message. */
export function Sketch({ onDone, onClose }: { onDone(f: File): void; onClose(): void }) {
  const paper = useRef<HTMLCanvasElement>(null), line = useRef<Stroke>(undefined)
  const [strokes, setStrokes] = useState<Stroke[]>([]), [ink, setInk] = useState(INKS.Black), [size, setSize] = useState(4)
  const paint = (all: Stroke[]) => {
    const c = paper.current!.getContext('2d')!
    c.fillStyle = '#fff'; c.fillRect(0, 0, WIDTH, HEIGHT); c.lineCap = c.lineJoin = 'round'
    for (const s of all) {
      c.strokeStyle = s.ink; c.lineWidth = s.size; c.beginPath(); c.moveTo(...s.points[0]!)
      // A dot is a line to where it stands.
      for (const p of s.points.length > 1 ? s.points.slice(1) : s.points) c.lineTo(...p)
      c.stroke()
    }
  }
  useEffect(() => paint(strokes), [strokes])
  const at = (e: PointerEvent): [number, number] => { const r = paper.current!.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * WIDTH, (e.clientY - r.top) / r.height * HEIGHT] }
  const end = () => { const done = line.current; line.current = undefined; if (done) setStrokes((x) => [...x, done]) }
  return (
    <Overlay beside={!strokes.length} onClose={onClose}>
      <div className="dialog sketch" role="dialog" aria-label="Sketch" onKeyDown={(e) => { if (e.key === 'z' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); setStrokes((x) => x.slice(0, -1)) } }}>
        <canvas ref={paper} width={WIDTH} height={HEIGHT} aria-label="Paper"
          onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); line.current = { ink, size, points: [at(e)] }; paint([...strokes, line.current]) }}
          onPointerMove={(e) => { if (!line.current) return; line.current.points.push(at(e)); paint([...strokes, line.current]) }} onPointerUp={end} onPointerCancel={end} />
        <footer>
          <div className="inks" role="radiogroup" aria-label="Colour">{Object.entries(INKS).map(([name, c]) => <button key={c} role="radio" aria-checked={ink === c} aria-label={name} title={name} style={{ background: c }} onClick={() => setInk(c)} />)}
            <button role="radio" aria-checked={ink === '#fff'} aria-label="Eraser" title="Eraser" onClick={() => setInk('#fff')}><Eraser /></button></div>
          <input type="range" min={2} max={28} value={size} aria-label="Thickness" onChange={(e) => setSize(Number(e.target.value))} />
          <button className="icon" aria-label="Undo" title="Undo" disabled={!strokes.length} onClick={() => setStrokes((x) => x.slice(0, -1))}><Undo2 /></button>
          <span className="grow" /><Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" disabled={!strokes.length} onClick={() => paper.current!.toBlob((b) => { if (b) onDone(new File([b], 'Sketch.png', { type: 'image/png' })); onClose() })}>Add</Button>
        </footer>
      </div>
    </Overlay>
  )
}
