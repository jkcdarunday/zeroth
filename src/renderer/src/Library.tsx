import { Search, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { MadeThing, Settings } from '../../shared/types'
import { Place } from './Place'
import { api } from './api'
import { Button } from './Button'
import { fileIcon } from './Files'
import { byTouch } from './phoneApp'
import { folderName, projectName } from './places'

const KINDS: Record<string, RegExp> = { Everything: /./, Documents: /\.(md|pdf|docx|tex|pptx)$/i, Tables: /\.(xlsx|csv|tsv|ipynb)$/i, Pictures: /\.(svg|png|jpe?g|webp|gif)$/i, Pages: /\.html?$/i, 'Sound and film': /\.(mp3|wav|mp4|webm)$/i }

/** Everything that agents made, from all threads. */
export function Library({ settings, onOpen, onClose, onError }: { settings: Settings; onOpen(threadId: string, file: string): void; onClose(): void; onError(e: unknown): void }) {
  const [all, setAll] = useState<MadeThing[]>(), [kind, setKind] = useState('Everything'), [query, setQuery] = useState('')
  useEffect(() => { api.library().then(setAll, onError) }, [onError])
  const words = query.trim().toLowerCase(), list = (all ?? []).filter((x) => KINDS[kind]!.test(x.path) && `${x.path} ${x.title} ${x.project}`.toLowerCase().includes(words)).slice(0, 300)
  return (
    <Place label="Library" className="library" onClose={onClose}>
        <div className="place-head"><h1>Library</h1><button className="icon" aria-label="Close" title="Close (Esc)" onClick={onClose}><X /></button></div>
        <div className="row"><label className="tree-find grow"><Search /><input autoFocus={!byTouch()} type="search" aria-label="Search the library" placeholder="Search what agents made" value={query} onChange={(e) => setQuery(e.target.value)} /></label></div>
        <div className="chips">{Object.keys(KINDS).map((k) => <Button key={k} aria-pressed={k === kind} onClick={() => setKind(k)}>{k}</Button>)}</div>
        {!all ? <small>Looking…</small> : !list.length && <small className="nothing">{all.length ? 'Nothing fits.' : 'Nothing yet. Documents, tables, pictures and pages that agents make appear here.'}</small>}
        <div className="shelf">{list.map((x) => <button key={`${x.threadId}${x.path}`} title={x.path} onClick={() => { onClose(); onOpen(x.threadId, x.path) }}>
          {KINDS.Pictures!.test(x.path) ? <Thumb of={x} /> : <span className="cover">{fileIcon(x.path)}</span>}
          <b translate="no">{folderName(x.path)}</b><small><span translate="no">{x.project ? projectName(settings, x.project) : 'Chat'}</span>, {new Date(x.at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</small></button>)}</div>
    </Place>
  )
}
function Thumb({ of: x }: { of: MadeThing }) {
  const [src, setSrc] = useState<string>()
  useEffect(() => { let live = true; api.readFile(x.threadId, x.path).then((v) => { if (live && v.image) setSrc(`data:${v.image.mime};base64,${v.image.base64}`) }, () => {}); return () => { live = false } }, [x])
  return <span className="cover">{src ? <img src={src} alt="" /> : fileIcon(x.path)}</span>
}
