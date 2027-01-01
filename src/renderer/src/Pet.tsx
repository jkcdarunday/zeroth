/** Small companions, drawn here. What they do follows what the agent does. */
import type { OwnPet, Settings } from '../../shared/types'

export type Mood = 'rest' | 'work' | 'ask' | 'done' | 'fail'
const MOODS: Mood[] = ['rest', 'work', 'ask', 'done', 'fail'], SAYS = { rest: 'Resting', work: 'Working', ask: 'Waiting for you', done: 'Finished', fail: 'Something went wrong' }
const BODY = {
  kestrel: <><path className="wing" d="M20 40C8 34 6 22 10 14c4 10 12 14 20 18z" /><path d="M24 58c-8-6-10-18-6-28 3-9 10-14 18-14 9 0 16 7 16 17 0 15-10 25-20 27z" /><path className="light" d="M30 56c-5-6-6-14-3-21 6 1 14 6 16 13-3 5-8 8-13 8z" /><path className="beak" d="M50 28l9 4-9 4z" /><path className="tail" d="M22 56l-8 12 14-8z" /></>,
  cat: <><path className="tail" d="M50 56c12 2 14-12 8-16" fill="none" strokeWidth="5" /><path d="M16 62c-2-14 2-22 8-26l-2-18 10 8h8l10-8-2 18c7 5 9 14 7 26z" /><path className="light" d="M28 62c-1-8 3-13 8-13s9 5 8 13z" /></>,
  ghost: <><path d="M14 64V32c0-12 9-20 21-20s21 8 21 20v32l-7-6-7 6-7-6-7 6-7-6z" /><path className="light" d="M28 46h14c0 6-14 6-14 0z" /></>,
  fox: <><path className="tail" d="M50 62c14 0 16-14 10-24-2 10-6 12-14 12z" /><path d="M35 64c-12 0-20-10-20-24L12 12l14 10h18l14-10-3 28c0 14-8 24-20 24z" /><path className="light" d="M35 64c-8 0-14-8-15-18 5 0 10 3 15 9 5-6 10-9 15-9-1 10-7 18-15 18z" /></>,
  frog: <><path d="M8 58c0-16 10-26 27-26s27 10 27 26c0 6-54 6-54 0z" /><circle cx="22" cy="28" r="10" /><circle cx="48" cy="28" r="10" /><path className="light" d="M20 50c8 8 22 8 30 0-4 3-26 3-30 0z" /></>,
  robot: <><path className="wing" d="M33 8h4v12h-4z" /><circle className="beak" cx="35" cy="8" r="4" /><rect x="12" y="18" width="46" height="32" rx="9" /><rect className="light" x="18" y="24" width="34" height="18" rx="6" /><path d="M20 54h30v8q0 4-4 4H24q-4 0-4-4z" /></>,
}
const EYES = { kestrel: [[40, 28]], cat: [[30, 38], [42, 38]], ghost: [[28, 32], [42, 32]], fox: [[27, 38], [43, 38]], frog: [[22, 27], [48, 27]], robot: [[27, 33], [43, 33]] } as const
export function Pet({ kind, mood, own = [], size }: { kind: Settings['pet']; mood: Mood; own?: OwnPet[]; size?: number }) {
  if (!kind) return null
  if (!(kind in BODY)) {
    const p = own.find((x) => `own:${x.id}` === kind)
    if (!p) return null
    const row = Math.min(MOODS.indexOf(mood), p.rows - 1), sheet = p.rows > 1 || p.frames > 1
    return <span className={`pet own ${mood}`} style={{ width: size, height: size }} role="img" aria-label={SAYS[mood]}>{sheet ? <i style={{ backgroundImage: `url("${p.image}")`, backgroundSize: `${p.frames * 100}% ${p.rows * 100}%`, backgroundPositionY: p.rows > 1 ? `${row / (p.rows - 1) * 100}%` : 0, animation: p.frames > 1 ? `frames ${p.frames * 0.14}s steps(${p.frames}, jump-none) infinite` : undefined }} /> : <img src={p.image} alt="" />}{(mood === 'ask' || mood === 'fail') && <b>{mood === 'ask' ? '?' : '!'}</b>}</span>
  }
  const body = kind as keyof typeof BODY
  return (
    <svg className={`pet ${kind} ${mood}`} style={{ width: size }} viewBox="0 0 70 74" role="img" aria-label={SAYS[mood]}>
      <g>{BODY[body]}{EYES[body].map(([x, y]) => <g key={x} className="eye"><circle cx={x} cy={y} r="4" /><circle className="glint" cx={x + 1.3} cy={y - 1.3} r="1.3" /></g>)}</g>
      {(mood === 'ask' || mood === 'fail') && <text x="56" y="16">{mood === 'ask' ? '?' : '!'}</text>}
    </svg>
  )
}
