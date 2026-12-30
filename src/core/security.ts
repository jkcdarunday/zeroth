import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { SEVERITIES, type ScanRequest, type SecurityChange, type SecurityFinding, type SecurityScan, type SecurityState, type Severity, exported, imported, type SecurityFormat } from '../shared/security'
import type { Thread } from '../shared/types'
import type { Engine } from './engine'
import { git, repoRoot } from './git'
import { type Tool, optNum, str } from './tools/types'
import { titleOf } from './title'

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12)
const WHAT = 'A finding is a real weakness that someone could use, with a path from what they control to the harm. Missing best practices, style and theoretical concerns are not findings.'

/** Looks for weaknesses in projects, keeps what was found, and follows it until it is closed. */
export class Security {
  private kept = new Map<string, Promise<SecurityState>>()
  /** Threads that may report, with their project and what they are about. */
  private threads = new Map<string, { project: string; scan?: string; about?: string[] }>()

  constructor(private dir: string, private engine: Engine, private changed: (project: string) => void) {}

  private file = (project: string) => path.join(this.dir, `${hash(project)}.json`)
  private load(project: string): Promise<SecurityState> {
    let p = this.kept.get(project)
    if (!p) this.kept.set(project, (p = readFile(this.file(project), 'utf8').then((t) => JSON.parse(t) as SecurityState, () => ({ scans: [], findings: [], threatModel: '', policies: [] })).then((s) => {
      // A scan cannot outlive the program.
      for (const x of s.scans) if (x.state === 'running' && !this.threads.has(x.threadId)) x.state = 'stopped'
      return s
    })))
    return p
  }
  private async save(project: string) {
    const s = await this.load(project)
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await writeFile(this.file(project), JSON.stringify(s), { mode: 0o600 })
    this.changed(project)
  }
  async state(project: string): Promise<SecurityState> {
    const s = await this.load(project), files = await git(project, ['ls-files', '--cached', '--others', '--exclude-standard', '--', '*SECURITY.md']).catch(() => '')
    return { ...s, policies: files.split('\n').filter(Boolean) }
  }

  /** Makes a thread a scan, and returns what its agent is to do. */
  async begin(t: Thread, o: ScanRequest): Promise<string> {
    const s = await this.load(t.project), root = await repoRoot(t.workspace), revision = root ? (await git(root, ['rev-parse', 'HEAD']).catch(() => '')).trim() : undefined
    const last = s.scans.findLast((x) => x.kind === 'changes' && x.state === 'done' && x.revision)
    const scan: SecurityScan = { ...o, id: randomUUID(), threadId: t.id, begun: Date.now(), state: 'running', revision, found: [], fresh: 0, covered: [] }
    if (o.kind === 'changes') {
      if (!root) throw new Error('This folder is not a git repository, so there are no changes to look at.')
      if (o.base === 'new') scan.base = last?.revision
      if (scan.base && (scan.base.startsWith('-') || /\s/.test(scan.base))) throw new Error('That is not a branch, commit or range.')
    }
    s.scans.push(scan)
    s.scans.splice(0, s.scans.length - 100)
    this.threads.set(t.id, { project: t.project, scan: scan.id })
    await this.save(t.project)
    const judged = s.findings.filter((f) => f.status === 'false-positive' || f.status === 'accepted').slice(-60)
    const where = o.kind === 'changes'
      ? `Look only at what changed: \`git diff ${scan.base ? (scan.base.includes('..') ? scan.base : `${scan.base}...HEAD`) : 'HEAD'}\`${scan.base ? '' : ' and files that git does not know yet'}. Read as much of the code around it as you need, but report only what these changes bring in or make worse.`
      : `Look at ${o.folder ? `the folder ${o.folder}` : 'the whole project'}, without generated files and packages from elsewhere.`
    return `Look for security weaknesses. ${where}

${WHAT} Report ${o.least && o.least !== 'info' ? `only what is ${SEVERITIES.slice(0, SEVERITIES.indexOf(o.least) + 1).join(', ')}` : 'all severities'}. You change nothing.

1. Read SECURITY.md files, if there are any; they say what counts here. ${s.threatModel ? `This is the threat model so far; correct it with security_report if the code says otherwise:\n\n${s.threatModel}\n` : 'Then work out who uses this, what comes in from outside, where trust changes, and what is worth protecting. Record it as the threat model with security_report, in at most 60 lines.'}
2. Split the code into areas by where outside input arrives and what it reaches${o.kind === 'deep' ? '. Give each area to a subagent of its own, with the threat model and what to follow, a few at a time. When all have reported, do another pass over what they thought harmless, and go on until a pass finds nothing new, at most three times' : ', and go through them with update_plan'}. Follow input to where it does something: commands, queries, paths, markup, memory, requests, access checks, secrets, cryptography, races, unpacking, deserialising.
3. Check each suspicion before you report it: read the callers, look for a check elsewhere, and try it with a small harmless command when that is possible without changing anything. Drop what does not hold.
4. Report every finding by itself with security_report, action "finding", as soon as it is checked. After each area, record with action "covered" what you looked at and what you left out.
5. End with a short summary: the most important findings, and what was not looked at.${judged.length ? `\n\nThe user judged these already; do not report them again:\n${judged.map((f) => `- ${f.file}: ${f.title} (${f.status}${f.reason ? `: ${f.reason}` : ''})`).join('\n')}` : ''}${o.context ? `\n\nFrom the user: ${o.context}` : ''}`
  }

