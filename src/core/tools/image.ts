import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import type { Settings } from '../../shared/types'
import { type Tool, optNum, str } from './types'
import { locate } from './paths'
import { authorizeWrite } from './workspace'

/** Width and height of a PNG, JPEG or WebP file. */
export function pictureSize(d: Buffer): { width: number; height: number } | undefined {
  if (d.readUInt32BE(0) === 0x89504e47) return { width: d.readUInt32BE(16), height: d.readUInt32BE(20) }
  if (d[0] === 0xff && d[1] === 0xd8) {
    for (let i = 2; i + 9 < d.length;) {
      if (d[i] !== 0xff) { i++; continue }
      const kind = d[i + 1]!
      if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return { height: d.readUInt16BE(i + 5), width: d.readUInt16BE(i + 7) }
      i += 2 + d.readUInt16BE(i + 2)
    }
  }
  if (d.subarray(8, 12).toString() === 'WEBP' && d.subarray(12, 16).toString() === 'VP8X') return { width: 1 + d.readUIntLE(24, 3), height: 1 + d.readUIntLE(27, 3) }
  return undefined
}

type Area = [x: number, y: number, width: number, height: number]
/** A picture that marks an area: clear on black for the OpenAI interface, white on black for the other. */
export function maskPng(width: number, height: number, areas: Area[], clear: boolean): Buffer {
  const rows = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = areas.some(([l, t, w, h]) => x >= l && x < l + w && y >= t && y < t + h), at = y * (width * 4 + 1) + 1 + x * 4
    rows.fill(inside && !clear ? 255 : 0, at, at + 3)
    rows[at + 3] = inside && clear ? 0 : 255
  }
  const chunk = (name: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

/** Pictures from a local image server, with either of the two common interfaces. */
export const imageTool = (server: Settings['imageServer'], photos: Settings['photos'] = []): Tool => ({
  name: 'generate_image',
  description: 'Make a picture from a description and save it in the workspace as a PNG file. With `from` it changes or follows existing pictures, with `areas` only parts of the first one. You are shown the result. Use it for artwork, mock-ups and placeholders, not for diagrams or charts.',
  parameters: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'What the picture shows, in detail. When changing one, what it shows afterwards.' }, path: { type: 'string', description: 'File to create, ending in .png' }, width: { type: 'number', description: 'Default 1024' }, height: { type: 'number', description: 'Default 1024' },
      from: { type: 'array', items: { type: 'string' }, description: `Files in the workspace to start from; up to 4.${photos.length ? ` Photos that the user provided for pictures of themselves, only for when they ask to be in one: ${photos.map((p) => `"photo:${p.name}"`).join(', ')}` : ''}` },
      areas: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'Only these parts change: [x, y, width, height] in pixels' },
      strength: { type: 'number', description: 'How far it may move away from the picture it starts from, 0 to 1. Default 0.6' },
    },
    required: ['prompt', 'path'],
  },
  async run(args, ctx) {
    const prompt = str(args, 'prompt'), target = str(args, 'path')
    if (!/\.png$/i.test(target)) throw new Error('The path must end in .png')
    const names = Array.isArray(args.from) ? args.from.map(String).slice(0, 4) : typeof args.from === 'string' && args.from ? [args.from] : []
    const sources = await Promise.all(names.map(async (f) => {
      const photo = f.startsWith('photo:') && photos.find((p) => p.name === f.slice(6))
      if (photo) return { data: Buffer.from(photo.image.replace(/^data:[^,]*,/, ''), 'base64'), name: 'photo.jpg' }
      const { abs, inside } = await locate(ctx.workspace, f, ctx.folders)
      if (!inside) throw new Error(`${f} is outside the workspace.`)
      const data = await readFile(abs)
      if (data.length > 20e6) throw new Error(`${f} is too large.`)
      return { data, name: path.basename(abs) }
    }))
    const first = sources[0] && pictureSize(sources[0].data)
    const size = (name: 'width' | 'height') => Math.min(2048, Math.max(64, Math.round((optNum(args, name) ?? first?.[name] ?? 1024) / 8) * 8))
    const width = size('width'), height = size('height')
    const areas = (Array.isArray(args.areas) ? args.areas : []).filter((a): a is Area => Array.isArray(a) && a.length === 4 && a.every((n) => typeof n === 'number'))
    if (areas.length && !first) throw new Error('Give the PNG or JPEG file in `from` that the areas belong to.')
    const mask = areas.length ? maskPng(first!.width, first!.height, areas, server.api !== 'a1111') : undefined
    const { abs, rel } = await authorizeWrite(ctx, target, `Picture: ${prompt}`)
    const base = server.url.replace(/\/+$/, ''), v1 = `${base.replace(/\/v1$/, '')}/v1/images`, model = server.model ? { model: server.model } : {}
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(600_000)])
    const post = (url: string, body: object) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    let res: Response
    if (server.api === 'a1111') {
      const strength = Math.min(1, Math.max(0, optNum(args, 'strength') ?? 0.6))
      res = sources.length
        ? await post(`${base}/sdapi/v1/img2img`, { prompt, width, height, init_images: sources.map((s) => s.data.toString('base64')), denoising_strength: strength, ...(mask ? { mask: mask.toString('base64'), inpainting_fill: 1, mask_blur: 6 } : {}) })
        : await post(`${base}/sdapi/v1/txt2img`, { prompt, width, height })
    } else if (sources.length) {
      const form = new FormData()
      for (const [k, v] of Object.entries({ prompt, size: `${width}x${height}`, n: '1', response_format: 'b64_json', ...model })) form.set(k, v)
      for (const s of sources) form.append(sources.length > 1 ? 'image[]' : 'image', new Blob([new Uint8Array(s.data)], { type: s.data[0] === 0xff ? 'image/jpeg' : 'image/png' }), s.name)
      if (mask) form.set('mask', new Blob([new Uint8Array(mask)], { type: 'image/png' }), 'mask.png')
      res = await fetch(`${v1}/edits`, { method: 'POST', body: form, signal })
    } else res = await post(`${v1}/generations`, { prompt, size: `${width}x${height}`, n: 1, response_format: 'b64_json', ...model })
    if (!res.ok) throw new Error(`The image server answered ${res.status}: ${(await res.text()).slice(0, 300)}`)
    const out = (await res.json()) as { images?: string[]; data?: { b64_json?: string }[] }
    const base64 = (out.images?.[0] ?? out.data?.[0]?.b64_json)?.replace(/^data:[^,]*,/, '')
    const data = Buffer.from(base64 ?? '', 'base64')
    if (data.length < 100) throw new Error('The image server sent no picture.')
    await mkdir(path.dirname(abs), { recursive: true })
    await writeFile(abs, data)
    const mime = data[0] === 0xff ? 'image/jpeg' : data.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : 'image/png'
    return { text: `Saved ${rel} (${width}x${height}).`, images: [{ mime, base64: base64! }] }
  },
})
