import { execFile } from 'node:child_process'
import { readFile, readdir, readlink } from 'node:fs/promises'
import type { AskServer, Recognized } from '../extension-api'
import { ownPorts } from '../extension-api/programs'
import type { FoundServer, ProviderConfig } from '../shared/types'
import { listening, LOCAL_HOST } from './containerPorts'
import { peek } from './ssh'
import type { ProviderRegistry } from './providers/registry'

/** Asked even where the system does not tell what listens: Ollama, llama-server, LM Studio, vLLM, Jan, KoboldCpp, GPT4All. */
const USUAL = [11434, 8080, 1234, 8000, 1337, 5001, 4891]
/** These do not speak HTTP and may stumble over it: databases, caches, printers, screens. */
const DEAF = (p: number) => p < 1024 || [1433, 1521, 2049, 3306, 5432, 5672, 6379, 6380, 9042, 9100, 11211, 27017].includes(p) || (p >= 5900 && p < 5990) || (p >= 6000 && p < 6064)
/** Google's emulator for Android falls over when its own ports are asked: by its names in Linux, macOS (which shortens them to nine letters) and Windows. */
const FRAGILE = /^(qemu-sys|emulator|netsimd|adb(\.exe)?$)/i
const MOST = 150, WAIT_MS = 1500

