import { type ReactNode, createContext, use, useEffect, useId, useRef, useState } from 'react'
import type { ApprovalMode, Settings } from '../../shared/types'
import { Button } from './Button'
import { modesFor } from './Pickers'
import { comboOf } from './shortcuts'
import { isFull } from './places'
import { Overlay } from './Overlay'

export interface PageProps { draft: Settings; /** Applies at once. */ set(patch: Partial<Settings>): void }

/** Joins a control with the name and explanation of its row. */
const RowId = createContext<string | undefined>(undefined)
const useRow = (label?: string) => { const id = use(RowId); return label ? { 'aria-label': label } : { id, 'aria-describedby': id && `${id}-note` } }

export function Section({ title, note, actions, children }: { title?: ReactNode; note?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return <section className="group">{title && <header><h2>{title}</h2>{actions}</header>}{note && <small>{note}</small>}{children && <div className="rows">{children}</div>}</section>
}
/** Name and explanation on the left, one control on the right. `below` puts the control under them. */
export function Row({ label, note, bad, below, className = '', children }: { label: ReactNode; note?: ReactNode; bad?: boolean; below?: boolean; className?: string; children?: ReactNode }) {
  const id = useId()
  return (
    <div className={`setting ${below ? 'below' : ''} ${className}`}>
      <div className="about"><label htmlFor={id}>{label}</label>{note && <small id={`${id}-note`} className={bad ? 'bad' : ''}>{note}</small>}</div>
      <div className="control"><RowId value={id}>{children}</RowId></div>
    </div>
  )
}

export function Switch({ on, onChange, disabled, label }: { on: boolean; onChange(on: boolean): void; disabled?: boolean; label?: string }) {
  return <input type="checkbox" role="switch" className="switch" {...useRow(label)} checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
}
export function Pick<T extends string | number>({ value, options, onChange, label, disabled }: { value: T; options: Record<string, string> | [T, string][]; onChange(v: T): void; label?: string; disabled?: boolean }) {
  const list = Array.isArray(options) ? options : (Object.entries(options) as [T, string][])
  return (
    <select {...useRow(label)} value={String(value)} disabled={disabled} onChange={(e) => onChange(list.find(([v]) => String(v) === e.target.value)![0])}>
      {list.map(([v, name]) => <option key={String(v)} value={String(v)}>{name}</option>)}
    </select>
  )
}
/** A few choices side by side. */
export function Segments<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange(v: T): void }) {
  const { id } = useRow()
  return <div className="segments" role="radiogroup" id={id} aria-labelledby={id}>{options.map(([v, name]) => <Button type="button" key={v} role="radio" aria-checked={v === value} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{name}</Button>)}</div>
}
/** Takes effect when the user is done with it: on Enter, or when the field is left. */
export function Text({ value, placeholder, onChange, lines, label, secret, choices, number, settles }: { /** Holds a number. Not a field of that type, which would refuse 0,6 in most languages. */ number?: boolean; /** Shows what became of the text once the field is left, for what is read out of it. */ settles?: boolean; value: string; choices?: { value: string; label: string }[]; placeholder?: string; onChange(v: string): void; lines?: number; label?: string; secret?: boolean }) {
  const [text, setText] = useState(value)
  const last = useRef(value)
  useEffect(() => { if (value !== last.current) { last.current = value; setText(value) } }, [value])
  const held = useRef(value)
  held.current = value
  const done = () => {
    if (text === last.current) return
    last.current = text
    onChange(text)
    if (number || settles) setTimeout(() => { last.current = held.current; setText(held.current) })
  }
  const row = useRow(label), list = useId()
  return lines
    ? <textarea {...row} rows={lines} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={done} />
    : <>{choices && <datalist id={list}>{choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</datalist>}<input {...row} list={choices && list} type={secret ? 'password' : 'text'} inputMode={number ? 'decimal' : undefined} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done() }} /></>
}
/** A number that is brought into its bounds when the field is left. */
export function Num({ value, min, max = Infinity, step = 1, unit, label, onChange }: { value: number; min: number; max?: number; step?: number; unit?: string; label?: string; onChange(v: number): void }) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const done = () => { const n = Math.min(max, Math.max(min, Math.round(Number(text) / step) * step || min)); setText(String(n)); if (n !== value) onChange(n) }
  return <><input {...useRow(label)} type="number" step={step} min={min} max={max === Infinity ? undefined : max} value={text} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done() }} />{unit && <small>{unit}</small>}</>
}
/** What new threads may do: one of the modes, or a profile of the user. */
export function ModeDefault({ draft, mode, profile, usual, onChange }: { draft: Settings; mode?: ApprovalMode; profile?: string; /** What stands for neither. */ usual?: string; onChange(mode?: ApprovalMode, profile?: string): void }) {
  const own = draft.profiles.find((p) => p.id === profile)
  return <Pick value={own ? `profile:${own.id}` : mode ?? ''} options={[...(usual ? [['', usual] as [string, string]] : []), ...Object.entries(modesFor(draft, mode)) as [string, string][], ...draft.profiles.map((p): [string, string] => [`profile:${p.id}`, p.name])]} onChange={(v) => (v.startsWith('profile:') ? onChange(undefined, v.slice(8)) : onChange((v || undefined) as ApprovalMode | undefined))} />
}
export function Slider({ value, onChange, onDone, min = 0, max = 100, step = 1, shown }: { value: number; min?: number; max?: number; step?: number; shown?: ReactNode; onChange(v: number): void; onDone?(v: number): void }) {
  return <><input {...useRow()} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} onPointerUp={(e) => onDone?.(Number(e.currentTarget.value))} /><small className="reading">{shown ?? value}</small></>
}
/** A shortcut that works in every program. */
export function GlobalKeys({ value, onChange }: { value: string; onChange(v: string): void }) {
  return <input {...useRow()} readOnly value={value} placeholder="Press keys" onKeyDown={(e) => {
    if (e.key === 'Tab' || e.key === 'Escape') return
    e.preventDefault()
    const keys = e.key === 'Backspace' ? '' : comboOf(e)
    if (keys !== undefined) onChange(keys)
  }} />
}
/** A folder to choose, or the usual one. */
export function FolderPick({ value, usual, onPick, onChange }: { value: string; usual: string; onPick(): Promise<string | undefined>; onChange(v: string): void }) {
  return <>{isFull(value || usual) ? <code className="path" title={value || usual}>{value || usual}</code> : <small>{usual}</small>}{value && <Button type="button" onClick={() => onChange('')}>Reset</Button>}<Button type="button" onClick={() => void onPick().then((f) => { if (f) onChange(f) })}>Change</Button></>
}

/** A window over the settings, for things with a list of their own. */
export function Sheet({ title, note, wide, onClose, children, actions }: { title: string; note?: ReactNode; wide?: boolean; onClose(): void; children: ReactNode; actions?: ReactNode }) {
  return (
    <Overlay onClose={onClose}>
      <div className={`dialog sheet ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <header><h1>{title}</h1>{note && <small>{note}</small>}</header>
        <div className="sheet-body">{children}</div>
        <footer>{actions}<Button type="button" onClick={onClose}>Close</Button></footer>
      </div>
    </Overlay>
  )
}
export const size = (n: number) => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${(n / 1e3).toFixed(0)} kB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(1)} GB`)
