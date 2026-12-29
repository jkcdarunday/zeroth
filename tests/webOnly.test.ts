import { expect, it } from 'vitest'
import { leadsHome } from '../src/core/webOnly'

const names: Record<string, string[]> = { 'example.com': ['93.184.216.34'], 'trick.example': ['93.184.216.34', '192.168.1.1'], 'six.example': ['fd00::1'], 'mapped.example': ['::ffff:10.0.0.1'] }
const home = (url: string) => leadsHome(url, async (h) => { if (!names[h]) throw new Error('not found'); return names[h]! })

it('tells the web from this computer and its network', async () => {
  for (const u of ['http://localhost:8084/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://0.0.0.0/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[fe80::1]/', 'http://10.1.2.3/', 'http://172.20.0.2/', 'http://192.168.1.1/', 'http://169.254.169.254/', 'http://100.100.1.1/',
    'http://router/', 'http://nas.local/', 'http://a.localhost/', 'http://localhost./', 'ws://printer.lan/', 'https://trick.example/', 'https://six.example/', 'https://mapped.example/']) expect(await home(u), u).toBe(true)
  for (const u of ['https://example.com/', 'https://example.com./x', 'http://8.8.8.8/', 'http://172.32.0.1/', 'http://[2606:4700::1111]/', 'https://nowhere.example/']) expect(await home(u), u).toBe(false)
})
