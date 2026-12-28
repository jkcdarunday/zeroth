import type { Readable, Writable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'

type Frame =
  | { call: number; method: string; args: unknown[] }
  | { item: number; value: unknown }
  | { reply: number; value?: unknown; error?: string }
  | { abort: number }
  | { event: unknown }

export interface WireHandler {
  call(method: string, args: unknown[], signal: AbortSignal, push: (item: unknown) => void): Promise<unknown>
  event?(e: unknown): void
  end?(): void
}

/** Two programs calling each other over a pair of streams, one JSON object per line. */
export class Wire {
  private next = 1
  private open = new Map<number, { ok(v: unknown): void; no(e: Error): void; item?(v: unknown): void }>()
  private running = new Map<number, AbortController>()
  ended = false

  constructor(input: Readable, private output: Writable, private handler: WireHandler) {
    const decoder = new StringDecoder('utf8')
    let parts: string[] = []
    // Not readline: it also splits at U+2028, which JSON leaves as it is.
    input.on('data', (chunk: Buffer) => {
      const lines = decoder.write(chunk).split('\n')
      if (lines.length === 1) return void parts.push(lines[0]!)
      const first = parts.join('') + lines[0]
      parts = [lines.pop()!]
      this.line(first)
      for (const l of lines.slice(1)) this.line(l)
    })
    input.on('end', () => this.end())
    input.on('close', () => this.end())
    output.on('error', () => this.end())
  }

  private write(f: Frame) { if (!this.ended && this.output.writable) this.output.write(`${JSON.stringify(f)}\n`) }

  private line(text: string) {
    // Login scripts sometimes print a greeting in between.
    if (!text.startsWith('{')) return
    let f: Frame
    try { f = JSON.parse(text) as Frame } catch { return }
    if ('call' in f) void this.answer(f.call, f.method, f.args)
    else if ('item' in f) this.open.get(f.item)?.item?.(f.value)
    else if ('abort' in f) this.running.get(f.abort)?.abort()
    else if ('event' in f) this.handler.event?.(f.event)
    else if ('reply' in f) {
      const w = this.open.get(f.reply)
      this.open.delete(f.reply)
      if (f.error !== undefined) w?.no(new Error(f.error))
      else w?.ok(f.value)
    }
  }

  private async answer(id: number, method: string, args: unknown[]) {
    const stop = new AbortController()
    this.running.set(id, stop)
    try {
      this.write({ reply: id, value: await this.handler.call(method, args, stop.signal, (value) => this.write({ item: id, value })) })
    } catch (e) {
      this.write({ reply: id, error: (e as Error)?.message ?? String(e) })
    } finally { this.running.delete(id) }
  }

  event(e: unknown) { this.write({ event: e }) }

  call<T>(method: string, args: unknown[], opts: { signal?: AbortSignal; item?(v: unknown): void } = {}): Promise<T> {
    if (this.ended) return Promise.reject(new Error('The connection is closed.'))
    const id = this.next++
    return new Promise<T>((ok, no) => {
      const stop = () => { this.open.delete(id); this.write({ abort: id }); no(opts.signal!.reason as Error) }
      const done = () => opts.signal?.removeEventListener('abort', stop)
      if (opts.signal?.aborted) return no(opts.signal.reason as Error)
      opts.signal?.addEventListener('abort', stop, { once: true })
      this.open.set(id, { ok: (v) => { done(); ok(v as T) }, no: (e) => { done(); no(e) }, item: opts.item })
      this.write({ call: id, method, args })
    })
  }

  /** The items of a call as they arrive. */
  async *stream<T>(method: string, args: unknown[], signal: AbortSignal): AsyncGenerator<T> {
    const items: T[] = []
    let wake = () => {}, over = false, failed: Error | undefined
    const settle = (e?: Error) => { over = true; failed = e; wake() }
    void this.call(method, args, { signal, item: (v) => { items.push(v as T); wake() } }).then(() => settle(), settle)
    for (;;) {
      while (items.length) yield items.shift()!
      if (over) { if (failed) throw failed; return }
      await new Promise<void>((r) => { wake = r })
      wake = () => {}
    }
  }

  close() { this.end(); this.output.end() }

  private end() {
    if (this.ended) return
    this.ended = true
    for (const s of this.running.values()) s.abort()
    for (const w of this.open.values()) w.no(new Error('The connection was lost.'))
    this.open.clear()
    this.handler.end?.()
  }
}
