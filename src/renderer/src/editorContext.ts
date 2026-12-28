import type { EditorInfo, TextFile, Thread } from '../../shared/types'

const within = (outer: string, inner: string) => inner === outer || inner.startsWith(outer.replace(/[\\/]$/, '') + (outer.includes('\\') ? '\\' : '/'))

/** The editor that has the folder of this thread open, if any. */
export const editorFor = (t: Thread, editors: EditorInfo[]) =>
  t.project.startsWith('ssh://') ? undefined : editors.find((e) => e.folders.some((f) => within(f, t.workspace) || within(t.workspace, f))) ?? editors.find((e) => e.folders.some((f) => within(f, t.project) || within(t.project, f)))

/** What goes along with a message. Files elsewhere are none of the agent's business. */
export function contextFile(t: Thread, e: EditorInfo): TextFile | undefined {
  const root = [t.workspace, t.project].find((r) => [e.context?.file, ...(e.context?.open ?? [])].some((f) => f && within(r, f)))
  if (!e.context || !root) return undefined
  const short = (f: string) => f.slice(root.length + 1)
  const { file, selection, open } = e.context
  const mine = open.filter((f) => within(root, f) && f !== file)
  const shown = file && within(root, file) ? file : undefined
  const lines = [
    shown && `The user is looking at ${short(shown)}.`,
    mine.length && `Also open: ${mine.map(short).join(', ')}`,
    shown && selection && `Selected, lines ${selection.from} to ${selection.to}:\n${selection.text}`,
  ].filter(Boolean)
  return lines.length ? { name: `Open in ${e.name}`, text: lines.join('\n') } : undefined
}
