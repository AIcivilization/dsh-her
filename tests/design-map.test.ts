import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { addCustom, customScenes, filled, guideFor, MOMENTS, moveCustom, ROW_MOMENTS, toMap } from '../src/pack/design-map.ts'
import { dayOf, inDates, parseStage, resolveStage, scenesOn, STAGE_FORMAT, type Stage } from '../src/pack/stage.ts'
import { compileStage, quietAsHours } from '../src/dsh/stage-play.ts'
import { Library } from '../src/dsh/library.ts'
import { GUIDE } from '../src/core/material-guide.ts'

/** An 编排 from before the 设计图: 初始, a "她开口" scene, a 卧室 by time, a 摸头 only for the head. */
const old: Stage = {
  format: STAGE_FORMAT, name: '旧的', rows: ['avatar', 'desktop', 'pet'],
  scenes: [
    { id: 'first', name: '初始', cells: { avatar: { use: ['发呆'] }, desktop: { use: ['海面'] } } },
    { id: 'talk', name: '她开口', when: [{ on: 'her-speaking' }], cells: { avatar: { use: ['说话'] } } },
    { id: 'bed', name: '卧室', when: [{ on: 'hours', hours: '21-24' }], cells: { desktop: { use: ['pack:bedroom'] } } },
    { id: 'head', name: '摸头', when: [{ on: 'touched', part: 'head' }], cells: { avatar: { use: ['害羞'] } } },
    { id: 'quiet', name: '安静', when: [{ on: 'quiet-hours' }], cells: { avatar: { use: ['困'] } } },
  ],
}

test('an older 编排 becomes a 设计图: moments in their places, the rest scenes of your own, nothing lost', () => {
  const { stage, adopted } = toMap(old)
  assert.deepEqual(stage.scenes.map(s => s.id), ['base', 'm-night', 'm-away', 'bed', 'head', 'm-hello', 'm-thinking', 'm-listening', 'm-speaking', 'm-touched'])
  assert.deepEqual(adopted, [{ scene: '她开口', moment: 'm-speaking' }, { scene: '安静', moment: 'm-night' }])
  assert.equal(stage.scenes[0]!.name, '平时')
  assert.deepEqual(stage.scenes.find(s => s.id === 'm-speaking')!.cells.avatar!.use, ['说话'])
  assert.deepEqual(stage.scenes.find(s => s.id === 'm-night')!.cells.avatar!.use, ['困'])
  assert.deepEqual(customScenes(stage).map(s => s.name), ['卧室', '摸头'])
  assert.ok(stage.rows.includes('skin'))
  // Still a 编排 file, and what plays is the same.
  assert.ok(parseStage(JSON.parse(JSON.stringify(stage))).stage !== undefined)
  for (const now of [{ hour: 10 }, { hour: 22 }, { hour: 10, herSpeaking: true }, { hour: 10, touched: { part: 'head' as const, kind: 'tap' as const } }, { hour: 2, quiet: true }]) {
    const before = resolveStage(old, now), after = resolveStage(stage, now)
    for (const row of ['avatar', 'desktop']) assert.deepEqual(after[row]?.cell.use, before[row]?.cell.use, `${row} at ${JSON.stringify(now)}`)
  }
  // Made again, nothing moves.
  assert.deepEqual(toMap(stage).stage.scenes.map(s => s.id), stage.scenes.map(s => s.id))
  assert.deepEqual(toMap(stage).adopted, [])
})

test('which moment wins: a touch over her speaking over the time of day, and yours over 你不在 and 夜里', () => {
  const { stage } = toMap({ format: STAGE_FORMAT, name: 'x', rows: ['avatar'], scenes: [{ id: 'base', name: '平时', cells: {} }] })
  for (const s of stage.scenes) s.cells.avatar = { use: [s.id] }
  const id = addCustom(stage, '早上', [{ on: 'hours', hours: '7-10' }], 1)
  stage.scenes.find(s => s.id === id)!.cells.avatar = { use: ['早上'] }
  const top = (now: Parameters<typeof scenesOn>[1]) => scenesOn(stage, now)[0]!.id
  assert.equal(top({ hour: 8, quiet: true, user: 'idle', herSpeaking: true, touched: { part: 'body', kind: 'tap' } }), 'm-touched')
  assert.equal(top({ hour: 8, herSpeaking: true, youSpeaking: true, thinking: true }), 'm-speaking')
  assert.equal(top({ hour: 8, thinking: true, back: true }), 'm-thinking')
  assert.equal(top({ hour: 8, quiet: true, user: 'idle' }), id)
  assert.equal(top({ hour: 2, quiet: true, user: 'idle' }), 'm-away')
  assert.equal(top({ hour: 2, quiet: true }), 'm-night')
  assert.equal(top({ hour: 12 }), 'base')
  // Yours keep their order among themselves.
  const other = addCustom(stage, '周末', [{ on: 'days', days: [0, 6] }], 2)
  assert.deepEqual(customScenes(stage).map(s => s.id), [id, other])
  moveCustom(stage, other, 0)
  assert.deepEqual(customScenes(stage).map(s => s.id), [other, id])
  assert.equal(stage.scenes.findIndex(s => s.id === 'm-hello'), stage.scenes.findIndex(s => s.id === id) + 1)
})

