import { bytes, envelope, fields, number } from '../src/core/android/control'
import { packet } from '../src/core/android/mouth'
import { messages } from '../src/core/android/pictures'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { frames, moreArgs, phonePath, placeOf } from '../src/core/android/phone'
import { describe as list, type Look } from '../src/core/android/screen'
import { licenceIn, partsOf } from '../src/core/android/sdk'
import { androidTools, wanted, fromPhone } from '../src/core/android/tools'
import { goesAround, noOtherPhone, phoneAt } from '../src/core/android/around'
import { authorizeCommand } from '../src/core/tools/workspace'
import { processorsOf, unzip } from '../src/core/android/zip'
import type { AndroidFrame } from '../src/shared/android'

const never = new AbortController().signal
it('unpacks archives with programs and links, and nothing outside the folder', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-zip-')), make = (code: string) => execFileSync('python3', ['-c', `import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED)\ndef put(n,d,m=0o644,how=8):\n i=zipfile.ZipInfo(n); i.external_attr=m<<16; i.compress_type=how; z.writestr(i,d)\n${code}\nz.close()`, path.join(dir, 'a.zip')])
  try {
    make("put('t/run',b'#!/bin/sh\\n',0o100755); put('t/big',b'abc'*2000000); put('t/plain',b'x'*10,how=0); put('t/none',b''); put('t/link',b'big',0o120777)")
    let done = 0, all = 0
    await unzip(path.join(dir, 'a.zip'), path.join(dir, 'out'), (d, t) => { done = d; all = t }, never)
    expect(statSync(path.join(dir, 'out/t/run')).mode & 0o777).toBe(0o755); expect(readFileSync(path.join(dir, 'out/t/link'), 'utf8')).toHaveLength(6_000_000); expect(readFileSync(path.join(dir, 'out/t/plain'), 'utf8')).toBe('x'.repeat(10)); expect(statSync(path.join(dir, 'out/t/none')).size).toBe(0); expect(done).toBeGreaterThan(all * .9)
    for (const bad of ["put('../evil',b'x')", "put('l',b'../../evil',0o120777)"]) { make(bad); await expect(unzip(path.join(dir, 'a.zip'), path.join(dir, 'bad'), () => {}, never)).rejects.toThrow(/outside/) }
    expect(existsSync(path.join(dir, 'evil'))).toBe(false)
    writeFileSync(path.join(dir, 'a.zip'), 'no archive at all'.repeat(100)); await expect(unzip(path.join(dir, 'a.zip'), dir, () => {}, never)).rejects.toThrow('not an archive')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

it('finds what each kind of computer needs in the lists of Google', () => {
  const pack = (name: string, files: [string, string?, string?][], channel = 0) => `<remotePackage path="${name}"><channelRef ref="channel-${channel}"/><archives>${files.map(([url, os, cpu]) => `<archive><complete><size>10</size><checksum type="sha1">ab</checksum><url>${url}</url></complete>${os ? `<host-os>${os}</host-os>` : ''}${cpu ? `<host-arch>${cpu}</host-arch>` : ''}</archive>`).join('')}</archives></remotePackage>`
  const main = `<license id="android-sdk-license" type="text">Terms &amp; more</license>${pack('emulator', [['new.zip', 'linux', 'x64']], 2)}${pack('emulator', [['e-lin.zip', 'linux', 'x64'], ['e-mac.zip', 'macosx', 'aarch64'], ['e-win.zip', 'windows', 'x64']])}${pack('platform-tools', [['p-lin.zip', 'linux'], ['p-mac.zip', 'macosx'], ['p-win.zip', 'windows']])}`
  const images = `${pack('system-images;android-34;default;x86_64', [['x34.zip']])}${pack('system-images;android-36;default;x86_64', [['x36.zip']])}${pack('system-images;android-37;default;x86_64', [['x37.zip']], 3)}${pack('system-images;android-36;default;arm64-v8a', [['a36.zip']])}${pack('system-images;android-36;google_apis;x86_64', [['g36.zip']])}`
  const names = (os: NodeJS.Platform, cpu: string) => partsOf(main, images, os, cpu).map((p) => p.url.split('/').pop())
  expect(names('linux', 'x64')).toEqual(['e-lin.zip', 'p-lin.zip', 'g36.zip']); expect(names('darwin', 'arm64')).toEqual(['e-mac.zip', 'p-mac.zip', 'a36.zip']); expect(names('win32', 'x64')).toEqual(['e-win.zip', 'p-win.zip', 'g36.zip'])
  expect(() => names('linux', 'arm64')).toThrow('no Android emulator'); expect(partsOf(main, images, 'linux', 'x64', 'android-36/default')[2]!.url).toMatch(/android\/x36\.zip$/); expect(licenceIn(main)).toBe('Terms & more')
})

it('tells which processors an app is made for', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-apk-')), apk = path.join(dir, 'a.apk'), make = (...names: string[]) => execFileSync('python3', ['-c', 'import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1],"w")\nfor n in sys.argv[2:]: z.writestr(n,"x")\nz.close()', apk, ...names])
  try {
    make('classes.dex', 'lib/arm64-v8a/liba.so', 'lib/arm64-v8a/libb.so', 'lib/x86_64/liba.so', 'assets/lib/mips/no.so'); expect(await processorsOf(apk)).toEqual(['arm64-v8a', 'x86_64'])
    make('classes.dex'); expect(await processorsOf(apk)).toEqual([])
    expect(phonePath('/sdcard/Download/a b.txt')).toBe('/sdcard/Download/a b.txt'); for (const bad of ['/sdcard/../data/x', '/data/app/x', 'Download/x', '/sdcard/']) expect(() => phonePath(bad)).toThrow('below /sdcard')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

it('describes a screen in few words, and never what is in a password', () => {
  const look: Look = { size: [720, 1280], windows: [
    { type: 3, active: false, b: [0, 1196, 720, 1280], app: 'com.android.systemui', root: { b: [0, 1196, 720, 1280], c: 'FrameLayout', k: [{ b: [0, 1196, 100, 1280], c: 'ImageView', d: 'Back', f: 'c' }] } },
    { type: 1, active: true, b: [0, 0, 720, 1280], app: 'com.shop', root: { b: [0, 0, 720, 1280], c: 'FrameLayout', f: 'c', k: [
      { b: [20, 50, 700, 90], c: 'TextView', t: 'Sign in' },
      { b: [20, 100, 700, 160], c: 'EditText', f: 'ce', hint: 'Email' }, { b: [20, 170, 700, 230], c: 'EditText', f: 'ce', secret: true },
      { b: [20, 300, 700, 380], c: 'LinearLayout', f: 'c', k: [{ b: [30, 310, 300, 340], c: 'TextView', t: 'Remember\nme' }, { b: [600, 310, 690, 370], c: 'Switch', f: 'cX', d: 'Remember' }] },
      { b: [20, 1300, 700, 1400], c: 'Button', t: 'Below the edge', f: 'c' },
    ] } },
  ] }
  const { text, refs, app } = list(look, { width: 720, height: 1280 })
  expect(app).toBe('com.shop'); expect(text).toBe('Sign in\n[1] Field (hint: Email)\n[2] Field (password)\n[3] Item "Remember me"\n[4] Switch "Remember" (on)'); expect(refs[2]).toMatchObject({ x: 360, y: 340 })
})

it('takes the video apart, wherever the pieces were cut', () => {
  const head = (flags: number, at: number, size: number) => { const b = Buffer.alloc(12); b.writeUInt32BE(flags >>> 0, 0); b.writeUInt32BE(at, 4); b.writeUInt32BE(size, 8); return b }
  const all = Buffer.concat([Buffer.from('h264'), head(0x80000000, 720, 1280), head(0x40000000, 0, 3), Buffer.from('cfg'), head(0x20000000, 5, 4), Buffer.from('key!'), head(0, 9, 2), Buffer.from('de')])
  for (const by of [1, 7, 1000]) {
    const got: AndroidFrame[] = [], split = frames((f) => got.push(f))
    for (let i = 0; i < all.length; i += by) split(all.subarray(i, i + by))
    expect(got.map((f) => [Buffer.from(f.data).toString(), !!f.config, !!f.key, f.at])).toEqual([['cfg', true, false, 0], ['key!', false, true, 5], ['de', false, false, 9]])
  }
})

it('takes only sensible options', () => {
  expect(moreArgs(`-dns-server 9.9.9.9 -http-proxy "http://a b"`)).toEqual(['-dns-server', '9.9.9.9', '-http-proxy', 'http://a b'])
  for (const bad of ['-grpc 8554', '--grpc=1', '-port 5554', '-avd other', '"-grpc-use-token"', '-wipe-data']) expect(() => moreArgs(bad)).toThrow('for itself')
  expect(placeOf('52.52, 13.40')).toEqual([52.52, 13.4]); expect(placeOf('-33.9;151')).toEqual([-33.9, 151]); for (const bad of ['', 'Berlin', '95, 10', '1,2,3', '1 2\ngeo']) expect(placeOf(bad)).toBeUndefined()
})

it('writes what the microphone hears in the form the emulator reads', () => {
  const b = packet(new Uint8Array([1, 2, 3, 4]), 48_000)
  expect(b.toString('hex')).toBe('0000000010' + '0a08' + '0880f702' + '1801' + '2001' + '1a04' + '01020304')
})

it('taps only what the model was shown, also when the screen has changed since', async () => {
  const button = (t: string, y: number) => ({ b: [0, y, 700, y + 100] as [number, number, number, number], c: 'android.widget.Button', t, f: 'c' })
  let buttons = [button('Cancel', 100), button('Delete all', 300)], empty = 0
  const taps: number[] = []
  const phone = {
    start: async () => {}, unlock: async () => {}, nameOfApp: async () => 'App',
    screen: async (): Promise<Look> => ({ size: [720, 1280], windows: [{ type: 1, active: true, b: [0, 0, 720, 1280], app: 'org.example', root: { b: [0, 0, 720, 1280], c: 'android.widget.FrameLayout', k: empty-- > 0 ? [] : buttons } }] }),
    ask: async (what: string, q: { y: number }) => { if (what === 'tap') taps.push(q.y); return {} },
  }
  const tools = androidTools(phone as never, () => ({}) as never, false, { hold: () => undefined, hand: () => {} })
  const run = async (name: string, args = {}) => (await tools.find((t) => t.name === name)!.run(args, { threadId: 't', signal: never, remembered: () => true, appBlocked: () => false } as never)).text
  expect(await run('android_look')).toContain('[1] Button "Cancel"')
  // Another list takes the place of the one that the model knows: its [1] is something else.
  buttons = [button('Delete all', 100), button('Cancel', 300)]
  await run('android_tap', { ref: 1 }); expect(taps).toEqual([350])
  // For a moment there is nothing.
  empty = 2; await run('android_tap', { ref: 1 }); expect(taps).toEqual([350, 150])
  // It is gone.
  buttons = [button('Something else', 100)]
  await expect(run('android_tap', { ref: 1 })).rejects.toThrow('The screen has changed'); expect(taps).toHaveLength(2)
})
it('copies the file that is meant from the phone, not the folder it is in', () => {
  expect(wanted('qr.png')).toEqual({ from: '/sdcard/Download/qr.png', to: 'qr.png' })
  expect(wanted('/sdcard/qr.png')).toEqual({ from: '/sdcard/qr.png', to: 'qr.png' })
  expect(wanted('shots/a.png', '/sdcard/DCIM/')).toEqual({ from: '/sdcard/DCIM/a.png', to: 'shots/a.png' })
  expect(wanted('b.png', '/sdcard/a.png')).toEqual({ from: '/sdcard/a.png', to: 'b.png' })
  expect(wanted('all/', '/sdcard/DCIM/')).toEqual({ from: '/sdcard/DCIM/', to: 'all/' })
})
it('asks before a command uses the phone with adb, and leaves other phones alone', async () => {
  const none = async () => '000aABC\tdevice\n', ours = async () => '00167127.0.0.1:5655\tdevice\n'
  expect(await goesAround('adb devices', ours)).toBe(false)
  phoneAt(5655)
  try {
    for (const c of ['adb connect 127.0.0.1:5655', 'adb -s localhost:5655 shell ls', 'scrcpy -s emulator-5654']) expect(await goesAround(c, none), c).toBe('ours')
    expect(await goesAround('cd x && adb pull /sdcard/a.png', ours)).toBe('ours'); expect(await goesAround('adb pull /sdcard/a.png', none)).toBe(false)
    expect(await goesAround('adb -s ABC install a.apk', ours)).toBe(false); expect(await goesAround('ls 127.0.0.1:5655', ours)).toBe(false)
    const empty = async () => '0000'
    expect(await goesAround('adb shell screencap -p /sdcard/a.png', empty)).toBe('nothing'); expect(await goesAround('adb connect 192.168.1.5:5555', empty)).toBe(false)
    expect(() => noOtherPhone('other')).toThrow('android_look'); expect(() => noOtherPhone('other')).not.toThrow()
    const asked: unknown[] = [], go = (mode: string, outside = true, is = 'open') => authorizeCommand({ threadId: 'adb', mode, decideCommand: () => ({ is }), remembered: () => false, approve: async (title: string, _: string, r: { always?: boolean }) => { asked.push([title, r.always]) } } as never, 'adb connect 127.0.0.1:5655', outside)
    await expect(go('auto')).rejects.toThrow('android_file to copy files'); expect(asked).toEqual([])
    expect(await go('auto')).toBe('none'); expect(asked).toEqual([['Use adb on the phone in Zeroth', true]])
    await go('full'); await go('auto', true, 'allow'); expect(asked).toHaveLength(1)
  } finally { phoneAt(0) }
})

it('finds servers of this computer from the phone', async () => {
  const same = async (u: string) => u, moved = async (u: string) => u.replace(':8000', ':41000')
  expect(await fromPhone('http://localhost:8000/a?b#c', same)).toBe('http://10.0.2.2:8000/a?b#c')
  expect(await fromPhone('http://127.0.0.1:8000', same)).toBe('http://10.0.2.2:8000')
  // A server in the container of the project has another port outside of it.
  expect(await fromPhone('http://10.0.2.2:8000/', moved)).toBe('http://10.0.2.2:41000/')
  for (const link of ['https://example.com/?u=http://localhost:1/', 'http://localhost.example.com/', 'geo:1,2']) expect(await fromPhone(link, moved)).toBe(link)
})

it('puts pictures of the emulator together, wherever the line cuts them', () => {
  const picture = (n: number, size: number) => Buffer.concat([bytes(1, Buffer.concat([number(3, 720), number(4, n)])), bytes(4, Buffer.alloc(size, n)), number(5, 300)])
  const all = Buffer.concat([envelope(picture(1, 1000)), envelope(Buffer.alloc(0)), envelope(picture(2, 5)), envelope(picture(3, 2000))])
  for (const step of [1, 7, 1000, all.length]) {
    const got: string[] = [], take = messages((b) => { const f = fields(b), size = f.get(1); got.push(size ? `${fields(size as Buffer).get(4)}:${(f.get(4) as Buffer).length}:${(f.get(4) as Buffer).at(-1)}:${f.get(5)}` : 'empty') })
    for (let i = 0; i < all.length; i += step) take(all.subarray(i, i + step))
    expect(got).toEqual(['1:1000:1:300', 'empty', '2:5:2:300', '3:2000:3:300'])
  }
  expect(() => fields(Buffer.from([0x0a]))).toThrow('cut off')
})
