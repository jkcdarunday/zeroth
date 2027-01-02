import DOMPurify from 'dompurify'
import { Marked } from 'marked'
import { math } from './math'
import { ArrowDown, Check, ChevronLeft, ChevronRight, CircleAlert, Copy, Ellipsis, FileText, GitFork, Globe, LoaderCircle, RotateCcw, Undo2, CornerDownLeft, MessagesSquare } from 'lucide-react'
import { Fragment, type ReactNode, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Ticking } from './time'
import { cover } from '../../shared/secrets'
import type { ImageData, ApprovalDecision, ApprovalRequest, Message, RunStatus, Thread, ThreadMeta, ToolCall, Sender } from '../../shared/types'
import { api } from './api'
import { Diagram, PageBlock } from './Blocks'
import { Button } from './Button'
import { toBox } from './focus'
import { escape, langName, langOf, paint, paintLines } from './code'
import { Made, madeIn } from './Made'
import { MenuButton } from './Menu'
import { cut, pictureOf, view as viewPictures } from './Viewer'
import { LookContext, enterSends } from './look'
import { pieces } from './typing'
import { type AppActions, McpApp } from './McpApp'

type Children = Map<string, { meta: ThreadMeta; running: boolean }>

/** In streamer mode keys, passwords and addresses are covered wherever a thread shows them. */
export const useCover = () => (useContext(LookContext).streamer ? cover : (s: string) => s)
/** What the agent worked on, for opening it. */
const FILE_TOOLS = new Set(['read_file', 'write_file', 'edit_file', 'make_document', 'generate_image'])

const LABEL: Record<RunStatus, string> = {
  idle: '', queued: 'Waiting for the model server', thinking: 'Working', writing: 'Writing', tool: 'Running', approval: 'Waiting for your approval',
  compacting: 'Condensing earlier messages', setup: 'Running the setup script', download: 'Downloading the model', loading: 'Loading the model',
}

/** Where the user was reading in threads that are not at their end, until Zeroth is closed. */
const places = new Map<string, number>()

