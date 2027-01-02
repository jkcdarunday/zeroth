import { AppWindow, Blocks, Bot, FileText, Folder, Globe, MessageCircle, MousePointer2, Plug, Search, Smartphone, Sparkles, SquareTerminal } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Settings, SkillInfo, TerminalInfo, TextFile, Thread, ThreadMeta } from '../../shared/types'
import { api, isRemote } from './api'
import { fileIcon } from './Files'
import { folderName } from './places'

/** What can be mentioned besides files. */
export interface Around { threads: ThreadMeta[]; terminals: TerminalInfo[]; pages: { id: number; title: string; url: string }[]; servers: string[]; settings: Settings; /** Leads to where a tool is set up. */ onSetUp(tool: 'browser' | 'android' | 'computer' | 'configuration', panel?: boolean): void }
/** Either text that goes into the message, or something that goes along with it. */
export interface Offer { key: string; group: string; icon: ReactNode; label: string; note?: string; text?: string; along?(): Promise<TextFile>; /** Done instead of writing something. */ run?(): void }

const plain = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]/g, '').replace(/[^\n]*\r(?!\n)/g, '').replace(/\r/g, '')
export const terminalText = async (id: string) => plain((await api.terminalReplay(id)).text).trimEnd().slice(-20_000)

/** What the agent can use, for a message that should say with what. core/tools/named.ts tells the model. */
async function toolsFor(q: string, { settings: s, servers, onSetUp }: Around): Promise<Offer[]> {
  const list = ([
    ['browser', ['browser'], <AppWindow />, 'The browser in Zeroth'], ['phone', ['phone', 'android'], <Smartphone />, 'The Android phone in Zeroth'],
    ['computer', ['computer', 'desktop'], <MousePointer2 />, 'Programs on your desktop'], ['search', ['search', 'web'], <Search />, 'Search the web'],
  ] as const).filter(([name, names]) => names.some((n) => n.startsWith(q)) && !servers.some((x) => x.toLowerCase() === name))
  const phone = list.some(([n]) => n === 'phone') && !isRemote ? await api.androidState().catch(() => undefined) : undefined
  return list.flatMap(([name, , icon, about]): Offer[] => {
    const ready = { browser: s.browser.agent, phone: !!s.android.on && (isRemote || !!phone?.ready && !phone.problem), computer: s.computerUse, search: s.searchHere || !!s.searchUrl || s.browser.agent }[name]
    if (!ready && isRemote) return []
    const offer = { key: `tool ${name}`, group: 'Tools', icon, label: name }
    if (ready) return [{ ...offer, note: about, text: `@${name}` }]
    const off = name !== 'phone' || s.android.on === false
    return [{ ...offer, note: `${about}. ${off ? 'Turned off, opens the settings' : 'Not set up yet, opens the phone'}`, run: () => onSetUp(name === 'phone' ? 'android' : name === 'search' ? 'configuration' : name, !off) }]
  })
}

export async function mentionsFor(query: string, thread: Thread, around: Around | undefined, skills: SkillInfo[]): Promise<Offer[]> {
  const q = query.toLowerCase(), fits = (...s: (string | undefined)[]) => s.some((x) => x?.toLowerCase().includes(q))
  const [files, tools, plugins] = await Promise.all([api.findFiles(thread.id, query, true), around ? toolsFor(q, around) : [], around && !isRemote && !thread.webOnly && around.settings.pluginsOn ? api.listPlugins().catch(() => []) : []])
  const file = (f: string): Offer => (f.endsWith('/') ? { key: f, group: 'Files', icon: <Folder />, label: f, text: `@${f}` } : { key: f, group: 'Files', icon: fileIcon(f), label: folderName(f), note: f.slice(0, -folderName(f).length), text: `@${f}` })
  const few = query ? 5 : 3
  // Of these the agent gets the end and can ask the rest; others come along whole.
  const near = (t: ThreadMeta) => t.project === thread.project && !t.webOnly && !thread.webOnly && !!around?.settings.threadMessages
  return [
    ...tools,
    ...files.slice(0, query ? 8 : 5).map(file),
    ...skills.filter((s) => fits(s.name, s.description)).slice(0, few).map((s): Offer => ({ key: `skill ${s.name}`, group: 'Skills', icon: <Sparkles />, label: s.name, note: s.description, text: `$${s.name}` })),
    ...plugins.filter((p) => p.enabled && fits(p.name, p.about)).slice(0, few).map((p): Offer => ({ key: `plugin ${p.id}`, group: 'Plugins', icon: <Blocks />, label: p.name, note: p.about, along: async () => ({ name: `Plugin: ${p.name}`, text: `The user wants the plugin "${p.name}" used for this.${p.skills.length ? ` Its skills: ${p.skills.join(', ')}.` : ''}${p.agents.length ? ` Its subagents: ${p.agents.join(', ')}.` : ''}${p.contents?.servers.length ? ` Its MCP servers: ${p.contents.servers.join('; ')}.` : ''}` }) })),
    ...(around?.threads ?? []).filter((t) => t.id !== thread.id && !t.empty && !t.parentId && !t.temporary && fits(t.title)).slice(0, few).map((t): Offer => ({ key: t.id, group: 'Threads', icon: <MessageCircle />, label: t.title, note: near(t) ? 'The agent can ask it' : folderName(t.project), along: async () => ({ name: `Thread: ${t.title}`, text: (await api.transcript(t.id, false)).slice(-80_000), ...(near(t) && { thread: t.id }) }) })),
    ...(around?.terminals ?? []).filter((t) => fits(t.name, 'terminal')).slice(0, few).map((t): Offer => ({ key: t.id, group: 'Terminals', icon: t.agent ? <Bot /> : <SquareTerminal />, label: t.name, along: async () => ({ name: `Terminal: ${t.name}`, text: await terminalText(t.id) }) })),
    ...(isRemote ? [] : around?.pages ?? []).filter((p) => fits(p.title, p.url)).slice(0, few).map((p): Offer => ({ key: `page ${p.id}`, group: 'Pages', icon: <Globe />, label: p.title || p.url, note: p.title ? p.url : undefined, along: async () => ({ name: `Page: ${p.title || p.url}`, text: `${p.url}\n\n${await api.browserText(thread.id, p.id)}`.slice(0, 80_000) }) })),
    ...(around?.servers ?? []).filter((s) => fits(s)).slice(0, few).map((s): Offer => ({ key: `server ${s}`, group: 'MCP servers', icon: <Plug />, label: s, text: `@${s}` })),
  ]
}
export const skillOffers = (query: string, skills: SkillInfo[]): Offer[] => { const q = query.toLowerCase().replaceAll('_', '-'); return skills.filter((s) => s.name.toLowerCase().includes(q)).toSorted((a, b) => Number(b.name.startsWith(q)) - Number(a.name.startsWith(q))).slice(0, 12).map((s) => ({ key: s.name, group: 'Skills', icon: s.workflow ? <FileText /> : <Sparkles />, label: s.name, note: s.description, text: `$${s.name}` })) }
