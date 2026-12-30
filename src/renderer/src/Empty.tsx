import type { ReactNode } from 'react'

/** What a place shows while there is nothing in it: a picture, what it is for, and maybe a button. */
export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return <div className="empty-place">{icon}<strong>{title}</strong><p>{children}</p></div>
}
