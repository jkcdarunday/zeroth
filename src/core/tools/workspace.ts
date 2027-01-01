import { officeKind, officeText } from '../../shared/office'
import { pdfText } from '../pdf'
import { gitTool } from '../windows'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { PlanStep } from '../../shared/types'
import { countLines } from '../../shared/lines'
import { IMAGE_TYPES } from '../files'
import { closest, find } from './match'
import { locate } from './paths'
import { commandEnv, agentShell, exec, onlyWrites, sandboxArgv, sandboxAvailable, type SandboxLevel } from './sandbox'
import { isPrivate } from '../privateFiles'
import { onlyLooks } from '../looks'
import { suggestRule } from '../rules'
import { type Tool, type ToolContext, clip, optNum, str } from './types'
import { askForAdb, goesAround, noOtherPhone } from '../android/around'

const s = (description: string) => ({ type: 'string', description })
const n = (description: string) => ({ type: 'number', description })

/** Applies the approval policy to a file write and returns the resolved path. */
export async function authorizeWrite(ctx: ToolContext, target: string, detail: string): Promise<{ abs: string; rel: string }> {
  if (ctx.mode === 'read-only') throw new Error('This thread is read-only or in plan mode; files cannot be changed.')
  const { abs, inside, rel, git } = await locate(ctx.workspace, target, ctx.folders)
  const own = ctx.access(abs)
  if (own === 'none' || own === 'read') throw new Error(`The user's rules do not let you change ${rel}.`)
  const guarded = !inside || git || (isPrivate(abs) && !own)
  if (ctx.mode === 'ask' || guarded) {
    await ctx.approve(`${inside ? 'Edit' : 'Edit outside the workspace:'} ${rel}`, detail, { always: ctx.inside && ctx.mode === 'full' && !inside, session: guarded ? { key: `edit ${abs}`, label: 'Allow changes to this file in this thread' } : { key: 'edits', label: 'Allow all edits in this thread' } })
  }
  return { abs, rel }
}

/** Applies the approval policy to reading a file or folder. */
async function authorizeRead(ctx: ToolContext, abs: string, inside: boolean, title: string) {
  const own = ctx.access(abs)
  if (own === 'none') throw new Error(`The user's rules do not let you read ${abs}.`)
  if (own || inside || (ctx.mode === 'full' && !ctx.inside)) return
  await ctx.approve(`${title} ${abs}`, abs, { always: ctx.inside && ctx.mode === 'full', session: { key: `read ${path.dirname(abs)}`, label: 'Allow reading this folder in this thread' } })
}

/** A file that a tool hands on as it is, under the same rules as reading it. */
export async function readable(ctx: ToolContext, target: string): Promise<{ abs: string; rel: string }> {
  const { abs, inside, rel } = await locate(ctx.workspace, target, ctx.folders)
  await authorizeRead(ctx, abs, inside, 'Read outside the workspace:')
  if (inside && isPrivate(abs) && !ctx.access(abs) && ctx.mode !== 'full') await ctx.approve(`Read the private file ${rel}`, abs)
  return { abs, rel }
}

