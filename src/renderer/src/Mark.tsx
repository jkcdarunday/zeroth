import { useId } from 'react'
import { NAME } from '../../shared/brand'

const TH = 'M69.1 62.64V75.76Q69.1 79.86 73.2 79.86M65 67.56H73.2M78.94 61V79.86M78.94 72.48Q78.94 68.38 83.04 68.38T87.14 72.48V79.86'
/** The sign of the app without its tile, in the colours of the theme. The same drawing as build/icon.svg. */
export function Mark({ named }: { named?: boolean }) {
  const id = useId()
  return (
    <svg className="app-mark" viewBox="25 16 67 68" fill="none" strokeLinecap="round" strokeLinejoin="round" {...(named ? { role: 'img', 'aria-label': NAME } : { 'aria-hidden': true })}>
      <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><path d="M0 0H100V100H0Z" fill="#fff" /><path d={TH} stroke="#000" strokeWidth="13" /></mask>
      <rect x="31" y="22" width="38" height="56" rx="19" stroke="currentColor" strokeWidth="9" mask={`url(#${id})`} />
      <path d="M42.2 62L57.8 38" stroke="var(--accent)" strokeWidth="8" /><path d={TH} stroke="var(--accent)" strokeWidth="5" />
    </svg>
  )
}
