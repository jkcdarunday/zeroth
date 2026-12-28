import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { ownFolder } from './folder'
import type { HelperTool } from '../shared/types'

/** Outside the data folder, which the sandbox hides from commands. */
export const TOOLS = path.join(ownFolder(process.env.XDG_CACHE_HOME || path.join(homedir(), '.cache'), 'tools'), 'tools')
const win = process.platform === 'win32'
const bins = () => [path.join(TOOLS, 'node', ...(win ? [] : ['bin'])), path.join(TOOLS, 'python', ...(win ? [] : ['bin']))].filter((d) => existsSync(d))

let on = true
export const setHelpers = (wanted: boolean) => { on = wanted }
/** The programs that came with Zeroth go last, so that those of the user win. */
export function withHelpers(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const own = on ? bins() : []
  if (!own.length) return env
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
  return { ...env, [key]: [env[key], ...own].filter(Boolean).join(path.delimiter) }
}

const NAMES: [string, string[]][] = [['Node.js', ['node']], ['npm', ['npm']], ['Python', ['python3', 'python']], ['pip', ['pip3', 'pip']], ['git', ['git']], ['ripgrep', ['rg']]]
/** What commands of the agent would find, and which version it is. */
export async function helperTools(): Promise<HelperTool[]> {
  const env = withHelpers(process.env), dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean)
  const find = (name: string) => dirs.flatMap((d) => (win ? ['.exe', '.cmd'] : ['']).map((x) => path.join(d, name + x))).find((f) => existsSync(f))
  return Promise.all(NAMES.map(async ([name, programs]) => {
    const file = programs.map(find).find(Boolean)
    if (!file) return { name }
    const version = await new Promise<string | undefined>((done) => execFile(file, ['--version'], { env, timeout: 10_000, shell: file.endsWith('.cmd') }, (e, out) => done(e ? undefined : /\d+(\.\d+)+/.exec(out)?.[0])))
    return { name, path: file, version, own: file.startsWith(TOOLS) }
  }))
}

const CPU = process.arch === 'arm64' ? 'arm64' : 'x64'
const TRIPLE = `${CPU === 'arm64' ? 'aarch64' : 'x86_64'}-${win ? 'pc-windows-msvc' : process.platform === 'darwin' ? 'apple-darwin' : 'unknown-linux-gnu'}`
const get = async (url: string) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(600_000) }).catch((e: Error) => { throw new Error(`${new URL(url).host} cannot be reached: ${(e.cause as Error)?.message ?? e.message}`) })
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}.`)
  return res
}
interface Download { url: string; hash: string }
/** The newest Node.js with long support, from nodejs.org. */
export async function nodeDownload(): Promise<Download> {
  const list = (await (await get('https://nodejs.org/dist/index.json')).json()) as { version: string; lts: string | false }[]
  const { version } = list.find((v) => v.lts)!, name = `node-${version}-${win ? 'win' : process.platform === 'darwin' ? 'darwin' : 'linux'}-${CPU}.${win ? 'zip' : 'tar.gz'}`
  return pick(await (await get(`https://nodejs.org/dist/${version}/SHASUMS256.txt`)).text(), (n) => n === name, `https://nodejs.org/dist/${version}`)
}
/** Python in one folder, from the project that uv uses as well. */
export async function pythonDownload(): Promise<Download> {
  const { asset_url_prefix: at } = (await (await get('https://raw.githubusercontent.com/astral-sh/python-build-standalone/latest-release/latest-release.json')).json()) as { asset_url_prefix: string }
  if (!at.startsWith('https://github.com/astral-sh/python-build-standalone/')) throw new Error('The list of Python versions looks wrong.')
  return pick(await (await get(`${at}/SHA256SUMS`)).text(), (n) => /^cpython-3\.13\./.test(n) && n.endsWith(`${TRIPLE}-install_only_stripped.tar.gz`), at)
}
function pick(sums: string, fits: (name: string) => boolean, base: string): Download {
  const line = sums.split('\n').map((l) => /^([0-9a-f]{64})\s+\*?(\S+)$/.exec(l.trim())).find((m) => m && fits(m[2]!))
  if (!line) throw new Error(`There is no download for this computer at ${new URL(base).host}.`)
  return { url: `${base}/${encodeURIComponent(line[2]!)}`, hash: line[1]! }
}

/** Unpacks a download whose checksum fits. The archive has a single folder, which gets the new name. */
async function install(name: string, { url, hash }: Download) {
  const file = Buffer.from(await (await get(url)).arrayBuffer())
  if (createHash('sha256').update(file).digest('hex') !== hash) throw new Error('The download is damaged: its checksum does not fit.')
  const dir = path.join(TOOLS, `${name}.new`)
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  const archive = path.join(dir, url.endsWith('.zip') ? 'a.zip' : 'a.tar.gz')
  await writeFile(archive, file)
  await new Promise<void>((ok, no) => spawn('tar', ['-xf', archive, '-C', dir], { stdio: 'ignore', windowsHide: true }).on('error', no).on('close', (c) => (c ? no(new Error('The download could not be unpacked.')) : ok())))
  await rm(archive)
  const [folder] = await readdir(dir)
  await rm(path.join(TOOLS, name), { recursive: true, force: true })
  await rename(path.join(dir, folder!), path.join(TOOLS, name))
  await rm(dir, { recursive: true, force: true })
}
export const installNode = async () => install('node', await nodeDownload())
/** Fetches both afresh. Only when the user asks for it. */
export async function installHelpers() {
  await installNode()
  await install('python', await pythonDownload())
}
/** Only these two: llama.cpp and Android live beside them. */
export const removeHelpers = () => Promise.all(['node', 'python'].map((n) => rm(path.join(TOOLS, n), { recursive: true, force: true })))
