import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Download, File, FileBraces, FileCode, FileImage, FileMusic, FileSpreadsheet, FileText, FileVideo, Folder, FolderOpen, ListTree, Search, TextWrap, X } from 'lucide-react'
import { type ReactNode, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { parseDiff } from '../../shared/diff'
import type { Thread } from '../../shared/types'
import { api, isRemote } from './api'
import { PageFrame } from './Blocks'
import { Button } from './Button'
import { langOf, paintLines } from './code'
import { inEditor } from './editorBridge'
import { MenuButton } from './Menu'
import { folderName } from './places'
import { byTouch } from './phoneApp'
import { CommentForm } from './PlanPane'
import { Preview, Readable, readable } from './Preview'
import type { ReviewComment } from './Review'
import { base64, documentPage } from './share'
import { Markdown } from './Timeline'

const kept = (key: string, usual: boolean) => { const v = localStorage.getItem(key); return v === null ? usual : v === 'on' }
const keep = (key: string, on: boolean) => { localStorage.setItem(key, on ? 'on' : 'off'); return on }

const KINDS: [RegExp, ReactNode][] = [
  [/\.(png|jpe?g|gif|webp|svg|ico|bmp)$/i, <FileImage />], [/\.(mp3|wav|ogg|flac|m4a|opus)$/i, <FileMusic />], [/\.(mp4|webm|mov|mkv|ogv)$/i, <FileVideo />], [/\.(csv|tsv|xlsx?|ods)$/i, <FileSpreadsheet />],
  [/\.(json|ya?ml|toml|ini|env|lock)$/i, <FileBraces />], [/\.(md|txt|docx?|pdf|tex|rst)$/i, <FileText />],
]
export const fileIcon = (f: string) => KINDS.find(([k]) => k.test(f))?.[1] ?? (langOf(f) ? <FileCode /> : <File />)

/** Lines of the new version that differ from the last commit. */
function useChanged(thread: Thread, results: number) {
  const [diff, setDiff] = useState('')
  useEffect(() => { let live = true; api.getChanges(thread.id, 'unstaged').then((c) => { if (live) setDiff(c.diff) }, () => {}); return () => { live = false } }, [thread.id, results])
  return useMemo(() => new Map(parseDiff(diff).map((f) => [f.path, f])), [diff])
}

export function Files({ usual, onEditor, thread, file, line, onFile, onMention, onQuote, onComment, onChanges, onError }: {
  /** The command that opens files of this project. */ usual: string; onEditor(command: string): void
  thread: Thread; file?: string; /** Where to start reading. */ line?: number; onFile(f: string, line?: number): void; onMention(f: string): void; onQuote(name: string, text: string): void; onComment(c: ReviewComment): void; onChanges(): void; onError(e: unknown): void
}) {
  const [view, setView] = useState<Awaited<ReturnType<typeof api.readFile>>>()
  const [raw, setRaw] = useState(false), [wrap, setWrap] = useState(() => kept('wrap', true)), [tree, setTree] = useState(() => !file || kept('tree', true))
  const results = thread.messages.filter((m) => m.role === 'tool').length, changed = useChanged(thread, results)
  useEffect(() => {
    if (!file) return setView(undefined)
    let live = true
    api.readFile(thread.id, file).then((v) => live && setView(v), (e: Error) => live && setView({ note: e.message }))
    return () => { live = false }
  }, [thread.id, file, results])
  const [openers, setOpeners] = useState<{ name: string; command: string }[]>([]), [versions, setVersions] = useState<number[]>([]), [old, setOld] = useState<{ file: string; at: number; text?: string; data: string }>()
  useEffect(() => { if (!isRemote) api.openers().then(setOpeners, () => {}) }, [])
  useEffect(() => { setOld(undefined); if (file && !isRemote) api.fileVersions(thread.id, file).then(setVersions, () => setVersions([])) }, [thread.id, file, results])
  const [taking, setTaking] = useState(false), body = useRef<HTMLDivElement>(null)
  const page = !!file && /\.html?$/i.test(file), markdown = !!file && /\.mdx?$/i.test(file), svg = !!view?.image && view.text !== undefined
  const shaped = !!file && readable(file), tex = !!file && /\.tex$/i.test(file)
  const go = (n: number) => { const at = body.current?.querySelectorAll('.lines > .line')[n - 1]; if (!at) return; body.current!.querySelector('.here')?.classList.remove('here'); at.classList.add('here'); at.scrollIntoView({ block: 'center' }) }
  useEffect(() => { if (line) setRaw(true) }, [line])
  useEffect(() => { if (line && view?.text !== undefined) go(line) }, [line, view, raw])
  const [pdf, setPdf] = useState<{ file: string; data?: string; problem?: string; busy?: boolean }>()
  const made = pdf?.file === file ? pdf : undefined
  // The last good PDF stays while the text is being repaired.
  const build = () => { if (!file) return; setPdf((p) => ({ file, data: p?.file === file ? p.data : undefined, busy: true })); api.buildTex(thread.id, file).then((data) => setPdf({ file, data }), (e: Error) => setPdf((p) => ({ file, data: p?.data, problem: e.message }))) }
  const [chosen, setChosen] = useState<{ text: string; x: number; y: number; open?: boolean; lines?: string; place?: string }>()
  useEffect(() => setChosen(undefined), [file])
  const choose = (e: React.MouseEvent<HTMLElement>) => {
    if ((e.target as Element).closest('.say')) return
    const box = e.currentTarget.getBoundingClientRect(), text = getSelection()?.toString().trim() ?? '', y = e.clientY - box.top + e.currentTarget.scrollTop
    const s = getSelection(), no = (n: Node | null | undefined) => Number((n instanceof Element ? n : n?.parentElement)?.closest('.line')?.querySelector('.no')?.textContent) || 0, ends = [no(s?.anchorNode), no(s?.focusNode)].filter(Boolean).sort((a, b) => a - b)
    const here = (e.target as Element).closest<HTMLElement>('[data-place]'), pic = (e.target as Element).closest?.('.picture img') as HTMLImageElement | null
    let place = here?.dataset.place
    // A cell or a spot of a picture can be meant without marking text; in a picture that is Alt and a click, as a click alone makes it larger.
    if (pic && e.altKey) { const r = pic.getBoundingClientRect(); place = `at ${Math.round((e.clientX - r.left) / r.width * pic.naturalWidth)}, ${Math.round((e.clientY - r.top) / r.height * pic.naturalHeight)} of ${pic.naturalWidth} × ${pic.naturalHeight}` }
    if (!text && place && (here?.tagName === 'TD' || pic)) return setChosen({ text: here?.textContent?.slice(0, 200) ?? '', place, x: Math.min(e.clientX - box.left, box.width - 240), y })
    setChosen(text ? { text, place, lines: ends.length ? (ends[0] === ends.at(-1) ? String(ends[0]) : `${ends[0]}-${ends.at(-1)}`) : undefined, x: Math.min(e.clientX - box.left, box.width - 240), y } : undefined)
  }
  const [draft, setDraft] = useState<{ file: string; before: string; text: string }>()
  const editing = draft?.file === file ? draft : undefined
  const save = () => editing && api.saveFile(thread.id, editing.file, editing.before, editing.text).then(() => { setView({ text: editing.text }); setDraft(undefined); if (tex && made) build() }).catch(onError)
  const [finding, setFinding] = useState<string>(), [at, setAt] = useState(0), finder = useRef<HTMLInputElement>(null)
  const lines = useMemo(() => (view?.text === undefined ? [] : view.text.split('\n')), [view?.text])
  const hits = useMemo(() => { const q = finding?.toLowerCase(); return q && !/^:\d*$/.test(q) ? lines.flatMap((l, i) => (l.toLowerCase().includes(q) ? [i + 1] : [])) : [] }, [finding, lines])
  const find = (to: number) => { if (!hits.length) return; const n = (to + hits.length) % hits.length; setAt(n); go(hits[n]!) }
  useEffect(() => { const n = /^:(\d+)$/.exec(finding ?? '')?.[1]; if (n) go(Number(n)); else if (hits.length) find(0) }, [finding])
  const plain = view?.text !== undefined && !editing && !(made?.data && !raw) && !(shaped && !raw) && !(page && !raw) && !(markdown && !raw) && !(svg && !raw)
  const [uses, setUses] = useState<{ file: string; line: number; text: string }[]>()
  const goTo = (p: { file: string; line: number }) => { setUses(undefined); if (p.file === file) go(p.line); else { const own = p.file.startsWith(`${thread.workspace}/`) ? p.file.slice(thread.workspace.length + 1) : p.file; onFile(own, p.line) } }
  // To where it is defined; from there, or with Shift, to where it is used.
  const navigate = useCallback((n: number, column: number, all: boolean) => {
    const f = file!
    void (async () => {
      const def = all ? [] : await api.codeNavigate(thread.id, 'definition', f, n, column)
      if (def.length && !(def[0]!.file === f && def[0]!.line === n)) return latest.current(def[0]!)
      setUses(await api.codeNavigate(thread.id, 'references', f, n, column))
    })().catch(onError)
  }, [thread.id, file, onError])
  const latest = useRef(goTo)
  latest.current = goTo
  const startFinding = () => { if (!plain && view?.text !== undefined) setRaw(true); setFinding((f) => f ?? ''); setTimeout(() => finder.current?.select(), 0) }
  return (
    <div className="files" onKeyDown={(e) => { if (e.key === 'f' && (e.ctrlKey || e.metaKey) && !e.shiftKey && file) { e.preventDefault(); e.stopPropagation(); startFinding() } }}>
      <div className="bar">
        {file ? <code className="path" title={file}>{file.split('/').map((p, i, all) => <span key={i}>{p}{i < all.length - 1 && <i>›</i>}</span>)}</code> : <span className="grow">{folderName(thread.project)}</span>}
        {editing ? <><Button onClick={() => setDraft(undefined)}>Cancel</Button><Button kind="primary" disabled={editing.text === editing.before} onClick={save}>Save</Button></> : file && <>
          {changed.has(file) && <Button onClick={onChanges}>Show changes</Button>}
          {tex && <Button disabled={made?.busy} title="With the LaTeX that is installed on this computer" onClick={build}>{made?.busy ? 'Making…' : made?.data ? 'Make again' : 'Make PDF'}</Button>}
          {(markdown || page || shaped || svg) && <Button onClick={() => setRaw(!raw)}>{!raw ? 'Source' : page ? 'Show page' : 'Formatted'}</Button>}
          {view?.text !== undefined && <Button onClick={() => setDraft({ file, before: view.text!, text: view.text! })}>Edit</Button>}
          {view?.text !== undefined && <button className="icon" aria-label="Find in this file" title="Find in this file (Ctrl+F)" onClick={startFinding}><Search /></button>}
          {plain && <button className={`icon ${wrap ? 'pressed' : ''}`} aria-label="Wrap long lines" aria-pressed={wrap} title="Wrap long lines" onClick={() => setWrap(keep('wrap', !wrap))}><TextWrap /></button>}
          {isRemote && !inEditor && <button className="icon" aria-label="Save on this device" title="Save on this device" disabled={taking} onClick={() => { setTaking(true); void api.takeFile(thread.id, file).catch(onError).finally(() => setTaking(false)) }}><Download /></button>}
          <MenuButton arrow label="Open" items={() => [
            { label: 'Mention', run: () => onMention(file) }, !isRemote && { label: 'Open in editor', run: () => void api.openInEditor(thread.id, file).catch(onError) }, !isRemote && openers.length > 0 && { label: 'Open in', items: openers.map((o) => ({ label: o.name, own: true, on: o.command === usual, run: () => { onEditor(o.command); void api.openInEditor(thread.id, file, undefined, undefined, o.command).catch(onError) } })) },
            versions.length > 1 && { label: 'Earlier versions', items: versions.toReversed().slice(0, 30).map((v, i) => ({ label: i ? new Date(v).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }) : 'The latest', on: old ? old.at === v : !i, run: () => { if (!i) return setOld(undefined); api.fileVersion(thread.id, file, v).then((x) => { setOld({ file, at: v, ...x }); setRaw(false) }, onError) } })) },
            !isRemote && markdown && view?.text !== undefined && { label: 'Save as', items: [{ label: 'PDF', run: () => void api.savePdf(documentPage(folderName(file), view.text!), folderName(file).replace(/\.mdx?$/i, '')).catch(onError) }, { label: 'Page (HTML)', run: () => void api.saveAs(folderName(file).replace(/\.mdx?$/i, '.html'), base64(documentPage(folderName(file), view.text!))).catch(onError) }] }, !isRemote && { label: 'Show in folder', run: () => void api.openExternally(thread.id, file).catch(onError) },
            { label: 'Copy the path', run: () => void navigator.clipboard.writeText(file.startsWith('/') ? file : `${thread.workspace}/${file}`) },
          ]}>Open</MenuButton>
        </>}
        {file && <button className={`icon ${tree ? 'pressed' : ''}`} aria-label="File list" aria-pressed={tree} title="File list" onClick={() => setTree(keep('tree', !tree))}><ListTree /></button>}
      </div>
      {finding !== undefined && file && <form className="find" onSubmit={(e) => { e.preventDefault(); find(at + 1) }}>
        <input ref={finder} autoFocus aria-label="Find in this file" placeholder="Find, or :120 for a line" value={finding} onChange={(e) => setFinding(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setFinding(undefined) } if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); find(at - 1) } }} />
        <small>{finding && !finding.startsWith(':') && (hits.length ? `${at + 1} of ${hits.length}` : 'Nothing found')}</small>
        <button type="button" className="icon" aria-label="Previous" title="Previous" onClick={() => find(at - 1)}><ArrowUp /></button><button className="icon" aria-label="Next" title="Next"><ArrowDown /></button><button type="button" className="icon" aria-label="Close search" title="Close search" onClick={() => setFinding(undefined)}><X /></button>
      </form>}
      <div className="files-row">
        {file && <div className="changes" ref={body} onMouseUp={choose}>
          {chosen && !editing && <div className="say" style={{ left: chosen.open ? 12 : chosen.x, top: chosen.y + 10 }}>{chosen.open ? <CommentForm onDone={(text) => { if (text) onComment({ id: crypto.randomUUID(), file, line: 0, code: chosen.text, text, ...(chosen.place && { place: chosen.place }) }); setChosen(undefined) }} /> : <><Button onClick={() => setChosen({ ...chosen, open: true })}>Comment</Button><Button onClick={() => { onQuote(`${file}${chosen.lines ? `:${chosen.lines}` : ''}`, chosen.text); setChosen(undefined) }}>Add to the message</Button></>}</div>}
          {old && <div className="old-version"><span className="grow">As it was on {new Date(old.at).toLocaleString()}</span>{old.text !== undefined && view?.text !== undefined && <Button onClick={() => void api.saveFile(thread.id, old.file, view.text!, old.text!).then(() => { setView({ text: old.text }); setOld(undefined) }).catch(onError)}>Bring this back</Button>}<Button onClick={() => setOld(undefined)}>Close</Button></div>}
          {uses && <div className="uses"><div className="row"><strong className="grow">{uses.length ? `Used in ${uses.length} place${uses.length > 1 ? 's' : ''}` : 'Not used anywhere else'}</strong><button className="icon" aria-label="Close" title="Close" onClick={() => setUses(undefined)}><X /></button></div>{uses.map((u, i) => <button key={i} onClick={() => goTo(u)}><code>{u.text}</code><small>{folderName(u.file)}:{u.line}</small></button>)}</div>}
          {made?.problem && <p className="hint bad">{made.problem}</p>}
          {editing ? <textarea className="editor" aria-label="File contents" autoFocus spellCheck={false} value={editing.text} onChange={(e) => setDraft({ ...editing, text: e.target.value })} onKeyDown={(e) => { if (e.key === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void save() } }} />
            : old ? old.text !== undefined ? markdown ? <div className="plan-doc"><Markdown text={old.text} /></div> : page ? <PageFrame html={old.text} /> : <Source text={old.text} file={file} wrap={wrap} onLine={() => {}} /> : /\.(docx|xlsx|pptx|pdf)$/i.test(file) ? <Preview file={file} data={old.data} /> : <Picture src={`data:image/${/\.jpe?g$/i.test(file) ? 'jpeg' : file.split('.').at(-1)};base64,${old.data}`} alt={file} />
            : !view ? null
            : view.note ? <p className="hint">{view.note}</p>
            : view.media ? <div className="media">{view.media.mime.startsWith('audio/') ? <audio controls src={`data:${view.media.mime};base64,${view.media.base64}`} /> : <video controls src={`data:${view.media.mime};base64,${view.media.base64}`} />}</div>
            : view.image && !raw ? <Picture src={`data:${view.image.mime};base64,${view.image.base64}`} alt={file} />
            : view.data ? <Preview file={file} data={view.data} />
            : made?.data && !raw ? <Preview file="x.pdf" data={made.data} />
            : shaped && !raw ? <Readable file={file} text={view.text ?? ''} />
            : page && !raw ? <PageFrame html={view.text ?? ''} onMarked={(text) => setChosen(text ? { text, x: 12, y: 12 } : undefined)} />
            : markdown && !raw ? <div className="plan-doc"><Markdown text={view.text ?? ''} /></div>
            : <Source text={view.text ?? ''} file={file} wrap={wrap} marks={changed.get(file)} onLine={(n) => void api.openInEditor(thread.id, file, n).catch(onError)} onName={isRemote ? undefined : navigate} />}
        </div>}
        {(tree || !file) && <Tree thread={thread} file={file} changed={changed} onFile={onFile} onError={onError} />}
      </div>
    </div>
  )
}

