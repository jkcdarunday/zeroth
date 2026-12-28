/** Yields lines of a response body; aborts when no data arrives for `idleMs`. */
export async function* streamLines(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
  idleMs: number,
): AsyncGenerator<string> {
  const idle = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const touch = () => {
    clearTimeout(timer)
    timer = setTimeout(
      () => idle.abort(new Error(`No data from the model server for ${Math.round(idleMs / 1000)}s`)),
      idleMs,
    )
  }
  touch()
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.any([signal, idle.signal]) }).catch((e) => {
      throw describe(e, url)
    })
    if (!res.ok || !res.body) {
      throw new Error(`${url} returned ${res.status}: ${(await res.text()).slice(0, 500)}`)
    }
    const decoder = new TextDecoder()
    let buf = ''
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      touch()
      buf += decoder.decode(chunk, { stream: true })
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (line) yield line
      }
    }
    buf += decoder.decode()
    if (buf.trim()) yield buf.trim()
  } finally {
    clearTimeout(timer)
  }
}

export async function getJson<T>(url: string, init: RequestInit = {}, timeoutMs = 15_000): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs)
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  const res = await fetch(url, { ...init, signal }).catch((e) => {
    throw describe(e, url)
  })
  if (!res.ok) throw new Error(`${url} returned ${res.status}`)
  return (await res.json()) as T
}

/** The engine tries again after some of these; see FLEETING there. */
const PLAIN: Record<string, string> = {
  ECONNREFUSED: 'Nothing is running at', UND_ERR_SOCKET: 'Connection closed by', ECONNRESET: 'Connection closed by', ENOTFOUND: 'There is no computer called', EAI_AGAIN: 'There is no computer called',
  ETIMEDOUT: 'No answer from', UND_ERR_CONNECT_TIMEOUT: 'No answer from', EHOSTUNREACH: 'No way to', ENETUNREACH: 'No way to',
}
/** Node's fetch hides the useful part ("ECONNREFUSED") in `cause`. */
function describe(e: unknown, url: string): Error {
  const err = e as Error & { cause?: { code?: string; message?: string } }
  if (err?.name === 'AbortError') return err
  const why = err?.cause?.code ?? err?.cause?.message ?? err?.message ?? String(e)
  return new Error(`${PLAIN[why] ?? 'Cannot reach'} ${new URL(url).host}${PLAIN[why] ? '' : `: ${why}`}`, { cause: err })
}
