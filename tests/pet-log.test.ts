import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { petLog } from '../src/standalone/pet-log.ts'

const lines = (file: string) => readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l) as Record<string, unknown>)

test('her log is printed and kept in <home>/logs/pet.jsonl, with the time', () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-log-'))
  const printed: string[] = []
  const log = petLog(home, { print: line => printed.push(line), now: () => Date.UTC(2026, 11, 1, 12) })
  log({ event: 'heard', chars: 3 })
  log({ at: 'given', event: 'say' })
  const kept = lines(join(home, 'logs', 'pet.jsonl'))
  assert.deepEqual(kept, [{ at: '2026-12-01T12:00:00.000Z', event: 'heard', chars: 3 }, { at: 'given', event: 'say' }])
  assert.equal(printed.length, 2)
})

test('past the limit the log becomes pet.old.jsonl and a new one starts', () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-log-'))
  const log = petLog(home, { limit: 200, print: () => {} })
  for (let i = 0; i < 10; i++) log({ at: 'x', event: 'sentence', i, text: '她说的一句话' })
  const now = lines(join(home, 'logs', 'pet.jsonl'))
  const old = lines(join(home, 'logs', 'pet.old.jsonl'))
  assert.equal(now.at(-1)?.i, 9)
  assert.ok(readFileSync(join(home, 'logs', 'pet.jsonl')).byteLength <= 200)
  assert.equal(old.at(-1)?.i, (now[0]!.i as number) - 1)
})

test('a log already too big at start is moved aside on the first write', () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-log-'))
  petLog(home, { print: () => {} })
  writeFileSync(join(home, 'logs', 'pet.jsonl'), `${'x'.repeat(300)}\n`)
  petLog(home, { limit: 200, print: () => {} })({ at: 'x', event: 'start' })
  assert.ok(existsSync(join(home, 'logs', 'pet.old.jsonl')))
  assert.deepEqual(lines(join(home, 'logs', 'pet.jsonl')), [{ at: 'x', event: 'start' }])
})

test('a log that cannot be written does not stop her', () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-log-'))
  // A file where the folder should be.
  writeFileSync(join(home, 'logs'), '')
  const printed: string[] = []
  petLog(home, { print: line => printed.push(line) })({ event: 'start' })
  assert.equal(printed.length, 1)
})
