import { createHash } from 'node:crypto'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Duplex } from 'node:stream'
import { afterEach, expect, test, vi } from 'vitest'
import { Channels, fromSlack, toSlack, watchPings } from '../src/core/channels'
import { github } from '../src/core/pulls'
import type { Channel } from '../src/shared/types'

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

test('only people who may write to a repository on GitHub start tasks there', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-gh-')), by = (id: number, login: string, author_association: string, body = '@agent go') => ({ id, user: { login }, author_association, body, html_url: `https://x/${id}` })
  writeFileSync(path.join(dir, 'comments'), JSON.stringify([by(1, 'owner', 'OWNER'), by(2, 'reader', 'MEMBER'), by(3, 'triager', 'COLLABORATOR'), by(4, 'writer', 'NONE'), by(5, 'stranger', 'NONE'), by(6, 'owner', 'OWNER', 'nothing')]))
  writeFileSync(path.join(dir, 'gh'), `#!/bin/sh\ncase "$2" in\n*collaborators/owner/*) echo '{"permission":"admin"}';;\n*collaborators/writer/*) echo '{"permission":"write"}';;\n*collaborators/stranger/*) echo 'HTTP 404' >&2; exit 1;;\n*collaborators*) echo '{"permission":"read"}';;\n*) cat ${dir}/comments;;\nesac\n`); chmodSync(path.join(dir, 'gh'), 0o755)
  vi.stubEnv('PATH', `${dir}:${process.env.PATH}`)
  expect((await github.events(dir, 'comment', '@agent', 0)).map((e) => e.id)).toEqual(['1', '4'])
})

test('Slack: text both ways', () => {
  expect(toSlack('a < b && <!channel>')).toBe('a &lt; b &amp;&amp; &lt;!channel&gt;')
  expect(fromSlack('<@U1> if a &lt; b &amp;&amp; c see <https://a.example/x|the page>, <https://a.example/y>, <http://b.example|b.example> &amp;lt;')).toBe('if a < b && c see the page (https://a.example/x), https://a.example/y, http://b.example &lt;')
})

test('Slack: hears a message once, answers it, and notices a dead connection', async () => {
  const sockets: Duplex[] = [], got: string[] = [], frame = (op: number, text: string) => { const b = Buffer.from(text); return Buffer.concat([b.length < 126 ? Buffer.from([0x80 | op, b.length]) : Buffer.from([0x80 | op, 126, b.length >> 8, b.length & 255]), b]) }
  const server = createServer().on('upgrade', (req, s: Duplex) => {
    s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`)
    s.on('error', () => {}); s.on('data', (d: Buffer) => {
      // Several messages can come in one piece.
      for (let i = 0; i < d.length;) { const n = d[i + 1]! & 127, at = i + (n === 126 ? 4 : 2), len = n === 126 ? d.readUInt16BE(i + 2) : n, mask = d.subarray(at, at + 4); if ((d[i]! & 15) === 1) got.push(Buffer.from(d.subarray(at + 4, at + 4 + len)).map((x, k) => x ^ mask[k % 4]!).toString()); i = at + 4 + len }
    })
    sockets.push(s)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`, posted: any[] = [], sent: string[] = []
  vi.stubGlobal('fetch', async (to: string, o: { body: string; headers: Record<string, string> }) => { posted.push({ to, body: JSON.parse(o.body), auth: o.headers.authorization }); return new Response(JSON.stringify({ ok: true, url, ts: '9.9' })) })
  const channel = { id: 'c', kind: 'slack', on: true, listen: true, about: [], project: '', options: { token: 'xoxb', appToken: 'xapp', chat: 'C1', person: 'U1' } } as unknown as Channel
  const c = new Channels({ file: path.join(mkdtempSync(path.join(tmpdir(), 'hk-ch-')), 'c.json'), settings: () => ({ channels: [channel] }) as any, meta: () => undefined, save: async () => {}, call: (async (m: string, a: any[]) => { if (m === 'send') sent.push(a[1]); return { id: 't', threads: [] } }) as any })
  await c.start()
  try {
    await expect.poll(() => sockets.length).toBe(1)
    const say = (envelope_id: string, user: string, text: string, ts: string) => sockets[0]!.write(frame(1, JSON.stringify({ type: 'events_api', envelope_id, payload: { event: { type: 'message', channel: 'C1', user, text, ts } } })))
    say('e1', 'U1', 'fix a &lt; b', '1.1'); say('e2', 'U1', 'fix a &lt; b', '1.1'); say('e3', 'U2', 'not me', '1.2'); say('e4', 'U1', 'help', '1.3')
    await expect.poll(() => posted.filter((p) => p.to.endsWith('postMessage')).length).toBe(1)
    expect(sent).toEqual(['fix a < b']); expect(got.map((g) => JSON.parse(g).envelope_id)).toEqual(['e1', 'e2', 'e3', 'e4'])
    expect(posted[0]).toMatchObject({ to: 'https://slack.com/api/apps.connections.open', auth: 'Bearer xapp' }); expect(posted.at(-1).auth).toBe('Bearer xoxb')
  } finally { c.stop() }
  // Pings, and then silence.
  const s = new WebSocket(url); await new Promise((r) => (s.onopen = r))
  const dead = vi.fn(), stop = watchPings(s, dead, 300)
  await new Promise((r) => setTimeout(r, 400)); expect(dead).not.toHaveBeenCalled() // nothing is assumed before the first ping
  for (let i = 0; i < 4; i++) { sockets.at(-1)!.write(frame(9, 'x')); await new Promise((r) => setTimeout(r, 150)) }
  expect(dead).not.toHaveBeenCalled(); await expect.poll(() => dead.mock.calls.length).toBe(1)
  stop(); s.close(); for (const x of sockets) x.destroy(); server.close()
}, 20_000)
