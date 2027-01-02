import { spawn } from 'node:child_process'
import path from 'node:path'
import type { ChatRequest } from '../extension-api'
import type { Api, AppState, HostInfo } from '../shared/api'
import type { ApprovalRequest, EngineEvent, Settings, Thread, ThreadMeta } from '../shared/types'
import type { CoreApi, Host } from './host'
import { type Parcel, type RepoFacts, repoFacts } from './move'
import type { AskSsh } from './askpass'
import { editorCommand } from './files'
import { type SshLink, connectSsh, forwardPort } from './ssh'
import type { Wire } from './wire'
import { farParts, farProject } from '../shared/far'

/** What another machine gets of the settings. Keys, personal hooks and MCP servers stay here. */
const SHARED = ['defaultModel', 'defaultApprovalMode', 'defaultEffort', 'coordinateSpace', 'contextLimit', 'presets', 'requestTimeoutSec', 'goalMaxTurns', 'goalJudge', 'instructions',
  'recap', 'threadMessages', 'modelSettings', 'tools', 'subagentModel', 'planModel', 'maxCopies', 'privateFiles', 'commandHosts', 'commandNet', 'commandPorts', 'fileRules', 'profiles', 'modesOff', 'fullAccess', 'reviewer', 'lockdown', 'trustNew', 'compactAt', 'compactPrompt', 'instructionNames', 'instructionLimit', 'stopCircles', 'retries', 'copies', 'persistent', 'verbosity', 'style', 'confetti', 'commandEnv', 'siteRules', 'browser', 'questionMinutes', 'skillsOff'] as const satisfies (keyof Settings)[]
export type RemoteSettings = Pick<Settings, (typeof SHARED)[number] | 'providers' | 'rules' | 'projects' | 'trusted' | 'tasks'>

export const remoteProject = farProject
const inside = (host: string, project: string) => { const m = farParts(project); return m?.host === host ? m.folder : undefined }
const strip = <T>(host: string, all: Record<string, T>) => Object.fromEntries(Object.entries(all).flatMap(([k, v]) => { const p = inside(host, k); return p ? [[p, v]] : [] }))
const label = <T>(host: string, all: Record<string, T>) => Object.fromEntries(Object.entries(all).map(([k, v]) => [remoteProject(host, k), v]))

export function settingsFor(host: string, s: Settings): RemoteSettings {
  return {
    ...(Object.fromEntries(SHARED.map((k) => [k, s[k]])) as Pick<Settings, (typeof SHARED)[number]>),
    providers: s.providers.map((p) => ({ id: p.id, name: p.name, kind: 'relay', options: { provider: p.id } })),
    rules: s.rules.flatMap((r) => { if (!r.project) return [r]; const project = inside(host, r.project); return project ? [{ ...r, project }] : [] }),
    projects: strip(host, s.projects), trusted: strip(host, s.trusted),
    copies: { ...s.copies, folder: '' },
    // Schedules run from here, so that they do not depend on what is running there.
    tasks: [],
  }
}
/** Takes over what was decided on the other machine, such as a command that may always run. */
export function mergeSettings(host: string, mine: Settings, theirs: Settings): Settings {
  const others = <T>(all: Record<string, T>) => Object.fromEntries(Object.entries(all).filter(([k]) => inside(host, k) === undefined))
  return {
    ...mine,
    rules: [...mine.rules.filter((r) => !r.project || inside(host, r.project) === undefined), ...theirs.rules.flatMap((r) => (r.project ? [{ ...r, project: remoteProject(host, r.project) }] : []))],
    projects: { ...others(mine.projects), ...label(host, theirs.projects) },
    trusted: { ...others(mine.trusted), ...label(host, theirs.trusted) },
    tasks: [...mine.tasks, ...theirs.tasks.filter((t) => !mine.tasks.some((m) => m.id === t.id)).map((t) => ({ ...t, project: remoteProject(host, t.project), projects: undefined }))],
  }
}

