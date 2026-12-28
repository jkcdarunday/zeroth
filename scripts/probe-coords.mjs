// Measures how accurately a vision model clicks, under different coordinate instructions.
// Usage (in the container): node scripts/probe-coords.mjs [baseUrl] [sizes, such as 1280x800,1600x1000] [variants]
import { execFileSync } from 'node:child_process'
const base = process.argv[2] ?? 'http://127.0.0.1:8084'
const model = (await (await fetch(`${base}/v1/models`)).json()).data[0].id
const variants = {
  none: ['Click a point in the screenshot', (x, y) => [x, y]],
  norm1000: ['Click a point in the screenshot. x and y are normalized to 0-1000: (0,0) is top-left, (1000,1000) is bottom-right.', null],
  pixel: ['Click a point in the screenshot. x and y are real pixels; the screenshot is {W}x{H}.', null],
}
const points = [[0.86, 0.81], [0.23, 0.15], [0.55, 0.52], [0.12, 0.9], [0.9, 0.1], [0.4, 0.7], [0.7, 0.33], [0.5, 0.95]]
const sizes = (process.argv[3] ?? '1280x800,1024x1024').split(',').map((s) => s.split('x').map(Number))
const wanted = (process.argv[4] ?? 'none,norm1000,pixel').split(',')
for (const [W, H] of sizes) {
  for (const [name, [desc]] of Object.entries(variants).filter(([n]) => wanted.includes(n))) {
    const rows = []
    for (const [fx, fy] of points) {
      const cx = Math.round(fx * W), cy = Math.round(fy * H)
      const png = execFileSync('convert', ['-size', `${W}x${H}`, 'xc:white', '-fill', '#2563eb', '-draw',
        `roundrectangle ${cx - 60},${cy - 20} ${cx + 60},${cy + 20} 6,6`, '-fill', 'white', '-pointsize', '20',
        '-annotate', `+${cx - 25}+${cy + 7}`, 'Save', 'png:-'])
      const res = await fetch(`${base}/v1/chat/completions`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, reasoning_effort: 'low', messages: [{ role: 'user', content: [
          { type: 'image_url', image_url: { url: `data:image/png;base64,${png.toString('base64')}` } },
          { type: 'text', text: 'Click the Save button.' }] }],
          tools: [{ type: 'function', function: { name: 'click', description: desc.replace('{W}', W).replace('{H}', H),
            parameters: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] } } }] }),
      })
      const m = (await res.json()).choices?.[0]?.message
      const a = m?.tool_calls?.[0] ? JSON.parse(m.tool_calls[0].function.arguments) : {}
      const hit = (x, y) => Math.abs(x - cx) <= 60 && Math.abs(y - cy) <= 20
      rows.push({ want: [cx, cy], raw: [a.x, a.y], asPixel: hit(a.x, a.y), asNorm: hit(a.x / 1000 * W, a.y / 1000 * H) })
    }
    console.log(`${W}x${H} ${name}: hits as pixel ${rows.filter((r) => r.asPixel).length}/8, as norm1000 ${rows.filter((r) => r.asNorm).length}/8`)
    console.log('   ' + rows.map((r) => `${r.want}->${r.raw}`).join('  '))
  }
}