  async start(project: string, o: ScanRequest): Promise<{ id: string }> {
    const t = await this.engine.createThread(project)
    const name = o.kind === 'changes' ? 'Security of changes' : o.kind === 'deep' ? 'Deep security scan' : 'Security scan'
    this.engine.updateThread(t.id, { title: `${name}${o.folder ? `: ${o.folder}` : ''}`, approvalMode: 'read-only', ...(o.model && { model: o.model }), ...(o.effort && { effort: o.effort }) })
    await this.engine.send(t.id, await this.begin(t, o), [], { unattended: true })
    return { id: t.id }
  }

  /** `/security` with words, also from scheduled tasks. */
  request(words: string): ScanRequest {
    const [first = '', ...rest] = words.trim().split(/\s+/), more = rest.join(' ')
    if (first === 'deep') return { kind: 'deep', folder: more || undefined }
    if (first === 'changes') return { kind: 'changes', base: more || undefined }
    if (first === 'new') return { kind: 'changes', base: 'new' }
    return { kind: 'code', folder: words.trim() || undefined }
  }

  /** Has findings looked at again, or fixed in a copy of their own. */
  async work(project: string, ids: string[], what: 'check' | 'fix'): Promise<{ id: string }[]> {
    const s = await this.load(project), list = s.findings.filter((f) => ids.includes(f.id)), out: { id: string }[] = []
    const say = (f: SecurityFinding) => `[${f.id}] ${f.severity}, ${f.title}\n${f.file}:${f.line} ${f.category}\n${f.description}\nEvidence: ${f.evidence || 'none given'}\nProposed fix: ${f.fix || 'none given'}`
    if (what === 'check') {
      const before = list.length === 1 && list[0]!.fixThread ? this.engine.listThreads().find((x) => x.id === list[0]!.fixThread) : undefined
      const t = before ? this.engine.getThread(before.id) : await this.engine.createThread(project)
      if (!before) this.engine.updateThread(t.id, { title: list.length === 1 ? titleOf(`Check: ${list[0]!.title}`, 80) : `Check ${list.length} findings`, approvalMode: 'read-only' })
      this.threads.set(t.id, { project, about: list.map((f) => f.id) })
      await this.engine.send(t.id, `Someone reported these weaknesses. Find out for each whether it is real in the code as it is now. Try to prove the report wrong first: read the callers, look for checks elsewhere, and try it with a small harmless command where that changes nothing. Change no files. Then give your verdict for each with security_report, action "verdict": "confirmed", "refuted", "fixed" when the code no longer has it, or "unclear", with the reason.\n\n${list.map(say).join('\n\n')}`, [], { unattended: true })
      return [{ id: t.id }]
    }
    for (const f of list.slice(0, 10)) {
      const t = await this.engine.createThread(project, { worktree: !!(await repoRoot(project)), withChanges: true })
      this.engine.updateThread(t.id, { title: titleOf(`Fix: ${f.title}`, 80) })
      this.threads.set(t.id, { project, about: [f.id] })
      f.fixThread = t.id
      await this.engine.send(t.id, `Fix this weakness with the smallest change that removes its cause, not only the example. First check that it is real; if not, say so and change nothing. Look for the same mistake in other places. Add a test that fails without the fix, if the project has tests, and run them. Say what could break. Then give your verdict with security_report, action "verdict". Do not commit or push.\n\n${say(f)}`)
      out.push({ id: t.id })
    }
    await this.save(project)
    return out
  }

