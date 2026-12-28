// Smallest useful provider extension. Copy this folder to start a new one.
export default {
  apiVersion: 1,
  id: 'echo',
  name: 'Echo',
  options: [{ key: 'prefix', label: 'Prefix', type: 'text', default: 'You said:' }],
  create(options, host) {
    return {
      async listModels() {
        return [{ id: 'echo-1', contextWindow: 8192, vision: false, tools: false }]
      },
      async *chat(req, signal) {
        const last = req.messages.findLast((m) => m.role === 'user')
        for (const word of `${options.prefix} ${last?.text ?? ''}`.split(/(?<= )/)) {
          signal.throwIfAborted()
          yield { type: 'text', delta: word }
        }
        yield { type: 'finish', reason: 'stop' }
      },
    }
  },
}