const BY_THREAD = ['takeFile', 'getThread', 'updateThread', 'deleteThread', 'setArchived', 'fork', 'editMessage', 'rewind', 'retry', 'unqueue', 'arrangeQueue', 'goalLimits', 'runCommand', 'keepFile', 'send', 'approvePlan', 'aside', 'getSkills', 'listRoles', 'setRole', 'findFiles', 'readFile', 'listDir',
  'threadFolders', 'saveFile', 'editLine', 'openInEditor', 'fileVersions', 'fileVersion', 'terminalStart', 'containerUrl', 'handOff', 'stop', 'hurry', 'getChanges', 'pictureAt', 'statusLine', 'contextUse', 'gitAction', 'suggestCommitMessage', 'mcpAppPage', 'mcpAppCall', 'suggestPullRequest', 'suggestions', 'followUps', 'learnFrom', 'buildTex', 'parkCopy', 'moveTo', 'sideChat', 'transcript', 'searchText', 'codeNavigate', 'serverPrompts'] as const satisfies (keyof CoreApi)[]
const BY_PROJECT = ['projectInfo', 'createThread', 'projectPack', 'trustProject', 'listPulls', 'viewPull', 'submitReview', 'mergePull', 'pullApply', 'pullReady', 'pullThread', 'pullReply', 'pullEdit', 'pullFindings', 'projectEnvironment', 'containerState', 'containerAct', 'makeFolder', 'listFolders', 'security', 'securityStart', 'securityChange', 'securityWork', 'securityExport', 'securityIssue'] as const satisfies (keyof CoreApi)[]
const BY_TERMINAL = ['terminalReplay', 'terminalWrite', 'terminalResize', 'terminalClose'] as const satisfies (keyof CoreApi)[]

interface Link { info: HostInfo; link?: SshLink; /** The user wants it, so a lost line is taken up again. */ wanted?: boolean; again?: ReturnType<typeof setTimeout>; tries: number; ports: Map<number, { local: number; close(): void }>; threads: ThreadMeta[]; approvals: Map<string, ApprovalRequest> }
type Call = (...args: unknown[]) => Promise<unknown>

/** Joins this computer and others reached over SSH, so that the UI sees one list of threads. */
export class Remotes {
  private links = new Map<string, Link>()
  private threadHost = new Map<string, string>()
  private terminalHost = new Map<string, string>()
  private local!: Host
  readonly api: CoreApi

  constructor(private bundle: string, private out: (e: EngineEvent) => void, private openUrl: (url: string) => void, private ask?: AskSsh) {
    const pick = (method: keyof CoreApi, args: unknown[]): string | undefined => {
      if ((BY_THREAD as readonly string[]).includes(method)) return this.threadHost.get(args[0] as string)
      if ((BY_TERMINAL as readonly string[]).includes(method)) return this.terminalHost.get(args[0] as string)
      if ((BY_PROJECT as readonly string[]).includes(method)) return farParts(args[0] as string)?.host
      if (method === 'resolveApproval') return [...this.links].find(([, l]) => l.approvals.has(args[0] as string))?.[0]
      return undefined
    }
    const special: Partial<CoreApi> = { getState: () => this.getState(), search: (text) => this.search(text), saveSettings: (s) => this.saveSettings(s), moveThread: (id, project) => this.moveThread(id, project) }
    this.api = new Proxy({} as CoreApi, {
      get: (_t, name: string) => {
        const method = name as keyof CoreApi
        if (special[method]) return special[method]
        return async (...args: unknown[]) => {
          const host = pick(method, args)
          return host ? this.remote(host, method, args) : (this.local.api[method] as Call)(...args)
        }
      },
    })
  }

