import { AArrowDown, AArrowUp, Search } from 'lucide-react'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useEffect, useRef, useState } from 'react'
import type { TerminalInfo } from '../../shared/types'
import { api, bridge } from './api'
import { Button } from './Button'
import { FASTER, wheelWay } from './fastScroll'

/** One terminal, of the user or of the agent. */
export function TerminalPane({ info, onQuote, onError }: { info: TerminalInfo; onQuote?(name: string, text: string): void; onError(e: unknown): void }) {
  return <><Screen info={info} onQuote={onQuote} onError={onError} />{info.agent && <p className="hint term-note">Started by the agent{info.sandboxed ? ', in the sandbox' : ''}: <code>{info.command}</code></p>}</>
}

function Screen({ info, onQuote, onError }: { info: TerminalInfo; onQuote?(name: string, text: string): void; onError(e: unknown): void }) {
  const [chosen, setChosen] = useState(''), [size, setSize] = useState(() => Number(localStorage.getItem('terminal-size')) || 12.5), [finding, setFinding] = useState<string>()
  const shown = useRef<{ term: Terminal; search: SearchAddon; fit: () => void }>(undefined)
  const box = useRef<HTMLDivElement>(null)
  const [exited] = useState(info.exitCode !== undefined)
  useEffect(() => {
    const css = getComputedStyle(document.documentElement), value = (name: string) => css.getPropertyValue(name).trim()
    const colours = () => ({ background: value('--bg'), foreground: value('--text'), cursor: value('--accent') })
    const term = new Terminal({
      fontFamily: value('--mono'), fontSize: size, allowProposedApi: true, scrollback: 5000, minimumContrastRatio: 4.5, disableStdin: exited,
      theme: colours(),
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    const search = new SearchAddon()
    term.loadAddon(search)
    term.onSelectionChange(() => setChosen(term.getSelection().trim()))
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || !(e.ctrlKey || e.metaKey)) return true
      if (e.shiftKey && e.key.toLowerCase() === 'c' && term.hasSelection()) { void navigator.clipboard.writeText(term.getSelection()); e.preventDefault(); e.stopPropagation(); return false }
      if (e.shiftKey && e.key.toLowerCase() === 'f') { setFinding(''); e.preventDefault(); e.stopPropagation(); return false }
      // These mean nothing to a shell, so they go on to the window.
      if (/^[0-9`]$/.test(e.key) || (e.shiftKey && e.key.toLowerCase() !== 'v')) return false
      return true
    })
    term.open(box.current!)
    // Programs that fill the screen or follow the mouse get the wheel themselves.
    const wheel = (e: WheelEvent) => {
      if (!e.shiftKey || term.buffer.active.type === 'alternate' || term.modes.mouseTrackingMode !== 'none') return
      e.preventDefault(); e.stopPropagation()
      term.scrollLines(Math.sign(wheelWay(e)) * 3 * FASTER)
    }
    const frame = box.current!
    frame.addEventListener('wheel', wheel, { capture: true, passive: false })
    const resize = () => { fit.fit(); void api.terminalResize(info.id, term.cols, term.rows).catch(() => {}) }
    shown.current = { term, search, fit: resize }
    resize()
    const watch = new ResizeObserver(resize)
    watch.observe(box.current!)
    const look = new MutationObserver(() => { term.options.theme = colours() })
    look.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] })
    // Data that arrives before the replay is held back, so the order stays right.
    let early: { data: string; end: number }[] | undefined = []
    const off = bridge.onEvent((e) => {
      if (e.type !== 'terminal-data' || e.id !== info.id) return
      if (early) early.push(e)
      else term.write(e.data)
    })
    api.terminalReplay(info.id).then(({ text, end }) => {
      term.write(text)
      for (const d of early ?? []) if (d.end > end) term.write(d.data)
      early = undefined
      term.focus()
    }, onError)
    const typed = term.onData((d) => void api.terminalWrite(info.id, d).catch(onError))
    return () => { frame.removeEventListener('wheel', wheel, true); off(); typed.dispose(); watch.disconnect(); look.disconnect(); term.dispose() }
  }, [info.id])
  const scale = (by: number) => { const next = Math.min(24, Math.max(8, size + by)); setSize(next); localStorage.setItem('terminal-size', String(next)); if (shown.current) { shown.current.term.options.fontSize = next; shown.current.fit() } }
  const look = { decorations: { matchOverviewRuler: '#888', activeMatchColorOverviewRuler: '#f90', matchBackground: '#66551e', activeMatchBackground: '#b8720a' } }
  return <><div className="bar term-bar">
    {finding === undefined ? <span className="grow">{info.command && <code>{info.command.slice(0, 80)}</code>}</span> : <input className="grow" autoFocus aria-label="Find in the terminal" placeholder="Find in the terminal" value={finding} onChange={(e) => { setFinding(e.target.value); shown.current?.search.findPrevious(e.target.value, { ...look, incremental: true }) }} onKeyDown={(e) => { if (e.key === 'Enter') shown.current?.search[e.shiftKey ? 'findNext' : 'findPrevious'](finding, look); if (e.key === 'Escape') { e.stopPropagation(); shown.current?.search.clearDecorations(); setFinding(undefined); shown.current?.term.focus() } }} />}
    {chosen && onQuote && <Button onClick={() => onQuote(`Terminal: ${info.name}`, chosen)}>Add to the message</Button>}
    <button className="icon" aria-label="Find in the terminal" title="Find (Ctrl+Shift+F)" onClick={() => setFinding(finding === undefined ? '' : undefined)}><Search /></button>
    <button className="icon" aria-label="Smaller text" title="Smaller text" onClick={() => scale(-1)}><AArrowDown /></button><button className="icon" aria-label="Larger text" title="Larger text" onClick={() => scale(1)}><AArrowUp /></button>
  </div><div className="term" ref={box} /></>
}
