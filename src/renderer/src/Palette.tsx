import { ArrowLeft, FileText, Folder, MessageSquare, TextSearch } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import type { TextHit } from '../../shared/api'
import type { ThreadMeta } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { MenuButton } from './Menu'
import { Overlay } from './Overlay'
import { onPhone } from './phoneApp'

export interface Command { label: string; hint?: string; keys?: string; icon?: ReactNode; /** Offered before anything is typed. */ quick?: boolean; run(): void }
export type Filter = 'all' | 'threads' | 'actions' | 'files' | 'text'
const FILTERS: Record<Filter, string> = { all: 'All', threads: 'Threads', actions: 'Actions', files: 'Files', text: 'Text' }
interface Row { key: string; group: string; label: string; note?: string; hint?: string; keys?: string; icon?: ReactNode; own?: boolean; run(): void }

/** Matches when all typed letters appear in order; tighter matches rank first. */
export function score(text: string, query: string): number {
  let at = -1, gaps = 0
  for (const c of query.toLowerCase().replace(/\s/g, '')) {
    const next = text.toLowerCase().indexOf(c, at + 1)
    if (next < 0) return -1
    gaps += next - at - 1
    at = next
  }
  return gaps
}

/** One field for everything: threads and what was said in them, actions, files and their text. */
export function Palette({ commands, threads: all, placeOf, threadId, recent, first = 'all', projects, nameOf, onThread, onFile, onClose }: {
  commands: Command[]; threads: ThreadMeta[]; placeOf(t: ThreadMeta): string; /** Whose files are searched. */ threadId?: string; /** Files seen lately. */ recent: string[]; first?: Filter
  /** To look in one of them only. */ projects: string[]; nameOf(project: string): string; onThread(id: string): void; onFile(file: string, line?: number, project?: string): void; onClose(): void
}) {
  const [query, setQuery] = useState(''), [filter, setFilter] = useState(first), [index, setIndex] = useState(0)
  const [said, setSaid] = useState<{ id: string; excerpt?: string }[]>([]), [files, setFiles] = useState<string[]>([]), [lines, setLines] = useState<TextHit[]>([])
  const [project, setProject] = useState<string>(), threads = useMemo(() => (project ? all.filter((t) => t.project === project) : all), [all, project])
  const words = query.trim(), on = (f: Filter) => filter === 'all' || filter === f
  useEffect(() => {
    setSaid([]); setFiles([]); setLines([])
    if (!words) return
    let live = true
    const quiet = () => {}, timer = setTimeout(() => {
      if (on('threads')) api.search(words).then((x) => live && setSaid(x), quiet)
      if (project) {
        if (filter !== 'threads' && filter !== 'actions') api.searchProject(project, words, filter === 'text' || (filter === 'all' && words.length > 2)).then((x) => { if (live) { setFiles(x.files); setLines(x.lines) } }, quiet)
        return
      }
      if (on('files') && threadId) api.findFiles(threadId, words).then((x) => live && setFiles(x), quiet)
      if ((filter === 'text' || (filter === 'all' && words.length > 2)) && threadId) api.searchText(threadId, words).then((x) => live && setLines(x), quiet)
    }, 120)
    return () => { live = false; clearTimeout(timer) }
  }, [words, filter, threadId, project])
  const rows = useMemo(() => {
    const few = filter === 'all' ? 5 : 60, all: Row[] = []
    if (on('actions')) {
      const fit = words ? commands.map((c) => ({ c, s: score(`${c.label} ${c.hint ?? ''}`, words) })).filter((x) => x.s >= 0).sort((a, b) => a.s - b.s || a.c.label.length - b.c.label.length).map((x) => x.c) : filter === 'all' ? commands.filter((c) => c.quick) : commands
      // Letters that are merely spread over a long name are no match among everything else.
      all.push(...(words && filter === 'all' ? fit.filter((c) => score(`${c.label} ${c.hint ?? ''}`, words) <= words.length * 2) : fit).slice(0, few).map((c, i) => ({ key: `a${i}${c.label}`, group: words || filter !== 'all' ? 'Actions' : 'Quick actions', label: c.label, hint: c.hint, keys: c.keys, icon: c.icon, run: c.run })))
    }
    if (on('threads')) {
      const titled = words ? threads.map((t) => ({ t, s: score(t.title, words) })).filter((x) => x.s >= 0 && x.s <= words.length * 2 && !said.some((h) => h.id === x.t.id)).sort((a, b) => a.s - b.s).map((x) => ({ t: x.t, excerpt: undefined })) : []
      const found = words ? [...said.flatMap((h) => { const t = threads.find((x) => x.id === h.id); return t ? [{ t, excerpt: h.excerpt }] : [] }), ...titled] : threads.filter((t) => !t.archived).map((t) => ({ t, excerpt: undefined }))
      all.push(...found.slice(0, few).map(({ t, excerpt }) => ({ key: t.id, group: 'Threads', label: t.title, note: excerpt, hint: `${placeOf(t)}${words && t.branch && (h => t.branch!.toLowerCase().includes(h))(words.toLowerCase()) ? `, ${t.branch}` : ''}${t.archived ? ', archived' : ''}`, own: true, icon: <MessageSquare />, run: () => onThread(t.id) })))
    }
    if (on('files')) all.push(...(words ? files : project ? [] : recent).slice(0, few).map((f) => ({ key: `f${f}`, group: words ? 'Files' : 'Recent files', label: f, own: true, icon: <FileText />, run: () => onFile(f, undefined, project) })))
    if (on('text')) all.push(...lines.slice(0, few).map((h) => ({ key: `t${h.file}:${h.line}`, group: 'Text in files', label: h.text, hint: `${h.file}:${h.line}`, own: true, icon: <TextSearch />, run: () => onFile(h.file, h.line, project) })))
    return all
  }, [commands, threads, words, filter, said, files, lines, recent, project])
  const pick = (r?: Row) => { if (r) { onClose(); r.run() } }
  useEffect(() => { document.querySelector('.palette .on[role=option]')?.scrollIntoView({ block: 'nearest' }) }, [index])
  const names = Object.keys(FILTERS) as Filter[]
  return (
    <Overlay className="top" onClose={onClose}>
      <div className="palette" role="dialog" aria-label="Command palette">
        {onPhone() && <button className="icon leave" aria-label="Back" title="Back" onClick={onClose}><ArrowLeft /></button>}
        <input autoFocus aria-label="Command" placeholder="Search threads, actions and files" value={query}
          onChange={(e) => { setQuery(e.target.value); setIndex(0) }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') pick(rows[index])
            if (e.key === 'ArrowDown') { e.preventDefault(); setIndex(Math.min(index + 1, rows.length - 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setIndex(Math.max(index - 1, 0)) }
            if (e.key === 'Tab') { e.preventDefault(); setIndex(0); setFilter(names[(names.indexOf(filter) + (e.shiftKey ? names.length - 1 : 1)) % names.length]!) }
          }} />
        <div className="results" role="listbox" aria-label="Results">{rows.map((r, i) => <div key={r.key}>
          {rows[i - 1]?.group !== r.group && <h3>{r.group}</h3>}
          <button role="option" aria-selected={i === index} className={i === index ? 'on' : ''} onPointerMove={() => setIndex(i)} onClick={() => pick(r)}>
            {r.icon ?? <Folder className="blank" />}<span className="grow"><span translate={r.own ? 'no' : undefined}>{r.label}</span>{r.note && <small translate="no">{r.note}</small>}</span>{r.hint && <small className="hint-text" translate="no"><bdi>{r.hint}</bdi></small>}{r.keys && <kbd>{r.keys}</kbd>}
          </button></div>)}
          {!rows.length && <p className="none">{filter === 'text' && !words ? 'Type what to look for in the files.' : words ? 'Nothing found.' : 'Nothing here yet.'}</p>}
        </div>
        <footer><div role="tablist" aria-label="What to search">{names.map((f) => <Button key={f} role="tab" aria-selected={f === filter} className={f === filter ? 'on' : ''} onClick={() => { setFilter(f); setIndex(0); document.querySelector<HTMLInputElement>('.palette input')?.focus() }}>{FILTERS[f]}</Button>)}</div>{projects.length > 0 && <MenuButton icon={<Folder />} arrow above label="Where to look" title="Look in one project only" search={projects.length > 6 ? 'Find a project' : undefined} items={() => [{ label: 'Everywhere', on: !project, run: () => setProject(undefined) }, ...projects.map((p) => ({ label: nameOf(p), own: true, on: p === project, run: () => setProject(p) }))]}>{project ? <span translate="no">{nameOf(project)}</span> : 'Everywhere'}</MenuButton>}</footer>
      </div>
    </Overlay>
  )
}
