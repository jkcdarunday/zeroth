/** Calendar rules (RFC 5545), such as "FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=17", with an optional DTSTART. Times are local. */
const WEEK = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const KNOWN = ['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'WKST', 'BYMONTH', 'BYMONTHDAY', 'BYDAY', 'BYHOUR', 'BYMINUTE', 'BYSETPOS']
const YEARS = 8
const DAY = 86_400_000
type Freq = 'MINUTELY' | 'HOURLY' | 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
interface Rule { freq: Freq; interval: number; count?: number; until?: number; start?: Date; weekStart: number; months?: number[]; monthDays?: number[]; days?: { n: number; day: number }[]; hours?: number[]; minutes?: number[]; positions?: number[] }

export const isRule = (text: string) => /^\s*(?:DTSTART|RRULE|FREQ=)/i.test(text)

function moment(text: string): Date {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/i.exec(text)
  if (!m) throw new Error(`"${text}" is not a date like 20260131T0900.`)
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map((x) => Number(x ?? 0)) as [number, number, number, number, number, number]
  const at = m[7] ? new Date(Date.UTC(y, mo - 1, d, h, mi, s)) : new Date(y, mo - 1, d, h, mi, s)
  if (!m[7] && (at.getMonth() !== mo - 1 || at.getDate() !== d)) throw new Error(`"${text}" is not a date like 20260131T0900.`)
  return at
}

export function parseRule(text: string): Rule {
  let start: Date | undefined, body = ''
  for (const part of text.trim().split(/\s+/)) {
    const s = /^DTSTART(?:;[^:]*)?[:=](.+)$/i.exec(part)
    if (s) start = moment(s[1]!); else body += part.replace(/^RRULE:/i, '')
  }
  const f = new Map(body.split(';').filter(Boolean).map((p) => { const i = p.indexOf('='); return [p.slice(0, i).toUpperCase(), p.slice(i + 1).toUpperCase()] as const }))
  for (const k of f.keys()) if (!KNOWN.includes(k)) throw new Error(`"${k || body}" is not supported in a schedule.`)
  const list = (name: string, min: number, max: number) => f.get(name)?.split(',').map((v) => {
    const n = Number(v)
    if (!v || !Number.isInteger(n) || Math.abs(n) > max || n < min || (min < 0 && !n)) throw new Error(`${name}=${v} is out of range.`)
    return n
  })
  const freq = f.get('FREQ') as Freq
  if (!['MINUTELY', 'HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) throw new Error('A calendar rule needs FREQ, such as FREQ=WEEKLY.')
  const days = f.get('BYDAY')?.split(',').map((v) => {
    const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(v)
    if (!m || (m[1] && freq !== 'MONTHLY' && freq !== 'YEARLY')) throw new Error(`BYDAY=${v} does not fit here.`)
    return { n: Number(m[1] ?? 0), day: WEEK.indexOf(m[2]!) }
  })
  const rule: Rule = {
    freq, start, days, interval: list('INTERVAL', 1, 1000)?.[0] ?? 1, count: list('COUNT', 1, 100_000)?.[0], until: f.has('UNTIL') ? moment(f.get('UNTIL')!).getTime() + (f.get('UNTIL')!.includes('T') ? 0 : DAY - 1) : undefined,
    weekStart: f.has('WKST') ? WEEK.indexOf(f.get('WKST')!) : 1, months: list('BYMONTH', 1, 12), monthDays: list('BYMONTHDAY', -31, 31), hours: list('BYHOUR', 0, 23), minutes: list('BYMINUTE', 0, 59), positions: list('BYSETPOS', -366, 366),
  }
  if (rule.weekStart < 0) throw new Error('WKST needs a weekday, such as MO.')
  if (rule.count && !start) throw new Error('COUNT needs a beginning, such as DTSTART:20260131T0900.')
  if (!start && !rule.hours && freq !== 'MINUTELY' && freq !== 'HOURLY') throw new Error('Say at what time: BYHOUR=9, and BYMINUTE=30 if it is not the full hour.')
  return rule
}

const number = (d: Date) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY)
const mod = (a: number, b: number) => ((a % b) + b) % b

/** The first time after the given one. */
export function nextByRule(text: string, after: number): number | undefined {
  const r = parseRule(text), first = r.start ?? new Date(2024, 0, 1)
  const nth = (d: Date, n: number) => {
    const year = r.freq === 'YEARLY' && !r.months
    const day = year ? number(d) - number(new Date(d.getFullYear(), 0, 1)) + 1 : d.getDate(), length = year ? number(new Date(d.getFullYear() + 1, 0, 1)) - number(new Date(d.getFullYear(), 0, 1)) : new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
    return n > 0 ? Math.ceil(day / 7) === n : Math.ceil((length - day + 1) / 7) === -n
  }
  const fits = (d: Date): boolean => {
    if (r.months && !r.months.includes(d.getMonth() + 1)) return false
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
    if (r.monthDays && !r.monthDays.some((n) => (n > 0 ? n : last + n + 1) === d.getDate())) return false
    if (r.days && !r.days.some((x) => x.day === d.getDay() && (!x.n || nth(d, x.n)))) return false
    if (!r.days && r.freq === 'WEEKLY') return d.getDay() === first.getDay()
    if (!r.days && !r.monthDays) {
      if (r.freq === 'MONTHLY') return d.getDate() === first.getDate()
      if (r.freq === 'YEARLY') return d.getDate() === first.getDate() && (!!r.months || d.getMonth() === first.getMonth())
    }
    return true
  }
  const week = (d: Date) => Math.floor((number(d) - mod(d.getDay() - r.weekStart, 7)) / 7)
  const turn = (d: Date) => mod(r.freq === 'DAILY' ? number(d) - number(first) : r.freq === 'WEEKLY' ? week(d) - week(first)
    : r.freq === 'MONTHLY' ? (d.getFullYear() - first.getFullYear()) * 12 + d.getMonth() - first.getMonth() : r.freq === 'YEARLY' ? d.getFullYear() - first.getFullYear() : 0, r.interval) === 0
  const chosen = (d: Date): boolean => {
    if (!turn(d) || !fits(d)) return false
    if (!r.positions || !['WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.freq)) return true
    const y = d.getFullYear(), m = d.getMonth(), from = r.freq === 'WEEKLY' ? new Date(y, m, d.getDate() - mod(d.getDay() - r.weekStart, 7)) : r.freq === 'MONTHLY' ? new Date(y, m, 1) : new Date(y, 0, 1)
    const all: number[] = [], size = r.freq === 'WEEKLY' ? 7 : r.freq === 'MONTHLY' ? 31 : 366
    for (let i = 0; i < size; i++) {
      const x = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i)
      if ((r.freq === 'MONTHLY' && x.getMonth() !== m) || (r.freq === 'YEARLY' && x.getFullYear() !== y)) break
      if (fits(x)) all.push(number(x))
    }
    return r.positions.some((p) => all.at(p > 0 ? p - 1 : p) === number(d))
  }
  const often = r.freq === 'HOURLY' || r.freq === 'MINUTELY'
  const hours = r.hours ?? (often ? [...Array(24).keys()] : [first.getHours()]), minutes = r.minutes ?? (r.freq === 'MINUTELY' ? [...Array(60).keys()] : [first.getMinutes()])
  const sort = (l: number[]) => [...new Set(l)].sort((a, b) => a - b)
  const inTurn = (at: number) => !often || mod(Math.round((at - first.getTime()) / (r.freq === 'HOURLY' ? 3_600_000 : 60_000)), r.interval) === 0
  let left = r.count ?? Infinity
  const begin = r.count ? first : new Date(Math.max(after, r.start?.getTime() ?? 0)), end = Math.min(r.until ?? Infinity, Math.max(after, begin.getTime()) + YEARS * 366 * DAY)
  for (let d = new Date(begin.getFullYear(), begin.getMonth(), begin.getDate()); d.getTime() <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    if (!chosen(d)) continue
    for (const h of sort(hours)) for (const m of sort(minutes)) {
      const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime()
      if ((r.start && at < r.start.getTime()) || !inTurn(at)) continue
      if (at > end || --left < 0) return undefined
      if (at > after) return at
    }
  }
  return undefined
}