  start(local: Host) {
    this.local = local
    local.scheduler.elsewhere = {
      has: (project) => !!farParts(project),
      hostOf: (id) => this.threadHost.get(id),
      run: async (task, project) => {
        // A schedule that came from another computer must not reach threads of this one.
        if (task.threadId && this.threadHost.get(task.threadId) !== farParts(task.project)?.host) throw new Error('The thread of this schedule is not connected.')
        const id = task.threadId ?? (await this.api.createThread(project, { worktree: task.worktree })).id
        if (!task.threadId) await this.api.updateThread(id, { title: task.name, approvalMode: task.approvalMode, ...(task.model ? { model: task.model } : {}) })
        await this.api.send(id, task.prompt, [], { unattended: true })
        return id
      },
    }
    this.sync()
    for (const l of this.links.values()) void this.connect(l.info.name).catch(() => {})
  }

  hostOf = (threadId: string) => this.threadHost.get(threadId)
  projects = () => [...new Set(this.threads().map((t) => t.project))]
  meta = (threadId: string) => this.threads().find((t) => t.id === threadId)
  list = (): HostInfo[] => [...this.links.values()].map((l) => ({ ...l.info }))

  /** Follows the list of machines in the settings. */
  private sync() {
    const names = this.local.engine.settings.sshHosts
    for (const name of names) if (!this.links.has(name)) this.links.set(name, { info: { name, status: 'off' }, threads: [], approvals: new Map(), tries: 0, ports: new Map() })
    for (const [name, l] of this.links) if (!names.includes(name)) { this.disconnect(name); this.links.delete(name) }
    this.changed()
  }
  private changed() { this.out({ type: 'hosts', hosts: this.list() }) }
  private threads = () => [...this.local.engine.listThreads(), ...[...this.links.values()].flatMap((l) => l.threads)].sort((a, b) => b.updatedAt - a.updatedAt)

  /** `quietly` never asks the user anything. */
  async connect(name: string, quietly = false) {
    const l = this.links.get(name)
    if (!l) throw new Error(`Unknown computer: ${name}`)
    if (l.info.status !== 'off') return
    clearTimeout(l.again)
    l.wanted = true
    l.info = { name, status: 'connecting' }
    this.changed()
    // Ends early when no connection comes about.
    let link: SshLink | undefined
    try {
      link = await connectSsh(name, this.bundle, {
        call: (method, args, signal, push) => this.serve(method, args, signal, push),
        event: (e) => this.fromRemote(name, l, e as EngineEvent),
        end: () => { if (link && l.link === link) this.lost(name, 'The connection was lost. Work there goes on.') },
      }, { ask: quietly ? undefined : this.ask })
      // Removed or switched off while it was connecting.
      if (this.links.get(name) !== l || (l.info.status as string) !== 'connecting') return link.close()
      l.link = link
      await link.wire.call('configure', [settingsFor(name, this.local.engine.settings)])
      const state = await link.wire.call<AppState>('getState', [])
      this.setThreads(name, l, state.threads)
      const back = l.tries > 0
      l.tries = 0
      l.info = { name, status: 'on', sandbox: state.sandbox, ports: [] }
      for (const a of state.approvals) this.fromRemote(name, l, { type: 'approval', request: a })
      this.out({ type: 'threads', threads: this.threads() })
      // What was said there while nobody listened.
      if (back) this.out({ type: 'resync' })
    } catch (e) {
      l.link?.close()
      l.link = undefined
      l.info = { name, status: 'off', error: (e as Error).message }
      if (l.tries) this.later(name, l)
      throw e
    } finally { this.changed() }
  }