test('星期 and 日期: checked when read, held when it is that day, over the new year too', () => {
  assert.equal(parseStage({ format: STAGE_FORMAT, rows: [], scenes: [{ id: 'b', cells: {} }, { id: 'w', when: [{ on: 'days', days: [7] }], cells: {} }] }).problems.some(p => p.includes('星期')), true)
  assert.equal(parseStage({ format: STAGE_FORMAT, rows: [], scenes: [{ id: 'b', cells: {} }, { id: 'd', when: [{ on: 'dates', from: '13-01', to: '01-02' }], cells: {} }] }).problems.some(p => p.includes('日期')), true)
  assert.equal(inDates('12-28', '01-05', '01-02'), true)
  assert.equal(inDates('12-28', '01-05', '06-01'), false)
  assert.equal(inDates('05-01', '05-05', '05-05'), true)
  assert.deepEqual(dayOf(new Date(2026, 0, 3)), { day: 6, date: '01-03' })
  const stage: Stage = { format: STAGE_FORMAT, name: 'x', rows: ['avatar'], scenes: [
    { id: 'base', name: '平时', cells: { avatar: { use: ['a'] } } },
    { id: 'wk', name: '周末', when: [{ on: 'days', days: [0, 6] }], cells: { avatar: { use: ['周末'] } } },
    { id: 'ny', name: '过年', when: [{ on: 'dates', from: '12-31', to: '01-02' }], cells: { avatar: { use: ['过年'] } } },
  ] }
  assert.equal(resolveStage(stage, { hour: 9, ...dayOf(new Date(2026, 0, 3)) }).avatar?.scene.id, 'wk')
  assert.equal(resolveStage(stage, { hour: 9, ...dayOf(new Date(2026, 0, 1)) }).avatar?.scene.id, 'ny')
  assert.equal(resolveStage(stage, { hour: 9, ...dayOf(new Date(2026, 0, 7)) }).avatar?.scene.id, 'base')
})

test('for the desktop, 星期 and 日期 are settled for the day and 夜里 is the quiet hours', () => {
  const h = mkdtempSync(join(tmpdir(), 'her-map-'))
  for (const [row, file] of [['desktop', '海面.mp4'], ['desktop', '星空.mp4'], ['desktop', '周末.mp4']] as const) {
    mkdirSync(join(h, 'library', row), { recursive: true })
    writeFileSync(join(h, 'library', row, file), 'x')
  }
  const { stage } = toMap({ format: STAGE_FORMAT, name: 'x', rows: ['desktop'], scenes: [{ id: 'base', name: '平时', cells: { desktop: { use: ['海面'] } } }] })
  stage.scenes.find(s => s.id === 'm-night')!.cells.desktop = { use: ['星空'] }
  const weekend = addCustom(stage, '周末', [{ on: 'all', of: [{ on: 'days', days: [0, 6] }, { on: 'hours', hours: '14-18' }] }], 5)
  stage.scenes.find(s => s.id === weekend)!.cells.desktop = { use: ['周末'] }
  const packs = join(h, 'packs')
  const quiet = quietAsHours(23 * 60 + 30, 8 * 60 + 30)
  assert.equal(quiet, '23-9')
  const saturday = compileStage(stage, h, packs, new Library(h), [], { ...dayOf(new Date(2026, 0, 3)), quiet }).look!
  assert.deepEqual(saturday.scenes.map(s => [s.id, s.when]), [['base', undefined], ['m-night', { hours: '23-9' }], [weekend, { hours: '14-18' }]])
  const monday = compileStage(stage, h, packs, new Library(h), [], { ...dayOf(new Date(2026, 0, 5)), quiet }).look!
  assert.deepEqual(monday.scenes.map(s => s.id), ['base', 'm-night'])
})

test('every cell tells how to make its material; what is filled is counted', () => {
  const ids = new Set(GUIDE.map(g => g.id))
  for (const row of ['avatar', 'pet', 'desktop'] as const) for (const m of ROW_MOMENTS[row]) for (const id of guideFor(row, m)) assert.ok(ids.has(id), `${row} ${m} ${id}`)
  assert.deepEqual(guideFor('avatar', 'm-speaking'), ['avatar-speak'])
  assert.deepEqual(guideFor('desktop', 's123'), ['desktop-play'])
  assert.equal(MOMENTS.length, 8)
  const { stage } = toMap(old)
  assert.deepEqual(filled(stage, { intro: true, background: false }), { done: 5, of: 17 })
})
