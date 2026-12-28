import { randomBytes } from 'node:crypto'

type Value = string | number | boolean | undefined
export interface Span { trace: string; id: string; parent?: string; name: string; start: number; attributes: Record<string, Value>; end(attributes?: Record<string, Value>, error?: string): void }

const attributes = (a: Record<string, Value>) => Object.entries(a).filter(([, v]) => v !== undefined).map(([key, v]) => ({ key, value: typeof v === 'number' ? (Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v }) : typeof v === 'boolean' ? { boolValue: v } : { stringValue: String(v) } }))

/** Sends what runs, tools and requests took to a collector of the user's own, as OTLP over http. Off without an address. */
export class Telemetry {
  url = ''
  /** Also what was said and done, not only how long it took. */
  content = false
  private waiting: object[] = []
  private timer?: ReturnType<typeof setTimeout>

  start(name: string, attrs: Record<string, Value> = {}, parent?: Span): Span | undefined {
    if (!this.url) return undefined
    const span: Span = {
      trace: parent?.trace ?? randomBytes(16).toString('hex'), id: randomBytes(8).toString('hex'), parent: parent?.id, name, start: Date.now(), attributes: attrs,
      end: (more = {}, error) => {
        this.waiting.push({
          traceId: span.trace, spanId: span.id, ...(span.parent && { parentSpanId: span.parent }), name, kind: 1, startTimeUnixNano: `${span.start}000000`, endTimeUnixNano: `${Date.now()}000000`,
          attributes: attributes({ ...attrs, ...more }), status: error ? { code: 2, message: error.slice(0, 500) } : { code: 1 },
        })
        this.timer ??= setTimeout(() => void this.flush(), 3000)
      },
    }
    return span
  }
  async flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    const spans = this.waiting.splice(0)
    if (!spans.length || !this.url) return
    const body = { resourceSpans: [{ resource: { attributes: attributes({ 'service.name': 'zeroth', 'os.type': process.platform }) }, scopeSpans: [{ scope: { name: 'zeroth' }, spans }] }] }
    await fetch(`${this.url.replace(/\/+$/, '').replace(/\/v1\/traces$/, '')}/v1/traces`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) }).catch((e: Error) => console.error('telemetry', e.message))
  }
}
