export interface Take { /** What was said until now, while the recording goes on. */ soFar(): Promise<string | undefined>; finish(): Promise<string | undefined>; cancel(): void }
const RATE = 16_000
/** Chromium has it, the types do not. */
declare class MediaStreamTrackProcessor { constructor(o: { track: MediaStreamTrack }); readable: ReadableStream<AudioData> }

/** Records from the microphone. `finish` gives a mono WAV as base64, or nothing if it was too short. */
/** The device from the settings; another one if it is not there. */
const open = (deviceId: string, more: MediaTrackConstraints = {}) => navigator.mediaDevices.getUserMedia({ audio: { ...(deviceId && { deviceId: { ideal: deviceId } }), channelCount: 1, echoCancellation: true, noiseSuppression: true, ...more } })
  .catch((e: Error) => { throw new Error(e.name === 'NotFoundError' ? 'No microphone was found.' : `The microphone cannot be used: ${e.message}`) })

/** Hands on what the microphone hears while it goes on, as one channel of 16 bits. Gives a way to end it. */
export async function pass(microphone: string, onPiece: (sound: Uint8Array, rate: number) => void): Promise<() => void> {
  const stream = await open(microphone, { autoGainControl: true }), track = stream.getAudioTracks()[0]!
  const reader = new MediaStreamTrackProcessor({ track }).readable.getReader()
  void (async () => {
    for (;;) {
      const { value: heard } = await reader.read()
      if (!heard) return
      const from = new Float32Array(heard.numberOfFrames), to = new Int16Array(from.length)
      heard.copyTo(from, { planeIndex: 0, format: 'f32-planar' })
      for (let i = 0; i < from.length; i++) to[i] = Math.max(-1, Math.min(1, from[i]!)) * 32767
      onPiece(new Uint8Array(to.buffer), heard.sampleRate); heard.close()
    }
  })().catch(() => {})
  return () => { void reader.cancel().catch(() => {}); track.stop() }
}

export async function record(microphone = ''): Promise<Take> {
  const stream = await open(microphone)
  const parts: Blob[] = []
  const recorder = new MediaRecorder(stream)
  recorder.ondataavailable = (e) => parts.push(e.data)
  const ended = new Promise((r) => { recorder.onstop = r })
  recorder.start(500)
  const wav = async () => {
    // Decoding also brings it to the sample rate that speech models expect.
    const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await new Blob(parts, { type: recorder.mimeType }).arrayBuffer())
    return audio.duration < 0.3 ? undefined : toWav(audio)
  }
  const stop = async () => { if (recorder.state !== 'inactive') recorder.stop(); await ended; for (const t of stream.getTracks()) t.stop() }
  return {
    cancel: () => void stop(),
    soFar: async () => (parts.length ? wav() : undefined),
    async finish() { await stop(); return wav() },
  }
}

/** Listens until somebody has spoken and is quiet again. Gives a WAV, or nothing when it was stopped. */
export async function hear(signal: AbortSignal, onLevel: (level: number) => void, microphone = '', /** Called once when somebody begins to speak; asks for a clearer voice, since a reply is being read out. */ onSpeech?: () => void): Promise<string | undefined> {
  const stream = await open(microphone, { autoGainControl: true })
  const context = new AudioContext(), ear = context.createAnalyser(), wave = new Float32Array(ear.fftSize = 1024)
  context.createMediaStreamSource(stream).connect(ear)
  let recorder!: MediaRecorder, parts: Blob[] = []
  const begin = () => { parts = []; const mine = parts; recorder = new MediaRecorder(stream); recorder.ondataavailable = (e) => mine.push(e.data); recorder.start() }
  const end = () => new Promise<void>((r) => { recorder.onstop = () => r(); if (recorder.state === 'inactive') r(); else recorder.stop() })
  begin()
  try {
    let floor = 0.01, loud = 0, quiet = 0, spoke = false, since = Date.now()
    while (!signal.aborted) {
      await new Promise((r) => setTimeout(r, 50))
      ear.getFloatTimeDomainData(wave)
      const level = Math.sqrt(wave.reduce((n, v) => n + v * v, 0) / wave.length)
      onLevel(Math.min(1, level * 8))
      const talking = level > (onSpeech && !spoke ? Math.max(0.035, floor * 5) : Math.max(0.012, floor * 3))
      // The noise of the room, learned while nobody speaks.
      if (!talking) floor = floor * 0.95 + level * 0.05
      loud = talking ? loud + 1 : 0
      quiet = talking ? 0 : quiet + 1
      if (loud >= (onSpeech ? 6 : 3) && !spoke) { spoke = true; onSpeech?.() }
      if (spoke && (quiet >= 24 || Date.now() - since > 120_000)) {
        await end()
        const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await new Blob(parts, { type: recorder.mimeType }).arrayBuffer())
        return await toWav(audio)
      }
      // Silence before the first word is not worth sending.
      if (!spoke && loud === 0 && Date.now() - since > 6000) { await end(); begin(); since = Date.now() }
    }
  } finally {
    if (recorder.state !== 'inactive') recorder.stop()
    for (const t of stream.getTracks()) t.stop()
    void context.close()
  }
}