const readTool: Tool = {
  name: 'read_file',
  description: 'Read a file. Text is returned with line numbers, a PDF as its text; images are shown to you.',
  parameters: {
    type: 'object',
    properties: { path: s('Path, relative to the workspace'), offset: n('First line, from 1'), limit: n('Max lines (default 800)') },
    required: ['path'],
  },
  async run(args, ctx) {
    const { abs, inside, rel } = await locate(ctx.workspace, str(args, 'path'), ctx.folders)
    await authorizeRead(ctx, abs, inside, 'Read outside the workspace:')
    if (inside && isPrivate(abs) && !ctx.access(abs) && ctx.mode !== 'full') await ctx.approve(`Read the private file ${rel}`, abs)
    const mime = IMAGE_TYPES[path.extname(abs).toLowerCase()]
    const data = await readFile(abs)
    if (mime) return { text: `Image ${rel} (${data.length} bytes)`, images: [{ mime, base64: data.toString('base64') }] }
    const pages = data.subarray(0, 5).toString() === '%PDF-' ? await pdfText(data).catch((e: Error) => { throw new Error(`${rel} could not be read as a PDF: ${e.message}`) }) : undefined
    if (pages && !pages.some(Boolean)) return { text: `${rel} is a PDF of ${pages.length} pages without text, probably a scan.`, isError: true }
    const office = officeKind(abs) ? await officeText(abs, data).catch((e: Error) => { throw new Error(`${rel} could not be read: ${e.message}`) }) : undefined
    if (!pages && office === undefined && data.subarray(0, 8000).includes(0)) return { text: `${rel} is a binary file (${data.length} bytes)`, isError: true }
    const lines = (pages ? pages.map((p, i) => `[Page ${i + 1}]\n${p}`).join('\n\n') : office ?? data.toString('utf8')).split('\n')
    const start = Math.max(1, optNum(args, 'offset') ?? 1)
    const slice = lines.slice(start - 1, start - 1 + (optNum(args, 'limit') ?? 800))
    const end = start + slice.length - 1
    const more = end < lines.length ? `\n[lines ${start}-${end} of ${lines.length}; use offset to continue]` : ''
    return { text: clip(slice.map((l, i) => `${start + i}\t${l}`).join('\n'), 60_000) + more }
  },
}

const writeTool: Tool = {
  name: 'write_file',
  description: 'Create a file or replace its whole content. Use edit_file for small changes.',
  parameters: { type: 'object', properties: { path: s('Path, relative to the workspace'), content: s('Full content') }, required: ['path', 'content'] },
  async run(args, ctx) {
    const content = str(args, 'content')
    const { abs, rel } = await authorizeWrite(ctx, str(args, 'path'), clip(content, 6000))
    const before = await readFile(abs, 'utf8').catch(() => '')
    await mkdir(path.dirname(abs), { recursive: true })
    await writeFile(abs, content)
    return { text: `Wrote ${rel} (${content.split('\n').length} lines)`, lines: countLines(before, content) }
  },
}

const editTool: Tool = {
  name: 'edit_file',
  description: 'Replace exact text in a file. old_text must match exactly, including indentation, and occur once unless replace_all is true. Do not include line numbers.',
  parameters: {
    type: 'object',
    properties: {
      path: s('Path, relative to the workspace'), old_text: s('Text to find'), new_text: s('Replacement'),
      replace_all: { type: 'boolean', description: 'Replace every occurrence' },
    },
    required: ['path', 'old_text', 'new_text'],
  },
  async run(args, ctx) {
    const oldText = str(args, 'old_text'), newText = str(args, 'new_text'), target = str(args, 'path')
    if (!oldText) throw new Error('old_text is empty; use write_file to create a file.')
    const { abs } = await locate(ctx.workspace, target, ctx.folders)
    const before = await readFile(abs, 'utf8')
    const { found, how } = find(before, oldText, newText), count = found.length
    if (count === 0) {
      const near = closest(before, oldText)
      throw new Error(`old_text was not found.${near ? ` The closest text is in lines ${near.from}-${near.to}:\n${clip(near.text, 4000)}\nCopy old_text from there, if that is what you mean.` : ' Read the file again and copy the text exactly.'}`)
    }
    if (count > 1 && args.replace_all !== true) {
      throw new Error(`old_text occurs ${count} times. Include more surrounding lines, or set replace_all.`)
    }
    // What really goes away and comes in, which can differ a little from what the model wrote.
    const { start, end, text } = found[0]!, diff = [...before.slice(start, end).split('\n').map((l) => `- ${l}`), ...text.split('\n').map((l) => `+ ${l}`)].join('\n')
    const { rel } = await authorizeWrite(ctx, target, clip(diff, 6000))
    const after = found.reduceRight((s, f) => s.slice(0, f.start) + f.text + s.slice(f.end), before)
    await writeFile(abs, after)
    return { text: `Edited ${rel} (${count} replacement${count > 1 ? 's' : ''}${how ? `; old_text differed from the file in ${how}, which was overlooked` : ''})`, lines: countLines(before, after) }
  },
}

