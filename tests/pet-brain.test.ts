import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import WebSocket from 'ws'
import { makeZip } from '../src/core/zip.ts'
import { encodeAudioFrame, PROTOCOL_VERSION, type BodyMessage, type BrainMessage, type Hello } from '../src/protocol/index.ts'
import { EdgeVoice } from '../src/voice/edge.ts'
import { PetGallery, PETS_FORMAT } from '../src/engine/pets.ts'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { cleanPet, PetBrain } from '../src/standalone/pet-brain.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const lines = { touch: { head: ['别闹。'], body: ['怎么啦？'], long: ['嗯……'], many: ['好啦好啦。'] }, hello: ['我来啦。'], night: ['去睡吧。'] }
const design = (name = '樱花糖') => makeZip([
  { name: 'design.json', data: bytes(JSON.stringify({
    format: 'dsh-her-design@1', id: 'sakura-sugar', name, version: '1.0.0', author: '某人', license: 'CC BY 4.0',
    character: { name, persona: `你是${name}。`, lines }, stage: 'stage.json', skin: 'skin',
  })) },
  { name: 'stage.json', data: bytes(JSON.stringify({ format: 'dsh-her-stage@1', name, rows: ['desktop'], scenes: [{ id: 'base', name: '初始', cells: { desktop: { use: ['窗边'] } } }] })) },
  { name: 'library/desktop/窗边.mp4', data: bytes('mp4') },
  { name: 'skin/skin.json', data: bytes('{"name":"x"}') },
])

const hello = (token: string): Hello => ({
  t: 'hello', v: PROTOCOL_VERSION, token,
  body: { kind: 'video', app: 'test', version: '0', os: 'test' },
  caps: { audioOut: ['wav'], asrLocal: false, ttsLocal: [], modes: ['overlay'], screens: [] },
  packs: [],
})

/** A body: connects, says hello, and keeps what the brain says. */
async function body(home: string) {
  const { url, token } = JSON.parse(readFileSync(join(home, 'brain.json'), 'utf8')) as { url: string; token: string }
  const socket = new WebSocket(url)
  const inbox: BrainMessage[] = []
  socket.on('message', data => inbox.push(JSON.parse(data.toString()) as BrainMessage))
  await new Promise(resolve => socket.on('open', resolve))
  socket.send(JSON.stringify(hello(token)))
  /** The next message of this kind (ones before it are dropped). */
  const wait = async <T extends BrainMessage['t']>(t: T): Promise<Extract<BrainMessage, { t: T }>> => {
    for (let i = 0; i < 200; i++) {
      while (inbox.length > 0) {
        const message = inbox.shift()!
        if (message.t === t) return message as Extract<BrainMessage, { t: T }>
      }
      await new Promise(r => setTimeout(r, 10))
    }
    throw new Error(`no ${t}`)
  }
  const quiet = async (ms = 80) => {
    await new Promise(r => setTimeout(r, ms))
    return inbox.splice(0)
  }
  const say = (message: BodyMessage) => socket.send(JSON.stringify(message))
  /** Audio first (a binary frame), then the message naming its stream. */
  const sayWithAudio = (message: BodyMessage, stream: number, audio: Uint8Array) => {
    socket.send(encodeAudioFrame(stream, audio))
    say(message)
  }
  return { wait, quiet, say, sayWithAudio, close: () => socket.close() }
}

test('settings that cannot be are put right', () => {
  assert.deepEqual(cleanPet({ quietFrom: 9999, petScale: 99, off: 'yes', wallpaper: true, nightDay: 'today' }), { off: false, quietFrom: 23 * 60 + 30, quietTo: 8 * 60 + 30, brain: { kind: 'none' }, voice: true, loop: false, wallpaper: true, petScale: 3 })
})