  async change(project: string, c: SecurityChange) {
    const s = await this.load(project)
    if (c.type === 'status') for (const f of s.findings) if (c.ids.includes(f.id)) Object.assign(f, { status: c.status, reason: c.reason })
    if (c.type === 'threat-model') s.threatModel = c.text.slice(0, 40_000)
    if (c.type === 'forget-scan') s.scans = s.scans.filter((x) => x.id !== c.id)
    if (c.type === 'import') {
      let n = 0
      for (const f of imported(c.text)) { n++; await this.add(project, s, { title: f.title || f.description!.split('\n')[0]!.slice(0, 120), severity: f.severity ?? 'medium', category: f.category ?? '', file: (f.file ?? '').replace(`${project}/`, ''), line: f.line ?? 1, description: f.description ?? '', evidence: '', fix: f.fix ?? '', confidence: 'low', from: c.name.slice(0, 80) }) }
      if (!n) throw new Error('No findings were recognised in that file. SARIF, JSON and CSV with a header line are understood.')
    }
    await this.save(project)
  }
  async export(project: string, format: SecurityFormat) { return exported(await this.load(project), format, path.basename(project)) }
  async issued(project: string, id: string, url: string) { const f = (await this.load(project)).findings.find((x) => x.id === id); if (f) f.issue = url; await this.save(project) }

  private async add(project: string, s: SecurityState, f: Pick<SecurityFinding, 'title' | 'severity' | 'category' | 'file' | 'line' | 'description' | 'evidence' | 'fix' | 'confidence' | 'from'>, scan = ''): Promise<{ f: SecurityFinding; fresh: boolean }> {
    const line = (await readFile(path.resolve(project, f.file), 'utf8').catch(() => '')).split('\n')[f.line - 1]?.trim()
    const id = hash(`${f.category.toLowerCase()}|${f.file}|${line || f.title.toLowerCase()}`), before = s.findings.find((x) => x.id === id), now = Date.now()
    if (before) {
      // Something that was closed as fixed and is back is open again; a judgement of the user stays.
      Object.assign(before, f, { last: now, scan, gone: undefined, ...(before.status === 'fixed' && { status: 'open', reason: 'It came back.' }) })
      return { f: before, fresh: false }
    }
    const made: SecurityFinding = { ...f, id, status: 'open', first: now, last: now, scan }
    s.findings.push(made)
    return { f: made, fresh: true }
  }

