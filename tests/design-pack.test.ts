import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { freeName, parseDesignManifest, planDesign, versionAtLeast } from '../src/core/design-pack.ts'
import { designPrompts, MAX_PROMPT_CHARS, promptsForMaterial, readmePrompts } from '../src/core/design-prompts.ts'
import { makeZip, readZip } from '../src/core/zip.ts'
import { loadCharacter, saveCharacter, type Character } from '../src/core/character.ts'
import { Characters } from '../src/dsh/characters.ts'
import { DesignPacks } from '../src/dsh/design-packs.ts'
import { checkedZip, StarterDesigns } from '../src/dsh/starter-designs.ts'
import { STARTER_AUTHOR, STARTER_LICENSE, STARTERS, sameDesign, type Starter } from '../src/core/starter-designs.ts'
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

function starterZip(item: Starter) {
  const data = { ...manifest, id: item.id, author: STARTER_AUTHOR, license: STARTER_LICENSE, version: item.version,
    character: { ...manifest.character, name: item.name } }
  return makeZip([
    ...readZip(pack()).map(f => f.name.endsWith('design.json') ? { ...f, data: bytes(JSON.stringify(data)) } : f),
    { name: 'sakura-sugar/library/pet/待机.webm', data: bytes('pet') },
  ])
}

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

test('one or both starters install once in the chosen order, preserving the first on failure and retry', async () => {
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