const listTool: Tool = {
  name: 'list_dir',
  description: 'List a directory in the workspace.',
  parameters: { type: 'object', properties: { path: s('Directory (default: workspace root)') } },
  async run(args, ctx) {
    const { abs, inside, rel } = await locate(ctx.workspace, args.path === undefined ? '.' : str(args, 'path'), ctx.folders)
    await authorizeRead(ctx, abs, inside, 'List outside the workspace:')
    const entries = await readdir(abs, { withFileTypes: true })
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    const rows = await Promise.all(entries.slice(0, 400).map(async (e) => {
      if (e.isDirectory()) return `${e.name}/`
      const size = await stat(path.join(abs, e.name)).then((st) => st.size, () => 0)
      return `${e.name}  (${size} B)`
    }))
    if (entries.length > 400) rows.push(`[${entries.length - 400} more]`)
    return { text: rows.join('\n') || '(empty)' }
  },
}

const searchTool: Tool = {
  name: 'search',
  description: 'Search file contents in the workspace with a regular expression (ripgrep).',
  parameters: {
    type: 'object',
    properties: { pattern: s('Regular expression'), path: s('File or directory to search'), glob: s('Filter such as *.ts') },
    required: ['pattern'],
  },
  async run(args, ctx) {
    const { abs, inside, rel } = await locate(ctx.workspace, args.path === undefined ? '.' : str(args, 'path'), ctx.folders)
    await authorizeRead(ctx, abs, inside, 'Search outside the workspace:')
    if (ctx.mode !== 'full' && isPrivate(abs)) throw new Error('This is a private file. Use read_file, which asks the user.')
    const pattern = str(args, 'pattern'), where = inside ? rel : abs
    const rg = ['--line-number', '--no-heading', '--with-filename', '--null', '--color=never', '--max-columns=300', '--max-count=50']
    if (args.glob !== undefined) rg.push('--glob', str(args, 'glob'))
    const opts = { cwd: ctx.workspace, signal: ctx.signal, timeoutMs: 30_000 }
    const r = await exec(['rg', [...rg, '-e', pattern, '--', where]], opts).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e
      const include = args.glob === undefined ? [] : [`--include=${str(args, 'glob')}`]
      return exec([gitTool('grep'), ['-rnIEHZ', '--exclude-dir=.git', '--exclude-dir=node_modules', ...include, '-e', pattern, '--', where]], opts)
    })
    if (r.code === 1) return { text: 'No matches.' }
    // The file name ends with a null byte, so private files can be told apart whatever the line says.
    const lines = r.output.split('\n').flatMap((line) => {
      const at = line.indexOf('\0')
      if (at < 0) return /^(rg|grep): /.test(line) ? [line] : []
      const file = line.slice(0, at)
      return ctx.mode !== 'full' && (isPrivate(file) || ctx.access(path.resolve(ctx.workspace, file)) === 'none') ? [] : [`${file}:${line.slice(at + 1)}`]
    })
    return { text: clip(lines.join('\n')) || 'No matches.', isError: r.code !== 0 }
  },
}

