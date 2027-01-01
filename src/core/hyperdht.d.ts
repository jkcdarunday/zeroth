/** It comes without types; only what is used here. */
declare module 'hyperdht' {
  interface KeyPair { publicKey: Buffer; secretKey: Buffer }
  export default class DHT {
    static keyPair(seed?: Buffer): KeyPair
    constructor(o?: { bootstrap?: unknown[]; port?: number })
    createServer(o: { firewall?(key: Buffer): boolean; relayThrough?(): Buffer | null }, take: (link: any) => void): { listen(k: KeyPair): Promise<void> }
    connect(key: Buffer, o?: { keyPair?: KeyPair; reusableSocket?: boolean }): any
    createRawStream(o: object): unknown
    destroy(): Promise<void>
  }
}
declare module 'hyperdht/testnet' { export default function testnet(n: number): Promise<{ bootstrap: unknown[]; destroy(): Promise<void> }> }
declare module 'blind-relay' {
  const relay: { Server: new (o: { createStream(o: object): unknown }) => { accept(link: unknown, o: { id: Buffer }): { on(what: string, fn: () => void): void } } }
  export default relay
}
