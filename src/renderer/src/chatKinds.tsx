import { Globe, HatGlasses, MessageCircle, MessageCircleOff } from 'lucide-react'
import type { NewThreadOptions } from '../../shared/api'
import type { ModelRef, Settings, Thread, ThreadMeta } from '../../shared/types'
import type { MenuItem } from './Menu'

/** Chats without a project, and what each kind may reach. It holds from the first message to the last. */
type Limits = Pick<ThreadMeta, 'temporary' | 'webOnly' | 'noTools'>
export const WEB_ONLY = 'It searches and reads the web in a browser without your sign-ins. It has no commands, none of your files, and does not reach this computer or its network.'
export const NO_TOOLS = 'The model only talks. It has no web, no files and no commands.'
export const PRIVATE = 'Nothing of it is written to disk, and it is gone when Zeroth closes. Memories are off.'

export const limitOf = (t: Limits) => t.noTools ? { label: 'No tools', title: NO_TOOLS, icon: <MessageCircleOff /> } : { label: 'Web only', title: WEB_ONLY, icon: <Globe /> }
export const chatIcon = (t: Limits) => t.temporary ? <HatGlasses className="tiny" /> : t.noTools ? <MessageCircleOff className="tiny" /> : t.webOnly && <Globe className="tiny" />

/** For the menu that begins a chat. */
export const newChats = (start: (o?: NewThreadOptions) => void): MenuItem[] => [
  { label: 'New chat', note: 'With commands and files', icon: <MessageCircle />, run: () => start() },
  { label: 'Private chat', note: 'Not saved, and no tools unless you allow the web', icon: <HatGlasses />, run: () => start({ temporary: true }) },
  { label: 'Web only', note: 'Nothing of this computer', icon: <Globe />, run: () => start({ webOnly: true }) },
]
/** For the message box of a chat that has not begun. */
export const limitChoices = (t: Limits, start: (o: NewThreadOptions) => void): MenuItem[] => {
  const temporary = t.temporary
  return [
    { label: 'No tools', note: 'The model only talks', icon: <MessageCircleOff />, on: !!t.noTools, run: () => { if (!t.noTools) start({ temporary, noTools: true }) } },
    { label: 'Web only', note: 'The web, and nothing of this computer', icon: <Globe />, on: !!t.webOnly && !t.noTools, run: () => { if (!t.webOnly || t.noTools) start({ temporary, webOnly: true }) } },
  ]
}

const HERE = /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)(:|\/|$)/i
/** Who else gets what is written, or nothing when the model runs on this computer. */
function readBy(model: ModelRef | undefined, settings: Settings): string | undefined {
  const p = settings.providers.find((x) => x.id === model?.providerId)
  if (!p) return undefined
  if (p.via) return p.via
  if (p.kind === 'qvac' || p.options.run === 'start') return undefined
  // Ollama passes these on to its own servers.
  if (/[:-]cloud$/.test(model!.model)) return `${p.name} (cloud)`
  const at = String(p.options.baseUrl ?? '')
  return HERE.test(at) ? undefined : URL.canParse(at) ? new URL(at).host : p.name
}
/** Stands over the message box of a private chat that has not begun. */
export function PrivateNote({ thread, settings }: { thread: Thread; settings: Settings }) {
  const other = readBy(thread.model, settings)
  return <p className="private-note">{PRIVATE}{!thread.noTools && <> Files it writes go with it, and websites still see its visits.</>}{other && <> The model does not run on this computer: <strong translate="no">{other}</strong> gets what you write.</>}</p>
}
