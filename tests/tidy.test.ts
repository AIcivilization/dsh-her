import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toMap } from '../src/pack/design-map.ts'
import { guessMoment, tidyItems } from '../src/pack/tidy.ts'
import { STAGE_FORMAT, type Stage } from '../src/pack/stage.ts'

const m = (id: string, name: string, ...files: string[]) => ({ id, name, files: files.length > 0 ? files : [`${name}.mp4`] })

/** 孙小美's, as it is (docs/设计图与整体整理.md §7.4). */
const hers: Stage = {
  format: STAGE_FORMAT, name: '真人御姐', rows: ['avatar', 'desktop', 'pet'],
  scenes: [
    { id: 'base', name: '初始', cells: {
      avatar: { use: ['犯困揉眼打瞌睡-无缝循环版-透明', '摸头反应-眯眼缩脖脸红微笑-无缝循环版-透明'] },
      desktop: { use: ['sit_idle_01', '海滩瑜伽'] },
      pet: { use: ['绿幕后空翻-透明', '绿幕伸懒腰-透明'] },
    } },
    { id: 'office', name: '总裁办公室', when: [{ on: 'hours', hours: '9-12' }], cells: { pet: { use: ['绿幕人像自然呼吸-静音版-透明2'] } } },
  ],
}
const library = {
  avatar: [m('a1', '犯困揉眼打瞌睡-无缝循环版', '犯困揉眼打瞌睡-无缝循环版.mp4', '犯困揉眼打瞌睡-无缝循环版-透明.webm'), m('a2', '摸头反应-眯眼缩脖脸红微笑-无缝循环版', '摸头反应-眯眼缩脖脸红微笑-无缝循环版.mp4', '摸头反应-眯眼缩脖脸红微笑-无缝循环版-透明.webm'), m('a3', '半身白桌扶手-1024', '半身白桌扶手-1024-透明.png')],
  desktop: [m('d1', 'sit_idle_01'), m('d2', '海滩瑜伽')],
  pet: [m('p1', '绿幕后空翻', '绿幕后空翻.mp4', '绿幕后空翻-透明.webm'), m('p2', '绿幕伸懒腰', '绿幕伸懒腰.mp4', '绿幕伸懒腰-透明.webm'), m('p3', '绿幕人像自然呼吸-静音版', '绿幕人像自然呼吸-静音版.mp4', '绿幕人像自然呼吸-静音版-透明.webm')],
}

test('names say moments: 瞌睡 is 夜里, 摸头 is 被摸, 呼吸 is 平时, and some say nothing', () => {
  assert.equal(guessMoment('犯困揉眼打瞌睡'), 'm-night')
  assert.equal(guessMoment('摸头反应-眯眼缩脖脸红微笑'), 'm-touched')
  assert.equal(guessMoment('头像-说话'), 'm-speaking')
  assert.equal(guessMoment('绿幕人像自然呼吸'), 'base')
  assert.equal(guessMoment('半身白桌扶手-1024'), undefined)
  assert.equal(guessMoment('wave hello'), 'm-hello')
})

test('孙小美: two to move out of 平时, one lost name with a close one, two not placed', () => {
  const { stage } = toMap(hers)
  const items = tidyItems(stage, library)
  // 半身白桌扶手 says nothing, so 平时; 自然呼吸 is only behind the lost name, and 呼吸 is 平时 (§7.4).
  assert.deepEqual(items.map(i => i.suggest), ['挪到"夜里"', '挪到"被摸"', '放进"平时"', '换成「绿幕人像自然呼吸-静音版」', '放进"平时"'])
  const lost = items.find(i => i.key.startsWith('lost:'))!
  assert.deepEqual(lost.action, { row: 'pet', remove: [['office', '绿幕人像自然呼吸-静音版-透明2']], add: [['office', '绿幕人像自然呼吸-静音版']] })
  const sleepy = items.find(i => i.suggest === '挪到"夜里"')!
  assert.deepEqual(sleepy.action, { row: 'avatar', remove: [['base', '犯困揉眼打瞌睡-无缝循环版-透明']], add: [['m-night', '犯困揉眼打瞌睡-无缝循环版']] })
  // What was answered is not asked again.
  stage.tidyIgnored = items.map(i => i.key)
  assert.deepEqual(tidyItems(stage, library), [])
})

test('a 桌宠 is not asked to move into a moment the desktop app cannot follow', () => {
  const { stage } = toMap({ format: STAGE_FORMAT, name: 'x', rows: ['pet'], scenes: [{ id: 'base', name: '平时', cells: { pet: { use: ['挥手'] } } }] })
  assert.deepEqual(tidyItems(stage, { pet: [m('p', '挥手')] }), [])
  // Not used anywhere and named for 夜里: offered there.
  const items = tidyItems(stage, { pet: [m('p', '挥手'), m('q', '睡着了')] })
  assert.deepEqual(items.map(i => i.suggest), ['放进"夜里"'])
})
