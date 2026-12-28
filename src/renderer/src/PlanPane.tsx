import { marked } from 'marked'
import { useMemo, useState } from 'react'
import type { Thread } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { type ReviewComment, commentsToText } from './Review'
import { Markdown } from './Timeline'

const PLAN = 'Plan'

export function PlanPane({ thread, running, comments, onComments, onError }: {
  thread: Thread; running: boolean; comments: ReviewComment[]; onComments(c: ReviewComment[]): void; onError(e: unknown): void
}) {
  const doc = thread.planDoc
  const [draft, setDraft] = useState<number>()
  const blocks = useMemo(() => marked.lexer(doc?.text ?? '').filter((t) => t.type !== 'space').map((t) => t.raw), [doc?.text])
  const mine = comments.filter((c) => c.file === PLAN)
  const waiting = doc?.status === 'waiting'
  return (
    <>
      <div className="bar"><strong>Plan</strong><span className="grow" />
        {waiting && <Button kind="primary" disabled={running} onClick={() => api.approvePlan(thread.id, mine.length ? commentsToText(mine, '') : '').then(() => onComments(comments.filter((c) => c.file !== PLAN)), onError)}>{mine.length ? 'Proceed with comments' : 'Proceed'}</Button>}
      </div>
      <div className="changes">
        {thread.plan.length > 0 && <ol className="plan">{thread.plan.map((s, i) => <li key={i} className={s.status}>{s.step}</li>)}</ol>}
        {doc && (
          <div className="plan-doc">
            {doc.status === 'approved' && <small>Approved</small>}
            {blocks.map((raw, i) => (
              <div className="block" key={i}>
                {waiting && <Button className="add-comment" aria-label={`Comment on part ${i + 1}`} onClick={() => setDraft(i)}>+</Button>}
                <Markdown text={raw} />
                {mine.filter((c) => c.line === i + 1).map((c) => <div className="comment" key={c.id}>{c.text}<Button aria-label="Remove comment" onClick={() => onComments(comments.filter((x) => x.id !== c.id))}>×</Button></div>)}
                {draft === i && <CommentForm onDone={(text) => { if (text) onComments([...comments, { id: crypto.randomUUID(), file: PLAN, line: i + 1, code: raw, text }]); setDraft(undefined) }} />}
              </div>
            ))}
          </div>
        )}
        {waiting && <p className="hint">Send a message to ask for a different plan, or proceed to start the work.</p>}
        {!doc && !thread.plan.length && <p className="hint">The agent lists its steps here when a task has several parts. Start a message with /plan to approve the plan before any work is done.</p>}
      </div>
    </>
  )
}

export function CommentForm({ onDone }: { onDone(text: string, cancelled?: boolean): void }) {
  return (
    <form className="comment draft" onSubmit={(e) => { e.preventDefault(); onDone(String(new FormData(e.currentTarget).get('text')).trim()) }}>
      <textarea name="text" aria-label="Comment" autoFocus rows={2} placeholder="Tell the agent what to change here" onKeyDown={(e) => {
        if (e.key === 'Escape') onDone('', true)
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form!.requestSubmit() }
      }} />
      <div className="row"><Button type="button" onClick={() => onDone('', true)}>Cancel</Button><Button kind="primary">Add comment</Button></div>
    </form>
  )
}
