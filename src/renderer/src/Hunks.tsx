import { Fragment, useEffect, useMemo, useState } from 'react'
import type { DiffLine, Hunk } from '../../shared/diff'
import type { Finding } from '../../shared/types'
import { Button } from './Button'
import { escape, langOf, markRange, paintLines, wordsChanged } from './code'
import { CommentForm } from './PlanPane'
import type { ReviewComment } from './Review'

export interface LineTools { open(file: string): void; editor(file: string, line: number): void; save(file: string, line: number, before: string, text: string): Promise<void> }
export interface FindingActions { fix(f: Finding): void; dismiss(f: Finding): void }
export function FindingView({ f, actions, where }: { f: Finding; actions: FindingActions; where?: boolean }) {
  return (
    <div className={`comment finding ${f.severity}`} data-finding={f.id}>
      <span><strong>{{ high: 'Serious', medium: 'Problem', low: 'Minor' }[f.severity]}</strong> {where && <code>{f.file}:{f.line} </code>}{f.text}</span>
      <span className="ops"><Button onClick={() => actions.fix(f)}>Ask to fix</Button><Button onClick={() => actions.dismiss(f)}>Dismiss</Button></span>
    </div>
  )
}

/** Which removed line became which added one: they stand in blocks of the same order. */
export function pairs(lines: DiffLine[]): Map<number, number> {
  const out = new Map<number, number>()
  for (let i = 0; i < lines.length;) {
    if (lines[i]!.kind !== 'del') { i++; continue }
    let d = i; while (lines[d]?.kind === 'del' || lines[d]?.kind === 'meta') d++
    let a = d; while (lines[a]?.kind === 'add') a++
    const dels = [...lines.keys()].slice(i, d).filter((n) => lines[n]!.kind === 'del')
    dels.forEach((n, k) => { if (d + k < a) out.set(n, d + k) })
    i = Math.max(a, i + 1)
  }
  return out
}

/** Each line of a hunk in colour, with the words that changed marked. */
function painted(file: string, lines: DiffLine[]): string[] {
  const lang = langOf(file), out = lines.map((l) => escape(l.text))
  for (const side of ['del', 'add'] as const) {
    const at = [...lines.keys()].filter((i) => lines[i]!.kind === side || lines[i]!.kind === 'ctx')
    paintLines(at.map((i) => lines[i]!.text).join('\n'), lang).forEach((html, k) => { out[at[k]!] = html })
  }
  for (const [d, a] of pairs(lines)) {
    const w = wordsChanged(lines[d]!.text, lines[a]!.text)
    if (w) { out[d] = markRange(out[d]!, ...w[0]); out[a] = markRange(out[a]!, ...w[1]) }
  }
  return out
}

export function HunkView({ file, hunk, comments, onComments, findings, actions, tools, split }: { file: string; hunk: Hunk; tools?: LineTools; split?: boolean; comments: ReviewComment[]; onComments(c: ReviewComment[]): void; findings: Finding[]; actions: FindingActions }) {
  const [draft, setDraft] = useState<number>()
  const [editing, setEditing] = useState<number>()
  const html = useMemo(() => painted(file, hunk.lines), [file, hunk])
  const lineOf = (l: DiffLine) => l.newNo ?? l.oldNo ?? 0
  const line = (i: number | undefined) => {
    const l = i === undefined ? undefined : hunk.lines[i]
    if (!l || i === undefined) return <div className="line empty" />
    return (
      <div className={`line ${l.kind}`}>
        {l.kind !== 'meta' && <Button className="add-comment" aria-label={`Comment on line ${lineOf(l)}`} onClick={() => setDraft(i)}>+</Button>}
        {tools && l.newNo ? <button className="no" title="Open in your editor" onClick={() => tools.editor(file, l.newNo!)}>{l.newNo}</button> : <span className="no">{lineOf(l) || ''}</span>}
        {editing === i && tools ? <textarea className="edit-line" aria-label="Edit line" autoFocus spellCheck={false} rows={1} defaultValue={l.text} onBlur={() => setEditing(undefined)} onKeyDown={(e) => {
          if (e.key === 'Escape') setEditing(undefined)
          if (e.key !== 'Enter' || e.shiftKey) return
          e.preventDefault()
          const text = e.currentTarget.value
          setEditing(undefined)
          if (text !== l.text) void tools.save(file, l.newNo!, l.text, text)
        }} /> : <code title={tools && l.newNo ? 'Double-click to edit' : undefined} onDoubleClick={() => { if (tools && l.newNo) setEditing(i) }} dangerouslySetInnerHTML={{ __html: { add: '+', del: '-', ctx: ' ', meta: '' }[l.kind] + html[i] }} />}
      </div>
    )
  }
  const under = (i: number | undefined) => {
    if (i === undefined) return null
    const l = hunk.lines[i]!
    const here = comments.filter((c) => c.file === file && c.line === lineOf(l) && c.code === l.text)
    const found = l.kind === 'del' ? [] : findings.filter((f) => f.line === l.newNo)
    return <>
      {here.map((c) => <div className="comment" key={c.id}>{c.text}<Button aria-label="Remove comment" onClick={() => onComments(comments.filter((x) => x.id !== c.id))}>×</Button></div>)}
      {found.map((f) => <FindingView key={f.id} f={f} actions={actions} />)}
      {draft === i && <CommentForm onDone={(text) => {
        if (text) onComments([...comments, { id: crypto.randomUUID(), file, line: lineOf(l), code: l.text, text }])
        setDraft(undefined)
      }} />}
    </>
  }
  if (!split) return <div className="lines">{hunk.lines.map((_, i) => <div key={i}>{line(i)}{under(i)}</div>)}</div>
  const mate = pairs(hunk.lines), taken = new Set(mate.values())
  return <div className="lines split">{hunk.lines.map((l, i) => {
    if (taken.has(i)) return null
    const [left, right] = l.kind === 'del' ? [i, mate.get(i)] : l.kind === 'add' ? [undefined, i] : [i, i]
    return <Fragment key={i}><div className="both">{line(left)}{line(right)}</div>{under(left)}{right !== left && under(right)}</Fragment>
  })}</div>
}

/** Lines between two changes, which git leaves out. */
export function Hidden({ file, from, to, load }: { file: string; from: number; /** Without it, up to the end of the file. */ to?: number; load(): Promise<string[]> }) {
  const [lines, setLines] = useState<string[]>(), [failed, setFailed] = useState(false)
  useEffect(() => setLines(undefined), [file, from, to])
  if (to !== undefined && to < from) return null
  if (lines) return <div className="lines">{lines.map((html, i) => <div className="line" key={i}><span className="no">{from + i}</span><code dangerouslySetInnerHTML={{ __html: ` ${html}` }} /></div>)}</div>
  return <Button className="hidden-lines" disabled={failed} onClick={() => load().then((all) => setLines(paintLines(all.join('\n'), langOf(file)).slice(from - 1, to)), () => setFailed(true))}>{failed ? 'Not available' : to === undefined ? 'Show the rest of the file' : `Show ${to - from + 1} more line${to > from ? 's' : ''}`}</Button>
}