  disconnect(name: string) {
    const l = this.links.get(name)
    if (l) { l.wanted = false; l.tries = 0; clearTimeout(l.again); l.link?.close(); for (const p of l.ports.values()) p.close() }
    this.lost(name)
  }
  /** Tries again, less and less often. */
  private later(name: string, l: Link) {
    if (!l.wanted || this.links.get(name) !== l) return
    l.again = setTimeout(() => void this.connect(name, true).catch(() => {}), [2, 5, 15, 30, 60][Math.min(l.tries++, 4)]! * 1000)
  }
  /** Makes a port there reachable here, and returns the one it has here. */
  async port(name: string, port: number): Promise<number> {
    const l = this.links.get(name)
    if (!l?.link) throw new Error(`Not connected to ${name}. Connect in the sidebar.`)
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Give a port between 1 and 65535.')
    const there = l.ports.get(port)
    if (there) return there.local
    // Windows does this for its Linux by itself.
    if (name.startsWith('wsl:')) return port
    const tell = () => { l.info = { ...l.info, ports: [...l.ports].map(([p, x]) => ({ port: p, local: x.local })) }; this.changed() }
    let mine: { local: number; close(): void } | undefined
    const f = mine = await forwardPort(name, port, () => { if (mine && l.ports.get(port) === mine) { l.ports.delete(port); tell() } })
    l.ports.set(port, f)
    tell()
    return f.local
  }
  closePort(name: string, port: number) { this.links.get(name)?.ports.get(port)?.close() }
  /** Computers that hold the project of a thread too, with the folder. */
  async placesFor(id: string): Promise<{ project: string; name: string }[]> {
    const { thread } = await this.api.getThread(id), from = this.threadHost.get(id), out: { project: string; name: string }[] = []
    const folder = farParts(thread.project)?.folder ?? thread.project
    const mine = await (from ? this.wire(from).call<RepoFacts | undefined>('moveFacts', [folder]) : repoFacts(folder)).catch(() => undefined)
    if (!mine) return []
    const known = [...new Set([...this.local.engine.settings.recentWorkspaces, ...this.projects()])]
    for (const project of known) {
      const m = farParts(project), host = m?.host
      if (host === from || (host && !this.links.get(host)?.link)) continue
      const facts = await (host ? this.wire(host).call<RepoFacts | undefined>('moveFacts', [m!.folder]) : repoFacts(project)).catch(() => undefined)
      if (facts?.roots.some((r) => mine.roots.includes(r))) out.push({ project, name: host ?? '' })
    }
    return out
  }

  private lost(name: string, error?: string) {
    const l = this.links.get(name)
    if (!l) return
    l.link = undefined
    l.info = { name, status: 'off', error }
    if (error) { l.tries ||= 1; this.later(name, l) }
    for (const id of l.approvals.keys()) this.out({ type: 'approval-resolved', id })
    l.approvals.clear()
    for (const t of l.threads) this.out({ type: 'status', threadId: t.id, status: 'idle' })
    l.ports.clear()
    // While the line is only broken, they stay in the list.
    if (!l.wanted) l.threads = []
    this.out({ type: 'threads', threads: this.threads() })
    this.changed()
  }

  /** Requests from the other machine. It may use the models, nothing else. */
  private async serve(method: string, args: unknown[], signal: AbortSignal, push: (v: unknown) => void): Promise<unknown> {
    const { engine } = this.local
    if (method === 'models') return engine.listModels(String(args[0]))
    if (method !== 'chat') throw new Error(`Unknown request: ${method}`)
    for await (const e of engine.relay(String(args[0]), args[1] as ChatRequest, signal)) push(e)
  }

  private setThreads(name: string, l: Link, threads: ThreadMeta[]) {
    // Ids are random, so one that exists here already is a mistake or worse.
    const mine = new Set(this.local.engine.listThreads().map((t) => t.id))
    l.threads = threads.filter((t) => !mine.has(t.id) && (this.threadHost.get(t.id) ?? name) === name).map((t) => ({ ...t, project: remoteProject(name, t.project) }))
    for (const t of l.threads) this.threadHost.set(t.id, name)
  }

  /** Called for every event of this computer. */
  fromLocal(e: EngineEvent) { this.out(e.type === 'threads' && this.local ? { ...e, threads: this.threads() } : e) }

