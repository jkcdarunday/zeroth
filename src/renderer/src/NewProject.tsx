import { FolderPlus, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { RepoInfo } from '../../shared/api'
import { NAME } from '../../shared/brand'
import { farProject } from '../../shared/far'
import type { ContainerChoice, ProjectSettings, Settings } from '../../shared/types'
import { Button } from './Button'
import { ContainerRows } from './ContainerParts'
import { Overlay } from './Overlay'
import { api, isRemote } from './api'
import { folderFor, folderName, inFolder, isFull } from './places'

export type NewProjectChoice = Pick<ProjectSettings, 'name' | 'folders' | 'trust'> & ContainerChoice

/** Makes a project. A name is enough, and gets a new folder; so is a folder that is there, and gives the name. */
export function NewProject({ host: first, hosts, initial, settings, onDone, onClose }: {
  host?: string; /** Other computers that are connected. */ hosts: string[]; initial?: string; settings: Settings
  onDone(project: string, choice: NewProjectChoice): Promise<void>; onClose(): void
}) {
  const [host, setHost] = useState(first), [typed, setTyped] = useState<string>(), [folders, setFolders] = useState(initial ? [initial] : [])
  const [choice, setChoice] = useState<ContainerChoice>({}), [looking, setLooking] = useState(false), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string>()
  const on = (p: string) => (host ? farProject(host, p) : p), main = folders[0], known = main ? settings.projects[on(main)] : undefined
  const name = typed ?? (main ? known?.name ?? folderName(main) : '')

  // Where new ones are made, and what is there already.
  const [usual, setUsual] = useState<{ at: string; names: string[] }>()
  useEffect(() => {
    let live = true
    setUsual(undefined)
    void (async () => {
      const at = (!host && settings.projectsFolder) || inFolder((await api.listFolders(on('~'))).at, NAME)
      const names = await api.listFolders(on(at)).then((d) => d.names, () => [])
      if (live) setUsual({ at, names })
    })().catch((e: Error) => { if (live) setWrong(e.message) })
    return () => { live = false }
  }, [host, settings.projectsFolder])
  const fresh = !main && name.trim() && usual ? inFolder(usual.at, folderFor(name, usual.names)) : undefined, folder = main ?? fresh

  const [repo, setRepo] = useState<RepoInfo | null>(), [there, setThere] = useState(true)
  useEffect(() => {
    let live = true
    setRepo(undefined); setThere(true)
    if (main) { api.projectInfo(on(main)).then((r) => { if (live) setRepo(r ?? null) }, () => {}); api.listFolders(on(main)).catch(() => { if (live) setThere(false) }) }
    return () => { live = false }
  }, [main, host])

  const add = (f: string) => { setLooking(false); setFolders((x) => (x.includes(f) ? x : [...x, f])) }
  const create = async () => {
    if (!folder || busy) return
    setBusy(true); setWrong(undefined)
    try {
      if (fresh) await api.makeFolder(on(usual!.at))
      if (fresh || !there) await api.makeFolder(on(folder), !!fresh)
      await onDone(on(folder), { ...choice, name: name.trim() && name.trim() !== folderName(folder) ? name.trim() : undefined, folders: folders.slice(1),
        // Nothing is in it yet that could come from a stranger.
        ...(fresh && { trust: 'yes' as const }) })
    } catch (e) { setWrong((e as Error).message); setBusy(false) }
  }
  return (
    <Overlay onClose={onClose}>
      <form className="dialog small new-project" role="dialog" aria-label="Create project" onSubmit={(e) => { e.preventDefault(); void create() }}>
        <h1>Create project</h1>
        <label>Name<input autoFocus value={name} onChange={(e) => setTyped(e.target.value)} placeholder="My project" /></label>
        <div className="project-folders" role="group" aria-label="Folders">
          <header><span>Folders</span><small>Optional</small><span className="grow" />
            {(hosts.length > 0 || host) && <select aria-label="Computer" value={host ?? ''} onChange={(e) => { setHost(e.target.value || undefined); setFolders([]); setLooking(false); setWrong(undefined) }}>
              <option value="">This computer</option>{[...new Set([...(host ? [host] : []), ...hosts])].map((h) => <option key={h} value={h} translate="no">{h}</option>)}</select>}
            {!(host && main) && <Button type="button" icon={<FolderPlus />} onClick={() => { if (host || isRemote) setLooking(!looking); else void api.pickFolder().then((f) => { if (f) add(f) }) }}>Add</Button>}
          </header>
          {folders.map((f, i) => (
            <div className="row middle" key={f}>
              <code className="path grow" translate="no" title={f}>{f}</code>
              {folders.length > 1 && (i ? <Button type="button" kind="plain" title="Threads start in the main folder" onClick={() => setFolders([f, ...folders.filter((x) => x !== f)])}>Make main</Button> : <small>Main folder</small>)}
              <button type="button" className="icon" aria-label={`Remove ${f}`} title={`Remove ${f}`} onClick={() => setFolders(folders.filter((x) => x !== f))}><X /></button>
            </div>
          ))}
          {looking && <Finder on={on} key={host ?? ''} onPick={add} />}
        </div>
        <p className="hint">{fresh ? <>A new folder will be made: <span className="own" translate="no">{fresh}</span></>
          : !main ? 'With only a name, a new folder is made. Or add folders that are there already.'
          : !there ? 'This folder will be made.' : repo ? `A git repository${repo.branch ? `, on ${repo.branch}` : ''}.` : repo === null ? 'Not a git repository, so changes cannot be reviewed or undone there.' : ' '}</p>
        {!isRemote && <details><summary>Where commands run</summary><div className="rows"><ContainerRows value={{ ...known, ...choice }} project={main && on(main)} onChange={(p) => setChoice({ ...choice, ...p })} /></div></details>}
        {wrong && <p className="warning" role="alert">{wrong}</p>}
        <footer><span className="grow" /><Button type="button" onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!folder || busy}>Create project</Button></footer>
      </form>
    </Overlay>
  )
}

/** Finds a folder where the system's own window for that cannot look: on another computer, or from a phone. */
function Finder({ on, onPick }: { on(p: string): string; onPick(folder: string): void }) {
  const [path, setPath] = useState(''), [dirs, setDirs] = useState<Awaited<ReturnType<typeof api.listFolders>>>()
  const near = path.trim().replace(/[^/\\]*$/, '') || (isFull(path.trim()) ? path.trim() : '~'), end = path.trim().slice(near === '~' ? 0 : near.length).toLowerCase()
  useEffect(() => { let live = true; api.listFolders(on(near)).then((d) => { if (live) setDirs(d) }, () => { if (live) setDirs(undefined) }); return () => { live = false } }, [near])
  const use = () => { if (isFull(path.trim())) onPick(path.trim().replace(/(?<=[^/\\:])[/\\]$/, '')) }
  return <>
    <div className="row"><input autoFocus aria-label="Folder" value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); use() } }} placeholder="/path/to/project" /><Button type="button" disabled={!isFull(path.trim())} onClick={use}>Use this folder</Button></div>
    {dirs && <div className="dirs" role="group" aria-label="Folders there">{dirs.up && <Button type="button" onClick={() => setPath(`${dirs.up!.replace(/[/\\]$/, '')}/`)}>↑ Up</Button>}
      {dirs.names.filter((n) => n.toLowerCase().startsWith(end)).slice(0, 200).map((n) => <Button type="button" key={n} translate="no" onClick={() => setPath(`${dirs.at.replace(/[/\\]$/, '')}/${n}/`)}>{n}</Button>)}</div>}
  </>
}
