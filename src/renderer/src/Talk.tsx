import { AudioLines, Mic, MicOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ApprovalRequest, ImageData, RunStatus, Settings, ThreadMeta } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { hear, say } from './voice'

const SAYS = { hear: 'Listening', read: 'Writing it down', work: 'Working, and listening', say: 'Speaking', wait: 'Needs you', mute: 'Microphone off' }
type Stage = keyof typeof SAYS
const YES = /^\W*(yes|yeah|yep|sure|ok|okay|allow( it)?|do it|go ahead|approve|ja|oui|sí|si|sim|да|はい|是)\b/i, NO = /^\W*(no|nope|don'?t|deny|refuse|cancel|nein|non|não|нет|いいえ|不)\b/i

export const TalkButton = ({ onTalk }: { onTalk(): void }) => <button className="icon" aria-label="Talk" title="Talk with the agent: it listens, works and reads its reply out" onClick={onTalk}><AudioLines /></button>

/** Talking with the agent in turns: it listens, works, and reads its reply out. Goes on while other threads are looked at. */
export function Talk({ threadId, threads, statuses, approvals, settings, onThread, onEnd, onError }: {
  threadId: string; threads: ThreadMeta[]; statuses: Record<string, { status: RunStatus }>; approvals: ApprovalRequest[]; settings: Settings
  /** The conversation goes on in another thread. */ onThread(id: string): void; onEnd(): void; onError(e: unknown): void
}) {
  const [stage, setStage] = useState<Stage>('hear'), [level, setLevel] = useState(0), [caption, setCaption] = useState<{ you?: string; it?: string }>({}), [muted, setMuted] = useState(false)
  const now = useRef({ threadId, threads, statuses, approvals, settings, muted })
  now.current = { threadId, threads, statuses, approvals, settings, muted }
  const stop = useRef<AbortController>(undefined), speech = useRef<AbortController>(undefined), listening = useRef<AbortController>(undefined)
  const until = async (test: () => boolean, signal: AbortSignal) => { while (!signal.aborted && !test()) await new Promise((r) => setTimeout(r, 100)) }
  const running = () => (now.current.statuses[now.current.threadId]?.status ?? 'idle') !== 'idle'
  const waiting = () => now.current.approvals.find((a) => a.threadId === now.current.threadId)
  /** What was said, or nothing when it was stopped. */
  const listen = async (signal: AbortSignal, onSpeech?: () => void): Promise<string | undefined> => {
    while (!signal.aborted) {
      if (now.current.muted) { setStage('mute'); await until(() => !now.current.muted, signal); continue }
      const mine = listening.current = new AbortController(), off = () => mine.abort()
      signal.addEventListener('abort', off, { once: true })
      const wav = await hear(mine.signal, setLevel, now.current.settings.voice.microphone, onSpeech).finally(() => signal.removeEventListener('abort', off))
      if (!wav) continue
      if (!onSpeech) setStage('read')
      const words = await api.transcribe(wav, false, now.current.threads.some((t) => t.id === now.current.threadId && t.temporary))
      if (words.trim()) return words.trim()
    }
    return undefined
  }
  /** Reads out. Whoever speaks over it is listened to instead. */
  const out = async (text: string, signal: AbortSignal): Promise<string | undefined> => {
    const { voice, voiceServer } = now.current.settings
    setStage('say'); setCaption((c) => ({ ...c, it: text.slice(0, 400) }))
    const mine = speech.current = new AbortController(), ear = new AbortController(), end = () => { mine.abort(); ear.abort() }
    signal.addEventListener('abort', end, { once: true })
    let cut = false
    const over = voice.interrupt ? listen(ear.signal, () => { cut = true; mine.abort() }).catch(() => undefined) : undefined
    try { await say(text, mine.signal, voiceServer.url ? (t) => api.speak(t) : undefined, { voice: voiceServer.voice, speed: voice.speed }) } finally { if (!cut) ear.abort(); signal.removeEventListener('abort', end) }
    if (cut) { setStage('hear'); return over }
    return undefined
  }
  /** Things meant for the app rather than for the agent. */
  const command = async (words: string, signal: AbortSignal): Promise<boolean> => {
    const w = words.replace(/[.!?\s]+$/, ''), list = now.current.threads.filter((t) => !t.parentId && !t.archived)
    if (/^(stop listening|goodbye|bye|end( the)? (call|conversation))$/i.test(w)) { onEnd(); return true }
    if (/^(new|start a new) (chat|thread|conversation)$/i.test(w)) { const t = await api.createThread(''); onThread(t.id); await out('A new chat. What is it about?', signal); return true }
    if (/^what('s| is)? (is )?(running|going on|everyone doing|working)( now)?$/i.test(w)) { const busy = list.filter((t) => (now.current.statuses[t.id]?.status ?? 'idle') !== 'idle'), asks = list.filter((t) => now.current.approvals.some((a) => a.threadId === t.id)); await out(busy.length ? `At work: ${busy.map((t) => t.title).join(', ')}.${asks.length ? ` Waiting for you: ${asks.map((t) => t.title).join(', ')}.` : ''}` : 'Nothing is running.', signal); return true }
    const to = /^(?:switch|go|change|move) to (?:the )?(?:(?:thread|chat) )?(.+?)(?: thread| chat)?$/i.exec(w)?.[1]?.toLowerCase()
    const hit = to && (list.find((t) => t.title.toLowerCase() === to) ?? list.find((t) => t.title.toLowerCase().includes(to)))
    if (hit) { onThread(hit.id); await out(`Now in ${hit.title}.`, signal); return true }
    return false
  }
  const send = async (words: string, queue: boolean) => {
    setCaption({ you: words })
    const images: ImageData[] = []
    if (/\b(look at (this|my screen|the screen|what i)|on my screen|see (this|my screen)|schau(e)? (dir )?(das|meinen bildschirm)|regarde (ça|mon écran)|mira (esto|mi pantalla))\b/i.test(words)) { const i = await api.appshot(true).catch(() => undefined); if (i) images.push(i) }
    await api.send(now.current.threadId, words, images, { queue })
  }
  useEffect(() => {
    const { signal } = (stop.current = new AbortController()), { voice } = now.current.settings
    if (voice.lower) void api.hush(true, true).catch(() => {})
    void (async () => {
      let words: string | undefined
      while (!signal.aborted) {
        if (!words) { setStage('hear'); words = await listen(signal) }
        if (!words || signal.aborted) continue
        const said = words
        words = undefined
        if (await command(said, signal)) continue
        const id = now.current.threadId, before = (await api.getThread(id)).thread.messages.length
        await send(said, false)
        setStage('work')
        // Taking up the work can take a moment.
        const since = Date.now()
        await until(() => running() || Date.now() - since > 1500, signal)
        // What is said meanwhile reaches the agent at its next step; "stop" ends its work.
        let working = new AbortController()
        const aside = async (mine: AbortController) => {
          while (!mine.signal.aborted) {
            const more = await listen(mine.signal)
            if (!more || mine.signal.aborted) return
            if (/^\W*(stop|halt|stopp|arrête|alto|para)\b\W*(it|that|now|please)?\W*$/i.test(more)) await api.stop(id)
            else await send(more, false)
            setStage('work')
          }
        }
        const stopped = () => working.abort()
        signal.addEventListener('abort', stopped)
        let ears = aside(working).catch(() => {})
        while (!signal.aborted && running() && now.current.threadId === id) {
          const asks = waiting()
          if (asks) {
            working.abort(); await ears
            let answer = await out(`I need your answer. ${asks.title}${now.current.settings.voice.approve ? '. Yes or no?' : ''}`, signal)
            setStage('wait')
            while (!signal.aborted && waiting()?.id === asks.id) {
              if (!now.current.settings.voice.approve || asks.tool === 'ask_user') { await until(() => waiting()?.id !== asks.id, signal); break }
              const quiet = new AbortController(), off = () => quiet.abort(), clock = setInterval(() => { if (waiting()?.id !== asks.id) quiet.abort() }, 200)
              signal.addEventListener('abort', off, { once: true })
              answer ??= await listen(quiet.signal).finally(() => { clearInterval(clock); signal.removeEventListener('abort', off) })
              if (answer && waiting()?.id === asks.id) { setCaption((c) => ({ ...c, you: answer })); if (YES.test(answer)) await api.resolveApproval(asks.id, 'once'); else if (NO.test(answer)) await api.resolveApproval(asks.id, 'deny', answer.length > 6 ? answer : undefined); else { answer = await out('Please say yes or no.', signal); continue } await until(() => waiting()?.id !== asks.id, signal) }
              answer = undefined
            }
            if (signal.aborted) break
            setStage('work')
            working = new AbortController()
            ears = aside(working).catch(() => {})
          }
          await new Promise((r) => setTimeout(r, 100))
        }
        working.abort()
        await ears
        signal.removeEventListener('abort', stopped)
        if (signal.aborted || now.current.threadId !== id) continue
        const reply = (await api.getThread(id)).thread.messages.slice(before).findLast((m) => m.role === 'assistant' && m.text.trim())
        if (reply) words = await out(reply.text, signal)
      }
    })().catch((e) => { if (!signal.aborted) { onError(e); onEnd() } })
    return () => { void api.hush(false).catch(() => {}); stop.current?.abort(); speech.current?.abort() }
  }, [])
  const title = threads.find((t) => t.id === threadId)?.title
  return (
    <div className="talk-bar" role="region" aria-label="Spoken conversation">
      <span className="hearing" role="status"><i style={{ transform: `scale(${stage === 'hear' ? 0.6 + level : 1})` }} className={stage} />{SAYS[stage]}</span>
      <span className="captions" translate="no" title={title}>{settings.voice.captions && (caption.it ?? caption.you ?? title)}</span>
      {stage === 'say' && <Button onClick={() => speech.current?.abort()}>Skip</Button>}
      <button className="icon" aria-label={muted ? 'Microphone on' : 'Microphone off'} title={muted ? 'Microphone on' : 'Microphone off'} aria-pressed={muted} onClick={() => { if (!muted) listening.current?.abort(); setMuted(!muted) }}>{muted ? <MicOff /> : <Mic />}</button>
      <Button className="recording" onClick={onEnd}>End</Button>
    </div>
  )
}
