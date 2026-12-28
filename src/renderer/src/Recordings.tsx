import { useEffect, useRef, useState } from 'react'
import type { ImageData, Recording } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

/** Plays what the agent did in the browser. */
export function Recordings({ threadId, onMark, onClose, onError }: { threadId: string; onMark(image: ImageData): void; onClose(): void; onError(e: unknown): void }) {
  const [list, setList] = useState<Recording[]>()
  const [chosen, setChosen] = useState<Recording>()
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [src, setSrc] = useState<string>()
  const [saving, setSaving] = useState(false)
  const cache = useRef(new Map<number, Promise<string>>())
  useEffect(() => { api.recordings(threadId).then((l) => { setList(l); setChosen(l[0]) }, onError) }, [threadId, onError])
  const pictures = chosen ? chosen.times.slice(0, -1) : []
  const end = chosen?.times.at(-1) ?? 0
  const at = Math.max(0, pictures.findLastIndex((t) => t <= time))
  const picture = (n: number) => {
    let p = cache.current.get(n)
    if (!p) cache.current.set(n, (p = api.recordingFrame(threadId, chosen!.id, n)))
    return p
  }
  useEffect(() => { cache.current.clear(); setTime(0); setPlaying(false) }, [chosen])
  useEffect(() => {
    if (!chosen) return
    let live = true
    picture(at).then((b) => live && setSrc(b), onError)
    if (at + 1 < pictures.length) void picture(at + 1).catch(() => {})
    return () => { live = false }
  }, [chosen, at])
  useEffect(() => {
    if (!playing) return
    let last = performance.now(), frame = 0
    const step = (now: number) => {
      const by = now - last; last = now
      setTime((t) => { if (t + by >= end) { setPlaying(false); return end } return t + by })
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [playing, end])
  const save = async () => {
    setSaving(true)
    try {
      const images = await Promise.all(pictures.map(async (_, i) => { const img = new Image(); img.src = `data:image/jpeg;base64,${await picture(i)}`; await img.decode(); return img }))
      const canvas = Object.assign(document.createElement('canvas'), { width: images[0]!.naturalWidth, height: images[0]!.naturalHeight })
      const g = canvas.getContext('2d')!
      const recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: 'video/webm' })
      const parts: Blob[] = []
      recorder.ondataavailable = (e) => parts.push(e.data)
      const stopped = new Promise((r) => { recorder.onstop = r })
      recorder.start()
      // Recorders work in real time, so the video runs four times as fast to keep the wait short.
      for (const [i, img] of images.entries()) { g.drawImage(img, 0, 0, canvas.width, canvas.height); await new Promise((r) => setTimeout(r, Math.max(40, Math.min(3000, chosen!.times[i + 1]! - pictures[i]!) / 4))) }
      recorder.stop()
      await stopped
      const bytes = new Uint8Array(await new Blob(parts).arrayBuffer())
      let text = ''
      for (let i = 0; i < bytes.length; i += 32_768) text += String.fromCharCode(...bytes.subarray(i, i + 32_768))
      await api.saveAs('recording.webm', btoa(text))
    } catch (e) { onError(e) }
    setSaving(false)
  }
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="dialog annotate" role="dialog" aria-label="Recordings">
        {!list ? null : !chosen ? <p className="hint">Nothing has been recorded in this thread yet.</p> : <>
          <div className="film">{src && <img src={`data:image/jpeg;base64,${src}`} alt={`Browser after ${clock(time)}`} />}</div>
          <div className="row middle">
            <Button aria-label={playing ? 'Pause' : 'Play'} onClick={() => { if (time >= end) setTime(0); setPlaying(!playing) }}>{playing ? '❚❚' : '▶'}</Button>
            <input className="grow" type="range" aria-label="Position" min={0} max={end} value={time} onChange={(e) => { setPlaying(false); setTime(Number(e.target.value)) }} />
            <small>{clock(time)} / {clock(end)}</small>
          </div>
        </>}
        <div className="row">
          {list && list.length > 1 && <select aria-label="Recording" value={chosen?.id} onChange={(e) => setChosen(list.find((r) => r.id === e.target.value))}>{list.map((r) => <option key={r.id} value={r.id}>{new Date(r.at).toLocaleString()} ({clock(r.times.at(-1)!)})</option>)}</select>}
          <span className="grow" />
          {chosen && <Button disabled={!src} onClick={() => onMark({ mime: 'image/jpeg', base64: src! })}>Comment on this picture</Button>}
          {chosen && <Button disabled={saving} title="Four times as fast as it happened" onClick={save}>{saving ? 'Saving…' : 'Save as video'}</Button>}
          <Button onClick={onClose}>Close</Button>
        </div>
      </div>
    </div>
  )
}
