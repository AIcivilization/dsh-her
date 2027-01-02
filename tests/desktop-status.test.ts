import { test } from 'node:test'
import assert from 'node:assert/strict'
import { desktopStatus, wallpaperStatus } from '../src/client/desktop-status.ts'

const body: Parameters<typeof desktopStatus>[0] = {
  running: true, connected: false, canStart: true, desktopExists: true, packs: [],
  install: { state: 'idle', dev: false, installed: '0.8.7' },
  web: { connected: true, canBackground: true, show: true, mode: 'on', place: 'background', scope: 'chat', veil: { dim: 0, blur: 0 } },
}

test('a web connection, installed version or a stale playback report cannot turn the desktop green', () => {
  assert.equal(desktopStatus(body).tone, 'warn')
  const waiting = { ...body, mode: 'wallpaper', wallpaperState: 'playing', connectionIssue: 'timeout' } as const
  assert.equal(wallpaperStatus(waiting).tone, 'bad')
  assert.equal(wallpaperStatus(waiting).action, 'restart')
  assert.equal(desktopStatus({ ...body, running: false }).action, 'start')
  assert.equal(desktopStatus({ ...body, connectionIssue: 'server' }).action, undefined)
})

test('wallpaper success needs playback, with separate actions for attachment, timeout, missing scenes and updates', () => {
  const desktop = { ...body, connected: true, mode: 'wallpaper' } as const
  assert.notEqual(wallpaperStatus(desktop).tone, 'ok')
  assert.equal(wallpaperStatus({ ...desktop, wallpaperState: 'loading' }).tone, 'warn')
  assert.equal(wallpaperStatus({ ...desktop, wallpaperState: 'missing' }).label, '缺少场景')
  assert.equal(wallpaperStatus({ ...desktop, wallpaperState: 'timeout' }).action, 'retry')
  assert.equal(wallpaperStatus({ ...desktop, wallpaperFailed: true }).action, 'retry')
  assert.equal(wallpaperStatus({ ...desktop, wallpaperState: 'playing' }).tone, 'ok')
  assert.equal(wallpaperStatus({ ...desktop, install: { ...body.install, restart: true } }).action, 'restart')
})