/** Applies command rules and the approval policy, and returns the sandbox to run in. */
export async function authorizeCommand(ctx: ToolContext, command: string, outside: boolean, reason?: unknown): Promise<SandboxLevel> {
  const available = ctx.inside || (await sandboxAvailable())
  const { is: ruling, reason: told } = ctx.decideCommand(command)
  if (ruling === 'deny') throw new Error(`The user has blocked this command with a rule. Do not attempt it another way.${told ? ` The rule says: ${told}` : ''}`)
  if (ctx.mode === 'read-only') {
    if (outside) throw new Error('This thread is read-only or in plan mode; commands cannot leave the sandbox.')
    if (!available) throw new Error('No command sandbox is available here, so read-only threads cannot run commands.')
    return 'read-only'
  }
  if (ctx.mode === 'full' && ruling !== 'ask' && !(ctx.inside && outside)) return ctx.inside ? 'workspace-write' : 'none'
  const level = outside || !available || (ctx.mode === 'full' && !ctx.inside) ? 'none' : 'workspace-write'
  // In the sandbox it cannot be reached. A rule of the user that allows adb counts for this phone too.
  const phone = level === 'none' && ctx.mode !== 'full' && ruling !== 'allow' && await goesAround(command)
  if (phone === 'nothing') noOtherPhone(ctx.threadId)
  if (phone === 'ours') {
    await askForAdb(ctx, command, typeof reason === 'string' ? `\n\nReason given: ${reason}` : '')
    return level
  }
  // A rule given for commands in the container says nothing about this computer.
  const leaving = !!ctx.inside && level === 'none'
  if (leaving || (ruling !== 'allow' && (level === 'none' || ctx.mode === 'ask' || ruling === 'ask'))) {
    const why = `${typeof reason === 'string' ? `\n\nReason given: ${reason}` : ''}${told ? `\n\nYour rule says: ${told}` : ''}`
    await ctx.approve(ctx.inside ? (leaving ? 'Run command on this computer, outside the container' : 'Run command in the container') : level === 'none' ? 'Run command without a sandbox' : 'Run command (sandboxed)', command + why, { rule: leaving || ruling === 'ask' ? undefined : suggestRule(command), always: leaving || ruling === 'ask', looks: ruling === 'open' && !leaving && onlyLooks(command, ctx.workspace), session: { key: `run ${level} ${command}`, label: 'Allow this command in this thread' } })
  }
  return level
}

/** Which shell it is depends on the system and on a setting for Windows, which the user rarely changes. */
const shellTool: Tool = {
  name: 'shell',
  get description() { return onlyWrites() ? 'Run a PowerShell command in the workspace and wait for it to finish. Commands normally run sandboxed: they can write only to the workspace and the folder in $env:TEMP, and cannot modify .git. If one fails because of that and is needed (for example installing dependencies or committing), call again with unsandboxed set to true and a reason; the user is asked.' :
    `Run a ${agentShell()} command in the workspace and wait for it to finish. Commands normally run sandboxed: they can write only to the workspace and /tmp, cannot modify .git, and have no network, not even localhost, except for web hosts the user allows; where the user is asked about a host, the command waits for the answer. /tmp is private to each command. For a single folder or host beyond that, use request_access. Set unsandboxed=true with a reason when a command needs git commits, localhost, or anything else outside; the user may be asked. Use terminal_start instead for servers and anything else that keeps running.` },
  parameters: {
    type: 'object',
    properties: {
      command: s('The command'),
      timeout_seconds: n('Default 120, max 1800'),
      unsandboxed: { type: 'boolean', description: 'Run without the sandbox' },
      reason: s('Why the sandbox must be left'),
    },
    required: ['command'],
  },
  async run(args, ctx) {
    const command = str(args, 'command')
    const level = await authorizeCommand(ctx, command, args.unsandboxed === true, args.reason)
    const seconds = Math.min(Math.max(optNum(args, 'timeout_seconds') ?? 120, 1), 1800)
    const box = await ctx.box(), inside = level === 'workspace-write' ? box.inside : undefined
    await inside?.start()
    const r = await exec(sandboxArgv(level, ctx.workspace, command, ctx.folders, box), { cwd: ctx.workspace, env: commandEnv(level, box), signal: ctx.signal, timeoutMs: seconds * 1000, leave: ctx.steered })
    const moved = r.left && ctx.terminals.adopt(ctx.threadId, r.left, r.output, { command, sandboxed: level !== 'none', inside: !!inside })
    const status = moved ? `Still running. The user wrote something, so it goes on in the background, as terminal ${moved.id}. See how it gets on with terminal_read, or end it with terminal_stop` : r.timedOut ? `Timed out after ${seconds}s` : `Exit code ${r.code}`
    // Said every time: a refused connection otherwise reads as "the server is down", even with exit code 0.
    const net = level === 'workspace-write' ? box.net : undefined, hosts = typeof net === 'object' ? net.hosts.filter((h) => !h.startsWith('!')) : []
    const where = inside ? `; in the container (${inside.image}); ${inside.net ? 'network open' : 'no network'}` : level === 'none' ? (box.inside ? '; on the user\'s computer, outside the container' : '') : onlyWrites() ? `; sandboxed: ${level === 'read-only' ? 'no writes' : 'writes only in the workspace'}` : `; sandboxed: ${net === 'all' ? 'network open' : net ? `web only${hosts.length ? `; allowed so far: ${hosts.slice(0, 20).join(', ')}` : ''}; the user is asked about other hosts or they are refused; no localhost` : 'no network or localhost'}, ${level === 'read-only' ? 'no writes' : 'other processes hidden'}`
    return { text: `${clip(r.output) || '(no output)'}\n[${status}${where}]`, isError: !moved && (r.timedOut || r.code !== 0) }
  },
}

