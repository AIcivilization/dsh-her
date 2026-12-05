import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { AcpBrain, compareVersions, explainAcpError, findAcp, findAllAcp, listAcpModels, modelsOf, pickDsh, TALK_ONLY, versionAtLeast } from '../src/engine/brains/acp.ts'
import { allowedBase, API_KEY_NAME_LEGACY, keyNameOf, listModels, pickModel, providerOf } from '../src/engine/brains/providers.ts'
import { baseOf, cleanBrainChoice } from '../src/standalone/pet-chat.ts'

const fake = fileURLToPath(new URL('./fixtures/fake-acp.mjs', import.meta.url))

function brain(options: { model?: string; dir?: string; context?: () => string } = {}) {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'her-acp-'))
  const logFile = join(dir, 'fake.log')
  const said: string[] = []
  const spawnFake = (_program: string, _args: string[], cwd: string, env: NodeJS.ProcessEnv) => spawn(process.execPath, [fake], { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...env, FAKE_ACP_LOG: logFile } })
  const b = new AcpBrain({
    program: 'dsh', path: 'dsh', cwd: join(dir, 'room'), sessionFile: join(dir, 'dsh-session.json'),
    ...(options.model === undefined ? {} : { model: options.model }),
    prompt: () => '你是小禾。', context: options.context ?? (() => '今天是星期二，上午'), tools: () => [],
    events: { start: () => said.push('start'), sentence: (_id, text) => said.push(text), end: (_id, outcome) => said.push(`end ${outcome}`) },
    spawn: spawnFake,
  })
  const sent = () => {
    try {
      return readFileSync(logFile, 'utf8').trim().split('\n').map(l => (JSON.parse(l) as { got: { method?: string; params?: Record<string, unknown>; result?: unknown } }).got)
    } catch {
      return []
    }
  }
  const until = async (check: () => boolean, ms = 4000) => {
    for (let t = 0; t < ms && !check(); t += 10) await new Promise(r => setTimeout(r, 10))
    assert.ok(check(), `waited too long: ${JSON.stringify(said)}`)
  }
  return { b, dir, said, sent, until, spawnFake }
}

const promptsOf = (sent: Array<{ method?: string; params?: Record<string, unknown> }>) => sent.filter(m => m.method === 'session/prompt').map(m => (m.params!.prompt as Array<{ text: string }>).map(p => p.text).join(''))

