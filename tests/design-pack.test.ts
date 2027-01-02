import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { freeName, parseDesignManifest, planDesign, versionAtLeast } from '../src/core/design-pack.ts'
import { communityAttribution } from '../src/core/design-credits.ts'
import { designPrompts, MAX_PROMPT_CHARS, promptsForMaterial, readmePrompts } from '../src/core/design-prompts.ts'
import { makeZip, readZip } from '../src/core/zip.ts'
import { loadCharacter, saveCharacter, type Character } from '../src/core/character.ts'
import { Characters } from '../src/dsh/characters.ts'
import { DesignPacks } from '../src/dsh/design-packs.ts'
import { checkedZip, starterCover, StarterDesigns } from '../src/dsh/starter-designs.ts'
import { STARTER_AUTHOR, STARTER_LICENSE, STARTERS, WHALE_STARTER, matchesStarter, sameDesign, type Starter } from '../src/core/starter-designs.ts'
import { Library } from '../src/dsh/library.ts'
import { Skins } from '../src/dsh/skins.ts'
import { Pixels } from '../src/dsh/pixels.ts'
import { backgroundFileOf } from '../src/dsh/materials-move.ts'
import { BUILTIN_PIXELS } from '../src/core/pixel-builtins.ts'
import { StageStore } from '../src/dsh/stage-store.ts'
import { readPlay, writePlay } from '../src/dsh/stage-play.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const her: Character = { name: '小禾', persona: '你是小禾。', callYou: '你', pronoun: '他', voice: { id: 'zh-CN-XiaoxiaoNeural', speed: 1 }, onboarded: true }
const manifest = {
  format: 'dsh-her-design@1', id: 'sakura-sugar', name: '樱花糖', version: '1.0.0', author: '某人', license: 'CC BY-NC-SA 4.0',
  character: { name: '樱花糖', persona: '你是樱花糖，二十岁。', callYou: '阿文', voice: { id: 'zh-CN-XiaoyiNeural', speed: 1.1 }, sheet: '三视图' },
  stage: 'stage.json', skin: 'skin', intro: { material: '出场', when: 'every' },
}
const stage = { format: 'dsh-her-stage@1', name: '樱花糖', rows: ['avatar', 'desktop'], scenes: [{ id: 'base', name: '初始', cells: { avatar: { use: ['发呆'] }, desktop: { use: ['窗边'] } } }] }
const pack = (extra: Array<{ name: string; data: Uint8Array }> = []) => makeZip([
  { name: 'sakura-sugar/design.json', data: bytes(JSON.stringify(manifest)) },
  { name: 'sakura-sugar/stage.json', data: bytes(JSON.stringify(stage)) },
  { name: 'sakura-sugar/library/avatar/发呆.png', data: bytes('png') },
  { name: 'sakura-sugar/library/desktop/窗边.mp4', data: bytes('mp4') },
  { name: 'sakura-sugar/library/sheet/三视图.png', data: bytes('sheet') },
  { name: 'sakura-sugar/library/intro/出场.webm', data: bytes('webm') },
  { name: 'sakura-sugar/skin/skin.json', data: bytes('{"name":"樱花糖"}') },
  { name: 'sakura-sugar/run.sh', data: bytes('rm -rf ~') },
  ...extra,
])

function engine() {
  const home = mkdtempSync(join(tmpdir(), 'her-design-'))
  const charactersDir = join(home, 'characters')
  saveCharacter(join(charactersDir, 'sample'), her)
  const people = new Characters(home, charactersDir, { cid: 'sample', name: '小禾' })
  const library = new Library(home)
  const libraryOf = (cid: string) => cid === 'sample' ? library : Library.at(join(charactersDir, cid, 'materials'))
  const skins = new Skins(home)
  const pixels = new Pixels(home, backgroundFileOf(home, 'sample'))
  let intro: { source?: string; when: 'every' | 'daily' } = { when: 'daily' }
  const designs = new DesignPacks({
    home, charactersDir, version: '0.9.0', get library() { return libraryOf(people.active()) }, libraryOf, skins, people, pixels,
    current: () => {
      const cid = people.active()
      const dir = join(charactersDir, cid)
      return { cid, dir, character: loadCharacter(dir, her) }
    },
    intro: () => intro, setIntro: (source, when) => { intro = { source, when } }, examine: () => {},
  })
  return { home, charactersDir, people, library, skins, pixels, designs, intro: () => intro }
}

const allParts = { character: true, switchTo: false, skin: true, wearSkin: false, intro: true, setIntro: false, materials: true }

