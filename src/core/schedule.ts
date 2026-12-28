import { isRule, nextByRule, parseRule } from './rrule'

const RANGES = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]] as const

/** Five-field cron: numbers, *, lists, ranges and steps. Times are local. */
export function parseCron(expr: string): Set<number>[] {
  const fields = expr.trim().split(/\s+/)
  if (fields.length !== 5) throw new Error('A schedule has five fields: minute hour day month weekday.')
  return fields.map((field, i) => {
    const [min, max] = RANGES[i]!
    const values = new Set<number>()
    for (const part of field.split(',')) {
      const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part)
      if (!m) throw new Error(`"${part}" is not valid in a schedule.`)
      const step = Number(m[4] ?? 1)
      const from = m[1] === '*' ? min : Number(m[2])
      const to = m[1] === '*' ? max : m[3] !== undefined ? Number(m[3]) : m[4] ? max : from
      if (!step || from < min || to > max || from > to) throw new Error(`"${part}" is out of range in a schedule.`)
      for (let v = from; v <= to; v += step) values.add(i === 4 ? v % 7 : v)
    }
    return values
  })
}

/** The next time of a cron expression or a calendar rule. */
export function nextRun(expr: string, after: number): number | undefined {
  if (isRule(expr)) return nextByRule(expr, after)
  const [minute, hour, day, month, weekday] = parseCron(expr) as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>]
  const f = expr.trim().split(/\s+/)
  const d = new Date(after)
  d.setSeconds(0, 0)
  d.setMinutes(d.getMinutes() + 1)
  const limit = after + 4 * 366 * 86_400_000
  while (d.getTime() < limit) {
    const byDay = day.has(d.getDate()), byWeekday = weekday.has(d.getDay())
    // Standard cron: when both day fields are restricted, either one may match.
    const dayOk = f[2] !== '*' && f[4] !== '*' ? byDay || byWeekday : byDay && byWeekday
    if (!month.has(d.getMonth() + 1) || !dayOk) { d.setDate(d.getDate() + 1); d.setHours(0, 0) }
    else if (!hour.has(d.getHours())) d.setHours(d.getHours() + 1, 0)
    else if (!minute.has(d.getMinutes())) d.setMinutes(d.getMinutes() + 1)
    else return d.getTime()
  }
  return undefined
}

/** Reads "/schedule every 10m <prompt>", "every 2h", "daily 9:30" or a cron expression. */
export function parseSchedule(text: string): { cron: string; prompt: string } {
  let m = /^every\s+(\d+)\s*(m|min|minutes?|h|hours?)\s+([\s\S]+)$/i.exec(text)
  if (m) {
    const n = Number(m[1]), hours = m[2]!.toLowerCase().startsWith('h')
    if (n < 1 || n > (hours ? 23 : 59)) throw new Error(hours ? 'Use 1 to 23 hours.' : 'Use 1 to 59 minutes.')
    return { cron: hours ? `0 */${n} * * *` : `*/${n} * * * *`, prompt: m[3]!.trim() }
  }
  m = /^daily\s+(?:at\s+)?(\d{1,2}):(\d{2})\s+([\s\S]+)$/i.exec(text)
  if (m) return check(`${Number(m[2])} ${Number(m[1])} * * *`, m[3]!)
  m = /^((?:[\d*,/-]+\s+){4}[\d*,/-]+)\s+([\s\S]+)$/.exec(text)
  if (m) return check(m[1]!, m[2]!)
  m = /^((?:DTSTART\S*\s+)?(?:RRULE:)?FREQ=\S+)\s+([\s\S]+)$/i.exec(text)
  if (m) { parseRule(m[1]!); return { cron: m[1]!, prompt: m[2]!.trim() } }
  throw new Error('Write it like: /schedule every 10m check the build, or /schedule daily 9:00 summarise new issues')
}
const check = (cron: string, prompt: string) => { parseCron(cron); return { cron, prompt: prompt.trim() } }
