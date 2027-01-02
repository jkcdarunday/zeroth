/** What the Android app, which shows this page, does for it. */
export const inApp = /ZerothApp\/\d/.test(navigator.userAgent)
interface Answer { name?: string; notify?: boolean }
/** A question to the app. It goes through `prompt`, which pages inside this one cannot use. */
function ask(what: object): Answer {
  if (!inApp) return {}
  try { return JSON.parse(window.prompt('zeroth-app', JSON.stringify(what)) ?? '{}') as Answer } catch { return {} }
}
export const phoneApp = {
  state: () => ask({ do: 'state' }),
  /** Keeps the connection while the app is closed, to say when something needs the user. */
  notify: (on: boolean) => ask({ do: 'notify', on }),
  /** Whether the app can save files, which the first ones could not. */
  saves: Number(/ZerothApp\/(\d+)/.exec(navigator.userAgent)?.[1]) >= 3,
  /** Fetches a file from the computer into the downloads of the phone. */
  save: (path: string, name: string) => void ask({ do: 'save', path, name }),
  computers: () => void ask({ do: 'computers' }),
  /** The bars of the phone take the colour of the page. */
  colour: () => { const c = getComputedStyle(document.documentElement); void ask({ do: 'colour', bar: c.getPropertyValue('--bg').trim(), light: document.documentElement.dataset.theme === 'light' }) },
}
declare global { interface Window { /** Called by the app. */ zerothApp?: { /** False when there is nothing left to go back from. */ back(): boolean; open(thread: string): void } } }

/** Something lies over the page: the Back button of the phone closes that first. */
export function closeTop(): boolean {
  const top = [...document.querySelectorAll('.menu-box, .overlay, .viewer, [role=dialog]')].at(-1)
  top?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  return !!top
}
/** Used from afar with fingers, on a phone or a tablet: the keyboard covers half of the screen and has no Shift with Enter. */
export const byTouch = () => !window.zeroth && window.matchMedia('(pointer: coarse)').matches
/** Room for the list beside the thread, as on a tablet or a phone on its side. In the styles it is the same width. */
export const ROOMY = '(min-width: 761px)'
/** Small enough, and used with fingers, for menus to come from below. */
export const onPhone = () => window.matchMedia('(max-width: 760px) and (pointer: coarse)').matches
