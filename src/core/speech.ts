import type { Settings } from '../shared/types'

/** Turns a WAV recording into text on a local speech server. */
export async function transcribe(server: Settings['speechServer'], wav: Buffer, words: string[] = []): Promise<string> {
  if (!server.url) throw new Error('Set a speech server in Settings, Voice first.')
  const base = server.url.replace(/\/+$/, '').replace(/\/v1$/, '')
  const form = new FormData()
  form.set('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'speech.wav')
  form.set('response_format', 'json')
  if (server.language) form.set('language', server.language)
  // Speech models lean towards the spelling of what they were told came before.
  if (words.length) form.set('prompt', `${words.join(', ').slice(0, 800)}.`)
  if (server.api === 'openai') form.set('model', server.model || 'whisper-1')
  const res = await fetch(server.api === 'openai' ? `${base}/v1/audio/transcriptions` : `${base}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(300_000) })
    .catch((e: Error) => { throw new Error(`The speech server at ${base} cannot be reached: ${(e.cause as Error)?.message ?? e.message}`) })
  if (!res.ok) throw new Error(`The speech server answered ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const { text, error } = (await res.json()) as { text?: string; error?: unknown }
  if (typeof text !== 'string') throw new Error(`The speech server sent no text${error ? `: ${JSON.stringify(error).slice(0, 200)}` : '.'}`)
  // Whisper writes [BLANK_AUDIO] or (silence) for nothing, and starts a line per segment.
  return text.replace(/\[BLANK_AUDIO\]|\(silence\)/gi, '').replace(/\s+/g, ' ').trim()
}

/** Has a server with the OpenAI interface read a text out. Gives the sound in Base64. */
export async function speak(server: Settings['voiceServer'], text: string): Promise<string> {
  if (!server.url) throw new Error('Set a server that speaks in Settings, Voice first.')
  const base = server.url.replace(/\/+$/, '').replace(/\/v1$/, '')
  const res = await fetch(`${base}/v1/audio/speech`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: server.model || 'tts-1', voice: server.voice || 'alloy', input: text.slice(0, 4000), response_format: 'wav' }), signal: AbortSignal.timeout(300_000) })
    .catch((e: Error) => { throw new Error(`The server that speaks, at ${base}, cannot be reached: ${(e.cause as Error)?.message ?? e.message}`) })
  if (!res.ok) throw new Error(`The server that speaks answered ${res.status}: ${(await res.text()).slice(0, 300)}`)
  return Buffer.from(await res.arrayBuffer()).toString('base64')
}