test('the pet without a brain: nobody at first, a 设计包 brings her in, she answers a touch, says hello and good night', async () => {
  const home = mkdtempSync(join(tmpdir(), 'her-pet-'))
  let clock = new Date(2026, 10, 14, 12, 0, 0).getTime()
  const brain = new PetBrain({ home, version: '0.9.0', preferredPort: 38900 + Math.floor(Math.random() * 500), now: () => clock, random: () => 0, comeOutAfterMs: 20 })
  await brain.start()
  try {
    // Nobody yet.
    assert.equal(brain.state().empty, true)
    const first = await body(home)
    assert.deepEqual((await first.wait('welcome')).characters, [])
    first.say({ t: 'touch', cid: 'x', part: 'head', kind: 'tap' })
    assert.deepEqual(await first.quiet(), [], 'nobody answers a touch')
    first.close()

    // Looked at first: nothing but the kept zip is written.
    const preview = brain.previewDesign(design())
    assert.equal(preview.character?.lines, 6)
    assert.equal(brain.state().empty, true)

    // Put in: she is the one shown, with her 编排 on; the skin stays out.
    const { record } = await brain.installDesign(preview.token)
    assert.equal(record.skinId, undefined)
    const state = brain.state()
    assert.equal(state.character?.name, '樱花糖')
    assert.deepEqual(state.stage, { has: true, playing: true, notes: [] })
    assert.deepEqual(state.lines, { touch: true, hello: 1, night: 1 })
    assert.ok(existsSync(join(home, 'looks', 'stage', 'look.json')), 'her 编排 is a look the body can show')

    // A body comes back to a new welcome: who she is, what she wears, a word of hello.
    const her = await body(home)
    const welcome = await her.wait('welcome')
    assert.equal(welcome.characters[0]?.name, '樱花糖')
    assert.equal(welcome.config.mic, 'push-to-talk')
    assert.equal((await her.wait('bubble')).text, '我来啦。')
    assert.equal((await her.wait('pack.use')).packId, 'look:stage')

    // Touched: one of her lines for that; not again at once.
    her.say({ t: 'touch', cid: record.cid!, part: 'head', kind: 'tap' })
    assert.equal((await her.wait('bubble')).text, '别闹。')
    her.say({ t: 'touch', cid: record.cid!, part: 'body', kind: 'tap' })
    assert.deepEqual((await her.quiet()).filter(m => m.t === 'bubble'), [])
    clock += 9000
    her.say({ t: 'touch', cid: record.cid!, part: 'body', kind: 'long' })
    assert.equal((await her.wait('bubble')).text, '嗯……')

    // The quiet hours begin: good night, once.
    clock = new Date(2026, 10, 14, 23, 31, 0).getTime()
    brain.tick()
    assert.equal((await her.wait('bubble')).text, '去睡吧。')
    brain.tick()
    assert.deepEqual((await her.quiet()).filter(m => m.t === 'bubble'), [])

    // Talked to: she says she cannot, rather than nothing.
    her.say({ t: 'user.text', text: '在吗' })
    assert.match((await her.wait('bubble')).text, /不会聊天/)

    // Where the body shows her is kept for its next welcome.
    her.say({ t: 'body.prefs', places: { wallpaper: true, overlay: false }, tray: true, holdKey: false, petScale: 1.5 })
    await her.quiet()
    assert.equal(brain.state().settings.petScale, 1.5)

    // Switched off from the body's menu: every body is told, and she is silent.
    her.say({ t: 'off.set', off: true })
    assert.equal((await her.wait('config')).off, true)
    clock += 60_000
    her.say({ t: 'touch', cid: record.cid!, part: 'head', kind: 'tap' })
    assert.deepEqual((await her.quiet()).filter(m => m.t === 'bubble'), [])
    brain.setOff(false)
    her.close()

    // Another one comes in: two in the list, the new one shown; the first can be shown again, the shown one cannot go.
    const second = await brain.installDesign(brain.previewDesign(design('薄荷')).token)
    assert.deepEqual(brain.state().characters.map(c => c.name).sort(), ['樱花糖', '薄荷'].sort())
    assert.equal(brain.state().character?.name, '薄荷')
    assert.throws(() => brain.removeCharacter(second.record.cid!), /正在用/)
    await brain.useCharacter(record.cid!)
    const again = await body(home)
    const next = await again.wait('welcome')
    assert.equal(next.characters[0]?.name, '樱花糖')
    assert.deepEqual(next.config.places, { wallpaper: true, overlay: false })
    assert.equal(next.config.petScale, 1.5)
    brain.removeCharacter(second.record.cid!)
    assert.equal(brain.state().characters.length, 1)
    again.close()
  } finally {
    await brain.stop()
  }
})

