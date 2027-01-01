import { onMac } from './i18n/words'

/** Name, usual keys (several, with spaces between), what else to know, group. */
const C = 'Threads', N = 'Getting around', V = 'Voice', P = 'Side panel', K = 'Coding', O = 'Other'
export const GROUPS = [C, V, N, P, K, O] as const
export const SHORTCUTS = {
  new: ['New thread', 'Ctrl+N Ctrl+Shift+O', '', C], chat: ['New chat without a project', 'Ctrl+Alt+O', '', C], side: ['New side chat', 'Ctrl+Alt+S', 'It does not interrupt the thread', C],
  web: ['New web-only chat', '', 'It has the web, and nothing of this computer', C],
  temporary: ['New private chat', 'Ctrl+Shift+N', 'It is not saved, and has no tools unless you allow the web', C],
  attach: ['Attach files', 'Ctrl+U', '', C], mention: ['Mention a file', '', '', C], searchSent: ['Search what you sent before', '', 'Ctrl+R in the message box', C], background: ['Send, and start another thread', '', 'Ctrl+Shift+Enter in the message box', C],
  clearBox: ['Empty the message box', '', '', C],
  stop: ['Stop the agent', 'Ctrl+.', '', C], approve: ['Allow the request once', 'Ctrl+Shift+Y', '', C], deny: ['Deny the request', 'Ctrl+Shift+X', '', C],
  planMode: ['Plan first, or not', '', 'Nothing changes until you agree', C], otherWay: ['Send the other way while the agent works', '', 'Waits instead of being read at once, or the reverse. Alt+Enter in the message box', C],
  model: ['Choose the model', 'Ctrl+Alt+M', '', C], effort: ['Choose how much it thinks', 'Ctrl+Alt+E', '', C], moreEffort: ['Think more', '', '', C], lessEffort: ['Think less', '', '', C], nextEffort: ['Next amount of thinking', '', 'From the most back to the least', C], permissions: ['Choose the permissions', '', '', C],
  rename: ['Rename this thread', 'Ctrl+Alt+R', '', C], pin: ['Pin or unpin this thread', 'Ctrl+Alt+P', '', C], archive: ['Archive this thread', 'Ctrl+Shift+A', '', C], unread: ['Mark this thread as unread', 'Ctrl+Shift+U', '', C], allRead: ['Mark all threads as read', 'Shift+Escape', '', C],
  remove: ['Delete this thread', '', 'Asks first', C], copyAll: ['Copy this thread as Markdown', '', '', C],
  fork: ['Fork this thread', '', 'Goes on from here in a second one', C],
  copyThread: ['Copy the last answer', 'Ctrl+Alt+C', '', C], copyCode: ['Copy the last block of code', 'Ctrl+Shift+;', '', C], copyLink: ['Copy a link to this thread', 'Ctrl+Alt+L', '', C],
  find: ['Find in this thread', 'Ctrl+F', '', C], findNext: ['Find the next one', 'Ctrl+G', '', C], findPrevious: ['Find the previous one', 'Alt+Shift+G', '', C],
  dictate: ['Speak a message', 'Ctrl+Shift+D', 'Again to finish', V], talk: ['Start a spoken conversation', '', '', V],
  palette: ['Command palette', 'Ctrl+K Ctrl+Shift+P', '', N], search: ['Search all threads', 'Ctrl+Alt+F', '', N], findText: ['Search the text of the files', '', '', N], sidebar: ['Show or hide the sidebar', 'Ctrl+B Ctrl+Shift+S', '', N], attention: ['Next thread that needs me', 'Ctrl+Alt+A', '', N], activity: ['Activity: what needs you, first', '', '', N],
  back: ['Back', 'Ctrl+[ Alt+ArrowLeft', '', N], forward: ['Forward', 'Ctrl+] Alt+ArrowRight', '', N], previous: ['Previous thread', 'Alt+ArrowUp Ctrl+Alt+[', '', N], next: ['Next thread', 'Alt+ArrowDown Ctrl+Alt+]', '', N],
  nextTab: ['Next tab', 'Ctrl+Tab Ctrl+PageDown Ctrl+Shift+]', '', N], previousTab: ['Previous tab', 'Ctrl+Shift+Tab Ctrl+PageUp Ctrl+Shift+[', '', N], closeTab: ['Close the tab', 'Ctrl+W Ctrl+F4', 'In the side panel the one there', N], closeOthers: ['Close the other tabs', 'Ctrl+Alt+W', '', N], reopen: ['Reopen the closed tab', 'Ctrl+Shift+T', '', N],
  undo: ['Undo the last action', 'Ctrl+Z', 'Archiving, renaming, pinning and changes to projects', N], redo: ['Do it again', 'Ctrl+Shift+Z Ctrl+Y', '', N],
  fullscreen: ['Full screen', 'F11', '', N], quit: ['Quit Zeroth', 'Ctrl+Q', '', N], help: ['Help', 'F1', '', N], library: ['Library of everything made', '', '', N],
  box: ['Go to the message box', 'Alt+L', '', N], window: ['Show this thread in its own window', 'Ctrl+Alt+N', '', N],
  thread1: ['Go to thread 1', 'Alt+1', '', N], thread2: ['Go to thread 2', 'Alt+2', '', N], thread3: ['Go to thread 3', 'Alt+3', '', N], thread4: ['Go to thread 4', 'Alt+4', '', N], thread5: ['Go to thread 5', 'Alt+5', '', N],
  thread6: ['Go to thread 6', 'Alt+6', '', N], thread7: ['Go to thread 7', 'Alt+7', '', N], thread8: ['Go to thread 8', 'Alt+8', '', N], thread9: ['Go to thread 9', 'Alt+9', '', N],
  panel: ['Show or hide the side panel', 'Ctrl+Alt+B', '', P], newPane: ['New tab in the side panel', 'Ctrl+T', '', P], reopenPane: ['Reopen the last tab closed there', '', '', P],
  browser: ['Browser', 'Ctrl+1', '', P], changes: ['Changes', 'Ctrl+2 Ctrl+Shift+G', '', P], files: ['Files', 'Ctrl+3 Ctrl+P', '', P], terminal: ['Terminal', 'Ctrl+4 Ctrl+` Ctrl+J', '', P], plan: ['Plan', 'Ctrl+5', '', P], overview: ['Summary of this thread', 'Ctrl+6', '', P], wide: ['Make the side panel wide', 'Ctrl+Shift+F', '', P], layout: ['Next layout', 'Ctrl+Shift+B', 'The thread alone, with the panel, the panel alone', P], toPane: ['Go to the side panel', '', 'The keys for tabs then belong to it', P],
  copyFolder: ['Copy the folder of this thread', 'Ctrl+Shift+C', '', K], pulls: ['Pull requests', '', '', K], handOff: ['Move between the project and a separate copy', '', '', K],
  newPull: ['Create a pull request', '', '', K],
  action: ['Run the first action of the project', 'Ctrl+Alt+1', '', K], action2: ['Run the second action', 'Ctrl+Alt+2', '', K], action3: ['Run the third action', 'Ctrl+Alt+3', '', K], action4: ['Run the fourth action', 'Ctrl+Alt+4', '', K], action5: ['Run the fifth action', 'Ctrl+Alt+5', '', K], action6: ['Run the sixth action', 'Ctrl+Alt+6', '', K],
  action7: ['Run the seventh action', 'Ctrl+Alt+7', '', K], action8: ['Run the eighth action', 'Ctrl+Alt+8', '', K], action9: ['Run the ninth action', 'Ctrl+Alt+9', '', K],
  folder: ['Open a folder', 'Ctrl+O', '', O], project: ['Choose the project', '', 'For a thread that has not begun', O], environment: ['Settings of the project', '', '', O], scheduled: ['Scheduled tasks', '', '', O], quick: ['Quick chat', '', 'A shortcut for all programs is set with the companion', O], settings: ['Settings', 'Ctrl+,', '', O], keys: ['Shortcuts', 'Ctrl+/', '', O], skills: ['Skills', '', '', O], servers: ['MCP servers', '', '', O], importing: ['Import from other agents', '', '', O],
  larger: ['Larger text', 'Ctrl+= Ctrl++ Ctrl+Shift+=', '', O], smaller: ['Smaller text', 'Ctrl+-', '', O], sameSize: ['Original text size', 'Ctrl+0', '', O],
} as const satisfies Record<string, readonly [string, string, string, (typeof GROUPS)[number]]>
export type ShortcutId = keyof typeof SHORTCUTS
const IDS = Object.keys(SHORTCUTS) as ShortcutId[]
/** What also works in the settings and on the welcome page. The rest would act on what is hidden behind them. */
export const ANYWHERE: ShortcutId[] = ['larger', 'smaller', 'sameSize', 'fullscreen', 'quit']

