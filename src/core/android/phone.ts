import { type Mouth, openMouth } from './mouth'
import { type Pictures, openPictures } from './pictures'
import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { type Socket, connect, createServer } from 'node:net'
import { cpus, homedir, totalmem } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { Program } from '../../extension-api'
import { nap, ownPorts, tail } from '../../extension-api/programs'
import { phoneAt } from './around'
import { type AndroidFrame, type AndroidSettings, type AndroidState, SCREENS } from '../../shared/android'
import { type Kit, armSystem, fetchKit, findKit, imageName, machineProblem, removeKit, removeSystem, systemId } from './sdk'
import type { Look } from './screen'
import { processorsOf } from './zip'

const SCRCPY = '5.2', HELPER = '/data/local/tmp/zeroth.jar', VIDEO = '/data/local/tmp/zeroth-video.jar'

interface Deps {
  /** For the phone's own storage. */ folder: string
  run(file: string, args: string[], env: Record<string, string>): Program & { kill(): void }
  /** The two programs that run inside Android. */ parts(): Promise<{ helper: Uint8Array; video: Uint8Array }>
  tell(s: AndroidState): void
  settings(): AndroidSettings
  /** Whether anybody can look at it. In a hidden window the picture goes on, but nobody watches. */ seen?(): boolean
  /** Changes the version of Android in the settings. */ choose(system: string): Promise<void>
}
type Answer = Record<string, unknown> & { id?: number; error?: string }

/** What only a new start brings. The rest applies at once. */
const FIRM = ['system', 'sdk', 'screen', 'width', 'height', 'density', 'memory', 'cores', 'graphics', 'camera', 'args'] as const
const firm = (s: AndroidSettings) => JSON.stringify([...FIRM.map((k) => (['width', 'height', 'density'].includes(k) && s.screen !== 'own' ? 0 : s[k])), hertz(s)])
/** How often Android draws its screen. A slower picture leaves that alone, as apps would feel slow. */
const hertz = (s: AndroidSettings) => Math.max(60, Math.min(240, Math.round(s.fps)))
const LONGEST = { low: 960, normal: 1600, high: 0 }
/** Arguments that would take the phone out of our hands. `-grpc` without a key would also open it to the whole network. */
const OURS = /^-{1,2}(avd|ports?|grpc.*|no-window|sysdir|system|data|datadir|adb-path|wipe-data)$/
export function moreArgs(text: string): string[] {
  const all = [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!), bad = all.find((a) => OURS.test(a.split('=')[0]!))
  if (bad) throw new Error(`Zeroth needs ${bad} for itself. Take it out of the arguments for the emulator.`)
  return all
}
export function placeOf(text: string): [number, number] | undefined {
  const [, a, b] = /^\s*(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text) ?? [], lat = Number(a), lon = Number(b)
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : undefined
}

/** Thrown for an app that another version of Android could run. */
export class ForArm extends Error { constructor(readonly file: string) { super(`${path.basename(file)} is made for phones with an ARM processor, and this version of Android runs only apps for x86.`) } }
/** Why Android refuses an app, for people. */
const REFUSED: [string, string][] = [
  ['NO_CERTIFICATES', 'The app is not signed, and Android takes only signed ones.'], ['PARSE_FAILED', 'This file is damaged, or not an app.'], ['INVALID_APK', 'This file is damaged, or only a part of an app.'], ['MISSING_SPLIT', 'This file is only a part of an app.'],
  ['OLDER_SDK', 'The app needs a newer version of Android.'], ['DEPRECATED_SDK', 'The app is made for a version of Android that is too old.'], ['VERSION_DOWNGRADE', 'A newer version of this app is installed already.'],
  ['UPDATE_INCOMPATIBLE', 'An app of the same name is installed, signed by somebody else. Remove that one first.'], ['INSUFFICIENT_STORAGE', 'The phone has no room left for it.'],
]
export const DOWNLOADS = '/sdcard/Download/'
/** Storage that belongs to no app. */
export function phonePath(at: string): string {
  const p = path.posix.normalize(at)
  if (!/^\/(sdcard|storage\/emulated\/0|data\/local\/tmp)\/./.test(p) || /[\0\n]/.test(p)) throw new Error('A place on the phone has to be below /sdcard, such as /sdcard/Download/.')
  return p
}
/** The home and lock screens, whose own names nobody knows. */
const HOME = /(launcher\d*|systemui)$/
/** One Android phone for all threads. It has an adb of its own, which sees neither phones on a cable nor emulators of others. */
export class Phone {
  private kit?: Kit
  private state: AndroidState = { ready: false, phase: 'off' }
  private server?: Program
  private machine?: ReturnType<Deps['run']>
  private env: Record<string, string> = {}
  private port = 0
  /** Its control port, for the microphone. Only this computer reaches it, and only with a key. */
  private control = 0
  private mouth?: Promise<Mouth>
  private going?: Promise<void>
  private helper?: { child: ChildProcess; waiting: Map<number, (a: Answer) => void>; n: number }
  private stopSetup?: AbortController
  private rest?: NodeJS.Timeout
  private watching = 0
  private began = ''
  private front?: string
  private place?: NodeJS.Timeout
  private applied: Partial<AndroidSettings> = {}
  constructor(private d: Deps) {}

