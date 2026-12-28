import { readFileSync } from 'node:fs'
import { type Socket, connect } from 'node:net'
import { homedir } from 'node:os'
import path from 'node:path'
import * as vscode from 'vscode'
import type { LinkAddress } from '../../src/core/editorLink'
import { Wire } from '../../src/core/wire'
import type { AppState } from '../../src/shared/api'
import { ownFolder } from '../../src/core/folder'
import type { EditorContext, EngineEvent, Thread } from '../../src/shared/types'

const setting = <T>(name: string) => vscode.workspace.getConfiguration('zeroth').get<T>(name)
const dataFolder = () => setting<string>('dataFolder') || ownFolder(
  process.platform === 'win32' ? process.env.APPDATA ?? path.join(homedir(), 'AppData', 'Roaming') : process.platform === 'darwin' ? path.join(homedir(), 'Library', 'Application Support') : process.env.XDG_CONFIG_HOME ?? path.join(homedir(), '.config'),
  'settings.json')
const folders = () => (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath)

function context(): EditorContext {
  if (!setting<boolean>('shareContext')) return { open: [] }
  const editor = vscode.window.activeTextEditor
  const doc = editor?.document.uri.scheme === 'file' ? editor.document : undefined
  const open = vscode.window.tabGroups.all.flatMap((g) => g.tabs).flatMap((t) => (t.input instanceof vscode.TabInputText && t.input.uri.scheme === 'file' ? [t.input.uri.fsPath] : []))
  return {
    file: doc?.uri.fsPath, open: [...new Set(open)],
    selection: doc && !editor!.selection.isEmpty ? { from: editor!.selection.start.line + 1, to: editor!.selection.end.line + 1, text: doc.getText(editor!.selection) } : undefined,
  }
}

/** The connection to the app. It is made again when the app starts later or restarts. */
class Link {
  private wire?: Wire
  private timer?: ReturnType<typeof setTimeout>
  private closed = false
  constructor(private on: { event(e: EngineEvent): void; state(connected: boolean): void; thread(id: string): Promise<void> }) {}
  get connected() { return !!this.wire }

  async open(): Promise<void> {
    clearTimeout(this.timer)
    if (this.wire || this.closed) return
    let socket: Socket | undefined
    try {
      const { address, token } = JSON.parse(readFileSync(path.join(dataFolder(), 'editor.json'), 'utf8')) as LinkAddress
      socket = connect(address)
      await new Promise<void>((ok, no) => socket!.once('connect', ok).once('error', no))
      const wire: Wire = new Wire(socket, socket, {
        call: async (method, args) => {
          if (method === 'open') return show(args[0] as string, args[1] as number)
          if (method === 'thread') return this.on.thread(args[0] as string)
          throw new Error(`Unknown request: ${method}`)
        },
        event: (e) => this.on.event(e as EngineEvent),
        end: () => { if (this.wire === wire) { this.wire = undefined; this.on.state(false) } this.later() },
      })
      await wire.call('hello', [{ token, name: vscode.env.appName, folders: folders() }])
      this.wire = wire
      await wire.call('watch', [true])
      this.tell()
      this.on.state(true)
    } catch { socket?.destroy(); this.later() }
  }
  private later() { clearTimeout(this.timer); if (!this.closed) this.timer = setTimeout(() => void this.open(), 3000) }
  call<T>(method: string, args: unknown[]): Promise<T> {
    return this.wire ? this.wire.call<T>(method, args) : Promise.reject(new Error('Zeroth is not running. Start the app, and this connects by itself.'))
  }
  api = <T>(method: string, ...args: unknown[]) => this.call<T>('api', [method, args])
  tell() { void this.call('context', [context()]).catch(() => {}) }
  close() { this.closed = true; clearTimeout(this.timer); this.wire?.close() }
}

async function show(file: string, line: number) {
  const at = new vscode.Position(Math.max(0, line - 1), 0)
  await vscode.window.showTextDocument(vscode.Uri.file(file), { selection: new vscode.Range(at, at), preview: true })
}

/** One place that shows threads: the side bar, or a tab. Each has its own thread open. */
interface Place { web: vscode.Webview; ready: boolean; waiting: EngineEvent[]; current?: string; reveal(): void; title?(t: string): void }

