import { NAME } from '../shared/brand'
import { randomBytes } from 'node:crypto'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { readFile, writeFile } from 'node:fs/promises'
import type { Api } from '../shared/api'
import type { ApprovalRequest, Channel, EngineEvent, Settings, ThreadMeta } from '../shared/types'
import { sendMail } from './smtp'

export interface ChannelOptions {
  file: string
  settings(): Settings
  call<K extends keyof Api>(method: K, args: Parameters<Api[K]>): Promise<Awaited<ReturnType<Api[K]>>>
  meta(id: string): ThreadMeta | undefined
  save(channels: Channel[]): Promise<void>
}
interface Said { chat: string; person: string; text: string; /** The message it answers, or the button that was pressed. */ reply?: string; button?: string }
type Button = { text: string; value: string }
interface Line { send(text: string, buttons?: Button[], reply?: string): Promise<string | undefined>; close(): void }

const cut = (s: string, n = 3500) => (s.length > n ? `${s.slice(0, n)}\n…` : s)
const HELP = 'Write what to do, or answer one of my messages to go on with that thread.\n/new begins another thread\n/threads shows the latest\n/stop stops the current one'

/** Threads by way of a chat or by mail: questions and results go out, answers and new work come in. */
export class Channels {
  private lines = new Map<string, { key: string; line: Line }>()
  private codes = new Map<string, { code: string; until: number }>()
  private asked = new Map<string, ApprovalRequest>()
  /** Which thread a message sent out was about, and the one a channel is in. Kept, so that answers work after a restart. */
  private kept: { about: Record<string, string>; now: Record<string, string>; own: Record<string, string> } = { about: {}, now: {}, own: {} }
  private busy = new Set<string>()
  problems = new Map<string, string>()

  constructor(private o: ChannelOptions) {}

  async start() {
    try { this.kept = { ...this.kept, ...JSON.parse(await readFile(this.o.file, 'utf8')) } } catch {}
    this.apply()
  }
  apply() {
    const s = this.o.settings(), wanted = s.lockdown ? [] : s.channels.filter((c) => c.on)
    for (const [id, l] of this.lines) { const c = wanted.find((x) => x.id === id); if (!c || keyOf(c) !== l.key) { l.line.close(); this.lines.delete(id) } }
    for (const c of wanted) {
      if (this.lines.has(c.id)) continue
      this.problems.delete(c.id)
      const heard = (m: Said) => this.heard(c.id, m).catch((e: Error) => void this.say(c.id, e.message)), trouble = (e?: Error) => { if (e) this.problems.set(c.id, e.message); else this.problems.delete(c.id) }
      this.lines.set(c.id, { key: keyOf(c), line: { telegram, slack, mail, push }[c.kind](c, heard, trouble) })
    }
  }
  stop() { for (const { line } of this.lines.values()) line.close(); this.lines.clear() }

  /** The first to write this code into the chat becomes the one who may speak there. */
  code(id: string): string {
    if (!this.lines.has(id)) throw new Error('Switch the channel on first.')
    const code = randomBytes(5).toString('hex')
    this.codes.set(id, { code, until: Date.now() + 10 * 60_000 })
    return code
  }
  async test(id: string) {
    const l = this.lines.get(id)
    if (!l) throw new Error('Switch the channel on first.')
    await l.line.send('Zeroth can reach you here.')
  }