test('真人桌宠 talking: no brain says how to get one; with one, what you type goes to it and her reply comes back sentence by sentence', async () => {
  const home = mkdtempSync(join(tmpdir(), 'her-pet-chat-'))
  const { Secrets } = await import('../src/voice/secrets.ts')
  const told: string[] = []
  let events: import('../src/engine/front-brain.ts').ReplyEvents | undefined
  const fake = {
    say: async (text: string) => {
      told.push(text)
      // The brain answers a moment later, as a real one does.
      setTimeout(() => {
        events!.start('r1')
        events!.sentence('r1', '在的。')
        events!.sentence('r1', '你今天怎么样？')
        events!.end('r1', 'committed')
      }, 10)
    },
    note: async (text: string) => { told.push(`note ${text}`) },
    interrupt: () => { told.push('interrupt') },
    sessionId: 's1',
    dispose: async () => {},
  }
  const brain = new PetBrain({ home, version: '0.9.0', preferredPort: 39500 + Math.floor(Math.random() * 400), random: () => 0, comeOutAfterMs: 20, chatBrain: fake, noVoiceInstall: true, secrets: new Secrets(home, false) })
  await brain.start()
  try {
    await brain.installDesign(brain.previewDesign(design()).token)
    brain.setVoice(false)
    const her = await body(home)
    await her.wait('welcome')
    her.say({ t: 'user.text', text: '在吗' })
    assert.match((await her.wait("bubble")).text, /设置 → 聊天/)
    assert.equal(brain.state().chat.choice.kind, 'none')

    await brain.setBrain({ kind: 'claude-code' })
    assert.equal(brain.state().chat.choice.kind, 'claude-code')
    // The fake brain takes the place of Claude Code; its events are the conversation's.
    ;(brain as unknown as { ensureChat(): { conv: { events: typeof events } } }).ensureChat()
    events = (brain as unknown as { chat: { conv: { events: typeof events } } }).chat.conv.events
    her.say({ t: 'user.text', text: '在吗' })
    assert.equal((await her.wait('state')).state, 'think')
    const segs: string[] = []
    for (let i = 0; i < 2; i++) segs.push((await her.wait('speak.seg')).text)
    assert.deepEqual(segs, ['在的。', '你今天怎么样？'])
    await her.wait('speak.end')
    assert.deepEqual(told, ['在吗'])

    // Her talk bar: the lines so far.
    her.say({ t: 'talk.get' })
    const talk = await her.wait('talk')
    assert.deepEqual(talk.lines, [{ who: 'you', text: '在吗' }, { who: 'her', text: '在的。你今天怎么样？' }])

    // Touched: her line out loud (not a bubble), and her brain hears of it with your next words.
    her.say({ t: 'touch', cid: 'x', part: 'head', kind: 'tap' })
    assert.equal((await her.wait('speak.seg')).text, '别闹。')
    her.say({ t: 'user.text', text: '嘿嘿' })
    await new Promise(r => setTimeout(r, 50))
    assert.match(told.find(t => t.startsWith('note'))!, /点了点你的头.*别闹/)

    // Her key goes to where keys are kept, one per service, not into her settings.
    await assert.rejects(brain.setKey('sk-secret'), /不用 API key/)
    await brain.setBrain({ kind: 'api-key', provider: 'siliconflow' })
    await brain.setKey('sk-secret')
    assert.equal(brain.state().chat.key, true)
    assert.doesNotMatch(readFileSync(join(home, 'pet.json'), 'utf8'), /sk-secret/)
    assert.equal((JSON.parse(readFileSync(join(home, 'secrets.json'), 'utf8')) as Record<string, string>)['zhenren-api-key-siliconflow'], 'sk-secret')
    await brain.setBrain({ kind: 'api-key', provider: 'openrouter' })
    await new Promise(r => setTimeout(r, 50))
    assert.equal(brain.state().chat.key, false, 'another service, another key')
    her.close()
  } finally {
    await brain.stop()
  }
})

