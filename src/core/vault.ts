import type { McpServer, ProviderConfig, Settings } from '../shared/types'

/** Encrypts with a key that the system keeps, where there is such a place. */
export interface Vault { seal(text: string): string; open(sealed: string): string }

const MARK = 'sealed:', SECRET = /key|token|secret|passw|authorization|cookie/i
const each = <T extends Record<string, unknown> | undefined>(o: T, f: (v: string) => string | undefined, all = false): T =>
  o && Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' && v && (all || SECRET.test(k)) ? f(v) : v])) as T

function walk(s: Settings, f: (v: string) => string | undefined): Settings {
  return {
    ...s,
    providers: s.providers?.map((p): ProviderConfig => ({ ...p, options: each(p.options, f), ...(p.request && { request: { ...p.request, headers: each(p.request.headers, f, true) as Record<string, string> } }) })),
    channels: s.channels?.map((c) => ({ ...c, options: each(c.options, f) as Record<string, string> })),
    mcpServers: s.mcpServers?.map((m) => ({ ...m, ...('env' in m && m.env ? { env: each(m.env as Record<string, string>, f, true) } : {}), ...('headers' in m && m.headers ? { headers: each(m.headers as Record<string, string>, f, true) } : {}) }) as McpServer),
  }
}
export const sealed = (s: Settings, vault?: Vault) => (vault ? walk(s, (v) => (v.startsWith(MARK) ? v : MARK + vault.seal(v))) : s)
/** What cannot be opened, with another keyring for example, is missing rather than wrong. */
export const unsealed = (s: Settings, vault?: Vault) => walk(s, (v) => { if (!v.startsWith(MARK)) return v; try { return vault?.open(v.slice(MARK.length)) } catch { return undefined } })
