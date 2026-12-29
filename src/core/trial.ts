import { USUAL } from '../shared/picture'
import { hint } from './sight'
import { crc32, deflateSync } from 'node:zlib'
import type { ChatRequest, StreamEvent, ToolSpec } from '../extension-api'
import { extractTextToolCalls } from '../extension-api/toolText'
import type { Trial, TrialStep } from '../shared/models'
import type { Message, ModelRef, Settings, ToolCall } from '../shared/types'
import { stuckAt } from './circles'
import { find } from './tools/match'
import { workspaceTools } from './tools/workspace'

/** One request to the model, from the moment it is its turn. */
export type Turn = (ref: ModelRef, req: Pick<ChatRequest, 'system' | 'messages' | 'tools' | 'maxOutputTokens'>, signal: AbortSignal) => AsyncIterable<StreamEvent>

const FILE = 'src/jobs.ts', MOST_TURNS = 8, MOST_TOKENS = 4096
const KINDS = ['Invoices', 'Orders', 'Customers', 'Products', 'Payments', 'Shipments', 'Refunds', 'Reports', 'Suppliers', 'Contracts', 'Vouchers', 'Messages']
/** Long enough to measure reading, and with pieces so alike that an edit has to say which one it means. */
export const jobs = (reports = 5000) => `import { queue, run } from './queue'\n\n${KINDS.map((k, i) => `/** Copies the ${k.toLowerCase()} of the day into the archive. */
export async function archive${k}(day: Date): Promise<number> {
  const rows = await queue.take('${k.toLowerCase()}', day)
  if (!rows.length) return 0
  for (const row of rows) row.archived = true
  await run(rows, {
    retries: 3,
    timeout: ${k === 'Reports' ? reports : k === 'Refunds' ? 12500 : 5000},
    parallel: ${(i % 4) + 1},
  })
  return rows.length
}
`).join('\n')}`
const TASK = `In ${FILE}, change the timeout in archiveReports from 5000 to 8000. Read the file first, then edit it, and change nothing else. When that is done, tell me in one sentence which timeout archiveRefunds has.`
const SYSTEM = 'You are a coding agent. You work on the files of the user with the tools you are given. Do what is asked, then stop.'
const TOOLS: ToolSpec[] = workspaceTools.filter((t) => ['read_file', 'edit_file', 'write_file', 'list_dir'].includes(t.name)).map(({ name, description, parameters }) => ({ name, description, parameters }))

const WIDTH = 640, HEIGHT = 480, AT = { x: 480, y: 120 }
/** Three squares on white. Pixels and the grid of 0 to 1000 lead to different places for the red one. */
export function squares(WIDTH: number, HEIGHT: number): string {
  const rows = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT, 255), put = (cx: number, cy: number, rgb: number[]) => { for (let y = cy - 36; y < cy + 36; y++) for (let x = cx - 36; x < cx + 36; x++) rows.set(rgb, y * (WIDTH * 3 + 1) + 1 + x * 3) }
  for (let y = 0; y < HEIGHT; y++) rows[y * (WIDTH * 3 + 1)] = 0
  put(AT.x, AT.y, [220, 30, 30]); put(130, 110, [30, 80, 220]); put(300, 380, [30, 160, 70])
  const chunk = (name: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out }
  const head = Buffer.alloc(13); head.writeUInt32BE(WIDTH); head.writeUInt32BE(HEIGHT, 4); head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]).toString('base64')
}
const number = { type: 'number' }
const CLICK: ToolSpec = { name: 'click', description: 'Click at a point of the picture.', parameters: { type: 'object', properties: { x: number, y: number }, required: ['x', 'y'] } }

