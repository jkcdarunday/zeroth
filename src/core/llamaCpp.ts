import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Step } from '../extension-api'
import type { LlamaInfo, LlamaVariant } from '../shared/models'
import { TOOLS } from './helpers'
import { fetchFile } from './providers/fetchFile'
import { findProgram } from './providers/program'

const HERE = path.join(TOOLS, 'llama.cpp'), BEFORE = `${HERE}.before`, NOTE = 'zeroth.json'
interface Asset { name: string; size: number; digest?: string; browser_download_url: string }
interface Release { tag_name: string; assets: Asset[] }
interface Note { build: string; variant: LlamaVariant }

const run = (file: string, args: string[]) => new Promise<string | undefined>((done) => execFile(file, args, { timeout: 15_000, windowsHide: true }, (e, out, err) => done(e ? undefined : out + err)))
const noteOf = async (dir: string): Promise<Note | undefined> => { try { return JSON.parse(await readFile(path.join(dir, NOTE), 'utf8')) as Note } catch { return undefined } }

/** What the project calls its files for this computer. */
export function filesFor(variant: LlamaVariant, assets: Asset[], platform: NodeJS.Platform = process.platform, arch: string = process.arch): Asset[] {
  const cpu = arch === 'arm64' ? 'arm64' : 'x64', os = platform === 'win32' ? 'win' : platform === 'darwin' ? 'macos' : 'ubuntu'
  const end = platform === 'win32' ? '\\.zip$' : '\\.tar\\.gz$'
  const find = (start: string, kind: string) => assets.filter((a) => new RegExp(`^${start}-bin-${os}-${kind}${cpu}${end}`).test(a.name)).sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }))[0]
  const main = 'llama-b\\d+'
  if (variant === 'metal') return [find(main, '')].filter((x) => !!x)
  if (variant === 'cpu') return [find(main, platform === 'win32' ? 'cpu-' : '')].filter((x) => !!x)
  if (variant === 'vulkan') return [find(main, 'vulkan-')].filter((x) => !!x)
  // The libraries of NVIDIA come in a file of their own, for the same version.
  const cuda = find(main, 'cuda-[\\d.]+-'), version = cuda && /cuda-([\d.]+)-/.exec(cuda.name)![1]!.replace('.', '\\.')
  const libraries = version && find('cudart-llama(?:-b\\d+)?', `cuda-${version}-`)
  return cuda && libraries ? [cuda, libraries] : []
}

let newest: { at: number; release: Release } | undefined
async function release(): Promise<Release> {
  if (newest && Date.now() - newest.at < 600_000) return newest.release
  const res = await fetch('https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=5', { signal: AbortSignal.timeout(20_000) }).catch(() => { throw new Error('github.com cannot be reached.') })
  if (!res.ok) throw new Error(`github.com answered ${res.status}.`)
  // A release appears before all of its files are there.
  const found = ((await res.json()) as Release[]).find((r) => r.assets.length > 15)
  if (!found) throw new Error('There is no complete release of llama.cpp at the moment.')
  newest = { at: Date.now(), release: found }
  return found
}
export const newestLlama = async () => (await release()).tag_name

const nvidia = () => run('nvidia-smi', ['-L']).then((t) => !!t?.includes('GPU'))
export async function llamaInfo(): Promise<LlamaInfo> {
  const program = findProgram('llama-server'), own = !!program?.startsWith(HERE), note = await noteOf(HERE), before = await noteOf(BEFORE)
  const variants: LlamaVariant[] = process.platform === 'darwin' ? ['metal'] : ['vulkan', 'cuda', 'cpu']
  const usual: LlamaVariant = process.platform === 'darwin' ? 'metal' : (await nvidia()) ? 'cuda' : 'vulkan'
  const said = program && !own ? await run(program, ['--version']) : undefined
  return { program, own, build: own ? note?.build : /build (\d+)/.exec(said ?? '')?.[1]?.replace(/^/, 'b') ?? /version: (\S+)/.exec(said ?? '')?.[1], variant: own ? note?.variant : undefined, fetched: !!note, before: before?.build, variants, usual }
}

/** Fetches a build next to the one in use, and tries it before it takes its place. */
export async function getLlama(variant: LlamaVariant, step: Step, signal: AbortSignal, /** Ends what still uses the old one. */ clear: () => Promise<void>) {
  const { tag_name: build, assets } = await release(), files = filesFor(variant, assets)
  if (!files.length) throw new Error('The project has no build of this kind for this computer.')
  const temp = `${HERE}.new`, all = files.reduce((n, f) => n + f.size, 0)
  await rm(temp, { recursive: true, force: true })
  await mkdir(temp, { recursive: true })
  try {
    let before = 0
    for (const f of files) {
      const archive = path.join(TOOLS, f.name)
      await fetchFile(f.browser_download_url, archive, { bytes: f.size, sha256: f.digest?.replace(/^sha256:/, ''), signal, step: (done) => step(before + done, all) })
      const out = await new Promise<Error | null>((done) => execFile('tar', ['-xf', archive, '-C', temp], { windowsHide: true, signal }, done))
      await rm(archive, { force: true })
      if (out) throw new Error('The download could not be unpacked.')
      before += f.size
    }
    // Some archives have a folder inside, others do not.
    for (const e of await readdir(temp, { withFileTypes: true })) if (e.isDirectory()) { const from = path.join(temp, e.name); await cp(from, temp, { recursive: true, verbatimSymlinks: true, force: true }); await rm(from, { recursive: true }) }
    const said = await run(path.join(temp, process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'), ['--version'])
    if (!said) throw new Error('This build does not run on this computer. Try another kind.')
    await writeFile(path.join(temp, NOTE), JSON.stringify({ build, variant } satisfies Note))
    await clear()
    if (existsSync(HERE)) { await rm(BEFORE, { recursive: true, force: true }); await rename(HERE, BEFORE) }
    await rename(temp, HERE)
  } finally { await rm(temp, { recursive: true, force: true }) }
}
/** The one before comes back, and this one takes its place there. */
export async function backLlama() {
  if (!existsSync(BEFORE)) throw new Error('There is no earlier build.')
  const temp = `${HERE}.swap`
  if (existsSync(HERE)) await rename(HERE, temp)
  await rename(BEFORE, HERE)
  if (existsSync(temp)) await rename(temp, BEFORE)
}
export const removeLlama = async () => { await rm(HERE, { recursive: true, force: true }); await rm(BEFORE, { recursive: true, force: true }) }
