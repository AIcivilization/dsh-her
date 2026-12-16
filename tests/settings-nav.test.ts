import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CREATION_TOOLS, GROUPS, sidebarSection } from '../src/client/settings-nav.ts'

test('制作形象 opens the workshop directly and owns the library and guide shortcuts', () => {
  const items = GROUPS.find(group => group.title === '她的样子')!.items
  const creator = items.filter(item => item.label === '制作形象')
  assert.equal(creator.length, 1)
  assert.equal(creator[0]!.id, 'workshop')
  assert.deepEqual(CREATION_TOOLS.map(tool => tool.id), ['workshop', 'library', 'guide'])
  for (const tool of CREATION_TOOLS) assert.equal(sidebarSection(tool.id), creator[0]!.id)
})

test('every tool has a single active sidebar item and advanced settings keep 设计图 active', () => {
  const items = GROUPS.flatMap(group => group.items)
  for (const item of items) assert.equal(sidebarSection(item.id), item.id)
  for (const detail of ['look', 'stage'] as const) assert.equal(sidebarSection(detail), 'map')
  for (const entry of [...items, ...CREATION_TOOLS, { id: 'look' as const }, { id: 'stage' as const }]) {
    assert.equal(items.filter(item => item.id === sidebarSection(entry.id)).length, 1)
  }
})
