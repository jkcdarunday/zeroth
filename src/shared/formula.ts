// Works out the common formulas of a spreadsheet, for files that carry no results. What it does not know it leaves open rather than guess.

export type Value = number | string | boolean | undefined
export interface Raw { value?: Value; formula?: string }
export interface Table { name: string; rows: (Raw | undefined)[][]; /** From here on rows or columns are missing, so nothing that reaches there can be worked out. */ maxRow?: number; maxCol?: number }

/** An error as the cell shows it, such as #DIV/0!. */
export class Fault { constructor(readonly code: string) {} }
class Unknown extends Error {}
type Result = Value | Fault
interface Range { cells: Result[][] }
type Arg = Result | Range
const isRange = (a: Arg): a is Range => typeof a === 'object' && !(a instanceof Fault)

type Node =
  | { k: 'value'; v: Value } | { k: 'fault'; code: string }
  | { k: 'range'; sheet?: string; r1: number; c1: number; r2: number; c2: number; one: boolean }
  | { k: 'call'; name: string; args: (Node | undefined)[] } | { k: 'op'; op: string; a: Node; b?: Node }

const TOKEN = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)|"((?:[^"]|"")*)"|(#(?:DIV\/0!|N\/A|NAME\?|NUM!|REF!|VALUE!|NULL!))|((?:'(?:[^']|'')+'|[\p{L}_][\p{L}\d_.]*)!)?(\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3})(?![\p{L}\d_(.])|([\p{L}_][\p{L}\d_.]*)|(<>|<=|>=|[-+*/^&=<>%(),;]))/uy
const column = (s: string) => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1

function parse(text: string): Node {
  const tokens: RegExpExecArray[] = []
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < text.trimEnd().length) { const m = TOKEN.exec(text); if (!m) throw new Unknown(); tokens.push(m) }
  let at = 0
  const op = () => tokens[at]?.[7], take = (...ops: string[]) => (op() && ops.includes(op()!) ? tokens[at++]![7] : undefined)
  const need = (o: string) => { if (!take(o)) throw new Unknown() }
  const left = (next: () => Node, ...ops: string[]) => (): Node => { let a = next(); for (let o; (o = take(...ops));) a = { k: 'op', op: o, a, b: next() }; return a }
  const atom = (): Node => {
    if (take('(')) { const n = compare(); need(')'); return n }
    const t = tokens[at++]
    if (!t) throw new Unknown()
    if (t[1] !== undefined) return { k: 'value', v: Number(t[1]) }
    if (t[2] !== undefined) return { k: 'value', v: t[2].replace(/""/g, '"') }
    if (t[3]) return { k: 'fault', code: t[3] }
    if (t[5]) {
      const sheet = t[4]?.slice(0, -1).replace(/^'|'$/g, '').replace(/''/g, "'"), [a, b = a] = t[5].replace(/\$/g, '').split(':') as [string, string?]
      const c = (s: string) => column(/^[A-Za-z]+/.exec(s)![0]), r = (s: string, none: number) => { const d = /\d+$/.exec(s); return d ? Number(d[0]) - 1 : none }
      return { k: 'range', sheet, r1: Math.min(r(a, 0), r(b, 0)), c1: Math.min(c(a), c(b)), r2: Math.max(r(a, Infinity), r(b, Infinity)), c2: Math.max(c(a), c(b)), one: !t[5].includes(':') }
    }
    if (t[6]) {
      const name = t[6].toUpperCase().replace(/^_XLFN\./, '')
      if (!take('(')) { if (name === 'TRUE' || name === 'FALSE') return { k: 'value', v: name === 'TRUE' }; throw new Unknown() }
      const args: (Node | undefined)[] = []
      if (!take(')')) for (;;) { args.push(op() && [',', ';', ')'].includes(op()!) ? undefined : compare()); if (take(')')) break; if (!take(',', ';')) throw new Unknown() }
      return { k: 'call', name, args }
    }
    throw new Unknown()
  }
  const percent = (): Node => { let a = atom(); while (take('%')) a = { k: 'op', op: '%', a }; return a }
  // As in Excel, a sign belongs to its number more closely than a power: -2^2 is 4.
  const signed = (): Node => { const s = take('-', '+'); return s ? { k: 'op', op: s, a: signed() } : percent() }
  const compare: () => Node = left(left(left(left(left(signed, '^'), '*', '/'), '+', '-'), '&'), '=', '<>', '<', '>', '<=', '>=')
  const n = compare()
  if (at < tokens.length) throw new Unknown()
  return n
}

