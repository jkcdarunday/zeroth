import { contextOf } from '../../shared/context'
import { ContextView } from './ContextView'
import { Camera, ArrowUp, ArrowDown, AtSign, Bot, Code, Film, CornerDownRight, FileText, FolderOpen, Gauge, Lightbulb, LoaderCircle, Mic, Paperclip, PenLine, Pencil, Plus, Repeat, SlidersHorizontal, Slash, Square, Target, Terminal, X } from 'lucide-react'
import { draftOf, keepDraft } from './drafts'
import { contextFile } from './editorContext'
import { Fragment, type RefObject, useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { EditorInfo, Goal, ImageData, RunStatus, SkillInfo, ServerPrompt, Settings, TextFile, Thread } from '../../shared/types'
import type { ModelsByProvider } from './App'
import type { ReviewComment } from './Review'
import { officeKind, officeText } from '../../shared/office'
import { byTouch } from './phoneApp'
import { api, bridge, isRemote } from './api'
import { Button } from './Button'
import { LOCAL_COMMANDS, fits } from './commands'
import { RecipeForm } from './Recipes'
import { LookContext, enterSends } from './look'
import { type Around, type Offer, mentionsFor, skillOffers } from './mentions'
import { isMedia, takeMedia } from './media'
import { Menu, MenuButton } from './Menu'
import type { NewThreadOptions } from '../../shared/api'
import { EffortPicker, ModelPicker, ModePicker, effortsFor } from './Pickers'
import { Sketch } from './Sketch'
import { inEditor } from './editorBridge'
import { keepPrompt, nextPoint, prompts } from './prompts'
import { base64Of, pictureOf, view } from './Viewer'
import { TalkButton } from './Talk'
import { type Take, record } from './voice'
import { GoalTime, StatusLine, inLine } from './StatusLine'
import { pieces, smarten } from './typing'

export { EFFORTS, MODES } from './Pickers'
const COMMANDS = ([
  ['/plan ', 'Agree on a plan before anything is changed'],
  ['/goal ', 'Keep working until a condition is met'],
  ['/goal edit ', 'Change the goal'],
  ['/goal pause', 'Pause the goal'],
  ['/goal resume', 'Resume the goal'],
  ['/goal clear', 'Remove the goal'],
  ['/review', 'Have a second agent look for problems in your uncommitted changes'],
  ['/review branch', 'The same for everything on this branch'],
  ['/review ', 'A commit, a branch to compare with, or what to look at'],
  ['/btw ', 'Ask a side question that leaves no trace in the thread'],
  ['/security ', 'Look for weaknesses: a folder, deep, changes, or new for new commits'],
  ['/schedule ', 'Repeat a message, such as: every 10m check the build'],
  ['/context', 'See what fills the context'],
  ['/compact', 'Condense earlier messages to free up context'],
  ...LOCAL_COMMANDS,
] as [string, string][]).filter(([c]) => fits(c, isRemote))

const linesOf = (s: { from: number; to: number }) => (s.to > s.from ? `${s.to - s.from + 1} lines` : '1 line')

export interface ComposerHandle { insert(text: string): void; quote(text: string): void; attach(image: ImageData, text: string): void; /** Replaces a text of the same name. */ attachText(name: string, text: string, source?: boolean): void; search(): void; background(): void; focus(): void; clear(): void; pickFiles(): void; /** Starts or ends the recording of a message. */ dictate(): void; talk(): void; /** More, less, or with 0 the next one in turn. */ effort(by: number): void; /** Sends so that a working agent reads it at once instead of later, or the reverse. */ otherWay(): void }

export function Composer({ thread, editor, run, models, voice, talk, comments, handle, around, keep, onKeep, onBackground, onClearComments, onSource, onStart, onSend, onError, onLine, onLineSettings, onChanges }: {
  handle: RefObject<ComposerHandle | null>
  thread: Thread; /** Has the same folder open. */ editor?: EditorInfo; run: { status: RunStatus }; models: ModelsByProvider; /** A speech server is set up. */ voice: boolean; /** For a spoken conversation. */ talk?: () => void
  /** Other things that can be mentioned. */ around?: Around; /** Goes on by itself while its plan is open. */ keep?: boolean; onKeep?(on: boolean): void; /** Sends, and starts another thread. */ onBackground?(): void; /** Goes to where a quote came from. */ onSource?(file: string, line?: number): void
  comments: ReviewComment[]; onClearComments(): void
  /** For the status line: saves it, opens its settings, shows the changes. */ onLine?(line: Settings['statusLine']): void; onLineSettings?(): void; onChanges?(): void
  /** Begins another chat instead of this one, which has not begun. */
  onStart?(o: NewThreadOptions): void
  onSend(text: string, images: ImageData[], queue?: boolean, files?: TextFile[]): Promise<void>; onError(e: unknown): void
}) {
  const [text, setText] = useState(() => draftOf(thread.id).text)
  const [images, setImages] = useState<ImageData[]>(() => draftOf(thread.id).images)
  const [texts, setTexts] = useState<TextFile[]>(() => draftOf(thread.id).texts)
  useEffect(() => keepDraft(thread.id, { text, images, texts }), [thread.id, text, images, texts])
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null)
  /** Where the cursor belongs after the text was changed from here; React would put it at the end. */
  const caret = useRef<number>(undefined)
  useLayoutEffect(() => { if (caret.current !== undefined) input.current?.setSelectionRange(caret.current, caret.current); caret.current = undefined }, [text])
  const running = run.status !== 'idle', shift = useRef(false)
  const { limits, sendWith, followUp, formatted, smart, spell, showContext, statusLine, efforts, fullAccess, voice: speech } = useContext(LookContext), queues = followUp === 'queue'
  const levels = effortsFor(thread.model, thread.model && models[thread.model.providerId]?.models.find((m) => m.id === thread.model!.model), limits.modelSettings, efforts)
  const update = (patch: Parameters<typeof api.updateThread>[1]) => api.updateThread(thread.id, patch).catch(onError)
  const [skills, setSkills] = useState<SkillInfo[]>([]), [offered, setOffered] = useState<ServerPrompt[]>([])
  const [mention, setMention] = useState<{ start: number; query: string; sign: '@' | '$' }>()
  const [offers, setOffers] = useState<Offer[]>([])
  const [index, setIndex] = useState(0)
  const slash = text.startsWith('/') && !/\s\S*\s|\n/.test(text)
  const asks = slash || !!mention, [recipe, setRecipe] = useState<SkillInfo>()
  useEffect(() => { if (asks) api.getSkills(thread.id).then(setSkills, onError) }, [asks, thread.id])
  useEffect(() => { if (slash) api.serverPrompts(thread.id).then(setOffered, () => {}) }, [slash, thread.id])
  useEffect(() => {
    if (!mention) return setOffers([])
    if (mention.sign === '$') { setIndex(0); return setOffers(skillOffers(mention.query, skills)) }
    let live = true
    mentionsFor(mention.query, thread, around, skills).then((f) => { if (live) { setOffers(f); setIndex(0) } }, onError)
    return () => { live = false }
  }, [mention?.query, mention?.start, thread.id, skills])
  // A draft goes on where it ended.
  useEffect(() => { const el = input.current!; el.setSelectionRange(el.value.length, el.value.length) }, [])
  useImperativeHandle(handle, () => ({
    insert: (added) => { setText((t) => (t && !/\s$/.test(t) ? `${t} ${added}` : t + added)); input.current?.focus() },
    attach: (image, note) => { setImages((x) => [...x, image]); setText((t) => `${t ? `${t.trimEnd()}\n` : ''}${note}`); input.current?.focus() },
    attachText: (name, body, source) => setTexts((x) => [...x.filter((f) => f.name !== name), ...(body ? [{ name, text: body, ...(source && { source }) }] : [])]),
    quote: (q) => { setText((t) => `${t ? `${t.trimEnd()}\n\n` : ''}${q.split('\n').map((l) => `> ${l}`).join('\n')}\n\n`); input.current?.focus() },
    focus: () => input.current?.focus(), clear: () => { setText(''); setImages([]); setTexts([]) }, pickFiles: () => picker.current?.click(),
    search: () => setSearching(true), background: () => void latest.current.background(),
    dictate: () => void latest.current.speak().catch(onError), talk: () => talk?.(),
    otherWay: () => void latest.current.otherWay(),
    effort: (by) => { const list = levels, at = list.indexOf(latest.current.effort), next = by ? list[Math.max(0, Math.min(list.length - 1, at + by))] : list[(at + 1) % list.length]; if (next) void update({ effort: next }) },
  }), [levels.join()])
  const commands = slash ? [...COMMANDS, ...skills.map((s): [string, string] => [`/${s.name} `, s.description]), ...offered.map((p): [string, string] => [`/${p.server}:${p.name} `, [p.args.length && p.args.map((a) => (a.required ? a.name : `${a.name}?`)).join(' '), p.description].filter(Boolean).join(': ')])].filter(([c]) => c.startsWith(text) && c !== text) : []
  const menu: Offer[] = mention ? offers : commands.map(([c, d]) => ({ key: c, group: '', icon: null, label: commands.some(([x]) => x === c.trimEnd()) && c.endsWith(' ') ? `${c}…` : c, note: d, text: c }))
  const pick = (o: Offer) => {
    if (mention) {
      const end = mention.start + 1 + mention.query.length, put = o.text ? `${o.text} ` : ''
      setText(text.slice(0, mention.start) + put + text.slice(end).replace(/^ /, put ? '' : ' '))
      caret.current = mention.start + put.length
      setMention(undefined)
      o.run?.()
      if (o.along) o.along().then((f) => setTexts((x) => [...x.filter((y) => y.name !== f.name), f]), onError)
    } else { const s = skills.find((x) => x.fields && o.text === `/${x.name} `); if (s) { setText(''); setRecipe(s) } else setText(o.text!) }
    setIndex(0)
    input.current?.focus()
  }
  /** Puts something at the cursor. */
  const type = (added: string) => {
    const el = input.current!, at = el.selectionStart, gap = at && !/\s/.test(text[at - 1]!) && !/\s/.test(added[0]!) ? ' ' : '', value = text.slice(0, at) + gap + added + text.slice(el.selectionEnd)
    setText(value); caret.current = at + gap.length + added.length; el.focus(); track(value, caret.current)
  }
  /** Shows file suggestions while the cursor is in a word that starts with @. */
  const track = (value: string, cursor: number) => {
    const m = /(?:^|[\s(])([@$])([\w./-]*)$/.exec(value.slice(0, cursor))
    setMention(m && !value.startsWith('!') && !/^\d/.test(m[2]!) ? { start: cursor - m[2]!.length - 1, query: m[2]!, sign: m[1] as '@' | '$' } : undefined)
  }

  const [share, setShare] = useState(() => localStorage.getItem('editor-context') !== 'off')
  const seen = share && editor ? contextFile(thread, editor) : undefined
  /** The same again would only fill the context. */
  const told = useRef('')

  /** Takes a waiting message back into the box. */
  const back = (id: string) => api.unqueue(thread.id, id).then((m) => { if (!m) return; setText((t) => (t.trim() ? `${t.trimEnd()}\n\n${m.text}` : m.text)); setImages((x) => [...x, ...(m.images ?? [])]); setTexts((x) => [...x, ...(m.files ?? [])]); input.current?.focus() }, onError)
  const nothing = !text.trim() && !images.length && !texts.length && !comments.length
  const [filling, setFilling] = useState(false)
  const submit = async (queue = queues) => {
    if (nothing) return
    if (/^\/goal(\s+edit)?$/.test(text.trim()) && goal) { setText(''); return setEditing(goal.condition) }
    const bare = /^\/([\w.-]+)$/.exec(text.trim())?.[1], asking = bare && (skills.length ? skills : await api.getSkills(thread.id).catch(() => [])).find((s) => s.name === bare && s.fields)
    if (asking) { setText(''); return setRecipe(asking) }
    if (text.trim() === '/context') { setText(''); return setFilling(true) }
    const sent = { text, images, texts }
    if (!thread.temporary) keepPrompt(text)
    old.current = undefined
    setText('')
    setImages([])
    setTexts([])
    setMention(undefined)
    if (/^!\s*\S/.test(sent.text) && !isRemote) { setRunningOwn(true); try { await api.runCommand(thread.id, sent.text.slice(1).trim()) } catch (e) { setText(sent.text); onError(e) } finally { setRunningOwn(false) } return }
    const along = seen && seen.text !== told.current && !sent.text.startsWith('/') ? [...sent.texts, seen] : sent.texts
    try { await onSend(sent.text, sent.images, queue, along.length ? along : undefined); if (along !== sent.texts) told.current = seen!.text } catch { setText(sent.text); setImages(sent.images); setTexts(sent.texts) }
  }
  const [agents, setAgents] = useState<Awaited<ReturnType<typeof api.listRoles>>>()
  const [runningOwn, setRunningOwn] = useState(false), [searching, setSearching] = useState(false), old = useRef<{ at: number; list: string[]; draft: string }>(undefined), box = useRef<HTMLDivElement>(null)
  const background = async () => { if (nothing || !onBackground) return; await submit(false); onBackground() }
  /** Files the model cannot take as they are go next to the project's own, where its tools reach them. */
  const byPath = async (f: File) => {
    const at = isRemote ? '' : bridge.pathOf?.(f) ?? ''
    if (at.startsWith(`${thread.workspace}/`)) return type(`@${at.slice(thread.workspace.length + 1)} `)
    if (f.size > 100_000_000) throw new Error(`${f.name} is too large to attach. Put it in the project and mention it with @.`)
    type(`@${await api.keepFile(thread.id, f.name, await base64Of(f))} `)
  }
  const mentionFolder = (at: string) => type(`@${at.startsWith(`${thread.workspace}/`) ? at.slice(thread.workspace.length + 1) : at}/ `)
  const addFiles = async (files: Iterable<File>) => {
    for (const f of files) {
      if (isMedia(f)) {
        const r = await takeMedia(f, models[thread.model?.providerId ?? '']?.models.find((m) => m.id === thread.model?.model), voice, thread.temporary)
        if (!r) { await byPath(f); continue }
        if (r.images) setImages((x) => [...x, ...r.images!])
        if (r.text) setTexts((x) => [...x, r.text!])
        if (r.note) onError(new Error(r.note))
        continue
      }
      if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
        if (f.size > 50_000_000) throw new Error(`${f.name} is too large to attach. Put it in the project and mention it with @.`)
        const { text: body, pages, left } = await (await import('./pdf')).readPdf(f).catch((e: Error) => { throw new Error(`${f.name} could not be read: ${e.message}`) })
        if (body) setTexts((x) => [...x, { name: f.name, text: body }])
        else setImages((x) => [...x, ...pages.map((c) => ({ mime: 'image/png', base64: c.toDataURL('image/png').split(',')[1]! }))])
        if (left) onError(new Error(`${f.name} has no text in it, so pictures of its first ${pages.length} pages are attached. The other ${left} are left out.`))
        continue
      }
      if (officeKind(f.name)) {
        if (f.size > 50_000_000) throw new Error(`${f.name} is too large to attach. Put it in the project and mention it with @.`)
        const body = await officeText(f.name, new Uint8Array(await f.arrayBuffer())).catch((e: Error) => { throw new Error(`${f.name} could not be read: ${e.message}`) })
        setTexts((x) => [...x, { name: f.name, text: body }])
        continue
      }
      if (!f.type.startsWith('image/')) {
        const body = f.size > 400_000 ? undefined : await f.text()
        if (body === undefined || body.includes('\0')) { await byPath(f); continue }
        setTexts((x) => [...x, { name: f.name, text: body }])
        continue
      }
      const bitmap = await createImageBitmap(f)
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width * scale
      canvas.height = bitmap.height * scale
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      // Photos stay photos: as PNG they would be many times larger, on their way from a phone too.
      const mime = f.type === 'image/jpeg' ? f.type : 'image/png', base64 = canvas.toDataURL(mime, .9).split(',')[1]!
      setImages((x) => [...x, { mime, base64 }])
    }
  }

  const [take, setTake] = useState<{ take: Take; since: number } | 'reading'>()
  const speak = async () => {
    if (take === 'reading') return
    if (!voice) throw new Error('Set a speech server in Settings, Voice first.')
    if (!take) {
      const own = await record(speech.microphone)
      if (speech.lower) void api.hush(true).catch(() => {})
      return setTake({ take: own, since: Date.now() })
    }
    setTake('reading')
    void api.hush(false).catch(() => {})
    try {
      const wav = await take.take.finish()
      const said = wav && (await api.transcribe(wav, false, thread.temporary))
      if (said) setText((t) => `${t && !/\s$/.test(t) ? `${t} ` : t}${said}`)
    } finally { setTake(undefined); setHeard(''); input.current?.focus() }
  }
  const latest = useRef({ speak, background, otherWay: () => submit(!queues), effort: thread.effort })
  latest.current = { speak, background, otherWay: () => submit(!queues), effort: thread.effort }
  /** The words so far, while the user is still speaking. */
  const [heard, setHeard] = useState('')
  useEffect(() => {
    if (!speech.live || typeof take !== 'object') return
    let live = true, asking = false
    const timer = setInterval(() => {
      if (asking) return
      asking = true
      void take.take.soFar().then((wav) => (wav ? api.transcribe(wav, true) : '')).then((t) => { if (live && t) setHeard(t) }, () => {}).finally(() => { asking = false })
    }, 2000)
    return () => { live = false; clearInterval(timer) }
  }, [take, speech.live])
  // Leaving the thread ends the recording.
  const open = useRef(take)
  open.current = take
  useEffect(() => () => { if (typeof open.current === 'object') { open.current.take.cancel(); void api.hush(false).catch(() => {}) } }, [])

  const goal = thread.goal
  const [editing, setEditing] = useState<string>()
  const [sketching, setSketching] = useState(false)
  const known = thread.model && models[thread.model.providerId]?.models.find((m) => m.id === thread.model!.model)
  const room = (thread.agent?.provider === thread.model?.providerId && thread.usage?.window) || (thread.model && known && contextOf(thread.model, known, limits))

  return (
    <div className="composer" data-empty={nothing}>
      {goal && (
        <div className={`goal ${goal.status}`}>
          <div>
            <strong>{{ active: 'Goal', paused: 'Goal paused', met: 'Goal met', exhausted: 'Goal stopped' }[goal.status]}</strong>
            {editing === undefined ? <Button kind="plain" title={`${goal.condition}\nClick to change it`} onClick={() => setEditing(goal.condition)}>{goal.condition}</Button>
              : <input aria-label="Goal" autoFocus value={editing} onChange={(e) => setEditing(e.target.value)} onBlur={() => setEditing(undefined)}
                onKeyDown={(e) => { if (e.key === 'Escape') setEditing(undefined); if (e.key === 'Enter' && editing.trim()) { setEditing(undefined); if (editing.trim() !== goal.condition) onSend(`/goal edit ${editing.trim()}`, []).catch(() => {}) } }} />}
            {goal.status !== 'active' && goal.lastReason && <small title={goal.lastReason}>{goal.lastReason}</small>}
          </div>
          <small className="goal-time" title={goal.since ? 'How long this goal has been active' : 'How long this goal was active'}><GoalTime goal={goal} /></small>
          <Limits goal={goal} onPick={(l) => api.goalLimits(thread.id, l).catch(onError)} />
          {goal.status === 'active' && <Button onClick={() => onSend('/goal pause', []).catch(() => {})}>Pause</Button>}
          {(goal.status === 'paused' || goal.status === 'exhausted') && <Button onClick={() => onSend('/goal resume', []).catch(() => {})}>Resume</Button>}
          <Button onClick={() => onSend('/goal clear', []).catch(() => {})}>Clear</Button>
        </div>
      )}
      {menu.length > 0 && (
        <div className={`menu ${mention ? 'offers' : ''}`} role="listbox">{menu.map((o, i) => <Fragment key={o.key}>{o.group && o.group !== menu[i - 1]?.group && <h3>{o.group}</h3>}<button ref={i === index ? (e) => e?.scrollIntoView({ block: 'nearest' }) : undefined} role="option" aria-label={mention ? o.text?.slice(1) ?? o.label : undefined} aria-selected={i === index} className={i === index ? 'on' : ''} onMouseMove={(e) => { /* Rows also slide under a mouse that lies still. */ if (e.movementX || e.movementY) setIndex(i) }} onClick={() => pick(o)}>{o.icon}<code translate="no">{o.label}</code><span>{o.note}</span></button></Fragment>)}</div>
      )}
      {thread.coming?.map((q) => (
        <div className="queued" key={q.id}>
          <CornerDownRight /><span title="The agent reads it when its current step has ended">After this step: {q.text || 'image'}</span>
          <button className="icon" aria-label="Edit waiting message" title="Edit" onClick={() => void back(q.id)}><Pencil /></button>
          <Button kind="plain" title="Ends the current step" onClick={() => api.hurry(thread.id).catch(onError)}>Read now</Button>
          <button className="icon" aria-label="Remove waiting message" title="Remove" onClick={() => api.unqueue(thread.id, q.id).catch(onError)}><X /></button></div>
      ))}
      {thread.queued.map((q, i, all) => (
        <div className="queued" key={q.id} draggable={all.length > 1} onDragStart={(e) => e.dataTransfer.setData('queued', q.id)} onDragOver={(e) => { if (e.dataTransfer.types.includes('queued')) e.preventDefault() }}
          onDrop={(e) => { const from = e.dataTransfer.getData('queued'), ids = all.map((x) => x.id).filter((x) => x !== from); if (!from || from === q.id) return; e.preventDefault(); ids.splice(i, 0, from); void api.arrangeQueue(thread.id, ids).catch(onError) }}>
          <CornerDownRight /><span>Next: {q.text || 'image'}</span>
          {i > 0 && <button className="icon" aria-label="Move up" title="Earlier" onClick={() => { const ids = all.map((x) => x.id); ids.splice(i - 1, 0, ...ids.splice(i, 1)); void api.arrangeQueue(thread.id, ids).catch(onError) }}><ArrowUp /></button>}
          {i < all.length - 1 && <button className="icon" aria-label="Move down" title="Later" onClick={() => { const ids = all.map((x) => x.id); ids.splice(i + 1, 0, ...ids.splice(i, 1)); void api.arrangeQueue(thread.id, ids).catch(onError) }}><ArrowDown /></button>}
          <button className="icon" aria-label="Edit queued message" title="Edit" onClick={() => void back(q.id)}><Pencil /></button>
          <Button kind="plain" onClick={() => api.unqueue(thread.id, q.id).then((m) => m && onSend(m.text, m.images ?? [], false, m.files)).catch(onError)}>Send now</Button>
          <button className="icon" aria-label="Remove queued message" title="Remove" onClick={() => api.unqueue(thread.id, q.id).catch(onError)}><X /></button></div>
      ))}
      {comments.length > 0 && (
        <div className="queued" title={comments.map((c) => `${c.file}:${c.line} ${c.text}`).join('\n')}>
          <span>{comments.length} comment{comments.length > 1 ? 's' : ''} will be sent with your message</span><Button aria-label="Discard comments" onClick={onClearComments}>×</Button>
        </div>
      )}
      {agents && <Menu above at={box.current!} label="Work as an agent" onClose={() => setAgents(undefined)} items={[{ label: 'As usual', on: !thread.role, run: () => void api.setRole(thread.id).catch(onError) }, ...agents.map((r) => ({ label: r.name, own: true, note: [r.description, r.model].filter(Boolean).join(' · '), on: r.name === thread.role, run: () => void api.setRole(thread.id, r.name).catch(onError) }))]} />}
      {sketching && <Sketch onDone={(f) => void addFiles([f]).catch(onError)} onClose={() => { setSketching(false); input.current?.focus() }} />}
      {searching && <Menu above at={box.current!} label="Earlier messages" search="Search what you sent before" onClose={() => setSearching(false)} items={prompts().slice(0, 200).map((p) => ({ label: p.replace(/\s+/g, ' ').slice(0, 160), own: true, run: () => { setText(p); setTimeout(() => input.current?.focus(), 0) } }))} />}
      <div className={`box ${text.startsWith('!') && !isRemote ? 'shell' : ''}`} ref={box}>
        {images.length > 0 && <div className="attached">{images.map((img, i) => (
          <span key={i} className="pill">{!img.mime.startsWith('image/') ? <span className="media">{img.mime.startsWith('audio/') ? <Mic /> : <Film />}{img.name}</span> : <button title="Look at it closely" onClick={() => view(images.map((x) => pictureOf(x, 'Attachment')), i)}><img src={`data:${img.mime};base64,${img.base64}`} alt="Attachment" /></button>}<button className="icon" aria-label="Remove the picture" title="Remove" onClick={() => setImages(images.filter((_, j) => j !== i))}><X /></button></span>
        ))}</div>}
        {texts.length > 0 && <div className="attached">{texts.map((f, i) => <span key={i} className="pill"><MenuButton icon={<FileText />} label={f.name} title={f.text.slice(0, 600)} items={() => { const at = /^(.+?)(?::(\d+)(?:-\d+)?)?$/.exec(f.name)!; return [f.source && onSource ? { label: 'Go to where it is from', run: () => onSource(at[1]!, at[2] ? Number(at[2]) : undefined) } : undefined, f.name.startsWith('Pasted text') ? { label: 'Put into the message as text', run: () => { setTexts(texts.filter((_, j) => j !== i)); type(f.text) } } : undefined, { label: 'Copy', run: () => void navigator.clipboard.writeText(f.text) }, { title: `${f.text.length.toLocaleString()} characters` }] }}>{f.name}</MenuButton><button className="icon" aria-label={`Remove ${f.name}`} title="Remove" onClick={() => setTexts(texts.filter((_, j) => j !== i))}><X /></button></span>)}</div>}
        {heard && <p className="heard" translate="no">{heard}</p>}
        <div className="typed">{formatted && !!text && <div aria-hidden translate="no">{pieces(text).map((p, i) => (p.kind ? <span key={i} className={p.kind}>{p.text}</span> : p.text))}{'\n'}</div>}
        <textarea ref={input} className={formatted ? 'over' : ''} spellCheck={!!spell} aria-label="Message" value={text} rows={2} autoFocus={!byTouch()}
          placeholder={running ? (queues ? 'Add a message for after this run' : 'Add a message for the agent to read next') : thread.planning ? 'Describe the task, or what to change in the plan' : thread.noTools ? 'Write a message' : byTouch() ? 'Describe a task' : 'Describe a task. / for commands, @ for tools and files'}
          onScroll={(e) => { const under = e.currentTarget.previousElementSibling; if (under) under.scrollTop = e.currentTarget.scrollTop }}
          onChange={(e) => {
            const field = e.target, typed = smart && (e.nativeEvent as InputEvent).inputType === 'insertText' ? smarten(field.value, field.selectionStart) : undefined
            const value = typed?.text ?? field.value, at = typed?.at ?? field.selectionStart
            setText(value); setIndex(0); track(value, at)
            caret.current = typed && at
          }}
          onBlur={() => setTimeout(() => { if (document.activeElement !== input.current) setMention(undefined) }, 200)}
          onPaste={(e) => {
            if (e.clipboardData.files.length) { e.preventDefault(); return void addFiles(e.clipboardData.files).catch(onError) }
            // Long text would hide the message itself. With Shift it goes in as it is.
            const pasted = e.clipboardData.getData('text/plain')
            if (!shift.current && (pasted.length > 4000 || pasted.split('\n').length > 60)) { e.preventDefault(); setTexts((x) => { const n = x.filter((f) => f.name.startsWith('Pasted text')).length; return [...x, { name: `Pasted text${n ? ` ${n + 1}` : ''}`, text: pasted }] }) }
          }}
          onKeyUp={(e) => (shift.current = e.shiftKey)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            const folders = [...e.dataTransfer.items].flatMap((i) => { const entry = i.webkitGetAsEntry?.(), f = i.getAsFile(); return entry?.isDirectory && f ? [f] : [] })
            if (folders.length) return folders.forEach((f) => mentionFolder(bridge.pathOf?.(f) ?? f.name))
            const words = e.dataTransfer.getData('text/plain')
            if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files).catch(onError); else if (words) type(words)
          }}
          onKeyDown={(e) => {
            shift.current = e.shiftKey
            if (menu.length) {
              const move = { ArrowDown: 1, ArrowUp: -1 }[e.key]
              if (move) { e.preventDefault(); return setIndex((index + move + menu.length) % menu.length) }
              // A complete command is sent; a half-typed one is completed.
              const complete = !mention && [...COMMANDS.map(([c]) => c), ...skills.map((s) => `/${s.name}`)].some((c) => c.trim() === text.trim())
              if (e.key === 'Tab' || (e.key === 'Enter' && !complete)) { e.preventDefault(); return pick(menu[index]!) }
              if (e.key === 'Escape') return mention ? setMention(undefined) : undefined
            }
            // Through earlier messages, as in a terminal, while the cursor stands at the edge and nothing else was typed.
            const by = { ArrowUp: 1, ArrowDown: -1 }[e.key], going = old.current && old.current.list[old.current.at] === text
            if (by && !e.shiftKey && !e.altKey && (going || (by === 1 && !text.trim()))) {
              const mine = thread.messages.filter((m) => m.role === 'user' && !m.synthetic && m.text.trim()).map((m) => m.text).toReversed()
              const now = going ? old.current! : { at: -1, list: [...new Set([...mine, ...prompts()])], draft: text }, at = now.at + by
              if (at < now.list.length) { e.preventDefault(); old.current = at < 0 ? undefined : { ...now, at }; const next = at < 0 ? now.draft : now.list[at]!; caret.current = next.length; return setText(next) }
            }
            if (e.key === 'r' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) { e.preventDefault(); return setSearching(true) }
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.shiftKey && onBackground) { e.preventDefault(); return void background() }
            const send = enterSends(e, sendWith, text)
            if (send) { e.preventDefault(); return void submit((send === 'other') !== queues) }
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
              const at = e.currentTarget.selectionStart, from = text.lastIndexOf('\n', at - 1) + 1, next = nextPoint(text.slice(from, at))
              if (next) { e.preventDefault(); if ('cut' in next) { setText(text.slice(0, from) + text.slice(at)); caret.current = from } else { setText(`${text.slice(0, at)}\n${next.add}${text.slice(at)}`); caret.current = at + 1 + next.add.length } }
            }
          }} /></div>
        <div className="controls">
          <MenuButton icon={<Plus />} className="icon" label="Add" title="Add files and more" above items={() => [
            { label: 'Attach files', note: 'Pictures, documents, anything', icon: <Paperclip />, run: () => picker.current!.click() },
            byTouch() && { label: 'Take a photo', icon: <Camera />, run: () => camera.current!.click() },
            !isRemote && !inEditor && !thread.webOnly && { label: 'Mention a folder', note: 'The agent looks into it itself', icon: <FolderOpen />, run: () => void api.pickFolder().then((at) => at && mentionFolder(at), onError) },
            { label: 'Draw a sketch', icon: <PenLine />, run: () => setSketching(true) },
            !thread.noTools && { label: 'Mention', note: 'Tools, files, threads, skills, pages, terminals', icon: <AtSign />, run: () => type('@') }, { label: 'Commands', icon: <Slash />, off: !!text.trim(), run: () => type('/') }, !isRemote && !thread.webOnly && { label: 'Run a command yourself', icon: <Terminal />, off: !!text.trim(), run: () => type('!') }, '-',
            !thread.noTools && { label: 'Plan first', note: 'Nothing changes until you agree', icon: <Lightbulb />, on: !!thread.planning, run: () => void update({ planning: !thread.planning }) },
            !thread.noTools && { label: 'Set a goal', note: 'Works until it is met', icon: <Target />, run: () => { setText(`/goal ${text.trim()}`); input.current?.focus() } },
            !thread.noTools && { label: 'Work as an agent', note: thread.role ? `Now: ${thread.role}` : 'With the instructions and limits of an agent file', icon: <Bot />, off: run.status !== 'idle', run: () => void api.listRoles(thread.id).then(setAgents, onError) },
            !thread.webOnly && { label: 'Preset', note: thread.preset ? `Now: ${thread.preset}` : 'Instructions and sampling under one name', icon: <SlidersHorizontal />, items: [{ label: 'None', on: !thread.preset, run: () => void update({ preset: undefined }) }, ...limits.presets.map((p) => ({ label: p.name, own: true, on: p.name === thread.preset, run: () => void update({ preset: p.name }) })), ...(around ? ['-' as const, { label: 'Change them', run: () => around.onSetUp('configuration') }] : [])] },
            !!onKeep && !thread.noTools && { label: 'Keep going', note: 'This thread goes on by itself until nothing is left to do', icon: <Repeat />, on: !!keep, run: () => onKeep(!keep) },
          ]} />
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="Photo" onChange={(e) => { const chosen = [...e.target.files!]; e.target.value = ''; addFiles(chosen).catch(onError) }} />
          <input ref={picker} type="file" multiple hidden onChange={(e) => { const chosen = [...e.target.files!]; e.target.value = ''; addFiles(chosen).catch(onError) }} />
          <ModePicker thread={thread} onStart={thread.messages.length || thread.parentId ? undefined : onStart} onPick={(approvalMode, profile) => void update({ approvalMode, profile })} />
          {thread.planning && <Button title="The agent only plans until you approve. Click to turn this off." className="planning" onClick={() => update({ planning: false })}>Plan first ×</Button>}
          {editor && <button className={`context ${share ? 'on' : ''}`} aria-pressed={share} title={share ? (seen ? `Goes along with your message:\n${seen.text.slice(0, 600)}` : `Nothing of this project is open in ${editor.name}`) : `Let the agent know what is open in ${editor.name}`}
            onClick={() => { setShare(!share); localStorage.setItem('editor-context', share ? 'off' : 'on') }}><Code /><span>{editor.context?.selection && share && seen ? linesOf(editor.context.selection) : 'Editor'}</span></button>}
          <span className="grow" />
          {showContext && thread.usage && !inLine(statusLine, 'context') && <Button className="flat" title="Tokens in context. See what fills it" onClick={() => setFilling(true)}>{Math.round((thread.usage.promptTokens + thread.usage.outputTokens) / 1000)}k{known?.contextWindow ? ` / ${Math.round(room! / 1000)}k` : ''}</Button>}
          <ModelPicker thread={thread} models={models} onPick={(model) => void update({ model })} />
          <EffortPicker thread={thread} efforts={levels} onPick={(effort) => void update({ effort })} />
          {voice && !!navigator.mediaDevices && (typeof take === 'object'
            ? <><button className="recording" onClick={() => speak().catch(onError)}>Listening <Clock since={take.since} /> · Done</button><Button onClick={() => { take.take.cancel(); void api.hush(false).catch(() => {}); setTake(undefined); setHeard('') }}>Cancel</Button></>
            : <button className="icon" disabled={!!take} aria-label={take ? 'Writing it down' : 'Speak'} title="Speak your message" onClick={() => speak().catch(onError)}>{take ? <LoaderCircle className="spin" /> : <Mic />}</button>)}
          {talk && voice && !!navigator.mediaDevices && !take && <TalkButton onTalk={talk} />}
          {runningOwn && <LoaderCircle className="spin" />}
          {running && !nothing && <button className="whole" title={`${queues ? 'The agent reads it right away' : 'Send after the current run ends'} (Alt+Enter)`} onClick={() => submit(!queues)}>{queues ? 'Send now' : 'Queue'}</button>}
          {running && <button className="round stop" aria-label="Stop" title="Stop" onClick={() => api.stop(thread.id).catch(onError)}><Square /></button>}
          {(!running || !nothing) && <button className="round primary" aria-label="Send" title={`Send${sendWith === 'mod' || (sendWith === 'lines' && text.includes('\n')) ? ' (Ctrl+Enter)' : ''}${running && queues ? ' after the current run' : ''}`} disabled={nothing} onClick={() => submit()}><ArrowUp /></button>}
        </div>
      </div>
      {statusLine.on && <StatusLine thread={thread} run={run} window={room ?? 0} onChange={onLine} onSettings={onLineSettings} onChanges={onChanges} onContext={() => setFilling(true)} />}
      {recipe && <RecipeForm recipe={recipe} onClose={() => setRecipe(undefined)} onDone={(t) => { setRecipe(undefined); void onSend(t, []).catch(() => setText(t)) }} />}
      {filling && <ContextView thread={thread} window={room ?? 0} idle={!running} onCompact={() => onSend('/compact', [])} onClose={() => setFilling(false)} />}
    </div>
  )
}

