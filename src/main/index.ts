import { PageStream } from './pageStream'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { cpus, homedir, release, userInfo } from 'node:os'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { ForArm } from '../core/android/phone'
import { offer, systems } from '../core/android/sdk'
import { openAndroid } from './android'
import originalFs from 'original-fs'
import { BrowserWindow, Menu, Notification, app, clipboard, dialog, ipcMain, nativeImage, nativeTheme, powerMonitor, powerSaveBlocker, globalShortcut, protocol, safeStorage, shell, WebContentsView, contentTracing, webContents } from 'electron'
import { type DESKTOP_METHODS, createHost } from '../core/host'
import { parseLink } from '../core/links'
import icon from '../../build/icon.png?asset'
import { Channels } from '../core/channels'
import { forDevice, RemoteControl, localAddresses } from '../core/remoteControl'
import { EditorLink } from '../core/editorLink'
import { Remotes } from '../core/remotes'
import { sshAliases } from '../core/ssh'
import { losses, refusal } from '../core/removal'
import { locate } from '../core/tools/paths'
import { toMarkdown } from '../core/transcript'
import chartJs from '../../node_modules/chart.js/dist/chart.umd.min.js?raw'
import katexJs from '../../node_modules/katex/dist/katex.min.js?raw'
import { APP_ID, NAME } from '../shared/brand'
import { ownFolder } from '../core/folder'
import { redact } from '../shared/secrets'
import { offerMenu } from './textMenu'
import { keepLog } from './log'
import { windowState } from './windowState'
import type { AppState, Api } from '../shared/api'
import type { DesktopView, EngineEvent, ImageData, Settings, SiteRight, SiteRule, Thread } from '../shared/types'
import { siteMatches } from '../core/hosts'
import { Extensions, unpackExtension } from './extensions'
import { PasswordTools } from './passwordTools'
import { BrowserTabs } from './browserTabs'
import { browserTools } from './browserTools'
import { BrowserData, readPasswordCsv, siteOf } from './browserData'
import { type Profile, browserSession, certificates, clearProfile, hasProfile, setBrowserProxy, setSessionDeps } from './browser'
import { Hush } from './hush'
import { Chrome } from './chrome'
import { offerDevices } from './devices'
import { computerTools, frontWindow } from './computer'
import { ComputerHistory, historyFile } from './computerHistory'
import { Installed } from './installed'
import { Updates, updatedBy } from './updates'
import { selectedText } from './selected'
import { Windows } from './windows'
import { openDesktop } from './desktop'
import { printPage } from './print'
import { listRecordings, recordingFrame } from './recorder'

app.setName(path.basename(ownFolder(app.getPath('appData'), 'settings.json')))
if (process.env.ZEROTH_DATA_DIR) app.setPath('userData', process.env.ZEROTH_DATA_DIR)
// Tools that pages offer to agents; the same switch as in Chrome.
app.commandLine.appendSwitch('enable-features', 'WebMCP')
// A page could tell things to others by having names looked up, which no policy forbids.
app.commandLine.appendSwitch('blink-settings', 'dnsPrefetchingEnabled=false')
app.on('browser-window-created', (_, w) => w.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'))
// Scrolling with the middle button, which Chromium has only on Windows unless told so.
app.commandLine.appendSwitch('enable-blink-features', 'MiddleClickAutoscroll')
// The voices of a Linux system.
if (process.platform === 'linux') app.commandLine.appendSwitch('enable-speech-dispatcher')
// "zeroth run ..." in a terminal: the same program without a window.
const words = process.argv.slice(app.isPackaged ? 1 : 2)
if (['run', 'review', 'threads', 'models', 'serve', 'help', '--help', '-h'].includes(words[0] ?? '')) {
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '../server/index.mjs'), ...words], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => child.kill(s))
  app.exit(await new Promise<number>((r) => { child.on('close', (code) => r(code ?? 1)); child.on('error', () => r(1)) }))
}
// The Windows installer asks the running copy to quit with this. Without one there is nothing to do.
const quitting = words.includes('--quit')
if (!app.requestSingleInstanceLock() || quitting) app.exit(0)
// Without it Windows shows no notifications.
if (process.platform === 'win32' && app.isPackaged) app.setAppUserModelId(APP_ID)
/** Known before anything can take its place. */
const PROGRAM = process.execPath
const PAGE = 'zeroth-page'
protocol.registerSchemesAsPrivileged([{ scheme: PAGE, privileges: { standard: true, secure: true } }])
let openLink = (raw: string) => { startLink = raw }
let startLink = process.argv.find((a) => a.startsWith('zeroth://'))
app.on('open-url', (e, url) => { e.preventDefault(); openLink(url) })

