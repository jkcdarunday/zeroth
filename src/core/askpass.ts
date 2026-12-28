import { randomBytes } from 'node:crypto'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

/** Answers what ssh wants to know. Nothing when the user does not want to. */
export type AskSsh = (host: string, prompt: string) => Promise<string | undefined>

const HELPER = `const net = require('node:net'), s = net.connect(process.env.ZEROTH_ASK)
let t = ''
s.write(JSON.stringify(process.argv[2] || '') + '\\n')
s.on('data', (d) => { t += d }).on('error', () => process.exit(1)).on('end', () => { const a = t && JSON.parse(t); if (typeof a !== 'string') process.exit(1); process.stdout.write(a + '\\n') })
`
/** Has ssh ask the user here, instead of in a terminal it does not have. The way to us is known only to the ssh that we start. */
export async function askpass(host: string, ask: AskSsh): Promise<{ env: Record<string, string>; close(): Promise<void> }> {
  const win = process.platform === 'win32', dir = await mkdtemp(path.join(tmpdir(), 'hk-ask-')), door = win ? `\\\\.\\pipe\\zeroth-ask-${randomBytes(12).toString('hex')}` : path.join(dir, 's')
  const js = path.join(dir, 'ask.cjs'), start = path.join(dir, win ? 'ask.cmd' : 'ask')
  await writeFile(js, HELPER, { mode: 0o600 })
  await writeFile(start, win ? `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"%ZEROTH_NODE%" "${js}" %*\r\n` : `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "$ZEROTH_NODE" "${js}" "$1"\n`)
  await chmod(start, 0o700)
  const server = createServer((s) => {
    let text = ''
    s.on('error', () => {})
    s.on('data', (d: Buffer) => {
      text += d.toString()
      if (!text.includes('\n')) return
      s.removeAllListeners('data')
      ask(host, (JSON.parse(text) as string).slice(0, 2000)).then((a) => s.end(JSON.stringify(a ?? null)), () => s.end('null'))
    })
  })
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(door, ok) })
  return {
    env: { SSH_ASKPASS: start, SSH_ASKPASS_REQUIRE: 'force', ZEROTH_ASK: door, ZEROTH_NODE: process.execPath, DISPLAY: process.env.DISPLAY || ':0' },
    close: async () => { server.close(); await rm(dir, { recursive: true, force: true }).catch(() => {}) },
  }
}
