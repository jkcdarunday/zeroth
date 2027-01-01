// An agent of the Agent Client Protocol that always does the same, for tests.
import { createInterface } from 'node:readline'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`), store = process.env.ACP_STORE
let n = 0, model = 'small', cancelled = false
const asked = new Map(), sessions = new Map()
const models = () => [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: model, options: [{ value: 'small', name: 'Small one' }, { value: 'big', name: 'Big one' }] }]
const ask = (params) => new Promise((ok) => { const id = `a${++n}`; asked.set(id, ok); send({ id, method: 'session/request_permission', params }) })
const known = () => (store && existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) : [])
console.log('Not JSON, as some print')
createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params: p, result } = JSON.parse(line), say = (update) => send({ method: 'session/update', params: { sessionId: p.sessionId, update } }), text = (t) => say({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } })
  if (!method) { asked.get(id)?.(result); return }
  if (method === 'initialize') return send({ id, result: { protocolVersion: 1, agentInfo: { name: 'testling', title: 'Testling' }, agentCapabilities: { sessionCapabilities: { resume: {} } } } })
  if (method === 'session/new') { const s = `s${Date.now()}`; sessions.set(s, p.cwd); if (store) writeFileSync(store, JSON.stringify([...known(), s])); return send({ id, result: { sessionId: s, configOptions: models() } }) }
  if (method === 'session/resume') { if (!known().includes(p.sessionId)) return send({ id, error: { code: -32602, message: 'Unknown session' } }); sessions.set(p.sessionId, p.cwd); return send({ id, result: { configOptions: models() } }) }
  if (method === 'session/set_config_option') { model = p.value; return send({ id, result: { configOptions: models() } }) }
  if (method === 'session/cancel') { cancelled = true; return }
  if (method !== 'session/prompt') return send({ id, error: { code: -32601, message: 'Method not found' } })
  cancelled = false
  const words = p.prompt.map((x) => x.text ?? '').join('')
  if (words.includes('wait')) { text('Waiting. '); while (!cancelled) await new Promise((r) => setTimeout(r, 20)); return send({ id, result: { stopReason: 'cancelled' } }) }
  if (words.includes('write')) {
    const file = path.join(sessions.get(p.sessionId), 'egg.txt')
    say({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'An egg, then.' } }); text('I write it.')
    say({ sessionUpdate: 'plan', entries: [{ content: 'Lay an egg', status: 'in_progress', priority: 'high' }] })
    say({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'ls', kind: 'execute', status: 'pending', rawInput: { command: 'ls -a' } })
    say({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'README.md' } }] })
    const toolCall = { toolCallId: 'c2', title: 'Write egg.txt', kind: 'edit', status: 'pending', content: [{ type: 'diff', path: file, oldText: null, newText: 'egg\n' }], locations: [{ path: file }] }
    say({ sessionUpdate: 'tool_call', ...toolCall })
    const { outcome } = await ask({ sessionId: p.sessionId, toolCall, options: [{ optionId: 'y', name: 'Allow', kind: 'allow_once' }, { optionId: 'yy', name: 'Always allow edits', kind: 'allow_always' }, { optionId: 'n', name: 'No', kind: 'reject_once' }] })
    const ok = outcome.optionId?.startsWith('y'); if (ok) writeFileSync(file, 'egg\n')
    say({ sessionUpdate: 'tool_call_update', toolCallId: 'c2', status: ok ? 'completed' : 'failed' })
    say({ sessionUpdate: 'usage_update', used: 5000, size: 50000 }); text(`Answer: ${outcome.optionId ?? outcome.outcome}.`)
  } else text(`${model} heard: ${words}`)
  send({ id, result: { stopReason: 'end_turn' } })
})
