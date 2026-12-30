import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Bridge } from '../shared/api'

const bridge: Bridge = {
  invoke: (method, args) => ipcRenderer.invoke('api', method, args),
  pathOf: (file) => webUtils.getPathForFile(file),
  onEvent(fn) {
    const listener = (_: unknown, e: Parameters<typeof fn>[0]) => fn(e)
    ipcRenderer.on('event', listener)
    return () => ipcRenderer.off('event', listener)
  },
  onFrame(fn) {
    // Pictures that are not compressed are large, so the next one waits until this one is drawn.
    const listener = (_: unknown, f: Parameters<typeof fn>[0]) => { try { fn(f) } finally { if (f.raw) ipcRenderer.send('android-shown') } }
    ipcRenderer.on('android', listener)
    return () => ipcRenderer.off('android', listener)
  },
}
if (process.isMainFrame) contextBridge.exposeInMainWorld('zeroth', bridge)
// Pages that the agent or an MCP server wrote. Their policy closes the network, except for WebRTC, so that goes before they run.
else contextBridge.executeInMainWorld({ func: () => { for (const k of Object.getOwnPropertyNames(globalThis)) if (/^(webkit)?RTC/.test(k)) delete (globalThis as Record<string, unknown>)[k] } })