function Clock({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [])
  const s = Math.max(0, Math.floor((now - since) / 1000))
  return <>{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</>
}

/** How long the agent may work on its goal. */
function Limits({ goal, onPick }: { goal: Goal; onPick(l: { maxTurns?: number; maxTokens?: number; maxMinutes?: number }): void }) {
  const { maxTurns, maxTokens, maxMinutes } = goal, set = (l: Parameters<typeof onPick>[0]) => onPick({ maxTurns, maxTokens, maxMinutes, ...l })
  const spent = [goal.status === 'active' || goal.turns ? `${goal.turns}/${maxTurns}` : '', maxTokens ? `${Math.round((goal.tokens ?? 0) / 1000)}k/${maxTokens / 1000}k` : '', maxMinutes ? `${Math.floor((goal.ms ?? 0) / 60_000)}/${maxMinutes} min` : ''].filter(Boolean).join(' · ')
  return <MenuButton icon={<Gauge />} className="flat" label="Limits of the goal" title="How long it may work" above items={() => [
    { title: 'Time it may work' }, ...[undefined, 10, 30, 60, 240, 720].map((m) => ({ label: m ? (m < 60 ? `${m} minutes` : `${m / 60} hour${m > 60 ? 's' : ''}`) : 'No limit', on: m === maxMinutes, run: () => set({ maxMinutes: m }) })),
    { title: 'Tokens it may write' }, ...[undefined, 20_000, 100_000, 500_000].map((n) => ({ label: n ? `${n / 1000}k tokens` : 'No limit', on: n === maxTokens, run: () => set({ maxTokens: n }) })),
    { title: 'Times it goes on by itself' }, ...[10, 25, 50, 200].map((n) => ({ label: String(n), on: n === maxTurns, run: () => set({ maxTurns: n }) })),
  ]}>{spent}</MenuButton>
}
