import { bytes, call, envelope, number } from './control'

/** An `AudioPacket` of the emulator: one channel of 16 bits, played as it comes. */
export const packet = (sound: Uint8Array, rate: number): Buffer => envelope(Buffer.concat([bytes(1, Buffer.concat([number(1, rate), number(3, 1), number(4, 1)])), bytes(3, Buffer.from(sound.buffer, sound.byteOffset, sound.byteLength))]))

/** Speaks into the microphone of the phone, through the control port of the emulator. */
export interface Mouth { say(sound: Uint8Array, rate: number): void; readonly open: boolean; close(): void }
export async function openMouth(port: number, folders: string[]): Promise<Mouth> {
  const line = await call(port, folders, 'injectAudio', () => {}); let late = 0
  line.stream.resume()
  return {
    get open() { return line.open }, close: line.close,
    // Sound that cannot be taken now is left out, since it would only be heard too late.
    say(sound, rate) { if (line.open && (line.stream.writableLength < 200_000 || ++late % 50 === 0)) line.stream.write(packet(sound, rate)) },
  }
}
