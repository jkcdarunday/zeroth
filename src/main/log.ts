import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { format } from 'node:util'

const LIMIT = 2_000_000
/** Keeps what the app reports about itself in a file, besides the terminal it was started from. */
export function keepLog(dir: string) {
  const file = path.join(dir, 'zeroth.log')
  mkdirSync(dir, { recursive: true })
  for (const kind of ['error', 'warn', 'info'] as const) {
    const usual = console[kind].bind(console)
    console[kind] = (...a: unknown[]) => {
      usual(...a)
      try {
        if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > LIMIT) renameSync(file, `${file}.old`)
        appendFileSync(file, `${new Date().toISOString()} ${kind} ${format(...a)}\n`, { mode: 0o600 })
      } catch {}
    }
  }
  process.on('unhandledRejection', (e) => console.error('unhandled', e))
  return { file, tail: async (n = 200) => (await readFile(file, 'utf8').catch(() => '')).split('\n').slice(-n).join('\n') }
}