/** A picture that can be looked at in its real size. */
function Picture({ src, alt }: { src: string; alt: string }) {
  const [real, setReal] = useState(false), [size, setSize] = useState('')
  return <figure className={`picture ${real ? 'real' : ''}`}><img src={src} alt={alt} title={real ? 'Click to fit' : 'Click for the real size'} onClick={() => setReal(!real)} onLoad={(e) => setSize(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)} /><figcaption>{size}</figcaption></figure>
}

const MAX_LINES = 40_000
const Source = memo(({ text, file, wrap, marks, onLine, onName }: { text: string; file: string; wrap: boolean; marks?: ReturnType<typeof parseDiff>[number]; onLine(n: number): void; /** A name was clicked with Ctrl or Cmd held. */ onName?(line: number, column: number, all: boolean): void }) => {
  const lines = useMemo(() => paintLines(text, langOf(file)), [text, file])
  const state = useMemo(() => {
    const m = new Map<number, 'new' | 'edit'>()
    for (const h of marks?.hunks ?? []) h.lines.forEach((l, i) => { if (l.kind === 'add') m.set(l.newNo!, h.lines.slice(0, i).findLast((x) => x.kind !== 'add')?.kind === 'del' ? 'edit' : 'new') })
    return m
  }, [marks])
  const click = (e: React.MouseEvent) => {
    if (!(e.ctrlKey || e.metaKey) || !onName) return
    const row = (e.target as Element).closest('.line'), code = row?.querySelector('code'), spot = document.caretPositionFromPoint(e.clientX, e.clientY)
    if (!code || !spot || !code.contains(spot.offsetNode)) return
    e.preventDefault()
    const before = document.createRange()
    before.setStart(code, 0); before.setEnd(spot.offsetNode, spot.offset)
    onName(Number(row!.querySelector('.no')!.textContent), before.toString().length + 1, e.shiftKey)
  }
  return <div onClick={click} className={`lines source ${wrap ? '' : 'long'}`}>{lines.slice(0, MAX_LINES).map((l, i) => <div className={`line ${state.get(i + 1) ? `is-${state.get(i + 1)}` : ''}`} key={i}><button className="no" title="Open in your editor" onClick={() => onLine(i + 1)}>{i + 1}</button><code dangerouslySetInnerHTML={{ __html: l || ' ' }} /></div>)}{lines.length > MAX_LINES && <p className="hint">{lines.length - MAX_LINES} more lines are not shown.</p>}</div>
})

