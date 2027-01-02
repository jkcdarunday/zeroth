import { ownFolder } from '../core/folder'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { type CoreApi, type Host, createHost } from '../core/host'
import { Store } from '../core/store'
import { Wire } from '../core/wire'
import { startRelay } from '../core/relay'
import { VERSION } from '../shared/version'
import type { ApprovalMode, EngineEvent, ImageData, ModelRef, ReasoningEffort, Settings } from '../shared/types'

const HELP = `Zeroth without a window

  0th run [options] "what to do"     do it and print the last answer; "-" reads it from standard input
  0th review [options] [base]        review uncommitted changes, or those since a branch or commit
  0th threads [options]              list earlier runs in this folder
  0th models [options]               list the models that can be reached
  0th relay [--port N]               help phones reach your computer where no direct way opens, see docs/ANDROID.md
  0th serve [options]                take calls as JSON lines on standard input, see docs/PROGRAMS.md

  -C, --cwd DIR          folder to work in (default: the current one)
  -m, --model NAME       model, or server/model
      --server URL       use this server (llama-server or anything with the OpenAI interface)
  -p, --permissions MODE read-only, ask, auto (default), review, never or full; what would ask is refused, since nobody is there
      --profile NAME     permissions under a name, from the settings
  -e, --effort LEVEL     none, low, medium, high or xhigh
  -a, --agent NAME       work as an agent from .agents/agents
  -i, --image FILE       send a picture along (repeatable)
  -c, --continue [ID]    go on with the last run of this folder, or with one by its id
  -w, --worktree         work in a separate copy of the repository
      --goal             keep working until the task is met
      --schema FILE      the result has to follow this JSON Schema
  -o, --output FILE      also write the result there
      --json             print every event as a line of JSON
      --settings FILE    settings to use (default: those of the app)
      --timeout MINUTES  give up after this long
  -v, --version          print the version

It leaves with 0 when it finished, 1 when it failed, and 2 when it was called wrongly.`

const MODES: ApprovalMode[] = ['read-only', 'ask', 'auto', 'review', 'never', 'full']

/** Where the app keeps its settings. */
function appSettings(): string {
  const base = process.platform === 'win32' ? process.env.APPDATA ?? path.join(homedir(), 'AppData', 'Roaming') : process.platform === 'darwin' ? path.join(homedir(), 'Library', 'Application Support') : process.env.XDG_CONFIG_HOME ?? path.join(homedir(), '.config')
  return path.join(process.env.ZEROTH_DATA_DIR ?? ownFolder(base, 'settings.json'), 'settings.json')
}

class Misuse extends Error {}