export function Timeline({ thread, run, error, subagents, actions, onError, onOpenThread, onShowPlan, onShowChanges, onQuote, onMark }: {
  actions: AppActions
  subagents: Children; onShowPlan(): void; onShowChanges?(): void; onQuote(text: string): void; onMark?(image: ImageData): void
  thread: Thread; run: { status: RunStatus; detail?: string }; error?: string; onError(e: unknown): void; onOpenThread(id: string): void
}) {
  const box = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const lastTop = useRef(0)
  const [away, setAway] = useState(false)
  useLayoutEffect(() => {
    const el = box.current!, place = places.get(thread.id)
    pinned.current = place === undefined
    el.scrollTop = lastTop.current = place ?? el.scrollHeight
    setAway(place !== undefined)
  }, [thread.id])
  // Follows new text and late-loading images alike, unless the user scrolled up.
  useLayoutEffect(() => {
    const el = box.current!
    const watch = new ResizeObserver(() => { if (pinned.current) el.scrollTop = el.scrollHeight })
    watch.observe(el)
    watch.observe(el.firstElementChild!)
    return () => watch.disconnect()
  }, [])
  const [selected, setSelected] = useState<{ text: string; x: number; y: number }>()
  const results = useMemo(() => {
    const map = new Map<string, { result: Message; image?: Message }>()
    let image: Message | undefined
    for (const m of thread.messages.toReversed()) {
      if (m.synthetic === 'image') image = m
      else if (m.role === 'tool') map.set(m.toolCallId!, { result: m, image })
      else image = undefined
    }
    return map
  }, [thread.messages])

  /** What the user wrote, as marks at the edge to jump to. */
  const marks = useMemo(() => thread.messages.filter((m) => m.role === 'user' && !m.synthetic), [thread.messages])
  const turns = useMemo(() => turnsOf(thread.messages), [thread.messages])
  const view = (c: ToolCall) => { const app = results.get(c.id)?.result.app; return app && <McpApp key={c.id} threadId={thread.id} call={c} app={app} actions={actions} /> }
  // A view stays in one place, or it would start over whenever the steps are folded.
  const row = (c: ToolCall) => <ToolRow key={c.id} call={c} result={results.get(c.id)?.result} image={results.get(c.id)?.image} child={subagents.get(c.id)?.meta} childRunning={subagents.get(c.id)?.running} onOpenThread={onOpenThread} onShowPlan={onShowPlan} />
  const condensed = <details className="condensed"><summary>Earlier messages were condensed for the model</summary><Markdown text={thread.summary ?? ''} /></details>
  const show = (i: number, sources: Source[] = []) => {
    const m = thread.messages[i]!
    return m.role !== 'tool' && m.synthetic !== 'image' && (
      <div key={m.id} data-message={m.id}>
            {i === thread.compactedUpTo && i > 0 && condensed}
            {m.from && <FromThread m={m} from={m.from} onOpen={onOpenThread} />}
            {m.role === 'user' && !m.from && <UserMessage m={m} idle={run.status === 'idle'} onEdit={(text, files) => api.editMessage(thread.id, m.id, text, files).catch(onError)} onRewind={(files) => api.rewind(thread.id, m.id, files).then((text) => { window.dispatchEvent(new CustomEvent('insert-text', { detail: text })) }, onError)} />}
            {m.role === 'assistant' && (
              <div className="assistant">
                {m.reasoning && <Reasoning text={m.reasoning} took={m.thought} live={run.status === 'thinking' && i === thread.messages.length - 1 && !m.text} />}
                {m.text.trim() && <Markdown text={m.text} />}
                {m.text.trim() && !m.toolCalls?.length && run.status === 'idle' && (
                  <div className="msg-actions">
                    <button className="icon" aria-label="Copy" title="Copy" onClick={() => navigator.clipboard.writeText(m.text).catch(onError)}><Copy /></button>
                    {i === thread.messages.length - 1 && !!m.answers && <span className="answers" role="group" aria-label="Answers">
                      <button className="icon" aria-label="Earlier answer" title="Earlier answer" disabled={!m.answer} onClick={() => api.chooseAnswer(thread.id, m.answer! - 1).catch(onError)}><ChevronLeft /></button>{m.answer! + 1} of {m.answers.length}
                      <button className="icon" aria-label="Later answer" title="Later answer" disabled={m.answer! + 1 >= m.answers.length} onClick={() => api.chooseAnswer(thread.id, m.answer! + 1).catch(onError)}><ChevronRight /></button></span>}
                    {i === thread.messages.length - 1 && <button className="icon" aria-label="Answer again" title="Answer again" onClick={() => api.retry(thread.id).catch(onError)}><RotateCcw /></button>}
                    <MenuButton icon={<Ellipsis />} className="icon" label="More for this answer" title="More" items={() => [
                      { label: 'Fork from here', note: 'Goes on in a new thread', icon: <GitFork />, run: () => void api.fork(thread.id, m.id).then((t) => onOpenThread(t.id)).catch(onError) },
                      { label: 'Fork into a separate copy', off: thread.loose, icon: <GitFork />, run: () => void api.fork(thread.id, m.id, true).then((t) => onOpenThread(t.id)).catch(onError) },
                      { label: 'Quote', run: () => onQuote(m.text) },
                    ]} />
                    {sources.length > 0 && <MenuButton icon={<Globe />} className="sources" label="Sources" items={() => sources.map((s) => ({ label: s.title, note: s.host, own: true, icon: <Globe />, run: () => window.open(s.url) }))}>{sources.length} source{sources.length > 1 ? 's' : ''}</MenuButton>}
                    <time dateTime={new Date(m.createdAt).toISOString()} title={new Date(m.createdAt).toLocaleString()}>{clock(m.createdAt)}</time>
                  </div>
                )}
                {m.toolCalls?.map(row)}
              </div>
            )}
          </div>
    )
  }

  return (
    <div className="timeline-box">
    {marks.length > 2 && (
      <nav className="marks" aria-label="Your messages">
        {marks.map((m) => <button key={m.id} aria-label={m.text.slice(0, 80)} onClick={() => box.current!.querySelector(`[data-message="${m.id}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })}><span>{m.text.slice(0, 80)}</span></button>)}
      </nav>
    )}
    {away && <button className="icon to-end" aria-label="Go to the end" title="Go to the end" onClick={() => { pinned.current = true; const el = box.current!; el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); toBox() }}><ArrowDown /></button>}
    <div className="timeline" ref={box} onMouseDown={() => setSelected(undefined)} onMouseUp={() => {
      const s = window.getSelection()
      const inside = s && !s.isCollapsed && [s.anchorNode, s.focusNode].every((n) => (n instanceof Element ? n : n?.parentElement)?.closest('.assistant'))
      const text = inside ? s.toString().trim() : ''
      const at = text && s!.getRangeAt(0).getBoundingClientRect()
      setSelected(at ? { text, x: at.left, y: Math.max(8, at.top - 34) } : undefined)
    }} onScroll={(e) => {
      if (selected) setSelected(undefined)
      // Growing content also fires scroll events, so only moving up counts as leaving the bottom.
      const el = e.currentTarget
      if (el.scrollTop < lastTop.current) pinned.current = false
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) pinned.current = true
      lastTop.current = el.scrollTop
      if (pinned.current) places.delete(thread.id); else places.set(thread.id, el.scrollTop)
      setAway(!pinned.current && el.scrollHeight - el.scrollTop - el.clientHeight > el.clientHeight / 2)
    }}>
      {selected && <Button className="quote" style={{ left: selected.x, top: selected.y }} onMouseDown={(e) => { e.preventDefault(); e.stopPropagation() }} onClick={() => { onQuote(selected.text); setSelected(undefined) }}>Quote</Button>}
      <div className="column">
        {turns.map((t) => {
          const folded = t.end > t.from && !(t.last && run.status !== 'idle')
          // Always five parts in this order, so that a view is not started again when the steps fold.
          const calls = folded ? thread.messages.slice(t.from, t.stop).flatMap((m) => m.toolCalls ?? []) : [], made = madeIn(calls, (id) => results.get(id)?.result), sources = folded ? sourcesIn(calls, thread.messages[t.end]) : []
          return (
            <Fragment key={thread.messages[t.start]!.id}>
              {folded ? show(t.start) : range(t.start, t.stop).map((i) => show(i))}
              {folded && <Worked label={t.label}>{range(t.from, t.end).map((i) => show(i))}</Worked>}
              {folded && t.cards.filter((c) => isCard(c)).map(row)}
              {t.cards.map(view)}
              {folded && range(t.end, t.stop).map((i) => show(i, i === t.end ? sources : []))}
              {made.length > 0 && onShowChanges && <Made files={made} onChanges={onShowChanges} />}
            </Fragment>
          )
        })}
        {thread.compactedUpTo > 0 && thread.compactedUpTo === thread.messages.length && condensed}
        {run.status !== 'idle' && run.status !== 'approval' && (
          <div className="status"><span className="dot running" />{run.status === 'queued' && run.detail ? run.detail : run.status === 'thinking' && run.detail ? `Reading ${run.detail}%` : LABEL[run.status]}{(run.status === 'compacting' || run.status === 'download' || run.status === 'loading') && run.detail ? ` ${run.detail}%` : ''}{(run.status === 'tool' || run.status === 'writing') && run.detail ? ` ${run.detail}` : ''}</div>
        )}
        {error && <div className="error"><span>{error}</span>{run.status === 'idle' && thread.messages.length > 0 && <Button onClick={() => api.retry(thread.id).catch(onError)}>Try again</Button>}</div>}
        {!error && run.status === 'idle' && thread.planDoc?.status !== 'waiting' && brokenOff(thread.messages) && <div className="broken"><span>This work was interrupted.</span><Button onClick={() => api.retry(thread.id).catch(onError)}>Go on</Button></div>}
      </div>
    </div>
    </div>
  )
}

/** The last words are not an answer, though nothing is running. */
const brokenOff = (all: Message[]) => { const m = all.at(-1); return !!m && (m.role === 'tool' || (m.role === 'user' && (!m.synthetic || m.synthetic === 'plan' || m.synthetic === 'wake' || m.synthetic === 'thread')) || !!m.toolCalls?.length) }
/** The hour today, and the day as well before. */
const clock = (at: number) => new Date(at).toLocaleString(undefined, { ...(new Date(at).toDateString() !== new Date().toDateString() && { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit' })

interface Source { url: string; host: string; title: string }
/** Pages that were opened for an answer, and those it links to. */
function sourcesIn(calls: ToolCall[], answer?: Message): Source[] {
  const found = new Map<string, Source>()
  const add = (url: string, title?: string) => { if (/^https?:/.test(url) && URL.canParse(url)) { const u = new URL(url), key = u.origin + u.pathname + u.search; if (!found.has(key) && !/^(localhost|127\.|\[::1)/.test(u.host)) found.set(key, { url, host: u.host, title: title || u.host.replace(/^www\./, '') + (u.pathname.length > 1 ? decodeURI(u.pathname) : '') }) } }
  try {
    for (const [, title, url] of answer?.text.matchAll(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g) ?? []) add(url!, /^\d+$/.test(title!) ? undefined : title)
    for (const c of calls) if (c.name === 'browser_open' && typeof c.args.url === 'string') add(c.args.url)
  } catch { /* an address with odd escapes */ }
  return [...found.values()].slice(0, 30)
}

interface Turn { start: number; from: number; end: number; stop: number; last: boolean; label: string; /** Steps worth seeing even when the rest is folded. */ cards: ToolCall[] }
const CARDS = new Set(['present_plan', 'subagent', 'generate_image'])
const isCard = (c: ToolCall) => CARDS.has(c.name) || (c.name === 'manage_threads' && c.args.action === 'send')
const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i)

/** Splits a conversation at what the user wrote. `from` to `end` is the work before the final answer. */
function turnsOf(messages: Message[]): Turn[] {
  const starts = messages.flatMap((m, i) => (i === 0 || (m.role === 'user' && (!m.synthetic || m.synthetic === 'plan' || m.synthetic === 'wake' || (m.from && m.from.kind !== 'note'))) ? [i] : []))
  return starts.map((start, n) => {
    const stop = starts[n + 1] ?? messages.length, last = stop === messages.length
    const answer = messages.slice(start, stop).findLastIndex((m) => m.role === 'assistant' && !!m.text.trim() && !m.toolCalls?.length)
    const from = messages[start]!.role === 'user' ? start + 1 : start, end = answer < 0 ? from : start + answer
    const calls = messages.slice(from, end).flatMap((m) => m.toolCalls ?? [])
    const seconds = end > from ? Math.round((messages[end]!.createdAt - messages[start]!.createdAt) / 1000) : 0
    const time = seconds < 1 ? '' : seconds < 60 ? ` for ${seconds}s` : seconds < 3600 ? ` for ${Math.floor(seconds / 60)}m ${seconds % 60}s` : ` for ${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
    // Without any step there is nothing to fold.
    return { start, from, end: calls.length ? end : from, stop, last, label: `Worked${time}, ${calls.length} step${calls.length === 1 ? '' : 's'}`, cards: messages.slice(from, stop).flatMap((m) => m.toolCalls ?? []).filter((c) => isCard(c) || c.name === 'mcp_call') }
  })
}

function Worked({ label, children }: { label: string; children: ReactNode }) {
  const look = useContext(LookContext), [own, setOpen] = useState<boolean>(), open = look.finding || (own ?? look.detail !== 'folded')
  return <div className="worked"><button aria-expanded={open} onClick={() => setOpen(!open)}>{label}<ChevronRight /></button>{open && <div className="steps">{children}</div>}</div>
}

/** Sits outside the scrolling timeline, so a waiting question is always in view. */
export function Approvals({ approvals, current, onError }: { approvals: ApprovalRequest[]; current: string; onError(e: unknown): void }) {
  // With several, the keys belong to the first.
  const first = approvals.find((a) => !a.options)?.id
  return <div className="approvals">{approvals.map((a) => (a.options
    ? <Question key={a.id} a={a} onError={onError} />
    : <Approval key={a.id} a={a} keys={a.id === first} fromChild={a.threadId !== current} onError={onError} />))}</div>
}

/** What a tool was asked to do, for people to read. */
function given(name: string, args: Record<string, unknown>) {
  const { command, ...rest } = args
  if (name === 'update_plan' && Array.isArray(args.steps)) return args.steps.map((s: { step?: string; status?: string }) => `${s.status === 'completed' ? '✓' : s.status === 'in_progress' ? '›' : '·'} ${s.step}`).join('\n')
  const lines = Object.entries(typeof command === 'string' ? rest : args).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : Array.isArray(v) && v.every((x) => typeof x !== 'object') ? v.join(', ') : JSON.stringify(v, null, 2)}`)
  return [...(typeof command === 'string' ? [`$ ${command}`] : []), ...lines].join('\n')
}

/** One question or several at once, each with suggested answers and room for another. */
function Question({ a, onError }: { a: ApprovalRequest; onError(e: unknown): void }) {
  const list = a.questions ?? [{ question: a.title, options: a.options ?? [], multiple: false }], alone = list.length === 1 && !list[0]!.multiple
  const [picked, setPicked] = useState<string[][]>(list.map(() => [])), [own, setOwn] = useState<string[]>(list.map(() => '')), [at, setAt] = useState(0), [left, setLeft] = useState<number>()
  useEffect(() => { if (!a.until) return; const tick = () => setLeft(Math.max(0, Math.round((a.until! - Date.now()) / 1000))); tick(); const t = setInterval(tick, 1000); return () => clearInterval(t) }, [a.until])
  const said = (i: number, p = picked[i]!) => [...p, ...(own[i]!.trim() ? [own[i]!.trim()] : [])].join(', ')
  const send = (p = picked) => { const text = list.length === 1 ? said(0, p[0]) : list.map((q, i) => `${q.question}\n${said(i, p[i]) || '(no answer)'}`).join('\n\n'); if (list.some((_, i) => said(i, p[i]))) api.resolveApproval(a.id, 'once', text).catch(onError) }
  const q = list[at]!, last = at === list.length - 1
  const pick = (o: string) => {
    const next = picked.map((p, i) => (i !== at ? p : q.multiple ? (p.includes(o) ? p.filter((x) => x !== o) : [...p, o]) : [o]))
    setPicked(next)
    if (alone) send(next); else if (!q.multiple && !last) setAt(at + 1)
  }
  // The numbers beside the choices are keys, as long as no message is being written.
  const form = useRef<HTMLFormElement>(null), byKey = useRef((_: KeyboardEvent) => {})
  byKey.current = (e) => {
    const at = e.target as HTMLElement, choice = /^[1-9]$/.test(e.key) && q.options[Number(e.key) - 1]
    if (!choice || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || !form.current?.closest('.chat')?.contains(at)) return
    if (at.closest('input') || (at instanceof HTMLTextAreaElement && at.value)) return
    e.preventDefault(); pick(choice)
  }
  useEffect(() => { const press = (e: KeyboardEvent) => byKey.current(e); window.addEventListener('keydown', press); return () => window.removeEventListener('keydown', press) }, [])
  return (
    <form ref={form} className="approval question" onSubmit={(e) => { e.preventDefault(); if (last) send(); else setAt(at + 1) }}>
      <h3>{q.question}{list.length > 1 && <small> {at + 1} of {list.length}</small>}{left !== undefined && <small title="Then it decides by itself"> {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</small>}</h3>
      {q.options.length > 0 && <div className="choices" role={q.multiple ? 'group' : 'radiogroup'} aria-label={q.question}>{q.options.map((o, i) => <button type="button" key={o} role={alone ? undefined : q.multiple ? 'checkbox' : 'radio'} aria-checked={alone ? undefined : picked[at]!.includes(o)} className={picked[at]!.includes(o) ? 'on' : ''} onClick={() => pick(o)}><small aria-hidden>{i + 1}</small>{o}</button>)}</div>}
      <div className="row">
        <input name="answer" aria-label="Your answer" placeholder={q.options.length ? 'Or write your own answer' : 'Your answer'} value={own[at]} onChange={(e) => setOwn(own.map((x, i) => (i === at ? e.target.value : x)))} />
        {at > 0 && <Button type="button" onClick={() => setAt(at - 1)}>Back</Button>}
        <Button kind="primary">{last ? 'Answer' : 'Next'}</Button><Button type="button" onClick={() => api.resolveApproval(a.id, 'deny').catch(onError)}>Skip</Button>
      </div>
    </form>
  )
}

/** What lies over a thread and has the keys to itself. */
const OVER = '.overlay, .menu-box, .viewer, .settings, [role=dialog]'
/** Enter allows once and Escape denies, unless the keyboard is in use for something else, such as a message being written. */
function useAnswerKeys(on: boolean, allow: () => void, deny: () => void) {
  const card = useRef<HTMLDivElement>(null), press = useRef((_: KeyboardEvent) => {}), since = useRef(0)
  press.current = (e) => {
    const does = { Enter: allow, Escape: deny }[e.key], at = e.target as HTMLElement, chat = card.current?.closest('.chat')
    if (!on || !does || !chat || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || document.querySelector(OVER)) return
    if (at === document.body ? chat.matches('.second') : !chat.contains(at)) return
    if (at.matches('textarea') ? !at.closest('.composer[data-empty=true]') : at.closest('input, select, [contenteditable], .term') || (e.key === 'Enter' && at.closest('button, a, summary, [role=button]'))) return
    e.preventDefault(); e.stopPropagation()
    // A key that was meant for what was there a moment ago says nothing about this.
    if (!e.repeat && Date.now() - since.current > 600) does()
  }
  useEffect(() => { if (on) since.current = Date.now() }, [on])
  // Before the message box and the shortcuts hear of it.
  useEffect(() => { const hear = (e: KeyboardEvent) => press.current(e); window.addEventListener('keydown', hear, true); return () => window.removeEventListener('keydown', hear, true) }, [])
  return card
}

function Approval({ a, keys, fromChild, onError }: { a: ApprovalRequest; keys: boolean; fromChild: boolean; onError(e: unknown): void }) {
  const [denying, setDenying] = useState(false), covered = useCover()
  const answer = (...args: [ApprovalDecision, string?]) => api.resolveApproval(a.id, ...args).catch(onError)
  const card = useAnswerKeys(keys && !denying, () => void answer('once'), () => void answer('deny'))
  const once = { onClick: () => answer('once'), 'aria-keyshortcuts': keys ? 'Enter' : undefined, end: keys && <kbd aria-hidden translate="no">Enter</kbd> }
  return (
    <div className="approval" ref={card}>
      <h3>{a.title}{fromChild && <small> (asked by a subagent)</small>}</h3>
      <pre className={a.tool === 'manage_threads' ? 'words' : undefined}>{covered(a.detail)}</pre>
      {denying ? (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void answer('deny', String(new FormData(e.currentTarget).get('note'))) }}>
          <input name="note" autoFocus aria-label="What to do instead" placeholder="What should it do instead? (optional)" onKeyDown={(e) => e.key === 'Escape' && setDenying(false)} />
          <Button kind="primary">Deny</Button><Button type="button" onClick={() => setDenying(false)}>Back</Button>
        </form>
      ) : (
        <div className="row">
          {a.origin
            ? <><Button kind="primary" onClick={() => answer('always')}>{a.origin.startsWith('thread ') ? 'Allow between these two' : <>Allow {/^(app|android|site tool|developer tools|send) /.test(a.origin) ? 'this' : 'this site'} in this thread</>}</Button><Button {...once}>Allow once</Button>{a.site && <Button title={`For ${a.site}, in all threads`} onClick={() => answer('site')}>Always allow</Button>}</>
            : <Button kind="primary" {...once}>Allow once</Button>}
          {a.right && <Button title={`For ${a.right.host}, in all threads. Settings, Browser lists it.`} onClick={() => answer('site')}>Always allow {{ browse: 'this site', download: 'downloads', upload: 'uploads', tools: 'its tools' }[a.right.what]} here</Button>}
          {a.rule && <Button title="Commands starting like this will run in this project without a sandbox and without asking" onClick={() => answer('always')}>Always allow <code>{a.rule.join(' ').slice(0, 60)}</code></Button>}
          {a.grant && <Button onClick={() => answer('always')}>Allow in this thread</Button>}
          {a.session && !a.origin && <Button onClick={() => answer('session')}>{a.session}</Button>}
          {a.mcpTool && <Button onClick={() => answer('always')}>Always allow this tool</Button>}
          <Button title={keys ? 'Say what it should do instead. Esc denies at once' : undefined} onClick={() => setDenying(true)} end={keys && <kbd aria-hidden translate="no">Esc</kbd>}>Deny…</Button>{a.site && <Button title={`No agent uses ${a.site} again`} onClick={() => answer('block')}>Block for good</Button>}
        </div>
      )}
    </div>
  )
}

const SENT = { task: 'started this thread', ask: 'asks', note: 'left a note', answer: 'answered' }
/** What the agent of another thread wrote. It must not look like something the user said. */
function FromThread({ m, from, onOpen }: { m: Message; from: Sender; onOpen(id: string): void }) {
  const covered = useCover()
  return <div className="from-thread"><header>{from.kind === 'answer' ? <CornerDownLeft /> : <MessagesSquare />}<span className="grow"><strong translate="no">{from.title}</strong> {SENT[from.kind]}</span><Button onClick={() => onOpen(from.id)}>Open</Button></header><Markdown text={covered(m.text)} /></div>
}

function UserMessage({ m, idle, onEdit, onRewind }: { m: Message; idle: boolean; onEdit(text: string, files: boolean): void; onRewind(files: boolean): void }) {
  const [editing, setEditing] = useState(false), [files, setFiles] = useState(false), covered = useCover(), { sendWith, formatted } = useContext(LookContext)
  if (m.synthetic) {
    if (m.synthetic === 'command') { const [line = '', , ...out] = m.text.split('\n'); return <details className="note ran" open={out.length < 14}><summary><code>! {line.replace(/^I ran a command myself: /, '')}</code></summary><pre>{covered(out.join('\n'))}</pre></details> }
    const title = m.synthetic === 'goal' ? (m.text.startsWith('Goal:') ? m.text.split('\n')[0]! : (m.text.startsWith('The goal') || m.text.startsWith('Not accepted') ? 'Goal still open, continuing' : 'Keeps going'))
      : m.synthetic === 'wake' ? m.text.split('\n')[0]!.slice(0, 200) : m.synthetic === 'plan' ? 'You approved the plan' : m.synthetic === 'hook' ? 'A hook asked for more work' : m.synthetic === 'moved' ? 'The thread moved to another place' : m.synthetic === 'subagent' ? 'A background subagent reported back' : 'Asked the model to continue'
    return <details className="note"><summary>{title}</summary><p>{m.text}</p></details>
  }
  if (editing) {
    return (
      <form className="user editing" onSubmit={(e) => { e.preventDefault(); const text = String(new FormData(e.currentTarget).get('text')); setEditing(false); if (text.trim()) onEdit(text, files) }}>
        <textarea name="text" aria-label="Edit message" autoFocus defaultValue={m.text} rows={Math.min(12, m.text.split('\n').length + 1)}
          onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false); if (enterSends(e, sendWith, e.currentTarget.value)) { e.preventDefault(); e.currentTarget.form!.requestSubmit() } }} />
        <div className="row"><small>Everything after this message is removed.</small>{m.tree && <label className="check"><input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} /><span>Put the files back too</span></label>}<span className="grow" /><Button type="button" onClick={() => setEditing(false)}>Cancel</Button><Button kind="primary">Send again</Button></div>
      </form>
    )
  }
  return (
    <div className="user" translate="no">
      <div className="user-tools"><time title={new Date(m.createdAt).toLocaleString()}>{clock(m.createdAt)}</time>
        <button className="icon" aria-label="Copy the message" title="Copy" onClick={() => void navigator.clipboard.writeText(m.text)}><Copy /></button>
        {idle && <MenuButton icon={<Undo2 />} className="icon" label="Go back to before this message" title="Go back to before this" items={() => [{ label: 'Take back the messages only', run: () => onRewind(false) }, { label: 'Take back the messages and the files', off: !m.tree, run: () => { if (confirm('Everything changed in the project since this message will be undone, your own edits included. Go on?')) onRewind(true) } }]} />}
        {idle && <Button className="edit" onClick={() => setEditing(true)}>Edit</Button>}</div>
      {m.images?.map((img, i) => /^audio/.test(img.mime) ? <audio key={i} controls src={`data:${img.mime};base64,${img.base64}`} /> : /^video/.test(img.mime) ? <video key={i} controls src={`data:${img.mime};base64,${img.base64}`} /> : <img key={i} src={`data:${img.mime};base64,${img.base64}`} alt="Attached" onClick={() => viewPictures(m.images!.map((x) => pictureOf(x, 'Attached')), i)} />)}
      {formatted ? pieces(covered(m.text)).map((p, i) => (p.kind ? <span key={i} className={`sent-${p.kind}`}>{p.text}</span> : p.text)) : covered(m.text)}
      {m.attached && <div className="files">{m.attached.map((f, i) => <span key={i} className="tag">{f}</span>)}</div>}
      {m.context && <details><summary>Also sent to the model</summary><p>{covered(m.context)}</p></details>}
    </div>
  )
}

function thoughtFor(ms?: number): string {
  if (ms === undefined) return 'Thought process'
  const s = Math.round(ms / 1000), m = Math.floor(s / 60)
  return s < 1 ? 'Thought for a moment' : s === 1 ? 'Thought for 1 second' : s < 60 ? `Thought for ${s} seconds` : s === 60 ? 'Thought for 1 minute' : s % 60 ? `Thought for ${m} min ${s % 60} s` : `Thought for ${m} minutes`
}
function Reasoning({ text, live, took }: { text: string; live: boolean; /** Milliseconds. */ took?: number }) {
  const [since] = useState(Date.now)
  const covered = useCover(), { thinking } = useContext(LookContext)
  if (thinking === 'none') return live ? <small className="reasoning">Thinking…</small> : null
  return <details className="reasoning" open={thinking === 'open' || undefined}><summary>{live && took === undefined ? <>Thinking… <span translate="no"><Ticking since={since} /></span></> : thoughtFor(took)}</summary><p>{covered(text)}</p></details>
}

export const Markdown = memo(({ text: raw }: { text: string }) => {
  const text = useCover()(raw)
  const parts = useMemo(() => split(text), [text])
  return <div className="markdown" onClick={(e) => {
    const button = (e.target as Element).closest<HTMLElement>('[data-code]')
    if (button) {
      const code = button.closest('.code')!.querySelector('code')!.textContent!
      if (button.dataset.code === 'insert') return void window.dispatchEvent(new CustomEvent('insert-text', { detail: `\`\`\`\n${code}\n\`\`\`\n` }))
      void navigator.clipboard.writeText(code).then(() => { button.classList.add('done'); setTimeout(() => button.classList.remove('done'), 1200) })
    }
    const a = (e.target as Element).closest('a')
    if (a) { e.preventDefault(); if (/^https?:/.test(a.href)) window.open(a.href) }
  }}>{parts.map((p, i) => ('html' in p ? <div key={i} dangerouslySetInnerHTML={{ __html: p.html }} /> : p.lang === 'mermaid' ? <Diagram key={i} text={p.code} /> : <PageBlock key={i} html={p.code} open={p.lang === 'html view'} />))}</div>
})