test("真人桌宠 wears her design's colours: the skin's bar colours go to the body, kept with her", async () => {
  const home = mkdtempSync(join(tmpdir(), 'her-pet-colors-'))
  const bar = { background: { light: 'rgba(255,240,245,0.96)', dark: 'rgba(60,20,40,0.96)' }, text: { light: '#4a1030', dark: '#ffe6f0' }, accent: { light: '#e0457b', dark: '#ff8fb5' } }
  const pink = makeZip([
    { name: 'design.json', data: bytes(JSON.stringify({ format: 'dsh-her-design@1', id: 'sakura', name: '樱花糖', version: '1.0.0', author: '某人', license: 'CC BY 4.0', character: { name: '樱花糖', persona: '你是樱花糖。' }, skin: 'skin' })) },
    { name: 'skin/skin.json', data: bytes(JSON.stringify({ name: '樱花', bar })) },
  ])
  const brain = new PetBrain({ home, version: '0.9.0', preferredPort: 39900 + Math.floor(Math.random() * 90), comeOutAfterMs: 20 })
  await brain.start()
  try {
    await brain.installDesign(brain.previewDesign(pink).token)
    const her = await body(home)
    assert.deepEqual((await her.wait('welcome')).config.colors, bar)
    her.close()
    // Another one without a skin: the body's own colours.
    await brain.installDesign(brain.previewDesign(design()).token)
    const next = await body(home)
    assert.equal((await next.wait('welcome')).config.colors, null)
    next.close()
  } finally {
    await brain.stop()
  }
})

test('真人桌宠 speaks first: her own line from a small call of its own, out loud; the settings window can turn it off and try it', async () => {
  const home = mkdtempSync(join(tmpdir(), 'her-pet-first-'))
  const { Secrets } = await import('../src/voice/secrets.ts')
  const asked: Array<{ system: string; user: string }> = []
  const fake = {
    say: async () => {},
    note: async () => {},
    interrupt: () => {},
    sessionId: undefined,
    complete: async (system: string, user: string) => { asked.push({ system, user }); return '「你回来啦，要不要喝口水？」' },
    dispose: async () => {},
  }
  const brain = new PetBrain({ home, version: '0.9.0', preferredPort: 39500 + Math.floor(Math.random() * 400), random: () => 0, comeOutAfterMs: 20, chatBrain: fake, noVoiceInstall: true, secrets: new Secrets(home, false) })
  await brain.start()
  try {
    await brain.installDesign(brain.previewDesign(design()).token)
    brain.setVoice(false)
    // No brain chosen: nothing about speaking first.
    assert.equal(brain.state().chat.first, undefined)
    await brain.setBrain({ kind: 'claude-code' })
    const her = await body(home)
    await her.wait('welcome')
    const first = brain.state().chat.first!
    assert.equal(first.on, true)
    assert.equal(first.today, 0)
    assert.match(first.why!, /不知道你在不在/)
    // The body says you are here.
    her.say({ t: 'presence', state: 'active', fullscreen: false, locked: false })
    await new Promise(r => setTimeout(r, 50))
    assert.doesNotMatch(brain.state().chat.first!.why ?? '', /不知道你在不在/)

    // 试一下: her line, without the quotes, out loud; her prompt is who she is.
    assert.equal(await brain.tryFirst(), '你回来啦，要不要喝口水？')
    const said = [(await her.wait('speak.seg')).text, (await her.wait('speak.seg')).text]
    assert.equal(said.join(''), '你回来啦，要不要喝口水？')
    assert.match(asked[0]!.system, /樱花糖/)
    const after = brain.state().chat.first!
    // A try does not use up her day.
    assert.equal(after.today, 0)
    assert.equal(after.last?.text, '你回来啦，要不要喝口水？')

    // Her quiet hours are the pet's; turned off, she does not speak first.
    brain.setQuiet(22 * 60, 7 * 60)
    brain.setFirst({ on: false, perDay: 5 })
    const off = brain.state().chat.first!
    assert.equal(off.on, false)
    assert.equal(off.perDay, 5)
    const saved = JSON.parse(readFileSync(join(home, 'characters', brain.state().character!.cid, 'initiative.json'), 'utf8'))
    assert.equal(saved.settings.quietFrom, 22 * 60)

    // Focus from her tray menu.
    her.say({ t: 'focus.set', on: true })
    assert.equal((await her.wait('config')).focus, true)
    assert.equal(brain.state().chat.first!.focus, true)
    her.close()
  } finally {
    await brain.stop()
  }
})

