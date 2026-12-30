import { useState } from 'react'
import changelog from '../../../CHANGELOG.md?raw'
import { api } from './api'
import { Button } from './Button'
import { Markdown } from './Timeline'
import { useGiveBack } from './focus'

/** From the changelog itself, so that nobody has to keep a second list: the newest version, and the one before. */
const NEWS = changelog.split(/^## /m).slice(1).map((part) => { const end = part.indexOf('\n'); return { name: part.slice(0, end).trim(), text: part.slice(end).trim() } }).filter((n) => n.text).slice(0, 2)
const ADVICE: [string, string][] = [
  ['No model is listed', 'Without a server, let Zeroth run models itself: Models in the side bar, QVAC. With one, look below whether it answers. Its address is under Settings, Model providers. A server on another computer must listen on more than localhost.'],
  ['The first answer takes very long', 'The server may be loading the model, or reading a long conversation again. Later answers are faster while the beginning of the conversation stays the same.'],
  ['Commands fail to reach the network', 'Commands run in a sandbox. Allow the host when you are asked, or list it under Settings, Permissions.'],
  ['The agent forgets the beginning', 'Long threads are condensed when the context is full. Raise the context limit under Settings, Configuration if your server allows more.'],
]

export function Help({ onClose, onKeys, onError }: { onClose(): void; onKeys(): void; onError(e: unknown): void }) {
  useGiveBack()
  const [page, setPage] = useState<'news' | 'trouble'>('news'), [report, setReport] = useState<string>(), [said, setSaid] = useState('')
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="dialog help" role="dialog" aria-label="Help">
        <div className="segmented" role="tablist"><Button role="tab" autoFocus aria-selected={page === 'news'} onClick={() => setPage('news')}>What’s new</Button><Button role="tab" aria-selected={page === 'trouble'} onClick={() => setPage('trouble')}>Troubleshooting</Button></div>
        {page === 'news' ? NEWS.map((n) => <section key={n.name}><h2>{n.name === 'Next' ? 'Not released yet' : `Version ${n.name}`}</h2><div translate="no"><Markdown text={n.text} /></div></section>) : <>
          {ADVICE.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}
          <h2>Report</h2>
          <small>What helps to find a fault: versions, settings and the last lines of the log. Keys, your name and conversations are left out. It stays on this computer; read it before you give it to anyone.</small>
          {report === undefined ? <Button onClick={() => { setReport('Collecting…'); void api.diagnostics().then(setReport, (e) => { setReport(undefined); onError(e) }) }}>Make a report</Button> : <textarea readOnly rows={12} aria-label="Report" value={report} />}
        </>}
        <footer>{said && <small role="status">{said}</small>}<span className="grow" />
          {page === 'trouble' && <Button onClick={() => void api.showData('logs').catch(onError)}>Show the log files</Button>}
          {page === 'trouble' && report && <><Button onClick={() => void navigator.clipboard.writeText(report).then(() => setSaid('Copied.'), onError)}>Copy</Button><Button onClick={() => void api.saveAs('zeroth-report.txt', btoa(new TextEncoder().encode(report).reduce((s, b) => s + String.fromCharCode(b), ''))).catch(onError)}>Save…</Button></>}
          {page === 'news' && <Button onClick={onKeys}>Keyboard shortcuts</Button>}<Button kind="primary" onClick={onClose}>Close</Button></footer>
      </div>
    </div>
  )
}
