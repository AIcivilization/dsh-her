// A pretend ACP agent (dsh acp, opencode acp) for tests/acp-brain.test.ts: what it is sent goes to FAKE_ACP_LOG,
// one JSON line each. It answers "你好。我在这儿。" to a prompt; "慢" makes it wait for a cancel; "动手" makes it
// ask permission first (and say whether it was allowed); "坏" fails the prompt.
import { appendFileSync } from 'node:fs'

const log = message => { if (process.env.FAKE_ACP_LOG) appendFileSync(process.env.FAKE_ACP_LOG, `${JSON.stringify(message)}\n`) }
const send = message => process.stdout.write(`${JSON.stringify(message)}\n`)
const sessions = new Set(['old-session'])
let model = 'm-default'
const waiting = new Map()
let next = 1000
let cancel

const options = () => [
  { id: 'model', type: 'select', currentValue: model, options: [{ group: 'a', name: 'A', options: [{ value: 'm-default', name: '默认模型' }, { value: 'm-fast', name: '快的' }] }, { value: 'm-free', name: '免费的' }] },
  { id: 'reasoning_effort', type: 'select', currentValue: 'high', options: [{ value: 'off', name: 'Off' }, { value: 'high', name: 'High' }] },
]
const chunk = (sessionId, text) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } })
const ask = (method, params) => new Promise(resolve => { const id = ++next; waiting.set(id, resolve); send({ jsonrpc: '2.0', id, method, params }) })

async function handle(m) {
  log({ got: m })
  if (m.method === undefined) {
    waiting.get(m.id)?.(m)
    waiting.delete(m.id)
    return
  }
  const reply = result => send({ jsonrpc: '2.0', id: m.id, result })
  const fail = message => send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message } })
  switch (m.method) {
    case 'initialize': return reply({ protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } })
    case 'session/new': {
      const id = `s-${sessions.size}`
      sessions.add(id)
      return reply({ sessionId: id, configOptions: options() })
    }
    case 'session/resume': return sessions.has(m.params.sessionId) ? reply({ configOptions: options() }) : fail('unknown session')
    case 'session/set_config_option':
      if (m.params.configId === 'model') model = m.params.value
      return reply({ configOptions: options() })
    case 'session/cancel': cancel?.(); return
    case 'session/prompt': {
      const text = m.params.prompt.map(p => p.text).join('')
      const sid = m.params.sessionId
      if (text.includes('坏')) return fail('turn failed: no API key for provider route "x"')
      if (text.includes('动手')) {
        const answer = await ask('session/request_permission', { sessionId: sid, toolCall: { toolCallId: 't1' }, options: [{ optionId: 'allow-once', kind: 'allow_once' }, { optionId: 'reject-once', kind: 'reject_once' }] })
        chunk(sid, `权限：${answer.result.outcome.optionId}。`)
        return reply({ stopReason: 'end_turn' })
      }
      if (text.includes('慢')) {
        chunk(sid, '我想想。让我')
        await new Promise(resolve => { cancel = resolve })
        chunk(sid, '这句不该出现。')
        return reply({ stopReason: 'cancelled' })
      }
      chunk(sid, '你好。')
      chunk(sid, `我在这儿（${model}）。`)
      return reply({ stopReason: 'end_turn' })
    }
    default: return fail(`unknown ${m.method}`)
  }
}

let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', data => {
  buffer += data
  let at
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at)
    buffer = buffer.slice(at + 1)
    if (line.trim() !== '') void handle(JSON.parse(line))
  }
})
process.stdin.on('end', () => process.exit(0))
