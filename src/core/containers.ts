import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { ContainerInfo, FileRule } from '../shared/types'
import { places } from './access'
import { ContainerPorts } from './containerPorts'
import { both, fillFrom, fullNames, ignoreFile, isRecipe, type Recipe, readRecipe, recipesIn, withFeatures } from './devcontainer'

/** What the container of a project is made from. */
export interface ContainerSpec {
  /** The name of an image, or a file of the project that describes one: ./Dockerfile or a devcontainer.json. */
  image: string
  /** Runs once, as the administrator in the container, when it is made. */
  setup?: string
  folders: string[]
  /** The user's rules about files, some of which hide them. */
  files: FileRule[]
  net: boolean
}
/** Runs commands in the container of a folder. */
export interface Inside { image: string; net: boolean; start(): Promise<void>; argv(command?: string, screen?: boolean, vars?: Record<string, string>): [string, string[]] }

export const containerProgram = (dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)): 'podman' | 'docker' | undefined =>
  (['podman', 'docker'] as const).find((p) => dirs.some((d) => existsSync(path.join(d, p)) || existsSync(path.join(d, `${p}.exe`))))

/** Docker looks for short names in its own library; podman wants to be told. */
export const fullName = (image: string) => {
  const [first, ...rest] = image.split('/')
  return rest.length && (/[.:]/.test(first!) || first === 'localhost') ? image : `docker.io/${rest.length ? '' : 'library/'}${image}`
}
export const isImage = (s: string) => /^[a-z0-9][a-z0-9._/:@-]*$/i.test(s) && s.length < 300
/** What a project is written in, as an image. */
export const suitable = (folder: string): string | undefined => recipesIn(folder).find((r) => !r.problem && r.file.endsWith('.json'))?.file ?? ([['package.json', 'node:lts'], ['pyproject.toml', 'python:3'], ['requirements.txt', 'python:3'], ['go.mod', 'golang:latest'], ['Cargo.toml', 'rust:latest'], ['CMakeLists.txt', 'gcc:latest']] as const).find(([f]) => existsSync(path.join(folder, f)))?.[1]
const quoted = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`
const digest = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 12)
const nameOf = (folder: string) => `zeroth-${path.basename(folder).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'project'}-${digest(path.resolve(folder)).slice(0, 8)}`
const keptOf = (name: string) => `localhost/${name}:kept`, builtOf = (name: string) => `localhost/${name}:built`
const pack = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64'), unpack = (s: string) => JSON.parse(Buffer.from(s, 'base64').toString()) as unknown

/** Waits forever, ends when told to, and clears up after programs that lost their parent. */
const WAIT = "trap 'exit 0' TERM INT; while :; do sleep 3600 & wait $!; done"
/** With bash where there is one. What the administrator made in the project goes to the user afterwards: with Docker it would be out of their reach. */
const RUN = `c=$1; own=$2; shift 2
if command -v bash >/dev/null 2>&1; then s=bash; else s=sh; fi
[ -n "$c" ] || exec "$s" -l
[ -n "$own" ] || exec "$s" -c "$c"
"$s" -c "$c"; code=$?
find "$@" -xdev -name .git -prune -o -user 0 -exec chown -h "$own" {} + 2>/dev/null
exit $code`
/** Ends everything that a command started. Ending the client leaves that running. */
const END = `for p in /proc/[0-9]*/environ; do tr '\\0' '\\n' <"$p" 2>/dev/null | grep -qx "HK_JOB=$1" && { d=\${p%/environ}; kill -9 "\${d#/proc/}" 2>/dev/null; }; done`

export function endJob([program, args]: [string, string[]]) {
  const at = args.findIndex((a) => a.startsWith('HK_JOB='))
  if (at < 0) return
  const name = args[args.indexOf('--') + 1]!
  execFile(program, ['exec', name, 'sh', '-c', END, 'sh', args[at]!.slice(7)], { timeout: 15_000, windowsHide: true }, () => {})
}

/** A separate copy keeps its history in the repository it was made from. */
const repoOf = (git: string) => { try { return /^gitdir: (.*?\/\.git)\/worktrees\//.exec(readFileSync(git, 'utf8'))?.[1] } catch { return undefined } }

interface RunOptions { timeout?: number; onLine?(l: string): void; env?: Record<string, string>; signal?: AbortSignal; /** Gives back what it said as errors, too. */ both?: boolean }
export function runContainer(program: string, args: string[], o: RunOptions = {}): Promise<string> {
  return new Promise((ok, no) => {
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, signal: o.signal, ...(o.env && { env: { ...process.env, ...o.env } }) })
    let out = '', err = ''
    const timer = o.timeout && setTimeout(() => child.kill('SIGKILL'), o.timeout)
    const tell = (d: Buffer) => { const l = d.toString().split(/[\r\n]+/).map((x) => x.trim()).filter(Boolean).at(-1); if (l) o.onLine?.(l.slice(0, 160)) }
    child.stdout.on('data', (d: Buffer) => { out = (out + d).slice(-200_000); tell(d) })
    child.stderr.on('data', (d: Buffer) => { err = (err + d).slice(-20_000); tell(d) })
    child.on('error', no)
    child.on('close', (code) => {
      if (timer) clearTimeout(timer)
      if (code === 0) return ok((o.both ? out + err : out).trim())
      const why = err.trim().split('\n').filter((l) => !/level=warning/.test(l)).slice(-4).join('\n')
      no(new Error(/permission denied.*docker.*sock|docker.*sock.*permission denied/is.test(err) ? 'Docker does not let this user in. Add the user to the group "docker", or install Podman.' : /cannot connect to the docker daemon|cannot connect to podman/i.test(err) ? `${program === 'docker' ? 'Docker' : 'Podman'} is not running.` : why || `${program} ended with code ${code}.`))
    })
  })
}

interface Shape { folders: string[]; net: boolean; covers: { path: string; access: string }[] }

/** One container for each folder that threads work in. It stays, with what was installed in it, until the user starts afresh. */
export class Containers {
  private making = new Map<string, Promise<void>>()
  private used = new Map<string, number>()
  private notes = new Map<string, string>()
  private tidy: ReturnType<typeof setInterval>
  private rootful?: Promise<boolean>
  readonly ports: ContainerPorts
  constructor(private deps: { emit(i: ContainerInfo & { folder: string }): void; /** Something of the user or the agent runs there. */ busy(folder: string): boolean; /** Ports that no container may take on this computer. */ reserved(): Set<number> }) {
    this.ports = new ContainerPorts({
      reserved: deps.reserved,
      argv: (folder, script, args) => { if (!this.used.has(folder) || this.making.has(folder)) return undefined; this.used.set(folder, Date.now()); return [this.program, ['exec', '-i', nameOf(folder), 'sh', '-c', script, 'sh', ...args]] },
      run: ([, args]) => this.run(args, { timeout: 10_000 }),
    })
    this.tidy = setInterval(() => { for (const [folder, at] of this.used) if (Date.now() - at > 3_600_000 && !deps.busy(folder)) void this.stop(folder).catch(() => {}) }, 300_000)
    this.tidy.unref()
  }

  private get program() {
    const p = containerProgram()
    if (!p) throw new Error('This project runs in a container, but neither Podman nor Docker is installed here.')
    return p
  }
  private run(args: string[], o: RunOptions = {}) { return runContainer(this.program, args, o) }
  private note(folder: string, state: ContainerInfo['state'], note?: string) {
    if (note) this.notes.set(folder, note); else this.notes.delete(folder)
    this.deps.emit({ folder, state, note })
  }

  async state(folder: string): Promise<ContainerInfo> {
    const program = containerProgram()
    if (!program) return { state: 'none' }
    if (this.making.has(folder)) return { program, state: 'making', note: this.notes.get(folder) }
    const [running, digest, ...rest] = (await this.run(['container', 'inspect', '--format', '{{.State.Running}} {{index .Config.Labels "zeroth.recipe"}} {{index .Config.Labels "zeroth.image"}}', nameOf(folder)], { timeout: 10_000 }).catch(() => '')).split(' ')
    const image = rest.join(' '), state = running === 'true' ? 'running' : running ? 'stopped' : 'none'
    let note: string | undefined
    if (running && isRecipe(image)) try { if (readRecipe(folder, image).digest !== digest) note = `${path.basename(image)} has changed since. Start afresh to use it.` } catch (e) { note = (e as Error).message }
    return { program, state, image, note, ports: state === 'running' ? [...(await this.ports.listening(folder)).keys()].sort((a, b) => a - b) : undefined }
  }

  /** Makes, renews or starts the container, whatever it needs. */
  start(folder: string, spec: ContainerSpec): Promise<void> {
    this.used.set(folder, Date.now())
    const now = this.making.get(folder)
    if (now) return now
    const work = this.make(folder, spec).finally(() => this.making.delete(folder))
    this.making.set(folder, work)
    return work
  }
  private async make(folder: string, spec: ContainerSpec) {
    if (process.platform === 'win32') throw new Error('Containers for projects do not work on Windows yet. Open the project in WSL instead.')
    if (!isRecipe(spec.image) && !isImage(spec.image)) throw new Error(`"${spec.image}" is not the name of an image.`)
    const program = this.program, name = nameOf(folder), base = digest([spec.image, spec.setup?.trim() ?? ''])
    const shape: Shape = { folders: spec.folders.filter((f) => existsSync(f)), net: spec.net, covers: places(spec.files, folder, [folder, ...spec.folders]).filter((p) => p.access !== 'write' && existsSync(p.path)) }
    const found = await this.run(['container', 'inspect', '--format', '{{.State.Running}} {{index .Config.Labels "zeroth.base"}} {{index .Config.Labels "zeroth.shape"}} {{index .Config.Labels "zeroth.start"}} {{index .Config.Labels "zeroth.recipe"}}', name], { timeout: 15_000 }).catch((e: Error) => { if (/not running|let this user in/.test(e.message)) throw e; return '' })
    let from = spec.image, again = false, start = '', recipe = ''
    if (found) {
      const [running, was, shaped, begin = '', digest = ''] = found.split(' ')
      start = begin; recipe = digest
      if (was === base && fits(unpack(shaped!) as Shape, shape)) {
        if (running !== 'true') { this.ports.close(folder); await this.run(['start', name], { timeout: 60_000 }); await this.begin(folder, start) }
        return
      }
      // Other folders or limits need another container. What was installed comes along; another image starts afresh.
      this.note(folder, 'making', 'Making the container again')
      if (was === base) { await this.run(['commit', '-q', name, keptOf(name)], { timeout: 600_000 }); from = keptOf(name); again = true }
      await this.run(['rm', '-f', name], { timeout: 60_000 })
    }
    let setup = spec.setup, vars: Record<string, string> = {}
    try {
      if (!again) {
        if (isRecipe(spec.image)) {
          const r = readRecipe(folder, spec.image), made = await this.construct(folder, r, spec, shape.covers.filter((c) => c.access === 'none').map((c) => c.path))
          from = made.image; setup = both(r.folder && r.folder !== folder ? `[ -e ${quoted(r.folder)} ] || { mkdir -p ${quoted(path.dirname(r.folder))} && ln -s ${quoted(folder)} ${quoted(r.folder)}; }` : undefined, made.setup, r.setup, spec.setup)
          start = pack(both(made.start, r.start) ?? ''); recipe = r.digest
          const own = Object.keys(r.env).length ? Object.fromEntries((JSON.parse(await this.run(['image', 'inspect', '--format', '{{json .Config.Env}}', from], { timeout: 15_000 })) as string[] ?? []).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])) : {}
          vars = fillFrom(r.env, own)
        } else from = await this.fetch(folder, spec.image)
      }
      const git = path.join(folder, '.git')
      await this.run(['run', '-d', '--name', name, '--hostname', 'container', '--label', `zeroth.folder=${folder}`, '--label', `zeroth.image=${spec.image}`, '--label', `zeroth.base=${base}`, '--label', `zeroth.shape=${pack(shape)}`, '--label', `zeroth.start=${start || pack('')}`, '--label', `zeroth.recipe=${recipe}`,
        // Labels of SELinux would keep the project out of reach.
        '--security-opt', 'no-new-privileges', '--security-opt', 'label=disable', '--cap-drop', 'MKNOD', '--cap-drop', 'SETFCAP', '--cap-drop', 'NET_RAW', '--cap-drop', 'AUDIT_WRITE', '--pids-limit', '4096', ...(shape.net ? [] : ['--network', 'none']),
        ...[folder, ...shape.folders].flatMap((d) => ['-v', `${d}:${d}`]),
        // Hooks and settings in .git would run on the computer itself later.
        ...[git, repoOf(git)].flatMap((g) => (g && existsSync(g) ? ['-v', `${g}:${g}:ro`] : [])),
        ...shape.covers.flatMap((p) => (p.access !== 'none' ? ['-v', `${p.path}:${p.path}:ro`] : statSync(p.path).isDirectory() ? ['--tmpfs', p.path] : ['-v', `/dev/null:${p.path}:ro`])),
        // Its files belong to somebody else there, which git would refuse.
        '-e', 'GIT_CONFIG_COUNT=1', '-e', 'GIT_CONFIG_KEY_0=safe.directory', '-e', 'GIT_CONFIG_VALUE_0=*',
        ...Object.entries(vars).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
        '-w', folder, '--user', '0', '--entrypoint', 'sh', from, '-c', WAIT], { timeout: 120_000 })
      if (!again && setup?.trim()) {
        this.note(folder, 'making', 'Running the setup')
        const [, args] = await this.argv(folder, setup)
        await this.run(args, { timeout: 1_800_000, onLine: (l) => this.note(folder, 'making', `Setup: ${l}`) })
      }
      await this.begin(folder, start)
    } catch (e) {
      // Half a container would pass for a whole one later. One with things in it is kept as an image and tried again.
      if (!again) await this.run(['rm', '-f', name], { timeout: 60_000 }).catch(() => {})
      this.note(folder, 'none', (e as Error).message)
      throw new Error(`The container could not be made. ${(e as Error).message}`)
    }
  }

  /** Runs what the project wants at each start. The container is of use without it, too. */
  private async begin(folder: string, start: string) {
    const command = start && String(unpack(start))
    if (!command) return this.note(folder, 'running')
    this.note(folder, 'making', 'Running the command for each start')
    const [, args] = await this.argv(folder, command)
    this.note(folder, 'running', await this.run(args, { timeout: 300_000 }).then(() => undefined, (e: Error) => `The command for each start failed: ${e.message}`))
  }
  /** An image under the name to use, downloaded if it is not here. */
  private async fetch(folder: string, image: string) {
    this.note(folder, 'making', `Looking for ${image}`)
    if (await this.run(['image', 'inspect', '--format', 'x', image], { timeout: 15_000 }).catch(() => '')) return image
    const from = this.program === 'podman' ? fullName(image) : image
    this.note(folder, 'making', `Downloading ${image}`)
    await this.run(['pull', from], { onLine: (l) => this.note(folder, 'making', `Downloading ${image}: ${l}`) })
    return from
  }
  /** Builds what the files of the project describe. The builder has the same limits: no hidden files, and internet only if the container has it. */
  private async construct(folder: string, r: Recipe, spec: ContainerSpec, hidden: string[]): Promise<{ image: string; setup?: string; start?: string }> {
    const podman = this.program === 'podman', to = builtOf(nameOf(folder)), temp = await mkdtemp(path.join(tmpdir(), 'zeroth-build-')), file = path.join(temp, 'Dockerfile')
    const build = async (context: string, more: string[] = []) => {
      this.note(folder, 'making', 'Building the image')
      await this.run(['build', '-f', file, '-t', to, ...(podman ? ['--ignorefile', `${file}.dockerignore`, '--security-opt', 'label=disable'] : ['--progress', 'plain']), ...(spec.net ? [] : ['--network', 'none']), ...more, context], { timeout: 3_600_000, env: { DOCKER_BUILDKIT: '1' }, onLine: (l) => this.note(folder, 'making', `Building: ${l}`) })
        .catch((e: Error) => { throw new Error(`The image could not be built.${spec.net ? '' : ' Internet is off for this container, so the build has none either.'} ${e.message}`) })
    }
    try {
      let image = to
      if (r.build) {
        const text = await readFile(r.build.file, 'utf8')
        await writeFile(file, podman ? fullNames(text, fullName) : text)
        await writeFile(`${file}.dockerignore`, ignoreFile(r.build, hidden))
        await build(r.build.context, [...Object.entries(r.build.args).flatMap(([k, v]) => ['--build-arg', `${k}=${v}`]), ...(r.build.target ? ['--target', r.build.target] : [])])
      } else {
        if (!isImage(r.image!)) throw new Error(`"${r.image}" is not the name of an image.`)
        image = await this.fetch(folder, r.image!)
      }
      if (!r.features.length) return { image }
      const more = await withFeatures(image, r, { project: folder, dir: path.dirname(path.join(folder, spec.image)), hidden, to: temp, tell: (s) => this.note(folder, 'making', s) })
      await writeFile(`${file}.dockerignore`, '')
      await build(temp)
      return { image: to, ...more }
    } finally { await rm(temp, { recursive: true, force: true }) }
  }

  /** Who should own what is made in the project: with Docker on Linux, the administrator in the container is the one of the computer. */
  private async owner() {
    if (process.platform !== 'linux' || containerProgram() !== 'docker') return ''
    this.rootful ??= this.run(['info', '--format', '{{.SecurityOptions}}'], { timeout: 10_000 }).then((s) => !/rootless/.test(s), () => true)
    return (await this.rootful) ? `${process.getuid!()}:${process.getgid!()}` : ''
  }
  private build(folder: string, own: string, folders: string[], command = '', screen = false, vars: Record<string, string> = {}): [string, string[]] {
    this.used.set(folder, Date.now())
    return [this.program, ['exec', screen ? '-it' : '-i', '-w', folder, '-e', `HK_JOB=${randomUUID().slice(0, 13)}`, ...(screen ? ['-e', 'TERM'] : []), ...Object.keys(vars).flatMap((k) => ['-e', k]), '--', nameOf(folder), 'sh', '-c', RUN, 'sh', command, own, folder, ...folders]]
  }
  private argv = async (folder: string, command: string) => this.build(folder, await this.owner(), [], command)

  inside(folder: string, spec: ContainerSpec): Inside {
    let own = ''
    return {
      image: spec.image, net: spec.net,
      start: async () => { await this.start(folder, spec); own = await this.owner() },
      argv: (command, screen, vars) => this.build(folder, own, spec.folders.filter((f) => existsSync(f)), command, screen, vars),
    }
  }

  async stop(folder: string) {
    this.used.delete(folder); this.ports.close(folder)
    await this.run(['stop', '-t', '3', nameOf(folder)], { timeout: 60_000 })
    this.note(folder, 'stopped')
  }
  /** The container and all that was installed in it. The files of the project stay. */
  async remove(folder: string) {
    await this.making.get(folder)?.catch(() => {})
    this.used.delete(folder); this.ports.close(folder)
    if (!containerProgram()) return
    const name = nameOf(folder)
    if ((await this.state(folder)).state !== 'none') await this.run(['rm', '-f', name], { timeout: 60_000 })
    for (const i of [keptOf(name), builtOf(name)]) await this.run(['rmi', i], { timeout: 60_000 }).catch(() => {})
    this.note(folder, 'none')
  }
  /** Leaves none running that this session used. */
  async close() {
    clearInterval(this.tidy); this.ports.close()
    await Promise.all([...this.used.keys()].map((f) => this.run(['stop', '-t', '1', nameOf(f)], { timeout: 8000 }).catch(() => {})))
  }
}

/** Whether a container can stay as it is. Hiding more than asked is fine, since threads with stricter rules share it. */
const fits = (is: Shape, wanted: Shape) => is.net === wanted.net && JSON.stringify(is.folders) === JSON.stringify(wanted.folders) && wanted.covers.every((w) => is.covers.some((c) => c.path === w.path && (c.access === w.access || c.access === 'none')))
