import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
// @ts-ignore It has no types.
import testnet from 'hyperdht/testnet.js'
import { expect, it } from 'vitest'
import { DEFAULTS } from '../src/core/defaults'
import { RemoteControl } from '../src/core/remoteControl'
import type { Settings } from '../src/shared/types'

// The phone is a program of its own here, whose packets are really lost.
it.skipIf(process.platform !== 'linux' || !existsSync('/usr/bin/gcc'))('gets everything through a bad network, once, and leaves a dead connection soon', async () => {
  const points = await testnet(3), dir = mkdtempSync(path.join(tmpdir(), 'hk-lossy-')), drop = path.join(dir, 'drop'), wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const lose = async (percent: number) => { writeFileSync(drop, String(percent)); await wait(100) }, long = randomBytes(150_000).toString('hex')
  await lose(0); writeFileSync(path.join(dir, 'index.html'), ''); execFileSync('gcc', ['-shared', '-fPIC', '-O1', '-o', path.join(dir, 'drop.so'), 'tests/lossy/drop.c', '-ldl'])
  const settings = { ...DEFAULTS, devices: [], remoteControl: { ...DEFAULTS.remoteControl, on: true, anywhere: true, port: 27894 } } as Settings, sent: string[] = []
  const control = new RemoteControl({ files: dir, data: dir, bootstrap: points.bootstrap, settings: () => settings, projects: () => [], setDevices: async (d: Settings['devices']) => { settings.devices = d; await control.apply() }, call: async (m: string, args: unknown[]) => { if (m === 'send') sent.push(args[1] as string); return m === 'getThread' ? long : m === 'takeFile' ? Buffer.from(long).toString('base64') : 'yes' } } as never)
  await control.apply(); await (control as unknown as { anywhere: { ready: Promise<void> } }).anywhere.ready
  const [, computer, code] = /pair\/([0-9a-f]{64})\?name=[^#]+#(.+)$/.exec(control.pair().app!)!
  const phone = spawn(process.execPath, ['tests/lossy/phone.mjs', JSON.stringify({ bootstrap: points.bootstrap, computer, seed: randomBytes(32).toString('hex') })], { env: { ...process.env, LD_PRELOAD: path.join(dir, 'drop.so'), DROP: drop } })
  const told: { port?: number; state?: string; why?: string }[] = []; phone.stdout.on('data', (b) => { for (const l of String(b).trim().split('\n')) told.push(JSON.parse(l)) })
  try {
    await expect.poll(() => told[0]?.port, { timeout: 10_000 }).toBeTruthy()
    const at = `http://127.0.0.1:${told[0]!.port}`, post = (p: string, body: object, cookie = '') => fetch(at + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: at, cookie }, body: JSON.stringify(body) })
    const cookie = (await post('/pair', { code })).headers.get('set-cookie')!.split(';')[0]!, ask = async (method: string, args: unknown[], once: string) => (await (await post('/api', { method, args, once }, cookie)).json()) as { value: string }
    await lose(20)
    for (let i = 0; i < 6; i++) await ask('send', ['t', `message ${i}`], `a${i}`)
    expect((await ask('getThread', ['t'], 'b')).value).toBe(long); expect(sent).toEqual(['message 0', 'message 1', 'message 2', 'message 3', 'message 4', 'message 5'])
    // Asked again, because the answer never came: it is not done again. Also when both come at once.
    await ask('send', ['t', 'message 5'], 'a5'); await Promise.all([ask('send', ['t', 'twins'], 'c'), ask('send', ['t', 'twins'], 'c')]); expect(sent.slice(6)).toEqual(['twins'])
    // A file goes on where it stopped.
    const { value: file } = await ask('takeFile', ['t', 'x'], 'd'), part = await fetch(at + file, { headers: { cookie, range: 'bytes=299990-' } }); expect(part.status).toBe(206); expect(part.headers.get('content-range')).toBe('bytes 299990-299999/300000'); expect(await part.text()).toBe(long.slice(-10))
    // Another network: the old connection is dead, and nobody says so but the phone.
    await lose(100); const late = ask('send', ['t', 'late'], 'e').catch(() => 'cut'), began = Date.now(); phone.stdin.write('moved')
    expect(await late).toBe('cut'); expect(Date.now() - began).toBeLessThan(6000); await expect.poll(() => told.at(-1)).toMatchObject({ state: 'off', why: 'silent' })
    await lose(0); await ask('send', ['t', 'late'], 'e'); expect(sent.slice(7)).toEqual(['late'])
  } finally { phone.kill(); await control.stop(); await points.destroy() }
}, 60_000)
