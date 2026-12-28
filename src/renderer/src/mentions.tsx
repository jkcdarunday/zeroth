import { Bot, FileText, Folder, Globe, MessageCircle, Plug, Sparkles, SquareTerminal } from 'lucide-react'
import type { ReactNode } from 'react'
import type { SkillInfo, TerminalInfo, TextFile, Thread, ThreadMeta } from '../../shared/types'
import { api, isRemote } from './api'
import { fileIcon } from './Files'
import { folderName } from './places'

/** What can be mentioned besides files. */
export interface Around { threads: ThreadMeta[]; terminals: TerminalInfo[]; pages: { id: number; title: string; url: string }[]; servers: string[] }
/** Either text that goes into the message, or something that goes along with it. */
export interface Offer { key: string; group: string; icon: ReactNode; label: string; note?: string; text?: string; along?(): Promise<TextFile> }

const plain = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]/g, '').replace(/[^\n]*\r(?!\n)/g, '').replace(/\r/g, '')
export const terminalText = async (id: string) => plain((await api.terminalReplay(id)).text).trimEnd().slice(-20_000)

export async function mentionsFor(query: string, thread: Thread, around: Around | undefined, skills: SkillInfo[]): Promise<Offer[]> {
  const q = query.toLowerCase(), fits = (...s: (string | undefined)[]) => s.some((x) => x?.toLowerCase().includes(q))
  const files = await api.findFiles(thread.id, query, true)
  const file = (f: string): Offer => (f.endsWith('/') ? { key: f, group: 'Files', icon: <Folder />, label: f, text: `@${f}` } : { key: f, group: 'Files', icon: fileIcon(f), label: folderName(f), note: f.slice(0, -folderName(f).length), text: `@${f}` })
  const few = query ? 5 : 3
  return [
    ...files.slice(0, query ? 8 : 5).map(file),
    ...skills.filter((s) => fits(s.name, s.description)).slice(0, few).map((s): Offer => ({ key: `skill ${s.name}`, group: 'Skills', icon: <Sparkles />, label: s.name, note: s.description, text: `$${s.name}` })),
    ...(around?.threads ?? []).filter((t) => t.id !== thread.id && !t.empty && !t.parentId && !t.temporary && fits(t.title)).slice(0, few).map((t): Offer => ({ key: t.id, group: 'Threads', icon: <MessageCircle />, label: t.title, note: folderName(t.project), along: async () => ({ name: `Thread: ${t.title}`, text: (await api.transcript(t.id, false)).slice(-80_000) }) })),
    ...(around?.terminals ?? []).filter((t) => fits(t.name, 'terminal')).slice(0, few).map((t): Offer => ({ key: t.id, group: 'Terminals', icon: t.agent ? <Bot /> : <SquareTerminal />, label: t.name, along: async () => ({ name: `Terminal: ${t.name}`, text: await terminalText(t.id) }) })),
    ...(isRemote ? [] : around?.pages ?? []).filter((p) => fits(p.title, p.url)).slice(0, few).map((p): Offer => ({ key: `page ${p.id}`, group: 'Pages', icon: <Globe />, label: p.title || p.url, note: p.title ? p.url : undefined, along: async () => ({ name: `Page: ${p.title || p.url}`, text: `${p.url}\n\n${await api.browserText(thread.id, p.id)}`.slice(0, 80_000) }) })),
    ...(around?.servers ?? []).filter((s) => fits(s)).slice(0, few).map((s): Offer => ({ key: `server ${s}`, group: 'MCP servers', icon: <Plug />, label: s, text: `@${s}` })),
  ]
}
export const skillOffers = (query: string, skills: SkillInfo[]): Offer[] => { const q = query.toLowerCase().replaceAll('_', '-'); return skills.filter((s) => s.name.toLowerCase().includes(q)).toSorted((a, b) => Number(b.name.startsWith(q)) - Number(a.name.startsWith(q))).slice(0, 12).map((s) => ({ key: s.name, group: 'Skills', icon: s.workflow ? <FileText /> : <Sparkles />, label: s.name, note: s.description, text: `$${s.name}` })) }
