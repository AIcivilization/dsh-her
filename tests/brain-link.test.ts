import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { WebSocketServer } from 'ws'
import { BrainLink, type LinkStatus } from '../body/main/brain-link.ts'
import { BrainServer } from '../src/server/brain-server.ts'
import { PROTOCOL_VERSION } from '../src/protocol/index.ts'

async function until(ok: () => boolean, timeout = 4000) {
  const end = Date.now() + timeout
  while (!ok() && Date.now() < end) await pause(20)
  assert.ok(ok(), 'expected connection state was not reached')
}

function setup() {
  const home = mkdtempSync(join(tmpdir(), 'her-link-'))
  const file = join(home, 'brain.json')
  const marker = join(home, 'body.json')
  const states: LinkStatus[] = []
  const brain = new BrainServer({
    tokenFile: join(home, 'token'), discoveryFile: file, preferredPort: 0,
    welcome: () => ({ t: 'welcome', v: PROTOCOL_VERSION, sessionId: '', characters: [], config: { mic: 'push-to-talk', bargeIn: true } }),
    message: () => {},
  })
  const link = new BrainLink({
    home,
    hello: () => ({
      body: { kind: 'video', app: 'test', version: '0', os: 'test' },
      caps: { audioOut: [], asrLocal: false, ttsLocal: [], modes: ['overlay'], screens: [] }, packs: [],
    }),
    onStatus: status => states.push(status),
    onMessage: () => {},
  })
  const cleanup = async () => {
    link.stop()
    await brain.stop()
    rmSync(home, { recursive: true, force: true })
  }
  return { file, marker, states, brain, link, cleanup }
}

test('a new brain.json interrupts a stalled WebSocket upgrade and stale callbacks cannot disconnect the new link', async t => {
  const { file, marker, states, brain, link, cleanup } = setup()
  const stalled = createServer(socket => socket.resume())
  stalled.listen(0, '127.0.0.1')
  await once(stalled, 'listening')
  t.after(() => { stalled.close() })
  t.after(cleanup)
  const address = stalled.address()
  assert.ok(address && typeof address !== 'string')
  writeFileSync(file, JSON.stringify({ url: 'ws://127.0.0.1:' + address.port, token: 'old' }))
  const opened = once(stalled, 'connection')
  link.start()
  const [old] = await opened
  t.after(() => old.destroy())
  const discovery = await brain.start()
  await until(() => states.at(-1) === 'connected')
  old.destroy()
  await pause(100)
  assert.equal(brain.bodies.length, 1)
  assert.deepEqual(states, ['connecting', 'connecting', 'connected'])
  assert.ok(!readFileSync(marker, 'utf8').includes(discovery.token))
  link.stop()
  assert.ok(!existsSync(marker))
})

test('a peer accepting hello without welcome is timed out and retried even without a file change', async t => {
  const { file, marker, states, link, cleanup } = setup()
  const peer = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(peer, 'listening')
  t.after(cleanup)
  t.after(() => { for (const s of peer.clients) s.terminate(); peer.close() })
  const address = peer.address()
  assert.ok(address && typeof address !== 'string')
  let hellos = 0
  peer.on('connection', socket => socket.on('message', () => {
    if (++hellos === 2) socket.send(JSON.stringify({ t: 'welcome', v: PROTOCOL_VERSION, characters: [], config: {} }))
  }))
  writeFileSync(file, JSON.stringify({ url: 'ws://127.0.0.1:' + address.port, token: 'secret' }))
  link.start()
  await until(() => states.includes('waiting'), 12_000)
  assert.equal(JSON.parse(readFileSync(marker, 'utf8')).issue, 'timeout')
  await until(() => states.at(-1) === 'connected')
  assert.equal(hellos, 2)
  assert.equal(JSON.parse(readFileSync(marker, 'utf8')).issue, undefined)
})

test('a rejected body reports a safe reason and recovers on the corrected discovery file', async t => {
  const { file, marker, states, brain, link, cleanup } = setup()
  t.after(cleanup)
  const discovery = await brain.start()
  writeFileSync(file, JSON.stringify({ ...discovery, token: 'wrong-secret' }))
  link.start()
  await until(() => states.includes('rejected'))
  const body = readFileSync(marker, 'utf8')
  assert.equal(JSON.parse(body).issue, 'token')
  assert.doesNotMatch(body, /wrong-secret|127\.0\.0\.1/)
  writeFileSync(file, JSON.stringify(discovery))
  await until(() => states.at(-1) === 'connected')
  assert.equal(brain.bodies.length, 1)
})

test('a replacement server takes over even while the old one is live, and retains discovery after it stops', async t => {
  const { file, brain, link, states, cleanup } = setup()
  const next = new BrainServer({
    tokenFile: file + '.token', discoveryFile: file, preferredPort: 0,
    welcome: () => ({ t: 'welcome', v: PROTOCOL_VERSION, sessionId: '', characters: [], config: { mic: 'push-to-talk', bargeIn: true } }),
    message: () => {},
  })
  t.after(async () => { link.stop(); await next.stop(); await cleanup() })
  await brain.start()
  link.start()
  await until(() => states.at(-1) === 'connected')
  const replacement = await next.start()
  await until(() => next.bodies.length === 1 && brain.bodies.length === 0)
  await brain.stop()
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).url, replacement.url)
  assert.equal(states.filter(status => status === 'connected').length, 2)
})