  private set(p: Partial<AndroidState>) { this.state = { ...this.state, ...p }; this.d.tell(this.state) }
  async look(): Promise<AndroidState> {
    if (!this.machine && !this.state.setup) {
      this.kit = await findKit(this.d.settings())
      const k = this.kit
      this.state = { ...this.state, ready: !!k, kit: k && { own: k.own, folder: k.sdk, image: imageName(k) }, problem: await machineProblem(k) }
    }
    return this.state
  }
  get wants() { return this.state.wants }
  get on() { return this.state.phase === 'on' }
  /** It has started, and gets its options before anybody may use it. */
  private settling = false
  private get answers() { return this.on || this.settling }
  get available() { return !!this.kit }
  /** Why there is no phone for the agent, in words for it. */
  get lacks() {
    const { problem, setup } = this.state
    return problem ? `${problem.text}${problem.command ? ` This command does it: ${problem.command}` : ''}` : setup ? 'Android is being fetched right now.' : this.kit ? 'The user has to start it once.' : this.d.settings().system ? 'The version of Android chosen in the settings is not on this computer.' : 'Android has to be fetched from Google first.'
  }

  async setUp() {
    if (this.stopSetup) return
    const stop = (this.stopSetup = new AbortController())
    let told = 0
    this.set({ setup: { what: 'Fetching', done: 0, total: 0 }, error: undefined })
    try { await fetchKit(this.d.settings().system, (what, done, total) => { if (Date.now() - told > 300) { told = Date.now(); this.set({ setup: { what, done, total } }) } }, stop.signal) }
    catch (e) { this.state.error = stop.signal.aborted ? undefined : (e as Error).message }
    finally { this.stopSetup = undefined; this.state.setup = undefined }
    await this.look(); this.set({})
  }
  cancel() { this.stopSetup?.abort() }
  /** The phone with all that is on it, also the version of Android it runs, or everything. */
  async remove(what: 'phone' | 'system' | 'all') {
    await this.stop()
    const devices = path.join(this.d.folder, 'devices')
    if (what === 'all') { await rm(devices, { recursive: true, force: true }); await removeKit() } else if (this.kit) {
      const name = await this.nameOf(this.kit, devices)
      await rm(path.join(devices, `${name}.avd`), { recursive: true, force: true }); await rm(path.join(devices, `${name}.ini`), { force: true })
      if (what === 'system') await removeSystem(this.kit)
    }
    this.state.error = undefined; await this.look(); this.set({})
  }
  /** A phone that goes on where it was left would also go on at the time of then. */
  private async clock() {
    const off = async () => Math.abs(Number(await this.shell('date +%s')) * 1000 - Date.now()) > 5000
    for (const set of [() => `cmd alarm set-time ${Date.now()}`, () => `su 0 date @${Math.round(Date.now() / 1000)}`]) {
      if (!(await off().catch(() => false))) return
      await this.shell(set()).catch(() => {})
    }
  }
  /** Each version of Android has a phone of its own. The first one was made before there was a choice. */
  private async nameOf(kit: Kit, devices: string) {
    const own = `phone-${systemId(kit).replace(/[^\w.]+/g, '-')}`
    // Also when the first one has been removed since.
    if (existsSync(path.join(devices, `${own}.avd`))) return own
    const first = await readFile(path.join(devices, 'phone.avd', 'config.ini'), 'utf8').catch(() => '')
    return !first || first.includes(`image.sysdir.1=${kit.image.split(path.sep).join('/')}/`) ? 'phone' : own
  }

  /** The line to the phone can drop, for example when its network is switched, and is then taken up again. */
  private async adb(args: string[], ms = 20_000, signal?: AbortSignal): Promise<string> {
    try { return await this.adbOnce(args, ms, signal) } catch (e) {
      if (!this.answers || signal?.aborted || !/device '[^']*' not found|device offline|no devices/.test((e as Error).message)) throw e
      await this.connect(); await this.adbOnce(['wait-for-device'], 10_000, signal)
      return this.adbOnce(args, ms, signal)
    }
  }
  private adbOnce(args: string[], ms: number, signal?: AbortSignal) {
    return new Promise<string>((ok, no) => execFile(this.kit!.adb, ['-s', `127.0.0.1:${this.port + 1}`, ...args], { env: { ...process.env, ...this.env }, timeout: ms, windowsHide: true, maxBuffer: 50e6, signal }, (e, out, err) => (e ? no(new Error((err || out || e.message).trim().slice(-600))) : ok(out))))
  }
  /** Lies in the phone from its start until its state is saved. */
  private open = ''
  private connect = () => new Promise<void>((ok) => execFile(this.kit!.adb, ['connect', `127.0.0.1:${this.port + 1}`], { env: { ...process.env, ...this.env }, timeout: 5000, windowsHide: true }, () => ok()))
  shell = (command: string, ms?: number, signal?: AbortSignal) => this.adb(['shell', '-T', command], ms, signal)