/** The words of a reply, without what nobody wants read out. */
export const spokenText = (markdown: string) => markdown.replace(/(```|~~~)[\s\S]*?(\1|$)/g, ' (code) ').replace(/^\|.*\|$/gm, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, 'a link')
  .replace(/^#{1,6}\s+(.*)$/gm, '$1.').replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '').replace(/[*_`>#]+/g, '').replace(/\n+/g, '\n').trim()

/** Reads a text out, with the server from the settings or with a voice of the system. */
export async function say(text: string, signal: AbortSignal, server?: (text: string) => Promise<string>, how: { voice?: string; speed?: number } = {}): Promise<void> {
  const words = spokenText(text)
  if (!words || signal.aborted) return
  if (server) {
    const context = new AudioContext()
    try {
      // Sentence groups, so that the first is heard while the next is still being made.
      const parts = words.match(/[\s\S]{1,300}(?:[.!?\n]+\s*|$)|[\s\S]{1,300}/g) ?? []
      let next = server(parts[0]!)
      for (let i = 0; i < parts.length && !signal.aborted; i++) {
        const data = await next
        if (parts[i + 1]) { next = server(parts[i + 1]!); next.catch(() => {}) }
        const source = context.createBufferSource()
        source.buffer = await context.decodeAudioData(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer)
        source.playbackRate.value = how.speed ?? 1
        source.connect(context.destination)
        await new Promise<void>((done) => { source.onended = () => done(); signal.addEventListener('abort', () => source.stop(), { once: true }); source.start() })
      }
    } finally { void context.close() }
    return
  }
  if (!speechSynthesis.getVoices().length) await new Promise((r) => { speechSynthesis.addEventListener('voiceschanged', r, { once: true }); setTimeout(r, 1500) })
  if (!speechSynthesis.getVoices().length) throw new Error('This computer has no voice of its own. Set a server that speaks in Settings, Voice.')
  await new Promise<void>((done) => {
    const u = new SpeechSynthesisUtterance(words)
    u.rate = how.speed ?? 1
    u.voice = speechSynthesis.getVoices().find((x) => x.name === how.voice) ?? null
    u.onend = u.onerror = () => done()
    signal.addEventListener('abort', () => { speechSynthesis.cancel(); done() }, { once: true })
    speechSynthesis.speak(u)
  })
}

async function toWav(audio: AudioBuffer): Promise<string> {
  const n = audio.length, view = new DataView(new ArrayBuffer(44 + n * 2))
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)) }
  text(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true)
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, audio.sampleRate, true); view.setUint32(28, audio.sampleRate * 2, true)
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, n * 2, true)
  const channels = Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c))
  for (let i = 0; i < n; i++) {
    const v = channels.reduce((sum, c) => sum + c[i]!, 0) / channels.length
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true)
  }
  const url = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => no(r.error); r.readAsDataURL(new Blob([view.buffer])) })
  return url.slice(url.indexOf(',') + 1)
}
