import { useEffect, useState } from 'react'
import type { InstalledInfo } from '../../shared/types'
import { api, bridge } from './api'
import { Button } from './Button'

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`)

/** Tells that another version was installed while this one runs, and starts it. */
export function NewVersion({ onError }: { onError(e: unknown): void }) {
  const [info, setInfo] = useState<InstalledInfo>(), [asking, setAsking] = useState(false)
  useEffect(() => {
    const look = () => void api.installed().then(setInfo, () => {})
    look()
    return bridge.onEvent((e) => { if (e.type === 'installed') look() })
  }, [])
  if (!info?.version) return null
  const restart = (when: 'now' | 'idle' | 'never') => { setAsking(false); void api.restart(when).catch(onError) }
  const start = () => void api.installed().then((i) => { setInfo(i); if (i.threads || i.programs) setAsking(true); else restart('now') }, onError)
  return (
    <div className="new-version" role="status">
      <b>{`Zeroth ${info.version} is installed`}</b>
      {info.waiting ? <><small>It starts once every thread is done and you are not busy here.</small><div><Button onClick={() => restart('never')}>Cancel</Button><Button onClick={() => restart('now')}>Restart now</Button></div></>
        : asking ? <><small>{[info.threads && `${count(info.threads, 'thread is', 'threads are')} still working.`, info.programs && `${count(info.programs, 'program in a terminal ends', 'programs in terminals end')} with a restart.`].filter(Boolean).join(' ')}</small>
          {info.threads > 0 && info.names?.slice(0, 3).map((n, i) => <small key={i} translate="no">{n}</small>)}
          <div>{info.threads > 0 && <Button kind="primary" onClick={() => restart('idle')}>When done</Button>}<Button onClick={() => restart('now')}>Restart now</Button><Button kind="plain" onClick={() => setAsking(false)}>Later</Button></div></>
        : <><small>This window still runs the earlier version.</small><div><Button kind="primary" onClick={start}>Restart</Button></div></>}
    </div>
  )
}
