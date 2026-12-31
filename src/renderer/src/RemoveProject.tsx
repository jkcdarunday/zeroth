import { useEffect, useState } from 'react'
import type { FolderLoss, Settings, ThreadMeta } from '../../shared/types'
import { Button } from './Button'
import { Overlay } from './Overlay'
import { api, isRemote } from './api'
import { hostName, projectName } from './places'
import { hasDraft } from './drafts'

const some = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`
const size = (b: number) => (b < 1e6 ? `${Math.ceil(b / 1e3)} KB` : b < 1e9 ? `${(b / 1e6).toFixed(0)} MB` : `${(b / 1e9).toFixed(1)} GB`)

/** What the user should know before the folder goes. */
function warnings(loss: FolderLoss, copies: number, tasks: number): string[] {
  const { git, repos } = loss
  return [
    git === 'unknown' && 'Git could not look into it, so there may be work in it that is saved nowhere else.',
    git && git !== 'unknown' && git.changes > 0 && `${some(git.changes, 'changed file is', 'changed files are')} not committed.`,
    git && git !== 'unknown' && git.commits > 0 && (git.remote ? `${some(git.commits, 'commit is', 'commits are')} not pushed anywhere.` : `Its history, ${some(git.commits, 'commit')}, is only in this folder.`),
    git && git !== 'unknown' && git.stashes > 0 && `${some(git.stashes, 'stash', 'stashes')} would go with it.`,
    repos > 0 && `${some(repos, 'more git repository is', 'more git repositories are')} in it, whose state was not looked at.`,
    copies > 0 && `${some(copies, 'thread works', 'threads work')} in a separate copy, which cannot be used without this folder.`,
    tasks > 0 && `${some(tasks, 'scheduled task works', 'scheduled tasks work')} there and will fail.`,
  ].filter((x) => typeof x === 'string')
}

/** Takes a project off the list, and its folder to the trash when the user wants that too. */
export function RemoveProject({ project: p, threads, settings, onSave, onGone, onDone, onClose }: {
  project: string; threads: ThreadMeta[]; settings: Settings; onSave(s: Partial<Settings>): Promise<void>; onGone(thread: string): void; onDone(said: string): void; onClose(): void
}) {
  const own = settings.projects[p], name = projectName(settings, p), here = !hostName(p) && !isRemote
  const all = threads.filter((t) => t.project === p && !t.loose && !t.parentId), open = all.filter((t) => !t.archived)
  // What was opened and never used goes, the rest is kept.
  const blank = all.filter((t) => t.empty && !t.pinned && !hasDraft(t.id)), mine = open.filter((t) => !blank.includes(t))
  const [loss, setLoss] = useState<FolderLoss>(), [too, setToo] = useState(false), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string>()
  useEffect(() => { let live = true; if (here) api.projectLoss(p).then((l) => { if (live) setLoss(l) }, (e: Error) => { if (live) setWrong(e.message) }); return () => { live = false } }, [p])
  const told = loss ? warnings(loss, all.filter((t) => t.worktree).length, settings.tasks.filter((t) => t.project === p || t.projects?.includes(p)).length) : []

  const remove = async () => {
    setBusy(true); setWrong(undefined)
    const put: string[] = []
    try {
      // First, since this also ends what still works in the folder.
      for (const t of open) { await api.setArchived(t.id, true); put.push(t.id) }
      if (too) {
        await api.trashProject(p)
        if (own?.container || own?.environments?.some((e) => e.container)) await api.containerAct(p, 'remove').catch(() => {})
      }
      const { [p]: _, ...projects } = settings.projects
      await onSave({ projects, recentWorkspaces: settings.recentWorkspaces.filter((x) => x !== p) })
      for (const t of blank) await api.deleteThread(t.id).catch(() => {})
      for (const t of all) onGone(t.id)
      onDone(too ? `${name} was removed. Its folder is in the trash.` : `${name} was removed from the list.`)
    } catch (e) {
      // Nothing was deleted, so the threads come back as well.
      for (const id of put) await api.setArchived(id, false).catch(() => {})
      setWrong((e as Error).message); setBusy(false)
    }
  }
  return (
    <Overlay onClose={onClose}>
      <div className="dialog small" role="alertdialog" aria-label="Remove project">
        <h1>Remove {name}?</h1>
        <p className="hint">It goes off the list.{mine.length > 0 && ` ${mine.length === 1 ? 'Its thread goes' : `Its ${mine.length} threads go`} into the archive.`}{own?.ownBrowser && ' Its cookies and sign-ins in the browser are deleted.'}{!too && ' The folder itself stays as it is.'}</p>
        {here && <div className="check"><input type="checkbox" id="folder-too" checked={too} disabled={!loss || !!loss.refused || busy} onChange={(e) => setToo(e.target.checked)} />
          <label htmlFor="folder-too">Also delete the folder<small className="path" translate="no">{p}</small>{loss?.refused && <small>{loss.refused}</small>}</label></div>}
        {too && loss && <div className="warning losses" role="alert"><div>
          <strong>Everything in this folder goes to the trash: {loss.more ? 'more than ' : ''}{some(loss.files, 'file')}, {size(loss.bytes)}.</strong>
          {told.length > 0 && <ul>{told.map((t) => <li key={t}>{t}</li>)}</ul>}
          <p>Until the trash is emptied, you can take it back from there.{own?.folders?.some((f) => !f.startsWith(p)) && ' The other folders of the project stay.'}</p>
        </div></div>}
        {wrong && <p className="warning" role="alert">{wrong}</p>}
        <footer><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="danger" disabled={busy} onClick={() => void remove()}>{too ? 'Remove and delete the folder' : 'Remove project'}</Button></footer>
      </div>
    </Overlay>
  )
}