function starterZip(item: Starter, overrides: Record<string, unknown> = {}) {
  const data = { ...manifest, id: item.id, author: item.author, license: item.license, version: item.version,
    character: { ...manifest.character, name: item.name },
    ...(item.community && {
      homepage: item.community.source,
      community: { ...item.community, notice: '原版权说明', changes: ['编排调整'] },
      background: { pixel: '饭团.js', opacity: 0.13 },
    }), ...overrides }
  return makeZip([
    ...readZip(pack()).map(f => f.name.endsWith('design.json') ? { ...f, data: bytes(JSON.stringify(data)) } : f),
    { name: 'sakura-sugar/library/pet/待机.webm', data: bytes('pet') },
    ...(item.community ? [
      { name: 'sakura-sugar/prompts.md', data: bytes('## 饭团\n一颗饭团在海上') },
      { name: 'sakura-sugar/pixels/饭团.js', data: bytes(BUILTIN_PIXELS[0]!.code) },
    ] : []),
  ])
}

test('starter cover requests only accept an id from the checked catalog', async () => {
  for (const id of ['', '../package.json', 'https://example.org/photo.jpg']) {
    assert.equal((await starterCover(id)).status, 404)
  }
  const response = await starterCover(WHALE_STARTER.id)
  if (response.redirected || response.status === 302) {
    assert.equal(response.headers.get('location'), 'https://aicivilization.github.io/dsh-her/designs/whale-maid-community.jpg')
  } else {
    assert.equal(response.headers.get('content-type'), 'image/jpeg')
    assert.equal(createHash('sha256').update(new Uint8Array(await response.arrayBuffer())).digest('hex'), WHALE_STARTER.coverSha256)
  }
})

test('a starter download checks the size and hash before any archive is opened', async () => {
  const file = { size: 3, sha256: createHash('sha256').update('abc').digest('hex') }
  const progress: number[] = []
  const read = (res: Response) => checkedZip(res, file, n => progress.push(n))
  assert.equal((await read(new Response('abc'))).toString(), 'abc')
  assert.equal(progress.at(-1), 3)
  await assert.rejects(read(new Response('abcd')), /比预期大/)
  await assert.rejects(read(new Response('ab')), /校验失败/)
  await assert.rejects(read(new Response('abd')), /校验失败/)
  await assert.rejects(read(new Response('abc', { status: 404 })), /404/)
})

test('starter choice accepts only listed ids and never downloads anything on an empty choice', async () => {
  const e = engine()
  const starters = new StarterDesigns()
  const [a, b] = STARTERS
  for (const ids of [[], [a.id, a.id], [b.id, 'https://example.com/other.zip']]) {
    await assert.rejects(starters.install(ids, e.designs, () => true, async () => assert.fail('unexpected download')), /设计包/)
  }
  assert.deepEqual(e.designs.installed(), [])
  assert.deepEqual(e.people.list().map(p => p.cid), ['sample'])
  assert.equal(starters.active, undefined)
  assert.equal(sameDesign({ ...a, author: a.previousAuthor }, { ...a, author: STARTER_AUTHOR }), true)
  assert.equal(sameDesign({ ...a, author: b.previousAuthor }, { ...a, author: STARTER_AUTHOR }), false)
  assert.equal(sameDesign({ ...a, author: STARTER_AUTHOR }, { ...a, version: '2', author: STARTER_AUTHOR }), false)
})

test('community starter keeps distinct credits, enables its own background and coexists with both originals', async () => {
  const e = engine()
  const starters = new StarterDesigns()
  const [a, b, whale] = STARTERS
  const has = (cid: string) => e.people.list().some(p => p.cid === cid)
  const before = e.pixels.setBackground({ on: true, id: 'builtin:tail', opacity: 0.3 })
  const order = [whale.id, b.id, a.id]
  const fetched: string[] = []
  const load = async (item: Starter) => { fetched.push(item.id); return starterZip(item) }
  const first = await starters.install(order, e.designs, has, load)
  assert.deepEqual(fetched, order)
  assert.equal(first.character, '小鲸')
  assert.equal(first.license, 'CC BY-NC-SA 4.0')
  assert.notEqual(first.license, STARTER_LICENSE)
  assert.equal(first.author, whale.author)
  assert.equal(first.homepage, 'https://github.com/PC2005-cloud/dsh-pet')
  assert.deepEqual(first.community?.credits, whale.community.credits)
  assert.ok(first.background?.id)
  assert.equal(new Pixels(e.home, backgroundFileOf(e.home, first.cid!)).worn()?.id, first.background.id)
  assert.deepEqual(e.pixels.background(), before)
  assert.equal(e.designs.installed().filter(d => !d.community && d.license === STARTER_LICENSE).length, 2)
  assert.equal((await starters.install([a.id, whale.id], e.designs, has, load)).character, a.name)
  assert.equal((await starters.install([whale.id], e.designs, has, load)).key, first.key)
  assert.deepEqual(fetched, order)
  e.people.use(first.cid!)
  assert.match(e.designs.list().prompts, /一颗饭团/)
})

