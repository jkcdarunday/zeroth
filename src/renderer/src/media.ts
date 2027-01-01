import type { ImageData, ModelInfo, TextFile } from '../../shared/types'
import { api } from './api'

export const isMedia = (f: File) => /^(audio|video)\//.test(f.type) || /\.(mp3|wav|flac|ogg|m4a|mp4|webm|mov|mkv)$/i.test(f.name)
const base64Of = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = () => no(r.error); r.readAsDataURL(b) })
const LIMIT = 30_000_000

/** Mono, 16 kHz: what speech models work with, whatever the file was. */
async function toWav(f: File): Promise<Blob> {
  const context = new OfflineAudioContext(1, 1, 16_000)
  const sound = await context.decodeAudioData(await f.arrayBuffer())
  const at = new OfflineAudioContext(1, Math.max(1, Math.ceil(sound.duration * 16_000)), 16_000), source = at.createBufferSource()
  source.buffer = sound; source.connect(at.destination); source.start()
  const samples = (await at.startRendering()).getChannelData(0), out = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const word = (p: number, s: string) => [...s].forEach((c, i) => out.setUint8(p + i, c.charCodeAt(0)))
  word(0, 'RIFF'); out.setUint32(4, 36 + samples.length * 2, true); word(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true)
  out.setUint32(24, 16_000, true); out.setUint32(28, 32_000, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); word(36, 'data'); out.setUint32(40, samples.length * 2, true)
  samples.forEach((s, i) => out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32_767, true))
  return new Blob([out], { type: 'audio/wav' })
}

/** Pictures spread over a film, for models that only take pictures. */
async function frames(f: File, count = 8): Promise<ImageData[]> {
  const v = document.createElement('video'), url = URL.createObjectURL(f)
  v.muted = true; v.preload = 'auto'
  const event = (name: string) => new Promise<void>((ok, no) => { v.addEventListener(name, () => ok(), { once: true }); v.addEventListener('error', () => no(new Error(`${f.name} cannot be played here.`)), { once: true }) })
  try {
    const ready = event('loadeddata'); v.src = url; await ready
    const n = Math.max(1, Math.min(count, Math.ceil(v.duration || 1))), scale = Math.min(1, 768 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas'), out: ImageData[] = []
    c.width = v.videoWidth * scale; c.height = v.videoHeight * scale
    for (let i = 0; i < n; i++) {
      const at = ((i + 0.5) / n) * (Number.isFinite(v.duration) ? v.duration : 0), there = event('seeked')
      v.currentTime = at; await there
      c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height)
      out.push({ mime: 'image/jpeg', base64: c.toDataURL('image/jpeg', 0.85).split(',')[1]!, name: `${f.name} at ${at.toFixed(1)} s` })
    }
    return out
  } finally { URL.revokeObjectURL(url) }
}

/** Turns a recording or film into what the model can take. Undefined means that it is best left as a file. */
export async function takeMedia(f: File, model: ModelInfo | undefined, speech: boolean, unkept = false): Promise<{ images?: ImageData[]; text?: TextFile; note?: string } | undefined> {
  const film = f.type.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(f.name)
  if (film) {
    if (model?.video && f.size <= LIMIT) return { images: [{ mime: f.type || 'video/mp4', base64: await base64Of(f), name: f.name }] }
    if (model?.vision === false) return undefined
    const images = await frames(f)
    return { images, note: `${images.length} pictures from ${f.name} are attached, because ${model?.video ? 'the film is too large to send whole' : 'this model does not take films'}.` }
  }
  if (model?.audio && f.size <= LIMIT) return { images: [/\.(mp3|wav|flac)$/i.test(f.name) ? { mime: { mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac' }[f.name.split('.').pop()!.toLowerCase()]!, base64: await base64Of(f), name: f.name } : { mime: 'audio/wav', base64: await base64Of(await toWav(f)), name: f.name }] }
  if (!speech) return undefined
  const text = await api.transcribe(await base64Of(await toWav(f)), false, unkept)
  return { text: { name: `${f.name}, written down`, text }, note: `${f.name} was written down, because this model does not take sound.` }
}
