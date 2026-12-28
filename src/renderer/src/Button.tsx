import type { ComponentProps, ReactNode } from 'react'

type Props = ComponentProps<'button'> & {
  /** `primary` is the main action, `danger` one that destroys something, `link` and `plain` have no box. */
  kind?: 'primary' | 'danger' | 'link' | 'plain'
  /** Before the text, and after it. They stay out of the children, which are the text only. */
  icon?: ReactNode
  end?: ReactNode
}

/** A button with a text. Its text has an element of its own, since only there `text-box` (style.css) can centre the letters. */
export function Button({ kind, icon, end, className, children, ...rest }: Props) {
  return <button {...rest} className={[kind, className].filter(Boolean).join(' ') || undefined}>{icon}{children !== undefined && <span className="button-text" translate={rest.translate}>{children}</span>}{end}</button>
}
