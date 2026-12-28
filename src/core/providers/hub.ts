import type { HubFile, OfferedModel, ProviderHost } from '../../extension-api'

const SITE = 'https://huggingface.co'
async function ask<T>(url: string, signal?: AbortSignal): Promise<T> {
  const limit = AbortSignal.timeout(20_000)
  const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, limit]) : limit }).catch((e: Error) => { if (signal?.aborted) throw e; throw new Error('huggingface.co cannot be reached.', { cause: e }) })
  if (!res.ok) throw new Error(`huggingface.co answered ${res.status}.`)
  return (await res.json()) as T
}
interface Repo { id: string; downloads?: number; gated?: unknown; gguf?: { context_length?: number; chat_template?: string } }

export const hub: ProviderHost['hub'] = {
  async find(words, signal) {
    const q = new URLSearchParams({ filter: 'gguf', limit: '40', sort: words ? 'downloads' : 'trendingScore', ...(words && { search: words }) })
    for (const x of ['downloads', 'gated', 'gguf']) q.append('expand[]', x)
    const list = await ask<Repo[]>(`${SITE}/api/models?${q}`, signal)
    // Without a template for conversations it is no model to talk to.
    return list.filter((r) => r.gguf?.chat_template && !r.gated).slice(0, 25).map((r) => ({ id: r.id, name: r.id.split('/')[1]!.replace(/-GGUF$/i, ''), note: r.id.split('/')[0], downloads: r.downloads, context: r.gguf!.context_length }))
  },
  async sizes(family, signal) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(family)) throw new Error('That is not the name of a model.')
    return sizesOf(family, await ask<Entry[]>(`${SITE}/api/models/${family}/tree/main?recursive=true`, signal))
  },
}

export interface Entry { path: string; size: number; lfs?: { oid?: string; size?: number } }
const QUANT = /(?:UD-)?(?:I?Q\d[A-Z0-9_]*|BF16|F16|F32|NVFP4|MXFP4)(?=[.-]|$)/i
/** Puts the parts of large models together, and adds the part that sees pictures. */
export function sizesOf(family: string, all: Entry[]): (OfferedModel & { files: HubFile[] })[] {
  const file = (e: Entry): HubFile => ({ path: e.path, url: `${SITE}/${family}/resolve/main/${e.path.split('/').map(encodeURIComponent).join('/')}`, bytes: e.lfs?.size ?? e.size, sha256: e.lfs?.oid })
  const base = (p: string) => p.split('/').pop()!, ggufs = all.filter((e) => /\.gguf$/i.test(e.path) && /^[^\\]+$/.test(e.path) && !e.path.split('/').includes('..'))
  const eyes = ggufs.filter((e) => /mmproj/i.test(base(e.path)))
  const eye = ['-F16', 'BF16', 'Q8', ''].map((k) => eyes.find((e) => base(e.path).toUpperCase().includes(k))).find(Boolean)
  const sets = new Map<string, Entry[]>()
  for (const e of ggufs) {
    // Helpers for guessing ahead and matrices for shrinking are no models of their own.
    if (/mmproj|imatrix|dflash|draft|(^|[-_.])mtp([-_.]|$)/i.test(base(e.path))) continue
    const key = e.path.replace(/-\d{5}-of-\d{5}\.gguf$/i, '').replace(/\.gguf$/i, '')
    sets.set(key, [...(sets.get(key) ?? []), e])
  }
  return [...sets].map(([key, parts]) => {
    const files = [...parts.toSorted((a, b) => a.path.localeCompare(b.path)), ...(eye ? [eye] : [])].map(file)
    return { id: `${family}:${key}`, name: QUANT.exec(base(key))?.[0] ?? base(key), bytes: files.reduce((n, f) => n + f.bytes, 0), vision: !!eye, files }
  }).sort((a, b) => a.bytes - b.bytes)
}
