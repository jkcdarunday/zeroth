import { readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { alive } from './providers/program'

/** Folders of private chats. They go with their chat, and with Zeroth; what a crash left goes at the next start. */
export class PrivateFolders {
  constructor(private dir: string) {}
  /** Says whose it is, since the app and `0th` can run side by side. */
  fresh = () => path.join(this.dir, `${process.pid}-${randomUUID().slice(0, 8)}`)
  has = (folder: string) => path.dirname(folder) === this.dir
  drop = async (folder: string) => { if (this.has(folder)) await rm(folder, { recursive: true, force: true }) }
  private async sweep(goes: (owner: number) => boolean) {
    for (const f of await readdir(this.dir).catch((): string[] => [])) if (goes(parseInt(f, 10))) await rm(path.join(this.dir, f), { recursive: true, force: true }).catch((e: Error) => console.error('private folder', e.message))
  }
  start = () => this.sweep((owner) => owner === process.pid || !alive(owner))
  close = () => this.sweep((owner) => owner === process.pid)
}
