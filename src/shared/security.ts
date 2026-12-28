import type { ModelRef, ReasoningEffort } from './types'

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info'
export const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info']

export interface SecurityFinding {
  /** Stays the same when the line moves, so that scans can be compared. */
  id: string
  title: string; severity: Severity; /** Such as CWE-79. */ category: string; file: string; line: number
  description: string; /** What shows that it is real. */ evidence: string; fix: string
  confidence: 'high' | 'medium' | 'low'
  status: 'open' | 'fixed' | 'false-positive' | 'accepted'
  reason?: string
  /** What a second look said. */
  verdict?: { is: 'confirmed' | 'refuted' | 'unclear' | 'fixed'; reason: string; at: number }
  first: number; last: number
  /** The last scan that covered its place did not find it. */
  gone?: boolean
  scan: string
  /** From another tool. */
  from?: string
  fixThread?: string; issue?: string
}
export interface ScanRequest { kind: 'code' | 'deep' | 'changes'; folder?: string; /** A branch, commit or range; empty for what is not committed. */ base?: string; context?: string; model?: ModelRef; effort?: ReasoningEffort; /** Least severe that is reported. */ least?: Severity }
export interface SecurityScan extends ScanRequest {
  id: string; threadId: string; begun: number; ended?: number; state: 'running' | 'done' | 'stopped'
  revision?: string; found: string[]; fresh: number; covered: { area: string; note: string }[]; tokens?: number
}
export interface SecurityState { scans: SecurityScan[]; findings: SecurityFinding[]; threatModel: string; /** SECURITY.md files of the project. */ policies: string[] }
export type SecurityChange =
  | { type: 'status'; ids: string[]; status: SecurityFinding['status']; reason?: string }
  | { type: 'threat-model'; text: string }
  | { type: 'forget-scan'; id: string }
  | { type: 'import'; name: string; text: string }
export type SecurityFormat = 'md' | 'json' | 'csv' | 'sarif'

