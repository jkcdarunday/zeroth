import { copyFileSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs'
import { createServer } from 'node:http'
import { hostname } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, launch, send, startDisplay, stopDisplay } from './harness'

let a: App
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(() => a?.close())

/** Fetches llama.cpp from GitHub (into an own cache folder) and a list of models from Hugging Face. LLAMA_MODELS is a folder with a small model. */
it.skipIf(!process.env.LLAMA_MODELS)('sets up llama.cpp, loads a model, frees the memory, and answers', async () => {
  a = await launch({ providers: [] }, {}, undefined, [], (data) => {
    mkdirSync(path.join(data, 'models')); const from = process.env.LLAMA_MODELS!, f = readdirSync(from).find((x) => /0\.6B.*\.gguf$/.test(x))!
    copyFileSync(path.join(from, f), path.join(data, 'models', 'Small.gguf')); copyFileSync(path.join(from, f), path.join(data, 'models', 'Second.gguf'))
  })
  const { page } = a, shot = (n: number) => page.screenshot({ path: `.artifacts/tour/manager-${n}.png` })
  await page.getByRole('button', { name: 'More places' }).click(); await page.getByRole('menuitem', { name: 'Models', exact: true }).click()
  const box = page.getByRole('dialog', { name: 'Models' })
  await box.getByRole('button', { name: 'Set up' }).waitFor(); await shot(1); await box.getByRole('button', { name: 'Set up' }).click()
  await box.getByText('Small', { exact: true }).waitFor({ timeout: 90_000 }); await shot(2)
  await box.getByRole('button', { name: 'More for Small' }).click(); await page.getByRole('menuitem', { name: 'Load into memory now' }).click()
  await box.getByText(/In memory: \d\.\d GB/).waitFor({ timeout: 30_000 }); await shot(3)
  await box.getByRole('button', { name: 'Free the memory' }).click(); await box.getByText('The memory is free again.').waitFor()
  await box.getByRole('tab', { name: 'Get models' }).click(); await box.getByRole('searchbox').fill('qwen3.5 4b')
  const offer = box.locator('.offer', { hasText: 'Qwen3.5-4B' }).first(); await offer.getByRole('button', { name: 'Choose a size' }).click(); await offer.getByText('Recommended for this computer').waitFor({ timeout: 20_000 }); await shot(4)
  await box.getByRole('tab', { name: 'Your models' }).click()
  page.once('dialog', (d) => void d.accept())
  await box.getByRole('button', { name: 'More for Second' }).click(); await page.getByRole('menuitem', { name: 'Delete from the disk' }).click()
  await box.getByText('Second', { exact: true }).waitFor({ state: 'detached' })
  await box.locator('.model-row', { hasText: 'Small' }).getByRole('button', { name: 'New thread' }).click(); await page.locator('.composer').getByText('Small', { exact: true }).waitFor({ timeout: 8000 })
  await send(page, 'Say hello.')
  await page.getByText(/^Loading the model/).waitFor({ timeout: 8000 }); await page.getByText(/^(Thinking|Thought)/).first().waitFor({ timeout: 60_000 }); await shot(5)
}, 200_000)

it('starts an Ollama of the user when told so in the settings', async () => {
  a = await launch({ providers: [{ id: 'o', name: 'My Ollama', kind: 'ollama', options: {} }] })
  const { page } = a
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('button', { name: 'Model providers' }).click()
  const open = page.getByRole('button', { name: /My Ollama/ }).first(); if (await open.isVisible()) await open.click()
  await page.getByRole('dialog', { name: 'My Ollama' }).getByLabel('Address').first().waitFor(); await page.getByLabel('Server', { exact: true }).selectOption('start')
  await page.getByLabel('Variables').waitFor(); expect(await page.getByRole('dialog', { name: 'My Ollama' }).getByLabel('Address').count()).toBe(0)
  await page.getByLabel('Program').fill('/nowhere/ollama'); await page.getByLabel('Program').press('Enter')
  await page.getByText('/nowhere/ollama does not exist.').first().waitFor({ timeout: 10_000 })
  await page.screenshot({ path: '.artifacts/tour/manager-6.png' })
  await page.getByRole('dialog', { name: 'My Ollama' }).getByRole('button', { name: 'Manage models' }).click()
  await page.getByRole('dialog', { name: 'Models' }).getByText('My Ollama').waitFor(); expect(await page.getByText('Where your models run').count()).toBe(0)
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('button', { name: 'Model providers' }).click(); await page.screenshot({ path: '.artifacts/tour/manager-13.png' })
  await page.getByRole('button', { name: 'Manage models' }).click(); await page.getByRole('dialog', { name: 'Models' }).waitFor()
}, 60_000)

