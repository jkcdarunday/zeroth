import { X509Certificate, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import path from 'node:path'

// Node can use certificates but not make them, so the few parts needed are put together here.

const tlv = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts), n = body.length
  return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body])
}
const seq = (...p: Buffer[]) => tlv(0x30, ...p), octets = (b: Buffer) => tlv(0x04, b), yes = Buffer.from([1, 1, 255])
const oid = (s: string) => {
  const [a, b, ...rest] = s.split('.').map(Number) as [number, number, ...number[]]
  return tlv(0x06, Buffer.from([a * 40 + b, ...rest.flatMap((n) => { const out = [n & 127]; for (let x = n >> 7; x; x >>= 7) out.unshift((x & 127) | 128); return out })]))
}
const time = (d: Date) => tlv(0x17, Buffer.from(`${d.toISOString().slice(2, 19).replace(/[-:T]/g, '')}Z`))
const name = (cn: string) => seq(tlv(0x31, seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(cn)))))
const extension = (id: string, value: Buffer, critical = false) => seq(oid(id), ...(critical ? [yes] : []), octets(value))
const ip = (a: string) => Buffer.from(a.split('.').map(Number))
const ALGORITHM = seq(oid('1.2.840.10045.4.3.2'))
const DAY = 86_400_000

function issue(o: { subject: string; issuer: string; publicKey: Buffer; signer: string; days: number; extensions: Buffer[] }): string {
  const serial = randomBytes(16)
  serial[0] = (serial[0]! & 0x7f) | 0x40
  const about = seq(tlv(0xa0, Buffer.from([2, 1, 2])), tlv(0x02, serial), ALGORITHM, name(o.issuer), seq(time(new Date(Date.now() - DAY)), time(new Date(Date.now() + o.days * DAY))), name(o.subject), o.publicKey, tlv(0xa3, seq(...o.extensions)))
  const der = seq(about, ALGORITHM, tlv(0x03, Buffer.from([0]), sign('sha256', about, createPrivateKey(o.signer))))
  return `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/.{64}/g, '$&\n').trimEnd()}\n-----END CERTIFICATE-----\n`
}
const keys = () => { const k = generateKeyPairSync('ec', { namedCurve: 'P-256' }); return { spki: k.publicKey.export({ type: 'spki', format: 'der' }), pem: k.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() } }
const spkiOf = (pem: string) => createPublicKey(pem).export({ type: 'spki', format: 'der' })

/**
 * A certificate for the addresses of this computer, from an authority of its own that devices can
 * be told to trust. That one may vouch only for private addresses, so losing its key is no danger to other sites.
 */
export async function ownCertificate(dir: string, addresses: string[]): Promise<{ cert: string; key: string; authority: string }> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const file = (n: string) => path.join(dir, n), read = (n: string) => readFile(file(n), 'utf8').catch(() => ''), put = (n: string, s: string) => writeFile(file(n), s, { mode: 0o600 })
  const fresh = (pem: string, days: number) => { try { return Date.parse(new X509Certificate(pem).validTo) > Date.now() + days * DAY } catch { return false } }
  const host = hostname().toLowerCase().replace(/[^a-z0-9.-]/g, ''), names = [...new Set(['localhost', host, `${host}.local`].filter((n) => n && n !== '.local'))]
  let ca = await read('authority.crt'), caKey = await read('authority.key')
  let id = ca && new X509Certificate(ca).subject.replace(/^CN=/, '')
  if (!fresh(ca, 200) || !caKey) {
    const k = keys()
    id = `zeroth on ${host || 'this computer'} ${randomBytes(3).toString('hex')}`
    const allowed = [...names.map((n) => seq(tlv(0x82, Buffer.from(n)))), ...[['10.0.0.0', '255.0.0.0'], ['172.16.0.0', '255.240.0.0'], ['192.168.0.0', '255.255.0.0'], ['100.64.0.0', '255.192.0.0'], ['127.0.0.0', '255.0.0.0']].map(([a, m]) => seq(tlv(0x87, ip(a!), ip(m!))))]
    ca = issue({ subject: id, issuer: id, publicKey: k.spki, signer: k.pem, days: 3650, extensions: [extension('2.5.29.19', seq(yes, Buffer.from([2, 1, 0])), true), extension('2.5.29.15', Buffer.from([3, 2, 1, 6]), true), extension('2.5.29.30', seq(tlv(0xa0, ...allowed)), true)] })
    caKey = k.pem
    await put('authority.crt', ca)
    await put('authority.key', caKey)
  }
  const ips = [...new Set(['127.0.0.1', ...addresses.filter((a) => /^\d+(\.\d+){3}$/.test(a))])]
  let cert = await read('server.crt'), key = await read('server.key')
  const covers = fresh(cert, 30) && !!key && (() => { const c = new X509Certificate(cert); return c.checkIssued(new X509Certificate(ca)) && ips.every((a) => c.checkIP(a)) })()
  if (!covers) {
    if (!key) key = keys().pem
    // Phones refuse those that last longer than 825 days.
    cert = issue({ subject: host || 'zeroth', issuer: id, publicKey: spkiOf(key), signer: caKey, days: 800, extensions: [
      extension('2.5.29.17', seq(...names.map((n) => tlv(0x82, Buffer.from(n))), ...ips.map((a) => tlv(0x87, ip(a))))), extension('2.5.29.19', seq(), true), extension('2.5.29.15', Buffer.from([3, 2, 7, 0x80]), true), extension('2.5.29.37', seq(oid('1.3.6.1.5.5.7.3.1')))] })
    await put('server.crt', cert)
    await put('server.key', key)
  }
  return { cert: cert + ca, key, authority: ca }
}