async function main() {
  await app.whenReady()
  const browsers = new Map<string, BrowserTabs>()
  const busy = new Set<string>()

  // Electron would stop everything behind a message box. What went wrong is in the log, and agents go on.
  process.on('uncaughtException', (e) => console.error('unexpected', e))
  const place = windowState(path.join(app.getPath('userData'), 'window.json')), log = keepLog(path.join(app.getPath('userData'), 'logs'))
  const window = new BrowserWindow({
    width: 1500, height: 950, ...place.bounds, minWidth: 460, minHeight: 420, title: NAME, backgroundColor: '#141414',
    // The page draws the title bar, with the thread tabs in it; the system adds its buttons.
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#141414', symbolColor: '#9b9b9b', height: 41 },
    webPreferences: { preload: path.join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegrationInSubFrames: true },
  })
  place.watch(window)
  // The buttons at the side of a mouse, where the system tells of them only this way.
  window.on('app-command', (_, c) => { if (c === 'browser-backward' || c === 'browser-forward') window.webContents.send('event', { type: 'walk', by: c === 'browser-backward' ? -1 : 1 } satisfies EngineEvent) })
  // Keys are not named here, as the user can change them.
  const item = (label: string, does: string) => ({ label, click: () => window.webContents.send('event', { type: 'do', action: does } satisfies EngineEvent) })
  // A Mac copies and pastes through this menu. Elsewhere there is none.
  Menu.setApplicationMenu(process.platform !== 'darwin' ? null : Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: 'File', submenu: [item('New Thread', 'new'), item('New Chat', 'chat'), item('Open Folder…', 'folder'), item('Search…', 'palette'), { type: 'separator' }, item('Scheduled Tasks', 'scheduled'), item('Pull Requests', 'pulls'), { type: 'separator' }, item('Close Tab', 'closeTab')] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [item('Sidebar', 'sidebar'), item('Side Panel', 'panel'), item('Browser', 'browser'), item('Changes', 'changes'), item('Files', 'files'), item('Terminal', 'terminal'), { type: 'separator' }, item('Larger', 'larger'), item('Smaller', 'smaller'), { role: 'togglefullscreen' }] },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'front' }] },
  ]))
  // The page itself may use the microphone and the clipboard; framed pages of the agent get nothing.
  window.webContents.session.setPermissionRequestHandler((wc, permission, allow, details) => allow(
    wc === window.webContents && details.isMainFrame && (permission === 'clipboard-sanitized-write' || (permission === 'media' && !(details as { mediaTypes?: string[] }).mediaTypes?.includes('video')))))
  offerMenu(window, { learn: (word) => window.webContents.session.addWordToSpellCheckerDictionary(word) })
  // Pages are views above the interface, so its menus need one as well. The interface opens this one and draws into it.
  let over: WebContentsView | undefined
  window.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (frameName === 'over-page' && url === 'about:blank') return { action: 'allow', createWindow: (options) => {
      if (over) { window.contentView.removeChildView(over); over.webContents?.close() }
      over = new WebContentsView(options as Electron.WebContentsViewConstructorOptions)
      over.setBackgroundColor('#00000000')
      over.setVisible(false)
      over.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      over.webContents.on('will-navigate', (e: Electron.Event) => e.preventDefault())
      window.contentView.addChildView(over)
      return over.webContents
    } }
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (e) => e.preventDefault())

  let blocker: number | undefined
  const keepAwake = () => {
    const on = engine.settings.preventSleep && busy.size > 0
    if (on && blocker === undefined) blocker = powerSaveBlocker.start('prevent-app-suspension')
    else if (!on && blocker !== undefined) { powerSaveBlocker.stop(blocker); blocker = undefined }
  }
  const notify = (threadId: string, what: string, body: string, asks = false) => {
    const mode = engine.settings.notify
    // "Never" is about finished runs; whatever waits for the user has switches of its own.
    if ((mode === 'never' && !asks) || (mode !== 'always' && window.isFocused()) || !Notification.isSupported()) return
    const t = remotes.meta(threadId)
    if (!t) return
    // The system keeps a list of these.
    const note = new Notification({ title: `${t.temporary ? 'A private chat' : t.title} ${what}`, body: t.temporary ? '' : body.slice(0, 200), silent: engine.settings.sounds > 0 })
    note.on('click', () => { window.show(); window.focus(); emit({ type: 'open-thread', threadId: t.parentId ?? t.id }) })
    note.show()
  }

  let toDevices = (_: EngineEvent) => {}
  const editors: EditorLink = new EditorLink({
    data: app.getPath('userData'), filter: forDevice, request: (method, args, folders) => control.run(method, args, folders), changed: (list) => emit({ type: 'editors', editors: list }),
    show: (id) => { window.show(); window.focus(); emit({ type: 'open-thread', threadId: id }) },
  })
  let windows: Windows | undefined
  const emit = (e: EngineEvent) => {
    if (e.type === 'status') {
      if (e.status === 'idle') {
        const t = remotes.hostOf(e.threadId) && busy.has(e.threadId) ? remotes.meta(e.threadId) : undefined
        if (t && !t.parentId) notify(t.id, 'is finished', '')
        busy.delete(e.threadId)
      }
      else busy.add(e.threadId)
      keepAwake()
      windows?.menu()
    }
    if (e.type === 'approval' && engine.settings.notifyAbout[e.request.options ? 'questions' : 'approvals']) notify(e.request.threadId, e.request.options ? 'has a question' : 'needs your approval', e.request.title, true)
    if (!window.isDestroyed()) window.webContents.send('event', e)
    windows?.send('event', e)
    toDevices(e)
    editors.emit(e)
  }
  /** For what only works with files on this computer. */
  const here = (id: string) => { const h = remotes.hostOf(id); if (h) throw new Error(`This thread works on ${h}, so that is not possible here.`) }
  const browserFor = (id: string) => {
    let b = browsers.get(id)
    // A thread on another computer has no files here, and its agent no hand in this browser.
    const threadOf = () => (remotes.hostOf(id) ? ({ ...remotes.meta(id)!, workspace: path.join(data, 'downloads') } as unknown as Thread) : engine.getThread(id))
    if (!b) browsers.set(id, (b = new BrowserTabs(id, window, {
      emit, workspace: () => threadOf().workspace, webOnly: () => !!threadOf().webOnly, unkept: () => !!threadOf().temporary, profile: () => profileOf(id), tempDir: path.join(data, 'downloads'), recordings: () => (engine.settings.recordBrowser && !remotes.hostOf(id) && !threadOf().temporary ? filmsOf(id) : undefined), confirm: (title, detail, right) => engine.confirm(id, title, detail, right),
      data: browserData, settings: () => engine.settings.browser, working: () => busy.has(id), downloadRule: (url) => engine.siteAccess(threadOf(), url, false, 'download'), openOutside: openUrl,
      browseRule: (url) => engine.siteAccess(threadOf(), url, false, 'browse'), right: rightOf,
    })))
    return b
  }
  const stream = new PageStream((id) => browserFor(id).watched)
  const profileOf = (id: string): Profile => {
    if (remotes.hostOf(id)) return undefined
    const { webOnly, project } = engine.getThread(id)
    return webOnly ? { alone: id } : engine.settings.projects[project]?.ownBrowser ? { project } : undefined
  }
  /** What is shared, and what projects have or had of their own. */
  const signedIn = () => [browserSession(), ...Object.entries(engine.settings.projects).filter(([p, s]) => s.ownBrowser || hasProfile(p)).map(([project]) => browserSession({ project }))]
  /** Opens pages again that belong to other sign-ins by now. */
  const sortBrowsers = () => { for (const [id, b] of [...browsers]) if (b.outdated) { closeBrowser(id); browserFor(id).changed() } }
  const filmsOf = (id: string) => path.join(data, 'recordings', engine.getThread(id).id)
  let chrome: Chrome | undefined
  const ownChrome = async () => {
    if (!chrome || chrome.closed) chrome = await Chrome.connect(engine.settings.chromeAddress)
    return chrome
  }
  /** Answers hold until Zeroth is closed. */
  const mayRecord = new Set<string>()
  const PLACES: Partial<Record<SiteRight, string>> = { location: 'know where you are', notifications: 'show notifications', clipboard: 'read what you copied' }
  const rightOf = (url: string, what: SiteRight): SiteRule => {
    const b = engine.settings.browser, own = URL.canParse(url) ? b.siteRights.find((s) => s[what] && siteMatches(s.host, url))?.[what] : undefined
    return own ?? (what === 'camera' || what === 'microphone' ? b[what] : b.rights[what])
  }
  setSessionDeps({
    made: (ses) => offerDevices(ses, devices),
    right: rightOf,
    reach: async (url, contentsId) => {
      const id = [...browsers].find(([, t]) => t.owns(contentsId ?? -1))?.[0]
      return id && !remotes.hostOf(id) ? engine.reachUrl(engine.getThread(id), url) : url
    },
    place: () => { const [latitude, longitude] = engine.settings.browser.place.split(/[,;\s]+/).map(Number); return latitude !== undefined && longitude !== undefined && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : undefined },
    ask: async (origin, what, contentsId) => {
      if (![...browsers.values()].some((t) => t.owns(contentsId ?? -1) && !t.drives(contentsId ?? -1))) return false
      const key = `${origin} ${what}`
      if (mayRecord.has(key)) return true
      const { response } = await dialog.showMessageBox(window, { type: 'question', message: `${new URL(origin).host} wants to ${PLACES[what]}.`, buttons: ['Allow', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true })
      if (response === 0) mayRecord.add(key)
      return response === 0
    },
    privacy: () => engine.settings.browser.privacy,
    media: async (origin, wanted, contentsId) => {
      const key = `${origin} ${wanted.join(' ')}`, rules = wanted.map((k) => rightOf(origin, k))
      if (rules.includes('block') || ![...browsers.values()].some((t) => t.owns(contentsId ?? -1) && !t.drives(contentsId ?? -1))) return false
      if (mayRecord.has(key) || rules.every((r) => r === 'allow')) return true
      const { response } = await dialog.showMessageBox(window, { type: 'question', message: `${new URL(origin).host} wants to use your ${wanted.join(' and ')}.`, buttons: ['Allow', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true })
      if (response === 0) mayRecord.add(key)
      return response === 0
    },
  })
  const hush = new Hush(() => [process.pid, ...app.getAppMetrics().map((m) => m.pid)])
  process.once('exit', () => hush.end())
  const devices: Parameters<typeof offerDevices>[1] = {
    usable: (contents) => [...browsers.values()].some((b) => b.owns(contents.id) && !b.drives(contents.id)),
    ask: async (message, detail, choices) => {
      const { response } = await dialog.showMessageBox(window, { type: 'question', message, detail, buttons: [...choices, 'Cancel'], defaultId: choices.length, cancelId: choices.length, noLink: true })
      return response < choices.length ? response : undefined
    },
  }
  const closeBrowser = (id: string) => {
    browsers.get(id)?.destroy()
    browsers.delete(id)
  }

  // Pages the agent wrote. They may run scripts, but have no origin of their own and no network.
  const pages = new Map<string, { html: string; policy: string }>()
  const LIBRARIES: Record<string, string> = { '/chart.js': `${chartJs}\n;Chart.defaults.color='#8d8d8d';Chart.defaults.scale.grid.color='#8883'`, '/katex.js': katexJs }
  protocol.handle(PAGE, (req) => {
    const url = new URL(req.url), library = url.hostname === 'lib' ? LIBRARIES[url.pathname] : undefined
    if (library) return new Response(library, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'access-control-allow-origin': '*' } })
    const page = pages.get(url.hostname)
    return new Response(page?.html ?? 'This page is gone. Close it and open it again.', { status: page ? 200 : 404, headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': page?.policy ?? "default-src 'none'",
    } })
  })
  const data = app.getPath('userData')
  const passwords = new PasswordTools(() => engine.settings.browser.passwordTools)
  const browserData = new BrowserData(path.join(data, 'browser'), signedIn, passwords)
  const addons = new Extensions(signedIn, () => engine.settings.browser.extensions)
  const desk = await openDesktop(data)
  const wayland = process.platform === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland'
  let stopKey = false, listenForStop: (() => Promise<void>) | undefined
  /** They remember the window in use, so each thread keeps its own. */
  const desktops = new Map<string, ReturnType<typeof computerTools>>()
  const openUrl = (url: string) => void shell.openExternal(url)
  /** Questions of ssh, waiting for the user. */
  const sshAsks = new Map<string, { host: string; prompt: string; answer(text?: string): void }>()
  const remotes = new Remotes(path.join(import.meta.dirname, '../server/index.mjs'), emit, openUrl, (host, prompt) => new Promise((ok) => {
    const id = randomUUID()
    sshAsks.set(id, { host, prompt, answer: (text) => { sshAsks.delete(id); ok(text) } })
    emit({ type: 'ssh-ask', id, host, prompt })
  }))
  let locked = false
  powerMonitor.on('lock-screen', () => { locked = true }); powerMonitor.on('unlock-screen', () => { locked = false })
  const updates = new Updates({ version: app.getVersion(), folder: path.join(data, 'updates'), url: () => engine.settings.updates.url, found: (info) => { emit({ type: 'update', info }); if (Notification.isSupported()) new Notification({ title: `Zeroth ${info.version} is there`, body: 'It is in the settings, under General.' }).show() } })
  const replaced: Installed = new Installed({
    file: path.join(process.resourcesPath, 'app.asar'), version: app.getVersion(), fs: originalFs.promises,
    working: () => ({ threads: busy.size, names: engine.listThreads().filter((t) => busy.has(t.id)).map((t) => (t.parentId ? `${t.title} (subagent)` : t.title)), programs: host.terminals.programs() }),
    unwatched: () => !window.isFocused() || powerMonitor.getSystemIdleTime() >= 30,
    found: () => {
      emit({ type: 'installed' }); windows?.menu()
      const { version, waiting } = replaced.info()
      if (version && !waiting && version !== toldOf && Notification.isSupported()) { const n = new Notification({ title: `${NAME} ${version} is installed`, body: 'Restart to use it. Until then the earlier version goes on.' }); n.on('click', () => { window.show(); window.focus() }); n.show() }
      toldOf = version
    },
    // The path by name: the program that runs has none any more once it was replaced.
    restart: () => { app.relaunch({ execPath: PROGRAM, args: process.argv.slice(1).filter((a) => !a.startsWith('zeroth://')) }); app.quit() },
  })
  let toldOf: string | undefined
  const android = openAndroid({ seen: () => !window.isDestroyed() && window.isVisible(), choose: async (system) => { await host.api.saveSettings({ ...engine.settings, android: { ...engine.settings.android, system } }); emit({ type: 'settings', settings: engine.settings }) }, data, sight: (id) => engine.sight(id, 'square'), settings: () => engine.settings, emit, title: (id) => engine.listThreads().find((t) => t.id === id)?.title, frame: (f) => { if (!window.isDestroyed()) window.webContents.send('android', f) } })
  const history = new ComputerHistory(historyFile(data), { settings: () => engine.settings.history, desktop: desk, idle: () => (locked ? Infinity : powerMonitor.getSystemIdleTime()),
    picture: async () => { const { image } = await frontWindow(desk as Exclude<typeof desk, string>), all = nativeImage.createFromBuffer(Buffer.from(image.base64, 'base64')); return (all.getSize().width > 1100 ? all.resize({ width: 1100, quality: 'good' }) : all).toJPEG(55) },
    ask: (system, prompt, images) => engine.ask(undefined, system, prompt, { images }) })
  /** The agent's hand on the desktop, by thread. */
  const hands = new Map<string, { view: DesktopView; held?: Promise<void>; release?(): void }>()
  const handOf = (id: string) => { let h = hands.get(id); if (!h) hands.set(id, (h = { view: { note: '', held: false } })); return h }
  const tellHand = (id: string) => emit({ type: 'desktop', threadId: id, view: handOf(id).view })
  // A keyring that only pretends would make the file unreadable elsewhere without protecting it.
  const ring = safeStorage.isEncryptionAvailable() && !(process.platform === 'linux' && ['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend()))
  const host = await createHost(data, {
    vault: ring ? { seal: (s) => safeStorage.encryptString(s).toString('base64'), open: (s) => safeStorage.decryptString(Buffer.from(s, 'base64')) } : undefined,
    emit: (e) => remotes.fromLocal(e), openUrl, settingsEdited: (next) => run('saveSettings', [next]), pdf: printPage, shipped: path.join(app.getAppPath(), 'extensions'),
    extraTools: (id) => {
      let desktop = desktops.get(id)
      if (engine.settings.computerUse && !stopKey) void listenForStop?.()
      if (!desktop) desktops.set(id, (desktop = typeof desk === 'string' ? [] : computerTools(desk, () => engine.sight(id), {
        free: async (signal) => { const { held } = handOf(id); if (held) await Promise.race([held, new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason), { once: true }))]); signal.throwIfAborted() },
        seen: (image, note, at) => { Object.assign(handOf(id).view, { image, note, at }); tellHand(id) },
      }, () => engine.settings.computerInFront)))
      return [...(engine.settings.browser.agent ? browserTools(() => {
        emit({ type: 'browser-activity', threadId: id })
        return browserFor(id)
      }, () => engine.sight(id), browserData, engine.settings.browser) : []), ...(engine.settings.computerUse ? desktop : []), ...android.tools(id), ...(engine.settings.history.on ? [history.tool] : [])]
    },
    idle: (t, failed) => {
      const own = browsers.get(t.id)
      own?.rest(); android.release(t.id)
      const hand = hands.get(t.id)
      if (hand) { hand.release?.(); if (hand.view.held) { hand.view = { ...hand.view, held: false }; tellHand(t.id) } hands.delete(t.id) }
      if (!t.parentId) notify(t.id, failed ? 'stopped with an error' : t.planDoc?.status === 'waiting' ? 'has a plan for you' : 'is finished', t.messages.at(-1)?.text ?? '')
    },
    taskFailed: (task, error) => { if (Notification.isSupported()) new Notification({ title: `${task.name} did not run`, body: error }).show() },
    shown: (id) => { if (browserData.tabsOf(id).length) browserFor(id); browsers.get(id)?.changed() },
    openFile: (file, line) => editors.open(file, line),
    deleted: (id) => { closeBrowser(id); void clearProfile({ alone: id }); browserData.keepTabs(id, []); desktops.delete(id); android.forget(id) },
  })
  const { engine } = host
  /** Folders that the user can lose together with a project. Only projects can be asked for, and of the system's own folders none. */
  const around = (project: string) => {
    const { projects, recentWorkspaces, projectsFolder, chatsFolder, copies } = engine.settings, active = engine.listThreads().filter((t) => !t.archived && !t.loose).map((t) => t.project)
    const known = [...new Set([...recentWorkspaces, ...Object.keys(projects), ...active])]
    if (!known.includes(project)) throw new Error('This is not a project.')
    const system = (['home', 'appData', 'desktop', 'documents', 'downloads', 'music', 'pictures', 'videos', 'exe'] as const).flatMap((n) => { try { return [app.getPath(n)] } catch { return [] } })
    return { keep: [data, ...system, path.join(homedir(), NAME), projectsFolder, chatsFolder, copies.folder].filter((f) => path.isAbsolute(f)), others: known.filter((k) => k !== project).flatMap((k) => [k, ...(projects[k]?.folders ?? [])]).filter((f) => path.isAbsolute(f)) }
  }
  // Until this is known the agent has no phone. It needs the settings, so it cannot be done any earlier.
  void android.phone.look()
  /** The system draws its window buttons over the page, so they need the theme too. */
  const dress = () => {
    const dark = nativeTheme.shouldUseDarkColors, look = engine.settings.appearance, { background, text } = (look.separate ? look[dark ? 'dark' : 'light'] : look) ?? {}
    let color = dark ? '#141414' : '#fcfcfc', symbolColor = dark ? '#9b9b9b' : '#6e6e6e'
    if (background || text) {
      // The same mix as in the page, see lookStyles.
      const parts = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), bg = parts(background ?? (dark ? '#181818' : '#ffffff')), fg = parts(text ?? (dark ? '#f3f3f3' : '#1a1a1a'))
      const mix = (share: number) => `#${bg.map((v, i) => Math.round(v + (fg[i]! - v) * share).toString(16).padStart(2, '0')).join('')}`
      color = mix(0.04); symbolColor = mix(0.58)
    }
    window.setBackgroundColor(color)
    if (process.platform !== 'darwin') window.setTitleBarOverlay({ color, symbolColor, height: 41 })
  }
  nativeTheme.on('updated', dress)
  nativeTheme.themeSource = engine.settings.theme
  dress()

  const installed = async (file: string) => { const app = await android.phone.install(file, undefined, true); return app ? android.phone.nameOfApp(app) : path.basename(file) }
  const own: Pick<Api, (typeof DESKTOP_METHODS)[number]> = {
    androidState: () => android.phone.look(), androidOffer: () => offer(engine.settings.android.system), androidSystems: () => systems(engine.settings.android.sdk), androidTurn: () => android.phone.turn(), androidCancel: async () => android.phone.cancel(),
    androidSetUp: async () => { void android.phone.setUp() },
    androidStart: async () => { if (engine.settings.android.on === undefined) { await host.api.saveSettings({ ...engine.settings, android: { ...engine.settings.android, on: true } }); emit({ type: 'settings', settings: engine.settings }) } await android.phone.start() },
    androidStop: () => android.phone.stop(), androidRemove: (what) => android.phone.remove(what), androidWatch: async (on, sound) => { if (on) { android.phone.touched(); await android.phone.wake().catch(() => {}) } await android.watch(on, sound) },
    androidTerminal: async (id) => host.terminals.start(id, app.getPath('home'), { name: 'Android shell', far: await android.phone.terminal() }).info,
    androidDo: async (what) => {
      if (!('touch' in what) || what.touch === 'up') android.phone.touched()
      // A locked phone takes no touch, and its picture need not be black: nothing new is drawn once it is off.
      // Not waited for, or the end of a tap would overtake its beginning. The helper takes one after the other.
      if ('touch' in what && what.touch === 'down') void android.phone.wake().catch(() => {})
      if ('key' in what) return void (await android.phone.ask('key', { code: Math.round(what.key) }))
      if ('text' in what) return void (await android.phone.ask('text', { text: what.text.slice(0, 5000), keys: what.text.length === 1 }))
      await android.phone.ask('scroll' in what ? 'scroll' : 'touch', 'scroll' in what ? { sx: what.x, sy: what.y, by: what.scroll } : { sx: what.x, sy: what.y, action: { down: 0, up: 1, move: 2, cancel: 3 }[what.touch] })
    },
    androidHear: async (sound, rate) => { if (sound && rate) await android.phone.hear(sound, rate); else android.phone.hush() },
    androidInstall: async (file) => {
      const picked = file ?? (await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: 'Android apps', extensions: ['apk'] }] })).filePaths[0]
      if (!picked) return undefined
      if (!/\.apk$/i.test(picked)) throw new Error('Only APK files can be installed.')
      await android.phone.start()
      try { return await installed(picked) } catch (e) { if (e instanceof ForArm && android.phone.wants) return undefined; throw e }
    },
    androidArm: async (yes) => {
      const { wants } = android.phone
      if (!yes || !wants) { android.phone.refuse(); return undefined }
      await android.phone.takeArm()
      return installed(wants.file)
    },
    androidPut: async (file) => {
      const picked = file ?? (await dialog.showOpenDialog(window, { properties: ['openFile'] })).filePaths[0]
      if (!picked) return undefined
      await android.phone.start(); await android.phone.put(picked)
      return path.basename(picked)
    },
    androidShot: async () => ({ mime: 'image/png', base64: (await android.phone.ask<{ base64: string }>('shot')).base64 }),
    remoteInfo: async () => ({ running: control.running, error: control.error, addresses: localAddresses(), ownAuthority: control.ownAuthority }),
    pairDevice: async () => control.pair(),
    removeDevice: (id) => setDevices(engine.settings.devices.filter((d) => d.id !== id)),
    sshAliases: async () => [...new Set([...(await sshAliases()), ...engine.settings.sshHosts])],
    connectHost: (name) => remotes.connect(name),
    sshQuestions: async () => [...sshAsks].map(([id, a]) => ({ id, host: a.host, prompt: a.prompt })),
    disconnectHost: async (name) => remotes.disconnect(name),
    placesFor: (id) => remotes.placesFor(id),
    forwardPort: (name, port) => remotes.port(name, port),
    closePort: async (name, port) => remotes.closePort(name, port),
    answerSsh: async (id, text) => sshAsks.get(id)?.answer(text),
    channelState: async () => Object.fromEntries(channels.problems),
    connectChannel: async (id) => channels.code(id),
    testChannel: (id) => channels.test(id),
    browserTouch: async (id, what) => {
      const b = browserFor(id).awake
      if ('drag' in what) return stream.drag(what.as, what.drag, what.at, what.n)
      if ('after' in what && what.after) await stream.drag(what.after.as, what.after.drag, what.after.at, what.after.n)
      if ('select' in what) return b.selectText(what.select.from, what.select.to, what.done).finally(() => stream.stir(id))
      if ('click' in what) await b.tap(what.click)
      else if ('type' in what) await b.type(what.type.slice(0, 5000), false, AbortSignal.timeout(30_000))
      else if ('key' in what) await b.key(what.key)
      else await b.scroll(Math.max(-3000, Math.min(3000, what.scroll)))
      b.hideCursor(); stream.stir(id)
    },
    computerProblem: async () => { await listenForStop?.(); return { problem: typeof desk === 'string' ? desk : undefined, stopKey } },
    pickFolder: async () => (await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'] })).filePaths[0],
    openFolder: async (project) => {
      if (!path.isAbsolute(project) || !(await stat(project).catch(() => undefined))?.isDirectory()) throw new Error('That folder is not on this computer.')
      const problem = await shell.openPath(project)
      if (problem) throw new Error(problem)
    },
    projectLoss: async (project) => losses(project, around(project)),
    trashProject: async (project) => {
      const refused = await refusal(project, around(project))
      if (refused) throw new Error(refused)
      // Windows refuses while a program works in the folder, and what was just stopped there takes a moment to end.
      for (let left = process.platform === 'win32' ? 20 : 0; ; left--) {
        const wrong = await shell.trashItem(project).then(() => undefined, (e: Error) => e.message)
        if (wrong === undefined) return
        if (!left || !existsSync(project)) throw new Error(`The folder could not be moved to the trash, so nothing was deleted. ${process.platform === 'win32' ? 'A program may still have it open, such as a terminal or an editor. Close it and try again.' : wrong}`)
        await new Promise((r) => setTimeout(r, 300))
      }
    },
    openExternally: async (id, file) => {
      here(id)
      const { abs, inside } = await locate(engine.getThread(id).workspace, file)
      if (!inside) throw new Error('That file is outside the workspace.')
      // Shown in the file manager rather than opened: a file the agent wrote could be a program.
      shell.showItemInFolder(abs)
    },
    showPage: async (html, hosts) => {
      const list = (h: string[] | undefined) => (h ?? []).join(' ')
      const policy = `sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline' ${PAGE}://lib ${list(hosts?.resource)}; style-src 'unsafe-inline' ${list(hosts?.resource)}; img-src data: blob: ${list(hosts?.resource)}; font-src data: ${list(hosts?.resource)}; media-src data: blob: ${list(hosts?.resource)}; connect-src ${list(hosts?.connect) || "'none'"}; frame-src ${list(hosts?.frame) || "'none'"}; form-action 'none'`
      const id = createHash('sha256').update(policy).update(html).digest('hex').slice(0, 32)
      pages.delete(id)
      pages.set(id, { html: html.slice(0, 5_000_000), policy })
      if (pages.size > 50) pages.delete(pages.keys().next().value!)
      return `${PAGE}://${id}/`
    },
    hush: (quiet, spoken) => hush.set(quiet, spoken),
    showData: async (which, project) => {
      if (which === 'settings' && project) {
        if (!engine.settings.recentWorkspaces.includes(project) && !engine.settings.projects[project]) throw new Error('That project is unknown.')
        const own = path.join(project, '.agents', 'settings.json')
        await mkdir(path.dirname(own), { recursive: true })
        await writeFile(own, '{\n  "rules": [],\n  "files": []\n}\n', { flag: 'wx' }).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'EEXIST') throw e })
        const problem = await shell.openPath(own)
        if (problem) throw new Error(problem)
        return
      }
      // Out of the package, because a browser has to read it.
      if (which === 'extension') await cp(path.join(import.meta.dirname, '../browser-extension'), path.join(data, 'browser-extension'), { recursive: true })
      const at = { extension: path.join(data, 'browser-extension'), settings: path.join(data, 'settings.json'), data, copies: engine.settings.copies.folder || path.join(data, 'worktrees'), logs: path.dirname(log.file) }[which]
      const problem = await shell.openPath(at)
      if (problem) throw new Error(problem)
    },
    windowDo: async (what) => { if (what === 'quit') app.quit(); else if (what === 'reload') window.reload(); else window.setFullScreen(!window.isFullScreen()) },
    ownUse: async () => {
      const titles = new Map(webContents.getAllWebContents().map((w) => [w.getOSProcessId(), w === window.webContents ? 'The window' : w.getTitle() || 'A page']))
      return app.getAppMetrics().map((m) => ({ name: titles.get(m.pid) ?? { Browser: 'The app itself', GPU: 'Drawing', Utility: m.name ?? 'Helper', Tab: 'A page' }[m.type as string] ?? m.type, cpu: m.cpu.percentCPUUsage * cpus().length, memory: m.memory.workingSetSize * 1024 })).sort((a, b) => b.memory - a.memory)
    },
    trace: async (on) => {
      if (on) { await contentTracing.startRecording({ included_categories: ['devtools.timeline', 'v8.execute', 'blink.user_timing', 'toplevel', 'disabled-by-default-v8.cpu_profiler'] }); return undefined }
      const at = await contentTracing.stopRecording(path.join(data, 'performance.pftrace'))
      shell.showItemInFolder(at)
      return at
    },
    diagnostics: async () => {
      const s = engine.settings, home = homedir()
      const servers = await Promise.all(s.providers.map(async (p) => `${p.kind}: ${await host.api.listModels(p.id).then((m) => `answers, ${m.length} models (${m.slice(0, 5).map((x) => x.id).join(', ')})`, (e: Error) => `does not answer (${e.message})`)}`))
      const { providers: _, mcpServers, instructions: _i, projects, recentWorkspaces: _w, tasks, ...rest } = s
      const text = [
        `Zeroth ${app.getVersion()}, Electron ${process.versions.electron}, ${process.platform} ${process.arch} ${release()}`,
        `Desktop: ${process.env.XDG_CURRENT_DESKTOP ?? '-'} ${process.env.XDG_SESSION_TYPE ?? ''}; control of it: ${typeof desk === 'string' ? desk : 'works'}`,
        `Sandbox: ${(await host.api.getState()).sandbox ? 'works' : 'not available'}; keyring: ${ring ? 'used' : 'not available'}`,
        `Threads: ${engine.listThreads().length}; projects: ${Object.keys(projects).length}; schedules: ${tasks.length}; MCP servers: ${mcpServers.length}`,
        '', 'Model servers', ...servers, '', 'Settings', JSON.stringify({ ...rest, commandEnv: { ...rest.commandEnv, set: Object.keys(rest.commandEnv.set) }, trusted: undefined }, null, 1), '', 'Last lines of the log', await log.tail(),
      ].join('\n')
      return redact(text).replaceAll(home, '~').replaceAll(userInfo().username, 'user')
    },
    savePdf: async (html, name) => {
      const { filePath } = await dialog.showSaveDialog(window, { defaultPath: `${name.replace(/[/\\:*?"<>|\0]/g, ' ').trim().slice(0, 100) || 'document'}.pdf` })
      if (!filePath) return
      await writeFile(filePath, await printPage(html))
    },
    checkUpdate: () => updates.check(),
    updatedBy: async () => updatedBy(),
    installed: async () => replaced.info(), restart: async (when) => replaced.restart(when),
    getUpdate: async () => {
      const file = await updates.download((done) => emit({ type: 'update-progress', done }))
      // Packages that no program opens by itself are shown where they lie.
      if (/\.(exe|deb|rpm|zip)$/.test(file) && !(await shell.openPath(file))) return
      shell.showItemInFolder(file)
    },
    licences: () => readFile(path.join(import.meta.dirname, '../licences.txt'), 'utf8'),
    takeLink: async () => { const link = startLink && parseLink(startLink); startLink = undefined; return link || undefined },
    showInEditor: async (id) => editors.showThread(id, remotes.hostOf(id) ? '' : engine.getThread(id).workspace),
    exportThread: async (id, withOutput) => {
      const { thread: t } = await remotes.api.getThread(id)
      const { filePath } = await dialog.showSaveDialog(window, { defaultPath: `${t.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 60) || 'thread'}.md` })
      if (filePath) await writeFile(filePath, toMarkdown(t, withOutput))
    },
    chromeTabs: async () => (await ownChrome()).tabs(),
    chromeAttach: async (id, tab) => { const page = await (await ownChrome()).page(tab); browserFor(id).turn(browserFor(id).add(page)) },
    browserShot: async (id) => (await browserFor(id).awake.screenshot()).image,
    browserSeen: async (as, n) => stream.seen(as, n),
    recordings: async (id) => listRecordings(filmsOf(id)),
    recordingFrame: async (id, recording, n) => recordingFrame(filmsOf(id), recording, n),
    saveAs: async (name, base64) => {
      const { filePath } = await dialog.showSaveDialog(window, { defaultPath: name.replace(/[/\\:*?"<>|\0]/g, ' ').trim().slice(0, 100) || 'file' })
      if (filePath) await writeFile(filePath, Buffer.from(base64, 'base64'))
    },
    browserPlace: async (id, rect, ...rest: unknown[]) => {
      const from = rest[0] as BrowserWindow
      // Pages in a window of their own are placed by that window alone.
      for (const [key, b] of browsers) if (b.at === from && (key !== id || !rect)) b.place()
      if (!rect || browserFor(id).at !== from) return
      const round = { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) }
      browserFor(id).place(round)
    },
    browserOver: async (rect, focus) => {
      if (!over) return
      if (!rect) { if (over.webContents.isFocused()) window.webContents.focus(); over.setVisible(false); return }
      over.setBounds({ x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) })
      // Added again, it comes above the pages that were opened since.
      window.contentView.addChildView(over)
      over.setVisible(true)
      if (focus) over.webContents.focus()
    },
    browserNavigate: async (id, action) => {
      const b = typeof action === 'string' ? browserFor(id).awake : browserFor(id).active
      if (typeof action === 'string') await b.driver.go(action)
      // Whoever closes a page does not wait for it any more.
      else if (action.focus) b.driver.contents?.focus()
      if (typeof action !== 'string') await b.open(action.url, true).catch((e) => { if (!b.driver.gone) throw e })
    },
    browserText: async (id, tab) => { const t = browserFor(id).tabs.find((x) => x.id === tab); if (!t) throw new Error('That page is closed.'); return (await t.text(80_000)).text },
    browserTabs: async (id, action) => {
      const b = browserFor(id)
      if (action === 'new') b.add()
      else if (action === 'reopen') b.reopen()
      else if (action === 'take') b.take()
      else if (action === 'release') b.release()
      else if ('select' in action) b.select(action.select)
      else b.closeKindly(action.close)
    },
    computerHistory: async () => ({ entries: history.all(), paused: history.paused, problem: typeof desk === 'string' ? desk : undefined, days: history.days }),
    historyPicture: (id) => history.picture(id),
    sumUpDay: (day) => history.sumUp(day),
    desktopTake: async (id, on) => {
      const h = handOf(id)
      if (on === h.view.held) return
      if (on) h.held = new Promise((r) => { h.release = r }); else { h.release?.(); h.held = undefined }
      h.view = { ...h.view, held: on }
      tellHand(id)
    },
    forgetHistory: async (which) => history.forget(which),
    pauseHistory: async (paused) => { history.paused = paused; windows!.menu() },
    popOut: async (id) => windows!.popOut(id),
    popOutPane: async (id, kind, of) => {
      if (kind !== 'browser') { windows!.popOutPane(id, kind, of); return }
      const b = browserFor(id)
      // The pages go back before the window takes them with it.
      b.home(windows!.popOutPane(id, kind, of, () => b.home()))
    },
    takeSelected: async () => { const s = selected; selected = undefined; return s },
    quickChat: async () => windows!.toggleQuick(),
    showMain: async (id) => windows!.showMain(id),
    // The window that asks is known only where the call comes in.
    tinyWindow: async () => {},
    appshot: async (here) => shotOfFront(!!here),
    browserPage: async (id, action) => {
      const tabs = browserFor(id), tab = tabs.active, wc = tab.driver.contents
      if (typeof action === 'object' && 'login' in action) return tabs.answerLogin(action.login)
      if (typeof action === 'object' && 'fill' in action) return void (await tabs.fill(action.fill))
      if (typeof action === 'object' && 'dialog' in action) return tab.answer(action.dialog, action.text)
      if (typeof action === 'object' && 'view' in action) return tab.look(action.view)
      if (typeof action === 'object' && 'contact' in action) { const { id: _, ...c } = browserData.contacts.find((x) => x.id === action.contact) ?? { id: '' }; if (!(await tab.fillContact(c)).length) throw new Error('No empty fields for contact details were found.'); return }
      if (action === 'popup') return tabs.openPopup()
      if (action === 'trust') return tab.driver.trust?.()
      if (action === 'mute') return tab.mute()
      if (action === 'copyUrl') return clipboard.writeText(tab.url)
      if (action === 'outside') return openUrl(tab.url)
      if (!wc) throw new Error('That is not possible in your own Chrome.')
      if (action === 'hardReload') await tab.driver.go('reloadAll')
      else if (action === 'print') wc.print({}, () => {})
      else if (typeof action === 'object') tabs.find(action.find, action.back)
      else tab.driver.zoom?.(action === 'zoomReset' ? 0 : action === 'zoomIn' ? 1 : -1)
    },
    browserInfo: async (id) => {
      const tab = browserFor(id).active, url = URL.canParse(tab.url) ? new URL(tab.url) : undefined, c = url && certificates.get(url.hostname), site = url && siteOf(url.hostname)
      return {
        host: url?.host ?? '', secure: url?.protocol === 'https:', ...(url?.protocol === 'https:' && c && { certificate: { subject: c.subjectName, issuer: c.issuerName, until: c.validExpiry * 1000 } }),
        cookies: (await browserData.cookies([browserSession(profileOf(id))])).find((x) => x.site === site)?.count ?? 0, logins: url && !tab.external ? await browserData.logins(url.origin) : [],
        tools: tab.siteTools.map(({ name, description }) => ({ name, description })), zoom: Math.round((tab.driver.zoom?.() ?? 1) * 100),
      }
    },
    browserBookmarks: async () => browserData.bookmarks,
    changeBookmarks: async (c) => {
      if (c === 'import') {
        const { filePaths: [file] } = await dialog.showOpenDialog(window, { title: 'Bookmarks exported by another browser', filters: [{ name: 'Bookmarks', extensions: ['html', 'htm'] }], properties: ['openFile'] })
        if (file) browserData.importBookmarks(await readFile(file, 'utf8'))
      } else if ('toggle' in c) browserData.bookmark(c.toggle, c.title)
      else browserData.renameBookmark(c.rename, c.title)
      return browserData.bookmarks
    },
    browserContacts: async () => browserData.contacts,
    saveContacts: (list) => browserData.saveContacts(list),
    browserExtensions: () => addons.list(),
    pickExtension: async (c) => {
      const { filePaths: [picked] } = await dialog.showOpenDialog(window, c === 'folder' ? { title: 'Folder of the extension', properties: ['openDirectory'] } : { title: 'Extension', filters: [{ name: 'Extensions', extensions: ['zip', 'crx'] }], properties: ['openFile'] })
      return picked && c === 'file' ? unpackExtension(picked, path.join(data, 'browser', 'extensions')) : picked
    },
    passwordTools: () => passwords.all(),
    unlockPasswords: async (secret) => { if (secret) await passwords.unlock(secret); else passwords.lock() },
    browserCheck: (id) => browserFor(id).active.check(),
    browserStyle: (id, css) => browserFor(id).active.style(css),
    browserHistory: async (query, max = 100) => browserData.history(query, Math.min(1000, max)),
    browserForget: async (url) => browserData.forget(url),
    browserCookies: () => browserData.cookies(),
    chromeCookies: async () => {
      const count = new Map<string, number>()
      for (const c of await (await ownChrome()).cookies()) { const s = siteOf(c.domain); count.set(s, (count.get(s) ?? 0) + 1) }
      return [...count].map(([site, n]) => ({ site, count: n })).sort((x, y) => x.site.localeCompare(y.site))
    },
    takeCookies: async (sites) => browserData.takeCookies((await (await ownChrome()).cookies()).filter((c) => sites.includes(siteOf(c.domain)))),
    browserClearSite: (site, id) => browserData.clearSite(siteOf(site), id ? [browserSession(profileOf(id))] : undefined),
    browserClear: (what) => browserData.clear(what),
    browserDownloads: async () => browserData.downloaded(),
    showDownload: async (id) => { const d = browserData.downloaded().find((x) => x.id === id); if (d?.path) shell.showItemInFolder(d.path) },
    savedLogins: async () => ({ problem: browserData.noPasswords(), logins: await browserData.logins(), never: await browserData.neverList() }),
    showPassword: async (id) => (await browserData.password(id)).password,
    changeLogins: async (c) => {
      if ('remove' in c) return browserData.remove(c.remove)
      if ('allowAgain' in c) return browserData.allowAgain(c.allowAgain)
      if (!URL.canParse(c.add.origin) || !/^https?:/.test(c.add.origin)) throw new Error('Write the address of the site, such as https://example.com.')
      if (!c.add.password) throw new Error('The password is missing.')
      await browserData.remember([{ ...c.add, origin: new URL(c.add.origin).origin }])
    },
    importLogins: async () => {
      const file = (await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: 'Exported passwords', extensions: ['csv'] }] })).filePaths[0]
      if (!file) return undefined
      const list = readPasswordCsv(await readFile(file, 'utf8'))
      await browserData.remember(list)
      return list.length
    },
    browserTeach: async (id, on) => browserFor(id).teach(on),
    browserPick: async (id, on) => {
      const b = browserFor(id).active
      if (!on) return void (await b.stopPick())
      const hit = await b.pick()
      if (!hit) return undefined
      const image = await b.cut(hit.rect).catch(() => undefined)
      return { url: b.url, path: hit.path, text: hit.text, area: hit.area, image }
    },
  }

  let selected: { text: string; problem?: string } | undefined
  /** The topmost window that is not Zeroth, as the user sees it. */
  const shotOfFront = async (here: boolean): Promise<ImageData | undefined> => {
    if (typeof desk === 'string') throw new Error(desk)
    await desk.prepare?.()
    const { image, title } = await frontWindow(desk)
    if (here) return image
    window.show()
    emit({ type: 'appshot', image, title })
    return undefined
  }
  windows = new Windows({
    main: window, talk: () => emit({ type: 'talk' }), settings: () => engine.settings, threads: () => engine.listThreads(), busy: () => busy, openThread: (id) => emit({ type: 'open-thread', threadId: id }), newThread: () => emit({ type: 'new-thread' }), history: () => (engine.settings.history.on ? { paused: history.paused, toggle: () => { history.paused = !history.paused; windows!.menu() } } : undefined),
    selected: () => void selectedText().then((text) => { selected = text ? { text } : { text, problem: 'Nothing is selected.' } }, (e: Error) => { selected = { text: '', problem: e.message } }).then(() => windows!.toggleQuick(false, true)),
    shot: () => void shotOfFront(false).catch((e: Error) => { window.show(); dialog.showErrorBox('The window could not be captured', e.message) }), quit: () => app.quit(), newer: () => replaced.info().version, restart: () => { const { threads, programs } = replaced.info(); if (threads || programs) window.show(); else replaced.restart('now') },
    told: () => { engine.setSettings({ ...engine.settings, trayTold: true }); emit({ type: 'settings', settings: engine.settings }); void host.api.saveSettings(engine.settings) },
    keepQuick: (quickAt) => { engine.setSettings({ ...engine.settings, quickAt }); emit({ type: 'settings', settings: engine.settings }) },
  })
  // Pages in the built-in browser go the same way as the app.
  const viaProxy = () => setBrowserProxy(engine.settings.proxy ? { proxyRules: engine.settings.proxy, proxyBypassRules: '<local>;localhost;127.0.0.1;[::1]' } : { mode: 'system' })
  if (engine.settings.proxy) await viaProxy()
  if (engine.settings.browser.extensions.length) await addons.apply()
  const known = (method: string): method is keyof Api => Object.hasOwn(own, method) || Object.hasOwn(host.api, method)
  const call = (method: keyof Api, args: unknown[]) => ((Object.hasOwn(own, method) ? own : remotes.api) as Record<string, (...a: unknown[]) => Promise<unknown>>)[method]!(...args)
  const run = async (method: keyof Api, args: unknown[]) => {
    const before = Object.keys(engine.settings.projects), value = await call(method, args)
    if (method === 'moveTo') sortBrowsers()
    if (method === 'getState') return { ...(value as AppState), editors: editors.list() }
    if (method === 'saveSettings') { windows!.send('event', { type: 'settings', settings: engine.settings }); control.emit({ type: 'settings', settings: engine.settings }); nativeTheme.themeSource = engine.settings.theme; void android.phone.changed().catch(() => {}); for (const b of browsers.values()) b.refit(); await viaProxy(); await addons.apply(); sortBrowsers(); for (const p of before) if (!engine.settings.projects[p] && hasProfile(p)) await clearProfile({ project: p }); await control.apply(); const taken = windows!.apply(); if (taken.length) throw new Error(`Saved, but another program already uses ${taken.join(' and ')}.`) }
    return value
  }
  const setDevices = async (devices: Settings['devices']) => {
    await run('saveSettings', [{ ...engine.settings, devices }])
    emit({ type: 'settings', settings: engine.settings })
  }
  const control = new RemoteControl({
    files: path.join(import.meta.dirname, '../renderer'), settings: () => engine.settings, setDevices, call: run, data, icon, watchPage: (thread, as, width, send) => stream.start(thread, as, width, send),
    // Zeroth in front says nothing by itself: the user may have left it so and gone.
    there: () => window.isFocused() && powerMonitor.getSystemIdleTime() < 60,
    projects: () => [...engine.settings.recentWorkspaces, ...remotes.projects()],
  })
  // Works while another program is in front, where the Stop button is out of reach.
  const stopAll = () => { for (const id of busy) void run('stop', [id]).catch(() => {}); window.show() }
  if (typeof desk === 'string' || !desk.stopKey) stopKey = globalShortcut.register('Control+Alt+Escape', stopAll) && !wayland
  else listenForStop = () => desk.stopKey!(stopAll).then(() => { stopKey = true }, () => { stopKey = false })
  remotes.start(host)
  await history.start()
  // A copy that was not installed cannot be replaced by a package.
  if (app.isPackaged) { updates.start(); await replaced.start() }
  await control.apply()
  windows.apply()
  const channels = new Channels({
    file: path.join(data, 'channels.json'), settings: () => engine.settings, meta: (id) => remotes.meta(id), call: (method, args) => run(method, args) as Promise<never>,
    save: async (list) => { await run('saveSettings', [{ ...engine.settings, channels: list }]); emit({ type: 'settings', settings: engine.settings }) },
  })
  engine.away = { places: (id) => remotes.placesFor(id), move: async (id, project, whenDone) => { const to = await remotes.moveThread(id, project, whenDone); emit({ type: 'thread-moved', threadId: id, to }); return to } }
  await channels.start()
  toDevices = (e) => { control.emit(e); channels.emit(e); if (e.type === 'settings') channels.apply() }
  await editors.start().catch((e: Error) => console.error('Editors cannot connect:', e.message))

  ipcMain.on('android-shown', (event) => { if (event.sender === window.webContents) android.phone.shown() })
  ipcMain.handle('api', async (event, method: keyof Api, args: unknown[]) => {
    if (!(event.sender === window.webContents || windows!.owns(event.sender.id)) || event.senderFrame !== event.sender.mainFrame || !known(method)) return { ok: false, error: 'Not allowed' }
    try {
      if (method === 'tinyWindow') return { ok: true, value: windows!.change(event.sender.id, args[0] as object) }
      if (method === 'browserPlace') { await own.browserPlace(args[0] as string, args[1] as never, ...([BrowserWindow.fromWebContents(event.sender)] as unknown as [])); return { ok: true, value: undefined } }
      return { ok: true, value: await run(method, args) }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  let flushed = false
  app.on('before-quit', (e) => {
    windows!.leaving = true
    if (flushed) return
    e.preventDefault()
    remotes.close()
    editors.stop()
    void control.stop()
    channels.stop()
    void Promise.all([browserData.flush(), history.stop(), android.close()]).then(() => host.close()).finally(() => {
      flushed = true
      app.quit()
    })
  })
  app.on('window-all-closed', () => app.quit())
  openLink = (raw) => {
    const link = parseLink(raw)
    window.show(); window.focus()
    if (link) emit({ type: 'link', link })
  }
  app.on('second-instance', (_, argv) => { if (argv.includes('--quit')) return app.quit(); const raw = argv.find((a) => a.startsWith('zeroth://')); if (raw) openLink(raw); else { window.show(); window.focus() } })
  app.on('activate', () => window.show())

  if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else await window.loadFile(path.join(import.meta.dirname, '../renderer/index.html'))
}

void main().catch((e) => {
  console.error(e)
  app.exit(1)
})
