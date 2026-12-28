import { execFile } from 'node:child_process'
import { readFile, readdir, statfs } from 'node:fs/promises'
import { freemem, totalmem } from 'node:os'
import type { MemoryInfo } from '../shared/models'

const run = (file: string, args: string[]) => new Promise<string>((done) => execFile(file, args, { timeout: 8000, windowsHide: true, maxBuffer: 4e6 }, (e, out) => done(e ? '' : out)))
const number = (f: string) => readFile(f, 'utf8').then(Number, () => 0)

async function nvidia(): Promise<MemoryInfo['graphics']> {
  const out = await run('nvidia-smi', ['--query-gpu=name,memory.total,memory.free', '--format=csv,noheader,nounits'])
  return out.split('\n').map((l) => l.split(',').map((x) => x.trim())).filter((p) => Number(p[1]) > 0).map(([name, total, free]) => ({ name: name!, total: Number(total) * 1048576, free: Number(free) * 1048576 }))
}
async function amdLinux(): Promise<MemoryInfo['graphics']> {
  // In a container the card may be listed without being there to use.
  if (!(await readdir('/dev/dri').catch(() => [])).some((f) => f.startsWith('render'))) return []
  const cards = (await readdir('/sys/class/drm').catch(() => [])).filter((f) => /^card\d+$/.test(f))
  return (await Promise.all(cards.map(async (c) => {
    const at = `/sys/class/drm/${c}/device`, total = await number(`${at}/mem_info_vram_total`), used = await number(`${at}/mem_info_vram_used`)
    return { name: (await readFile(`${at}/product_name`, 'utf8').catch(() => '')).trim() || 'AMD graphics', total, free: total - used }
  }))).filter((c) => c.total > 0)
}
async function windows(): Promise<MemoryInfo['graphics']> {
  const out = await run('reg', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}', '/s', '/v', 'HardwareInformation.qwMemorySize'])
  return [...out.matchAll(/qwMemorySize\s+REG_QWORD\s+0x([0-9a-f]+)/gi)].map((m) => ({ name: 'Graphics card', total: parseInt(m[1]!, 16) })).filter((c) => c.total > 5e8)
}

/** What macOS calls free leaves out what it would give back at once. */
export function macFree(out: string): number {
  const page = Number(/page size of (\d+)/.exec(out)?.[1]), of = (k: string) => Number(new RegExp(`Pages ${k}:\\s+(\\d+)`).exec(out)?.[1] ?? 0)
  return page ? page * (of('free') + of('inactive') + of('speculative') + of('purgeable')) : 0
}

let cards: { at: number; is: Promise<MemoryInfo['graphics']> } | undefined
export async function memoryInfo(folder: string): Promise<MemoryInfo> {
  // Asked every few seconds while the page is open, and nvidia-smi is slow.
  if (!cards || Date.now() - cards.at > 4000) cards = { at: Date.now(), is: process.platform === 'darwin' ? Promise.resolve([]) : nvidia().then(async (n) => (n.length ? n : process.platform === 'win32' ? windows() : amdLinux())) }
  const available = process.platform === 'linux' ? Number(/MemAvailable:\s+(\d+)/.exec(await readFile('/proc/meminfo', 'utf8').catch(() => ''))?.[1] ?? 0) * 1024 : process.platform === 'darwin' ? macFree(await run('vm_stat', [])) : 0
  const disk = await statfs(folder).catch(() => undefined)
  return { graphics: await cards.is, shared: process.platform === 'darwin' && process.arch === 'arm64', ram: { total: totalmem(), free: available || freemem() }, disk: disk ? { total: disk.blocks * disk.bsize, free: disk.bavail * disk.bsize } : { total: 0, free: 0 } }
}
