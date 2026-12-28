import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

// A container described by files of the project. They come from a repository or from the agent, so nothing in them may
// reach the computer: no folders from outside, no commands here, no further rights, no variables of the user.

export interface Recipe {
  image?: string
  build?: { file: string; context: string; args: Record<string, string>; target?: string }
  features: { ref: string; options: Record<string, string> }[]
  /** May name variables of the image as ${containerEnv:NAME}. */
  env: Record<string, string>
  /** Run once in the new container, and at each start. */
  setup?: string; start?: string
  /** Where the project is expected. */
  folder?: string
  /** What it asks for and does not get. */
  skips: string[]
  /** Changes when the files do. */
  digest: string
}
type Json = Record<string, any>

export const isRecipe = (image: string) => image.startsWith('./')
const NAMES = ['.devcontainer/devcontainer.json', '.devcontainer.json']

/** JSON with comments and commas at the end. */
export function parseJsonc(text: string): unknown {
  const plain = text.replace(/^\uFEFF/, '').replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : ' '))
  return JSON.parse(plain.replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, (m) => (m[0] === '"' ? m : '')))
}

const within = (project: string, file: string) => {
  const root = realpathSync(project), real = realpathSync(file)
  if (real !== root && !real.startsWith(root + path.sep)) throw new Error(`${path.relative(project, file)} is outside the project.`)
  return real
}
const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`
/** One after the other, up to the first that fails. */
const steps = (all: (string | undefined)[]) => { const some = all.filter((s): s is string => !!s?.trim()); return some.length ? some.map((s) => `(\n${s}\n)`).join(' && ') : undefined }
/** Written as a line for the shell, as a list of words, or as several of either. */
const command = (c: unknown): string | undefined => typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => quote(String(x))).join(' ') : c && typeof c === 'object' ? steps(Object.values(c).map(command)) : undefined
const texts = (o: unknown): Record<string, string> => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, v]) => /^[A-Za-z_][\w.-]*$/.test(k) && ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [k, String(v)]))
const once = (d: Json) => steps([d.onCreateCommand, d.updateContentCommand, d.postCreateCommand].map(command))

const NOT_TAKEN = ['mounts', 'workspaceMount', 'runArgs', 'privileged', 'capAdd', 'securityOpt', 'initializeCommand', 'postAttachCommand', 'remoteUser', 'containerUser', 'appPort']

/** `name` is the path in the project, beginning with ./ */
export function readRecipe(project: string, name: string): Recipe {
  const file = path.resolve(project, name)
  if (!existsSync(file)) throw new Error(`${name} is not there any more.`)
  within(project, file)
  const text = readFileSync(file, 'utf8'), digest = (...all: string[]) => createHash('sha256').update(all.join('\0')).digest('hex').slice(0, 12)
  if (!name.endsWith('.json')) return { build: { file, context: project, args: {} }, features: [], env: {}, skips: [], digest: digest(text) }
  let d: Json
  try { d = parseJsonc(text) as Json } catch (e) { throw new Error(`${name} cannot be read: ${(e as Error).message}`) }
  if (!d || typeof d !== 'object') throw new Error(`${name} is empty.`)
  if (d.dockerComposeFile) throw new Error(`${name} uses Docker Compose, which does not work here yet. Pick an image or a Dockerfile instead.`)
  const skips = new Set(NOT_TAKEN.filter((k) => d[k] !== undefined && !(/User$/.test(k) && d[k] === 'root') && !(Array.isArray(d[k]) && !d[k].length)))
  const base = path.basename(project), id = createHash('sha256').update(project).digest('hex').slice(0, 20)
  // The project has the same path inside and outside.
  const fill = (s: string) => s.replace(/\$\{(\w+)(?::(\w+)(?::([^}]*))?)?\}/g, (all, what: string, key?: string, other?: string) => {
    if (/^(local|container)WorkspaceFolder$/.test(what)) return project
    if (/^(local|container)WorkspaceFolderBasename$/.test(what)) return base
    if (what === 'devcontainerId') return id
    if (what === 'localEnv' || what === 'env') { skips.add(`\${localEnv:${key}}`); return other ?? '' }
    return all
  })
  const deep = (x: unknown): any => typeof x === 'string' ? fill(x) : Array.isArray(x) ? x.map(deep) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, deep(v)])) : x
  const from = path.dirname(file), b: Json = d.build ?? {}, dockerfile = b.dockerfile ?? d.dockerFile
  if (b.options?.length) skips.add('build.options')
  const taken = deep({ image: d.image, file: dockerfile, context: b.context ?? d.context ?? '.', args: b.args, target: b.target, env: d.containerEnv, remote: d.remoteEnv, features: d.features, folder: d.workspaceFolder,
    onCreateCommand: d.onCreateCommand, updateContentCommand: d.updateContentCommand, postCreateCommand: d.postCreateCommand, postStartCommand: d.postStartCommand }) as Json
  if (!taken.image && !taken.file) throw new Error(`${name} names neither an image nor a Dockerfile.`)
  const built = taken.file && { file: within(project, path.resolve(from, taken.file)), context: within(project, path.resolve(from, taken.context)), args: texts(taken.args), target: typeof taken.target === 'string' ? taken.target : undefined }
  return {
    image: built ? undefined : String(taken.image), build: built || undefined,
    features: Object.entries(taken.features ?? {}).map(([ref, o]) => ({ ref, options: typeof o === 'string' ? { version: o } : texts(o) })),
    env: { ...texts(taken.env), ...texts(taken.remote) }, setup: once(taken), start: command(taken.postStartCommand),
    folder: typeof taken.folder === 'string' && taken.folder.startsWith('/') ? taken.folder : `/workspaces/${base}`,
    skips: [...skips], digest: digest(text, built ? readFileSync(built.file, 'utf8') : ''),
  }
}

/** The files of a project that describe a container. */
export function recipesIn(project: string): { file: string; skips: string[]; problem?: string }[] {
  const deeper = (() => { try { return readdirSync(path.join(project, '.devcontainer'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => `.devcontainer/${e.name}/devcontainer.json`) } catch { return [] } })()
  return [...NAMES, ...deeper, 'Dockerfile', 'Containerfile'].filter((f) => existsSync(path.join(project, f))).slice(0, 12).map((f) => {
    try { return { file: `./${f}`, skips: readRecipe(project, `./${f}`).skips } } catch (e) { return { file: `./${f}`, skips: [], problem: (e as Error).message } }
  })
}

/** Names of images that Docker completes by itself, written out for Podman. */
export function fullNames(dockerfile: string, full: (image: string) => string): string {
  const stages = new Set(['scratch'])
  const name = (n: string) => (stages.has(n.toLowerCase()) || /^\d+$/.test(n) || n.startsWith('$') ? n : full(n))
  return dockerfile.split('\n').map((l) => {
    const m = /^(\s*FROM\s+(?:--\S+\s+)*)(\S+)(?:(\s+AS\s+)(\S+))?/i.exec(l)
    if (!m) return l.replace(/^(\s*COPY\s.*?--from=)(\S+)/i, (_, a: string, n: string) => a + name(n))
    const out = m[1]! + name(m[2]!) + l.slice(m[1]!.length + m[2]!.length)
    if (m[4]) stages.add(m[4].toLowerCase())
    return out
  }).join('\n')
}

/** What the builder does not get to see: what the project leaves out itself, and what the user hides from agents. */
export function ignoreFile(b: { file: string; context: string }, hidden: string[]): string {
  const own = [`${b.file}.dockerignore`, `${b.file}.containerignore`, path.join(b.context, '.containerignore'), path.join(b.context, '.dockerignore')].find((f) => existsSync(f))
  // The last word counts, so an exception in the project cannot bring them back.
  const covered = hidden.map((h) => path.relative(b.context, h)).filter((r) => r && !r.startsWith('..')).map((r) => r.replace(/[\\*?[\]!#]/g, '\\$&'))
  return `${own ? readFileSync(own, 'utf8') : ''}\n${covered.join('\n')}\n`
}

// Features: small archives with an install.sh, mostly from ghcr.io.
const run = promisify(execFile), MOST = 50e6
const plainRef = (ref: string) => ref.replace(/(@sha256:\w+|:[\w.-]+)$/, '')
async function get(url: string, headers: Record<string, string> = {}, again = true): Promise<Response> {
  if (!/^https:/.test(url)) throw new Error(`${url} is not an https address.`)
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) })
  const ask = res.status === 401 && again && res.headers.get('www-authenticate')
  if (ask) {
    const part = (k: string) => new RegExp(`${k}="([^"]*)"`).exec(ask)?.[1], realm = part('realm')
    if (realm) {
      const { token } = (await (await get(`${realm}?${new URLSearchParams({ service: part('service') ?? '', scope: part('scope') ?? '' })}`, {}, false)).json()) as { token?: string }
      if (token) return get(url, { ...headers, authorization: `Bearer ${token}` }, false)
    }
  }
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`)
  return res
}
async function archive(ref: string, to: string, project: string, dir: string, hidden: string[]) {
  if (ref.startsWith('./')) {
    const own = within(path.join(project, '.devcontainer'), path.resolve(dir, ref))
    if (own === realpathSync(path.join(project, '.devcontainer'))) throw new Error('It has to be a folder of its own.')
    return void await run('tar', ['-cf', to, ...hidden.map((h) => path.relative(own, h)).filter((r) => r && !r.startsWith('..')).map((r) => `--exclude=./${r}`), '-C', own, '.'])
  }
  let data: Buffer
  if (/^https:/.test(ref)) data = Buffer.from(await (await get(ref)).arrayBuffer())
  else {
    const m = /^([\w.-]+(?::\d+)?)\/([\w./-]+?)(?:@(sha256:\w+)|:([\w.-]+))?$/.exec(ref)
    if (!m || !/[.:]/.test(m[1]!)) throw new Error('Its name is not known.')
    const at = `https://${m[1]}/v2/${m[2]}`, manifest = (await (await get(`${at}/manifests/${m[3] ?? m[4] ?? 'latest'}`, { accept: 'application/vnd.oci.image.manifest.v1+json' })).json()) as { layers?: { digest: string; size: number }[] }, layer = manifest.layers?.[0]
    if (!layer || layer.size > MOST) throw new Error('It is empty or too large.')
    data = Buffer.from(await (await get(`${at}/blobs/${layer.digest}`)).arrayBuffer())
    if (`sha256:${createHash('sha256').update(data).digest('hex')}` !== layer.digest) throw new Error('It arrived damaged.')
  }
  if (data.length > MOST) throw new Error('It is too large.')
  await writeFile(to, data)
}