test('真人桌宠 hears you: held to talk, into words, then like what you typed; before listening is set up she says where to turn it on', async () => {
  const home = mkdtempSync(join(tmpdir(), 'her-pet-hear-'))
  const { Secrets } = await import('../src/voice/secrets.ts')
  const told: string[] = []
  const fake = { say: async (text: string, via: string) => { told.push(`${via} ${text}`) }, note: async () => {}, interrupt: () => {}, sessionId: undefined, dispose: async () => {} }
  let ready = false
  const got: Array<{ bytes: number; rate: number }> = []
  const listen = {
    get ready() { return ready },
    state: () => (ready ? { state: 'ready', bytes: 1 } : { state: 'absent', bytes: 1 }),
    start: async () => {},
    stop: () => {},
    recognize: async (pcm: Uint8Array, rate: number) => { got.push({ bytes: pcm.byteLength, rate }); return { text: '你在干嘛', ms: 5 } },
  }
  const brain = new PetBrain({ home, version: '0.9.0', preferredPort: 39500 + Math.floor(Math.random() * 400), comeOutAfterMs: 20, chatBrain: fake, noVoiceInstall: true, secrets: new Secrets(home, false), listen: listen as never })
  await brain.start()
  try {
    await brain.installDesign(brain.previewDesign(design()).token)
    brain.setVoice(false)
    await brain.setBrain({ kind: 'claude-code' })
    const her = await body(home)
    await her.wait('welcome')
    const utterance = { t: 'user.utterance', uttId: 'u1', format: 'pcm16@16k', durationMs: 500, stream: 7 } as const
    her.sayWithAudio(utterance, 7, new Uint8Array(32000))
    assert.equal((await her.wait('heard')).text, '')
    assert.match((await her.wait('bubble')).text, /设置 → 声音里打开"听你说话"/)
    assert.equal(brain.state().listen.state, 'absent')
    // Her talk bar has no button to hold yet.
    her.say({ t: 'talk.get' })
    assert.equal((await her.wait('talk')).mic, undefined)

    ready = true
    her.say({ t: 'talk.get' })
    assert.equal((await her.wait('talk')).mic, true)
    her.sayWithAudio({ ...utterance, uttId: 'u2', stream: 8 }, 8, new Uint8Array(32000))
    assert.equal((await her.wait('heard')).text, '你在干嘛')
    await new Promise(r => setTimeout(r, 50))
    assert.deepEqual(got, [{ bytes: 32000, rate: 16000 }])
    assert.deepEqual(told, ['voice 你在干嘛'])
    her.close()
  } finally {
    await brain.stop()
  }
})

/** A voice tool that is there (and says what it was asked), or one that is not installed yet. */
function voiceTool(home: string, there: boolean): { edge: EdgeVoice; said: { text: string; voice: string; speed: number }[] } {
  const said: { text: string; voice: string; speed: number }[] = []
  if (!there) return { edge: new EdgeVoice(join(home, 'no-edge-tts'), { viaUv: true }), said }
  const edge = {
    bin: () => '/edge-tts', status: { status: 'ready' }, ensure: async () => {},
    synthesize: async (text: string, voice: string, speed: number) => { said.push({ text, voice, speed }); return { audio: new Uint8Array([1, 2, 3]), durationMs: 1, ms: 1 } },
  }
  return { edge: edge as unknown as EdgeVoice, said }
}

