import path from 'node:path'
import type { DeepLink } from '../shared/types'

/** Links can come from any web page, so they only open or fill in something; nothing is ever started. */
export function parseLink(raw: string): DeepLink | undefined {
  if (!/^zeroth:\/\//i.test(raw) || !URL.canParse(raw)) return
  const url = new URL(raw)
  const id = decodeURIComponent(url.pathname.slice(1))
  if (url.hostname === 'thread' && /^[\w-]{8,64}$/.test(id)) return { type: 'thread', id }
  if (url.hostname === 'settings' && /^[\w-]{0,40}$/.test(id)) return { type: 'settings', page: id || undefined }
  if (['skills', 'plugins', 'mcp', 'hooks'].includes(url.hostname)) return { type: 'settings', page: url.hostname }
  if (url.hostname === 'scheduled' || url.hostname === 'pulls' || url.hostname === 'help') return { type: 'place', place: url.hostname }
  if (url.hostname === 'ssh' && /^[\w][\w.@-]{0,200}$/.test(id)) return { type: 'connect', host: id }
  if (url.hostname !== 'new') return
  const project = url.searchParams.get('project') ?? undefined
  return { type: 'new', project: project && path.isAbsolute(project) ? project : undefined, prompt: url.searchParams.get('prompt')?.slice(0, 20_000) || undefined }
}
