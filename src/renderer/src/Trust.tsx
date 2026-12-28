import { useEffect, useState } from 'react'
import type { PackInfo } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'

export function PackContents({ pack }: { pack: PackInfo }) {
  return (
    <>
      {pack.error && <p className="bad">It cannot be used: {pack.error}</p>}
      {pack.servers.length > 0 && <><strong>Starts these MCP servers</strong><pre>{pack.servers.join('\n')}</pre></>}
      {pack.hooks.length > 0 && <><strong>Runs these hooks</strong><pre>{pack.hooks.join('\n')}</pre></>}
      {!!pack.processes?.length && <><strong>Keeps these programs running</strong><pre>{pack.processes.join('\n')}</pre></>}
    </>
  )
}

/** Shown while a project has programs of its own that the user has not trusted. `check` changes when it is worth looking again. */
export function Trust({ project, check, known, onTrust, onError }: { project: string; check: unknown; /** Undefined until the user was asked. */ known?: 'yes' | 'no'; onTrust(t: 'yes' | 'no'): void; onError(e: unknown): void }) {
  const [pack, setPack] = useState<PackInfo>()
  const [hidden, setHidden] = useState<string>()
  useEffect(() => { let live = true; api.projectPack(project).then((p) => live && setPack(p), () => {}); return () => { live = false } }, [project, check])
  if (!known) return (
    <div className="aside trust" role="alertdialog" aria-label="Trust this folder">
      <div><strong>Do you trust the files in this folder?</strong></div>
      <code className="path" translate="no">{project}</code>
      <small>If you do, instructions, skills and agents that come with it guide the agent. Say no for the work of strangers: the agent can still read and change files, but they do not speak for you.</small>
      <div className="row"><Button kind="primary" onClick={() => onTrust('yes')}>Yes, I trust it</Button><Button onClick={() => onTrust('no')}>No</Button></div>
    </div>
  )
  if (known === 'no') return null
  if (!pack || pack.trusted || hidden === pack.hash || !(pack.servers.length || pack.hooks.length || pack.error)) return null
  return (
    <div className="aside trust">
      <div><strong>This project brings its own programs</strong><Button aria-label="Dismiss" onClick={() => setHidden(pack.hash)}>×</Button></div>
      <PackContents pack={pack} />
      {!pack.error && <><small>They run outside the sandbox, with the same access to this computer as you have. If they change, you are asked again.</small>
        <div className="row"><Button kind="primary" onClick={() => api.trustProject(project, pack.hash).then(() => setPack({ ...pack, trusted: true }), onError)}>Trust and use them</Button><Button onClick={() => setHidden(pack.hash)}>Not now</Button></div></>}
    </div>
  )
}
