import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { introFileOf, materialsDir, materialsLibrary, moveLibrary, moveState, undoMove, copyMaterials } from '../src/dsh/materials-move.ts'

/** A home as before: one 素材库 for all, two characters, each with her 编排. */
function before() {
  const home = mkdtempSync(join(tmpdir(), 'her-move-'))
  const put = (row: string, file: string, data = file) => {
    mkdirSync(join(home, 'library', row), { recursive: true })
    writeFileSync(join(home, 'library', row, file), data)
  }
  put('avatar', '犯困.mp4'); put('avatar', '犯困-透明.webm'); put('avatar', '摸头.mp4'); put('avatar', '没人用.png')
  put('pet', '伸懒腰.mp4'); put('pet', '伸懒腰-透明.webm')
  put('desktop', '海滩.mp4')
  put('intro', '出场.mp4'); put('intro', '旧开机.mp4')
  put('sheet', '三视图.png'); put('sheet', '她的三视图.png')
  mkdirSync(join(home, 'library', '.removed', 'avatar'), { recursive: true })
  const stage = (cells: Record<string, string[]>) => JSON.stringify({ format: 'dsh-her-stage@1', name: 'x', rows: ['avatar', 'desktop', 'pet'], scenes: [{ id: 'base', name: '初始', cells: Object.fromEntries(Object.entries(cells).map(([r, use]) => [r, { use }])) }] })
  // The first character's 编排 is still the shared one (from before there were several).
  mkdirSync(join(home, 'stages'), { recursive: true })
  writeFileSync(join(home, 'stages', 'stage.json'), stage({ avatar: ['犯困-透明', '摸头'], pet: ['伸懒腰-透明'], desktop: ['pack:p1'] }))
  mkdirSync(join(home, 'characters', 'sample'), { recursive: true })
  writeFileSync(join(home, 'characters', 'sample', 'character.json'), JSON.stringify({ name: '孙小美', sheet: '三视图' }))
  mkdirSync(join(home, 'characters', 'c2', 'stages'), { recursive: true })
  writeFileSync(join(home, 'characters', 'c2', 'character.json'), JSON.stringify({ name: '阿鲸', sheet: '她的三视图' }))
  writeFileSync(join(home, 'characters', 'c2', 'stages', 'stage.json'), stage({ avatar: ['摸头'], desktop: ['海滩'] }))
  writeFileSync(join(home, 'intro.json'), JSON.stringify({ on: true, source: '出场', when: 'every' }))
  return home
}
const who = { cids: ['sample', 'c2'], active: 'sample', first: 'sample' }
const names = (home: string, cid: string, row: string) => {
  const dir = join(materialsDir(home, cid), row)
  return existsSync(dir) ? readdirSync(dir).sort() : []
}

test('the shared 素材库 is handed out: to whoever uses it, the rest to the character of now', () => {
  const home = before()
  const report = moveLibrary(home, who, false, 1000)!
  assert.deepEqual(names(home, 'sample', 'avatar'), ['摸头.mp4', '没人用.png', '犯困-透明.webm', '犯困.mp4'])
  assert.deepEqual(names(home, 'c2', 'avatar'), ['摸头.mp4'], 'only what her 编排 uses')
  assert.deepEqual(names(home, 'c2', 'desktop'), ['海滩.mp4'])
  assert.deepEqual(names(home, 'sample', 'desktop'), [], 'a pack is not a material')
  assert.deepEqual(names(home, 'sample', 'pet'), ['伸懒腰-透明.webm', '伸懒腰.mp4'], 'the original goes with its transparent version')
  // Each her own 三视图; the opening clip in use goes to everyone, the unused one to the character of now.
  assert.deepEqual(names(home, 'sample', 'sheet'), ['三视图.png'])
  assert.deepEqual(names(home, 'c2', 'sheet'), ['她的三视图.png'])
  assert.deepEqual(names(home, 'sample', 'intro'), ['出场.mp4', '旧开机.mp4'])
  assert.deepEqual(names(home, 'c2', 'intro'), ['出场.mp4'])
  // Two characters, one file: a link, no room taken twice.
  const a = statSync(join(materialsDir(home, 'sample'), 'avatar', '摸头.mp4')), b = statSync(join(materialsDir(home, 'c2'), 'avatar', '摸头.mp4'))
  assert.equal(a.ino, b.ino)
  assert.equal(report.shared, 2)
  // The shared library is empty of materials; what was put aside stays.
  assert.deepEqual(readdirSync(join(home, 'library', 'avatar')), [])
  assert.ok(existsSync(join(home, 'library', '.removed', 'avatar')))
  // Each has her opening clip settings; what was there is written down.
  for (const cid of who.cids) assert.equal(JSON.parse(readFileSync(join(home, 'characters', cid, 'intro.json'), 'utf8')).source, '出场')
  assert.equal(introFileOf(home, 'c2'), join(home, 'characters', 'c2', 'intro.json'))
  assert.equal(moveState(home)?.state, 'moved')
  const moved = JSON.parse(readFileSync(join(report.backup!, 'moved.json'), 'utf8')) as { materials: Array<{ row: string; name: string; to: string[] }> }
  assert.deepEqual(moved.materials.find(m => m.name === '摸头')?.to, ['sample', 'c2'])
  assert.ok(existsSync(join(report.backup!, 'stages', 'stage.json')))
  assert.ok(existsSync(join(report.backup!, 'characters', 'c2', 'stages', 'stage.json')))
  // Her library is her folder; once is enough.
  assert.deepEqual(materialsLibrary(home, 'c2').list('avatar').map(m => m.name), ['摸头'])
  assert.equal(moveLibrary(home, who), undefined)
})

