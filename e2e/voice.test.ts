import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, closeSettings, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })
const MIC = ['--use-fake-device-for-media-stream']

it('takes a spoken message, and keeps the microphone from pages', async () => {
  const got: Buffer[] = []
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const c of req) parts.push(c as Buffer)
    got.push(Buffer.concat(parts))
    res.end(JSON.stringify({ text: ' Fix the\n login page.' }))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  try {
    a = await launch({ ...model.settings(), speechServer: { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, api: 'whisper.cpp' }, voice: { live: true, words: ['Kestrel'] } }, {}, undefined, MIC)
    const { page } = a
    await newThread(page)
    await page.getByRole('textbox', { name: /Message/ }).fill('Please:')
    await button('Speak').click()
    await button(/^Listening/, false).waitFor()
    await page.locator('.heard').getByText('Fix the login page.').waitFor()
    snap('speaking')
    const parts = got.length
    await button(/^Listening/, false).click()
    await expect.poll(() => page.getByRole('textbox', { name: /Message/ }).inputValue()).toBe('Please: Fix the login page.')
    const wav = got.at(-1)!.subarray(got.at(-1)!.indexOf('RIFF'))
    expect(wav.readUInt32LE(24)).toBe(16_000)
    expect(wav.length).toBeGreaterThan(30_000) // about a second
    expect(got.at(-1)!.toString('latin1')).toContain('Kestrel')
    expect(got.length).toBeGreaterThanOrEqual(parts)
    await openSettings(page, 'Voice')
    await page.getByText('Fix the login page.', { exact: true }).waitFor()
    await button('Play').click(); await button('Stop').waitFor()
    snap('recent-recordings')
    await button('Delete').first().click(); await page.getByText('Nothing yet.').waitFor()
    await closeSettings(page)
    // Cancelling sends nothing more, apart from what was heard so far.
    const before = got.length
    await button('Speak').click(); await button('Cancel').click(); await button('Speak').waitFor()
    expect(got.length - before).toBeLessThan(2)
    model.script = ['```html\n<p id="o">?</p><script>navigator.mediaDevices ? navigator.mediaDevices.getUserMedia({audio:true}).then(()=>o.textContent="heard",()=>o.textContent="deaf") : o.textContent="deaf"</script>\n```']
    await send(page, 'page'); await waitIdle(page)
    await button('Show page').click()
    await page.frameLocator('.page-frame').getByText('deaf').waitFor()
  } finally { server.close() }
})

it('holds a spoken conversation, with a server that speaks', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-talk-')), wav = path.join(dir, 'say.wav')
  execFileSync('espeak-ng', ['-s', '140', '-w', wav, 'Please add a dark mode to the settings page.'])
  const spoken: string[] = [], heard: number[] = [], sound = readFileSync(wav)
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const c of req) parts.push(c as Buffer)
    if (req.url === '/v1/audio/speech') { spoken.push(JSON.parse(Buffer.concat(parts).toString()).input); return res.end(sound) }
    heard.push(Buffer.concat(parts).length)
    res.end(JSON.stringify({ text: heard.length === 1 ? 'Add a dark mode.' : '' }))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    a = await launch({ ...model.settings(), speechServer: { url, api: 'whisper.cpp' }, voiceServer: { url }, voice: { interrupt: false } }, {}, undefined, [...MIC, `--use-file-for-fake-audio-capture=${wav}%noloop`, '--autoplay-policy=no-user-gesture-required'])
    const { page } = a
    await newThread(page)
    model.script = ['**Done.** It is in `settings.css`.\n\n```css\na{}\n```']
    await button('Talk').click()
    await page.locator('.hearing').getByText('Listening').waitFor(); snap('talking')
    await page.locator('.hearing').getByText('Speaking').waitFor({ timeout: 20_000 })
    expect(heard[0]).toBeGreaterThan(50_000)
    expect(spoken).toEqual(['Done. It is in settings.css.\n (code)'])
    await button('Skip').click()
    await page.locator('.hearing').getByText('Listening').waitFor()
    await button('End').click()
    await button('Talk').waitFor()
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }) }
})