function Tree({ thread, file, changed, onFile, onError }: { thread: Thread; file?: string; changed: Map<string, { status: string }>; onFile(f: string): void; onError(e: unknown): void }) {
  const [query, setQuery] = useState(''), [hits, setHits] = useState<string[]>(), [only, setOnly] = useState(false)
  useEffect(() => {
    if (!query.trim()) return setHits(undefined)
    const timer = setTimeout(() => api.findFiles(thread.id, query.trim()).then(setHits, onError), 100)
    return () => clearTimeout(timer)
  }, [thread.id, query, onError])
  const list = only ? [...changed.keys()].filter((f) => f.toLowerCase().includes(query.trim().toLowerCase())) : hits
  return (
    <div className="tree" role="navigation" aria-label="Files">
      <label className="tree-find"><Search /><input type="search" aria-label="Find a file" placeholder="Find a file" autoFocus={!file && !byTouch()} value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      {changed.size > 0 && <div className="chips"><Button aria-pressed={!only} onClick={() => setOnly(false)}>All files</Button><button aria-pressed={only} onClick={() => setOnly(true)}>Changed<small>{changed.size}</small></button></div>}
      {list ? <ul>{list.map((f) => <li key={f}><button className={f === file ? 'on' : ''} title={f} aria-label={f} onClick={() => onFile(f)}>{fileIcon(f)}<span>{folderName(f)}</span><small>{f.slice(0, -folderName(f).length)}</small></button></li>)}{!list.length && <p className="hint">No file matches.</p>}</ul>
        : <Branch threadId={thread.id} dir="" file={file} changed={changed} onFile={onFile} onError={onError} />}
    </div>
  )
}