/** A short piece of agent work without touching anything: read a long file, edit the right place, answer from it, and click in a picture. */
export async function tryModel(turn: Turn, ref: ModelRef, o: { vision?: boolean; space: Settings['coordinateSpace'] }, tell: (t: Trial) => void, signal: AbortSignal): Promise<Trial> {
  const trial: Trial = { ref, at: Date.now(), running: true, steps: (['call', 'edit', 'answer', 'picture'] as const).map((id) => ({ id, state: 'waiting' })) }
  const set = (id: TrialStep['id'], state: TrialStep['state'], why?: TrialStep['why'], n?: number) => { const s = trial.steps.find((x) => x.id === id)!; s.state = state; s.why = why; s.n = n; tell(structuredClone(trial)) }
  let n = 0, before = 0
  const messages: Message[] = [], say = (list: Message[], m: Pick<Message, 'role' | 'text'> & Partial<Message>) => { const full = { id: `t${++n}`, createdAt: 0, ...m }; list.push(full); return full }
  const ask = async (list: Message[], system: string, tools: ToolSpec[]): Promise<{ calls: ToolCall[]; text: string; cut: boolean }> => {
    const began = Date.now()
    let text = '', reasoning = '', first = 0, reading = 0, finish = ''
    const calls: ToolCall[] = []
    for await (const e of turn(ref, { system, messages: list, tools, maxOutputTokens: MOST_TOKENS }, signal)) {
      // Loading is over when reading or writing begins.
      if (e.type === 'progress') { if (!e.what) reading ||= Date.now(); continue }
      if (e.type === 'text') text += e.delta
      else if (e.type === 'reasoning') reasoning += e.delta
      else if (e.type === 'tool_call') calls.push(e.call)
      else if (e.type === 'finish') finish = e.reason
      else if (e.type === 'usage') {
        const wrote = first ? (Date.now() - first) / 1000 : 0, read = first ? (first - (reading || began)) / 1000 : 0, fresh = e.promptTokens - (e.cachedTokens ?? before)
        const speed = e.outputPerSecond ?? (e.outputTokens >= 20 && wrote > .3 ? e.outputTokens / wrote : undefined)
        if (speed) trial.speed = speed
        // The first request may include loading the model, and short ones say little.
        if (n > 1 && fresh > 1000 && read > .05) trial.reading = Math.max(trial.reading ?? 0, fresh / read)
        before = e.promptTokens + e.outputTokens
        continue
      }
      first ||= Date.now()
    }
    if (!calls.length) { const found = extractTextToolCalls(text, new Set(tools.map((t) => t.name))); calls.push(...found.calls); text = found.text }
    say(list, { role: 'assistant', text, ...(reasoning && { reasoning }), ...(calls.length && { toolCalls: calls }) })
    return { calls, text, cut: finish === 'length' || stuckAt(text) !== undefined || stuckAt(reasoning) !== undefined }
  }
  try {
    set('call', 'running'); say(messages, { role: 'user', text: TASK })
    let file = jobs(), read = false, wrong = 0, tries = 0, edited = false, answer: string | undefined, cut = false
    const wanted = jobs(8000), here = (p: unknown) => String(p ?? '').replace(/^(\.?\/|.*\/(?=src\/))/, '') === FILE
    const use = (c: ToolCall): { text: string; isError?: boolean } => {
      const fail = (text: string) => { wrong++; return { text, isError: true } }, a = c.args
      if (c.name === 'list_dir') return { text: /src/.test(String(a.path ?? '')) ? 'jobs.ts\nqueue.ts' : 'src/\npackage.json' }
      if (!TOOLS.some((t) => t.name === c.name)) return fail(`There is no tool ${c.name}. There are ${TOOLS.map((t) => t.name).join(', ')}.`)
      if (c.parseError) return fail(`The arguments are not valid JSON: ${c.parseError}`)
      if (typeof a.path !== 'string') return fail('path is missing.')
      if (!here(a.path)) return fail(`${a.path} does not exist.`)
      if (c.name === 'read_file') {
        if (!read) { read = true; set('call', wrong ? 'fair' : 'good', wrong ? 'tries' : undefined, wrong + 1); set('edit', 'running') }
        return { text: file.split('\n').map((l, i) => `${i + 1}\t${l}`).join('\n') }
      }
      tries++
      if (c.name === 'write_file') { if (typeof a.content !== 'string') return fail('content is missing.'); file = a.content } else {
        if (typeof a.old_text !== 'string' || typeof a.new_text !== 'string' || !a.old_text) return fail('old_text and new_text are needed.')
        const { found } = find(file, a.old_text, a.new_text)
        if (!found.length) return fail('old_text was not found. Read the file again and copy it exactly.')
        if (found.length > 1 && a.replace_all !== true) return fail(`old_text occurs ${found.length} times. Include more surrounding lines, or set replace_all.`)
        for (const f of found.toReversed()) file = file.slice(0, f.start) + f.text + file.slice(f.end)
      }
      edited = file.trimEnd() === wanted.trimEnd()
      if (edited) { set('edit', tries === 1 ? 'good' : 'fair', tries === 1 ? undefined : 'tries', tries); set('answer', 'running') }
      return { text: `Edited ${FILE}` }
    }
    for (let i = 0; i < MOST_TURNS && answer === undefined; i++) {
      const r = await ask(messages, SYSTEM, TOOLS)
      if (r.cut) { cut = true; break }
      if (!r.calls.length) answer = r.text
      for (const c of r.calls) say(messages, { role: 'tool', toolCallId: c.id, toolName: c.name, ...use(c) })
    }
    const why = cut ? 'cut' as const : undefined
    if (!read) set('call', 'bad', why ?? (wrong ? 'wrong' : 'talked'))
    if (!edited) set('edit', read ? 'bad' : 'skipped', why ?? (tries ? 'misplaced' : 'talked'), tries)
    set('answer', !read ? 'skipped' : answer !== undefined && /12[.,\s]?500|12[.,]5/.test(answer) ? 'good' : 'bad', why ?? (answer === undefined ? 'endless' : undefined))

    if (o.vision === false) set('picture', 'skipped', 'blind')
    else {
      set('picture', 'running'); before = 0
      const look: Message[] = [], grid = o.space === 'norm1000', side = o.space === 'square' ? 1000 : undefined, near = (a: number, b: number, by: number) => Math.abs(a - b) <= by
      say(look, { role: 'user', text: `Click the red square. ${hint({ width: WIDTH, height: HEIGHT, ...(side && { side }) }, { points: o.space, ...USUAL })}`, images: [{ mime: 'image/png', base64: side ? squares(side, side) : squares(WIDTH, HEIGHT) }] })
      try {
        const r = await ask(look, 'You see a picture and click in it with the tool.', [CLICK]), c = r.calls.find((x) => x.name === 'click'), x = Number(c?.args.x), y = Number(c?.args.y)
        const pixel = near(x, AT.x, 40) && near(y, AT.y, 40), norm = !side && near(x, AT.x / WIDTH * 1000, 62) && near(y, AT.y / HEIGHT * 1000, 83)
        if (!c) set('picture', 'bad', r.cut ? 'cut' : 'talked')
        else if (grid ? norm : pixel) set('picture', 'good')
        else if (norm || pixel) set('picture', 'fair', norm ? 'grid' : 'pixels')
        else set('picture', 'bad', 'beside')
      } catch (e) {
        // Servers refuse pictures for models that cannot see.
        if (signal.aborted) throw e
        set('picture', 'skipped', 'blind')
      }
    }
    const state = (id: TrialStep['id']) => trial.steps.find((s) => s.id === id)!.state
    trial.verdict = state('call') === 'bad' ? 'chat' : state('edit') === 'bad' ? 'weak' : ['call', 'edit', 'answer'].every((s) => state(s as TrialStep['id']) === 'good') ? 'good' : 'fair'
  } catch (e) {
    trial.error = signal.aborted ? 'Stopped.' : (e as Error).message
    for (const s of trial.steps) if (s.state === 'running') s.state = 'waiting'
  }
  trial.running = false
  tell(structuredClone(trial))
  return trial
}