  emit(e: EngineEvent) {
    if (e.type === 'status') {
      if (e.status !== 'idle') this.busy.add(e.threadId)
      else if (this.busy.delete(e.threadId)) void this.finished(e.threadId)
    }
    if (e.type === 'approval') void this.ask(e.request)
    if (e.type === 'approval-resolved') this.asked.delete(e.id)
  }
  private goesTo(threadId: string, what: 'questions' | 'approvals' | 'finished') {
    const t = this.o.meta(threadId), top = t?.parentId ?? threadId
    // These go through the servers of others.
    if (t?.temporary) return []
    // What was begun in a channel is always told there.
    return this.o.settings().channels.filter((c) => c.on && this.lines.has(c.id) && (this.kept.own[top] === c.id || c.about.includes(what))).map((c) => ({ c, top }))
  }
  private async ask(a: ApprovalRequest) {
    this.asked.set(a.id, a)
    const title = this.o.meta(a.threadId)?.title ?? 'A thread'
    for (const { c, top } of this.goesTo(a.threadId, a.options ? 'questions' : 'approvals')) {
      const buttons = a.options ? a.options.slice(0, 8).map((o, i): Button => ({ text: cut(o, 40), value: `o${i} ${a.id}` })) : [{ text: 'Allow once', value: `y ${a.id}` }, { text: 'Deny', value: `n ${a.id}` }]
      await this.say(c.id, `${title}\n\n${a.options ? '' : 'Needs your approval: '}${a.title}\n${cut(a.detail, 2500)}`, top, c.listen ? buttons : undefined)
    }
  }
  private async finished(id: string) {
    const t = this.o.meta(id)
    if (!t || t.parentId) return
    const to = this.goesTo(id, 'finished')
    if (!to.length) return
    const { thread } = await this.o.call('getThread', [id]), last = thread.messages.findLast((m) => m.role === 'assistant' && m.text.trim())
    for (const { c } of to) await this.say(c.id, `${thread.title}\n\n${cut(last?.text ?? 'Finished without saying anything.')}`, id)
  }
  private async say(channel: string, text: string, thread?: string, buttons?: Button[], reply?: string) {
    try {
      const sent = await this.lines.get(channel)?.line.send(text, buttons, reply)
      this.problems.delete(channel)
      if (sent && thread) { this.kept.about[`${channel} ${sent}`] = thread; this.keep() }
    } catch (e) { this.problems.set(channel, (e as Error).message) }
  }
  private keep() {
    const all = Object.entries(this.kept.about)
    if (all.length > 600) this.kept.about = Object.fromEntries(all.slice(-400))
    void writeFile(this.o.file, JSON.stringify(this.kept), { mode: 0o600 }).catch(() => {})
  }

  private async heard(id: string, m: Said) {
    const channels = this.o.settings().channels, c = channels.find((x) => x.id === id), code = this.codes.get(id)
    if (!c) return
    if (code && Date.now() < code.until && m.text.includes(code.code)) {
      this.codes.delete(id)
      await this.o.save(channels.map((x) => (x.id === id ? { ...x, options: { ...x.options, chat: m.chat, person: m.person } } : x)))
      return this.say(id, `Connected. ${HELP}`)
    }
    // Everyone can find a bot, so only the one who connected it is listened to.
    if (!c.listen || !m.person || m.person !== c.options.person || m.chat !== c.options.chat) return
    if (m.button) {
      const [what = '', which = ''] = m.button.split(' '), a = this.asked.get(which)
      if (!a) return this.say(id, 'That was answered already.')
      await this.o.call('resolveApproval', what === 'y' ? [a.id, 'once'] : what === 'n' ? [a.id, 'deny'] : [a.id, 'once', a.options?.[Number(what.slice(1))] ?? ''])
      return
    }
    const text = m.text.trim(), about = m.reply ? this.kept.about[`${id} ${m.reply}`] : undefined
    if (!text) return
    if (/^\/?(help|start)$/i.test(text)) return this.say(id, HELP)
    if (/^\/?new$/i.test(text)) { delete this.kept.now[id]; this.keep(); return this.say(id, 'What should I do?') }
    if (/^\/?threads$/i.test(text)) {
      const { threads } = await this.o.call('getState', [])
      for (const t of threads.filter((x) => !x.parentId && !x.archived && !x.empty && !x.temporary).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6)) await this.say(id, `${this.busy.has(t.id) ? '● ' : ''}${t.title}`, t.id)
      return
    }
    let thread = about ?? this.kept.now[id]
    if (thread && !this.o.meta(thread)) thread = undefined
    if (/^\/?stop$/i.test(text)) { if (thread) await this.o.call('stop', [thread]); return this.say(id, thread ? 'Stopped.' : 'Nothing is running from here.') }
    if (text.startsWith('/')) return this.say(id, HELP)
    const open = thread && [...this.asked.values()].find((a) => a.options && a.threadId === thread)
    if (open) return void (await this.o.call('resolveApproval', [open.id, 'once', text]))
    if (!thread) {
      const dot = c.project.startsWith('dot:') ? (await this.o.call('dots', [])).find((d) => d.id === c.project.slice(4)) : undefined
      const t = dot ? (await this.o.call('getThread', [dot.threadId])).thread : await this.o.call('createThread', [c.project.startsWith('dot:') ? '' : c.project])
      // Nobody watches the screen, so what needs an approval is asked for in the chat.
      if (t.approvalMode === 'full') await this.o.call('updateThread', [t.id, { approvalMode: 'auto' }])
      thread = t.id
      this.kept.own[thread] = id
    }
    this.kept.now[id] = thread
    this.keep()
    await this.o.call('send', [thread, text])
  }
}