  /** Starts it, or waits for it when that is under way. */
  start(): Promise<void> {
    this.busy()
    if (this.on) return Promise.resolve()
    return (this.going ??= this.boot().catch(async (e: Error) => {
      const log = tail(this.machine?.log() ?? '')
      await this.end(); this.set({ phase: 'off', error: [e.message, log].filter(Boolean).join('\n') }); throw e
    }).finally(() => { this.going = undefined }))
  }
  private async boot() {
    await this.look()
    if (this.state.problem) throw new Error(this.state.problem.text)
    const kit = this.kit
    if (!kit) throw new Error('Android is not set up yet. The user can do that in the side panel, under Android.')
    this.set({ phase: 'starting', error: undefined })
    const devices = path.join(this.d.folder, 'devices'), s = this.d.settings(), more = moreArgs(s.args), name = await this.nameOf(kit, devices)
    this.began = firm(s); this.applied = {}; this.front = undefined; this.names.clear(); this.turned = undefined; this.set({ outdated: false })
    await this.describe(kit, devices, name, s)
    this.port = await pairOfPorts(); const adbPort = await onePort(); this.control = await onePort()
    for (const p of [this.port, this.port + 1, this.control, adbPort]) ownPorts.add(p)
    phoneAt(this.port + 1)
    this.env = { ANDROID_HOME: kit.sdk, ANDROID_SDK_ROOT: kit.sdk, ANDROID_AVD_HOME: devices, ANDROID_USER_HOME: path.join(this.d.folder, 'user'), ANDROID_ADB_SERVER_PORT: String(adbPort), ADB_USB: '0', ADB_MDNS: '0', ADB_EMU: '0', ANDROID_EMULATOR_WAIT_TIME_BEFORE_KILL: '20' }
    await mkdir(this.env.ANDROID_USER_HOME!, { recursive: true })
    const server = (this.server = this.d.run(kit.adb, ['server', 'nodaemon'], this.env))
    // With an address that adb takes for another computer, it never starts a server by itself, which nobody would end.
    this.env = { ...this.env, ADB_SERVER_SOCKET: `tcp:127.0.0.1:${adbPort}` }
    // The saved state brings its disk along. After a crash that is an old one, and what was done since would be gone.
    const open = (this.open = path.join(devices, `${name}.avd`, 'not-put-away')), broken = existsSync(open)
    await writeFile(open, '')
    // It also brings the speed of the screen along that it was saved with.
    const speed = path.join(devices, `${name}.avd`, 'screen-hertz'), sameSpeed = Number(await readFile(speed, 'utf8').catch(() => '60')) === hertz(s)
    await writeFile(speed, String(hertz(s)))
    const graphics = { auto: 'auto', host: 'host', software: 'swiftshader_indirect' }[s.graphics]
    const machine = (this.machine = this.d.run(kit.emulator, ['-avd', name, '-port', String(this.port), '-no-window', '-no-audio', '-grpc', String(this.control), '-grpc-use-token', ...(s.resume && !broken && sameSpeed ? [] : ['-no-snapshot-load']), '-no-boot-anim', '-no-metrics', '-gpu', graphics, ...(hertz(s) > 60 ? ['-vsync-rate', String(hertz(s))] : []), ...more], { ...this.env, ...(await this.apart()) }))
    void machine.ended.then(() => { if (this.machine === machine) { void this.end(); this.set({ phase: 'off', ...(this.state.phase !== 'stopping' && { error: `Android ended. ${tail(machine.log())}` }) }) } })
    const until = Date.now() + 240_000
    for (;;) {
      if (!machine.running || !server.running) throw new Error('Android did not start.')
      if (Date.now() > until) throw new Error('Android did not get ready within four minutes.')
      const up = await this.adb(['shell', 'getprop', 'sys.boot_completed'], 5000).then((t) => t.trim() === '1', () => false)
      if (up) break
      // With its search for emulators off, adb has to be told where this one is.
      await this.connect()
      await nap(300)
    }
    const { helper, video } = await this.d.parts()
    for (const [data, to] of [[helper, HELPER], [video, VIDEO]] as const) { const f = path.join(this.d.folder, path.posix.basename(to)); await writeFile(f, data); await this.adb(['push', f, to]) }
    // The keyboard on the screen would cover half of it. Letters come from here.
    await this.shell('settings put secure show_ime_with_hard_keyboard 0; settings put system screen_off_timeout 1800000; svc power stayon true; input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard').catch(() => {})
    await this.clock()
    await this.connectHelper()
    this.settling = true
    await this.calm().catch(() => {})
    await this.changed().catch(() => {}).finally(() => { this.settling = false })
    if (!machine.running) throw new Error('Android ended while it was starting.')
    this.set({ phase: 'on' }); this.busy()
  }
  /**
   * A new phone switches its lock screen off while it starts. When that comes before the lock screen is ready, Android waits for ever
   * for its animation to end, and with it every tap and key. Switched off for a moment, the screen starts afresh.
   */
  private async calm() {
    for (const ms of [1200, 2000, 3000]) {
      if ((await this.ask<{ still: boolean }>('still')).still) return
      await this.shell('input keyevent KEYCODE_SLEEP'); await nap(ms); await this.shell('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard')
    }
  }
  /** Brings what can be changed while it runs. */
  async changed() {
    const s = this.d.settings(), was = this.applied
    if (this.on || this.state.phase === 'starting') { const outdated = firm(s) !== this.began; if (outdated !== !!this.state.outdated) this.set({ outdated }) }
    else return void (await this.look().then(() => this.set({})))
    if (!this.answers) return
    this.applied = { ...s }; this.busy()
    const differs = (k: keyof AndroidSettings, usual: unknown) => (k in was ? was[k] !== s[k] : s[k] !== usual)
    const at = placeOf(s.location), failed: string[] = []
    // One that cannot be had does not keep the others from working, and never ends the phone.
    const bring = async (what: string, needed: boolean, how: () => Promise<unknown>) => { if (needed) await how().catch((e: Error) => { failed.push(`${what}: ${e.message}`) }) }
    clearInterval(this.place)
    if (at) {
      // The phone forgets a place that comes while no app is asking for one, so it is told again and again.
      const tell = () => this.console(`geo fix ${at[1]} ${at[0]} 0 10`)
      await bring('Location', true, tell)
      this.place = setInterval(() => { if (this.on) void tell().catch(() => {}) }, 1000); this.place.unref()
    }
    // What a phone keeps by itself is set each time, since it may come from an earlier choice.
    await bring('Network', was.network !== s.network, async () => {
      // The emulator slows only its mobile network down, and apps are on the Wi-Fi. Android can limit that itself, from 13 on.
      const [bytes, delay] = { full: [-1, 'none'], slow: [250_000, 'umts'], worst: [30_000, 'edge'], off: [-1, 'none'] }[s.network]
      await this.shell(`settings put global ingress_rate_limit_bytes_per_second ${bytes}`); await this.console(`network delay ${delay}`)
      const off = s.network === 'off', is = (await this.shell('cmd connectivity airplane-mode')).trim() === 'enabled'
      if (off !== is) await this.shell(`cmd connectivity airplane-mode ${off ? 'enable' : 'disable'}`)
    })
    // By itself Android never aims above 60, and of a screen with 144 it then makes 48.
    await bring('Speed of the screen', was.fps !== s.fps, () => this.shell(['peak_refresh_rate', 'min_refresh_rate'].map((k) => (hertz(s) > 60 ? `settings put system ${k} ${hertz(s)}.0` : `settings delete system ${k}`)).join('; ')))
    await bring('Animations', was.animations !== s.animations, () => this.shell(['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale'].map((k) => `settings put global ${k} ${s.animations ? 1 : 0}`).join('; ')))
    await bring('Language', differs('language', '') && /^[a-z]{2,3}(-[\w-]+)?$/i.test(s.language), async () => { await this.shell('appops set com.android.shell WRITE_SETTINGS allow').catch(() => {}); await this.ask('language', { tag: s.language }); this.names.clear()
      // Android writes it down a moment later.
      for (let i = 0; i < 20 && (await this.shell('getprop persist.sys.locale')).trim() !== s.language; i++) await nap(150) })
    this.set({ error: failed.length ? `Not everything could be set. ${failed.join(' ')}` : undefined })
  }
  /** A terminal inside it, as a command for this computer. */
  async terminal(): Promise<{ argv: [string, string[]]; env: Record<string, string> }> {
    await this.start(); this.busy(); await this.shell('true')
    return { argv: [this.kit!.adb, ['-s', `127.0.0.1:${this.port + 1}`, 'shell']], env: this.env }
  }
  /** Turns it a quarter to the left. */
  /** For the agent, which would find only a clock on a locked phone. A PIN that was set there still has to be entered. */
  async unlock(signal?: AbortSignal) {
    await this.wake()
    if (!/systemui$/.test((await this.screen(signal), this.front ?? ''))) return
    await this.shell('wm dismiss-keyguard').catch(() => {})
    await new Promise((ok) => setTimeout(ok, 600))
  }
  /** Does nothing when it is awake. */
  wake = async () => void (await this.ask('key', { code: 224 }))
  async turn() {
    const now = Number((await this.shell('settings get system user_rotation')).trim()) || 0, next = now % 2 ? 0 : 1
    // The start screen and some apps would stay upright. Older versions of Android do not know the first of these.
    await this.shell(`cmd window fixed-to-user-rotation ${next ? 'enabled' : 'default'} >/dev/null 2>&1; settings put system accelerometer_rotation 0; settings put system user_rotation ${next}`)
  }
  private async describe(kit: Kit, devices: string, name: string, s: AndroidSettings) {
    const home = path.join(devices, `${name}.avd`), file = path.join(home, 'config.ini'), had = await readFile(file, 'utf8').catch(() => '')
    const [width, height, density] = s.screen === 'own' ? [s.width, s.height, s.density] : SCREENS[s.screen]
    await mkdir(home, { recursive: true })
    await writeFile(path.join(devices, `${name}.ini`), `avd.ini.encoding=UTF-8\npath=${home}\npath.rel=avd/${name}.avd\ntarget=android-${kit.api}\n`)
    const cores = Math.min(cpus().length, s.cores || Math.max(2, Math.min(4, Math.floor(cpus().length / 2)))), ram = Math.min(s.memory, Math.max(1536, Math.floor(totalmem() / 3e6)))
    const all = { 'AvdId': name, 'avd.ini.encoding': 'UTF-8', 'abi.type': kit.image.split(/[\\/]/).at(-1), 'hw.cpu.arch': kit.image.endsWith('arm64-v8a') ? 'arm64' : 'x86_64', 'hw.cpu.ncore': cores, 'hw.ramSize': ram, // The storage of a phone keeps the size it was made with.
      'disk.dataPartition.size': /dataPartition\.size=(.+)/.exec(had)?.[1] ?? `${s.storage}G`, 'hw.lcd.width': width, 'hw.lcd.height': height, 'hw.lcd.density': density, 'hw.gpu.enabled': 'yes', 'hw.gpu.mode': 'auto', 'hw.keyboard': 'yes', 'hw.mainKeys': 'no', 'hw.audioInput': 'yes', 'hw.camera.back': { 'made-up': 'emulated', webcam: 'webcam0', none: 'none' }[s.camera], 'hw.camera.front': s.camera === 'none' ? 'none' : 'emulated', 'hw.sdCard': 'no', 'PlayStore.enabled': kit.tag.includes('playstore') ? 'true' : 'false', 'image.sysdir.1': kit.image.split(path.sep).join('/').replace(/\/?$/, '/'), 'tag.id': kit.tag }
    await writeFile(file, Object.entries(all).map(([k, v]) => `${k}=${v}\n`).join(''))
    // A crash leaves these, and the next start would take the phone for being in use.
    for (const f of await readdir(home)) if (f.endsWith('.lock')) await rm(path.join(home, f), { recursive: true, force: true })
  }

