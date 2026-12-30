import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from './Button'
import { useGiveBack } from './focus'

/** Marks every place where the text appears in the open thread, and steps through them. */
export function FindInThread({ version, step, onClose }: { /** Changes with the thread. */ version: unknown; /** Counts presses of the shortcuts for the next and the previous one. */ step: { n: number; by: number }; onClose(): void }) {
  useGiveBack()
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const [found, setFound] = useState<Range[]>([])
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const box = document.querySelector('.chat:not(.second) .column'), wanted = query.toLowerCase(), ranges: Range[] = []
    if (box && wanted) {
      const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
      for (let n = walk.nextNode(); n && ranges.length < 2000; n = walk.nextNode()) {
        const text = n.textContent!.toLowerCase()
        for (let i = text.indexOf(wanted); i >= 0; i = text.indexOf(wanted, i + wanted.length)) {
          const r = new Range()
          r.setStart(n, i)
          r.setEnd(n, i + wanted.length)
          ranges.push(r)
        }
      }
    }
    setFound(ranges)
    CSS.highlights.set('find', new Highlight(...ranges))
    return () => { CSS.highlights.delete('find') }
  }, [query, version])
  const now = found.length ? ((at % found.length) + found.length) % found.length : 0
  useEffect(() => {
    const r = found[now]
    if (!r) return
    CSS.highlights.set('find-now', new Highlight(r))
    r.startContainer.parentElement?.scrollIntoView({ block: 'center' })
    return () => { CSS.highlights.delete('find-now') }
  }, [found, now])
  useEffect(() => { if (step.n) setAt((x) => x + step.by) }, [step])
  return (
    <form className="find" onSubmit={(e) => { e.preventDefault(); setAt(at + 1) }}>
      <input ref={input} autoFocus aria-label="Find in this thread" placeholder="Find in this thread" value={query} onChange={(e) => { setQuery(e.target.value); setAt(0) }} onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
        if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); setAt(at - 1) }
      }} />
      <small>{query && (found.length ? `${now + 1} of ${found.length}` : 'Nothing found')}</small>
      <Button type="button" onClick={() => setAt(at - 1)}>Previous</Button><Button>Next</Button>
      <button type="button" className="icon" aria-label="Close search" title="Close search" onClick={onClose}><X /></button>
    </form>
  )
}