test('the community starter rejects mismatched licences, authors, sources or incomplete metadata before writing a character', async () => {
  const e = engine()
  const starters = new StarterDesigns()
  const item = WHALE_STARTER
  const c = { ...item.community, changes: ['编排调整'], notice: '原版权说明' }
  for (const override of [
    { author: STARTER_AUTHOR }, { license: STARTER_LICENSE }, { community: undefined },
    { homepage: 'https://example.org/other' }, { community: { ...c, credits: c.credits.slice(1) } },
    { community: { ...c, credits: c.credits.map(row => ({ ...row, source: 'https://example.org' })) } },
    { community: { ...c, notice: undefined } }, { background: undefined },
  ]) await assert.rejects(starters.install([item.id], e.designs, () => true, async s => starterZip(s, override)), /内容与说明不符/)
  assert.equal(e.people.list().length, 1)
  assert.equal(e.designs.installed().length, 0)
  assert.equal(sameDesign(item, { ...item, author: STARTER_AUTHOR }), false)
  assert.equal(matchesStarter(item, { ...item, community: undefined }, true), false)
  const legacy = { ...STARTERS[0], author: STARTERS[0].previousAuthor, license: '旧版个人许可' }
  assert.equal(matchesStarter(STARTERS[0], legacy, true), true)
  assert.equal(matchesStarter(STARTERS[0], legacy), false)
})

test('a hand-imported community starter can be used without downloading it twice', async () => {
  const e = engine()
  const { record } = e.designs.apply(e.designs.preview(starterZip(WHALE_STARTER)).token, { ...allParts, pixels: true, pixelBackground: true })
  const first = await new StarterDesigns().install([WHALE_STARTER.id], e.designs, () => true, async () => assert.fail('unexpected download'))
  assert.equal(record.key, first.key)
  assert.equal(e.people.list().length, 2)
})

test('one or both original starters install once in the chosen order, preserving the first on failure and retry', async () => {
  const e = engine()
  const starters = new StarterDesigns()
  const [a, b] = STARTERS
  const fetched: string[] = []
  const has = (cid: string) => e.people.list().some(p => p.cid === cid)
  const load = async (item: Starter, _signal: AbortSignal, progress: (n: number) => void) => {
    fetched.push(item.name)
    progress(400)
    assert.deepEqual(starters.active, { name: item.name, done: 400, total: item.size })
    if (fetched.length === 2) throw new Error('断网')
    return starterZip(item)
  }
  await assert.rejects(starters.install([b.id, a.id], e.designs, has, load), /断网/)
  assert.equal(e.designs.installed().length, 1)
  assert.equal(starters.active, undefined)
  const first = await starters.install([b.id, a.id], e.designs, has, load)
  assert.equal(first.character, b.name)
  assert.equal(e.people.active(), 'sample')
  assert.ok(existsSync(join(e.charactersDir, first.cid!, 'materials', 'pet', '待机.webm')))
  assert.equal((await starters.install([a.id], e.designs, has, load)).character, a.name)
  assert.deepEqual(fetched, [b.name, a.name, a.name])
  assert.equal(e.people.list().length, 3)
  assert.equal(e.designs.installed().length, 2)
})

test('a cancelled starter cannot write a late response or start a concurrent import', async () => {
  const e = engine()
  const starters = new StarterDesigns()
  const [a] = STARTERS
  const first = starters.install([a.id], e.designs, () => true, async (item, signal) => {
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
    return starterZip(item)
  })
  await assert.rejects(starters.install([a.id], e.designs, () => true), /正在添加/)
  starters.cancel()
  await assert.rejects(first, /已取消/)
  assert.equal(starters.active, undefined)
  assert.equal(e.designs.installed().length, 0)
})

test('selecting an installed pack reuses its character, stage, skin and intro, keeping earlier installations', () => {
  const e = engine()
  const record = e.designs.apply(e.designs.preview(pack()).token, allParts).record
  const dir = join(e.charactersDir, record.cid!)
  const store = new StageStore(dir)
  writePlay(dir, { on: false, before: 'look:old' })
  store.setSkin(undefined)
  assert.equal(e.designs.list().active, null)
  assert.equal(existsSync(join(dir, 'intro.json')), false)
  assert.equal(e.designs.use(record.key).cid, record.cid)
  assert.deepEqual(readPlay(dir), { on: true, before: 'look:old' })
  assert.equal(store.load().stage?.scenes[0]?.cells.skin?.use[0], record.skinId)
  assert.equal(JSON.parse(readFileSync(join(dir, 'intro.json'), 'utf8')).source, '出场')
  assert.equal(e.intro().source, undefined)
  assert.equal(e.skins.current(), undefined, 'the other character still wears her own skin')
  e.people.use(record.cid!)
  assert.equal(e.designs.list().active, record.key)
  e.designs.use(record.key)
  assert.equal(e.intro().source, '出场')
  assert.equal(e.people.list().length, 2)
  e.people.use('sample')
  e.people.remove(record.cid!)
  assert.throws(() => e.designs.use(record.key), /人物已移走/)
  assert.equal(e.designs.list().active, null)
})

