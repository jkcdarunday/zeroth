import { ChevronDown, FileDiff } from 'lucide-react'
import { useState } from 'react'
import type { Message, ToolCall } from '../../shared/types'
import { Button } from './Button'
import { fileIcon } from './Files'
import { folderName } from './places'

/** Files to look at rather than to compare. */
export const DOCUMENT = /\.(html?|md|pdf|docx|xlsx|pptx|csv|tsv|ipynb|tex|svg|png|jpe?g|webp|gif)$/i
export interface MadeFile { path: string; adds: number; dels: number; made: boolean }

/** What the steps of a turn wrote, one entry for each file. */
export function madeIn(calls: ToolCall[], result: (id: string) => Message | undefined): MadeFile[] {
  const files = new Map<string, MadeFile>(), lines = (v: unknown) => (v ? String(v).replace(/\n$/, '').split('\n').length : 0)
  for (const c of calls) {
    const r = result(c.id), path = c.args.path
    if (!['write_file', 'edit_file', 'make_document', 'generate_image'].includes(c.name) || !r || r.isError || typeof path !== 'string') continue
    const f = files.get(path) ?? { path, adds: 0, dels: 0, made: c.name !== 'edit_file' }
    files.set(path, { ...f, adds: f.adds + (r.lines?.adds ?? lines(c.name === 'write_file' ? c.args.content : c.args.new_text)), dels: f.dels + (r.lines?.dels ?? lines(c.name === 'edit_file' ? c.args.old_text : '')) })
  }
  return [...files.values()]
}

/** Stands under the answer. The buttons with a file are handled by the window, like names of files in the text. */
export function Made({ files, onChanges }: { files: MadeFile[]; onChanges(): void }) {
  const [all, setAll] = useState(false)
  const papers = files.filter((f) => f.made && DOCUMENT.test(f.path)).slice(0, 4), shown = all ? files : files.slice(0, 3)
  return (
    <div className="made">
      {papers.length > 0 && <div className="papers">{papers.map((f) => <button key={f.path} data-file={f.path} title={f.path}>{fileIcon(f.path)}<span><b>{folderName(f.path)}</b><small>{f.path.split('.').pop()!.toUpperCase()}</small></span><em>Open</em></button>)}</div>}
      {files.length > papers.length && <section>
        <header><FileDiff /><span>{files.length} file{files.length > 1 ? 's' : ''} changed</span><i className="plus">+{files.reduce((n, f) => n + f.adds, 0)}</i><i className="minus">-{files.reduce((n, f) => n + f.dels, 0)}</i><span className="grow" /><Button onClick={onChanges}>Review</Button></header>
        {shown.map((f) => <button key={f.path} data-file={f.path} title={f.path}>{fileIcon(f.path)}<span>{f.path}</span><i className="plus">+{f.adds}</i><i className="minus">-{f.dels}</i></button>)}
        {files.length > 3 && <button className="rest" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${files.length - 3} more`}<ChevronDown /></button>}
      </section>}
    </div>
  )
}