const keyOf = (c: Channel) => JSON.stringify([c.kind, { ...c.options, person: '' }, c.listen])
async function json<T>(url: string, body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<T> {
  // The address of a Telegram bot holds its key, so it must not end up in a message.
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', ...headers }, body: JSON.stringify(body), signal: signal ?? AbortSignal.timeout(30_000) }).catch((e: Error) => { throw e.name === 'AbortError' ? e : new Error(`${new URL(url).host} cannot be reached.`) })
  const v = (await r.json().catch(() => ({}))) as T & { ok?: boolean; error?: string; description?: string }
  if (!r.ok || v.ok === false) throw new Error(`${new URL(url).host} said: ${v.description ?? v.error ?? r.status}`)
  return v
}
type Make = (c: Channel, heard: (m: Said) => void, trouble: (e?: Error) => void) => Line
const again = (ms: number, stop: AbortSignal) => new Promise<void>((ok) => { const t = setTimeout(ok, ms); stop.addEventListener('abort', () => { clearTimeout(t); ok() }, { once: true }) })

const telegram: Make = (c, heard, trouble) => {
  const stop = new AbortController(), at = `https://api.telegram.org/bot${encodeURIComponent(c.options.token ?? '').replace('%3A', ':')}`
  interface Update { update_id: number; message?: { chat: { id: number }; from?: { id: number }; text?: string; reply_to_message?: { message_id: number } }; callback_query?: { id: string; from: { id: number }; data?: string; message?: { chat: { id: number } } } }
  void (async () => {
    for (let offset = 0; c.listen && !stop.signal.aborted;) {
      try {
        const { result } = await json<{ result: Update[] }>(`${at}/getUpdates`, { offset, timeout: 50, allowed_updates: ['message', 'callback_query'] }, {}, AbortSignal.any([stop.signal, AbortSignal.timeout(70_000)]))
        trouble()
        for (const u of result) {
          offset = u.update_id + 1
          const m = u.message, b = u.callback_query
          if (m?.text) heard({ chat: String(m.chat.id), person: String(m.from?.id ?? ''), text: m.text, reply: m.reply_to_message && String(m.reply_to_message.message_id) })
          if (b) { void json(`${at}/answerCallbackQuery`, { callback_query_id: b.id }).catch(() => {}); heard({ chat: String(b.message?.chat.id ?? ''), person: String(b.from.id), text: '', button: b.data }) }
        }
      } catch (e) { if (stop.signal.aborted) return; trouble(e as Error); await again(15_000, stop.signal) }
    }
  })()
  return {
    async send(text, buttons) {
      if (!c.options.chat) throw new Error('No chat is connected yet.')
      const { result } = await json<{ result: { message_id: number } }>(`${at}/sendMessage`, { chat_id: c.options.chat, text: cut(text, 4000), link_preview_options: { is_disabled: true }, ...(buttons && { reply_markup: { inline_keyboard: buttons.map((b) => [{ text: b.text, callback_data: b.value.slice(0, 64) }]) } }) })
      return String(result.message_id)
    },
    close: () => stop.abort(),
  }
}

/** Slack writes links and names in angle brackets. Unescaped, an answer with <!channel> in it would call everybody there. */
export const toSlack = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const fromSlack = (s: string) => s.replace(/^\s*<@\w+>\s*/, '').replace(/<([^<>|]+)(?:\|([^<>]*))?>/g, (_, to: string, label?: string) => (/^[@#!]/.test(to) ? label || to : label && !to.includes(label) ? `${label} (${to})` : to))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/** Closes a connection that went silent, such as after the computer slept. Slack pings every few seconds. */
export function watchPings(s: WebSocket, dead: () => void, quiet = 45_000) {
  let timer: NodeJS.Timeout | undefined
  const ping = (m: unknown) => { if ((m as { websocket?: unknown }).websocket !== s) return; clearTimeout(timer); timer = setTimeout(dead, quiet) }
  subscribe('undici:websocket:ping', ping)
  return () => { clearTimeout(timer); unsubscribe('undici:websocket:ping', ping) }
}

const slack: Make = (c, heard, trouble) => {
  const told = new Set<string>()
  const stop = new AbortController(), bot = { authorization: `Bearer ${c.options.token ?? ''}` }
  let socket: WebSocket | undefined
  interface Envelope { envelope_id?: string; type: string; payload?: { event?: { type: string; channel: string; user?: string; text?: string; bot_id?: string; subtype?: string; ts?: string; thread_ts?: string }; user?: { id: string }; channel?: { id: string }; actions?: { value?: string }[] } }
  void (async () => {
    while (c.listen && c.options.appToken && !stop.signal.aborted) {
      try {
        const { url } = await json<{ url: string }>('https://slack.com/api/apps.connections.open', {}, { authorization: `Bearer ${c.options.appToken}` }, stop.signal)
        const s = (socket = new WebSocket(url))
        trouble()
        await new Promise<void>((over) => {
          const done = () => { unwatch(); over() }, unwatch = watchPings(s, () => { s.close(); done() })
          s.onclose = s.onerror = done
          s.onmessage = (raw) => {
            const e = JSON.parse(String(raw.data)) as Envelope, ev = e.payload?.event
            if (e.envelope_id) s.send(JSON.stringify({ envelope_id: e.envelope_id }))
            if (e.type === 'disconnect') return s.close()
            if (ev?.type === 'message' && !ev.bot_id && !ev.subtype && ev.user) {
              // Slack sends a message again when it is not sure that it arrived.
              const id = `${ev.channel} ${ev.ts}`
              if (told.has(id)) return
              told.add(id); if (told.size > 200) told.delete(told.values().next().value!)
              heard({ chat: ev.channel, person: ev.user, text: fromSlack(ev.text ?? ''), reply: ev.thread_ts })
            }
            const value = e.payload?.actions?.[0]?.value
            if (e.type === 'interactive' && value) heard({ chat: e.payload?.channel?.id ?? '', person: e.payload?.user?.id ?? '', text: '', button: value })
          }
        })
        if (!stop.signal.aborted) await again(2000, stop.signal)
      } catch (e) { if (stop.signal.aborted) return; trouble(e as Error); await again(20_000, stop.signal) }
    }
  })()
  return {
    async send(text, buttons) {
      if (!c.options.chat) throw new Error('No chat is connected yet.')
      const { ts } = await json<{ ts: string }>('https://slack.com/api/chat.postMessage', { channel: c.options.chat, text: toSlack(text), unfurl_links: false, ...(buttons && { blocks: [{ type: 'section', text: { type: 'plain_text', text: cut(text, 2900) } }, { type: 'actions', elements: buttons.map((b, i) => ({ type: 'button', action_id: `b${i}`, text: { type: 'plain_text', text: b.text }, value: b.value })) }] }) }, bot)
      return ts
    },
    close: () => { stop.abort(); socket?.close() },
  }
}

/** Only outwards: a sender's address is easily forged, so letters must not steer an agent. */
const mail: Make = (c) => ({
  async send(text) {
    const o = c.options, [subject = NAME, ...rest] = text.split('\n')
    if (!o.host || !o.to) throw new Error('Give the mail server and your address.')
    await sendMail({ host: o.host, port: Number(o.port) || 465, user: o.user ?? '', password: o.password ?? '', from: o.from || o.user || o.to, to: o.to }, `Zeroth: ${subject.slice(0, 120)}`, rest.join('\n').trim() || subject)
    return undefined
  },
  close: () => {},
})

/** ntfy, a public or own server that passes messages on to phones. */
const push: Make = (c) => ({
  async send(text) {
    const url = new URL(c.options.url || 'https://ntfy.sh/'), topic = url.pathname.slice(1), [title = NAME, ...rest] = text.split('\n')
    if (!topic) throw new Error('Give the whole address, with the topic at its end.')
    await json(url.origin, { topic, title: title.slice(0, 200), message: cut(rest.join('\n').trim() || title, 1500) }, c.options.token ? { authorization: `Bearer ${c.options.token}` } : {})
    return undefined
  },
  close: () => {},
})
