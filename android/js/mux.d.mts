export interface LineEvents { data?(b: Buffer): void; end?(): void; drain?(): void; close?(): void }
export interface Line { on: LineEvents; write(b: Buffer): boolean; used(n: number): void; end(): void; close(): void }
export interface Link { rawStream?: { packetsReceived: number; inflight: number } | null; write(b: Buffer): boolean; destroy(e?: Error): void; on(what: string, fn: (x: any) => void): void }
export class Mux {
  constructor(link: Link, o?: { take?(s: Line): void; closed?(why?: string): void })
  open(on: LineEvents): Line
  /** The network may have changed: finds out soon whether the other side still answers. */
  doubt(): void
  destroy(why?: string): void
}
