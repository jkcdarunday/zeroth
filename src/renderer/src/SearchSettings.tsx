import { useEffect, useState } from 'react'
import type { SearchServer } from '../../shared/types'
import { api, bridge } from './api'
import { Button } from './Button'
import { type PageProps, Pick, Row, Text } from './SettingsParts'

const WORDS = { none: 'Not set up', making: 'Being set up', running: 'Running', stopped: 'Starts with the next search' }
const NOTES = {
  browser: 'The agent opens a search page in its browser. That is slower and fills more of its context.',
  exa: 'Works at once, without an account. The words of each search go to the company Exa, which allows only a few for free in a while. After that the agent uses its browser.',
  here: 'SearXNG asks several search engines at once, without an account. The words of a search go to them.',
  server: 'The address of a SearXNG server. It has to allow json under search.formats.',
}

/** How the agent searches the web. */
export function SearchSettings({ draft, set, onError }: PageProps & { onError(message: string): void }) {
  const [state, setState] = useState<SearchServer>(), [typing, setTyping] = useState(false)
  const kind = draft.searchHere ? 'here' : draft.searchUrl === 'exa' ? 'exa' : draft.searchUrl || typing ? 'server' : 'browser', missing = state && !state.program
  useEffect(() => {
    let live = true
    void api.searchState().then((s) => { if (live) setState(s) }, () => {})
    const off = bridge.onEvent((e) => { if (e.type === 'search-server') setState(e.server) })
    return () => { live = false; off() }
  }, [])
  // What went wrong is shown in the row itself.
  const act = (what: Parameters<typeof api.searchAct>[0]) => void api.searchAct(what).catch((e: Error) => { if (what !== 'start' && what !== 'update') onError(e.message) })
  const to = (k: string) => {
    setTyping(k === 'server')
    set({ searchHere: k === 'here', ...(k === 'browser' || k === 'exa' ? { searchUrl: k === 'exa' ? 'exa' : '' } : draft.searchUrl === 'exa' && { searchUrl: '' }) })
    if (k === 'here') act('start'); else if (kind === 'here') act('stop')
  }
  return (
    <>
      <Row label="Web search" note={NOTES[kind]}><Pick value={kind} options={{ browser: 'In the browser', exa: 'Exa, nothing to set up', here: 'SearXNG, run by Zeroth', server: 'A SearXNG server of mine' }} onChange={to} /></Row>
      {kind === 'server' && <Row label="Address of the server"><Text value={draft.searchUrl} placeholder="http://localhost:8888" onChange={(v) => set({ searchUrl: v.trim() })} /></Row>}
      {kind === 'here' && <Row label="SearXNG" bad={missing || (state?.state !== 'making' && !!state?.note)} note={missing ? 'It runs in a container, which needs Podman or Docker. Neither is installed here.' : state?.note ?? 'Reached from this computer only. It stops when Zeroth closes.'}>
        {state && !missing && <>
          <span className={`state ${state.state === 'running' ? 'on' : ''}`}>{WORDS[state.state]}</span>
          {state.state === 'making' ? <Button type="button" onClick={() => act('stop')}>Cancel</Button> : <>
            {state.state === 'stopped' && <Button type="button" onClick={() => act('start')}>Start</Button>}
            <Button type="button" title="Fetches the newest version. Worth a try when searches find nothing." onClick={() => act('update')}>Update</Button>
            <Button type="button" kind="danger" title="Deletes it and what was downloaded for it" onClick={() => { set({ searchHere: false }); act('remove') }}>Remove</Button></>}
        </>}
      </Row>}
    </>
  )
}
