import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { cardWords, HerChannel, optionMeant, type Card } from '../src/standalone/her-channel.ts'

const card = (change: Partial<Card> = {}): Card => ({
  id: 7, version: 1, ref: null, kind: 'ask', state: 'open', title: '怎么发货？', text: '两种方式今天都能发出。',
  options: ['快递', '自提'], recommend: 0, choice: null, answer: null, by: null, result: null, link: null, ...change,
})

test('what you typed: a number, 第几个, or the option words; unclear words are not an answer', () => {
  const options = ['快递', '自提', '先放着']
  assert.equal(optionMeant('2', options), 1)
  assert.equal(optionMeant('第二个', options), 1)
  assert.equal(optionMeant('选第3个', options), 2)
  assert.equal(optionMeant('三', options), 2)
  assert.equal(optionMeant('快递吧', options), 0)
  assert.equal(optionMeant('就自提', options), 1)
  assert.equal(optionMeant('4', options), undefined)
  assert.equal(optionMeant('你今天怎么样', options), undefined)
  assert.equal(optionMeant('', options), undefined)
  assert.equal(optionMeant('快', ['快递', '快运']), undefined, 'two fit: not clear')
})

test('how she says a card: the question, then the options with her recommendation', () => {
  assert.equal(cardWords(card()), '怎么发货？两种方式今天都能发出。\n你选一个：1. 快递（我推荐这个）；2. 自提')
  assert.equal(cardWords(card({ kind: 'notice', options: [], text: '' })), '怎么发货？')
  assert.equal(cardWords(card({ title: '部署好了', text: '版本 1.2', kind: 'notice', options: [] })), '部署好了。版本 1.2')
})

test('a channel: cards come, are said and reported as delivered; an answer goes back with her reference', async () => {
  const queue: Card[] = [card(), card({ id: 8, kind: 'notice', options: [], title: '部署好了', text: '' })]
  const posted: Array<{ path: string; body: Record<string, unknown>; auth: string }> = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', c => { body += c })
    req.on('end', () => {
      const path = req.url ?? ''
      if (req.method === 'GET' && path.startsWith('/v1/cards/next')) {
        const next = queue.shift() ?? null
        if (next === null) setTimeout(() => res.end(JSON.stringify({ card: null })), 50)
        else res.end(JSON.stringify({ card: next }))
        return
      }
      posted.push({ path, body: JSON.parse(body || '{}'), auth: String(req.headers.authorization) })
      res.end(JSON.stringify({ ok: true }))
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const told: string[] = []
  let waiting: Card[] = []
  const channel = new HerChannel({ access: async () => ({ url, key: 'her-key' }), tell: c => told.push(c.title), changed: open => { waiting = open } })
  try {
    channel.start()
    // Said first, reported after: wait for both reports.
    for (let i = 0; i < 200 && posted.filter(p => p.path.endsWith('/delivered')).length < 2; i++) await new Promise(r => setTimeout(r, 20))
    assert.deepEqual(told, ['怎么发货？', '部署好了'])
    assert.deepEqual(waiting.map(c => c.id), [7], 'only a question waits')
    assert.deepEqual(posted.filter(p => p.path.endsWith('/delivered')).map(p => [p.path, p.body]), [
      ['/v1/cards/7/delivered', { version: 1, ref: 'her-7' }],
      ['/v1/cards/8/delivered', { version: 1, ref: 'her-8' }],
    ])
    assert.ok(posted.every(p => p.auth === 'Bearer her-key'))

    assert.deepEqual(channel.meant('第二个'), { id: 7, choice: 1 })
    assert.equal(channel.meant('今天天气不错'), undefined)
    assert.equal(await channel.answer(7, 1), '自提')
    assert.deepEqual(posted.at(-1), { path: '/v1/cards/7/answer', body: { choice: 1, by: 'owner', ref: 'her-7' }, auth: 'Bearer her-key' })
    assert.deepEqual(waiting, [])
    await assert.rejects(channel.answer(7, 0), /不用回答/)

    // Answered somewhere else: it comes again with her reference and is no longer waiting.
    queue.push(card({ id: 9 }))
    for (let i = 0; i < 100 && waiting.length === 0; i++) await new Promise(r => setTimeout(r, 20))
    queue.push(card({ id: 9, version: 2, ref: 'her-9', state: 'decided', choice: 0 }))
    for (let i = 0; i < 100 && waiting.length > 0; i++) await new Promise(r => setTimeout(r, 20))
    assert.deepEqual(waiting, [])
    assert.equal(told.length, 3, 'an update is not said again')
  } finally {
    channel.stop()
    server.close()
  }
})
