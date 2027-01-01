/** It comes without types; only what is used here. */
declare module 'hyperdht' {
  interface KeyPair { publicKey: Buffer; secretKey: Buffer }
  export default class DHT {
    static keyPair(seed?: Buffer): KeyPair
    constructor(o?: { bootstrap?: unknown[] })
    createServer(o: { firewall?(key: Buffer): boolean }, take: (link: any) => void): { listen(k: KeyPair): Promise<void> }
    connect(key: Buffer, o?: { keyPair?: KeyPair; reusableSocket?: boolean }): any
    destroy(): Promise<void>
  }
}
declare module 'hyperdht/testnet' { export default function testnet(n: number): Promise<{ bootstrap: unknown[]; destroy(): Promise<void> }> }