test('真人桌宠 with nobody in yet: her voice can be listened to (in the window), not chosen', async () => {
  const home = mkdtempSync(join(tmpdir(), 'her-pet-novoice-'))
  const tool = voiceTool(home, true)
  const brain = new PetBrain({ home, version: '0.9.0', preferredPort: 39900 + Math.floor(Math.random() * 90), comeOutAfterMs: 20, noVoiceInstall: true, edge: tool.edge })
  await brain.start()
  try {
    assert.throws(() => brain.setHerVoice({ id: 'zh-CN-YunxiNeural' }), /还没有人物/)
    assert.deepEqual(await brain.previewVoice('zh-CN-YunxiNeural'), new Uint8Array([1, 2, 3]))
    assert.equal(tool.said[0]!.voice, 'zh-CN-YunxiNeural')
    assert.equal(tool.said[0]!.speed, 1)
  } finally {
    await brain.stop()
  }
})

test("真人桌宠's voice: chosen in the settings window, kept with her; only voices this app can speak with", async () => {
  const home = mkdtempSync(join(tmpdir(), 'her-pet-voice-'))
  const tool = voiceTool(home, false)
  const brain = new PetBrain({ home, version: '0.9.0', preferredPort: 39900 + Math.floor(Math.random() * 90), comeOutAfterMs: 20, noVoiceInstall: true, edge: tool.edge })
  await brain.start()
  try {
    await brain.installDesign(brain.previewDesign(design()).token)
    assert.equal(brain.state().herVoice.id, 'zh-CN-XiaoxiaoNeural')
    brain.setHerVoice({ id: 'zh-CN-YunxiNeural', speed: 1.15 })
    const v = brain.state().herVoice
    assert.equal(v.id, 'zh-CN-YunxiNeural')
    assert.equal(v.speed, 1.15)
    const cid = brain.state().character!.cid
    assert.equal(JSON.parse(readFileSync(join(home, 'characters', cid, 'character.json'), 'utf8')).voice.id, 'zh-CN-YunxiNeural')
    assert.throws(() => brain.setHerVoice({ id: 'longanrou_v3' }), /没有这个声音/)
    brain.setHerVoice({ speed: 9 })
    assert.equal(brain.state().herVoice.speed, 1.6)
    // Trying a voice needs no brain (the window plays it when she can't say it), only the voice tool.
    await assert.rejects(brain.previewVoice('longanrou_v3'), /没有这个声音/)
    await assert.rejects(brain.previewVoice('zh-CN-XiaoyiNeural'), /小工具还在装/)
  } finally {
    await brain.stop()
  }
})

test('真人桌宠 ready-made pets: download one, checked, it is looked at like any 设计包, then known as in', async () => {
  const her = Buffer.from(design())
  const list = { format: PETS_FORMAT, pets: [{ id: 'sakura-sugar', name: '樱花糖', file: 'sakura.her', size: her.length, sha256: createHash('sha256').update(her).digest('hex') }] }
  const server = createServer((req, res) => {
    if (req.url === '/pets.json') res.writeHead(200).end(JSON.stringify(list))
    else if (req.url === '/sakura.her') res.writeHead(200).end(her)
    else res.writeHead(404).end()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const home = mkdtempSync(join(tmpdir(), 'her-pet-pets-'))
  const pets = new PetGallery({ dir: join(home, 'pets'), base: `http://127.0.0.1:${(server.address() as { port: number }).port}/` })
  const brain = new PetBrain({ home, version: '0.9.0', preferredPort: 39900 + Math.floor(Math.random() * 90), comeOutAfterMs: 20, noVoiceInstall: true, pets })
  await brain.start()
  try {
    assert.deepEqual(brain.state().pets.list, [])
    await brain.loadPets()
    assert.equal(brain.state().pets.list[0]!.cid, undefined)
    const got = await brain.downloadPet('sakura-sugar')
    assert.equal(brain.state().pets.downloading, undefined)
    const look = brain.previewDesign(got)
    assert.equal(look.manifest.name, '樱花糖')
    await brain.installDesign(look.token)
    assert.equal(brain.state().pets.list[0]!.cid, brain.state().character!.cid)
    await assert.rejects(brain.downloadPet('nobody'), /没有这一套/)
  } finally {
    await brain.stop()
    server.close()
  }
})
