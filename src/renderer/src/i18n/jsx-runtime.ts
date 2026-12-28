import type { ElementType, Key } from 'react'
import { Fragment, jsx as make, jsxs as makes } from 'react/jsx-runtime'
import { tr } from './words'

// Every element of the interface passes through here, so texts need no wrapping where they are written.
// An element with translate="no" shows its own text as it is: things that users and agents wrote.

export { Fragment }
const NAMES = ['title', 'placeholder', 'aria-label', 'alt', 'label'] as const
type Props = Record<string, unknown>
function translated(type: ElementType, props: Props): Props {
  if (typeof type !== 'string' && type !== Fragment) return props
  if (props.translate === 'no') return props
  let out = props
  const change = (k: string, v: unknown) => { if (out === props) out = { ...props }; out[k] = v }
  for (const n of NAMES) { const v = props[n]; if (typeof v === 'string') { const t = tr(v); if (t !== v) change(n, t) } }
  const c = props.children
  if (typeof c === 'string') { const t = tr(c); if (t !== c) change('children', t) }
  else if (Array.isArray(c) && c.some((x) => typeof x === 'string')) change('children', c.map((x) => (typeof x === 'string' ? tr(x) : x)))
  return out
}
export const jsx = (type: ElementType, props: Props, key?: Key) => make(type, translated(type, props), key)
export const jsxs = (type: ElementType, props: Props, key?: Key) => makes(type, translated(type, props), key)
/** For the development server, whose further arguments say where an element was written. */
export const jsxDEV = (type: ElementType, props: Props, key?: Key) => (Array.isArray(props.children) ? jsxs : jsx)(type, props, key)
