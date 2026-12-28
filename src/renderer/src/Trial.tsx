import { Check, CircleDashed, LoaderCircle, Minus, TriangleAlert, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Trial, TrialStep } from '../../shared/models'
import type { CoordinateSpace, ModelRef } from '../../shared/types'
import { api, bridge } from './api'
import { Button } from './Button'
import { Row, Sheet } from './SettingsParts'

export const VERDICT: Record<NonNullable<Trial['verdict']>, string> = { good: 'Good for agent work', fair: 'Works, with some mistakes', weak: 'Weak at changing files', chat: 'Only for chatting' }
const ADVICE: Record<NonNullable<Trial['verdict']>, string> = {
  good: 'It used the tools, changed the right place and answered from what it had read.', fair: 'It got there, but expect to check its work and to help it along.',
  weak: 'It can read and answer, but its changes to files are likely to fail. A larger model or a finer size of this one may do better.', chat: 'It does not use the tools as it should, so it cannot work on files. A larger model may do better.',
}
const NAME: Record<TrialStep['id'], [string, string]> = {
  call: ['Uses a tool', 'Reads a file when asked to'], edit: ['Changes a file', 'One of twelve pieces that look alike'], answer: ['Answers and stops', 'With a number from the file'], picture: ['Clicks in a picture', 'Needed for the browser and the desktop'],
}
const WHY: Record<NonNullable<TrialStep['why']>, string> = {
  tries: 'Only after some mistakes', wrong: 'Its calls were wrong', talked: 'It talked instead of using the tool', misplaced: 'It did not change the right place', cut: 'It did not come to an end', endless: 'It went on calling tools',
  blind: 'This model does not see pictures', beside: 'It clicked beside it', grid: 'It counts on a grid from 0 to 1000, though it was told pixels.', pixels: 'It counts in pixels, though it was told a grid.',
}
const MARK = { waiting: <CircleDashed />, running: <LoaderCircle className="spin" />, good: <Check className="good" />, fair: <TriangleAlert className="fair" />, bad: <X className="bad" />, skipped: <Minus /> }

/** Gives a model a short piece of agent work and shows how it does. Closing it stops the work. */
export function TrialSheet({ of, onPoints, onClose }: { of: ModelRef; /** Keeps how this model points in pictures. */ onPoints?(points: CoordinateSpace): void | Promise<void>; onClose(): void }) {
  const [trial, setTrial] = useState<Trial>(), [problem, setProblem] = useState<string>(), going = useRef(false)
  const start = () => { if (going.current) return; going.current = true; setTrial(undefined); setProblem(undefined); void api.tryModel(of).then(setTrial, (e: Error) => setProblem(e.message)).finally(() => { going.current = false }) }
  useEffect(() => {
    const off = bridge.onEvent((e) => { if (e.type === 'trial' && e.trial.ref.model === of.model && e.trial.ref.providerId === of.providerId) setTrial(e.trial) })
    start()
    return () => { off(); if (going.current) void api.stopTrial() }
  }, [])
  const over = !!problem || (trial && !trial.running), bad = problem ?? trial?.error, speed = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString('en')} tokens per second`
  return (
    <Sheet title="Try it out" note={<span translate="no">{of.model}</span>} onClose={onClose} actions={over && <Button type="button" onClick={start}>Try again</Button>}>
      <p className="trial-hint">{over || trial ? 'A made-up task, so nothing on this computer is touched.' : 'A model that is not in memory is loaded first, which can take a while.'}</p>
      {(trial?.steps ?? []).map((s) => <Row key={s.id} className="trial-step" label={<>{MARK[s.state]}<span>{NAME[s.id][0]}</span></>} note={s.why ? WHY[s.why] : NAME[s.id][1]}>{s.why === 'tries' && !!s.n && <span className="state">{`Try ${s.n}`}</span>}{onPoints && (s.why === 'grid' || s.why === 'pixels' || s.why === 'beside') && <Button type="button" onClick={() => void Promise.resolve(onPoints('square')).then(() => setTimeout(start, 300))}>Use square pictures</Button>}</Row>)}
      {trial?.speed !== undefined && <Row label="Writes" note={trial.speed < 8 ? 'Slow for agent work, which takes many steps' : undefined}><span className="state">{speed(trial.speed)}</span></Row>}
      {trial?.reading !== undefined && <Row label="Reads" note={trial.reading < 150 ? 'Slow: long files and pages will take a while' : undefined}><span className="state">{speed(trial.reading)}</span></Row>}
      {bad && <p className="warning" role="alert">{bad}</p>}
      {trial?.verdict && !trial.running && <div className={`verdict ${trial.verdict}`} role="status"><strong>{VERDICT[trial.verdict]}</strong><small>{ADVICE[trial.verdict]} It was one try, so the next can go a little differently.</small></div>}
    </Sheet>
  )
}
