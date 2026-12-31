import { useEffect, useRef, useState } from 'react'
import { type FileDiff, sidesOf } from '../../shared/diff'
import type { ImageData } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { size } from './SettingsParts'
import { pictureOf, view } from './Viewer'

type Side = 'before' | 'after'
const NAMES: Record<Side, string> = { before: 'Before', after: 'After' }

/** A picture that changed: how it was and how it is, next to each other or one over the other. */
export function PictureChange({ threadId, file, folder }: { threadId: string; file: FileDiff; folder?: string }) {
  const { before, after } = sidesOf(file)
  const [found, setFound] = useState<Partial<Record<Side, ImageData>>>(), [sizes, setSizes] = useState<Partial<Record<Side, string>>>({})
  const [over, setOver] = useState(() => localStorage.getItem('pictures-over') === 'on'), [at, setAt] = useState(50)
  const [near, setNear] = useState(false), box = useRef<HTMLDivElement>(null)
  // A commit may hold hundreds of pictures, so each is fetched once it comes near.
  useEffect(() => { const o = new IntersectionObserver(([e]) => { if (e!.isIntersecting) setNear(true) }, { rootMargin: '600px 0px' }); o.observe(box.current!); return () => o.disconnect() }, [])
  useEffect(() => {
    if (!near) return
    let gone = false
    const get = (blob?: string) => (blob ? api.pictureAt(threadId, file.path, blob, folder).catch(() => undefined) : undefined)
    void Promise.all([get(before), get(after)]).then(([b, a]) => { if (!gone) { setSizes({}); setFound({ before: b, after: a }) } })
    return () => { gone = true }
  }, [near, threadId, file.path, folder, before, after])

  const sides = (['before', 'after'] as const).filter((s) => found?.[s]), both = sides.length === 2
  // One over the other says something only when both are of one size.
  const fits = both && !!sizes.before && sizes.before === sizes.after, cover = over && fits
  const pick = (on: boolean) => { setOver(on); localStorage.setItem('pictures-over', on ? 'on' : 'off') }
  const image = (s: Side, clip?: string) => <img src={pictureOf(found![s]!).src} alt={`${NAMES[s]}: ${file.path}`} draggable={false} style={clip ? { clipPath: clip } : undefined}
    onLoad={(e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; setSizes((x) => ({ ...x, [s]: `${w} × ${h}` })) }} />
  const caption = (s: Side) => <><b>{NAMES[s]}</b> <span translate="no">{[sizes[s], size(Math.floor(found![s]!.base64.length * 3 / 4))].filter(Boolean).join(' · ')}</span></>
  const slide = (e: React.PointerEvent<HTMLDivElement>) => { if (!(e.buttons & 1)) return; const r = e.currentTarget.getBoundingClientRect(); setAt(Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100))) }
  return (
    <div className="picture-change" ref={box}>
      {found && !sides.length && file.binary && <p className="hint">Binary file</p>}
      {fits && <div className="segmented" role="tablist"><Button role="tab" aria-selected={!over} onClick={() => pick(false)}>Side by side</Button><Button role="tab" aria-selected={over} onClick={() => pick(true)}>One over the other</Button></div>}
      {cover ? <>
        <div className="over" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); slide(e) }} onPointerMove={slide}>
          {image('after', `inset(0 0 0 ${at}%)`)}{image('before', `inset(0 ${100 - at}% 0 0)`)}<i style={{ left: `${at}%` }} />
        </div>
        <input type="range" min={0} max={100} value={at} aria-label="How much of the earlier picture shows" onChange={(e) => setAt(Number(e.target.value))} />
        <div className="ends">{sides.map((s) => <small key={s}>{caption(s)}</small>)}</div>
      </> : sides.length > 0 && <div className="sides">{sides.map((s, i) => (
        <figure key={s} className="picture"><button title="Look at it closely" onClick={() => view(sides.map((x) => pictureOf(found![x]!, `${NAMES[x]}: ${file.path}`)), i)}>{image(s)}</button><figcaption>{caption(s)}</figcaption></figure>
      ))}</div>}
    </div>
  )
}
