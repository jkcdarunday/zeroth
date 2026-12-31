// Runs in the pages of the built-in browser, before their own scripts and out of their sight. It hands nothing to them.
// Chromium tells Electron of a new page only once that has begun, so a zoom set from there comes too late for its first scripts.
import { ipcRenderer, webFrame } from 'electron'

const factor: unknown = ipcRenderer.sendSync('page-zoom', location.href)
if (typeof factor === 'number') webFrame.setZoomFactor(factor)
