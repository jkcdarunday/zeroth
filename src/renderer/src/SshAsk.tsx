import { useState } from 'react'
import { api } from './api'
import { Button } from './Button'
import { Overlay } from './Overlay'

/** What ssh would ask in a terminal: a password, a code, or whether a computer is the right one. */
export function SshAsk({ id, host, prompt, onDone }: { id: string; host: string; prompt: string; onDone(): void }) {
  const [text, setText] = useState(''), yesNo = /\(yes\/no/i.test(prompt)
  const answer = (t?: string) => { void api.answerSsh(id, t); onDone() }
  return <Overlay beside={false} onClose={() => answer()}>
    <form className="dialog small" role="dialog" aria-label={`Connect to ${host}`} onSubmit={(e) => { e.preventDefault(); answer(yesNo ? 'yes' : text) }}>
      <h1>{yesNo ? `Is this really ${host}?` : `Connect to ${host}`}</h1>
      <p className="ssh-says" translate="no">{prompt.replace(/\s*Are you sure[\s\S]*$/i, '').trim()}</p>
      {yesNo ? <small>Compare the fingerprint with one you got from the computer itself. If it is not the same, someone may be in between.</small>
        : <><input autoFocus type={/(user ?name|login)/i.test(prompt) ? 'text' : 'password'} aria-label="Answer" value={text} onChange={(e) => setText(e.target.value)} /><small>It goes to ssh and is not kept.</small></>}
      <footer><span className="grow" /><Button type="button" onClick={() => answer()}>Cancel</Button><Button kind="primary" autoFocus={false}>{yesNo ? 'It is, connect' : 'Connect'}</Button></footer>
    </form>
  </Overlay>
}
