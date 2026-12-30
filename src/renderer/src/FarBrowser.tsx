import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, RotateCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { BrowserState, ImageData, Thread } from '../../shared/types'
import { addressOf } from './address'
import { api } from './api'
import { Button } from './Button'

/** The page on the computer as a picture, with taps and keys passed on. */
export function FarBrowser({ thread, state, search, onError }: { thread: Thread; state?: BrowserState; search: string; onError(e: unknown): void }) {
  const [image, setImage] = useState<ImageData>(), [address, setAddress] = useState(''), [text, setText] = useState(''), url = state?.tabs.find((t) => t.id === state.active)?.url ?? ''
  const busy = useRef(false)
  const look = () => { if (busy.current || document.hidden) return; busy.current = true; api.browserShot(thread.id).then(setImage, () => {}).finally(() => { busy.current = false }) }
  useEffect(() => { look(); const t = setInterval(look, 1500); return () => clearInterval(t) }, [thread.id, state?.active])
  useEffect(() => setAddress(url === 'about:blank' ? '' : url), [url])
  const touch = (what: Parameters<typeof api.browserTouch>[1]) => void api.browserTouch(thread.id, what).then(() => { busy.current = false; look() }).catch(onError)
  const go = (a: Parameters<typeof api.browserNavigate>[1]) => void api.browserNavigate(thread.id, a).then(look).catch(onError)
  return <div className="far">
    <form className="bar" onSubmit={(e) => { e.preventDefault(); if (address.trim()) go({ url: addressOf(address.trim(), search) }) }}>
      <button type="button" className="icon" aria-label="Back" title="Back" onClick={() => go('back')}><ArrowLeft /></button><button type="button" className="icon" aria-label="Forward" title="Forward" onClick={() => go('forward')}><ArrowRight /></button><button type="button" className="icon" aria-label="Reload" title="Reload" onClick={() => go('reload')}><RotateCw /></button>
      <input className="grow" aria-label="Address" inputMode="url" autoCapitalize="off" value={address} onChange={(e) => setAddress(e.target.value)} /></form>
    {image ? <img alt="The page on the computer" src={`data:${image.mime};base64,${image.base64}`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); touch({ click: { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height } }) }} /> : <p className="hint">Nothing to see yet. Give an address above.</p>}
    <form className="bar" onSubmit={(e) => { e.preventDefault(); touch(text ? { type: text } : { key: 'Enter' }); setText('') }}>
      <input className="grow" aria-label="Text to type into the page" placeholder="Tap a field above, then type here" value={text} onChange={(e) => setText(e.target.value)} />
      <Button>{text ? 'Type' : 'Enter'}</Button><button type="button" className="icon" aria-label="Scroll up" title="Scroll up" onClick={() => touch({ scroll: -500 })}><ChevronUp /></button><button type="button" className="icon" aria-label="Scroll down" title="Scroll down" onClick={() => touch({ scroll: 500 })}><ChevronDown /></button></form>
  </div>
}
