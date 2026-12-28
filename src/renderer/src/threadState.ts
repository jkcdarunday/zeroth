import type { EngineEvent, Thread } from '../../shared/types'

/** Applies an event about this thread to its last known state. */
export function applyEvent(t: Thread, e: EngineEvent): Thread {
  switch (e.type) {
    case 'thread-patch': return { ...t, ...e.patch }
    case 'truncated': return { ...t, messages: t.messages.slice(0, e.length) }
    case 'message': {
      const at = t.messages.findIndex((m) => m.id === e.message.id)
      return { ...t, messages: at < 0 ? [...t.messages, e.message] : t.messages.with(at, e.message) }
    }
    case 'delta': {
      const at = t.messages.findLastIndex((m) => m.id === e.messageId)
      if (at < 0) return t
      const m = t.messages[at]!
      return { ...t, messages: t.messages.with(at, e.kind === 'text' ? { ...m, text: m.text + e.delta } : { ...m, reasoning: (m.reasoning ?? '') + e.delta }) }
    }
    default: return t
  }
}