  private fromRemote(name: string, l: Link, e: EngineEvent) {
    switch (e.type) {
      case 'threads': this.setThreads(name, l, e.threads); return this.out({ type: 'threads', threads: this.threads() })
      case 'settings': {
        const { engine } = this.local
        const next = mergeSettings(name, engine.settings, e.settings)
        if (JSON.stringify(next) !== JSON.stringify(engine.settings)) void this.local.api.saveSettings(next).then(() => this.out({ type: 'settings', settings: next }))
        return
      }
      case 'approval':
        if (this.threadHost.get(e.request.threadId) !== name) return
        l.approvals.set(e.request.id, e.request)
        return this.out({ ...e, request: { ...e.request, host: name } })
      case 'approval-resolved': if (l.approvals.delete(e.id)) this.out(e); return
      case 'thread-patch': case 'message': case 'delta': case 'truncated': case 'status': case 'error': case 'terminals': case 'terminal-data': {
        // A new thread can speak before it is on the list.
        const { threadId } = e
        if ((this.threadHost.get(threadId) ?? name) !== name || this.local.engine.listThreads().some((t) => t.id === threadId)) return
        if (e.type === 'terminals') for (const t of e.terminals) this.terminalHost.set(t.id, name)
        if (e.type === 'thread-patch' && e.patch.project) e = { ...e, patch: { ...e.patch, project: remoteProject(name, e.patch.project) } }
        return this.out(e)
      }
    }
  }

  private wire(name: string): Wire {
    const l = this.links.get(name)
    if (!l?.link) throw new Error(`Not connected to ${name}. Connect in the sidebar.`)
    return l.link.wire
  }

  private async remote(name: string, method: keyof CoreApi, args: unknown[]): Promise<unknown> {
    const wire = this.wire(name)
    if (method === 'openInEditor') return this.editThere(name, args as Parameters<Api['openInEditor']>)
    const sent = (BY_PROJECT as readonly string[]).includes(method) ? [inside(name, args[0] as string), ...args.slice(1)] : [...args]
    if (method === 'moveTo' && !(sent[1] = inside(name, args[1] as string))) throw new Error('Threads move between projects of the same computer only. Use "Move to another computer" instead.')
    const value = await wire.call(method, sent)
    if (method === 'createThread' || method === 'fork' || method === 'sideChat') {
      const t = this.own(name, value as Thread)
      if (method === 'createThread') await this.remember(args[0] as string)
      return t
    }
    if (method === 'securityStart' || method === 'securityWork') for (const t of [value].flat() as { id: string }[]) this.threadHost.set(t.id, name)
    if (method === 'pullThread') { this.threadHost.set((value as { id: string }).id, name); return value }
    if (method === 'getThread') {
      const r = value as Awaited<ReturnType<CoreApi['getThread']>>
      for (const t of r.terminals) this.terminalHost.set(t.id, name)
      return { ...r, thread: this.own(name, r.thread) }
    }
    if (method === 'terminalStart') this.terminalHost.set((value as { id: string }).id, name)
    const url = method === 'gitAction' && (args[1] as Parameters<Api['gitAction']>[1]).type === 'pull-request' && /^Opened (https:\/\/\S+)$/.exec(String(value))?.[1]
    if (url) this.openUrl(url)
    return value
  }
  /** Editors that know how to work on another computer open the file there. */
  private async editThere(name: string, [id, file, line = 1, , command]: Parameters<Api['openInEditor']>) {
    const { thread } = await this.api.getThread(id), s = this.local.engine.settings, abs = path.posix.isAbsolute(file) ? file : `${thread.workspace.replace(/\/$/, '')}/${file}`
    const [program = ''] = editorCommand(command || s.projects[thread.project]?.editor || s.editor || 'code {file}', abs, line), which = path.basename(program).replace(/\.(cmd|exe)$/i, '')
    const wsl = name.startsWith('wsl:') ? `wsl+${name.slice(4)}` : `ssh-remote+${name}`
    const args = /^(code|code-insiders|codium|cursor|windsurf|positron|trae|kiro)$/i.test(which) ? ['--remote', wsl, '-g', `${abs}:${line}`] : /^(zed|zeditor)$/i.test(which) ? [`ssh://${name}${abs}:${line}`] : undefined
    if (!args) throw new Error(`That file is on ${name}. VS Code and its relatives and Zed can open it there; choose one in Settings, General.`)
    await new Promise<void>((ok, no) => spawn(program, args, { stdio: 'ignore', detached: true, shell: process.platform === 'win32' }).on('error', () => no(new Error(`"${program}" could not be started.`))).on('spawn', function (this: { unref(): void }) { this.unref(); ok() }))
  }
  private own(name: string, t: Thread): Thread {
    this.threadHost.set(t.id, name)
    return { ...t, project: remoteProject(name, t.project) }
  }
  private async remember(project: string) {
    const s = this.local.engine.settings
    await this.local.api.saveSettings({ ...s, recentWorkspaces: [project, ...s.recentWorkspaces.filter((w) => w !== project)].slice(0, 10) })
  }