/** Names of files in the text open the file. */
export const FILE = /^(?:\/|\.{1,2}\/)?(?:[\w@.+-]+\/)*[\w@.+-]*\.[a-z][\w]{0,9}(?::(\d+)(?:[-:]\d+)?)?$/i
/** Drawn as pictures by the style sheet, so that nothing in an answer has to be trusted. */
const codeBlock = (code: string, lang = '') => { const name = lang.trim().split(/\s/)[0]!.toLowerCase(), known = langOf(`x.${name}`) ?? (name || undefined); return `<div class="code"><div class="code-head"><span>${escape(name ? langName(known ?? name) : 'Text')}</span><button class="icon" data-code="insert" title="Put into the message" aria-label="Put into the message"></button><button class="icon" data-code="copy" title="Copy" aria-label="Copy the code"></button></div><pre><code>${paint(code, known)}</code></pre></div>` }
const md = new Marked({ breaks: true, renderer: { codespan: ({ text }) => `<code${FILE.test(text) && !/^\d/.test(text) ? ' class="file-name"' : ''}>${escape(text)}</code>`, code: ({ text, lang }) => codeBlock(text, lang),
  // Real boxes are taken out below, with everything else that one could type into.
  checkbox: ({ checked }) => `<span class="tick${checked ? ' done' : ''}" role="img" aria-label="${checked ? 'Done' : 'Open'}"></span>` } }, math)

