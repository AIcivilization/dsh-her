import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { cleanHands, findCodex, handRules, Hands, mainHand, newPlaceId, writeHandRules, type HandId, type HandsSettings } from '../src/standalone/hands.ts'

const found = (...ids: HandId[]): Record<HandId, string | undefined> => ({ claude: undefined, codex: undefined, dsh: undefined, opencode: undefined, ...Object.fromEntries(ids.map(id => [id, `/bin/${id}`])) })

test('her hands: settings cleaned, a place to work in by default, the main hand', () => {
  const none = cleanHands(undefined, '/home/a')
  assert.deepEqual(none, { hands: {}, places: [{ id: 'desk', name: '她的工作台', path: join('/home/a', 'Documents', '她的工作台') }] })
  const given = cleanHands({ hands: { claude: { on: true, access: 'full' }, codex: { on: 'yes', access: 'all' }, nope: { on: true } }, main: 'opencode', places: [{ id: 'p1', name: ' 下载 ', path: '/home/a/Downloads' }, { id: 'p1', name: '又一个', path: '/x' }, { id: 'P2', name: 'x', path: '/y' }, { id: 'p3', name: '相对', path: 'rel' }] }, '/home/a')
  assert.deepEqual(given.hands, { claude: { on: true, access: 'full' }, codex: { on: false, access: 'edit' } })
  assert.deepEqual(given.places, [{ id: 'p1', name: '下载', path: '/home/a/Downloads' }])
  assert.equal(given.main, 'opencode')
  assert.equal(newPlaceId([{ id: 'p1', name: 'a', path: '/a' }, { id: 'p2', name: 'b', path: '/b' }]), 'p3')
  const settings: HandsSettings = { hands: { claude: { on: true, access: 'edit' }, opencode: { on: true, access: 'read' } }, main: 'codex', places: [] }
  assert.equal(mainHand(settings, found('claude', 'opencode')), 'claude', 'the main one cannot be used: the first that can')
  assert.equal(mainHand({ ...settings, main: 'opencode' }, found('claude', 'opencode')), 'opencode')
  assert.equal(mainHand(settings, found()), undefined, 'switched on but not on this computer')
  assert.equal(findCodex({ PATH: '/usr/bin', HOME: '/home/a' }, 'darwin', p => p === '/home/a/.local/bin/codex'), '/home/a/.local/bin/codex')
})

test('her part of the rules: the source, a hand per agent, a rule per place and hand; what is not hers stays', () => {
  const rules = {
    sources: { local: { name: '本机' } },
    agents: { claude: { name: 'Claude Code', worker: 'mac', use: 'claude' }, 'hand-codex': { name: 'old', worker: 'mac', use: 'codex' } },
    channels: { her: { name: '她' } },
    rules: [{ name: '试一下', to: 'claude' }, { name: '她交的活 · 旧的 · Codex', to: 'hand-codex' }],
  }
  const settings: HandsSettings = {
    hands: { claude: { on: true, access: 'edit' }, opencode: { on: true, access: 'read' }, dsh: { on: false, access: 'full' }, codex: { on: true, access: 'full' } },
    places: [{ id: 'desk', name: '工作台', path: '/w/desk' }, { id: 'p1', name: '下载', path: '/w/dl' }],
  }
  const next = handRules(rules, settings, found('claude', 'opencode', 'dsh')) as typeof rules & { rules: Array<Record<string, unknown>>; agents: Record<string, Record<string, unknown>> }
  assert.deepEqual(next.sources, { local: { name: '本机' }, her: { name: '她' } })
  assert.deepEqual(Object.keys(next.agents).sort(), ['claude', 'hand-claude', 'hand-opencode'], 'off or not here: no agent; an old one of hers gone')
  assert.deepEqual(next.agents['hand-claude'], { name: 'Claude Code（她的手）', worker: 'mac', access: 'edit', use: 'claude', program: '/bin/claude' })
  assert.deepEqual(next.agents['hand-opencode'], { name: 'OpenCode（她的手）', worker: 'mac', access: 'read', use: 'acp', command: ['/bin/opencode', 'acp'] })
  assert.deepEqual(next.rules.map(r => r.name), ['试一下', '她交的活 · 工作台 · Claude Code', '她交的活 · 工作台 · OpenCode', '她交的活 · 下载 · Claude Code', '她交的活 · 下载 · OpenCode'])
  const one = next.rules[1]!
  assert.deepEqual(one.when, { source: 'her', types: ['job.desk.claude'] })
  assert.equal(one.cwd, '/w/desk')
  assert.equal(one.tell, 'always', 'when it is done she is told, and says so')
  assert.equal(one.group, next.rules[2]!.group, 'one job at a time in a place')
  assert.deepEqual(next.channels, rules.channels)
  // dsh as a hand: its own way where it can, through ACP on Windows (where `dsh headless` wants --profile).
  const dshOn: HandsSettings = { hands: { dsh: { on: true, access: 'edit' } }, places: settings.places }
  const mac = handRules(rules, dshOn, found('dsh'), 'darwin') as { agents: Record<string, Record<string, unknown>> }
  assert.deepEqual(mac.agents['hand-dsh'], { name: 'dsh（她的手）', worker: 'mac', access: 'edit', use: 'dsh', program: '/bin/dsh' })
  const win = handRules(rules, dshOn, found('dsh'), 'win32') as { agents: Record<string, Record<string, unknown>> }
  assert.deepEqual(win.agents['hand-dsh'], { name: 'dsh（她的手）', worker: 'mac', access: 'edit', use: 'acp', command: ['/bin/dsh', '--profile', 'acp'] })

  // Written to the file: the folders are made, the file changes only when it has to.
  const dir = mkdtempSync(join(tmpdir(), 'her-hands-'))
  const file = join(dir, 'rules.json')
  writeFileSync(file, JSON.stringify(rules))
  const places = { ...settings, places: [{ id: 'desk', name: '工作台', path: join(dir, 'desk') }] }
  writeHandRules(file, places, found('claude'))
  assert.ok(existsSync(join(dir, 'desk')))
  const written = JSON.parse(readFileSync(file, 'utf8')) as { rules: Array<{ name: string }> }
  assert.deepEqual(written.rules.map(r => r.name), ['试一下', '她交的活 · 工作台 · Claude Code'])
})