/** All keys of an action; the user's own replace the usual ones as a whole. */
export const combosOf = (id: ShortcutId, own: Record<string, string>): string[] => (own[id] ?? SHORTCUTS[id][1]).split(' ').filter(Boolean)
/** The first of them, for tooltips and menus. */
export const keysOf = (id: ShortcutId, own: Record<string, string>) => combosOf(id, own)[0] ?? ''
/** With Shift held, the key reports what is above it, which depends on the keyboard. */
const PLAIN: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backquote: '`', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backslash: '\\' }
/** Undefined while only modifiers are down, or for keys that belong to typing. */
export function comboOf(e: { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): string | undefined {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'Dead'].includes(e.key)) return
  const f = /^F\d+$/.test(e.key)
  // On a Mac the Ctrl key moves around in texts, and Cmd is for programs.
  const main = onMac ? e.metaKey || (e.ctrlKey && e.key === 'Tab') : e.ctrlKey || e.metaKey
  if (!main && !e.altKey && !f && !(e.shiftKey && e.key === 'Escape')) return
  const key = e.shiftKey && e.code && !/^\p{L}$/u.test(e.key) ? PLAIN[e.code] ?? /^Digit(\d)$/.exec(e.code)?.[1] ?? e.key : e.key
  return [main && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key.length === 1 ? key.toUpperCase() : key].filter(Boolean).join('+')
}
export const actionFor = (combo: string, own: Record<string, string>) => IDS.find((id) => combosOf(id, own).includes(combo))
/** The first keys that would start two actions. */
export function clash(own: Record<string, string>): { keys: string; names: string[] } | undefined {
  const by = new Map<string, ShortcutId[]>()
  for (const id of IDS) for (const k of combosOf(id, own)) by.set(k, [...(by.get(k) ?? []), id])
  for (const [keys, ids] of by) if (ids.length > 1) return { keys, names: ids.map((id) => SHORTCUTS[id][0]) }
}