test('where dsh and OpenCode are: on PATH, else where their installers put them', () => {
  const exists = (path: string) => ['/usr/local/bin/dsh', '/home/a/.opencode/bin/opencode', 'C:\\Users\\a\\AppData\\Roaming\\npm\\dsh.cmd', '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh'].includes(path)
  assert.equal(findAcp('dsh', { PATH: '/usr/bin:/bin', HOME: '/home/a' }, 'darwin', exists), '/usr/local/bin/dsh', 'an app from the Dock has a bare PATH')
  assert.equal(findAcp('dsh', { PATH: '/usr/bin', HOME: '/home/a' }, 'darwin', p => p.startsWith('/Applications/')), '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh')
  assert.equal(findAcp('opencode', { PATH: '/usr/bin', HOME: '/home/a' }, 'darwin', exists), '/home/a/.opencode/bin/opencode')
  assert.equal(findAcp('dsh', { Path: 'C:\\Windows', USERPROFILE: 'C:\\Users\\a', APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, 'win32', exists), 'C:\\Users\\a\\AppData\\Roaming\\npm\\dsh.cmd')
  assert.equal(findAcp('opencode', { PATH: '/usr/bin', HOME: '/home/b' }, 'linux', () => false), undefined)
})

test('the models a session offers: groups flattened, the one in use', () => {
  const { models, current } = modelsOf([{ id: 'model', type: 'select', currentValue: 'b', options: [{ name: 'G', options: [{ value: 'a', name: 'A' }, { value: 'b', name: 'B' }] }, { value: 'c', name: 'C' }] }])
  assert.deepEqual(models.map(m => m.value), ['a', 'b', 'c'])
  assert.equal(current, 'b')
  assert.deepEqual(modelsOf(undefined), { models: [] })
  assert.match(explainAcpError('dsh', 'turn failed: no API key for provider route "deepseek-official"'), /还没有 key/)
  assert.match(explainAcpError('opencode', '401 Unauthorized'), /opencode auth login/)
})

test('an ACP brain: who she is told once, her reply sentence by sentence, the model chosen, the conversation kept and gone on with', async () => {
  const one = brain({ model: 'm-fast' })
  await one.b.say('在吗', 'text')
  await one.until(() => one.said.includes('end committed'))
  assert.deepEqual(one.said, ['start', '你好。', '我在这儿（m-fast）。', 'end committed'])
  const sets = one.sent().filter(m => m.method === 'session/set_config_option').map(m => [m.params!.configId, m.params!.value])
  assert.deepEqual(sets, [['reasoning_effort', 'off'], ['model', 'm-fast']], 'quick answers: no thinking first, and the model asked for')
  const first = promptsOf(one.sent())[0]!
  assert.ok(first.startsWith('# 你是谁\n你是小禾。'), first)
  assert.ok(first.includes(TALK_ONLY) && first.includes('（现场：今天是星期二，上午）') && first.endsWith('在吗'))
  // Her tools go to the session as an MCP server of ours.
  const created = one.sent().find(m => m.method === 'session/new')!
  assert.equal((created.params!.mcpServers as Array<{ name: string; type: string }>)[0]!.name, 'her')

  await one.b.note('（备注：她刚才挥了手。）')
  await one.b.say('再说一句', 'text')
  await one.until(() => one.said.filter(s => s === 'end committed').length === 2)
  const second = promptsOf(one.sent())[1]!
  assert.equal(second, '（备注：她刚才挥了手。）\n\n再说一句', 'who she is and the unchanged day are not told again')
  const saved = JSON.parse(readFileSync(join(one.dir, 'dsh-session.json'), 'utf8')) as { sessionId: string; brain: string }
  assert.equal(saved.brain, 'dsh')
  await one.b.dispose()

  // Started again: the same conversation goes on, and who she is is told again (a new program).
  const two = brain({ dir: one.dir })
  writeFileSync(join(one.dir, 'fake.log'), '')
  writeFileSync(join(one.dir, 'dsh-session.json'), JSON.stringify({ sessionId: 'old-session', brain: 'dsh' }))
  await two.b.say('我回来了', 'text')
  await two.until(() => two.said.includes('end committed'))
  assert.ok(two.sent().some(m => m.method === 'session/resume' && m.params!.sessionId === 'old-session'))
  assert.ok(!two.sent().some(m => m.method === 'session/new'))
  assert.ok(promptsOf(two.sent())[0]!.startsWith('# 你是谁'))
  await two.b.dispose()
})

test('an ACP brain: asked to do something, the answer is no; cut off, the rest is not said; a failure says why', async () => {
  const one = brain()
  await one.b.say('动手吧', 'text')
  await one.until(() => one.said.includes('end committed'))
  assert.ok(one.said.join('').includes('权限：reject-once。'), JSON.stringify(one.said))

  await one.b.say('慢慢说', 'text')
  await one.until(() => one.said.includes('我想想。'))
  one.b.interrupt()
  await one.until(() => one.said.includes('end interrupted'))
  assert.ok(one.sent().some(m => m.method === 'session/cancel'))
  await new Promise(r => setTimeout(r, 100))
  assert.ok(!one.said.includes('这句不该出现。'))

  await one.b.say('坏了', 'text')
  await one.until(() => one.said.at(-1) === 'end error')
  assert.match(one.b.lastError ?? '', /还没有 key/)
  await one.b.dispose()
})

test('an ACP brain: one answer of its own, and the models it offers', async () => {
  const one = brain({ model: 'm-free' })
  assert.equal(await one.b.complete('你是小禾。', '打个招呼', 100), '你好。我在这儿（m-free）。')
  const listed = await listAcpModels({ program: 'opencode', path: 'opencode', cwd: join(one.dir, 'room'), spawn: one.spawnFake })
  assert.deepEqual(listed.models.map(m => m.name), ['默认模型', '快的', '免费的'])
  assert.equal(listed.current, 'm-default')
  await one.b.dispose()
})

test('the list of services: where each key is kept, the address, a quick model to start with', async () => {
  assert.equal(keyNameOf(undefined), API_KEY_NAME_LEGACY, 'the key kept before there was a list is still there')
  assert.equal(keyNameOf('deepseek'), API_KEY_NAME_LEGACY)
  assert.equal(keyNameOf('custom'), API_KEY_NAME_LEGACY)
  assert.equal(keyNameOf('siliconflow'), `${API_KEY_NAME_LEGACY}-siliconflow`)
  assert.ok(allowedBase('https://api.siliconflow.cn/v1') && allowedBase('http://127.0.0.1:11434/v1'))
  assert.ok(!allowedBase('http://example.com/v1') && !allowedBase('http://localhost:11434/v1'))
  assert.equal(pickModel(providerOf('siliconflow'), ['Qwen/Qwen3-8B', 'deepseek-ai/DeepSeek-R1', 'deepseek-ai/DeepSeek-V3.2']), 'deepseek-ai/DeepSeek-V3.2', 'a quick chat model, not one that thinks first')
  assert.equal(pickModel(providerOf('ollama'), ['mistral', 'qwen3:8b']), 'qwen3:8b')
  assert.equal(pickModel(undefined, ['x']), 'x')

  assert.deepEqual(cleanBrainChoice({ kind: 'opencode', model: 'opencode/free' }), { kind: 'opencode', model: 'opencode/free' })
  assert.deepEqual(cleanBrainChoice({ kind: 'api-key', provider: 'siliconflow', base: 'https://evil.example/v1' }), { kind: 'api-key', provider: 'siliconflow' }, 'a listed service keeps its own address')
  assert.deepEqual(cleanBrainChoice({ kind: 'api-key', provider: 'nope' }), { kind: 'api-key' })
  assert.deepEqual(cleanBrainChoice({ kind: 'api-key', provider: 'custom', base: 'http://example.com' }), { kind: 'api-key', provider: 'custom' })
  assert.equal(baseOf({ kind: 'api-key', provider: 'openrouter', base: 'https://x.example' }), 'https://openrouter.ai/api/v1')
  assert.equal(baseOf({ kind: 'api-key', base: 'https://x.example/v1' }), 'https://x.example/v1')

  let auth: string | undefined
  const server = createServer((req, res) => {
    auth = req.headers.authorization
    if (req.headers.authorization === 'Bearer bad') return void res.writeHead(401).end()
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'b-model' }, { id: 'a-model' }, { id: 'a-model' }] }))
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`
  try {
    assert.deepEqual(await listModels(base, 'good'), ['a-model', 'b-model'])
    assert.equal(auth, 'Bearer good')
    await listModels(base, undefined)
    assert.equal(auth, undefined, 'no key: none sent')
    await assert.rejects(listModels(base, 'bad'), /key 不对/)
    await assert.rejects(listModels('http://example.com/v1', 'k'), /https/)
  } finally {
    server.close()
  }
})

test('which dsh: the newest that has acp (0.2.0 on); an old one only says what to do', async () => {
  assert.ok(versionAtLeast('0.2.2-rc.5', '0.2.0') && versionAtLeast('0.2.0', '0.2.0') && !versionAtLeast('0.1.1-rc.2', '0.2.0') && !versionAtLeast('dsh', '0.2.0'))
  assert.ok(compareVersions('0.10.0', '0.9.9') > 0)
  const versions: Record<string, string | undefined> = { '/npm/dsh': '0.1.1-rc.2', '/app/dsh': '0.2.2-rc.5', '/other/dsh': '0.2.1-rc.5', '/odd/dsh': undefined }
  const of = async (path: string) => versions[path]
  assert.deepEqual(await pickDsh(of, ['/npm/dsh', '/other/dsh', '/app/dsh']), { path: '/app/dsh' }, 'an old one first on PATH is passed over')
  assert.deepEqual(await pickDsh(of, ['/npm/dsh']), { old: { path: '/npm/dsh', version: '0.1.1-rc.2' } })
  assert.deepEqual(await pickDsh(of, ['/odd/dsh']), { path: '/odd/dsh' }, 'says no version: tried as it is')
  assert.deepEqual(await pickDsh(of, []), {})
  const exists = (path: string) => ['/usr/bin/dsh', '/usr/local/bin/dsh'].includes(path)
  assert.deepEqual(findAllAcp('dsh', { PATH: '/usr/bin:/usr/local/bin', HOME: '/h' }, 'darwin', exists), ['/usr/bin/dsh', '/usr/local/bin/dsh'], 'each copy once')
})

test('a program that dies as it starts says why in one line, not its stack', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'her-acp-'))
  const crash = "process.stderr.write('file:///C:/x/lib/bin.js:133\\n        await runProfile({\\n        ^\\n\\nError: cannot find profile acp\\n    at file:///C:/x/lib/bin.js:133:9\\n\\nNode.js v24.16.0\\n'); process.exit(1)"
  await assert.rejects(
    listAcpModels({ program: 'opencode', path: 'x', cwd: join(dir, 'room'), spawn: (_p, _a, cwd, env) => spawn(process.execPath, ['-e', crash], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] }) }),
    (error: Error) => /Error: cannot find profile acp/.test(error.message) && !/bin\.js:133:9|Node\.js v24/.test(error.message),
  )
})
