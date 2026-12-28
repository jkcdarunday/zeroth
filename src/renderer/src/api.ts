import type { Api, Bridge } from '../../shared/api'
import { editorBridge, inEditor } from './editorBridge'
import { note } from './undo'
import { webBridge } from './webBridge'

declare global { interface Window { zeroth?: Bridge } }

/** True on a phone, on another computer or in an editor, where only part of the calls is allowed. */
export const isRemote = !window.zeroth
export const bridge = window.zeroth ?? (inEditor ? editorBridge() : webBridge)

export const api = new Proxy({} as Api, {
  get: (_t, method: string) => async (...args: unknown[]) => {
    note(method as keyof Api, args)
    const r = await bridge.invoke(method as keyof Api, args)
    if (!r.ok) throw new Error(r.error)
    return r.value
  },
})