/** QVAC_MODULES is a node_modules folder with @qvac/sdk. */
it.skipIf(!process.env.QVAC_MODULES)('shows what QVAC has, by what it is good for', async () => {
  a = await launch({ enabledExtensions: ['qvac'], providers: [{ id: 'q', name: 'QVAC', kind: 'qvac', options: { model: 'QWEN3_600M_INST_Q4,QWEN3_5_4B_MULTIMODAL_Q4_K_M' } }, { id: 'o', name: 'Ollama', kind: 'ollama', options: { baseUrl: 'http://127.0.0.1:47999' } }, { id: 'l', name: 'llama.cpp', kind: 'llama-server', options: { run: 'start', program: '/bin/false' } }] }, {}, undefined, [], (data) => {
    const ext = path.join(data, 'extensions', 'qvac'); mkdirSync(ext, { recursive: true })
    for (const f of ['index.mjs', 'zeroth.json', 'package.json']) copyFileSync(path.join('extensions/qvac', f), path.join(ext, f))
    symlinkSync(process.env.QVAC_MODULES!, path.join(ext, 'node_modules'))
  })
  const { page } = a, shot = (n: number) => page.screenshot({ path: `.artifacts/tour/manager-${n}.png` })
  await page.getByRole('button', { name: 'More places' }).click(); await page.getByRole('menuitem', { name: 'Models', exact: true }).click()
  const box = page.getByRole('dialog', { name: 'Models' })
  await box.getByText('Qwen 3.5 4B', { exact: true }).waitFor({ timeout: 20_000 }); await shot(7)
  await box.getByRole('tab', { name: 'Get models' }).click(); await box.getByRole('heading', { name: 'Good for this computer' }).waitFor({ timeout: 20_000 }); await shot(8)
  expect(await box.getByRole('radio', { name: /For QVAC/ }).getAttribute('aria-checked')).toBe('true'); expect(await box.getByRole('radio', { name: /For Ollama Not running/ }).isDisabled()).toBe(true)
  await box.getByRole('radio', { name: /For llama.cpp/ }).click(); await box.getByRole('button', { name: 'Choose a size' }).first().waitFor({ timeout: 20_000 }); await shot(11); await box.getByRole('radio', { name: /For QVAC/ }).click()
  await box.getByRole('button', { name: 'Other sizes of Gemma 4 E4B' }).click(); await box.getByText('More exact, needs more memory').first().waitFor(); await shot(9)
  await box.getByRole('button', { name: 'Medicine', exact: true }).click(); await box.getByText('MedPsy 4B').waitFor(); expect(await box.getByText('gpt-oss 20B').count()).toBe(0); await shot(10)
}, 60_000)

it('does not judge a server on another computer by this one', async () => {
  const far = createServer((q, r) => r.end(JSON.stringify({ models: q.url === '/api/tags' ? [{ name: 'big:70b', size: 4e10 }] : [] })))
  await new Promise<void>((ok) => far.listen(0, '0.0.0.0', ok))
  try {
    a = await launch({ providers: [{ id: 'o', name: 'Ollama', kind: 'ollama', options: { baseUrl: `http://${hostname()}:${(far.address() as { port: number }).port}` } }] })
    const { page } = a
    await page.getByRole('button', { name: 'More places' }).click(); await page.getByRole('menuitem', { name: 'Models', exact: true }).click()
    const box = page.getByRole('dialog', { name: 'Models' }); await box.getByText('big:70b').waitFor(); await box.getByRole('tab', { name: 'Get models' }).click()
    await box.getByText('Zeroth does not know its memory and disk').waitFor(); expect(await box.getByText('Slow here').count()).toBe(0)
    await page.screenshot({ path: '.artifacts/tour/manager-12.png' })
  } finally { far.close() }
}, 60_000)
