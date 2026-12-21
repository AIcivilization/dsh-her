/**
 * Windows wallpaper layer. Only show the hidden Electron window after Explorer
 * has taken it as a child, behind the desktop icons. Never change the user's
 * system wallpaper or the styles of Explorer's own windows.
 */

import { createRequire } from 'node:module'

const SPAWN_WORKERW = 0x052c
const GWL_STYLE = -16
const GWL_EXSTYLE = -20
const WS_POPUP = 0x80000000
const WS_CHILD = 0x40000000
const WS_EX_LAYERED = 0x80000
const WS_EX_TRANSPARENT = 0x20
const LWA_ALPHA = 2
const GA_PARENT = 1
const SWP_NOACTIVATE = 0x0010
const SWP_FRAMECHANGED = 0x0020

type Hwnd = number | bigint
type Bounds = { x: number; y: number; width: number; height: number }
export type AttachResult = { ok: true; layout: 'workerw' | 'progman' } | { ok: false; reason: string }

interface User32 {
  FindWindowExW(parent: Hwnd, after: Hwnd, cls: string, name: null): Hwnd
  SendMessageTimeoutW(hwnd: Hwnd, msg: number, wp: number, lp: number, flags: number, timeout: number, result: null): Hwnd
  GetWindowLongW(hwnd: Hwnd, index: number): number
  SetWindowLongW(hwnd: Hwnd, index: number, value: number): number
  SetLayeredWindowAttributes(hwnd: Hwnd, key: number, alpha: number, flags: number): number
  SetParent(hwnd: Hwnd, parent: Hwnd): Hwnd
  GetAncestor(hwnd: Hwnd, flags: number): Hwnd
  ScreenToClient(hwnd: Hwnd, point: Int32Array): number
  SetWindowPos(hwnd: Hwnd, after: Hwnd, x: number, y: number, width: number, height: number, flags: number): number
}

let user32: User32 | undefined
function loadUser32(): User32 {
  const koffi = createRequire(__filename)('koffi') as typeof import('koffi')
  const lib = koffi.load('user32.dll')
  return {
    FindWindowExW: lib.func('intptr __stdcall FindWindowExW(intptr parent, intptr after, str16 cls, str16 name)'),
    SendMessageTimeoutW: lib.func('intptr __stdcall SendMessageTimeoutW(intptr hwnd, uint32 msg, uintptr wp, intptr lp, uint32 flags, uint32 timeout, uintptr *result)'),
    GetWindowLongW: lib.func('int32 __stdcall GetWindowLongW(intptr hwnd, int index)'),
    SetWindowLongW: lib.func('int32 __stdcall SetWindowLongW(intptr hwnd, int index, int32 value)'),
    SetLayeredWindowAttributes: lib.func('int __stdcall SetLayeredWindowAttributes(intptr hwnd, uint32 key, uint8 alpha, uint32 flags)'),
    SetParent: lib.func('intptr __stdcall SetParent(intptr child, intptr parent)'),
    GetAncestor: lib.func('intptr __stdcall GetAncestor(intptr hwnd, uint32 flags)'),
    ScreenToClient: lib.func('int __stdcall ScreenToClient(intptr hwnd, void *point)'),
    SetWindowPos: lib.func('int __stdcall SetWindowPos(intptr hwnd, intptr after, int x, int y, int cx, int cy, uint32 flags)'),
  }
}

/** Physical screen pixels, converted to the parent's coordinates for multi-monitor desktops. */
export function attachDesktop(api: User32, hwnd: Hwnd, bounds: Bounds, showInactive: () => void): AttachResult {
  const find = (parent: Hwnd, cls: string, after: Hwnd = 0) => api.FindWindowExW(parent, after, cls, null)
  const progman = find(0, 'Progman')
  if (!progman) return { ok: false, reason: 'Progman not found' }
  api.SendMessageTimeoutW(progman, SPAWN_WORKERW, 0xd, 1, 0, 1000, null)

  // On Windows 11 24H2+ the wallpaper sits between two children of Progman.
  const icons = find(progman, 'SHELLDLL_DefView')
  const raised = !!icons && !!find(progman, 'WorkerW')
  let parent = progman
  if (!raised) {
    // Older desktops have a top-level WorkerW just behind the icon host.
    // Walking WorkerWs avoids registering a named Koffi callback on every toggle.
    let host = icons ? progman : find(0, 'WorkerW')
    while (host && host !== progman && !find(host, 'SHELLDLL_DefView')) host = find(0, 'WorkerW', host)
    parent = host && find(0, 'WorkerW', host)
    if (!parent) return { ok: false, reason: 'Desktop WorkerW not found' }
  }

  const point = new Int32Array([bounds.x, bounds.y])
  if (!api.ScreenToClient(parent, point)) return { ok: false, reason: 'ScreenToClient failed' }

  // SetParent does not change WS_POPUP/WS_CHILD. Its return value can be NULL
  // even on success (no previous parent), so verify the actual parent instead.
  const style = api.GetWindowLongW(hwnd, GWL_STYLE)
  api.SetWindowLongW(hwnd, GWL_STYLE, (style & ~WS_POPUP) | WS_CHILD)
  if ((api.GetWindowLongW(hwnd, GWL_STYLE) & (WS_CHILD | WS_POPUP)) !== WS_CHILD) {
    return { ok: false, reason: 'Could not set child window style' }
  }
  // The raised desktop requires a layered child. Electron's click-through
  // also uses WS_EX_LAYERED on older versions, so set its opacity in both.
  const ex = api.GetWindowLongW(hwnd, GWL_EXSTYLE)
  api.SetWindowLongW(hwnd, GWL_EXSTYLE, ex | WS_EX_LAYERED | WS_EX_TRANSPARENT)
  if (!api.SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA)) return { ok: false, reason: 'Layered wallpaper unavailable' }
  api.SetParent(hwnd, parent)
  if (api.GetAncestor(hwnd, GA_PARENT) !== parent) return { ok: false, reason: 'Explorer did not accept the wallpaper window' }

  // Let Electron show its compositor only once the hidden child is in place.
  // Showing a window can reorder it, so reassert its position under the icons.
  const position = (flags = 0) => api.SetWindowPos(hwnd, raised ? icons : 0, point[0]!, point[1]!, bounds.width, bounds.height, SWP_NOACTIVATE | flags)
  if (!position(SWP_FRAMECHANGED)) return { ok: false, reason: 'SetWindowPos failed' }
  showInactive()
  if (api.GetAncestor(hwnd, GA_PARENT) !== parent || !position()) {
    return { ok: false, reason: 'Wallpaper lost its desktop position' }
  }
  return { ok: true, layout: raised ? 'progman' : 'workerw' }
}

export function attachToWallpaper(handle: Buffer, bounds: Bounds, showInactive: () => void): AttachResult {
  if (process.platform !== 'win32') return { ok: false, reason: 'not Windows' }
  try {
    const hwnd = handle.byteLength >= 8 ? handle.readBigUInt64LE(0) : handle.readUInt32LE(0)
    return attachDesktop(user32 ??= loadUser32(), hwnd, bounds, showInactive)
  } catch (error) {
    return { ok: false, reason: (error as Error).message }
  }
}