test('an older installation can be selected, given prompts and retired without deleting its assets', () => {
  const e = engine()
  const { key, intro, ...legacy } = e.designs.apply(e.designs.preview(pack()).token, allParts).record
  assert.ok(intro, 'the old format omitted the installed opening clip')
  writeFileSync(join(e.home, 'designs.json'), JSON.stringify([legacy]))
  e.people.use(legacy.cid!)
  const existing = e.designs.list().installed[0]!
  assert.equal(e.designs.list().active, existing.key)
  assert.notEqual(existing.key, key)
  e.designs.use(existing.key)
  assert.equal(e.skins.current(), legacy.skinId)
  assert.equal(e.intro().source, undefined)
  e.designs.savePrompts(existing.key, '## 窗边\n安静的窗边')
  assert.equal(e.designs.list().prompts, '## 窗边\n安静的窗边')
  assert.throws(() => e.designs.savePrompts('../invalid', ''), /不在列表/)
  assert.throws(() => e.designs.savePrompts(existing.key, 'a'.repeat(MAX_PROMPT_CHARS + 1)), /太长/)
  e.designs.remove(existing.key)
  assert.equal(e.designs.list().active, null)
  assert.equal(e.designs.list().prompts, '')
  assert.equal(e.designs.installed().length, 0)
  assert.equal(e.people.active(), legacy.cid)
  assert.equal(e.skins.current(), legacy.skinId)
  assert.ok(existsSync(join(e.charactersDir, legacy.cid!, 'materials', 'desktop', '窗边.mp4')))
  assert.throws(() => e.designs.use(existing.key), /不在列表/)
})

test('the README prompt chapters keep original and translated material prompts apart from instructions', () => {
  const readme = [
    '# 示例', '## 安装', '选择文件', '## 人设提示词', '你是小禾。', '## 声音', '轻声',
    '## 中文制作提示词', '先用参考图', '### 01　窗边 · 备选', '使用参考 立绘', '~~~text', '窗外有海', '# 这是原文', '~~~',
    '## 实际原画生成记录', '### 02 窗边', '```text', 'A window by the sea', '```', '## 许可', '保留署名',
  ].join('\r\n')
  const prompts = readmePrompts(readme)
  assert.doesNotMatch(prompts, /选择文件|轻声|保留署名/)
  const entries = designPrompts(prompts)
  assert.equal(entries.length, 3)
  assert.deepEqual(promptsForMaterial(entries, '窗边').map(p => p.text), ['窗外有海\n# 这是原文', 'A window by the sea'])
  assert.equal(promptsForMaterial(entries, '窗').length, 0)
  const numbered = designPrompts('## 01 窗边·夜\n~~~text\n星空\n~~~~\n备注\n~~~\n灯光\n~~~')
  assert.equal(promptsForMaterial(numbered, '窗边·夜')[0]?.text, '星空\n\n灯光')
  assert.equal(readmePrompts('# 说明\n普通的安装说明'), '')
  assert.equal(planDesign(readZip(pack([{ name: 'sakura-sugar/README.md', data: bytes(readme) }]))).plan?.prompts, prompts)
})

test('same-id installations have separate prompt sheets, with optional export and a reversible removal', t => {
  const e = engine()
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const zip = pack([
    { name: 'sakura-sugar/prompts.md', data: bytes('## 窗边\n使用这条') },
    { name: 'sakura-sugar/README.md', data: bytes('## 提示词\n旧的') },
  ])
  const preview = e.designs.preview(zip)
  assert.equal(preview.prompts, '## 窗边\n使用这条')
  const a = e.designs.apply(preview.token, allParts).record
  const b = e.designs.apply(e.designs.preview(zip).token, allParts).record
  assert.notEqual(a.key, b.key)
  assert.notEqual(a.cid, b.cid)
  e.people.use(a.cid!)
  e.designs.savePrompts(a.key, '我的新提示词')
  const options = { id: 'my-pack', name: '新包', author: '我', version: '1', license: '个人使用' }
  const original = e.designs.export({ ...options, parts: new Set(['character']) })
  assert.equal(planDesign(readZip(original.zip)).plan?.prompts, undefined)
  const shared = e.designs.export({ ...options, parts: new Set(['character', 'prompts']) })
  assert.equal(planDesign(readZip(shared.zip)).plan?.prompts, '我的新提示词')
  e.people.use(b.cid!)
  assert.equal(e.designs.list().active, b.key)
  assert.equal(e.designs.list().prompts, preview.prompts)
  e.designs.remove(a.key)
  assert.equal(e.designs.list().active, b.key)
  assert.equal(JSON.parse(readFileSync(join(e.home, 'designs', '.removed', a.key + '.json'), 'utf8')).prompts, '我的新提示词')
})

