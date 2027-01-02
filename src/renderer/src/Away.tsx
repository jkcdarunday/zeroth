import { useEffect, useState } from 'react'

/** Says so when the computer does not answer. Short gaps, as after waking a phone, are not worth a word. */
export function Away() {
  const [away, setAway] = useState(false), [owed, setOwed] = useState(0)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const gone = () => { timer ??= setTimeout(() => setAway(true), 2500) }, back = () => { clearTimeout(timer); timer = undefined; setAway(false) }
    const owes = (e: Event) => setOwed((e as CustomEvent<number>).detail)
    window.addEventListener('computer-owed', owes); window.addEventListener('computer-gone', gone); window.addEventListener('computer-back', back)
    return () => { back(); window.removeEventListener('computer-owed', owes); window.removeEventListener('computer-gone', gone); window.removeEventListener('computer-back', back) }
  }, [])
  return away || owed ? <p className="away" role="status"><i className="dot running" />{owed ? 'Connecting… What you did is waiting.' : 'Connecting to your computer…'}</p> : null
}
