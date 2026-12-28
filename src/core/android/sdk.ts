import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, createReadStream, existsSync } from 'node:fs'
import { access, mkdir, readFile, readdir, rename, rm, statfs, rmdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { AndroidOffer, AndroidState, AndroidSystem } from '../../shared/android'
import { TOOLS } from '../helpers'
import { fetchFile } from '../providers/fetchFile'
import { unzip } from './zip'

/** What the phone runs with. */
export interface Kit { sdk: string; emulator: string; adb: string; /** Folder of the system, below `sdk`. */ image: string; tag: string; api: number; own: boolean; /** Translates apps made for ARM. */ arm: boolean }
const OWN = path.join(TOOLS, 'android'), FROM = 'https://dl.google.com/android/repository/', exe = process.platform === 'win32' ? '.exe' : ''
const ABI = process.arch === 'arm64' ? 'arm64-v8a' : 'x86_64'

/** Where Android Studio and others keep it. */
const places = () => [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, ...(process.platform === 'win32' ? [path.join(process.env.LOCALAPPDATA ?? homedir(), 'Android', 'Sdk')] : process.platform === 'darwin' ? [path.join(homedir(), 'Library/Android/sdk')] : [path.join(homedir(), 'Android/Sdk'), '/opt/android-sdk'])].filter((x) => !!x) as string[]

/** Systems for phones, in the order they are taken: with Google's services, plain, with the shop. Those for tests draw nothing. */
/** What is offered first. With Google's services come translated ARM apps, which the plain one refuses; a Mac with an ARM processor needs no translation. */
const usual = (arch: string = process.arch) => (arch === 'arm64' ? 'default' : 'google_apis')
/** Whether apps for ARM are translated. A system that is here says so itself; of the others it is known from Android 11 on. */
const translates = (tag: string, api: number, props = '') => ABI === 'x86_64' && (props ? /abilist=.*arm64-v8a/.test(props) : tag !== 'default' && api >= 30)
const TAGS = ['google_apis', 'default', 'google_apis_playstore']
async function kitsIn(sdk: string): Promise<Kit[]> {
  const emulator = path.join(sdk, 'emulator', `emulator${exe}`), adb = path.join(sdk, 'platform-tools', `adb${exe}`)
  if (!existsSync(emulator) || !existsSync(adb)) return []
  const found: Kit[] = []
  for (const version of await readdir(path.join(sdk, 'system-images')).catch(() => [])) {
    const api = Number(/^android-(\d+(\.\d+)?)$/.exec(version)?.[1])
    if (!(api >= 29)) continue
    for (const tag of TAGS) { const image = path.join('system-images', version, tag, ABI); if (existsSync(path.join(sdk, image, 'system.img'))) found.push({ sdk, emulator, adb, image, tag, api, own: sdk === OWN, arm: translates(tag, api, await readFile(path.join(sdk, image, 'build.prop'), 'utf8').catch(() => '')) }) }
  }
  return found.sort((a, b) => TAGS.indexOf(a.tag) - TAGS.indexOf(b.tag) || b.api - a.api)
}
/** The name of a system that is the same in every SDK. */
export const systemId = (k: Pick<Kit, 'image'>) => k.image.split(path.sep).slice(1, 3).join('/')
const allKits = async (sdk: string) => (await Promise.all([...new Set([...(sdk ? [sdk.replace(/^~(?=[\\/]|$)/, homedir())] : []), ...places(), OWN])].map(kitsIn))).flat()
/** An SDK that is there already goes first, so nothing has to be fetched. It is only read. */
export async function findKit(want: { system: string; sdk: string }): Promise<Kit | undefined> {
  const all = await allKits(want.sdk)
  return want.system ? all.find((k) => systemId(k) === want.system) : all[0]
}
export const imageName = (k: Pick<Kit, 'api' | 'tag'>) => `Android ${ {29: '10', 30: '11', 31: '12', 32: '12L' }[k.api] ?? Math.floor(k.api) - 20}${/\.[1-9]/.test(String(k.api)) ? ` (${k.api})` : ''}${k.tag === 'default' ? '' : k.tag === 'google_apis' ? ' with Google services' : ' with Google Play'}`

const run = (file: string, args: string[]) => new Promise<{ code: number; out: string }>((ok) => execFile(file, args, { timeout: 20_000, windowsHide: true }, (e, out, err) => ok({ code: e ? Number(e.code) || 1 : 0, out: out + err })))
/** Without hardware virtualization Android would take minutes for each step. Asked before anything is fetched, as far as that can be told. */
export async function machineProblem(kit?: Kit): Promise<AndroidState['problem']> {
  if (process.arch === 'arm64' && process.platform !== 'darwin') return { text: 'Google has no Android emulator for computers with an ARM processor, except for the Mac.' }
  const bios = 'Hardware virtualization is off. It is switched on in the setup of the computer (BIOS or UEFI), where it is called SVM, AMD-V, VT-x or Virtualization Technology.'
  if (process.platform === 'linux') {
    const can = await access('/dev/kvm', constants.R_OK | constants.W_OK).then(() => true, () => false)
    if (can) return undefined
    if (existsSync('/dev/kvm')) return { text: 'Your account may not use hardware virtualization yet. After this command, sign out of the computer and in again.', command: 'sudo usermod -aG kvm "$USER"' }
    return /\b(svm|vmx)\b/.test(await readFile('/proc/cpuinfo', 'utf8').catch(() => 'svm')) ? { text: 'The part of the system for virtual machines (KVM) is not loaded, or not available in this container.', command: 'sudo modprobe kvm_amd || sudo modprobe kvm_intel' } : { text: bios }
  }
  if (!kit) return undefined
  const { code, out } = await run(kit.emulator, ['-accel-check'])
  if (!code) return undefined
  return process.platform === 'win32' ? { text: `Windows does not let programs run virtual machines yet. In "Turn Windows features on or off", switch on "Windows Hypervisor Platform", then restart the computer. If that does not help: ${bios}`, command: 'dism /online /enable-feature /featurename:HypervisorPlatform /all' } : { text: out.trim().slice(-300) || bios }
}

export interface Part { path: string; url: string; bytes: number; sha1: string; /** The folder it goes to. */ to: string }
/** Reads what this computer needs out of Google's lists. */
type Archive = { url: string; bytes: number; sha1: string; os?: string; cpu?: string }
/** Packages that Google calls stable. */
const packages = (xml: string) => [...xml.matchAll(/<remotePackage path="([^"]+)"[^>]*>(.*?)<\/remotePackage>/gs)].filter((m) => m[2]!.includes('ref="channel-0"')).map((m) => ({ path: m[1]!, archives: [...m[2]!.matchAll(/<archive>(.*?)<\/archive>/gs)].map((a): Archive => {
  const of = (t: string) => new RegExp(`<${t}[^>]*>([^<]+)</${t}>`).exec(a[1]!)?.[1]
  return { url: of('url')!, bytes: Number(of('size')), sha1: of('checksum')!, os: of('host-os'), cpu: of('host-arch') }
}) }))
/** Systems in one of Google's lists that this computer can run, the newest first. */
export const systemsOf = (images: string, tag = usual(), arch: string = process.arch) => packages(images).flatMap((p) => {
  const [, api, kind, abi] = /^system-images;android-(\d+(?:\.\d+)?);(\w+);([\w-]+)$/.exec(p.path) ?? []
  return Number(api) >= 29 && kind === tag && abi === (arch === 'arm64' ? 'arm64-v8a' : 'x86_64') && p.archives[0] ? [{ id: `android-${api}/${tag}`, api: Number(api), tag, archive: p.archives[0] }] : []
}).sort((a, b) => b.api - a.api)
/** Reads what this computer needs out of Google's lists. */
export function partsOf(main: string, images: string, platform: NodeJS.Platform = process.platform, arch: string = process.arch, system = ''): Part[] {
  const os = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macosx' : 'linux', cpu = arch === 'arm64' ? 'aarch64' : 'x64', tag = system.split('/')[1] ?? usual(arch), tools = packages(main)
  const pick = (name: string) => { const a = tools.find((p) => p.path === name)?.archives.find((x) => (!x.os || x.os === os) && (!x.cpu || x.cpu === cpu)); return a && { path: name, bytes: a.bytes, sha1: a.sha1, url: FROM + a.url, to: '' } }
  const emulator = pick('emulator'), adb = pick('platform-tools'), all = systemsOf(images, tag, arch), image = system ? all.find((x) => x.id === system) : all[0]
  if (!emulator || !adb || !image) throw new Error(system && emulator ? 'Google does not offer this version of Android any more.' : 'Google has no Android emulator for this kind of computer.')
  return [emulator, adb, { path: `system-images;${image.id.replace('/', ';')}`, bytes: image.archive.bytes, sha1: image.archive.sha1, url: `${FROM}sys-img/${listOf(tag)}/${image.archive.url}`, to: `system-images/${image.id}` }]
}
const listOf = (tag: string) => (tag === 'default' ? 'android' : tag)
export const licenceIn = (xml: string) => (/<license id="android-sdk-license"[^>]*>(.*?)<\/license>/s.exec(xml)?.[1] ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim()

const get = async (url: string) => { const r = await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(() => { throw new Error('dl.google.com cannot be reached.') }); if (!r.ok) throw new Error(`dl.google.com answered ${r.status}.`); return r.text() }
const lists = async (system: string) => Promise.all([get(`${FROM}repository2-3.xml`), get(`${FROM}sys-img/${listOf(system.split('/')[1] ?? usual())}/sys-img2-3.xml`)])
const tagApi = (p: Part): [string, number] => { const [version, tag] = p.to.split('/').slice(1); return [tag!, Number(version!.replace('android-', ''))] }
const nameOf = (p: Part) => { const [tag, api] = tagApi(p); return imageName({ api, tag }) }
/** What is missing for a system. An SDK of the user's is never written to. */
async function missing(system: string) {
  const [main, images] = await lists(system), all = partsOf(main, images, undefined, undefined, system), there = existsSync(path.join(OWN, 'emulator', `emulator${exe}`)) && existsSync(path.join(OWN, 'platform-tools', `adb${exe}`))
  return { main, all, parts: there ? all.slice(2) : all, more: there }
}
export async function offer(system = ''): Promise<AndroidOffer> {
  const { main, all, parts, more } = await missing(system), licence = licenceIn(main)
  if (!licence) throw new Error('The licence of Google could not be read.')
  // Unpacked, and with room for what the phone stores.
  return { bytes: parts.reduce((n, p) => n + p.bytes, 0), disk: ROOM(parts), image: nameOf(all[2]!), licence, more, arm: translates(...tagApi(all[2]!)) }
}
const ROOM = (parts: Part[]) => Math.max(5e9, Math.ceil(parts.reduce((n, p) => n + p.bytes, 0) * 3.2 / 1e9) * 1e9 + 2e9)
/** Every version that is here or that Google offers. Without a connection, those that are here. */
export async function systems(sdk: string): Promise<AndroidSystem[]> {
  const here = new Map((await allKits(sdk)).reverse().map((k) => [systemId(k), k]))
  const offered = (await Promise.all(TAGS.map(async (tag) => systemsOf(await get(`${FROM}sys-img/${listOf(tag)}/sys-img2-3.xml`).catch(() => ''), tag)))).flat()
  const all = new Map<string, AndroidSystem & { api: number; tag: string }>()
  for (const [id, k] of here) all.set(id, { id, name: imageName(k), here: true, own: k.own, arm: k.arm, api: k.api, tag: k.tag })
  for (const o of offered) if (!all.has(o.id)) all.set(o.id, { id: o.id, name: imageName(o), bytes: o.archive.bytes, here: false, own: false, arm: translates(o.tag, o.api), api: o.api, tag: o.tag })
  return [...all.values()].sort((a, b) => Number(b.here) - Number(a.here) || b.api - a.api || a.tag.localeCompare(b.tag)).map(({ api: _, tag: __, ...x }) => x)
}

/** The version to change to for an app made for ARM: one that is here, or the same version with translation, or the newest. */
export async function armSystem(sdk: string, now?: Kit): Promise<AndroidSystem | undefined> {
  const all = (await systems(sdk)).filter((x) => x.arm), plain = all.filter((x) => x.id.endsWith('/google_apis'))
  return all.find((x) => x.here) ?? plain.find((x) => now && x.id === `android-${now.api}/google_apis`) ?? plain[0]
}

/** Fetches the emulator, adb and one system from Google. Only after the user has agreed to the licence. */
export async function fetchKit(system: string, step: (what: string, done: number, total: number) => void, signal: AbortSignal): Promise<Kit> {
  const { all: [, , image], parts, more } = await missing(system), all = parts.reduce((n, p) => n + p.bytes, 0),
    // On the same disk as the place it goes to, also when that is a link to another one.
    temp = more ? path.join(OWN, 'new') : `${OWN}.new`
  await mkdir(temp, { recursive: true })
  const disk = await statfs(temp), free = disk.bavail * disk.bsize
  const room = ROOM(parts)
  if (free < room) throw new Error(`There is not enough room: Android needs about ${Math.round(room / 1e9)} GB, ${(free / 1e9).toFixed(1)} GB are free.`)
  const archives = parts.map((p) => path.join(temp, path.basename(p.url))), had = parts.map(() => 0)
  // Three at once; what was fetched stays for the next try.
  await Promise.all(parts.map(async (p, i) => {
    if (existsSync(archives[i]!)) { had[i] = p.bytes; return }
    await fetchFile(p.url, archives[i]!, { bytes: p.bytes, signal, step: (done) => { had[i] = done; step('Fetching', had.reduce((a, b) => a + b, 0), all) } })
  }))
  const packed = parts.map(() => 0)
  await Promise.all(parts.map(async (p, i) => {
    const hash = createHash('sha1')
    for await (const b of createReadStream(archives[i]!, { signal })) hash.update(b as Buffer)
    if (hash.digest('hex') !== p.sha1) { await rm(archives[i]!, { force: true }); throw new Error('A download is damaged: its checksum does not fit. Try again.') }
    await unzip(archives[i]!, path.join(temp, 'sdk', p.to), (done) => { packed[i] = done; step('Unpacking', packed.reduce((a, b) => a + b, 0), all) }, signal)
  }))
  if (more) {
    const at = path.join(OWN, image!.to)
    await rm(at, { recursive: true, force: true }); await mkdir(path.dirname(at), { recursive: true }); await rename(path.join(temp, 'sdk', image!.to), at)
  } else { await rm(OWN, { recursive: true, force: true }); await rename(path.join(temp, 'sdk'), OWN) }
  await rm(temp, { recursive: true, force: true })
  const kit = (await kitsIn(OWN)).find((k) => systemId(k) === image!.to.slice('system-images/'.length))
  if (!kit) throw new Error('The files from Google are not as expected.')
  return kit
}
export const removeKit = async () => { await rm(OWN, { recursive: true, force: true }); await rm(`${OWN}.new`, { recursive: true, force: true }) }
/** One version of those that Zeroth fetched. */
export async function removeSystem(kit: Kit) {
  if (!kit.own) return
  const folder = path.dirname(path.join(kit.sdk, kit.image))
  await rm(folder, { recursive: true, force: true })
  // The folder of the version goes too, unless another kind of it is in there.
  await rmdir(path.dirname(folder)).catch(() => {})
}