  /** Keeps what is open, so that the next start takes seconds. */
  async stop() {
    this.stopSetup?.abort(); clearTimeout(this.rest)
    const { machine } = this
    if (!machine?.running) return this.end()
    this.set({ phase: 'stopping' })
    // Some apps keep the emulator from saving its state. Then the phone is switched off, so its files have to be on the disk.
    await Promise.race([this.adb(['shell', 'sync']).catch(() => {}), nap(5000)])
    this.dropHelper(); clearInterval(this.place); this.hush()
    // Told to end, the emulator saves by itself, but now and then hangs before that and loses what was done. Saving first avoids it.
    await this.console('avd snapshot save default_boot', 60_000).then(() => rm(this.open, { force: true })).catch(() => this.console('kill').then(() => Promise.race([machine.ended, nap(22_000)]), () => {}))
    machine.kill()
    await this.end(); this.set({ phase: 'off', app: undefined })
  }
  private async end() {
    this.dropHelper(); clearTimeout(this.rest); clearInterval(this.place); this.hush()
    const { machine, server } = this
    this.machine = this.server = undefined; phoneAt(0)
    await Promise.all([machine?.stop(), server?.stop()])
    for (const p of [this.port, this.port + 1, this.control]) ownPorts.delete(p)
  }
  /** What the phone hears: one channel of 16 bits. Nothing is heard while this is not called. */
  async hear(sound: Uint8Array, rate: number) {
    if (!this.on) throw new Error('Android is not running.')
    this.busy()
    let mouth = await (this.mouth ??= openMouth(this.control, this.notes()))
    if (!mouth.open) mouth = await (this.mouth = openMouth(this.control, this.notes()))
    mouth.say(sound, rate)
  }
  hush() { const { mouth } = this; this.mouth = undefined; void mouth?.then((m) => m.close(), () => {}) }
  /** Where the emulator writes down its key, which differs between systems. */
  private notes = () => [path.join(this.d.folder, 'run'), process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Temp'), path.join(homedir(), 'Library', 'Caches', 'TemporaryItems')].flatMap((f) => (f ? [path.join(f, 'avd', 'running')] : []))
  /**
   * The Wi-Fi of the phone comes from a helper of the emulator, which all emulators of a user share through a file in this folder.
   * The one that started it takes it along when it ends, and the others lose their network. So this phone has its own.
   */
  private async apart(): Promise<Record<string, string>> {
    if (process.platform !== 'linux') return {}
    const own = path.join(this.d.folder, 'run')
    await rm(own, { recursive: true, force: true }); await mkdir(own, { recursive: true, mode: 0o700 })
    return { XDG_RUNTIME_DIR: own }
  }
  /** The emulator's own way to be told things, which works alike everywhere. */
  private async console(command: string, ms = 4000) {
    const token = (await readFile(path.join(homedir(), '.emulator_console_auth_token'), 'utf8')).trim()
    const said = await new Promise<string>((ok, no) => {
      let all = ''
      const s = connect(this.port, '127.0.0.1', () => s.write(`auth ${token}\n${command}\nquit\n`)).on('error', no).on('data', (b) => { all += b }).on('close', () => ok(all)).setTimeout(ms, () => { s.destroy(); no(new Error('The emulator does not answer.')) })
    })
    const bad = /^KO:? ?(.*)$/m.exec(said)?.[1]
    if (bad !== undefined) throw new Error(`The emulator did not take "${command.split('\n')[0]}": ${bad.trim()}`)
  }
  /** Put away when nobody has used it for a while. */
  busy() {
    clearTimeout(this.rest)
    const minutes = this.d.settings().idle
    if (minutes > 0) { this.rest = setTimeout(() => { if (this.watching && this.d.seen?.() !== false) this.busy(); else if (this.on) void this.stop() }, minutes * 60_000); this.rest.unref() }
  }

  private connecting?: Promise<void>
  private async connectHelper() {
    const child = spawn(this.kit!.adb, ['-s', `127.0.0.1:${this.port + 1}`, 'shell', '-T', `CLASSPATH=${HELPER} exec app_process / zeroth.Helper`], { env: { ...process.env, ...this.env }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    const waiting = new Map<number, (a: Answer) => void>(), helper = { child, waiting, n: 0 }
    let said = ''
    child.stderr.on('data', (b: Buffer) => { said = (said + b.toString()).slice(-2000) })
    child.stdin.on('error', () => {})
    await new Promise<void>((ok, no) => {
      const late = setTimeout(() => no(new Error('The helper in Android did not answer.')), 20_000)
      createInterface(child.stdout).on('line', (l) => {
        let a: Answer & { ready?: boolean }
        try { a = JSON.parse(l) as Answer } catch { return }
        if (typeof a.turned === 'number') { this.turned = a.turned; return }
        if (a.ready) { clearTimeout(late); return ok() }
        waiting.get(a.id!)?.(a); waiting.delete(a.id!)
      })
      const over = () => { clearTimeout(late); no(new Error(`The helper in Android ended. ${said.trim().slice(-300)}`)); for (const f of waiting.values()) f({ error: 'The connection to Android ended.' }); waiting.clear(); if (this.helper === helper) this.helper = undefined }
      child.once('error', over); child.once('exit', over)
    })
    this.helper = helper
  }
  private dropHelper() { this.helper?.child.kill(); this.helper = undefined }
  /** One request to the helper inside Android. */
  async ask<T = Answer>(what: string, q: object = {}, signal?: AbortSignal): Promise<T> {
    if (!this.answers) throw new Error('Android is not running.')
    this.busy()
    // The panel and the agent can ask at the same moment, and Android lets only one helper in.
    if (!this.helper) await (this.connecting ??= this.connectHelper().finally(() => { this.connecting = undefined }))
    const h = this.helper!, id = ++h.n
    const a = await new Promise<Answer>((ok) => {
      const late = setTimeout(() => { h.waiting.delete(id); ok({ error: 'Android did not answer in time.' }); h.child.kill() }, 20_000)
      const done = (x: Answer) => { clearTimeout(late); ok(x) }
      signal?.addEventListener('abort', () => { h.waiting.delete(id); done({ error: 'Stopped.' }) }, { once: true })
      h.waiting.set(id, done); h.child.stdin!.write(`${JSON.stringify({ ...q, do: what, id })}\n`)
    })
    signal?.throwIfAborted()
    if (a.error) throw new Error(a.error)
    return a as T
  }
  async screen(signal?: AbortSignal): Promise<Look> {
    const seen = await this.ask<Look>('look', {}, signal), app = seen.windows.find((w) => w.active)?.app ?? seen.windows.find((w) => w.type === 1)?.app
    if (app !== this.front) { this.front = app; void (app && !HOME.test(app) ? this.nameOfApp(app) : Promise.resolve(undefined)).then((name) => { if (this.front === app) this.set({ app: name }) }) }
    return seen
  }
  private glance?: ReturnType<typeof setTimeout>
  /** The user did something by hand, so another app may be open once it has settled. Some take seconds to start. */
  touched(waits = [900, 1600, 3000]) {
    clearTimeout(this.glance)
    const [wait, ...more] = waits
    if (!wait) return
    const mine = this.glance = setTimeout(() => { if (this.on) void this.screen().catch(() => {}).then(() => { if (this.glance === mine) this.touched(more) }) }, wait)
  }

  /** Installs an app, and says what its package is called when that is known. `offer` asks the user in the side panel about another version of Android where that would help. */
  async install(file: string, signal?: AbortSignal, offer = false): Promise<string | undefined> {
    this.set({ installing: path.basename(file), wants: undefined })
    try {
      const made = await processorsOf(file).catch(() => [] as string[]), can = (await this.shell('getprop ro.product.cpu.abilist', undefined, signal)).trim().split(',')
      if (made.length && !made.some((x) => can.includes(x))) {
        if (made.includes('arm64-v8a') && can.includes('x86_64')) throw new ForArm(file)
        throw new Error(`This app is only made for ${made.join(' and ')}, and the phone runs ${can.join(' and ')}.`)
      }
      const before = new Set(await this.packages())
      await this.adb(['install', '-r', '-t', file], 300_000, signal).catch((e: Error) => {
        const why = /INSTALL_[A-Z_]+(?=[:\]])|INSTALL_FAILED_[A-Z_]+/.exec(e.message)?.[0], known = REFUSED.find(([code]) => why?.includes(code))
        throw new Error(known ? `${known[1]} (${why})` : `Android did not take the app: ${why ?? e.message}`)
      })
      // Translated, so some apps look for their libraries in the wrong place.
      const at = made.length && !made.includes(can[0]!) ? await this.layOut(signal) : undefined
      return at ?? (await this.packages()).find((p) => !before.has(p))
    } catch (e) {
      if (offer && e instanceof ForArm) { const system = await armSystem(this.d.settings().sdk, this.kit).catch(() => undefined); if (system) this.set({ wants: { file, system } }) }
      throw e
    } finally { this.set({ installing: undefined }) }
  }
  /**
   * Apps made with React Native look for libraries packed in the APK under the first processor that the phone names, which is x86, and end at once.
   * They do find them in the folder that Android keeps for the app, so they are unpacked there. Only systems without the shop allow it.
   * The app itself stays as it was signed.
   */
  private async layOut(signal?: AbortSignal): Promise<string | undefined> {
    const out = await this.shell(`su 0 sh -c 'D=$(ls -dt /data/app/*/*/ | head -1); D=\${D%/}; L=$D/lib/arm64; [ -f "$D/base.apk" ] || exit 1; if [ -z "$(ls "$L" 2>/dev/null)" ]; then mkdir -p "$L"; for A in "$D"/*.apk; do unzip -qjo "$A" "lib/arm64-v8a/*" -d "$L" 2>/dev/null; done; chown -R system:system "$D/lib"; chmod -R 755 "$D/lib"; restorecon -R "$D/lib"; fi; echo "at \${D##*/}"'`, 120_000, signal).catch(() => '')
    return /^at ([\w.]+)-/m.exec(out)?.[1]
  }
  /** What an app for ARM needs: the version of Android that would run it. */
  armSystem = () => armSystem(this.d.settings().sdk, this.kit)
  /** Changes to a version that runs apps for ARM, fetching it if needed, and starts its phone. Only after the user has agreed. */
  async takeArm(signal?: AbortSignal) {
    const to = await this.armSystem(), was = this.d.settings().system
    if (!to) throw new Error('No version of Android that runs apps for ARM can be had. Is there a connection to the internet?')
    const stop = () => this.cancel()
    signal?.addEventListener('abort', stop, { once: true })
    try {
      await this.stop(); this.set({ wants: undefined })
      await this.d.choose(to.id); await this.look()
      if (!this.kit) await this.setUp()
      if (!this.kit) throw new Error(this.state.error ?? 'It was stopped before everything was fetched.')
      signal?.throwIfAborted()
    } catch (e) { const { error } = this.state; await this.d.choose(was); await this.look(); this.set({ error }); throw e } finally { signal?.removeEventListener('abort', stop) }
    await this.start()
  }
  refuse() { this.set({ wants: undefined }) }

  /** Files between this computer and the phone. Folders of the phone end with a slash. */
  async put(file: string, to = DOWNLOADS, signal?: AbortSignal): Promise<string> {
    const at = phonePath(to.endsWith('/') ? to + path.basename(file) : to)
    await this.adb(['push', file, at], 600_000, signal)
    // Shows it to apps for pictures and files, which otherwise learn of it only later.
    await this.shell(`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d 'file://${at.replace(/[^\w./-]/g, (c) => encodeURIComponent(c).replace(/'/g, '%27'))}' >/dev/null`, undefined, signal).catch(() => {})
    return at
  }
  async fetch(from: string, to: string, signal?: AbortSignal) { await this.adb(['pull', phonePath(from), to], 600_000, signal) }
  private names = new Map<string, string>()
  /** What people call an app. Its own name is asked for once, and stands in when there is none. */
  async nameOfApp(app: string): Promise<string> { await this.learn([app]); return this.names.get(app) ?? app }
  private async learn(apps: string[]) {
    const fresh = apps.filter((a) => !this.names.has(a))
    if (!fresh.length || !this.on) return
    const { names } = await this.ask<{ names: Record<string, string> }>('names', { apps: fresh }).catch(() => ({ names: {} as Record<string, string> }))
    for (const a of fresh) this.names.set(a, (names[a] ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || a)
  }
  private packages = async () => (await this.shell('pm list packages -3')).split('\n').map((l) => l.replace('package:', '').trim()).filter(Boolean)
  /** Apps with an icon: package and the activity that opens. */
  async apps(signal?: AbortSignal): Promise<{ app: string; name: string; start: string }[]> {
    const out = await this.shell('cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER', undefined, signal)
    const all = [...new Map([...out.matchAll(/^\s+([\w.]+)\/(\S+)$/gm)].map((m) => [m[1]!, `${m[1]}/${m[2]}`]))]
    await this.learn(all.map(([app]) => app))
    return all.map(([app, start]) => ({ app, name: this.names.get(app) ?? app, start }))
  }

  /** Quarter turns that Android has given its screen, when it tells. */
  private turned?: number
  private pictures?: Pictures
  /** The window has drawn a picture, and can take another. */
  shown = () => this.pictures?.shown()
  /** The picture as it changes, for a window on this computer. Ends with the returned function, or when Android does. */
  async show(frame: (f: AndroidFrame) => void, ended: () => void): Promise<() => void> {
    if (!this.on) throw new Error('Android is not running.')
    const s = this.d.settings()
    let over = false, film: (() => void) | undefined
    const stop = () => { if (over) return; over = true; if (this.pictures === own) this.pictures = undefined; own?.close(); film?.(); ended() }
    // Emulators that cannot hand out pictures, or stop doing it, still have the video.
    const other = async () => { const end = await this.watch(frame, stop); if (over) end(); else film = end }
    let own: Pictures | undefined, begun = false
    try {
      if (this.turned === undefined) throw new Error('Nothing is known of turns.')
      own = await openPictures(this.control, this.notes(), { side: LONGEST[s.video], rate: s.fps < 60 ? s.fps : 0 }, (p) => frame({ at: Math.round(performance.now() * 1000), data: p.data, raw: { width: p.width, height: p.height, turned: this.turned ?? 0 } }), () => { if (!begun) return; this.watching--; if (!over && this.on) void other().catch(stop); else stop() })
      begun = true; this.watching++; this.pictures = own
    } catch (e) { console.warn('Android is shown as compressed video:', (e as Error).message); await other() }
    return stop
  }
  /** The same as compressed video, or the sound. */
  async watch(frame: (f: AndroidFrame) => void, ended: () => void, sound = false): Promise<() => void> {
    if (!this.on) throw new Error('Android is not running.')
    const s = this.d.settings(), video = sound ? 'video=false audio=true audio_codec=raw' : `audio=false video_bit_rate=${{ low: 2, normal: 6, high: 16 }[s.video]}000000 max_fps=${Math.round(s.fps)} max_size=${LONGEST[s.video]}`
    const id = randomInt(1, 0x7fffffff).toString(16).padStart(8, '0'), port = await onePort()
    ownPorts.add(port); this.watching++
    await this.adb(['forward', `tcp:${port}`, `localabstract:scrcpy_${id}`])
    const child = spawn(this.kit!.adb, ['-s', `127.0.0.1:${this.port + 1}`, 'shell', `CLASSPATH=${VIDEO} app_process / com.genymobile.scrcpy.Server ${SCRCPY} scid=${id} log_level=warn tunnel_forward=true control=false cleanup=false send_device_meta=false ${video}`], { env: { ...process.env, ...this.env }, windowsHide: true, stdio: 'ignore' })
    let socket: Socket | undefined, over = false
    const stop = () => { if (over) return; over = true; this.watching--; ownPorts.delete(port); socket?.destroy(); child.kill(); if (this.on) void this.adb(['forward', '--remove', `tcp:${port}`]).catch(() => {}); ended() }
    child.once('error', stop); child.once('exit', stop)
    try {
      // adb takes the connection before the program inside listens, so only the first byte counts.
      for (let i = 0; !socket; i++) {
        if (over || i > 60) throw new Error('The picture of Android did not come.')
        socket = await new Promise<Socket | undefined>((ok) => {
          const s = connect(port, '127.0.0.1').once('error', () => ok(undefined)).once('close', () => ok(undefined))
          s.once('readable', () => { const b = s.read(1) as Buffer | null; if (b) { s.removeAllListeners('close'); ok(s) } else ok(undefined) })
        })
        if (!socket) await nap(80)
      }
    } catch (e) { stop(); throw e }
    socket.on('error', stop); socket.on('close', stop)
    const split = frames(sound ? (f) => { if (!f.config) frame({ ...f, sound }) } : frame)
    socket.on('data', split); socket.resume()
    return stop
  }
}

/** Takes scrcpy's stream apart: four bytes for the kind of video, then packets with a head of twelve bytes. */
export function frames(got: (f: AndroidFrame) => void): (b: Buffer) => void {
  let rest: Buffer = Buffer.alloc(0), begun = false
  return (b) => {
    rest = rest.length ? Buffer.concat([rest, b]) : b
    if (!begun) { if (rest.length < 4) return; begun = true; rest = rest.subarray(4) }
    while (rest.length >= 12) {
      const flags = rest.readUInt32BE(0)
      // A new session, which only says how large the picture is now.
      if (flags & 0x80000000) { rest = rest.subarray(12); continue }
      const size = rest.readUInt32BE(8)
      if (rest.length < 12 + size) return
      got({ ...(flags & 0x40000000 && { config: true }), ...(flags & 0x20000000 && { key: true }), at: (flags & 0x1fffffff) * 2 ** 32 + rest.readUInt32BE(4), data: new Uint8Array(rest.subarray(12, 12 + size)) })
      rest = rest.subarray(12 + size)
    }
  }
}

const isFree = (port: number) => new Promise<boolean>((ok) => { const s = createServer().once('error', () => ok(false)).listen(port, '127.0.0.1', () => s.close(() => ok(true))) })
const onePort = () => new Promise<number>((ok, no) => { const s = createServer().once('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)) }) })
/** The emulator wants an even port and the one after it. Beyond those that Android Studio and adb look through. */
/** Begins anywhere, so that two that start at the same moment hardly ever take the same. */
async function pairOfPorts() { const first = Math.floor(Math.random() * 40); for (let i = 0; i < 40; i++) { const p = 5600 + ((first + i) % 40) * 2; if ((await isFree(p)) && (await isFree(p + 1))) return p } throw new Error('No port is free for Android.') }