export function activate(ctx: vscode.ExtensionContext) {
  const places = new Set<Place>()
  let side: Place | undefined, last: Place | undefined
  const early: EngineEvent[] = []
  const all = (m: unknown) => { for (const p of places) void p.web.postMessage(m) }
  /** For the page used last, once it is there. */
  const tellPage = async (e: EngineEvent) => {
    const p = last && places.has(last) ? last : side
    if (!p) { early.push(e); await vscode.commands.executeCommand('zeroth.chat.focus'); return }
    p.reveal()
    if (p.ready) void p.web.postMessage({ event: e }); else p.waiting.push(e)
  }
  const link = new Link({
    event: (e) => all({ event: e }),
    state: (on) => { all({ connected: on }); if (on) all({ event: { type: 'resync' } }) },
    thread: (id) => tellPage({ type: 'link', link: { type: 'thread', id } }),
  })

  const page = (web: vscode.Webview) => {
    const ui = vscode.Uri.joinPath(ctx.extensionUri, 'dist', 'ui'), from = web.cspSource, size = Math.min(30, Math.max(0, Number(setting<number>('fontSize')) || 0))
    return readFileSync(vscode.Uri.joinPath(ui, 'index.html').fsPath, 'utf8')
      .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${from}; style-src ${from} 'unsafe-inline'; img-src ${from} data: blob:; font-src ${from} data:; connect-src ${from}" />`)
      .replace(/(src|href)="\.\/([^"]+)"/g, (_, a: string, file: string) => `${a}="${web.asWebviewUri(vscode.Uri.joinPath(ui, file))}"`)
      .replace('</head>', size ? `<style>body{zoom:${(size / 14).toFixed(3)}}</style></head>` : '</head>')
  }
  const answer = async (p: Place, method: string, args: unknown[]): Promise<unknown> => {
    last = p
    if (method === 'getState') {
      const s = await link.api<AppState>('getState')
      p.ready = true
      setTimeout(() => p.waiting.splice(0).forEach((e) => void p.web.postMessage({ event: e })), 100)
      return s
    }
    // Files open right here.
    if (method === 'openInEditor') {
      const { thread } = await link.api<{ thread: Thread }>('getThread', args[0])
      if (thread.project.startsWith('ssh://')) throw new Error('That file is on another computer.')
      const file = path.resolve(thread.workspace, String(args[1]))
      if (path.relative(thread.workspace, file).startsWith('..')) throw new Error('That file is outside the workspace.')
      return show(file, Number(args[2] ?? 1))
    }
    if (method === 'getThread') { p.current = args[0] as string; const r = await link.api<{ thread: Thread }>('getThread', ...args); p.title?.(r.thread.title); return r }
    return link.api(method, ...args)
  }
  const place = (web: vscode.Webview, reveal: () => void, gone: vscode.Event<void>, first: EngineEvent[] = [], title?: (t: string) => void): Place => {
    const p: Place = { web, ready: false, waiting: first, reveal, title }
    web.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(ctx.extensionUri, 'dist', 'ui')] }
    web.onDidReceiveMessage(({ id, method, args }: { id: number; method: string; args: unknown[] }) => {
      answer(p, method, args).then((value) => ({ ok: true, value: value ?? null }), (e: Error) => ({ ok: false, error: e.message })).then((reply) => web.postMessage({ id, reply }))
    })
    places.add(p)
    gone(() => { places.delete(p); if (side === p) side = undefined; if (last === p) last = undefined })
    web.html = page(web)
    return p
  }
  /** A thread as a tab next to the files. Several can be open. */
  const tab = (id?: string) => {
    const panel = vscode.window.createWebviewPanel('zeroth.thread', 'zeroth', vscode.ViewColumn.Beside, { enableScripts: true, retainContextWhenHidden: true })
    panel.iconPath = vscode.Uri.joinPath(ctx.extensionUri, 'icon.png')
    last = place(panel.webview, () => panel.reveal(), panel.onDidDispose, id ? [{ type: 'link', link: { type: 'thread', id } }] : [], (t) => { panel.title = t.slice(0, 40) })
  }
  const attach = (uri: vscode.Uri, text: string, lines = '') => tellPage({ type: 'attach', name: `${vscode.workspace.asRelativePath(uri)}${lines}`, text: text.slice(0, 100_000) })
  const failed = (e: unknown) => void vscode.window.showErrorMessage(`Zeroth: ${(e as Error).message}`)

  ctx.subscriptions.push(
    vscode.window.registerWebviewViewProvider('zeroth.chat', {
      resolveWebviewView: (v) => { side = place(v.webview, () => v.show(true), v.onDidDispose, early.splice(0)) },
    }, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand('zeroth.addSelection', async () => {
      const editor = vscode.window.activeTextEditor
      if (!editor || editor.selection.isEmpty) return
      const { start, end } = editor.selection
      await attach(editor.document.uri, editor.document.getText(editor.selection), `:${start.line + 1}-${end.line + 1}`)
    }),
    vscode.commands.registerCommand('zeroth.newThread', async () => {
      const [folder] = folders()
      if (!folder) return void vscode.window.showInformationMessage('Open a folder first.')
      try {
        const { id } = await link.api<Thread>('createThread', folder)
        await tellPage({ type: 'link', link: { type: 'thread', id } })
      } catch (e) { void vscode.window.showErrorMessage(`Zeroth: ${(e as Error).message}`) }
    }),
    vscode.commands.registerCommand('zeroth.openInApp', () => (last?.current ? link.call('show', [last.current]).catch((e: Error) => vscode.window.showErrorMessage(`Zeroth: ${e.message}`)) : vscode.window.showInformationMessage('Open a thread first.'))),
    vscode.commands.registerCommand('zeroth.addFile', async (at?: vscode.Uri, chosen?: vscode.Uri[]) => {
      const list = chosen?.length ? chosen : at ? [at] : vscode.window.activeTextEditor ? [vscode.window.activeTextEditor.document.uri] : []
      for (const uri of list.slice(0, 20)) try {
        const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString())
        await attach(uri, open ? open.getText() : new TextDecoder('utf-8', { fatal: true }).decode(await vscode.workspace.fs.readFile(uri)))
      } catch { failed(new Error(`${vscode.workspace.asRelativePath(uri)} is not a text file.`)) }
    }),
    vscode.commands.registerCommand('zeroth.openTab', () => tab(last?.current)),
    vscode.commands.registerCommand('zeroth.newTab', async () => { try { const [folder] = folders(); tab((await link.api<Thread>('createThread', folder ?? '')).id) } catch (e) { failed(e) } }),
    vscode.commands.registerCommand('zeroth.focus', () => vscode.commands.executeCommand('zeroth.chat.focus')),
    vscode.commands.registerCommand('zeroth.doTodo', async (uri: vscode.Uri, line: number, words: string) => {
      const doc = await vscode.workspace.openTextDocument(uri), from = Math.max(0, line - 15), to = Math.min(doc.lineCount - 1, line + 25)
      await attach(uri, doc.getText(new vscode.Range(from, 0, to, doc.lineAt(to).text.length)), `:${from + 1}-${to + 1}`)
      await tellPage({ type: 'attach', name: 'What to do', text: `Do what this comment in ${vscode.workspace.asRelativePath(uri)}, line ${line + 1}, asks for, and remove the comment: ${words}` })
    }),
    vscode.languages.registerCodeLensProvider({ scheme: 'file' }, {
      provideCodeLenses: (doc) => {
        if (!setting<boolean>('todoLens') || doc.lineCount > 20_000) return []
        const out: vscode.CodeLens[] = []
        for (let i = 0; i < doc.lineCount && out.length < 200; i++) { const m = /(?:\/\/|#|\/\*|<!--|--|;)\s*(?:TODO|FIXME)\b[:( ]*(.*)/.exec(doc.lineAt(i).text); if (m) out.push(new vscode.CodeLens(new vscode.Range(i, 0, i, 0), { title: 'Do this with Zeroth', command: 'zeroth.doTodo', arguments: [doc.uri, i, m[1]!.slice(0, 300)] })) }
        return out
      },
    }),
    vscode.commands.registerCommand('zeroth.connect', () => link.open()),
    { dispose: () => link.close() },
  )

  let soon: ReturnType<typeof setTimeout> | undefined
  const changed = () => { clearTimeout(soon); soon = setTimeout(() => link.tell(), 150) }
  ctx.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(changed), vscode.window.onDidChangeTextEditorSelection(changed), vscode.window.tabGroups.onDidChangeTabs(changed),
    vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('zeroth')) changed() }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void link.call('folders', [folders()]).catch(() => {})),
  )
  void link.open()
  if (setting<boolean>('openOnStartup')) void vscode.commands.executeCommand('zeroth.chat.focus')
}
