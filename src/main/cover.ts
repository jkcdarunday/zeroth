import { type BrowserWindow, type NativeImage, type Rectangle, WebContentsView } from 'electron'

const AWAY = 30_000
/** A page that hangs must not stay hidden. */
const LONGEST = 4000
const covers = new WeakMap<BrowserWindow, Cover>()

/** A picture over a page, as long as what is behind it should not be seen. Only a page can lie over a page, so it is one; an ImageView would be under it. */
export class Cover {
  private view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, focusOnNavigation: false } })
  private ready: Promise<unknown>
  /** Counts what it was used for, so that only the last one ends it. */
  private turn = 0
  private under?: WebContentsView
  private constructor(private window: BrowserWindow) {
    this.view.setBackgroundColor('#00000000')
    this.view.setBounds({ x: AWAY, y: 0, width: 10, height: 10 })
    window.contentView.addChildView(this.view)
    // It is there for a moment and nobody knows of it, so what is done to it is meant for the page.
    const own = this.view.webContents, page = () => { const c = this.under?.webContents; return c && !c.isDestroyed() ? c : undefined }
    own.on('focus', () => page()?.focus())
    own.on('before-mouse-event', (e, mouse) => { const c = page(); if (!c) return; e.preventDefault(); if (mouse.type === 'mouseDown') c.focus(); c.sendInputEvent(mouse) })
    this.ready = this.view.webContents.loadURL('data:text/html,<style>*{margin:0;overflow:hidden}img{display:block;width:100vw;height:100vh}</style><img>')
    window.once('closed', () => { if (!this.view.webContents.isDestroyed()) this.view.webContents.close() })
  }
  static of(window: BrowserWindow): Cover { let c = covers.get(window); if (!c) covers.set(window, (c = new Cover(window))); return c }

  /** Lies over `page` once the picture is drawn. Returns what takes it away. */
  async over(page: WebContentsView, picture: NativeImage): Promise<() => void> {
    const turn = ++this.turn, { view, window } = this, at: Rectangle = page.getBounds()
    await this.ready
    // Drawn out of sight first, in the size it will have.
    view.setBounds({ ...at, x: AWAY })
    await view.webContents.executeJavaScript(`new Promise((r) => { const i = document.querySelector('img'), done = () => i.decode().catch(() => {}).then(() => requestAnimationFrame(() => requestAnimationFrame(() => r(1)))); i.src = ${JSON.stringify(picture.toDataURL())}; done(); setTimeout(() => r(0), 300) })`)
    const now = page.getBounds(), views = window.isDestroyed() ? [] : window.contentView.children
    if (turn !== this.turn || !views.includes(page) || now.x !== at.x || now.y !== at.y || now.width !== at.width || now.height !== at.height) return () => {}
    // Right above it, and below the menus of the browser.
    window.contentView.removeChildView(view)
    window.contentView.addChildView(view, window.contentView.children.indexOf(page) + 1)
    this.under = page; view.setBounds(at)
    setTimeout(() => { if (turn === this.turn) this.end() }, LONGEST)
    return () => { if (turn === this.turn) this.end() }
  }
  end() { this.turn++; this.under = undefined; if (!this.window.isDestroyed()) this.view.setBounds({ x: AWAY, y: 0, width: 10, height: 10 }) }
}
