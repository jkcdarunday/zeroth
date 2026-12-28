/** Short tones, made here so that no files are needed. Each set has its own shape and pitch. */
export const SOUNDS: Record<string, { name: string; wave: OscillatorType; pitch: number; length: number }> = {
  chime: { name: 'Chime', wave: 'sine', pitch: 1, length: 0.28 },
  wood: { name: 'Wood', wave: 'triangle', pitch: 0.6, length: 0.09 },
  bell: { name: 'Bell', wave: 'sine', pitch: 1.9, length: 0.9 },
  soft: { name: 'Soft', wave: 'sine', pitch: 0.5, length: 0.5 },
  retro: { name: 'Retro', wave: 'square', pitch: 1.2, length: 0.12 },
}
const TONES = { done: [[660, 0], [880, 0.11]], ask: [[880, 0], [660, 0.13], [880, 0.26]], failed: [[330, 0], [247, 0.16]] } as const
let audio: AudioContext | undefined
export function play(what: keyof typeof TONES, volume: number, sound = 'chime') {
  const kind = SOUNDS[sound] ?? SOUNDS.chime!
  audio ??= new AudioContext()
  void audio.resume()
  for (const [pitch, after] of TONES[what]) {
    const tone = audio.createOscillator(), gain = audio.createGain(), at = audio.currentTime + after
    tone.type = kind.wave
    tone.frequency.value = pitch * kind.pitch
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime((volume / 100) * (kind.wave === 'square' ? 0.08 : 0.25), at + 0.015)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + kind.length)
    tone.connect(gain).connect(audio.destination)
    tone.start(at)
    tone.stop(at + kind.length + 0.02)
  }
}
