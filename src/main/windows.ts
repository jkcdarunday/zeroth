import { NAME } from '../shared/brand'
import { offerMenu } from './textMenu'
import path from 'node:path'
import { BrowserWindow, Menu, Notification, Tray, globalShortcut, nativeImage, screen, shell } from 'electron'
import icon from '../../build/tray.png?asset'
import { trayThere } from './trayThere'
import type { Settings, ThreadMeta } from '../shared/types'

const HERE = import.meta.dirname
const PREFS = { preload: path.join(HERE, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegrationInSubFrames: true }

export interface WindowDeps {
  main: BrowserWindow
  settings(): Settings
  /** Starts a spoken conversation. */
  talk(): void
  threads(): ThreadMeta[]
  busy(): Set<string>
  openThread(id: string): void
  newThread(): void
  shot(): void
  /** Takes what is selected in the program in front. */
  selected(): void
  /** The notes on what the user does, while they are switched on. */
  history(): { paused: boolean; toggle(): void } | undefined
  quit(): void
  /** The version that was installed while this one runs. */
  newer(): string | undefined
  restart(): void
  keepQuick(at: { x: number; y: number }): void
  /** The user has been told where the window went. */
  told(): void
}

/** The windows besides the main one: threads of their own, the quick chat, and the tray icon. */
export class Windows {
  private threads = new Map<string, BrowserWindow>()
  private quick?: BrowserWindow
  /** The companion of the last time the settings were taken over. */
  private pet: Settings['pet'] = ''
  private tray?: Tray
  private keys: string[] = []
  leaving = false
  constructor(private deps: WindowDeps) {
    // Closing hides the window when Zeroth goes on in the background.
    deps.main.on('close', (e) => {
      if (this.leaving || !deps.settings().keepRunning) return
      e.preventDefault()
      void trayThere().then((there) => { if (!there) deps.quit(); else if (!this.leaving) this.hideMain() })
    })
    deps.main.on('closed', () => { for (const w of this.all()) w.destroy(); this.tray?.destroy() })
  }

  all = () => [...this.threads.values(), ...this.panes.values(), ...(this.quick ? [this.quick] : [])].filter((w) => !w.isDestroyed())
  send(channel: string, e: unknown) { for (const w of this.all()) w.webContents.send(channel, e) }
  owns = (id: number) => this.all().some((w) => w.webContents.id === id)
  of = (id: number) => this.all().find((w) => w.webContents.id === id)

  private open(hash: string, options: Electron.BrowserWindowConstructorOptions) {
    const w = new BrowserWindow({ title: NAME, backgroundColor: this.deps.main.getBackgroundColor(), webPreferences: PREFS, ...options })
    offerMenu(w, { learn: (word) => w.webContents.session.addWordToSpellCheckerDictionary(word) })
    w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) void shell.openExternal(url); return { action: 'deny' } })
    w.webContents.on('will-navigate', (e) => e.preventDefault())
    if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`)
    else void w.loadFile(path.join(HERE, '../renderer/index.html'), { hash })
    return w
  }
  private panes = new Map<string, BrowserWindow>()
  popOutPane(id: string, kind: string, of?: string, closed?: () => void): BrowserWindow {
    const key = JSON.stringify([id, kind, kind === 'browser' ? undefined : of]), there = this.panes.get(key)
    if (there && !there.isDestroyed()) { there.show(); return there }
    const w = this.open(`pane=${encodeURIComponent(JSON.stringify([id, kind, of]))}`, { width: 860, height: 760, minWidth: 380, minHeight: 300, autoHideMenuBar: true })
    this.panes.set(key, w)
    w.on('close', () => closed?.())
    // A window whose page ended by itself is gone without having been closed.
    w.on('closed', () => { this.panes.delete(key); closed?.() })
    return w
  }
  popOut(id: string) {
    const there = this.threads.get(id)
    if (there && !there.isDestroyed()) return there.show()
    const w = this.open(`thread=${id}`, { width: 520, height: 760, minWidth: 380, minHeight: 360, autoHideMenuBar: true })
    this.threads.set(id, w)
    w.on('closed', () => this.threads.delete(id))
  }
  /** Shows it beside the main window, which keeps the keyboard. */
  private showBeside(w: BrowserWindow) {
    const { main } = this.deps, had = main.isFocused(), back = () => main.focus()
    w.showInactive()
    if (!had) return
    // On Wayland a new window gets the keyboard all the same, and it can only be taken back once it is there.
    w.once('focus', back); setTimeout(() => { if (!w.isDestroyed()) w.off('focus', back) }, 1000)
  }
  toggleQuick(beside = false, stay = false) {
    if (!stay && this.quick?.isVisible() && this.quick.isFocused()) return this.quick.hide()
    if (!this.quick || this.quick.isDestroyed()) {
      const { workArea: a } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), width = 420, height = 132, kept = this.deps.settings().quickAt, at = kept && screen.getAllDisplays().some(({ workArea: d }) => kept.x > d.x - width / 2 && kept.x < d.x + d.width - 60 && kept.y > d.y - 20 && kept.y < d.y + d.height - 60) ? kept : { x: a.x + a.width - width - 24, y: a.y + a.height - height - 24 }
      this.quick = this.open('quick', { width, height, ...at, frame: false, transparent: true, backgroundColor: '#00000000', resizable: false, skipTaskbar: true, alwaysOnTop: true, show: false, hasShadow: false })
      this.quick.on('closed', () => { this.quick = undefined })
      let later: ReturnType<typeof setTimeout>
      this.quick.on('moved', () => { clearTimeout(later); later = setTimeout(() => { if (!this.quick || this.quick.isDestroyed()) return; const b = this.quick.getBounds(); this.deps.keepQuick({ x: b.x, y: b.y + b.height - 132 }) }, 500) })
      // Not `ready-to-show`: on Wayland it does not always come for a hidden window.
      this.quick.webContents.once('did-finish-load', () => { if (beside && this.quick) this.showBeside(this.quick); else this.quick?.show() })
    } else { this.quick.show(); this.quick.focus() }
    this.quick.webContents.send('event', { type: 'quick-shown' })
  }
  /** Changes a small window. Its lower edge stays where it is. */
  change(sender: number, c: { top?: boolean; height?: number; hide?: boolean }) {
    const w = this.of(sender)
    if (!w) return
    if (c.top !== undefined && w !== this.quick) w.setAlwaysOnTop(c.top)
    if (c.height && w === this.quick) {
      const b = w.getBounds(), height = Math.round(Math.min(700, Math.max(80, c.height)))
      if (height !== b.height) w.setBounds({ ...b, y: Math.max(screen.getDisplayMatching(b).workArea.y, b.y + b.height - height), height })
    }
    if (c.hide) { if (w === this.quick) w.hide(); else w.close() }
  }
  private hideMain() {
    this.deps.main.hide()
    if (this.deps.settings().trayTold || !Notification.isSupported()) return
    this.deps.told()
    const note = new Notification({ title: `${NAME} is still running`, body: 'Its icon is in the tray, where you can also quit. Settings, General has a switch for this.' })
    note.on('click', () => this.showMain())
    note.show()
  }
  showMain(id?: string) {
    this.deps.main.show()
    this.deps.main.focus()
    if (id) this.deps.openThread(id)
  }

  /** Takes over what the settings say. Returns keys that another program holds. */
  apply(): string[] {
    const s = this.deps.settings(), taken: string[] = []
    for (const k of this.keys) globalShortcut.unregister(k)
    this.keys = []
    for (const [key, run] of [[s.quickKey, () => this.toggleQuick()], [s.appshotKey, () => this.deps.shot()], [s.selectKey, () => this.deps.selected()], [s.voice.hotkey, () => { this.showMain(); this.deps.talk() }]] as const) {
      if (!key) continue
      const name = key.replace(/\bCtrl\b/, 'CommandOrControl').replace(/\bArrow/, '')
      let ok = false
      try { ok = globalShortcut.register(name, run) } catch {}
      if (ok) this.keys.push(name); else taken.push(key)
    }
    if (s.keepRunning && !this.tray) {
      const image = nativeImage.createFromPath(icon), size = process.platform === 'darwin' ? 18 : 22, fit = image.resize({ width: size, quality: 'best' })
      // Screens with small pixels show the larger one.
      fit.addRepresentation({ scaleFactor: 2, dataURL: image.resize({ width: size * 2, quality: 'best' }).toDataURL() })
      this.tray = new Tray(fit)
      this.tray.setToolTip(NAME)
      this.tray.on('click', () => this.showMain())
    } else if (!s.keepRunning) { this.tray?.destroy(); this.tray = undefined }
    // Closed, it is only hidden. Choosing one brings it back.
    if (s.pet && s.pet !== this.pet) { if (!this.quick) this.toggleQuick(true); else if (!this.quick.isVisible()) this.showBeside(this.quick) }
    else if (!s.pet && this.pet && this.quick?.isVisible()) this.quick.hide()
    this.pet = s.pet
    // Otherwise Chromium fetches its word lists from Google without being asked.
    this.deps.main.webContents.session.setSpellCheckerEnabled(!!s.appearance.spell)
    this.menu()
    return taken
  }
  menu() {
    const notes = this.deps.history(), newer = this.deps.newer(), busy = this.deps.busy(), threads = this.deps.threads().filter((t) => !t.parentId && !t.archived && !t.temporary)
    const working = threads.filter((t) => busy.has(t.id)), recent = threads.filter((t) => !busy.has(t.id)).slice(0, 5)
    this.tray?.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open Zeroth', click: () => this.showMain() },
      { label: 'New thread', click: () => { this.showMain(); this.deps.newThread() } },
      { label: 'Quick chat', click: () => this.toggleQuick() },
      { type: 'separator' },
      ...working.map((t) => ({ label: `Working: ${t.title.slice(0, 50)}`, click: () => this.showMain(t.id) })),
      ...recent.map((t) => ({ label: t.title.slice(0, 60), click: () => this.showMain(t.id) })),
      ...(notes ? [{ label: notes.paused ? 'Go on with the computer history' : 'Pause the computer history', click: notes.toggle }] : []),
      { type: 'separator' },
      ...(newer ? [{ label: `Restart to use ${NAME} ${newer}`, click: () => this.deps.restart() }] : []),
      { label: 'Quit', click: () => this.deps.quit() },
    ]))
  }
}
