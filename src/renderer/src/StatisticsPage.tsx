import { NAME } from '../../shared/brand'
import { useEffect, useState } from 'react'
import { streaks } from '../../core/stats'
import type { Settings, Statistics } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { choosePicture } from './picture'
import { type PageProps, Row, Section, Text } from './SettingsParts'

// A small k, as everywhere else.
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }), short = { format: (n: number) => compact.format(n).replace('K', 'k') }, full = new Intl.NumberFormat()
const span = (ms: number) => { const m = Math.round(ms / 60_000); return m < 1 ? `${Math.round(ms / 1000)} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min` }
const DAYS = 30

/** A picture to show around, made here. */
async function card(stats: Statistics, s: Settings): Promise<HTMLCanvasElement> {
  const c = document.createElement('canvas'), g = c.getContext('2d')!, W = c.width = 1200, H = c.height = 630, accent = '#5b8def'
  const font = (px: number, w = 400) => { g.font = `${w} ${px}px Inter, system-ui, sans-serif` }
  g.fillStyle = '#15171c'; g.fillRect(0, 0, W, H); g.fillStyle = accent; g.fillRect(0, 0, 10, H)
  let left = 70
  if (s.profile.picture) { const i = new Image(); i.src = s.profile.picture; await i.decode().catch(() => {}); if (i.naturalWidth) { g.save(); g.beginPath(); g.arc(125, 125, 55, 0, 7); g.clip(); const k = Math.max(110 / i.naturalWidth, 110 / i.naturalHeight); g.drawImage(i, 125 - i.naturalWidth * k / 2, 125 - i.naturalHeight * k / 2, i.naturalWidth * k, i.naturalHeight * k); g.restore(); left = 210 } }
  g.fillStyle = '#f2f3f5'; font(46, 600); g.fillText((s.profile.name || 'My agents').slice(0, 34), left, 122); g.fillStyle = '#9aa1ad'; font(24); g.fillText((s.profile.about || 'with models on my own computer').slice(0, 70), left, 160)
  const all = Object.values(stats.days), sum = (k: 'written' | 'runs' | 'ms') => all.reduce((a, d) => a + d[k], 0), { current, best } = streaks(stats.days)
  const tiles: [string, string][] = [['Runs', full.format(sum('runs'))], ['Tokens written', short.format(sum('written'))], ['Time at work', span(sum('ms'))], ['Days in a row', `${current}, most ${best}`]]
  tiles.forEach(([l, v], i) => { const x = 70 + i * 275; g.fillStyle = '#9aa1ad'; font(21); g.fillText(l, x, 250); g.fillStyle = '#f2f3f5'; font(36, 600); g.fillText(v, x, 296) })
  // A square for each day of the last half year, week by week.
  const weeks = 38, size = 23, gap = 5, end = new Date(); end.setHours(12, 0, 0, 0)
  const most = Math.max(1, ...all.map((d) => d.written))
  for (let w = 0; w < weeks; w++) for (let d = 0; d < 7; d++) {
    const day = new Date(end); day.setDate(day.getDate() - ((weeks - 1 - w) * 7 + (end.getDay() - d)))
    if (day > end) continue
    const n = stats.days[`${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`]?.written ?? 0
    g.globalAlpha = n ? 0.25 + 0.75 * Math.sqrt(n / most) : 1; g.fillStyle = n ? accent : '#23262d'
    g.beginPath(); g.roundRect(70 + w * (size + gap), 356 + d * (size + gap), size, size, 5); g.fill(); g.globalAlpha = 1
  }
  g.fillStyle = '#9aa1ad'; font(19); g.fillText(NAME, W - 160, 598)
  return c
}

function Card({ stats, draft, set }: { stats: Statistics } & Pick<PageProps, 'draft' | 'set'>) {
  const [url, setUrl] = useState<string>(), [said, setSaid] = useState<string>(), p = draft.profile, put = (x: Partial<typeof p>) => set({ profile: { ...p, ...x } })
  useEffect(() => { let on = true; void card(stats, draft).then((c) => on && setUrl(c.toDataURL('image/png'))); return () => { on = false } }, [stats, p.name, p.about, p.picture])
  const pick = () => choosePicture(220, (picture) => put({ picture }))
  return <Section title="Card" note="A picture with your numbers, to save or copy. Nothing is sent anywhere.">
    <Row label="Name"><Text value={p.name} placeholder="Your name" onChange={(name) => put({ name })} /></Row>
    <Row label="Line below it"><Text value={p.about} placeholder="with models on my own computer" onChange={(about) => put({ about })} /></Row>
    <Row label="Picture"><Button type="button" onClick={pick}>Choose</Button>{p.picture && <Button type="button" onClick={() => put({ picture: '' })}>Remove</Button>}</Row>
    {url && <><img className="profile-card" src={url} alt="Card with your statistics" /><div className="row"><Button type="button" onClick={() => void api.saveAs('my-agents.png', url.split(',')[1]!)}>Save</Button><Button type="button" onClick={() => void card(stats, draft).then((c) => c.toBlob((b) => b && void navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]).then(() => setSaid('Copied.'), (e: Error) => setSaid(e.message))))}>Copy</Button>{said && <small role="status">{said}</small>}</div></>}
  </Section>
}