const accessTool: Tool = {
  name: 'request_access',
  description: 'Ask the user for one more folder or web host, for this task or this thread, instead of leaving the sandbox altogether.',
  parameters: { type: 'object', properties: { folder: s('Full path of the folder'), write: { type: 'boolean', description: 'Change files there too, not only read them' }, host: s('Host name, such as registry.npmjs.org'), reason: s('What for') }, required: ['reason'] },
  async run(args, ctx) {
    if (ctx.mode === 'read-only') throw new Error('This thread is read-only or in plan mode.')
    const reason = str(args, 'reason')
    if (typeof args.host === 'string' && args.host) {
      const host = args.host.trim().toLowerCase()
      if (!/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) throw new Error('That is not the name of a host.')
      await ctx.approve(`Let commands reach ${host}`, reason, { grant: { kind: 'site', value: host } })
      return { text: `Commands in the sandbox can reach ${host} now.` }
    }
    const folder = path.resolve(str(args, 'folder').replace(/^~(?=$|[\\/])/, homedir())), write = args.write === true
    if (!(await stat(folder).catch(() => undefined))?.isDirectory()) throw new Error(`There is no folder ${folder}.`)
    if (ctx.access(folder) === 'none' || (write && ctx.access(folder) === 'read')) throw new Error("The user's rules do not allow that.")
    if (path.dirname(folder) === folder || folder === homedir()) throw new Error('That is too much. Name the folder that you need.')
    await ctx.approve(`${write ? 'Work in' : 'Read'} the folder ${folder}`, reason, { grant: { kind: 'folder', value: folder, write } })
    return { text: `You can ${write ? 'read and change' : 'read'} files in ${folder} now${ctx.inside ? ' with your file tools; the container does not have the folder' : ''}.` }
  },
}

const planTool: Tool = {
  name: 'update_plan',
  description: 'Show the user your task list for multi-step work. Send the full list each time; keep one step in_progress.',
  parameters: {
    type: 'object',
    properties: {
      steps: {
        type: 'array',
        items: {
          type: 'object',
          properties: { step: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] } },
          required: ['step', 'status'],
        },
      },
    },
    required: ['steps'],
  },
  async run(args, ctx) {
    if (!Array.isArray(args.steps)) throw new Error('"steps" must be an array')
    ctx.setPlan(args.steps.map((x: Partial<PlanStep> | string): PlanStep => {
      if (typeof x === 'string') return { step: x, status: 'pending' }
      const status = x?.status === 'in_progress' || x?.status === 'completed' ? x.status : 'pending'
      return { step: String(x?.step ?? ''), status }
    }))
    return { text: 'Plan updated.' }
  },
}

const goalTool: Tool = {
  name: 'update_goal',
  description:
    'Only for threads with an active goal. Report "met" once every part of the goal is done and checked, or "blocked" when only the user can unblock it. Evidence must name concrete proof: commands run and their results, files, or what a page showed.',
  parameters: {
    type: 'object',
    properties: { status: { type: 'string', enum: ['met', 'blocked'] }, evidence: s('Proof for each part of the goal, or what is blocking') },
    required: ['status', 'evidence'],
  },
  async run(args, ctx) {
    const status = str(args, 'status')
    if (status !== 'met' && status !== 'blocked') throw new Error('status must be "met" or "blocked"')
    return { text: await ctx.updateGoal(status, str(args, 'evidence')) }
  },
}

export const workspaceTools: Tool[] = [readTool, writeTool, editTool, listTool, searchTool, shellTool, planTool, goalTool, accessTool]
