import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attachDesktop } from '../body/main/wallpaper-win.ts'

const display = { x: 0, y: 0, width: 3840, height: 2160 }
const windowHandle = 99n
type DesktopApi = Parameters<typeof attachDesktop>[0]

// [parent, class, handle], in Z order. Explorer can have unrelated WorkerWs.
function desktop(windows: [number, string, number][]) {
  const styles = new Map([[-16, 0x80000000], [-20, 0x08000000]])
  const positions: Parameters<DesktopApi['SetWindowPos']>[] = []
  let parent: number | bigint = 0
  const api: DesktopApi = {
    FindWindowExW(owner, after, cls) {
      const start = after ? windows.findIndex(([, , id]) => id === after) + 1 : 0
      return windows.slice(start).find(([p, name]) => owner === p && name === cls)?.[2] ?? 0
    },
    SendMessageTimeoutW: () => 1,
    GetWindowLongW: (_, index) => styles.get(index) ?? 0,
    SetWindowLongW(hwnd, index, value) {
      assert.equal(hwnd, windowHandle)
      styles.set(index, value)
      return 1
    },
    SetLayeredWindowAttributes: () => 1,
    ScreenToClient(_, point) {
      // A second display to the left of the main one.
      point[0] = 1920
      return 1
    },
    SetParent(_, target) {
      assert.equal(styles.get(-16), 0x40000000, 'WS_CHILD replaces WS_POPUP before parenting')
      parent = target
      return 0 // a top-level window had no previous parent
    },
    GetAncestor: () => parent,
    SetWindowPos(...args) {
      positions.push(args)
      return 1
    },
  }
  const show = () => {
    assert.ok(parent)
    assert.equal(positions.at(-1)?.[6], 0x10 | 0x20, 'in position before Electron shows the window')
  }
  return { api, styles, positions, show, parent: () => parent }
}

test('Windows 11 raised desktop shows only under the icons, without activation, even after toggling again', () => {
  const shell = desktop([[0, 'Progman', 1], [1, 'SHELLDLL_DefView', 2], [1, 'WorkerW', 3]])
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(attachDesktop(shell.api, windowHandle, display, shell.show), { ok: true, layout: 'progman' })
    assert.equal(shell.parent(), 1)
    assert.equal(shell.styles.get(-20), 0x08080020, 'keep no-activate, add layered and click-through')
    assert.deepEqual(shell.positions[2 * i], [windowHandle, 2, 1920, 0, 3840, 2160, 0x10 | 0x20])
    assert.deepEqual(shell.positions[2 * i + 1], [windowHandle, 2, 1920, 0, 3840, 2160, 0x10])
  }
})

test('classic desktop uses the WorkerW behind the icon host, never the first unrelated WorkerW', () => {
  for (const host of [1, 3]) {
    const shell = desktop([[0, 'WorkerW', 2], [0, 'Progman', 1], [0, 'WorkerW', 3], [host, 'SHELLDLL_DefView', 5], [0, 'WorkerW', 4]])
    assert.deepEqual(attachDesktop(shell.api, windowHandle, display, shell.show), { ok: true, layout: 'workerw' })
    assert.equal(shell.parent(), host === 1 ? 3 : 4)
    assert.equal(shell.positions[0]?.[1], 0)
  }
})

test('an absent desktop, a missing icon host or a failed attachment never shows a top-level window', () => {
  const raised = () => desktop([[0, 'Progman', 1], [1, 'SHELLDLL_DefView', 2], [1, 'WorkerW', 3]])
  const refused = raised()
  refused.api.SetParent = () => 0
  const style = raised()
  style.api.SetWindowLongW = () => 0
  const noLayer = raised()
  noLayer.api.SetLayeredWindowAttributes = () => 0
  for (const shell of [desktop([]), desktop([[0, 'Progman', 1], [0, 'WorkerW', 3]]), refused, style, noLayer]) {
    assert.equal(attachDesktop(shell.api, windowHandle, display, () => assert.fail('shown before attachment')).ok, false)
    assert.deepEqual(shell.positions, [])
  }
  const misplaced = raised()
  misplaced.api.SetWindowPos = () => 0
  assert.deepEqual(attachDesktop(misplaced.api, windowHandle, display, () => assert.fail('shown before positioning')), { ok: false, reason: 'SetWindowPos failed' })
})

test('losing the desktop parent as Electron makes the window visible is reported as a failure', () => {
  const shell = desktop([[0, 'Progman', 1], [1, 'SHELLDLL_DefView', 2], [1, 'WorkerW', 3]])
  const result = attachDesktop(shell.api, windowHandle, display, () => {
    shell.show()
    shell.api.GetAncestor = () => 0
  })
  assert.equal(result.ok, false)
  assert.equal(shell.positions.length, 1)
})