  /** Passes through this computer, so the two others need not know each other. */
  /** `whenDone` lets it finish first; else it stops, and goes on there. */
  async moveThread(id: string, project: string, whenDone = false): Promise<string> {
    const from = this.threadHost.get(id), m = farParts(project), to = m?.host, folder = m?.folder ?? project
    if (from === to) throw new Error('The thread is on that computer already.')
    if (!path.posix.isAbsolute(folder) && !path.win32.isAbsolute(folder)) throw new Error('Give the whole path of the folder.')
    const { engine } = this.local, idle = async () => (await this.api.getThread(id)).status === 'idle'
    const working = !(await idle())
    if (working && !whenDone) await this.api.stop(id)
    for (let i = 0; !(await idle()); i++) { if (!whenDone && i > 60) throw new Error('The thread did not stop.'); await new Promise((r) => setTimeout(r, whenDone ? 1000 : 250)) }
    const there = to ? await this.wire(to).call<RepoFacts | undefined>('moveFacts', [folder]) : await repoFacts(folder)
    const parcel = from ? await this.wire(from).call<Parcel>('movePack', [id, there]) : await engine.pack(id, there)
    const next = to ? await this.wire(to).call<string>('moveReceive', [folder, parcel]) : await engine.receive(path.resolve(folder), parcel)
    if (to) this.threadHost.set(next, to)
    if (working) await this.api.send(next, 'You were moved to another computer, with your files. Go on there.')
    // It stays here in the archive, with its files, so nothing is lost when the other computer is.
    await this.api.setArchived(id, true)
    await this.remember(project)
    return next
  }

  private async getState(): Promise<AppState> {
    const s = await this.local.api.getState()
    return { ...s, threads: this.threads(), hosts: this.list(), approvals: [...s.approvals, ...[...this.links].flatMap(([host, l]) => [...l.approvals.values()].map((a) => ({ ...a, host })))] }
  }
  private async search(text: string) {
    const on = [...this.links.values()].flatMap((l) => (l.link ? [l.link.wire] : []))
    const found = await Promise.all([this.local.api.search(text), ...on.map((w) => w.call<Awaited<ReturnType<Api['search']>>>('search', [text]).catch(() => []))])
    return found.flat()
  }
  private async saveSettings(s: Settings) {
    await this.local.api.saveSettings(s)
    this.sync()
    await Promise.all([...this.links].map(([name, l]) => l.link?.wire.call('configure', [settingsFor(name, s)]).catch(() => {})))
  }

  close() { for (const l of this.links.values()) { l.wanted = false; clearTimeout(l.again); l.link?.close(); for (const p of l.ports.values()) p.close() } }
}
