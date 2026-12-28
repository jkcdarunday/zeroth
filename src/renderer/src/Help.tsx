import { useState } from 'react'
import { api } from './api'
import { Button } from './Button'

/** The latest first. Written for people who use the app, not for those who build it. */
const NEWS: [string, string[]][] = [
  ['Permissions', ['Profiles with your own rules for files, hosts and the network, in the menu below the message box', 'Commands in the sandbox ask before they reach a new host', '“Never ask” refuses what goes beyond the project, and “Lockdown” leaves only reading', 'New folders are used only after you say that you trust them']],
  ['Agents', ['A board on which agents of a thread leave notes for each other', 'Workflows as small programs, and “0th run” in a terminal']],
  ['Window', ['Ctrl+Z takes back archiving, renaming, pinning and changes to projects', 'Terminals across the bottom, side by side', 'The window comes back where it was']],
]
const ADVICE: [string, string][] = [
  ['No model is listed', 'Without a server, let Zeroth run models itself: Models in the side bar, QVAC. With one, look below whether it answers. Its address is under Settings, Model providers. A server on another computer must listen on more than localhost.'],
  ['The first answer takes very long', 'The server may be loading the model, or reading a long conversation again. Later answers are faster while the beginning of the conversation stays the same.'],
  ['Commands fail to reach the network', 'Commands run in a sandbox. Allow the host when you are asked, or list it under Settings, Permissions.'],
  ['The agent forgets the beginning', 'Long threads are condensed when the context is full. Raise the context limit under Settings, Configuration if your server allows more.'],
]

export function Help({ onClose, onKeys, onError }: { onClose(): void; onKeys(): void; onError(e: unknown): void }) {
  const [page, setPage] = useState<'news' | 'trouble'>('news'), [report, setReport] = useState<string>(), [said, setSaid] = useState('')
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="dialog help" role="dialog" aria-label="Help">
        <div className="segmented" role="tablist"><Button role="tab" autoFocus aria-selected={page === 'news'} onClick={() => setPage('news')}>What’s new</Button><Button role="tab" aria-selected={page === 'trouble'} onClick={() => setPage('trouble')}>Troubleshooting</Button></div>
        {page === 'news' ? NEWS.map(([title, items]) => <section key={title}><h2>{title}</h2><ul>{items.map((x) => <li key={x}>{x}</li>)}</ul></section>) : <>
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