/** WHISPER is a folder with whisper.cpp built in it and tiny.en.bin. */
it.skipIf(!process.env.WHISPER)('live: understands a voice with whisper.cpp', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-voice-')), wav = path.join(dir, 'say.wav')
  execFileSync('espeak-ng', ['-s', '140', '-w', wav, 'Please add a dark mode to the settings page.'])
  const whisper = spawn(path.join(process.env.WHISPER!, 'whisper.cpp/build/bin/whisper-server'), ['-m', path.join(process.env.WHISPER!, 'tiny.en.bin'), '--port', '18081'], { stdio: 'ignore' })
  try {
    a = await launch({ ...model.settings(), speechServer: { url: 'http://127.0.0.1:18081', api: 'whisper.cpp' } }, {}, undefined, [...MIC, `--use-file-for-fake-audio-capture=${wav}%noloop`])
    await newThread(a.page)
    await button('Speak').click()
    await new Promise((r) => setTimeout(r, 4500))
    await button(/^Listening/, false).click()
    const box = a.page.getByRole('textbox', { name: /Message/ })
    await expect.poll(() => box.inputValue(), { timeout: 60_000 }).toMatch(/\w/)
    console.log(await box.inputValue())
    expect(await box.inputValue()).toMatch(/dark mode.*settings page/i)
  } finally { whisper.kill(); rmSync(dir, { recursive: true, force: true }) }
})

/** QVAC_MODULES is a node_modules folder with @qvac/sdk. */
it.skipIf(!process.env.QVAC_MODULES)('live: works with a model run by the QVAC extension', async () => {
  a = await launch({ providers: [{ id: 'q', name: 'QVAC', kind: 'qvac', options: { context: 16384 } }], enabledExtensions: ['qvac'], defaultModel: { providerId: 'q', model: 'QWEN3_600M_INST_Q4' }, defaultApprovalMode: 'auto' }, { 'notes.txt': 'The secret word is marmalade.\n' }, undefined, [], (data) => {
    execFileSync('mkdir', ['-p', `${data}/extensions/qvac`])
    execFileSync('cp', ['extensions/qvac/index.mjs', 'extensions/qvac/zeroth.json', 'extensions/qvac/package.json', `${data}/extensions/qvac/`])
    execFileSync('ln', ['-s', process.env.QVAC_MODULES!, `${data}/extensions/qvac/node_modules`])
  })
  await newThread(a.page)
  await send(a.page, 'Use the read_file tool on notes.txt, then tell me the secret word.')
  await waitIdle(a.page, 280_000)
  await a.page.locator('.chat').getByText(/marmalade/i).last().waitFor()
  snap('qvac-model')
}, 300_000)

it('starts a conversation with a key pressed in another program', async () => {
  const server = createServer((req, res) => { req.resume(); res.end(JSON.stringify({ text: '' })) })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const env = { ...process.env, DISPLAY: process.env.E2E_DISPLAY ?? ':98' }, other = spawn('xterm', ['-geometry', '80x20+700+500'], { env, stdio: 'ignore' })
  try {
    a = await launch({ ...model.settings(), speechServer: { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, api: 'whisper.cpp' }, voice: { hotkey: 'Ctrl+Alt+J' } }, {}, undefined, MIC)
    await newThread(a.page)
    execFileSync('sh', ['-c', 'xdotool windowfocus --sync $(xdotool search --class xterm | tail -1)'], { env })
    execFileSync('xdotool', ['key', 'ctrl+alt+j'], { env })
    await a.page.getByRole('region', { name: 'Spoken conversation' }).waitFor({ timeout: 10_000 })
    snap('voice-from-anywhere')
  } finally { other.kill(); server.close() }
})
