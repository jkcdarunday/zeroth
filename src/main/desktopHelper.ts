import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'

/** A small program of our own that does what Node cannot: it reads a command per line, and answers with lines and "ok" or "error WHY". */
export function helperProgram(file: string): (command: string) => Promise<string[]> {
  let helper: ChildProcessWithoutNullStreams | undefined
  let waiting: { lines: string[]; ok(l: string[]): void; no(e: Error): void }[] = []
  const start = () => {
    const child = spawn(file, { windowsHide: true })
    let rest = ''
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      const lines = (rest + d).split(/\r?\n/)
      rest = lines.pop()!
      for (const l of lines) {
        const w = waiting[0]
        if (!w) continue
        if (l === 'ok') { waiting.shift(); w.ok(w.lines) } else if (l.startsWith('error ')) { waiting.shift(); w.no(new Error(l.slice(6))) } else w.lines.push(l)
      }
    })
    const gone = () => { if (helper !== child) return; helper = undefined; for (const w of waiting.splice(0)) w.no(new Error('The desktop helper has stopped.')) }
    child.on('error', gone).on('exit', gone)
    child.stdin.on('error', () => {})
    process.once('exit', () => child.kill())
    return child
  }
  return (command) => new Promise((ok, no) => { helper ??= start(); waiting.push({ lines: [], ok, no }); helper.stdin.write(`${command}\n`) })
}
/** Text for the command "type": UTF-16 as hexadecimal numbers, in pieces that fit on a line. */
export const typed = (text: string) => { const s = text.replace(/\r\n?/g, '\n'), out: string[] = []; for (let i = 0; i < s.length; i += 5000) out.push(s.slice(i, i + 5000).split('').map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')); return out }
