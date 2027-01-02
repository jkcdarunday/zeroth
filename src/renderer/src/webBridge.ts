import type { Bridge } from '../../shared/api'
import type { EngineEvent } from '../../shared/types'
import { inApp, phoneApp } from './phoneApp'

/** The same page as the side panel of a browser, which reaches Zeroth on this computer by its address and a key of its own. */
export const inExtension = location.protocol === 'chrome-extension:'
const home = () => (inExtension ? localStorage.getItem('at') ?? '' : ''), key = (): Record<string, string> => (inExtension ? { authorization: `Bearer ${localStorage.getItem('key') ?? ''}` } : {})
/** Ends what waits on a connection that turned out to be dead, so that it can be asked again. */
let cut = new AbortController()
const post = (path: string, data: unknown) => fetch(home() + path, { method: 'POST', headers: { 'content-type': 'application/json', ...key() }, body: JSON.stringify(data), signal: cut.signal })
/** An EventSource cannot send a key, so the stream is read by hand. */
function streamed(fn: (e: EngineEvent) => void): () => void {
  const stop = new AbortController()
  void (async () => {
    for (let seen = false; !stop.signal.aborted; await new Promise((r) => setTimeout(r, 3000))) {
      try {
        const r = await fetch(`${home()}/events`, { headers: key(), signal: stop.signal })
        if (!r.ok) continue
        if (seen) fn({ type: 'resync' })
        seen = true
        const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader()
        for (let rest = ''; ;) {
          const { value, done } = await reader.read()
          if (done) break
          const parts = (rest + value).split('\n\n')
          rest = parts.pop()!
          for (const p of parts) if (p.startsWith('data: ')) fn(JSON.parse(p.slice(6)) as EngineEvent)
        }
      } catch {}
    }
  })()
  return () => stop.abort()
}
/** What the user sent here from the menu of a page. */
interface Shared { name: string; text: string; at: number }
declare const chrome: { storage: { session: { get(k: string): Promise<{ shared?: Shared }>; remove(k: string): Promise<void>; onChanged: { addListener(fn: () => void): void; removeListener(fn: () => void): void } } } }
export function onShared(fn: (s: Shared) => void): () => void {
  if (!inExtension) return () => {}
  const look = () => void chrome.storage.session.get('shared').then(({ shared }) => { if (shared) { void chrome.storage.session.remove('shared'); fn(shared) } })
  look()
  chrome.storage.session.onChanged.addListener(look)
  return () => chrome.storage.session.onChanged.removeListener(look)
}