/** The loop, pretend: events in (routed to a rule or not), how each went. */
async function loop() {
  const events: Array<Record<string, unknown>> = []
  let auth: string | undefined
  let state = 'claimed'
  const server = createServer((req, res) => {
    auth = req.headers.authorization
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/v1/events') {
        const event = JSON.parse(body) as Record<string, unknown>
        events.push(event)
        const routed = String(event.type).endsWith('.codex') ? [] : ['她交的活']
        return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ event: events.length, duplicate: false, routed, paused: [] }))
      }
      if (req.method === 'GET' && req.url?.startsWith('/v1/events/')) {
        return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ event: 1, runs: [{ run: 1, state, summary: state === 'done' ? '整理好了，分成了四个文件夹\n细节……' : null, error: null }] }))
      }
      res.writeHead(404).end()
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  return { url, server, events, auth: () => auth, setState: (s: string) => { state = s } }
}

test('handing a job over: whom and where from the rules, the job kept, how it is going', async () => {
  const l = await loop()
  const home = mkdtempSync(join(tmpdir(), 'her-hands-'))
  let open = true
  const settings: HandsSettings = { hands: { claude: { on: true, access: 'edit' }, codex: { on: true, access: 'edit' } }, main: 'claude', places: [{ id: 'desk', name: '工作台', path: '/w/desk' }, { id: 'p1', name: '下载', path: '/w/dl' }] }
  const hands = new Hands({
    home, settings: () => settings, found: () => found('claude', 'codex'),
    access: () => (open ? { url: l.url, key: 'source-key' } : undefined),
    why: () => '手还没打开', now: () => new Date('2026-12-04T10:00:00Z'),
  })
  try {
    const [handOff, progress] = hands.tools()
    assert.equal(handOff!.name, 'hand_off')
    assert.match(handOff!.description, /「工作台」、「下载」/)
    assert.match(handOff!.description, /没说就交给 Claude Code/)

    const sent = await handOff!.execute({ task: '把截图挑出来', words: '帮我把下载里的截图挑出来', place: '下载' })
    assert.equal(sent.ok, true)
    assert.match(sent.text, /交给 Claude Code，在「下载」/)
    assert.equal(l.auth(), 'Bearer source-key')
    assert.deepEqual({ ...l.events[0], id: undefined }, { id: undefined, type: 'job.p1.claude', subject: 'p1', summary: '把截图挑出来', detail: '帮我把下载里的截图挑出来' })
    assert.equal(hands.jobs().length, 1)

    assert.match((await handOff!.execute({ task: '写个总结', place: '桌面' })).text, /不是登记过的.*「工作台」、「下载」.*设置 → 手/)
    assert.match((await handOff!.execute({ task: '写个总结', hand: 'dsh' })).text, /现在不能用.*Claude Code、Codex/)
    assert.match((await handOff!.execute({ task: '写个总结', hand: 'Codex' })).text, /没派出去.*还没有规则/, 'a hand with no rule yet (just switched on)')
    assert.equal(hands.jobs().length, 1, 'only what went out is kept')

    assert.match((await progress!.execute({})).text, /「把截图挑出来」交给 Claude Code，在「下载」，0 分钟前派的：正在做/)
    l.setState('done')
    assert.match((await progress!.execute({})).text, /做完了：整理好了，分成了四个文件夹$/)

    open = false
    assert.deepEqual(await handOff!.execute({ task: '再做一件' }), { ok: false, text: '手还没打开' })
    const nobody = new Hands({ home, settings: () => ({ ...settings, hands: {} }), found: () => found('claude'), access: () => ({ url: l.url, key: 'k' }), why: () => '' })
    assert.match((await nobody.handOff({ task: '做点事' })).text, /还没有能用的手/)
  } finally {
    l.server.close()
  }
})