export async function cli(argv: string[]): Promise<number> {
  const say = (s: string) => process.stderr.write(`${s}\n`)
  let host: Host | undefined
  // Only results go to standard output.
  console.log = console.info = console.warn = console.error
  try {
    // "--continue" may stand alone, which parseArgs does not know.
    argv = argv.flatMap((a, i) => ((a === '-c' || a === '--continue') && !/^[0-9a-f]{6,}/.test(argv[i + 1] ?? '') ? ['--continue=last'] : [a]))
    let parsed
    try {
      parsed = parseArgs({ args: argv, allowPositionals: true, options: {
        cwd: { type: 'string', short: 'C' }, model: { type: 'string', short: 'm' }, server: { type: 'string' }, permissions: { type: 'string', short: 'p' }, profile: { type: 'string' }, effort: { type: 'string', short: 'e' }, agent: { type: 'string', short: 'a' },
        image: { type: 'string', short: 'i', multiple: true }, continue: { type: 'string', short: 'c' }, worktree: { type: 'boolean', short: 'w' }, goal: { type: 'boolean' }, schema: { type: 'string' }, output: { type: 'string', short: 'o' },
        json: { type: 'boolean' }, settings: { type: 'string' }, timeout: { type: 'string' }, port: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
      } })
    } catch (e) { throw new Misuse((e as Error).message) }
    const { values: o, positionals: [command, ...words] } = parsed
    if (o.version) { process.stdout.write(`${VERSION}\n`); return 0 }
    if (o.help || !command || command === 'help') { process.stdout.write(`${HELP}\n`); return o.help || command ? 0 : 2 }
    if (!['run', 'review', 'threads', 'models', 'serve', 'relay'].includes(command)) throw new Misuse(`There is no command "${command}".`)
    if (command === 'relay') {
      const port = Number(o.port ?? 49737)
      if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Misuse('--port must be a number from 1 to 65535.')
      const relay = await startRelay({ file: path.join(ownFolder(homedir(), 'cli', '.'), 'relay.key'), port }).catch((e: NodeJS.ErrnoException) => { throw e.code === 'EADDRINUSE' || /address already in use/i.test(e.message) ? new Error(`UDP port ${port} is in use, perhaps by Zeroth itself. Choose another with --port.`) : e })
      process.stdout.write(`${relay.key}\n`)
      say(`This relay runs on UDP port ${port}, which has to be open to the internet. On your computer, put the key above into Settings, Connections, Relay.`)
      await new Promise((end) => { process.once('SIGINT', end); process.once('SIGTERM', end) })
      await relay.stop()
      return 0
    }
    const mode = (o.permissions ?? 'auto') as ApprovalMode
    if (!MODES.includes(mode)) throw new Misuse(`--permissions must be one of: ${MODES.join(', ')}`)
    const cwd = path.resolve(o.cwd ?? '.')
    if (!existsSync(cwd)) throw new Misuse(`There is no folder ${cwd}.`)
    const schema = o.schema ? JSON.parse(await readFile(o.schema, 'utf8')) as object : undefined

    // Its own folder, so that it can run beside the app.
    const data = process.env.ZEROTH_CLI_DIR ?? path.join(ownFolder(homedir(), 'cli', '.'), 'cli')
    await mkdir(data, { recursive: true, mode: 0o700 })
    const from = o.settings ?? appSettings()
    if (o.settings && !existsSync(from)) throw new Misuse(`There is no file ${from}.`)
    const taken = existsSync(from) ? JSON.parse(readFileSync(from, 'utf8')) as Partial<Settings> : {}
    if (o.server) taken.providers = [{ id: 'server', name: 'server', kind: 'llama-server', options: { baseUrl: o.server, apiKey: process.env.ZEROTH_API_KEY } }]
    // Nothing that acts by itself, and nothing that belongs to a window.
    Object.assign(taken, { tasks: [], importFrom: [], sshHosts: [], devices: [], compressHistory: false, archiveAfter: 0, remoteControl: { on: false, address: '127.0.0.1', port: 47800, https: false, cert: '', key: '', may: [] }, channels: [], memories: { use: false, create: false, tools: false } })
    delete (taken as { chatsFolder?: string }).chatsFolder
    // Naming a folder here is the word that it can be trusted.
    taken.projects = { ...taken.projects, [cwd]: { actions: [], ...taken.projects?.[cwd], trust: taken.projects?.[cwd]?.trust ?? 'yes' } }
    if (JSON.stringify(taken).includes('"sealed:')) say('Keys that the app keeps in the keyring are missing here. Give one with ZEROTH_API_KEY and --server, or a command for the key in the settings.')
    await new Store(data).saveSettings(taken as Settings)

    const listeners = new Set<(e: EngineEvent) => void>()
    let wire: Wire | undefined
    host = await createHost(data, { emit: (e) => { wire?.event(e); for (const f of listeners) f(e) }, openUrl: () => {} })
    const h = host, { engine, api } = h

    if (command === 'serve') {
      await new Promise<void>((end) => {
        wire = new Wire(process.stdin, process.stdout, {
          call: (method, args) => { if (!Object.hasOwn(api, method)) throw new Error(`Unknown request: ${method}`); return (api[method as keyof CoreApi] as (...a: unknown[]) => Promise<unknown>)(...args) },
          end,
        })
        wire.event({ type: 'ready' })
      })
      return 0
    }
    if (command === 'threads') {
      for (const t of engine.listThreads().filter((x) => x.project === cwd && !x.parentId)) process.stdout.write(o.json ? `${JSON.stringify(t)}\n` : `${t.id.slice(0, 8)}  ${new Date(t.updatedAt).toISOString().slice(0, 16).replace('T', ' ')}  ${t.title}\n`)
      return 0
    }
    const all: ModelRef[] = []
    for (const p of engine.settings.providers) await engine.listModels(p.id).then((l) => all.push(...l.map((m) => ({ providerId: p.id, model: m.id }))), (e: Error) => { if (command === 'models' || engine.settings.providers.length === 1) say(`${p.name}: ${e.message}`) })
    if (command === 'models') { for (const m of all) process.stdout.write(`${m.providerId}/${m.model}\n`); return all.length ? 0 : 1 }

    const usual = engine.settings.defaultModel
    const model = o.model ? all.find((m) => m.model === o.model || `${m.providerId}/${m.model}` === o.model) ?? all.find((m) => m.model.includes(o.model!)) : all.find((m) => m.model === usual?.model && m.providerId === usual.providerId) ?? all[0]
    if (!model) throw new Error(o.model ? `No server has a model "${o.model}".` : 'No model can be reached. Start a model server, or name one with --server.')

    let prompt = command === 'review' ? `/review ${words.join(' ')}`.trim() : words.join(' ')
    if (command === 'run' && (prompt === '-' || (!prompt && !process.stdin.isTTY))) {
      const chunks: Buffer[] = []
      for await (const c of process.stdin) chunks.push(c as Buffer)
      prompt = Buffer.concat(chunks).toString('utf8')
    }
    if (!prompt.trim()) throw new Misuse('Say what to do, for example: 0th run "Fix the failing test"')
    if (o.goal) prompt = `/goal ${prompt}`
    const images: ImageData[] = await Promise.all((o.image ?? []).map(async (f) => ({ mime: ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4' } as Record<string, string>)[path.extname(f).toLowerCase()] ?? 'image/png', base64: (await readFile(f)).toString('base64') })))

    const mine = engine.listThreads().filter((x) => x.project === cwd && !x.parentId)
    const earlier = o.continue === 'last' ? mine[0] : o.continue ? mine.find((x) => x.id.startsWith(o.continue!)) : undefined
    if (o.continue && !earlier) throw new Error('There is no such earlier run in this folder.')
    const id = earlier?.id ?? (await engine.createThread(cwd, { worktree: o.worktree, withChanges: true })).id
    engine.updateThread(id, { model, approvalMode: mode, ...(o.effort && { effort: o.effort as ReasoningEffort }) })
    if (o.profile) {
      const p = engine.settings.profiles.find((x) => x.name === o.profile || x.id === o.profile)
      if (!p) throw new Misuse(`There is no profile "${o.profile}".`)
      engine.updateThread(id, { profile: p.id, ...(!o.permissions && { approvalMode: p.mode }) })
    }
    if (o.agent) await engine.setRole(id, o.agent)

    let failure: string | undefined, line = false, began = false
    const ended = new Promise<void>((done) => listeners.add((e) => {
      if (o.json) process.stdout.write(`${JSON.stringify(e)}\n`)
      if (!('threadId' in e) || e.threadId !== id) return
      began ||= engine.isRunning(id)
      if (e.type === 'error') failure = e.message
      else if (e.type === 'delta' && e.kind === 'text' && !o.json && process.stderr.isTTY) { process.stderr.write(e.delta); line = true }
      else if (e.type === 'status' && e.status === 'tool' && !o.json) { say(`${line ? '\n' : ''}· ${e.detail ?? ''}`); line = false }
      else if (e.type === 'status' && e.status === 'idle' && began && !engine.isRunning(id)) done()
    }))
    const stop = () => engine.stop(id)
    process.on('SIGINT', stop); process.on('SIGTERM', stop)
    const minutes = Number(o.timeout), late = minutes > 0 ? setTimeout(() => { failure = `It took longer than ${minutes} minutes.`; stop() }, minutes * 60_000) : undefined
    const before = engine.getThread(id).messages.length
    await engine.send(id, prompt, images, { unattended: true })
    if (engine.isRunning(id)) await ended
    clearTimeout(late)
    if (line) say('')
    const t = engine.getThread(id)
    if (failure) { say(`Failed: ${failure}`); say(`Go on with: 0th run --continue ${id.slice(0, 8)} "…"`); return 1 }
    const findings = command === 'review' ? (t.findings ?? []).map((f) => `${f.file}:${f.line} (${f.severity}) ${f.text}`).join('\n') : ''
    const said = t.messages.slice(before).findLast((m) => m.role === 'assistant' && m.text.trim())?.text.trim() ?? ''
    const result = schema ? JSON.stringify(await engine.structured(id, schema, new AbortController().signal), null, 2) : [said, findings].filter(Boolean).join('\n\n')
    if (o.output) writeFileSync(o.output, `${result}\n`)
    process.stdout.write(o.json ? `${JSON.stringify({ type: 'result', threadId: id, workspace: t.workspace, result: schema ? JSON.parse(result) : result, findings: command === 'review' ? t.findings ?? [] : undefined, goal: t.goal?.status, usage: t.usage })}\n` : `${result}\n`)
    if (t.worktree) say(`The changes are in ${t.workspace}`)
    return o.goal && t.goal?.status !== 'met' ? 1 : 0
  } catch (e) {
    say((e as Error).message)
    if (e instanceof Misuse) { say('See 0th --help.'); return 2 }
    return 1
  } finally {
    await Promise.race([host?.close().catch(() => {}), new Promise((r) => setTimeout(r, 4000))])
  }
}
