import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, rm, stat, statfs } from 'node:fs/promises'
import path from 'node:path'
import type { ProviderHost } from '../../extension-api'

/** Large files arrive in `<name>.part`, which stays when it is stopped, so that the next try goes on from there. */
export const fetchFile: ProviderHost['fetchFile'] = async (url, to, { bytes, sha256, step, signal }) => {
  await mkdir(path.dirname(to), { recursive: true })
  const part = `${to}.part`
  let have = (await stat(part).catch(() => undefined))?.size ?? 0
  if (bytes && have > bytes) { await rm(part); have = 0 }
  if (bytes) {
    const disk = await statfs(path.dirname(to)), free = disk.bavail * disk.bsize
    if (free < bytes - have + 500e6) throw new Error(`There is not enough room: ${gb(bytes - have)} are needed, ${gb(free)} are free.`)
  }
  const hash = createHash('sha256')
  if (!bytes || have < bytes) {
    const res = await fetch(url, { signal, headers: have ? { range: `bytes=${have}-` } : {} }).catch((e: Error) => { if (signal?.aborted) throw e; throw new Error(`${new URL(url).host} cannot be reached.`, { cause: e }) })
    if (res.status === 401 || res.status === 403) throw new Error('Its owner wants people to sign in first, so it cannot be fetched from here.')
    if (!res.ok || !res.body) throw new Error(`${new URL(url).host} answered ${res.status}.`)
    if (res.status !== 206) have = 0
    if (have) await feed(part, hash, signal)
    const total = bytes ?? have + Number(res.headers.get('content-length') ?? 0), file = await open(part, have ? 'a' : 'w')
    try {
      step?.(have, total)
      const reader = res.body.getReader()
      for (;;) {
        const { done, value } = await silence(reader.read(), 60_000)
        if (done) break
        await file.write(value); hash.update(value); have += value.length
        step?.(have, total)
      }
    } finally { await file.close(); void res.body.cancel().catch(() => {}) }
    if (bytes && have !== bytes) throw new Error('The connection ended early. Start it again to go on from there.')
  } else await feed(part, hash, signal)
  if (sha256 && hash.digest('hex') !== sha256) { await rm(part, { force: true }); throw new Error('The download is damaged: its checksum does not fit. Try again.') }
  await rename(part, to)
}
const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`
async function feed(file: string, hash: ReturnType<typeof createHash>, signal?: AbortSignal) { for await (const chunk of createReadStream(file, { signal })) hash.update(chunk as Buffer) }
function silence<T>(job: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout
  return Promise.race([job, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('Nothing came for a minute. Start it again to go on from there.')), ms) })]).finally(() => clearTimeout(timer))
}