test('skin and intro packs apply without creating another person or retaining an empty choice', () => {
  const e = engine()
  const choice = { ...allParts, character: false }
  const r = e.designs.apply(e.designs.preview(pack()).token, choice).record
  assert.equal(e.designs.list().active, null)
  e.designs.use(r.key)
  assert.equal(e.designs.list().active, r.key)
  assert.equal(e.skins.current(), r.skinId)
  assert.equal(e.intro().source, '出场')
  assert.equal(e.people.list().length, 1)
  assert.throws(() => e.designs.apply(e.designs.preview(pack()).token, { ...choice, skin: false, intro: false }), /没有可安装/)
  assert.equal(e.designs.list().installed.length, 1)
})

test('a design installs the chat background for its own character and leaves the current one alone', () => {
  const e = engine()
  const before = e.pixels.setBackground({ on: true, id: 'builtin:tail', opacity: 0.3 })
  const preview = e.designs.preview(makeZip([
    { name: 'design.json', data: bytes(JSON.stringify({ ...manifest, stage: undefined, skin: undefined, intro: undefined,
      character: { ...manifest.character, sheet: undefined }, background: { pixel: 'waves.js', opacity: 0.12 } })) },
    { name: 'pixels/waves.js', data: bytes(BUILTIN_PIXELS[0]!.code) },
  ]))
  const { record, notes } = e.designs.apply(preview.token, { character: true, switchTo: false, skin: false, wearSkin: false,
    intro: false, setIntro: false, materials: true, pixels: true, pixelBackground: true })
  assert.deepEqual(notes, [])
  assert.deepEqual(e.pixels.background(), before)
  const own = new Pixels(e.home, backgroundFileOf(e.home, record.cid!)).background()
  assert.ok(own.on && own.id.startsWith('waves') && own.opacity === 0.12)
})

test('design.json: what must be there is asked for, what is wrong is said', () => {
  assert.ok(parseDesignManifest(manifest).manifest !== undefined)
  assert.match(parseDesignManifest({ ...manifest, license: '' }).problems.join(), /license/)
  assert.equal(parseDesignManifest({ ...manifest, license: '' }).manifest, undefined)
  assert.match(parseDesignManifest({ ...manifest, format: 'x' }).problems.join(), /format/)
  const loose = parseDesignManifest({ ...manifest, homepage: 'http://x', engine: 'new', character: { name: '', persona: '' } })
  assert.ok(loose.manifest !== undefined && loose.manifest.homepage === undefined && loose.manifest.character === undefined)
  assert.equal(loose.problems.length, 3)
  assert.equal(versionAtLeast('0.9.0', '0.8.5'), true)
  assert.equal(versionAtLeast('0.8.5', '0.9.0'), false)
  assert.equal(freeName('发呆', n => n === '发呆', '樱花糖'), '发呆（樱花糖）')
})

test('design.json retains a plugin voice even when its full id is longer than 80 characters', () => {
  const voice = { id: `ext:voice-engine:mimo:clone-${'a'.repeat(64)}`, speed: 1.1 }
  const parsed = parseDesignManifest({ ...manifest, character: { ...manifest.character, voice } })
  assert.deepEqual(parsed.problems, [])
  assert.deepEqual(parsed.manifest?.character?.voice, voice)
})

test('a zip is sorted into its parts; what is not part of a design pack is left out and said', () => {
  const { plan, problems } = planDesign(readZip(pack()))
  assert.deepEqual(problems, [])
  assert.equal(plan!.materials.avatar[0]!.name, '发呆')
  assert.equal(plan!.skinFiles.length, 1)
  assert.deepEqual(plan!.skipped, ['run.sh'])
  assert.match(planDesign(readZip(makeZip([{ name: 'skin.json', data: bytes('{}') }]))).problems.join(), /design\.json/)
})

