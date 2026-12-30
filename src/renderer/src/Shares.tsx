export interface Share { name: string; colour: string; size: number; /** The size as people read it. */ text: string }

/** One bar made of parts, with their names below. `room` is what is still free, in the same unit. */
export function Shares({ of, room = 0 }: { of: Share[]; room?: number }) {
  return (
    <>
      <div className="used" role="img" aria-label={of.map((p) => `${p.name} ${p.text}`).join(', ')}>{of.filter((p) => p.size > 0).map((p) => <i key={p.name} style={{ flexGrow: p.size, background: p.colour }} />)}{room > 0 && <i style={{ flexGrow: room }} />}</div>
      <div className="used-names">{of.map((p) => <span key={p.name}><i style={{ background: p.colour }} />{p.name}<small>{p.text}</small></span>)}</div>
    </>
  )
}
