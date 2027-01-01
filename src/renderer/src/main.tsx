import { Fragment, type ReactNode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { api, bridge, isRemote } from './api'
import { Boundary } from './Boundary'
import { Button } from './Button'
import { scrollFaster } from './fastScroll'
import { loadLanguage } from './i18n'
import { tr } from './i18n/words'
import { QuickChat, ThreadWindow } from './Small'
import type { PaneKind } from './panel'
import { PaneWindow } from './PaneWindow'
import './style.css'
import './settings.css'
import './shell.css'
import './code.css'
import './phone.css'
import { inExtension, pairWith } from './webBridge'

function Remote() {
  const [stage, setStage] = useState<'pairing' | 'in' | 'out'>(inExtension && !localStorage.getItem('key') ? 'out' : location.hash.length > 1 ? 'pairing' : 'in')
  const [problem, setProblem] = useState<string>(), [pasted, setPasted] = useState('')
  useEffect(() => {
    const out = () => setStage('out')
    window.addEventListener('unpaired', out)
    return () => window.removeEventListener('unpaired', out)
  }, [])
  if (stage === 'in') return <InLanguage><App /></InLanguage>
  const code = location.hash.slice(1)
  const paste = async () => {
    const url = URL.canParse(pasted.trim()) ? new URL(pasted.trim()) : undefined
    if (!url || !/^(127\.0\.0\.1|localhost)$/.test(url.hostname) || !url.hash) return setProblem('That is not a pairing link for this computer. In Zeroth, remote control has to be reachable at "This computer only".')
    localStorage.setItem('at', url.origin)
    const p = await pairWith(url.hash.slice(1))
    if (p) return setProblem(p)
    setStage('in')
  }
  if (inExtension) return (
    <main className="pairing"><h1>Zeroth</h1>
      <p>In Zeroth, open Settings, Connections, switch on remote control, choose “Pair a device” and copy the link here.</p>
      <form onSubmit={(e) => { e.preventDefault(); void paste() }}><input autoFocus aria-label="Pairing link" placeholder="http://127.0.0.1:47800/#…" value={pasted} onChange={(e) => setPasted(e.target.value)} /><Button kind="primary">Connect</Button></form>
      {problem && <p className="bad">{problem}</p>}</main>
  )
  return (
    <main className="pairing">
      <h1>Zeroth</h1>
      {stage === 'pairing'
        ? <><p>This device will be able to follow your threads, talk to the agent and answer its questions.</p>
            <Button kind="primary" onClick={async () => { const p = await pairWith(code); if (p) return setProblem(p); history.replaceState(null, '', '/'); setStage('in') }}>Pair this device</Button></>
        : <p>This device is not paired. On your computer, open Settings, Connections, and make a pairing link.</p>}
      {problem && <p className="bad">{problem}</p>}
    </main>
  )
}
scrollFaster()
const ask = window.confirm.bind(window)
window.confirm = (text) => ask(text && tr(text))
const alone = !isRemote && /^#thread=([\w-]+)$/.exec(location.hash)?.[1], quick = !isRemote && location.hash === '#quick', pane = !isRemote && /^#pane=(.+)$/.exec(location.hash)?.[1], part = pane ? JSON.parse(decodeURIComponent(pane)) as [string, PaneKind, string | undefined | null] : undefined
if (quick) document.documentElement.classList.add('clear')
/** Draws the page once its language is there, and anew when the user picks another. */
function InLanguage({ children }: { children: ReactNode }) {
  const [code, setCode] = useState<string>()
  useEffect(() => {
    let wanted: string | undefined
    const load = (next: string) => { if (next !== wanted) { wanted = next; void loadLanguage(next).then(setCode) } }
    api.getState().then((s) => load(s.settings.language), () => load(''))
    return bridge.onEvent((e) => { if (e.type === 'settings') load(e.settings.language) })
  }, [])
  return code ? <Fragment key={code}>{children}</Fragment> : null
}
createRoot(document.getElementById('root')!).render(<Boundary whole>{isRemote ? <Remote /> : <InLanguage>{quick ? <QuickChat /> : part ? <PaneWindow id={part[0]} kind={part[1]} of={part[2] ?? undefined} /> : alone ? <ThreadWindow id={alone} /> : <App />}</InLanguage>}</Boundary>)