test('looked at first, then the chosen parts go in: a new character with her 编排, a skin, an opening clip — nothing written over', () => {
  const e = engine()
  // Something of the same name is there already.
  mkdirSync(join(e.home, 'library', 'avatar'), { recursive: true })
  writeFileSync(join(e.home, 'library', 'avatar', '发呆.png'), 'mine')
  const preview = e.designs.preview(pack())
  assert.equal(preview.manifest.license, 'CC BY-NC-SA 4.0')
  assert.equal(preview.character?.name, '樱花糖')
  assert.equal(preview.stage?.scenes, 1)
  assert.equal(preview.materials.avatar, 1)
  assert.equal(e.people.list().length, 1, 'nothing is written by looking')
  const { record } = e.designs.apply(preview.token, { character: true, switchTo: false, skin: true, wearSkin: true, intro: true, setIntro: true, materials: true })
  const cid = record.cid!
  assert.equal(e.people.list().length, 2)
  assert.equal(e.people.active(), 'sample', 'not switched unless asked')
  const made = loadCharacter(join(e.charactersDir, cid), her)
  assert.equal(made.name, '樱花糖')
  assert.equal(made.callYou, '阿文')
  assert.equal(made.voice.id, 'zh-CN-XiaoyiNeural')
  assert.equal(made.sheet, '三视图')
  // Her materials are her own: nothing to rename, nothing of the other's touched.
  assert.equal(readFileSync(join(e.home, 'library', 'avatar', '发呆.png'), 'utf8'), 'mine')
  assert.ok(existsSync(join(e.charactersDir, cid, 'materials', 'avatar', '发呆.png')))
  assert.ok(!existsSync(join(e.home, 'library', 'avatar', '发呆（樱花糖）.png')))
  const saved = new StageStore(join(e.charactersDir, cid)).load().stage!
  assert.deepEqual(saved.scenes[0]!.cells.avatar!.use, ['发呆'])
  assert.equal(readPlay(join(e.charactersDir, cid)).on, true)
  assert.equal(e.skins.current(), record.skinId)
  // Her opening clip is hers; the one of now is left as it was.
  assert.deepEqual(e.intro(), { when: 'daily' })
  const hers = JSON.parse(readFileSync(join(e.charactersDir, cid, 'intro.json'), 'utf8')) as { on: boolean; source: string; when: string }
  assert.deepEqual([hers.on, hers.source, hers.when], [true, '出场', 'every'])
  assert.ok(existsSync(join(e.charactersDir, cid, 'materials', 'intro', '出场.webm')))
  assert.equal(e.designs.installed()[0]!.author, '某人')
  assert.throws(() => e.designs.apply(preview.token, { character: true, switchTo: false, skin: false, wearSkin: false, intro: false, setIntro: false, materials: false }), /没有这个设计包/)
})

test('the character of now goes out as a design pack that comes back in as the same her', () => {
  const e = engine()
  for (const [row, file] of [['avatar', '发呆.png'], ['desktop', '窗边.mp4'], ['sheet', '三视图.png'], ['intro', '出场.webm']] as const) {
    mkdirSync(join(e.home, 'library', row), { recursive: true })
    writeFileSync(join(e.home, 'library', row, file), `${row}-data`)
  }
  new StageStore(join(e.charactersDir, 'sample')).save({ ...stage, scenes: [{ id: 'base', name: '初始', cells: { avatar: { use: ['发呆', 'pack:old'] }, desktop: { use: ['窗边'] } } }] } as never)
  const can = e.designs.exportable()
  assert.equal(can.stage?.materials, 2)
  assert.equal(can.sheet, '三视图')
  assert.ok(can.stage?.skipped.some(s => s.includes('外形包')))
  const { zip, skipped } = e.designs.export({ parts: new Set(['character', 'stage', 'sheet', 'skin', 'intro']), id: 'Xiao He!', name: '小禾', author: '我', version: '1.0.0', license: 'CC BY 4.0' })
  assert.ok(skipped.some(s => s.includes('外形包')) && skipped.some(s => s.includes('皮肤')) && skipped.some(s => s.includes('开机动画')))
  const { plan } = planDesign(readZip(zip))
  assert.equal(plan!.manifest.id, 'xiao-he')
  assert.equal(plan!.manifest.license, 'CC BY 4.0')
  assert.equal(plan!.manifest.character?.sheet, '三视图')
  assert.deepEqual(plan!.materials.avatar.map(m => m.name), ['发呆'])
  // Into another dsh-her: the same her.
  const other = engine()
  const back = other.designs.apply(other.designs.preview(zip).token, { character: true, switchTo: false, skin: false, wearSkin: false, intro: false, setIntro: false, materials: true })
  assert.equal(loadCharacter(join(other.charactersDir, back.record.cid!), her).persona, '你是小禾。')
  assert.throws(() => e.designs.export({ parts: new Set(), id: 'x-y', name: 'x', author: '', version: '1', license: 'MIT' }), /没有可以导出/)
})

const community = {
  licenseUrl: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
  credits: [
    { author: '原作者', role: '角色设计', source: 'https://example.org/character', work: '樱花糖原画' },
    { author: '动画师', role: '动画', source: 'https://example.org/anim', license: 'CC BY-NC-SA 4.0' },
  ],
  changes: ['为角色绘制动画'],
  notice: '© 原作者\n## 提示词\n这是版权声明中的标题。\n<img src="x">',
}
const adapted = { id: 'sakura-two', name: '新设计', author: '小明', version: '1.1.0', license: manifest.license, changes: '调整播放顺序' }
const communityZip = (extra: Record<string, unknown> = {}) => makeZip(readZip(pack([
  { name: 'sakura-sugar/prompts.md', data: bytes('## 发呆\n不随署名公开的提示词') },
])).map(f => f.name.endsWith('/design.json')
  ? { ...f, data: bytes(JSON.stringify({ ...manifest, community, homepage: 'https://example.org/pack', ...extra })) } : f))

