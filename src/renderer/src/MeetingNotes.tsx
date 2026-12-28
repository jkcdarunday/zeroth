import { useEffect, useRef, useState } from 'react'
import type { Settings } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { hear } from './voice'

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/** Writes down what is said around the computer, piece by piece, and turns it into notes at the end. The sound itself is not kept. */
export function MeetingNotes({ settings, onOpen, onEnd, onError }: { settings: Settings; onOpen(page: string): void; onEnd(): void; onError(e: unknown): void }) {
  const [level, setLevel] = useState(0), [last, setLast] = useState(''), [since, setSince] = useState(0), [busy, setBusy] = useState(false)
  const stop = useRef(new AbortController()), done = useRef<() => Promise<void>>(undefined)
  useEffect(() => {
    const mine = stop.current = new AbortController(), begun = Date.now(), lines: string[] = [], title = `Meeting, ${new Date().toLocaleString([], { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}`
    let page: string | undefined, queue: Promise<void> = Promise.resolve(), failed = 0
    const time = setInterval(() => setSince(Math.round((Date.now() - begun) / 1000)), 1000)
    const save = async (head = '') => { const text = `${head}## What was said\n\n${lines.join('\n\n')}`; if (page) await api.writePage(page, text); else page = (await api.createPage('page', title, text)).id }
    const listening = (async () => {
      while (!mine.signal.aborted) {
        const at = Math.round((Date.now() - begun) / 1000), wav = await hear(mine.signal, setLevel, settings.voice.microphone)
        // Listening goes on while this is written down.
        if (wav) queue = queue.then(async () => {
          const words = (await api.transcribe(wav)).trim()
          failed = 0
          if (!words) return
          lines.push(`**${clock(at)}** ${words}`); setLast(words); await save()
        }).catch((e) => { if (++failed > 2) { mine.abort(); onError(e) } })
      }
    })().catch((e) => { onError(e); mine.abort() })
    done.current = async () => {
      setBusy(true); mine.abort(); clearInterval(time)
      await listening; await queue
      if (lines.length) {
        const notes = await api.askPage({ kind: 'page', title, part: lines.join('\n'), wish: 'Turn this transcript of a meeting into notes in the language that was spoken: first a summary in two to four sentences, then the headings Decisions, To do (as "- [ ]" items, with who and until when if it was said) and Open questions. Leave out a heading with nothing under it, and invent nothing. Do not repeat the transcript.' }).catch((e) => { onError(e); return '' })
        await save(notes ? `${notes}\n\n` : '')
      }
      if (page) onOpen(page)
    }
    return () => { mine.abort(); clearInterval(time) }
  }, [])
  const finish = () => void done.current?.().catch(onError).finally(onEnd)
  return (
    <div className="talk-bar" role="region" aria-label="Meeting notes">
      <span className="hearing" role="status"><i className="hear" style={{ transform: `scale(${0.6 + level})` }} />{busy ? 'Writing the notes' : `Taking notes, ${clock(since)}`}</span>
      <span className="captions" translate="no">{last}</span>
      <Button className="recording" disabled={busy} onClick={finish}>{busy ? 'One moment' : 'Finish'}</Button>
    </div>
  )
}