function Branch({ threadId, dir, file, changed, onFile, onError }: { threadId: string; dir: string; file?: string; changed: Map<string, { status: string }>; onFile(f: string): void; onError(e: unknown): void }) {
  const [entries, setEntries] = useState<{ name: string; dir: boolean }[]>([]), [open, setOpen] = useState<Set<string>>(new Set())
  useEffect(() => { api.listDir(threadId, dir).then(setEntries, onError) }, [threadId, dir, changed, onError])
  // The file that is shown is visible in the tree.
  useEffect(() => { const rest = dir ? (file?.startsWith(`${dir}/`) ? file.slice(dir.length + 1) : '') : file ?? '', next = rest.includes('/') && !rest.startsWith('/') ? rest.split('/')[0]! : ''; if (next) setOpen((o) => new Set(o).add(next)) }, [file, dir])
  return (
    <ul>{entries.map((e) => {
      const full = dir ? `${dir}/${e.name}` : e.name, shown = open.has(e.name), touched = e.dir ? [...changed.keys()].some((f) => f.startsWith(`${full}/`)) : changed.has(full)
      return (
        <li key={e.name}>
          <button className={`${full === file ? 'on' : ''} ${touched ? 'touched' : ''}`} aria-label={e.name} aria-expanded={e.dir ? shown : undefined} onClick={() => (e.dir ? setOpen((o) => { const n = new Set(o); if (!n.delete(e.name)) n.add(e.name); return n }) : onFile(full))}>
            {e.dir ? <>{shown ? <ChevronDown /> : <ChevronRight />}{shown ? <FolderOpen /> : <Folder />}</> : <><i />{fileIcon(e.name)}</>}<span>{e.name}</span>{touched && !e.dir && <small className="mark-changed">{changed.get(full)!.status === 'added' ? 'A' : 'M'}</small>}
          </button>
          {e.dir && shown && <Branch threadId={threadId} dir={full} file={file} changed={changed} onFile={onFile} onError={onError} />}
        </li>
      )
    })}</ul>
  )
}