class Stop { constructor(readonly fault: Fault) {} }
const fail = (code: string): never => { throw new Stop(new Fault(code)) }
const single = (a: Arg | undefined): Value => {
  if (a instanceof Fault) throw new Stop(a)
  if (a !== undefined && isRange(a as Arg)) { const r = a as Range; if (r.cells.length === 1 && r.cells[0]!.length === 1) return single(r.cells[0]![0]); throw new Unknown() }
  return a as Value
}
const num = (a: Arg | undefined): number => {
  const v = single(a)
  if (typeof v === 'string') { const n = Number(v.trim().replace(/%$/, '')); return v.trim() && Number.isFinite(n) ? (v.trim().endsWith('%') ? n / 100 : n) : fail('#VALUE!') }
  return Number(v ?? 0)
}
const str = (a: Arg | undefined): string => { const v = single(a); return v === undefined ? '' : typeof v === 'boolean' ? String(v).toUpperCase() : typeof v === 'number' ? String(Number(v.toPrecision(15))) : v }
const truth = (a: Arg | undefined): boolean => { const v = single(a); if (typeof v === 'string') { if (/^(true|false)$/i.test(v)) return /^true$/i.test(v); return fail('#VALUE!') } return !!v }
const flat = (a: Arg | undefined): Result[] => (a !== undefined && isRange(a as Arg) ? (a as Range).cells.flat() : [a as Result])
/** The numbers in the arguments. Within ranges, text and yes or no do not count. */
const numbers = (args: (Arg | undefined)[]): number[] => args.flatMap((a) => (a !== undefined && isRange(a) ? flat(a).flatMap((v) => { if (v instanceof Fault) throw new Stop(v); return typeof v === 'number' ? [v] : [] }) : [num(a)]))
const rank = (v: Value) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2)
function order(a: Value, b: Value): number {
  a ??= typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0; b ??= typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0
  if (rank(a) !== rank(b)) return rank(a) - rank(b)
  const [x, y] = typeof a === 'string' ? [a.toLowerCase(), (b as string).toLowerCase()] : [Number(a), Number(b)]
  return x < y ? -1 : x > y ? 1 : 0
}
const compares: Record<string, (n: number) => boolean> = { '=': (n) => n === 0, '<>': (n) => n !== 0, '<': (n) => n < 0, '>': (n) => n > 0, '<=': (n) => n <= 0, '>=': (n) => n >= 0 }
/** What SUMIF and its like look for: 5, ">5", "text", "te*t". */
function wanted(a: Arg | undefined): (v: Result) => boolean {
  const want = single(a), m = typeof want === 'string' ? /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(want)! : undefined
  const op = m?.[1] ?? '=', text = m ? m[2]! : '', to: Value = m ? (text.trim() && Number.isFinite(Number(text)) ? Number(text) : text) : want
  if (typeof to === 'string' && (op === '=' || op === '<>')) {
    const like = new RegExp(`^${to.replace(/~([*?~])|[*?]|[\\^$.|+()[\]{}]/g, (c, own?: string) => (own ? `\\${own}` : c === '*' ? '[\\s\\S]*' : c === '?' ? '[\\s\\S]' : `\\${c}`))}$`, 'i')
    return (v) => (!(v instanceof Fault) && (to === '' ? v === undefined || v === '' : typeof v === 'string' && like.test(v))) === (op === '=')
  }
  return (v) => (v instanceof Fault || v === undefined || rank(v) !== rank(to) ? op === '<>' : compares[op]!(order(v, to)))
}
const round = (n: number, d: number, how: (x: number) => number) => { const k = 10 ** Math.trunc(d), x = Number((Math.abs(n) * k).toPrecision(15)); return (Math.sign(n) * how(x)) / k }
const day = (n: number) => new Date(Math.round((n - 25569) * 86_400_000))
const mean = (n: number[]) => (n.length ? n.reduce((a, b) => a + b, 0) / n.length : fail('#DIV/0!'))
const spread = (n: number[], less: number) => { if (n.length <= less) return fail('#DIV/0!'); const m = mean(n); return Math.sqrt(n.reduce((a, b) => a + (b - m) ** 2, 0) / (n.length - less)) }
/** Rows of `args` (range, condition, range, condition …) for which all conditions hold. */
function matching(args: (Arg | undefined)[]): (i: number) => boolean {
  const pairs = Array.from({ length: args.length / 2 }, (_, i) => ({ cells: flat(args[2 * i]), ok: wanted(args[2 * i + 1]) }))
  if (args.length % 2 || pairs.some((p) => p.cells.length !== pairs[0]!.cells.length)) return fail('#VALUE!')
  return (i) => pairs.every((p) => p.ok(p.cells[i]))
}
const picked = (values: Arg | undefined, ok: (i: number) => boolean) => flat(values).flatMap((v, i) => { if (!ok(i)) return []; if (v instanceof Fault) throw new Stop(v); return typeof v === 'number' ? [v] : [] })
const sameSize = (a: Arg | undefined, b: Arg | undefined) => { if (flat(a).length !== flat(b).length) throw new Unknown() }
const sum = (n: number[]) => n.reduce((a, b) => a + b, 0)

