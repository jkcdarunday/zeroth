import { expect, it } from 'vitest'
import { nextRun, parseSchedule } from '../src/core/schedule'
import { plainText } from '../src/core/terminals'
import { parseFrontmatter } from '../src/core/frontmatter'
import { acquireSlot } from '../src/core/providers/queue'

const at = (s: string) => new Date(s).getTime()
const next = (cron: string, from: string) => { const n = nextRun(cron, at(from)); return n && new Date(n).toString().slice(0, 21) }
const day = (s: string) => new Date(s).toString().slice(0, 21)

it('finds the next time of a cron schedule', () => {
  expect(next('*/15 * * * *', '2026-12-26T10:07:30')).toBe(day('2026-12-26T10:15'))
  expect(next('0 9 * * 1-5', '2026-12-26T10:00')).toBe(day('2026-12-28T09:00'))
  expect(next('30 8 1 * *', '2026-12-26T10:00')).toBe(day('2027-01-01T08:30'))
  expect(next('0 0 29 2 *', '2026-12-26T10:00')).toBe(day('2028-02-29T00:00'))
  expect(next('0 12 13 * 5', '2026-12-26T10:00')).toBe(day('2027-01-01T12:00'))
  expect(next('0 0 * * 7', '2026-12-26T10:00')).toBe(day('2026-12-27T00:00'))
  expect(next('0 0 31 2 *', '2026-12-26T10:00')).toBeUndefined()
  for (const bad of ['* * * *', '60 * * * *', '*/0 * * * *', 'a * * * *', '5-1 * * * *']) expect(() => nextRun(bad, 0), bad).toThrow()
})

it('reads schedules as people write them', () => {
  expect(parseSchedule('every 10m check CI')).toEqual({ cron: '*/10 * * * *', prompt: 'check CI' })
  expect(parseSchedule('every 2 hours look\nagain')).toEqual({ cron: '0 */2 * * *', prompt: 'look\nagain' })
  expect(parseSchedule('daily at 9:05 report')).toEqual({ cron: '5 9 * * *', prompt: 'report' })
  expect(parseSchedule('0 9 * * 1-5 stand-up notes')).toEqual({ cron: '0 9 * * 1-5', prompt: 'stand-up notes' })
  expect(() => parseSchedule('daily 25:00 x')).toThrow()
  expect(() => parseSchedule('sometimes x')).toThrow('Write it like')
})

it('turns terminal output into plain text', () => {
  expect(plainText('\x1b[32mok\x1b[0m\r\n10%\r50%\r100%\r\n\x1b]0;title\x07done\r\n')).toBe('ok\n100%\ndone')
})

it('reads frontmatter with quotes and folded text', () => {
  expect(parseFrontmatter('---\nname: "x"\ndescription: >\n  one\n  two\n---\nBody\n---\nmore')).toEqual({ data: { name: 'x', description: 'one two' }, body: 'Body\n---\nmore' })
  expect(parseFrontmatter('no frontmatter').body).toBe('no frontmatter')
})

it('hands out request slots in order, within the limit, and survives aborts', async () => {
  const log: string[] = []
  const signal = new AbortController().signal
  const take = (n: string, limit: number, s = signal) => acquireSlot('k', s, () => log.push(`wait ${n}`), limit).then((r) => { log.push(`go ${n}`); return r })
  const a = await take('a', 1)
  const abort = new AbortController()
  const b = take('b', 1, abort.signal).catch(() => log.push('b gave up'))
  const c = take('c', 1)
  abort.abort()
  await b
  a(); a()
  ;(await c)()
  expect(log).toEqual(['go a', 'wait b', 'wait c', 'b gave up', 'go c'])
  const [x, y] = [await take('x', 2), await take('y', 2)]
  x(); y()
  expect(log.slice(5)).toEqual(['go x', 'go y'])
})

it('follows calendar rules', () => {
  expect(next('FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9', '2026-12-26T10:00')).toBe(day('2026-12-28T09:00'))
  expect(next('RRULE:FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=17;BYMINUTE=30', '2026-12-26T10:00')).toBe(day('2027-01-29T17:30'))
  expect(next('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1;BYHOUR=9', '2026-12-26T10:00')).toBe(day('2027-01-01T09:00'))
  expect(next('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;BYHOUR=9', '2027-01-30T10:00')).toBe(day('2027-02-26T09:00'))
  expect(next('FREQ=MONTHLY;BYMONTHDAY=-1;BYHOUR=0', '2028-02-01T00:00')).toBe(day('2028-02-29T00:00'))
  expect(next('DTSTART:20261204T1600 FREQ=WEEKLY;INTERVAL=2', '2026-12-26T10:00')).toBe(day('2027-01-01T16:00'))
  expect(next('DTSTART:20261201T0800 FREQ=DAILY;COUNT=3', '2026-12-02T09:00')).toBe(day('2026-12-03T08:00'))
  expect(next('DTSTART:20261201T0800 FREQ=DAILY;COUNT=3', '2026-12-03T09:00')).toBeUndefined()
  expect(next('FREQ=DAILY;BYHOUR=9;UNTIL=20261227', '2026-12-26T10:00')).toBe(day('2026-12-27T09:00'))
  expect(next('FREQ=DAILY;BYHOUR=9;UNTIL=20261227', '2026-12-27T10:00')).toBeUndefined()
  expect(next('FREQ=HOURLY;INTERVAL=6', '2026-12-26T10:00')).toBe(day('2026-12-26T12:00'))
  expect(next('FREQ=YEARLY;BYMONTH=3;BYDAY=2SU;BYHOUR=2', '2026-12-26T10:00')).toBe(day('2027-03-14T02:00'))
  expect(next('DTSTART:20240229T0900 FREQ=YEARLY', '2026-12-26T10:00')).toBe(day('2028-02-29T09:00'))
  for (const bad of ['FREQ=DAILY', 'FREQ=SOMETIMES;BYHOUR=1', 'FREQ=DAILY;BYHOUR=24', 'FREQ=DAILY;COUNT=2;BYHOUR=1', 'FREQ=WEEKLY;BYDAY=1MO;BYHOUR=1', 'FREQ=DAILY;BYHOUR=1;BYWEEKNO=3']) expect(() => nextRun(bad, 0), bad).toThrow()
  expect(parseSchedule('FREQ=WEEKLY;BYDAY=FR;BYHOUR=16 tidy up')).toEqual({ cron: 'FREQ=WEEKLY;BYDAY=FR;BYHOUR=16', prompt: 'tidy up' })
})
