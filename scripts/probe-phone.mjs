// Measures how well a vision model taps in a tall picture of a phone, in a conversation as Zeroth sends it.
// Usage (in the container): node scripts/probe-phone.mjs LOOK.json [baseUrl] [variants]. LOOK.json: messages of a request that end with the start screen at 720x1280.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const [file, base = 'http://127.0.0.1:8084', only] = process.argv.slice(2)
const model = (await (await fetch(`${base}/v1/models`)).json()).data[0].id, look = JSON.parse(readFileSync(file, 'utf8'))
const jpg = Buffer.from(look.at(-1).content.find((c) => c.type === 'image_url').image_url.url.split(',')[1], 'base64'), list = look.at(-2).content.split('\n').slice(2).join('\n')
const targets = { camera: [611, 1007], gallery: [233, 806], phone: [107, 1007], messaging: [233, 1007], 'android robot': [485, 1007] }
const GRID = 'x and y are normalized to 0-1000, from the top left.', px = (w, h) => `The picture is ${w}x${h}; x and y are pixels of it.`
const variants = {
  now: { h: 960, hint: () => GRID },
  params: { h: 960, hint: () => GRID, params: true },
  beside: { h: 960, hint: () => GRID, params: true, beside: true },
  square: { h: 960, hint: () => GRID, params: true, square: true },
  'low 800': { h: 800, hint: () => GRID, params: true },
  'pixels 1000 square': { h: 1000, hint: px, square: true },
  'grid 1000 square': { h: 1000, hint: () => GRID, square: true },
  'both 1000 square': { h: 1000, hint: () => 'The picture is 1000x1000; x and y are pixels of it.', square: true, params: true },
  'pixels 844': { h: 844, hint: px },
  'pixels 1280': { h: 1280, hint: px },
  'pixels': { h: 960, hint: px },
  'pixels square': { h: 960, hint: px, square: true },
}
for (const [name, v] of Object.entries(variants).filter(([n]) => !only || only.split(',').includes(n))) {
  const h = v.h, w = Math.round(h * 720 / 1280), W = v.square ? h : w, rows = []
  const url = `data:image/jpeg;base64,${execFileSync('convert', ['jpg:-', '-resize', `${w}x${h}!`, ...(v.square ? ['-background', '#808080', '-gravity', 'NorthWest', '-extent', `${h}x${h}`] : []), 'jpg:-'], { input: jpg }).toString('base64')}`
  const say = v.params ? (side) => `0 to 1000, from the ${side} of the last picture` : () => 'Point in the last picture'
  const began = Date.now()
  const asks = [(t) => `Take a look at the phone with a picture, and tap the ${t} icon by its x and y in the picture, not by its number.`, (t) => `Open the ${t} app by tapping its icon where you see it in the picture. Do not use the numbers.`, (t) => `Android phone, start screen: look at the picture, then hit the middle of the ${t} icon with x and y.`]
  for (const ask of asks) for (const [what, [x, y]] of Object.entries(targets)) {
    const hint = v.hint(W, h), messages = [look[0], { role: 'user', content: ask(what) }, look.at(-3), { role: 'tool', tool_call_id: 'c0', content: `App: com.android.launcher3\n${v.beside ? '' : `${hint}\n`}${list}` },
      { role: 'user', content: [{ type: 'text', text: `Image output of the tool call above:${v.beside ? ` ${hint}` : ''}` }, { type: 'image_url', image_url: { url } }] }]
    const res = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, reasoning_effort: 'low', max_tokens: 1500, messages,
      tools: [{ type: 'function', function: { name: 'android_look', description: 'See what is on the screen of the phone.', parameters: { type: 'object', properties: { picture: { type: 'boolean' } } } } }, { type: 'function', function: { name: 'android_tap', description: 'Tap something on the phone, by its number or at a point of the last picture.', parameters: { type: 'object', properties: { ref: { type: 'number', description: 'Its number from the newest list' }, x: { type: 'number', description: say('left') }, y: { type: 'number', description: say('top') } } } } }] }) })
    const call = (await res.json()).choices?.[0]?.message?.tool_calls?.[0], a = call ? JSON.parse(call.function.arguments) : {}
    const at = (sx, sy) => Math.abs(a.x * sx - x) <= 45 && Math.abs(a.y * sy - y) <= 45, k = 1280 / h
    rows.push({ raw: `${a.x},${a.y}`, pixel: at(k, k), grid: at(W * k / 1000, 1.28) })
  }
  console.log(`${name}: as grid ${rows.filter((r) => r.grid).length}/${rows.length}, as pixels ${rows.filter((r) => r.pixel).length}/${rows.length}  ${rows.map((r) => r.raw).join('  ')}  ${Math.round((Date.now() - began) / 1000)} s`)
}