export const markdownHtml = (text: string) => DOMPurify.sanitize(md.parse(text) as string, { FORBID_TAGS: ['style', 'form', 'input'] })
/** Finished mermaid and html blocks get their own view; everything between them is plain Markdown. */
function split(text: string): ({ html: string } | { lang: 'mermaid' | 'html' | 'html view'; code: string })[] {
  const tokens = md.lexer(text)
  const parts: ReturnType<typeof split> = []
  let run: typeof tokens[number][] = []
  const flush = () => {
    if (run.length) parts.push({ html: DOMPurify.sanitize(md.parser(Object.assign(run, { links: tokens.links })), { FORBID_TAGS: ['style', 'form', 'input'] }) })
    run = []
  }
  for (const t of tokens) {
    const lang = t.type === 'code' && /^(```|~~~)[\s\S]*\n\s*\1\s*$/.test(t.raw) ? t.lang?.trim().toLowerCase() : undefined
    if (lang !== 'mermaid' && lang !== 'html' && lang !== 'html view') { run.push(t); continue }
    flush()
    parts.push({ lang, code: (t as { text: string }).text })
  }
  flush()
  return parts
}

export function summarize(c: ToolCall): string {
  const a = c.args as Record<string, any>
  switch (c.name) {
    case 'shell': return `$ ${a.command}`
    case 'wait': return `Waited ${a.seconds} s: ${a.reason ?? ''}`
    case 'read_file': return `Read ${a.path}`
    case 'write_file': case 'make_document': return `Wrote ${a.path}`
    case 'edit_file': return `Edited ${a.path}`
    case 'ask_user': return `Asked: ${a.question}`
    case 'present_plan': return 'Presented a plan'
    case 'use_skill': return `Loaded the skill ${a.name}${a.file ? ` (${a.file})` : ''}`
    case 'request_access': return a.host ? `Access to ${a.host}` : `Access to ${a.folder}`
    case 'subagents': return `Subagents: ${a.action}`
    case 'board': return a.text ? `Note on the board${a.to ? ` for ${a.to}` : ''}` : 'Read the board'
    case 'run_workflow': return `Workflow ${a.name ?? ''}`.trim()
    case 'manage_threads': return a.action === 'send' ? `${a.answer === false ? 'Left a note for' : 'Wrote to'} another thread: ${String(a.message ?? '').replace(/\s+/g, ' ').slice(0, 90)}` : `Threads: ${a.action}${a.title ? ` "${a.title}"` : ''}`
    case 'scheduled_tasks': return `Scheduled tasks: ${a.action}${a.name ? ` "${a.name}"` : ''}`
    case 'subagent': return `Subagent (${a.role}): ${a.name ?? a.task}`
    case 'terminal_start': return `Started ${a.command}`
    case 'terminal_read': return a.id ? `Read terminal ${a.id}` : 'Listed the terminals'
    case 'terminal_write': return `Typed into terminal ${a.id}`
    case 'terminal_stop': return `Stopped terminal ${a.id}`
    case 'mcp_list_tools': return `Looked up the tools of ${a.server}`
    case 'mcp_call': return `Used ${a.tool} from ${a.server}`
    case 'mcp_read': return a.uri ? `Read ${a.uri} from ${a.server}` : `Looked up the resources of ${a.server}`
    case 'generate_image': return `Made the picture ${a.path}`
    case 'web_search': return `Searched the web for ${a.query}`
    case 'past_threads': return a.id ? `Read an earlier thread` : `Searched earlier threads${a.query ? ` for ${a.query}` : ''}`
    case 'report_finding': return `Found a problem in ${a.file}:${a.line}`
    case 'list_dir': return `Listed ${a.path ?? '.'}`
    case 'search': return `Searched for ${a.pattern}`
    case 'update_plan': return 'Updated the plan'
    case 'update_goal': return a.status === 'met' ? 'Reported the goal as met' : 'Reported being blocked'
    case 'browser_open': return `Opened ${a.url}`
    case 'browser_click': return a.ref !== undefined ? `Clicked [${a.ref}]` : `Clicked at ${a.x}, ${a.y}`
    case 'browser_type': return `Typed "${a.text}"`
    case 'browser_screenshot': return `Took a screenshot${a.save ? `, saved as ${a.save}` : ''}`
    case 'browser_key': return `Pressed ${a.key}`
    case 'browser_scroll': return `Scrolled ${a.direction}`
    case 'browser_select': return `Selected "${a.option}"`
    case 'browser_elements': return 'Looked at the page elements'
    case 'browser_read': return 'Read the page'
    case 'browser_back': return 'Went back'
    case 'browser_tab': return a.action === 'list' ? 'Listed the tabs' : a.action === 'new' ? 'Opened a tab' : `${a.action === 'close' ? 'Closed' : 'Switched to'} tab ${a.id}`
    case 'web_read': return `Read ${a.url}`
    case 'browser_dialog': return a.accept ? 'Said yes to the page' : 'Said no to the page'
    case 'browser_contact': return 'Filled in your contact details'
    case 'browser_view': return a.zoom && !a.device ? `Set the zoom to ${a.zoom}%` : a.device || a.network || a.dark !== undefined ? `Showed the page as ${[a.device && `on a ${a.device}`, a.dark !== undefined && (a.dark ? 'dark' : 'light'), a.network && `on a ${a.network} network`].filter(Boolean).join(', ')}` : 'Showed the page as usual again'
    case 'browser_check': return 'Checked the page for faults'
    case 'screen_open': return a.program ? `Opened ${a.program}` : 'Listed the programs'
    case 'browser_console': return 'Read the page console'
    case 'browser_sign_in': return 'Asked you to sign in'
    case 'browser_history': return `Searched the history for "${a.query}"`
    case 'browser_site_tool': return `Used the page's tool "${a.name}"`
    case 'browser_devtools': return `Developer tools: ${a.method ?? a.events}`
    case 'browser_profile': return 'Measured the speed of the page'
    case 'browser_upload': return `Uploaded ${a.path}`
    case 'screen_view': return `Looked at the desktop${a.save ? `, saved as ${a.save}` : ''}`
    case 'android_open': return a.link ? `Opened ${a.link} on Android` : a.app ? `Opened ${a.app} on Android` : 'Listed the apps on Android'
    case 'android_shell': return `Ran on Android: ${a.command}`
    case 'android_look': return `Looked at Android${a.save ? `, saved as ${a.save}` : ''}`
    case 'android_tap': return a.ref === undefined ? `Tapped Android at ${a.x}, ${a.y}` : `Tapped [${a.ref}] on Android`
    case 'android_type': return `Typed "${a.text}" on Android`
    case 'android_swipe': return `Swiped ${a.direction} on Android`
    case 'android_key': return `Pressed ${a.key} on Android`
    case 'android_file': return a.do === 'get' ? `Copied ${a.phone ?? a.file} from Android` : `Copied ${a.file} to Android`
    case 'android_app': return a.do === 'install' ? `Installed ${a.file} on Android` : a.do === 'log' ? `Read the log of ${a.app}` : `${ {stop: 'Stopped', clear: 'Cleared', remove: 'Removed'}[String(a.do)] ?? 'Used' } ${a.app} on Android`
    case 'screen_focus': return `Brought window ${a.window} to the front`
    case 'screen_click': return `Clicked the desktop at ${a.x}, ${a.y}`
    case 'screen_scroll': return `Scrolled ${a.direction} on the desktop`
    case 'screen_type': return a.text ? `Typed "${a.text}" on the desktop` : `Pressed ${a.key} on the desktop`
    case 'agent_step': return String(a.title)
    default: return c.name
  }
}

const ToolRow = memo(({ call, result, image, child, childRunning, onOpenThread, onShowPlan }: {
  call: ToolCall; result?: Message; image?: Message; child?: ThreadMeta; childRunning?: boolean; onOpenThread(id: string): void; onShowPlan(): void
}) => {
  const look = useContext(LookContext), [own, setOpen] = useState<boolean>(), open = own ?? look.detail === 'full', covered = useCover()
  const file = FILE_TOOLS.has(call.name) && result && !result.isError ? String(call.args.path ?? '') : ''
  const tail = !open && look.outputLines > 0 && call.name === 'shell' && result?.text.replace(/\n*\[Exit code 0[^\n]*\]\s*$/, '').trimEnd().split('\n')
  const shots = image && (call.name.startsWith('screen_') || call.name.startsWith('android_') || ['browser_screenshot', 'read_file', 'mcp_call', 'generate_image'].includes(call.name)) ? image.images : undefined
  return (
    <div className={`tool ${result?.isError ? 'failed' : ''}`}>
      <button onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="state">{!result ? <LoaderCircle className="spin" /> : result.isError ? <CircleAlert /> : <Check />}</span>
        <code>{covered(summarize(call)).slice(0, 240)}</code>
      </button>
      {file && <button className="icon open-file" data-file={file} aria-label={`Open ${file}`} title="Open"><FileText /></button>}
      {result?.review && <small className="reviewed" title="The model judged this action, because the thread is set to approve for you">Approved for you: {result.review}</small>}
      {result?.decisions?.map((d, i) => <small key={i} className="reviewed">{d.by === 'model' ? `Not approved: ${d.why}` : `${d.ok ? 'You allowed this' : 'You did not allow this'}${d.why ? `. Asked because: ${d.why}` : ''}`}</small>)}
      {child && <button className="card" onClick={() => onOpenThread(child.id)}><span className={`dot ${childRunning ? 'running' : ''}`} />{childRunning ? 'Watch the subagent' : 'See what the subagent did'}</button>}
      {call.name === 'present_plan' && result && <Button className="card" onClick={onShowPlan}>Read the plan</Button>}
      {shots?.map((s, i) => <button key={i} className="shot" title="Look at it closely" onClick={() => viewPictures(shots.map((x) => pictureOf(x, file || summarize(call))), i)}><img src={`data:${s.mime};base64,${s.base64}`} style={cut(s.part)} alt="What the model saw" /></button>)}
      {tail && <pre className="output">{tail.length > look.outputLines && `… ${tail.length - look.outputLines} more\n`}{covered(tail.slice(-look.outputLines).join('\n'))}</pre>}
      {open && <pre>{call.name === 'edit_file' ? <Diff lang={langOf(file)} text={covered(`${prefix(call.args.old_text, '-')}\n${prefix(call.args.new_text, '+')}`)} /> : call.name === 'write_file' ? <Diff lang={langOf(file)} text={covered(prefix(call.args.content, '+'))} /> : covered(given(call.name, call.args))}{result ? `\n\n${covered(result.text)}` : ''}</pre>}
    </div>
  )
})

const prefix = (v: unknown, sign: string) => String(v ?? '').split('\n').map((l) => sign + l).join('\n')

export function Diff({ text, lang }: { text: string; lang?: string }) {
  // Without the signs in front the code can be coloured as a whole.
  const painted = lang ? paintLines(text.split('\n').map((l) => l.slice(1)).join('\n'), lang) : undefined
  return <>{text.split('\n').map((l, i) => {
    const kind = l.startsWith('+++') || l.startsWith('---') || l.startsWith('diff ') ? 'file' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@@') ? 'hunk' : ''
    return painted && (kind === 'add' || kind === 'del' || !kind) ? <span key={i} className={`dl ${kind}`}>{l[0]}<span dangerouslySetInnerHTML={{ __html: `${painted[i]}\n` }} /></span> : <span key={i} className={`dl ${kind}`}>{l + '\n'}</span>
  })}</>
}