const LEVEL: Record<Severity, string> = { critical: 'error', high: 'error', medium: 'warning', low: 'note', info: 'note' }
const cell = (s: unknown) => { const t = String(s ?? ''); return /[",\n]/.test(t) || /^[=+\-@]/.test(t) ? `"${t.replace(/^(?=[=+\-@])/, "'").replace(/"/g, '""')}"` : t }

export function exported(s: SecurityState, format: SecurityFormat, name: string): string {
  const list = s.findings.toSorted((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity))
  if (format === 'json') return JSON.stringify({ project: name, findings: list, scans: s.scans, threatModel: s.threatModel }, null, 2)
  if (format === 'csv') return [['id', 'severity', 'status', 'title', 'category', 'file', 'line', 'confidence', 'verdict', 'description', 'fix'], ...list.map((f) => [f.id, f.severity, f.status, f.title, f.category, f.file, f.line, f.confidence, f.verdict?.is, f.description, f.fix])].map((r) => r.map(cell).join(',')).join('\n')
  if (format === 'sarif') {
    const rules = [...new Set(list.map((f) => f.category || 'other'))]
    return JSON.stringify({ $schema: 'https://json.schemastore.org/sarif-2.1.0.json', version: '2.1.0', runs: [{ tool: { driver: { name: 'zeroth', rules: rules.map((id) => ({ id })) } },
      results: list.map((f) => ({ ruleId: f.category || 'other', level: LEVEL[f.severity], message: { text: `${f.title}\n\n${f.description}` }, partialFingerprints: { zeroth: f.id }, properties: { severity: f.severity, status: f.status }, locations: [{ physicalLocation: { artifactLocation: { uri: f.file }, region: { startLine: Math.max(1, f.line) } } }], ...(f.status !== 'open' && f.status !== 'fixed' && { suppressions: [{ kind: 'external', justification: f.reason ?? f.status }] }) })) }] }, null, 2)
  }
  return `# Security of ${name}\n\n${list.filter((f) => f.status === 'open').length} open, ${list.filter((f) => f.status !== 'open').length} closed.\n\n${list.map((f) => `## ${f.severity.toUpperCase()}: ${f.title}\n\n\`${f.file}:${f.line}\` ${f.category}, ${f.status}${f.verdict ? `, ${f.verdict.is}` : ''}\n\n${f.description}\n\n**Evidence.** ${f.evidence}\n\n**Fix.** ${f.fix}`).join('\n\n')}\n${s.threatModel ? `\n# Threat model\n\n${s.threatModel}\n` : ''}`
}

/** Findings of other tools, as SARIF, JSON or CSV with a header line. */
export function imported(text: string): Partial<SecurityFinding>[] {
  const sev = (v: unknown): Severity => { const t = String(v ?? '').toLowerCase(), n = Number(t); return n ? (n >= 9 ? 'critical' : n >= 7 ? 'high' : n >= 4 ? 'medium' : 'low') : SEVERITIES.find((s) => t.startsWith(s)) ?? ({ error: 'high', warning: 'medium', moderate: 'medium', note: 'low', none: 'info' } as Record<string, Severity>)[t] ?? 'medium' }
  const row = (o: Record<string, any>): Partial<SecurityFinding> => {
    const get = (...names: string[]) => { const k = Object.keys(o).find((x) => names.includes(x.toLowerCase().replace(/[ _-]/g, ''))); return k && o[k] != null ? String(typeof o[k] === 'object' ? JSON.stringify(o[k]) : o[k]) : '' }
    return { title: get('title', 'name', 'summary', 'rule', 'ruleid', 'checkid'), severity: sev(get('severity', 'level', 'priority', 'cvss')), category: get('category', 'cwe', 'cve', 'ruleid', 'id', 'checkid'), file: get('file', 'path', 'filename', 'filepath', 'location', 'package'), line: Number(get('line', 'startline', 'linenumber')) || 1, description: get('description', 'message', 'details', 'extra'), fix: get('fix', 'remediation', 'recommendation', 'solution') }
  }
  let list: Partial<SecurityFinding>[]
  if (/^\s*[[{]/.test(text)) {
    const v = JSON.parse(text)
    list = Array.isArray(v?.runs) ? v.runs.flatMap((r: any) => (r.results ?? []).map((x: any): Partial<SecurityFinding> => {
      const rule = r.tool?.driver?.rules?.find((y: any) => y.id === x.ruleId), at = x.locations?.[0]?.physicalLocation
      return { title: rule?.shortDescription?.text ?? String(x.message?.text ?? x.ruleId).split('\n')[0]!.slice(0, 160), severity: sev(x.properties?.severity ?? rule?.properties?.['security-severity'] ?? x.level ?? rule?.defaultConfiguration?.level), category: x.ruleId, file: String(at?.artifactLocation?.uri ?? '').replace(/^file:\/\//, ''), line: at?.region?.startLine ?? 1, description: x.message?.text ?? '', fix: rule?.help?.text ?? '' }
    })) : (Array.isArray(v) ? v : v.findings ?? v.results ?? v.vulnerabilities ?? v.issues ?? []).map(row)
  } else {
    const rows: string[][] = [[]]
    for (const m of text.trim().matchAll(/("(?:[^"]|"")*"|[^,\n\r]*)(,|\r?\n|$)/g)) { rows.at(-1)!.push(m[1]!.startsWith('"') ? m[1]!.slice(1, -1).replace(/""/g, '"') : m[1]!); if (m[2] !== ',' && m[2]) rows.push([]); if (!m[2]) break }
    const [head = [], ...rest] = rows
    list = rest.filter((r) => r.some(Boolean)).map((r) => row(Object.fromEntries(head.map((h, i) => [h, r[i]]))))
  }
  return list.filter((f) => f.title || f.description).slice(0, 2000)
}
