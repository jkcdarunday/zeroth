import { useEffect, useState } from 'react'
import changelog from '../../../CHANGELOG.md?raw'
import { DOCS } from '../../shared/brand'
import { inEditor } from './editorBridge'
import { api, isRemote } from './api'
import { Button } from './Button'
import { Markdown } from './Timeline'
import { Overlay } from './Overlay'

/** From the changelog itself, so that nobody has to keep a second list: the newest version, and the one before. */
const NEWS = changelog.split(/^## /m).slice(1).map((part) => { const end = part.indexOf('\n'); return { name: part.slice(0, end).trim(), text: part.slice(end).trim() } }).filter((n) => n.text).slice(0, 2)
const ADVICE: [string, string][] = [
  ['No model is listed', 'Without a server, let Zeroth run models itself: Models in the side bar, QVAC. With one, look below whether it answers. Its address is under Settings, Model providers. A server on another computer must listen on more than localhost.'],
  ['The first answer takes very long', 'The server may be loading the model, or reading a long conversation again. Later answers are faster while the beginning of the conversation stays the same.'],
  ['Commands fail to reach the network', 'Commands run in a sandbox. Allow the host when you are asked, or list it under Settings, Permissions.'],
  ['The agent forgets the beginning', 'Long threads are condensed when the context is full. Raise the context limit under Settings, Configuration if your server allows more.'],
]

export function Help({ onClose, onKeys, onError }: { onClose(): void; onKeys(): void; onError(e: unknown): void }) {
  const [page, setPage] = useState<'news' | 'trouble' | 'use'>('news'), [report, setReport] = useState<string>(), [said, setSaid] = useState('')
  return (
    <Overlay onClose={onClose}>
      <div className="dialog help" role="dialog" aria-label="Help">
        <div className="segmented" role="tablist"><Button role="tab" autoFocus aria-selected={page === 'news'} onClick={() => setPage('news')}>What’s new</Button><Button role="tab" aria-selected={page === 'trouble'} onClick={() => setPage('trouble')}>Troubleshooting</Button>{!isRemote && !inEditor && <Button role="tab" aria-selected={page === 'use'} onClick={() => setPage('use')}>What it uses</Button>}</div>
        {page === 'news' ? NEWS.map((n) => <section key={n.name}><h2>{n.name === 'Next' ? 'Not released yet' : `Version ${n.name}`}</h2><div translate="no"><Markdown text={n.text} /></div></section>) : page === 'use' ? <Use onError={onError} /> : <>
          {ADVICE.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}
          <h2>Report</h2>
          <small>What helps to find a fault: versions, settings and the last lines of the log. Keys, your name and conversations are left out. It stays on this computer; read it before you give it to anyone.</small>
          {report === undefined ? <Button onClick={() => { setReport('Collecting…'); void api.diagnostics().then(setReport, (e) => { setReport(undefined); onError(e) }) }}>Make a report</Button> : <textarea readOnly rows={12} aria-label="Report" value={report} />}
        </>}
        <footer>{said && <small role="status">{said}</small>}<span className="grow" />
          {page === 'trouble' && <Button onClick={() => void api.showData('logs').catch(onError)}>Show the log files</Button>}
          {page === 'trouble' && report && <><Button onClick={() => void navigator.clipboard.writeText(report).then(() => setSaid('Copied.'), onError)}>Copy</Button><Button onClick={() => void api.saveAs('zeroth-report.txt', btoa(new TextEncoder().encode(report).reduce((s, b) => s + String.fromCharCode(b), ''))).catch(onError)}>Save…</Button></>}
          {page === 'news' && <Button onClick={() => void window.open(DOCS)}>Documentation</Button>}{page === 'news' && <Button onClick={onKeys}>Keyboard shortcuts</Button>}<Button kind="primary" onClick={onClose}>Close</Button></footer>
      </div>
    </Overlay>
  )
}

/** Looks every two seconds, as long as it is shown. */
function Use({ onError }: { onError(e: unknown): void }) {
  const [parts, setParts] = useState<Awaited<ReturnType<typeof api.ownUse>>>([]), [tracing, setTracing] = useState(false), [said, setSaid] = useState('')
  useEffect(() => { const look = () => void api.ownUse().then(setParts, onError); look(); const t = setInterval(look, 2000); return () => clearInterval(t) }, [onError])
  const mb = (n: number) => `${Math.round(n / 1e6)} MB`
  return <>
    <table className="use"><thead><tr><th>Part</th><th>Processor</th><th>Memory</th></tr></thead>
      <tbody>{parts.map((p, i) => <tr key={i}><td translate="no">{p.name}</td><td>{p.cpu.toFixed(0)}%</td><td>{mb(p.memory)}</td></tr>)}</tbody>
      <tfoot><tr><td>Together</td><td>{parts.reduce((n, p) => n + p.cpu, 0).toFixed(0)}%</td><td>{mb(parts.reduce((n, p) => n + p.memory, 0))}</td></tr></tfoot></table>
    <small>100% is one core. Commands of the agent and model servers are programs of their own and not listed here.</small>
    <h2>Recording</h2><small>If Zeroth is slow, record while you do what is slow. ui.perfetto.dev shows such files. The file can hold titles and addresses of pages that were open, so look at whom you give it to.</small>
    <Button onClick={() => void api.trace(!tracing).then((at) => { setTracing(!tracing); setSaid(at ? `Saved as ${at}` : '') }, onError)}>{tracing ? 'Stop and save' : 'Record'}</Button>{said && <small role="status">{said}</small>}
  </>
}
