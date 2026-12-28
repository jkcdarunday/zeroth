import path from 'node:path'

/** Windows on the user's desktop, and the mouse and keyboard. One implementation for each system. */
export interface Win { id: string; app: string; title: string; x: number; y: number; width: number; height: number; own: boolean; /** A window with a command line in it, whatever the program is called. */ terminal?: boolean }

/** A picture of all screens, which part of the desktop it shows, and where the main screen is. */
export interface Picture { png: Buffer; of: Box; main: Box }
export interface Box { x: number; y: number; width: number; height: number }

export interface Desktop {
  /** Lets the system ask the user, where it does so, before a window is brought to the front. */
  prepare?(): Promise<void>
  /** Has ctrl+alt+Escape call this from any program, where Electron cannot do that itself. */
  stopKey?(pressed: () => void): Promise<void>
  /** Where Electron cannot take one itself. */
  picture?(): Promise<Picture>
  /** The topmost last. */
  windows(): Promise<Win[]>
  activate(id: string): Promise<void>
  active(): Promise<string | undefined>
  move(x: number, y: number): Promise<void>
  /** True when Zeroth itself is under the mouse, such as a menu that is not in the list. */
  overOwn(): Promise<boolean>
  click(button: Button, times: number): Promise<void>
  /** From where the mouse is. */
  drag(x: number, y: number, button: Button): Promise<void>
  scroll(direction: Direction, steps: number): Promise<void>
  type(text: string): Promise<void>
  /** Such as Return or ctrl+s. */
  press(key: string): Promise<void>
  /** Programs behind others, where the system allows it: the user's mouse, keyboard and front window stay theirs. */
  behind?: Behind
}
export interface Behind {
  /** Whether this window can be used that way. */
  can(w: Win): boolean
  /** The window alone, even where others cover it. */
  picture(w: Win): Promise<Buffer>
  click(w: Win, x: number, y: number, button: Button, times: number): Promise<void>
  drag(w: Win, x: number, y: number, toX: number, toY: number): Promise<void>
  scroll(w: Win, x: number, y: number, direction: Direction, steps: number): Promise<void>
  type(w: Win, text: string): Promise<void>
  press(w: Win, key: string): Promise<void>
}
export type Button = 'left' | 'middle' | 'right'
export type Direction = 'up' | 'down' | 'left' | 'right'

/** The desktop, or why the agent cannot use it here. */
export async function openDesktop(data: string): Promise<Desktop | string> {
  if (process.platform === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland') {
    if (process.env.SWAYSOCK) return (await import('./desktopSway')).openSway()
    if (/\bKDE\b/.test(process.env.XDG_CURRENT_DESKTOP ?? '')) return (await import('./desktopKde')).openKde(path.join(data, 'desktop-access'))
    return 'On Wayland this works only in KDE Plasma and Sway for now. An X11 session works too.'
  }
  if (process.platform === 'linux') return (await import('./desktopX11')).openX11()
  if (process.platform === 'win32') return (await import('./desktopWindows')).openWindows().catch((e: Error) => `The desktop cannot be reached: ${e.message}`)
  if (process.platform === 'darwin') return (await import('./desktopMac')).openMac().catch((e: Error) => `The desktop cannot be reached: ${e.message}`)
  return 'This does not work on this system.'
}
