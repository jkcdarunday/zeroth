import { MessageCircle } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { ApprovalRequest, EditorInfo, RunStatus, Thread, ThreadMeta } from '../../shared/types'
import { api, bridge } from './api'
import type { ModelsByProvider } from './App'
import { Button } from './Button'
import { Composer, type ComposerHandle } from './Composer'
import { localCommand } from './commands'
import { editorFor } from './editorContext'
import { applyEvent } from './threadState'
import { Approvals, Timeline } from './Timeline'

/** Another thread next to the main one, to watch and steer two at once. Side panels belong to the main thread. */
export function SecondThread({ id, editors, run, threads, statuses, approvals, models, maxContext, voice, tools, side, onSwap, onClose, onOpenThread }: {
  id: string; editors: EditorInfo[]; run: { status: RunStatus; detail?: string }; threads: ThreadMeta[]; statuses: Record<string, { status: RunStatus }>; approvals: ApprovalRequest[]
  models: ModelsByProvider; maxContext: number; voice: boolean; /** Instead of the usual buttons, in a window of its own. */ tools?: ReactNode; /** Shown in the side panel of the thread it belongs to. */ side?: boolean; onSwap(): void; onClose(): void; onOpenThread(id: string): void
}) {
  const [thread, setThread] = useState<Thread>()
  const [error, setError] = useState<string>()
  const composer = useRef<ComposerHandle>(null)
  const fail = (e: unknown) => setError((e as Error).message)
  useEffect(() => {
    let live = true
    api.getThread(id).then(({ thread: t }) => { if (live) { setThread(t); if (t.unread) void api.updateThread(id, { unread: false }) } }, fail)
    const off = bridge.onEvent((e) => {
      if (!('threadId' in e) || e.threadId !== id) return
      if (e.type === 'error') setError(e.message)
      if (e.type === 'thread-patch' && e.patch.unread) void api.updateThread(id, { unread: false })
      setThread((t) => t && applyEvent(t, e))
    })
    return () => { live = false; off() }
  }, [id])
  const own = threads.filter((t) => t.parentId === id)
  // What a side chat knows of the main thread is not repeated here.
  const seen = useMemo(() => thread && (side ? { ...thread, messages: thread.messages.filter((m) => m.createdAt >= thread.createdAt && m.synthetic !== 'moved') } : thread), [thread, side])
  if (!thread || !seen) return <main className="chat second">{error && <p className="error">{error}</p>}</main>
  const children = new Map(own.filter((t) => t.parentCall).map((meta) => [meta.parentCall!, { meta, running: (statuses[meta.id]?.status ?? 'idle') !== 'idle' }]))
  return (
    <main className={`chat second ${side ? 'beside' : ''}`} data-status={run.status} aria-label={side ? 'Side chat' : 'Second thread'}>
      {side ? !seen.messages.length && <div className="side-hint"><MessageCircle /><strong>Side chat</strong><p>Ask something without interrupting the main thread. It knows what was said there so far, and only reads.</p></div> : <header>
        <div className="heading"><strong translate="no">{thread.title}</strong><span title={thread.workspace}>{thread.project}{thread.worktree ? ' (separate copy)' : ''}</span></div>
        <div className="tabs">{tools ?? <><Button title="Make this the main thread, with its side panels" onClick={onSwap}>Swap</Button><Button onClick={onClose}>Close</Button></>}</div>
      </header>}
      <Timeline thread={seen} run={run} error={error} subagents={children} actions={{ onText: (x) => composer.current?.insert(x), onContext: (n, x) => composer.current?.attachText(n, x) }} onQuote={(q) => composer.current?.quote(q)} onShowPlan={onSwap} onError={fail} onOpenThread={onOpenThread} />
      <Approvals approvals={approvals.filter((a) => a.threadId === id || own.some((t) => t.id === a.threadId))} current={id} onError={fail} />
      <Composer editor={editorFor(thread, editors)} voice={voice} handle={composer} thread={thread} run={run} models={models} maxContext={maxContext} comments={[]} onClearComments={() => {}} onError={fail}
        onSend={async (text, images, queue, files) => {
          setError(undefined)
          try {
            if (/^\/btw\b/.test(text.trim()) || localCommand(text)) throw new Error(`That command works in the main thread.${side ? '' : ' Use Swap first.'}`)
            await api.send(id, text, images, { queue, files })
          } catch (e) { fail(e); throw e }
        }} />
    </main>
  )
}
