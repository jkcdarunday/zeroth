import type { Api, Bridge } from '../../shared/api'
import type { EngineEvent } from '../../shared/types'

declare global { interface Window { acquireVsCodeApi?: () => { postMessage(m: unknown): void } } }
export const inEditor = typeof window !== 'undefined' && !!window.acquireVsCodeApi

type Reply = Awaited<ReturnType<Bridge['invoke']>>
/** Used when this page is the side bar of an editor. The extension passes everything on to the app. */
export function editorBridge(): Bridge {
  const editor = window.acquireVsCodeApi!()
  const open = new Map<number, (r: Reply) => void>(), listeners = new Set<(e: EngineEvent) => void>()
  let next = 1
  window.addEventListener('message', ({ data }: MessageEvent<{ id?: number; reply?: Reply; event?: EngineEvent; connected?: boolean }>) => {
    if (data.reply) { open.get(data.id!)?.(data.reply); open.delete(data.id!) }
    else if (data.event) for (const fn of listeners) fn(data.event)
    else if (data.connected !== undefined) document.documentElement.toggleAttribute('data-offline', !data.connected)
  })
  return {
    invoke: (method: keyof Api, args: unknown[]) => new Promise((ok) => { const id = next++; open.set(id, ok); editor.postMessage({ id, method, args }) }),
    onEvent: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
  }
}