/** Without `set` it is only to look at. */
export function StatisticsPage({ draft, set }: Pick<PageProps, 'draft'> & Partial<Pick<PageProps, 'set'>>) {
  const [stats, setStats] = useState<Statistics>()
  const [table, setTable] = useState(false)
  const [over, setOver] = useState<number>()
  useEffect(() => { void api.statistics().then(setStats, () => {}) }, [])
  if (!stats) return null
  const all = Object.values(stats.days), sum = (k: 'read' | 'written' | 'runs' | 'ms') => all.reduce((a, d) => a + d[k], 0)
  if (!all.length) return <small>Nothing yet. This page fills up as threads run.</small>
  const { current, best } = streaks(stats.days)
  const last = Array.from({ length: DAYS }, (_, i) => {
    const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - (DAYS - 1 - i))
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    return { date: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), ...(stats.days[key] ?? { read: 0, written: 0, runs: 0, ms: 0 }) }
  })
  const max = Math.max(1, ...last.map((d) => d.written)), unit = 10 ** Math.floor(Math.log10(max)), top = [1, 2, 5, 10].map((m) => m * unit).find((n) => n >= max)!
  const W = 600, H = 130, slot = W / DAYS, wide = Math.min(24, slot - 6), hit = over === undefined ? undefined : last[over]!
  const bar = (v: number, i: number) => {
    const h = Math.max(2, (v / top) * H), x = i * slot + (slot - wide) / 2, r = Math.min(4, h), y = H - h
    return `M${x},${H}V${y + r}Q${x},${y} ${x + r},${y}H${x + wide - r}Q${x + wide},${y} ${x + wide},${y + r}V${H}Z`
  }
  return (
    <>
      <div className="tiles">
        {([['Tokens written', short.format(sum('written')), full.format(sum('written'))], ['Tokens read', short.format(sum('read')), full.format(sum('read'))], ['Runs', full.format(sum('runs'))], ['Time at work', span(sum('ms'))],
          ['Days in a row', String(current), `The most were ${best}`], ['Longest run', stats.longest ? span(stats.longest.ms) : '0 s', stats.longest?.title]] as [string, string, string?][])
          .map(([label, value, title]) => <div key={label} title={title}><small>{label}</small><strong>{value}</strong></div>)}
      </div>
      <Section title={`Tokens written per day, last ${DAYS} days`} actions={<Button type="button" onClick={() => setTable(!table)}>{table ? 'Show the chart' : 'Show as a table'}</Button>} />
      {table ? (
        <table className="site-rules"><thead><tr><th>Day</th><th>Written</th><th>Read</th><th>Runs</th><th>Time</th></tr></thead><tbody>
          {last.filter((d) => d.runs || d.read).toReversed().map((d) => <tr key={d.date}><td>{d.date}</td><td>{full.format(d.written)}</td><td>{full.format(d.read)}</td><td>{d.runs}</td><td>{span(d.ms)}</td></tr>)}
        </tbody></table>
      ) : (
        <div className="chart" onMouseLeave={() => setOver(undefined)}>
          <svg viewBox={`-44 -8 ${W + 48} ${H + 30}`} role="img" aria-label={`Tokens written per day; the most were ${full.format(max)}`}>
            {[0, 0.5, 1].map((f) => <g key={f}><line x1={0} x2={W} y1={H - f * H} y2={H - f * H} /><text x={-8} y={H - f * H + 4} textAnchor="end">{short.format(f * top)}</text></g>)}
            {last.map((d, i) => <g key={i} tabIndex={0} aria-label={`${d.date}: ${full.format(d.written)} tokens`} onMouseEnter={() => setOver(i)} onFocus={() => setOver(i)} onBlur={() => setOver(undefined)}>
              {d.written > 0 && <path d={bar(d.written, i)} className={over === i ? 'on' : ''} />}<rect x={i * slot} y={-8} width={slot} height={H + 8} /></g>)}
            {[0, 14, 29].map((i) => <text key={i} x={i * slot + slot / 2} y={H + 17} textAnchor={i === 29 ? 'end' : i ? 'middle' : 'start'}>{last[i]!.date}</text>)}
          </svg>
          {hit && <div className="tip" style={{ left: `${((44 + (over! + 0.5) * slot) / (W + 48)) * 100}%` }}><b>{full.format(hit.written)}</b> written<br />{full.format(hit.read)} read, {hit.runs} run{hit.runs === 1 ? '' : 's'}<br />{hit.date}</div>}
        </div>
      )}
      <small>Counted since this page exists, on this computer only. “Read” counts the whole context again for every step, as the model server reports it.</small>
      {set && <Card stats={stats} draft={draft} set={set} />}
    </>
  )
}