const FUNCTIONS: Record<string, (...a: (Arg | undefined)[]) => Arg> = {
  SUM: (...a) => sum(numbers(a)), PRODUCT: (...a) => numbers(a).reduce((x, y) => x * y, 1), AVERAGE: (...a) => mean(numbers(a)),
  MIN: (...a) => numbers(a).reduce((x, y) => Math.min(x, y), Infinity) || 0, MAX: (...a) => numbers(a).reduce((x, y) => Math.max(x, y), -Infinity) || 0,
  COUNT: (...a) => a.flatMap(flat).filter((v) => typeof v === 'number').length, COUNTA: (...a) => a.flatMap(flat).filter((v) => v !== undefined).length,
  COUNTBLANK: (a) => flat(a).filter((v) => v === undefined || v === '').length,
  MEDIAN: (...a) => { const n = numbers(a).sort((x, y) => x - y), m = n.length >> 1; return n.length ? (n.length % 2 ? n[m]! : (n[m - 1]! + n[m]!) / 2) : fail('#NUM!') },
  STDEV: (...a) => spread(numbers(a), 1), 'STDEV.S': (...a) => spread(numbers(a), 1), 'STDEV.P': (...a) => spread(numbers(a), 0),
  AND: (...a) => a.flatMap(flat).filter((v) => v !== undefined).every((v) => truth(v)), OR: (...a) => a.flatMap(flat).filter((v) => v !== undefined).some((v) => truth(v)), NOT: (a) => !truth(a),
  ROUND: (n, d) => round(num(n), num(d), Math.round), ROUNDUP: (n, d) => round(num(n), num(d), Math.ceil), ROUNDDOWN: (n, d) => round(num(n), num(d), Math.floor), INT: (n) => Math.floor(num(n)),
  ABS: (n) => Math.abs(num(n)), SQRT: (n) => (num(n) < 0 ? fail('#NUM!') : Math.sqrt(num(n))), POWER: (a, b) => num(a) ** num(b), MOD: (a, b) => { const x = num(a), y = num(b); return y ? x - y * Math.floor(x / y) : fail('#DIV/0!') },
  SUMIF: (where, what, values = where) => { sameSize(where, values); return sum(picked(values, matching([where, what]))) }, AVERAGEIF: (where, what, values = where) => { sameSize(where, values); return mean(picked(values, matching([where, what]))) },
  COUNTIF: (where, what) => flat(where).filter(wanted(what)).length,
  SUMIFS: (values, ...where) => { sameSize(values, where[0]); return sum(picked(values, matching(where))) }, AVERAGEIFS: (values, ...where) => { sameSize(values, where[0]); return mean(picked(values, matching(where))) },
  COUNTIFS: (...where) => { const ok = matching(where); return flat(where[0]).filter((_, i) => ok(i)).length },
  SUMPRODUCT: (...a) => { const lists = a.map(flat); for (const l of a) sameSize(l, a[0]); return sum(lists[0]!.map((_, i) => lists.reduce((p, l) => { const v = l[i]; if (v instanceof Fault) throw new Stop(v); return p * (typeof v === 'number' ? v : 0) }, 1))) },
  VLOOKUP: (what, table, col, near) => {
    // Without the last argument it searches as in a sorted list, which goes wrong in ways of its own.
    if (near === undefined || truth(near) || !isRange(table!)) throw new Unknown()
    const ok = wanted(what), row = table.cells.find((r) => ok(r[0])), i = num(col) - 1
    return !row ? fail('#N/A') : i in table.cells[0]! ? row[i] ?? 0 : fail('#REF!')
  },
  MATCH: (what, list, how) => { if (how === undefined || num(how) !== 0) throw new Unknown(); const i = flat(list).findIndex(wanted(what)); return i < 0 ? fail('#N/A') : i + 1 },
  INDEX: (table, a, b) => {
    if (!isRange(table!)) throw new Unknown()
    const { cells } = table, one = b === undefined && cells.length === 1, r = one ? 0 : num(a) - 1, c = one ? num(a) - 1 : b === undefined ? 0 : num(b) - 1
    if (r < 0 || c < 0 || (b === undefined && !one && cells[0]!.length > 1)) throw new Unknown()
    return r < cells.length && c < cells[0]!.length ? cells[r]![c] ?? 0 : fail('#REF!')
  },
  CONCATENATE: (...a) => a.map(str).join(''), CONCAT: (...a) => a.flatMap(flat).map(str).join(''),
  TEXTJOIN: (by, skip, ...a) => a.flatMap(flat).map(str).filter((s) => s || !truth(skip)).join(str(by)),
  LEFT: (s, n) => str(s).slice(0, n === undefined ? 1 : num(n)), RIGHT: (s, n) => { const k = n === undefined ? 1 : num(n); return k ? str(s).slice(-k) : '' }, MID: (s, at, n) => str(s).substr(num(at) - 1, num(n)),
  LEN: (s) => str(s).length, UPPER: (s) => str(s).toUpperCase(), LOWER: (s) => str(s).toLowerCase(), TRIM: (s) => str(s).trim().replace(/ +/g, ' '),
  DATE: (y, m, d) => Date.UTC(num(y), num(m) - 1, num(d)) / 86_400_000 + 25569, YEAR: (n) => day(num(n)).getUTCFullYear(), MONTH: (n) => day(num(n)).getUTCMonth() + 1, DAY: (n) => day(num(n)).getUTCDate(),
  PMT: (rate, n, now, then, early) => { const r = num(rate), k = num(n), pv = num(now), fv = num(then), q = (1 + r) ** k; return r ? (-r * (pv * q + fv)) / ((1 + (truth(early) ? r : 0)) * (q - 1)) : -(pv + fv) / k },
}

