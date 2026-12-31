export interface DiffLine { kind: 'add' | 'del' | 'ctx' | 'meta'; text: string; oldNo?: number; newNo?: number }
export interface Hunk { header: string; lines: DiffLine[]; raw: string }
export interface FileDiff { path: string; status: 'added' | 'deleted' | 'modified'; binary: boolean; header: string; hunks: Hunk[]; adds: number; dels: number }

/** Parses `git diff` output made with --no-renames and a/ b/ prefixes. */
export function parseDiff(text: string): FileDiff[] {
  const files: FileDiff[] = []
  let file: FileDiff | undefined
  let hunk: Hunk | undefined
  let oldNo = 0, newNo = 0, oldLeft = 0, newLeft = 0
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  for (const line of lines) {
    // Inside a hunk, counts decide what a line is: content may itself look like a header.
    if (hunk && (oldLeft > 0 || newLeft > 0 || line.startsWith('\\'))) {
      hunk.raw += line + '\n'
      const body = line.slice(1)
      if (line.startsWith('+')) { hunk.lines.push({ kind: 'add', text: body, newNo: newNo++ }); newLeft--; file!.adds++ }
      else if (line.startsWith('-')) { hunk.lines.push({ kind: 'del', text: body, oldNo: oldNo++ }); oldLeft--; file!.dels++ }
      else if (line.startsWith('\\')) hunk.lines.push({ kind: 'meta', text: line.slice(2) })
      else { hunk.lines.push({ kind: 'ctx', text: body, oldNo: oldNo++, newNo: newNo++ }); oldLeft--; newLeft-- }
      continue
    }
    const at = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (at && file) {
      oldNo = Number(at[1]); newNo = Number(at[3]); oldLeft = Number(at[2] ?? 1); newLeft = Number(at[4] ?? 1)
      hunk = { header: line, lines: [], raw: line + '\n' }
      file.hunks.push(hunk)
      continue
    }
    if (line.startsWith('diff --git ')) {
      hunk = undefined
      // Without renames both names are equal, so the path is half of what follows.
      const rest = line.slice(11)
      const half = rest.slice(0, (rest.length - 1) / 2)
      file = { path: unquote(half).replace(/^a\//, ''), status: 'modified', binary: false, header: '', hunks: [], adds: 0, dels: 0 }
      files.push(file)
    }
    if (!file) continue
    file.header += line + '\n'
    if (line.startsWith('new file')) file.status = 'added'
    else if (line.startsWith('deleted file')) file.status = 'deleted'
    else if (line.startsWith('Binary files') || line.startsWith('GIT binary')) file.binary = true
  }
  return files
}

/** The IDs git gives what a file held before and after. Undefined where there was no file. */
export function sidesOf(file: FileDiff): { before?: string; after?: string } {
  const [, before, after] = /^index ([0-9a-f]+)\.\.([0-9a-f]+)/m.exec(file.header) ?? [], there = (id?: string) => (id && !/^0+$/.test(id) ? id : undefined)
  return { before: there(before), after: there(after) }
}

const unquote = (s: string) => (s.startsWith('"') ? s.slice(1, -1).replace(/\\(["\\])/g, '$1') : s)

/** A patch holding just one hunk, for staging or reverting it alone. */
export const hunkPatch = (file: FileDiff, hunk: Hunk) => file.header + hunk.raw