/** Fetches features into a folder and writes the Dockerfile that installs them. Returns it with the commands they bring. */
export async function withFeatures(from: string, r: Recipe, o: { project: string; dir: string; hidden: string[]; to: string; tell(s: string): void }) {
  interface Got { ref: string; options: Record<string, string>; file: string; meta: Json; needs: string[]; after: string[] }
  const got = new Map<string, Got>()
  const add = async (ref: string, options: Record<string, string>) => {
    if (got.has(plainRef(ref))) return
    if (got.size > 30) throw new Error('These are too many features.')
    o.tell(`Fetching ${plainRef(ref).split('/').pop()}`)
    const file = `f${got.size}.tar`, to = path.join(o.to, file)
    try {
      await archive(ref, to, o.project, o.dir, o.hidden)
      const read = (name: string) => run('tar', ['-xOf', to, name], { maxBuffer: 5e6 }).then((x) => x.stdout)
      const meta = parseJsonc(await read('./devcontainer-feature.json').catch(() => read('devcontainer-feature.json'))) as Json, deps = Object.entries(meta.dependsOn ?? {})
      got.set(plainRef(ref), { ref, options, file, meta, needs: deps.map(([k]) => plainRef(k)), after: (meta.installsAfter ?? []).map(plainRef) })
      for (const [k, v] of deps) await add(k, typeof v === 'string' ? { version: v } : texts(v))
    } catch (e) { throw /^The feature /.test((e as Error).message) ? e : new Error(`The feature ${ref} could not be fetched: ${(e as Error).message}`) }
  }
  for (const f of r.features) await add(f.ref, f.options)
  const left = [...got.entries()], done: Got[] = [], ready = (names: string[]) => names.every((n) => !left.some(([k]) => k === n))
  while (left.length) {
    let i = left.findIndex(([, g]) => ready(g.needs) && ready(g.after))
    if (i < 0) i = Math.max(0, left.findIndex(([, g]) => ready(g.needs)))
    done.push(left.splice(i, 1)[0]![1])
  }
  const lines = [`FROM ${from}`, 'USER root']
  for (const [i, g] of done.entries()) {
    const defaults = Object.fromEntries(Object.entries((g.meta.options ?? {}) as Record<string, Json>).map(([k, v]) => [k, v?.default ?? '']))
    const vars = { ...Object.fromEntries(Object.entries({ ...texts(defaults), ...g.options }).map(([k, v]) => [k.replace(/[^\w]/g, '_').replace(/^[\d_]+/g, '_').toUpperCase(), v])), _REMOTE_USER: 'root', _CONTAINER_USER: 'root', _REMOTE_USER_HOME: '/root', _CONTAINER_USER_HOME: '/root' }
    await writeFile(path.join(o.to, `${g.file}.env`), Object.entries(vars).map(([k, v]) => `export ${k}=${quote(v)}\n`).join(''))
    // The image completes ${PATH} and the like.
    for (const [k, v] of Object.entries(texts(g.meta.containerEnv))) lines.push(`ENV ${k}="${v.replace(/[\r\n]+/g, ' ').replace(/["\\]/g, '\\$&')}"`)
    const at = `/tmp/zeroth-feature-${i}`
    lines.push(`ADD ${g.file} ${at}/`, `COPY ${g.file}.env ${at}/devcontainer-features.env`, `RUN cd ${at} && . ./devcontainer-features.env && chmod +x install.sh && ./install.sh && rm -rf ${at}`)
  }
  await writeFile(path.join(o.to, 'Dockerfile'), `${lines.join('\n')}\n`)
  return { setup: steps(done.map((g) => once(g.meta))), start: steps(done.map((g) => command(g.meta.postStartCommand))) }
}
export const both = (...all: (string | undefined)[]) => steps(all)
/** Fills in what the image itself sets. */
export const fillFrom = (env: Record<string, string>, image: Record<string, string>) => Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v.replace(/\$\{containerEnv:(\w+)(?::([^}]*))?\}/g, (_, n: string, other?: string) => image[n] ?? other ?? '')]))