const out = (program: string, args: string[]) => new Promise<string>((ok) => execFile(program, args, { timeout: 5000, windowsHide: true, maxBuffer: 5e6 }, (_, text) => ok(text ?? '')))
/** What listens on this computer, with the address to use. */
export async function openPorts(): Promise<Map<number, string>> {
  if (process.platform === 'linux') {
    const [table, fragile] = await Promise.all([Promise.all(['tcp', 'tcp6'].map((f) => readFile(`/proc/net/${f}`, 'utf8').catch(() => ''))), fragileSockets()])
    return listening(table.join('\n').split('\n').filter((l) => !fragile.has(l.trim().split(/\s+/)[9] ?? '')).join('\n'))
  }
  if (process.platform === 'darwin') return fromList(await out('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fcn']))
  const [four, six, programs] = await Promise.all([out('netstat', ['-ano', '-p', 'TCP']), out('netstat', ['-ano', '-p', 'TCPv6']), out('tasklist', ['/FO', 'CSV', '/NH'])])
  return fromList(four + six, fragileIds(programs))
}
/** Numbers of the sockets that such programs hold. */
async function fragileSockets(): Promise<Set<string>> {
  const all = new Set<string>()
  await Promise.all((await readdir('/proc').catch(() => [])).filter((d) => /^\d+$/.test(d)).map(async (pid) => {
    if (!FRAGILE.test((await readFile(`/proc/${pid}/comm`, 'utf8').catch(() => '')).trim())) return
    for (const fd of await readdir(`/proc/${pid}/fd`).catch(() => [])) { const m = /^socket:\[(\d+)\]$/.exec(await readlink(`/proc/${pid}/fd/${fd}`).catch(() => '')); if (m) all.add(m[1]!) }
  }))
  return all
}
/** From the list of tasklist. */
export const fragileIds = (text: string) => new Set([...text.matchAll(/^"([^"]+)","(\d+)"/gm)].filter((m) => FRAGILE.test(m[1]!)).map((m) => m[2]!))
/** From lsof (`n127.0.0.1:8080`, after a line `cname` for each program) or netstat, where the words are translated and only the empty other side tells. */
export function fromList(text: string, without = new Set<string>()): Map<number, string> {
  const all = new Map<number, string>()
  let fragile = false
  for (const l of text.split(/\r?\n/)) {
    if (/^c/.test(l)) fragile = FRAGILE.test(l.slice(1))
    if (fragile || without.has(/\s(\d+)\s*$/.exec(l)?.[1] ?? '')) continue
    const m = /^n(\*|[\d.]+|\[[\da-f:]+\]):(\d+)$/i.exec(l) ?? /^\s*TCP\s+([\d.]+|\[[\da-f:]+\]):(\d+)\s+(?:0\.0\.0\.0|\[::\]):0\s/i.exec(l)
    if (!m) continue
    const [, at, port] = m
    if (/^(\*|0\.0\.0\.0|127\.0\.0\.1|\[::\])$/.test(at!)) all.set(Number(port), '127.0.0.1')
    else if (at === '[::1]' && !all.has(Number(port))) all.set(Number(port), '::1')
  }
  return all
}

/** Only looks: no body, no keys, no redirects, and little time. */
function asker(base: string): AskServer {
  const asked = new Map<string, ReturnType<AskServer>>()
  return (path) => {
    const had = asked.get(path)
    if (had) return had
    const answer = (async () => {
      try {
        const res = await fetch(base + path, { redirect: 'manual', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(WAIT_MS) })
        const kind = res.headers.get('content-type') ?? ''
        if (/html|event-stream|image|video|audio/.test(kind) || Number(res.headers.get('content-length')) > 5e6) { await res.body?.cancel(); return { status: res.status, server: res.headers.get('server') ?? '' } }
        let json: unknown
        try { json = JSON.parse(await res.text()) } catch { /* not for us */ }
        return { status: res.status, server: res.headers.get('server') ?? '', json }
      } catch { return undefined }
    })()
    asked.set(path, answer)
    return answer
  }
}
const portOf = (p: ProviderConfig) => { try { const u = new URL(String(p.options.baseUrl)); return !p.via && p.options.run !== 'start' && LOCAL_HOST.test(u.hostname) ? Number(u.port) || (u.protocol === 'https:' ? 443 : 80) : undefined } catch { return undefined } }

/** What answers at an address, if a provider knows it. */
async function recognizeAt(registry: ProviderRegistry, address: string): Promise<FoundServer | undefined> {
  const ask = asker(address)
  const all = await Promise.all(registry.recognizers().map(async ({ id, name, recognize }) => { try { const r: Recognized | undefined = await recognize(address, ask); return r && { kind: id, address, name: r.name ?? name, models: r.models, needsKey: r.needsKey, sure: !r.general } } catch { return undefined } }))
  const best = all.find((x) => x?.sure) ?? all.find((x) => !!x)
  if (!best) return undefined
  const { sure: _, ...server } = best
  return server
}
/** The server at an address that somebody typed, on this computer or another one. */
export async function serverAt(registry: ProviderRegistry, typed: string): Promise<FoundServer> {
  let url: URL
  try { url = new URL(/^[a-z]+:\/\//i.test(typed.trim()) ? typed.trim() : `http://${typed.trim()}`) } catch { throw new Error('That is not an address.') }
  if (!/^https?:$/.test(url.protocol)) throw new Error('An address starts with http:// or https://.')
  const found = await recognizeAt(registry, url.origin + url.pathname.replace(/\/(v1\/?)?$/, ''))
  if (!found) throw new Error(`No model server answers at ${url.host}.`)
  return found
}

/** What answers on the usual ports of a computer reached over SSH, or at the address given for there. */
export async function serversOn(registry: ProviderRegistry, host: string, typed: string): Promise<FoundServer[]> {
  const text = typed.trim(), url = text ? new URL(/^[a-z]+:\/\//i.test(text) ? text : /^\d+$/.test(text) ? `http://127.0.0.1:${text}` : `http://${text}`) : undefined
  if (url && !LOCAL_HOST.test(url.hostname)) throw new Error(`Give the port on ${host}, such as 8080.`)
  const found = (await peek(host, url ? [Number(url.port) || 80] : USUAL, async (local, port) => { const f = await recognizeAt(registry, `http://127.0.0.1:${local}`); return f && { ...f, address: `http://127.0.0.1:${port}`, via: host } })).filter((x) => !!x)
  if (!found.length) throw new Error(url ? `No model server answers on port ${url.port || 80} of ${host}.` : `No model server answers on the usual ports of ${host}. Give its port.`)
  return found
}

/** Model servers on this computer that are not in the settings yet. `skip` are ports that lead somewhere else, such as into a container. */
export async function findServers(registry: ProviderRegistry, providers: ProviderConfig[], skip: Iterable<number> = [], open = openPorts): Promise<FoundServer[]> {
  const ports = await open().catch(() => new Map<number, string>()), seen = ports.size > 0
  if (!seen) for (const p of USUAL) ports.set(p, '127.0.0.1')
  const known = new Set([...providers.map(portOf), ...skip, ...ownPorts])
  const rank = (p: number) => (USUAL.includes(p) ? 0 : 1), list = [...ports].filter(([p]) => !DEAF(p) && !known.has(p)).sort(([a], [b]) => rank(a) - rank(b) || a - b).slice(0, MOST)
  const found = await Promise.all(list.map(([port, at]) => recognizeAt(registry, `http://${at === '::1' ? '[::1]' : at}:${port}`)))
  return found.filter((x) => !!x)
}