  /** The tool for threads that scan, and their subagents. */
  toolsFor(id: string): Tool[] {
    const up = (x: string) => { const parent = this.engine.listThreads().find((t) => t.id === x)?.parentId; return this.threads.get(x) ?? (parent ? this.threads.get(parent) : undefined) }
    const mine = up(id)
    if (!mine) return []
    const s = (description: string) => ({ type: 'string', description })
    return [{
      name: 'security_report',
      description: 'Record what a security check found, for the Security page. Actions: "finding" (title, severity, category, file, line, description, evidence, fix, confidence), "covered" (area, note: what was looked at and what was left out), "threat_model" (text, replaces the earlier one), "verdict" (id, verdict, reason).',
      parameters: { type: 'object', required: ['action'], properties: {
        action: { type: 'string', enum: ['finding', 'covered', 'threat_model', 'verdict'] }, title: s('One line'), severity: { type: 'string', enum: SEVERITIES }, category: s('CWE number, such as CWE-79'), file: s('Path in the project'), line: { type: 'number' },
        description: s('What is wrong, who can use it, and what they gain'), evidence: s('The path from input to harm, with file and line, or what you tried'), fix: s('What to change'), confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        area: s('For covered'), note: s('For covered'), text: s('For threat_model'), id: s('For verdict: the id in brackets'), verdict: { type: 'string', enum: ['confirmed', 'refuted', 'fixed', 'unclear'] }, reason: s('For verdict') } },
      run: async (args) => {
        const st = await this.load(mine.project), scan = st.scans.find((x) => x.id === mine.scan), opt = (k: string) => (args[k] === undefined ? '' : str(args, k)), action = str(args, 'action')
        let said = 'Recorded.'
        if (action === 'finding') {
          const severity = opt('severity').toLowerCase() as Severity
          if (!SEVERITIES.includes(severity)) throw new Error(`"severity" must be one of: ${SEVERITIES.join(', ')}`)
          const { f, fresh } = await this.add(mine.project, st, { title: str(args, 'title').slice(0, 200), severity, category: opt('category').slice(0, 40), file: str(args, 'file').replace(`${mine.project}/`, '').replace(/^\.\//, ''), line: Math.max(1, optNum(args, 'line') ?? 1), description: opt('description'), evidence: opt('evidence'), fix: opt('fix'), confidence: (['high', 'medium', 'low'] as const).find((c) => c === opt('confidence')) ?? 'medium' }, mine.scan)
          if (scan && !scan.found.includes(f.id)) { scan.found.push(f.id); if (fresh) scan.fresh++ }
          said = fresh ? `Recorded as ${f.id}.` : `Known already as ${f.id} (${f.status}); brought up to date.`
        } else if (action === 'covered') scan?.covered.push({ area: str(args, 'area').slice(0, 200), note: opt('note').slice(0, 2000) })
        else if (action === 'threat_model') st.threatModel = str(args, 'text').slice(0, 40_000)
        else if (action === 'verdict') {
          const f = st.findings.find((x) => x.id === str(args, 'id').replace(/[[\]]/g, '')), is = str(args, 'verdict') as 'confirmed'
          if (!f || (mine.about && !mine.about.includes(f.id))) throw new Error(`"id" must be one of: ${mine.about?.join(', ') ?? 'the findings of this scan'}`)
          if (!['confirmed', 'refuted', 'fixed', 'unclear'].includes(is)) throw new Error('"verdict" must be confirmed, refuted, fixed or unclear')
          f.verdict = { is, reason: opt('reason').slice(0, 4000), at: Date.now() }
        } else throw new Error('Unknown action')
        await this.save(mine.project)
        return { text: said }
      },
    }]
  }

  /** A run ended. */
  async idle(t: Thread, failed: boolean) {
    const mine = this.threads.get(t.id)
    if (!mine?.scan) return
    const s = await this.load(mine.project), scan = s.scans.find((x) => x.id === mine.scan)
    if (!scan || scan.state !== 'running') return
    Object.assign(scan, { ended: Date.now(), state: failed ? 'stopped' : 'done', tokens: t.usage?.promptTokens })
    // What a whole look did not find again may be fixed; saying so is left to the user or a check.
    if (!failed && scan.kind !== 'changes') for (const f of s.findings) if (f.status === 'open' && f.last < scan.begun && !f.from && f.file.startsWith(scan.folder ?? '')) f.gone = true
    await this.save(mine.project)
  }
}