test('malformed community attribution cannot silently fall back to a regular pack', () => {
  const e = engine()
  for (const invalid of [null, {}, { ...community, changes: [] }, { ...community, credits: [] },
    { ...community, credits: [null] }, { ...community, credits: [{ ...community.credits[0], role: '' }] },
    { ...community, licenseUrl: 'javascript:alert(1)' }, { ...community, notice: 'x'.repeat(65537) },
    { ...community, licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' },
    ...['http://example.org', 'https://u:p@example.org', 'https:///nohost', 'https://x\\y', 'data:text/html,x'].map(source =>
      ({ ...community, credits: [{ ...community.credits[0], source }] }))]) {
    assert.throws(() => e.designs.preview(communityZip({ community: invalid })), /社区/)
  }
  for (const extra of [{ author: '' }, { author: 'A'.repeat(61) }, { version: 'A'.repeat(21) },
    { name: 'A'.repeat(41) }, { license: 'MIT\nCC' }, { homepage: 'https://x/' + 'y'.repeat(300) }]) {
    assert.throws(() => e.designs.preview(communityZip(extra)), /社区/)
  }
  assert.equal(e.designs.installed().length, 0)
  assert.equal(e.designs.preview(pack()).manifest.community, undefined)
})

test('community re-export retains all authors, original notice and history separately from private prompts', () => {
  const e = engine()
  const preview = e.designs.preview(communityZip())
  assert.deepEqual(preview.manifest.community, community)
  const { record } = e.designs.apply(preview.token, allParts)
  assert.deepEqual(e.designs.installed()[0]?.community, community)
  assert.equal(e.designs.exportable().sources, undefined, 'the other character has no linked content')
  e.people.use(record.cid!)
  e.designs.use(record.key)
  e.designs.savePrompts(record.key, '## 发呆\n已编辑的私人提示词')
  const opts = { ...adapted, parts: new Set(['character', 'stage', 'sheet', 'skin', 'intro'] as const) }
  assert.throws(() => e.designs.export({ ...opts, author: ' ' }), /适配者/)
  assert.throws(() => e.designs.export({ ...opts, changes: undefined }), /改动说明/)
  assert.throws(() => e.designs.export({ ...opts, license: 'MIT', community }), /许可/)
  const files = readZip(e.designs.export(opts).zip)
  const readme = new TextDecoder().decode(files.find(f => f.name.endsWith('/README.md'))!.data)
  assert.ok(readme.includes('    <img') && readme.includes('https://example.org/anim'))
  assert.ok(files.every(f => !new TextDecoder().decode(f.data).includes('已编辑的私人提示词')))
  const { plan } = planDesign(files)
  assert.equal(plan!.prompts, undefined)
  assert.equal(plan!.manifest.author, adapted.author)
  assert.equal(plan!.manifest.homepage, undefined)
  const rights = plan!.manifest.community!
  assert.deepEqual(rights.credits.slice(0, 2), community.credits)
  assert.equal(rights.credits[2]?.source, 'https://example.org/pack')
  assert.equal(rights.credits[2]?.author, manifest.author)
  assert.deepEqual(rights.changes, [...community.changes, '小明 · 调整播放顺序'])
  assert.equal(rights.notice, community.notice)
  const copy = communityAttribution({ ...plan!.manifest, community: rights })
  for (const item of [...rights.credits.map(c => c.source), rights.licenseUrl, ...rights.changes]) assert.ok(copy.includes(item))
  assert.ok(!copy.includes('私人提示词') && !copy.includes('<img'))
  const shared = e.designs.export({ ...opts, parts: new Set(['character', 'prompts']) })
  const other = engine().designs.preview(shared.zip)
  assert.equal(other.prompts, '## 发呆\n已编辑的私人提示词')
  assert.deepEqual(other.manifest.community, rights)
  e.designs.remove(record.key)
  assert.equal(e.designs.list().installed.length, 0)
  assert.throws(() => e.designs.export({ ...opts, license: 'MIT' }), /许可/)
  assert.deepEqual(planDesign(readZip(e.designs.export(opts).zip)).plan!.manifest.community, rights)
})

test('an imported material keeps attribution through rename and removal of the card, without claiming a replacement file', () => {
  const e = engine()
  const { record } = e.designs.apply(e.designs.preview(communityZip({ character: undefined, skin: undefined, stage: undefined, intro: undefined })).token,
    { ...allParts, character: false, skin: false, intro: false })
  e.library.rename('avatar', '发呆', '喝茶')
  e.designs.remove(record.key)
  const store = new StageStore(join(e.charactersDir, 'sample'))
  store.save({ ...stage, scenes: [{ id: 'base', name: '平时', cells: { avatar: { use: ['喝茶'] } } }] } as never)
  const regular = e.designs.export({ ...adapted, license: 'MIT', parts: new Set(['character']) })
  assert.equal(planDesign(readZip(regular.zip)).plan!.manifest.community, undefined)
  const stageOnly = { ...adapted, license: 'MIT', parts: new Set(['stage'] as const) }
  assert.throws(() => e.designs.export(stageOnly), /许可/)
  assert.throws(() => e.designs.export({ ...stageOnly, parts: new Set(['sheet']) }), /许可/)
  e.library.remove('avatar', '喝茶')
  writeFileSync(join(e.home, 'library', 'avatar', '喝茶.png'), 'new')
  assert.equal(planDesign(readZip(e.designs.export(stageOnly).zip)).plan!.manifest.community, undefined)
})

test('a standalone community skin cannot hide a character source or change its licence', () => {
  const e = engine()
  const first = e.designs.apply(e.designs.preview(communityZip()).token, allParts)
  e.people.use(first.record.cid!)
  const different = { ...community, licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' }
  const skin = e.designs.preview(communityZip({ name: '新皮肤', license: 'CC BY 4.0', community: different }))
  const second = e.designs.apply(skin.token, { ...allParts, character: false, wearSkin: true, intro: false, materials: false })
  e.designs.use(second.record.key)
  assert.equal(e.designs.list().active, second.record.key)
  assert.equal(e.designs.exportable().sources?.length, 2)
  assert.throws(() => e.designs.export({ ...adapted, parts: new Set(['character', 'skin']) }), /分开导出/)
  const own = e.designs.export({ ...adapted, parts: new Set(['character']) })
  assert.equal(planDesign(readZip(own.zip)).plan!.manifest.community?.licenseUrl, community.licenseUrl)
  const separate = e.designs.export({ ...adapted, license: 'CC BY 4.0', parts: new Set(['skin']) })
  assert.equal(planDesign(readZip(separate.zip)).plan!.manifest.community?.licenseUrl, different.licenseUrl)
})

test('new community designs carry their sources and custom pixel backgrounds survive a second export', () => {
  const e = engine()
  const first = e.designs.export({ ...adapted, community, parts: new Set(['character']) })
  assert.deepEqual(e.designs.preview(first.zip).manifest.community, community)
  assert.throws(() => e.designs.export({ ...adapted, parts: new Set(['character']), community: { ...community, credits: [] } }), /署名/)
  const pixels = makeZip([
    { name: 'design.json', data: bytes(JSON.stringify({ ...adapted, format: manifest.format, community, background: { pixel: 'waves.js', style: 'dots', opacity: 0.14 } })) },
    { name: 'pixels/waves.js', data: bytes(BUILTIN_PIXELS[0]!.code) },
  ])
  const { record } = e.designs.apply(e.designs.preview(pixels).token, { ...allParts, character: false, pixels: true, pixelBackground: true })
  e.designs.remove(record.key)
  assert.ok(e.designs.exportable().background)
  assert.throws(() => e.designs.export({ ...adapted, license: 'MIT', parts: new Set(['background']) }), /许可/)
  const result = e.designs.export({ ...adapted, parts: new Set(['background']) })
  const { plan, problems } = planDesign(readZip(result.zip))
  assert.deepEqual(problems, [])
  assert.deepEqual(plan!.manifest.background, { pixel: 'waves.js', style: 'dots', opacity: 0.14 })
  assert.deepEqual(plan!.manifest.community!.credits, community.credits)
  assert.equal(plan!.pixelFiles[0]?.code, BUILTIN_PIXELS[0]!.code)
})

test('installing two long-named community pixel backgrounds leaves both selectable', () => {
  const e = engine()
  const file = '海'.repeat(40) + '.js'
  const zip = makeZip([
    { name: 'design.json', data: bytes(JSON.stringify({ ...adapted, format: manifest.format, community, background: { pixel: file } })) },
    { name: 'pixels/' + file, data: bytes(BUILTIN_PIXELS[0]!.code) },
  ])
  const install = () => e.designs.apply(e.designs.preview(zip).token, { ...allParts, character: false, pixelBackground: true }).record.background!.id
  const a = install(), b = install()
  assert.notEqual(a, b)
  assert.ok(e.pixels.get(a) && e.pixels.get(b))
  assert.equal(e.pixels.worn()?.id, b)
  assert.equal(e.designs.exportable().sources?.filter(s => s.parts.includes('background')).length, 1)
})
