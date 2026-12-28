import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import type { ModelSettings } from '../src/shared/types'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay } from './harness'

// How well a real model clicks by sight in the browser: LIVE_LLAMA=http://127.0.0.1:8084 npm run e2e -- live-clicks
const url = process.env.LIVE_LLAMA
/** Name, colour and place, as shares of the page. Drawn, so that no list of elements names them. */
const SHAPES: [string, string, number, number][] = [['red', '#d22', .2, .12], ['blue', '#22d', .8, .3], ['green', '#181', .3, .52], ['orange', '#f90', .72, .7], ['black', '#000', .15, .9]]
let a: App, site: Server, hits: { x: number; y: number; w: number; h: number }[] = []
beforeAll(async () => {
  await startDisplay()
  site = createServer((req, res) => {
    const q = new URL(req.url!, 'http://x').searchParams
    if (q.has('x')) { hits.push({ x: +q.get('x')!, y: +q.get('y')!, w: +q.get('w')!, h: +q.get('h')! }); return void res.end() }
    res.setHeader('content-type', 'text/html')
    res.end(`<title>Shapes</title><meta name="viewport" content="width=device-width"><style>body{margin:0;overflow:hidden}canvas{display:block}</style><canvas></canvas><script>
      const c = document.querySelector('canvas'), draw = () => { c.width = innerWidth; c.height = innerHeight; const g = c.getContext('2d'); for (const [, f, x, y] of ${JSON.stringify(SHAPES)}) { g.fillStyle = f; g.beginPath(); g.arc(x * c.width, y * c.height, 16, 0, 7); g.fill() } }
      draw(); addEventListener('resize', draw); addEventListener('click', (e) => fetch('/hit?' + new URLSearchParams({ x: e.clientX, y: e.clientY, w: innerWidth, h: innerHeight })))</script>`)
  })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
})
afterAll(() => { site.close(); return stopDisplay() })
afterEach(() => a?.close())

const VARIANTS: [string, 'desktop' | 'tablet' | 'phone', ModelSettings][] = [['as it was', 'tablet', { pictureHeight: 1280 }], ['usual', 'tablet', {}], ['square', 'tablet', { points: 'square' }], ['usual', 'phone', {}], ['usual', 'desktop', {}], ['square', 'desktop', { points: 'square' }]]
it.skipIf(!url).each(VARIANTS)('clicks by sight: %s, %s', async (name, device, own) => {
  hits = []
  const model = (await (await fetch(`${url}/v1/models`)).json()).data[0].id
  a = await launch({ providers: [{ id: 'llama', name: 'llama', kind: 'llama-server', options: { baseUrl: url } }], defaultEffort: 'low', defaultModel: { providerId: 'llama', model }, modelSettings: { [`llama/${model}`]: own } })
  const { page } = a; await newThread(page)
  await send(page, `Open http://127.0.0.1:${(site.address() as AddressInfo).port}/ in the browser${device === 'desktop' ? '' : ` and show it as on a ${device}`}. Take one screenshot of it. Then click the middle of each dot by its x and y in that screenshot, one click each, in this order: ${SHAPES.map(([n]) => n).join(', ')}. Click each only once, also if nothing seems to happen, and take no further screenshots. Then stop.`)
  for (let i = 0; i < 200 && !(i > 6 && await page.locator('[data-status=idle]').isVisible()); i++) { const yes = page.locator('.approval').getByRole('button', { name: /in this thread|Always allow/ }).first(); if (await yes.isVisible()) await yes.click().catch(() => {}); await page.waitForTimeout(400) }
  const far = SHAPES.map(([, , x, y], i) => { const h = hits[i]; return h ? Math.round(Math.hypot(h.x - x * h.w, h.y - y * h.h)) : -1 })
  console.log(`CLICKS ${name}, ${device} ${hits[0]?.w}x${hits[0]?.h}: ${far.filter((d) => d >= 0 && d <= 16).length} of ${SHAPES.length} on the dot, ${hits.length} clicks, off by ${far.join(' ')}`)
  if (name === 'square') snap(`clicks-square-${device}`)
  if (name !== 'as it was') expect(far.filter((d) => d >= 0 && d <= 16).length).toBeGreaterThanOrEqual(4)
}, 120_000)