/** Saved by the browser that shows this page. */
const saveHere = (name: string, base64: string) => saveBlob(name, new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]))
/** A file that waits at an address of the computer. */
async function fetchHere(path: string, name: string) {
  if (inApp) return phoneApp.save(path, name)
  for (let n = 0; ; n++) {
    try { const r = await fetch(home() + path, { headers: key() }); if (!r.ok) throw new Error(r.statusText); return saveBlob(name, await r.blob()) } catch (e) { if (n > 4) throw e; await pause(1000 * 2 ** n) }
  }
}
function saveBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob), a = document.createElement('a')
  a.href = url; a.download = name.replace(/[/\\:*?"<>|\0]/g, ' ').trim().slice(0, 100) || 'file'; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** What is no use late: where a finger is now. */
const PASSING = ['browserTouch', 'browserSeen']
/** What the user did, and wants to know about when it cannot go out yet. */
const DONE = ['send', 'createThread', 'resolveApproval', 'stop', 'editMessage', 'retry', 'keepFile', 'approvePlan', 'takeFile']
const pause = (ms: number) => new Promise<void>((ok) => { const go = () => { clearTimeout(timer); window.removeEventListener('computer-back', go); ok() }, timer = setTimeout(go, ms); window.addEventListener('computer-back', go) })
let held = 0
/** Asks until there is an answer or it takes too long. The computer knows the request again by `once`, and does it only once. */
async function insist(method: string, args: unknown[]): Promise<{ status: number; answer?: unknown }> {
  const once = crypto.getRandomValues(new Uint32Array(4)).join('-'), began = Date.now()
  let holding = false
  const hold = (on: boolean) => { if (on === holding || !DONE.includes(method)) return; holding = on; held += on ? 1 : -1; window.dispatchEvent(new CustomEvent('computer-owed', { detail: held })) }
  try {
    for (let n = 0; ; n++) {
      try { const r = await post('/api', { method, args, once }); return r.status === 401 ? { status: 401 } : { status: r.status, answer: await r.json() } } catch (e) {
        // The extension may be newer than the computer, which would not know it again.
        if (inExtension || PASSING.includes(method) || Date.now() - began > 120_000) throw e
        hold(true); await pause(Math.min(400 * 2 ** n, 5000))
      }
    }
  } finally { hold(false) }
}
/** Keys go one after the other, or those of a later moment could come first. */
let typed: Promise<unknown> = Promise.resolve()

const ask = async (method: string, args: unknown[]): Promise<{ ok: boolean; value?: unknown; error?: string }> => {
  try {
    if (method === 'saveAs' && !inApp) { saveHere(args[0] as string, args[1] as string); return { ok: true } }
    if ((method === 'saveAs' || method === 'takeFile') && inApp && !phoneApp.saves) return { ok: false, error: 'This needs the newest Zeroth app for Android.' }
    if (method === 'showPage' && inExtension) return { ok: false, error: 'This opens only in Zeroth itself.' }
    const r = await insist(method, args)
    if (r.status === 401) { window.dispatchEvent(new Event('unpaired')); return { ok: false, error: 'This device is not paired.' } }
    const answer = r.answer as { ok: boolean; value?: unknown; error?: string }
    // The app fetches the file from there, since a page cannot save one in it.
    if (method === 'saveAs' && answer.ok) phoneApp.save(String(answer.value), args[0] as string)
    if (method === 'takeFile' && answer.ok) await fetchHere(String(answer.value), (args[1] as string).split('/').pop()!)
    return answer
  } catch { return { ok: false, error: 'The computer cannot be reached right now.' } }
}

/** Used when this page is open in a browser on another device instead of in the app. */
export const webBridge: Bridge = {
  async invoke(method, args) {
    if (method === 'terminalWrite') { const before = typed, mine = before.then(() => ask(method, args)); typed = mine; return mine as never }
    return ask(method, args) as never
  },
  onEvent(fn) {
    if (inExtension) return streamed(fn)
    let source: EventSource | undefined, seen = false, timer: ReturnType<typeof setTimeout> | undefined, last = Date.now()
    let doubted = false
    const heard = () => { last = Date.now(); if (doubted) { doubted = false; window.dispatchEvent(new Event('computer-back')) } }
    const open = () => {
      last = Date.now()
      source = new EventSource('/events')
      source.onmessage = (m) => { heard(); fn(JSON.parse(m.data as string) as EngineEvent) }
      source.addEventListener('beat', heard)
      // What happened while the phone slept was not kept for it.
      source.onopen = () => { last = Date.now(); window.dispatchEvent(new Event('computer-back')); if (seen) fn({ type: 'resync' }); seen = true }
      source.onerror = () => { window.dispatchEvent(new Event('computer-gone')); if (source?.readyState === EventSource.CLOSED) { clearTimeout(timer); timer = setTimeout(open, 3000) } }
    }
    open()
    // Looked at again: now, not at the next try.
    const again = () => { clearTimeout(timer); source?.close(); open() }
    const look = () => { if (!document.hidden && source?.readyState !== EventSource.OPEN) again() }
    // Open, but silent for longer than the computer ever is: the network went away without a word.
    const listen = setInterval(() => {
      const quiet = Date.now() - last
      if (document.hidden || source?.readyState !== EventSource.OPEN || quiet < 11_000) return
      if (!doubted) { doubted = true; window.dispatchEvent(new Event('computer-gone')) }
      if (quiet < 20_000) return
      doubted = false; cut.abort(); cut = new AbortController(); again()
    }, 2000)
    document.addEventListener('visibilitychange', look); window.addEventListener('online', look)
    return () => { document.removeEventListener('visibilitychange', look); window.removeEventListener('online', look); clearInterval(listen); clearTimeout(timer); source?.close() }
  },
}

/** What a picture of a page says about itself: its number, and how far the page had come along with the finger. */
export interface Frame { n: number; done: { x: number; y: number }; /** Empty when it is still the picture from before. */ data: Blob }
/** The pages of a thread as pictures, pushed by the computer, for as long as somebody looks. */
export function watchPage(thread: string, as: () => string, width: number, fn: (f: Frame) => void): () => void {
  let stop = new AbortController(), ended = false
  const run = async () => {
    const mine = stop = new AbortController()
    while (!mine.signal.aborted) {
      try {
        const r = await fetch(`${home()}/page?${new URLSearchParams({ thread, as: as(), width: String(width) })}`, { headers: key(), signal: mine.signal })
        if (r.ok) {
          const reader = r.body!.getReader()
          let rest = new Uint8Array(0)
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            const all = new Uint8Array(rest.length + value.length); all.set(rest); all.set(value, rest.length); rest = all
            for (; rest.length >= 8;) {
              const v = new DataView(rest.buffer, rest.byteOffset), meta = v.getUint32(0), size = v.getUint32(4), end = 8 + meta + size
              if (rest.length < end) break
              fn({ ...(JSON.parse(new TextDecoder().decode(rest.subarray(8, 8 + meta))) as Omit<Frame, 'data'>), data: new Blob([rest.slice(8 + meta, end)], { type: 'image/jpeg' }) })
              rest = rest.slice(end)
            }
          }
        }
      } catch {}
      if (!mine.signal.aborted) await new Promise((r) => setTimeout(r, 1000))
    }
  }
  const look = () => { stop.abort(); if (!document.hidden && !ended) void run() }
  look(); document.addEventListener('visibilitychange', look)
  return () => { ended = true; stop.abort(); document.removeEventListener('visibilitychange', look) }
}

export const notifies = () => localStorage.getItem('notify') === 'on' && 'Notification' in window && Notification.permission === 'granted'
export async function switchNotifies(on: boolean): Promise<boolean> {
  if (on && (await Notification.requestPermission()) !== 'granted') throw new Error('The browser does not allow notifications for this page.')
  if (on) await navigator.serviceWorker.register('/worker.js')
  localStorage.setItem('notify', on ? 'on' : 'off')
  return on
}
/** While the page is open but not looked at. */
export async function notifyHere(title: string, body: string, threadId: string) {
  if (!notifies() || !document.hidden) return
  const r = await navigator.serviceWorker.getRegistration('/worker.js') ?? await navigator.serviceWorker.register('/worker.js')
  await r.showNotification(title, { body: body.slice(0, 200), tag: threadId, data: threadId })
}

/** Uses the code of a pairing link. Returns a sentence when it fails. */
export async function pairWith(code: string): Promise<string | undefined> {
  const r = await post('/pair', { code }).catch(() => undefined)
  if (r?.ok) { if (inExtension) localStorage.setItem('key', ((await r.json()) as { key: string }).key); return undefined }
  return r ? ((await r.json()) as { error: string }).error : 'The computer cannot be reached right now.'
}
