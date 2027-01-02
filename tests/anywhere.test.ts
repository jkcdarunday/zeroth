import { mkdtempSync, writeFileSync } from 'node:fs'
import net, { type AddressInfo, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import DHT from 'hyperdht'
import testnet from 'hyperdht/testnet'
import { expect, it } from 'vitest'
import { DEFAULTS } from '../src/core/defaults'
import { RemoteControl } from '../src/core/remoteControl'
import { relayKey } from '../src/shared/relayKey'
import type { Settings } from '../src/shared/types'
// @ts-ignore It runs in the phone, without types.
import relay from '../android/js/relay.mjs'


it('lets a paired phone in from anywhere, and nobody else', async () => {
  const points = await testnet(3), dir = mkdtempSync(path.join(tmpdir(), 'hk-any-')); writeFileSync(path.join(dir, 'index.html'), '<title>Zeroth</title>')
  const settings = { ...DEFAULTS, devices: [], remoteControl: { ...DEFAULTS.remoteControl, on: true, anywhere: true, port: 47899 } } as Settings
  const control = new RemoteControl({ files: dir, data: dir, bootstrap: points.bootstrap, settings: () => settings, projects: () => [], setDevices: async (d) => { settings.devices = d; await control.apply() }, call: async (m, [id]) => (m === 'getState' ? { approvals: [{ id: 'q', threadId: 't', title: 'Run a command', detail: 'touch x' }] } : m !== 'getThread' ? 'yes' : id === 'x' ? 'x'.repeat(3_000_000) : { thread: { id, title: 'Hotels', messages: [{ role: 'assistant', text: 'Found three.' }] } }) })
  await control.apply(); await (control as unknown as { anywhere: { ready: Promise<void> } }).anywhere.ready; expect(control.error).toBeUndefined()
  const phone = async () => {
    const dht = new DHT({ bootstrap: points.bootstrap }), told: any[] = []
    const s = relay({ net, dht, computer: Buffer.from(key, 'hex'), keyPair: DHT.keyPair(), tries: 1, tell: (x: object) => told.push(x) }); await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
    const at = `http://127.0.0.1:${(s.address() as AddressInfo).port}`
    const post = (p: string, body: object, cookie = '') => fetch(at + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: at, cookie }, body: JSON.stringify(body) })
    return { at, post, told, close: async () => { s.close(); await dht.destroy() } }
  }
  const { app, url } = control.pair(), [, key, code] = /^zeroth:\/\/pair\/([0-9a-f]{64})\?name=[^#]+#(.+)$/.exec(app!) as unknown as [string, string, string]
  const mine = await phone(), other = await phone()
  try {
    expect(await (await fetch(mine.at)).text()).toContain('Zeroth')
    const r = await mine.post('/pair', { code }), cookie = r.headers.get('set-cookie')!.split(';')[0]!
    expect(r.ok).toBe(true); expect(settings.devices).toMatchObject([{ name: 'Android, app', peer: expect.stringMatching(/^[0-9a-f]{64}$/) }])
    expect(await (await mine.post('/api', { method: 'listModels', args: [] }, cookie)).json()).toEqual({ ok: true, value: 'yes' })
    expect(((await (await mine.post('/api', { method: 'getThread', args: ['x'] }, cookie)).json()) as { value: string }).value).toHaveLength(3_000_000)
    // All at once, over the one connection there is.
    expect(await Promise.all(Array.from({ length: 30 }, async () => (await mine.post('/api', { method: 'listModels', args: [] }, cookie)).status))).toEqual(Array(30).fill(200)); expect(mine.told).toEqual([{ state: 'on' }])
    // The code is gone, so a stranger does not even get a connection, and the cookie is worth nothing without the key.
    await expect(fetch(other.at)).rejects.toThrow(); expect(other.told.at(-1)).toMatchObject({ state: 'off' })
    const near = new URL(url).origin; expect((await fetch(`${near}/api`, { method: 'POST', headers: { origin: near, cookie }, body: '{"method":"getState","args":[]}' })).status).toBe(401)
    // Events arrive, until the phone is removed.
    const events = await fetch(`${mine.at}/events`, { headers: { cookie } }), reader = events.body!.getReader(); control.emit({ type: 'resync' } as never)
    let seen = ''; while (!seen.includes('resync')) seen += Buffer.from((await reader.read()).value!).toString()
    // A phone with the app closed hears only what it has to tell the user.
    const quiet = (await fetch(`${mine.at}/events?only=news`, { headers: { cookie } })).body!.getReader()
    control.emit({ type: 'status', threadId: 't', status: 'running' } as never); control.emit({ type: 'delta', threadId: 't' } as never); control.emit({ type: 'status', threadId: 't', status: 'idle' } as never)
    let news = ''; while (!news.includes('needs your approval')) news += Buffer.from((await quiet.read()).value!).toString()
    // First what has waited for the user before it connected.
    expect(news).toMatch(/^pending: \["q"\]$/m); expect(news).toContain('Hotels needs your approval')
    while (!news.includes('Found three.')) news += Buffer.from((await quiet.read()).value!).toString()
    expect(JSON.parse(/data: (.*Found three.*)/.exec(news)![1]!)).toEqual({ id: 't', thread: 't', title: 'Hotels', text: 'Found three.' })
    settings.devices = []; await control.apply()
    await expect((async () => { while (!(await reader.read()).done); throw new Error('ended') })()).rejects.toThrow(); await expect(fetch(mine.at)).rejects.toThrow()
  } finally { await mine.close(); await other.close(); await control.stop(); await points.destroy() }
}, 30_000)

it('is ready at once without a network, and can be switched off meanwhile', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-any-')), settings = { ...DEFAULTS, devices: [], remoteControl: { ...DEFAULTS.remoteControl, on: true, anywhere: true, port: 47898 } } as Settings
  const control = new RemoteControl({ files: dir, data: dir, bootstrap: [{ host: '127.0.0.1', port: 9 }] as never, settings: () => settings, projects: () => [], setDevices: async () => {}, call: async () => undefined })
  const began = Date.now(); await control.apply(); expect(Date.now() - began).toBeLessThan(1000); expect(control.pair().app).toMatch(/^zeroth:/)
  settings.remoteControl = { ...settings.remoteControl, on: false }; await Promise.all([control.apply(), control.apply()]); expect(control.error).toBeUndefined()
}, 30_000)

it('takes the key of a relay in both ways of writing it', () => {
  const hex = '5ad0f3'.padEnd(63, '9') + 'c', letters = 'ybndrfg8ejkmcpqxot1uwisza345h769', bits = [...hex].map((c) => parseInt(c, 16).toString(2).padStart(4, '0')).join('').padEnd(260, '0')
  expect(relayKey(` ${hex.toUpperCase()} `)).toBe(hex); expect(relayKey(bits.replace(/.{5}/g, (b) => letters[parseInt(b, 2)]!))).toBe(hex)
  expect([relayKey('yy'), relayKey(), relayKey('l'.repeat(52))]).toEqual([undefined, undefined, undefined])
})