/** Gives the result of the formula in a cell, or nothing where it cannot be worked out. */
export function calculator(tables: Table[]): (table: number, row: number, col: number) => Result {
  const done = new Map<string, Result | Unknown>(), busy = new Set<string>()
  const cell = (t: number, row: number, col: number): Result => {
    const raw = tables[t]!.rows[row]?.[col]
    if (!raw?.formula || raw.value !== undefined) return typeof raw?.value === 'string' && /^#(DIV\/0!|N\/A|NAME\?|NUM!|REF!|VALUE!|NULL!)$/.test(raw.value) ? new Fault(raw.value) : raw?.value
    const key = `${t} ${row} ${col}`, had = done.get(key)
    if (had instanceof Unknown) throw had
    if (done.has(key)) return had as Result
    if (busy.has(key)) throw new Unknown()
    busy.add(key)
    try {
      const v = run(parse(raw.formula), t), out = isRange(v) ? single(v) ?? 0 : v ?? 0
      const right = typeof out === 'number' && !Number.isFinite(out) ? new Fault('#NUM!') : out
      done.set(key, right)
      return right
    } catch (e) {
      if (e instanceof Stop) { done.set(key, e.fault); return e.fault }
      const open = e instanceof Unknown ? e : new Unknown()
      done.set(key, open)
      throw open
    } finally { busy.delete(key) }
  }
  const run = (n: Node, t: number): Arg => {
    if (n.k === 'value') return n.v
    if (n.k === 'fault') return new Fault(n.code)
    if (n.k === 'range') {
      const at = n.sheet === undefined ? t : tables.findIndex((x) => x.name.toLowerCase() === n.sheet!.toLowerCase()), of = tables[at]
      if (!of) return fail('#REF!')
      const last = Math.min(n.r2, Math.max(n.r1, of.rows.length - 1))
      if ((of.maxRow !== undefined && n.r2 >= of.maxRow) || (of.maxCol !== undefined && n.c2 >= of.maxCol)) throw new Unknown()
      if (n.one) return cell(at, n.r1, n.c1)
      if ((last - n.r1 + 1) * (n.c2 - n.c1 + 1) > 500_000) throw new Unknown()
      return { cells: Array.from({ length: last - n.r1 + 1 }, (_, r) => Array.from({ length: n.c2 - n.c1 + 1 }, (_, c) => cell(at, n.r1 + r, n.c1 + c))) }
    }
    if (n.k === 'call') {
      const arg = (i: number) => (n.args[i] ? run(n.args[i], t) : undefined)
      // Only the side that is taken is worked out.
      if (n.name === 'IF') return truth(arg(0)) ? (n.args.length > 1 ? arg(1) ?? 0 : true) : n.args.length > 2 ? arg(2) ?? 0 : false
      if (n.name === 'IFERROR' || n.name === 'IFNA') {
        const other = (f: Fault) => { if (n.name === 'IFERROR' || f.code === '#N/A') return arg(1) ?? 0; throw new Stop(f) }
        try { const v = arg(0); return v instanceof Fault ? other(v) : v ?? 0 } catch (e) { if (e instanceof Stop) return other(e.fault); throw e }
      }
      const f = Object.hasOwn(FUNCTIONS, n.name) ? FUNCTIONS[n.name] : undefined
      if (!f) throw new Unknown()
      return f(...n.args.map((_, i) => arg(i)))
    }
    const a = run(n.a, t)
    if (!n.b) return n.op === '%' ? num(a) / 100 : n.op === '-' ? -num(a) : single(a)
    const b = run(n.b, t)
    if (n.op === '&') return str(a) + str(b)
    if (compares[n.op]) return compares[n.op]!(order(single(a), single(b)))
    const x = num(a), y = num(b)
    return n.op === '+' ? x + y : n.op === '-' ? x - y : n.op === '*' ? x * y : n.op === '^' ? x ** y : y ? x / y : fail('#DIV/0!')
  }
  // In reading order, so that long columns that build on the row above do not go deep.
  tables.forEach((s, t) => s.rows.forEach((r, y) => r?.forEach((c, x) => { if (c?.formula) try { cell(t, y, x) } catch {} })))
  return (t, row, col) => { try { return cell(t, row, col) } catch { return undefined } }
}
