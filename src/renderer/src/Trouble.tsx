import { X } from 'lucide-react'

/** What went wrong without the agent: above the message box, or over whatever is open. */
export function Trouble({ text, over, onClose }: { text: string; over?: boolean; onClose(): void }) {
  return <div className={`error trouble${over ? ' over' : ''}`} role="alert"><span>{text}</span><button className="icon" aria-label="Close" title="Close" onClick={onClose}><X /></button></div>
}
