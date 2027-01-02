import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bodyExecutable, bodyRunning, connectionState, findDevBody, launchBody } from '../src/dsh/body-launcher.ts'

test('a body is running only when body.json names a live process', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-her-body-'))
  assert.equal(bodyRunning(home), false)
  writeFileSync(join(home, 'body.json'), JSON.stringify({ pid: process.pid }))
  assert.equal(bodyRunning(home), true)
  for (const pid of [0, -1, 0.5, '1234']) {
    writeFileSync(join(home, 'body.json'), JSON.stringify({ pid }))
    assert.equal(bodyRunning(home), false)
  }
  // A pid reused since a Windows restart is not evidence that the app is running.
  writeFileSync(join(home, 'body.json'), JSON.stringify({ pid: process.pid, startedAt: new Date(0).toISOString() }))
  assert.equal(bodyRunning(home), false)
  // Far above any real pid range: no such process.
  writeFileSync(join(home, 'body.json'), JSON.stringify({ pid: 2 ** 30 }))
  assert.equal(bodyRunning(home), false)
  writeFileSync(join(home, 'body.json'), 'not json')
  assert.equal(bodyRunning(home), false)
})

test('a restart only targets the expected body or a previous installed version in this home', () => {
  const home = join(tmpdir(), '她')
  const plan = { binary: join(home, 'dev', 'electron.exe'), cwd: home, args: [] }
  assert.ok(bodyExecutable(home, plan.binary, plan))
  assert.ok(bodyExecutable(home, join(home, 'body', '0.8.7', 'dsh-her', 'dsh-her.exe'), plan))
  assert.ok(bodyExecutable(home, join(home, 'body', '0.8.6', 'dsh-her.app', 'Contents', 'MacOS', 'Electron'), plan))
  for (const file of ['', process.execPath, join(home, 'dsh-her', 'dsh-her.exe'), join(home, 'body', '0.8.7', 'other.exe')]) {
    assert.equal(bodyExecutable(home, file, plan), false)
  }
})

test('a failed spawn reports the error instead of leaving a permanent connecting state', async () => {
  const home = mkdtempSync(join(tmpdir(), 'her-start-'))
  const err = await new Promise<NodeJS.ErrnoException>(resolve => {
    launchBody({ binary: join(home, 'missing'), cwd: home, args: [] }, { home, url: '', token: '', pack: '' }, resolve)
  })
  assert.equal(err.code, 'ENOENT')
})

test('the connection deadline includes legacy markers, a failed launch and reported issues', () => {
  const old = { pid: 123 }
  assert.deepEqual(connectionState(old, 9999, false), { running: true })
  assert.deepEqual(connectionState(old, 10_000, false), { running: true, connectionIssue: 'timeout' })
  assert.deepEqual(connectionState(undefined, 8000, true), { running: true })
  assert.deepEqual(connectionState(undefined, 10_000, true), { running: false, connectionIssue: 'launch' })
  assert.deepEqual(connectionState(undefined, 10_000, false), { running: false })
  assert.equal(connectionState({ ...old, issue: 'token' }, 200, true).connectionIssue, 'token')
  assert.equal(connectionState({ ...old, issue: 'discovery' }, 12000, true).connectionIssue, 'discovery')
  assert.equal(connectionState({ ...old, issue: 'unknown field' }, 12000, true).connectionIssue, 'timeout')
  assert.equal(connectionState(old, 0, false, 'server').connectionIssue, 'server')
})

test('an unbuilt body is reported as missing, not launched', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-her-pkg-'))
  const plan = findDevBody(root)
  assert.ok('missing' in plan)
  assert.match(plan.missing, /npm run build/)
})