test('回到整理前 puts every file back, those added since too, and asks before moving again', () => {
  const home = before()
  moveLibrary(home, who, false, 1000)
  // Since then: a new one for c2, and a different file of a name sample has too.
  writeFileSync(join(materialsDir(home, 'c2'), 'avatar', '新的.png'), 'new')
  writeFileSync(join(materialsDir(home, 'c2'), 'desktop', '海滩.mp4'), 'c2 changed it')
  mkdirSync(join(materialsDir(home, 'sample'), 'desktop'), { recursive: true })
  writeFileSync(join(materialsDir(home, 'sample'), 'desktop', '海滩.mp4'), 'sample has her own')
  const back = undoMove(home, { cids: who.cids, active: 'sample', names: { sample: '孙小美', c2: '阿鲸' } })
  assert.ok(back > 0)
  const avatar = readdirSync(join(home, 'library', 'avatar')).sort()
  assert.deepEqual(avatar, ['摸头.mp4', '新的.png', '没人用.png', '犯困-透明.webm', '犯困.mp4'], 'one 摸头, the link was the same file')
  assert.deepEqual(readdirSync(join(home, 'library', 'desktop')).sort(), ['海滩.mp4', '海滩（阿鲸）.mp4'])
  assert.ok(!existsSync(materialsDir(home, 'sample')) && !existsSync(materialsDir(home, 'c2')))
  assert.equal(moveState(home)?.state, 'reverted')
  // Taken back: everyone uses the shared one again, and it is not moved again unless asked.
  assert.equal(materialsLibrary(home, 'c2').root, join(home, 'library'))
  assert.equal(introFileOf(home, 'c2'), join(home, 'intro.json'))
  assert.equal(moveLibrary(home, who), undefined)
  assert.ok(moveLibrary(home, who, true) !== undefined)
  assert.equal(moveState(home)?.state, 'moved')
  assert.throws(() => undoMove(mkdtempSync(join(tmpdir(), 'her-move-')), { cids: [], active: 'x', names: {} }), /不用回去/)
})

test('a home with nothing to move is marked done; a copied character has her materials too', () => {
  const home = mkdtempSync(join(tmpdir(), 'her-move-'))
  assert.deepEqual(moveLibrary(home, { cids: ['sample'], active: 'sample', first: 'sample' }), { moved: {}, shared: 0 })
  assert.equal(moveState(home)?.state, 'moved')
  mkdirSync(join(materialsDir(home, 'sample'), 'pet'), { recursive: true })
  writeFileSync(join(materialsDir(home, 'sample'), 'pet', '游.mp4'), 'x')
  writeFileSync(join(home, 'characters', 'sample', 'intro.json'), '{"on":true}')
  copyMaterials(home, 'sample', 'c3')
  assert.deepEqual(names(home, 'c3', 'pet'), ['游.mp4'])
  assert.equal(statSync(join(materialsDir(home, 'c3'), 'pet', '游.mp4')).ino, statSync(join(materialsDir(home, 'sample'), 'pet', '游.mp4')).ino)
  assert.ok(existsSync(join(home, 'characters', 'c3', 'intro.json')))
})
