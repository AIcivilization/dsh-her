import type { StateView } from './api.ts'

type Desktop = StateView['body']
export interface DesktopStatus {
  tone: 'ok' | 'warn' | 'bad' | 'off'
  label: string
  detail?: string
  action?: 'start' | 'restart' | 'retry'
}

const errors: Record<NonNullable<Desktop['connectionIssue']>, [string, string]> = {
  server: ['服务异常', 'dsh 的桌面连接服务未启动，请重启 dsh。'],
  launch: ['启动失败', '没有收到桌面程序的启动确认，请重新启动桌面程序。'],
  timeout: ['连接超时', '桌面程序已等待 10 秒，仍未连上 dsh。可以单独重启桌面程序。'],
  discovery: ['找不到 dsh', '桌面程序读不到 dsh 的连接信息。'],
  unreachable: ['连接失败', '桌面程序无法连接本机的 dsh，正在自动重试。'],
  disconnected: ['连接中断', '桌面程序与 dsh 的连接已断开，正在自动重试。'],
  token: ['认证失败', 'dsh 拒绝了本次连接。请重启桌面程序以重新获取连接信息。'],
  version: ['版本不兼容', '桌面程序与 dsh-her 的版本不兼容，请在「关于」检查更新。'],
}

/** Only the authenticated desktop connection counts here, even when the web page is active. */
export function desktopStatus(body: Desktop): DesktopStatus {
  if (body.connected) return { tone: 'ok', label: '已连上' }
  if (body.connectionIssue) {
    const [label, detail] = errors[body.connectionIssue]
    const retry = body.canStart && body.connectionIssue !== 'server'
    return { tone: 'bad', label, detail, ...(retry ? { action: body.running ? 'restart' : 'start' } : {}) }
  }
  if (body.running) return { tone: 'warn', label: '连接中', detail: '正在连接桌面程序，连上后会自动应用设置。' }
  if (body.canStart) return { tone: 'off', label: '未启动', detail: '桌面程序未启动。', action: 'start' }
  const state = body.install.state
  if (state === 'checking' || state === 'downloading' || state === 'installing') return { tone: 'warn', label: '安装中', detail: '正在准备桌面程序，装好后会自动启动。' }
  return { tone: state === 'failed' ? 'bad' : 'off', label: state === 'failed' ? '安装失败' : '未安装', detail: '请在「关于」安装桌面程序。' }
}

/** A saved selection, a connected process and a playing wallpaper are separate facts. */
export function wallpaperStatus(body: Desktop): DesktopStatus {
  if (!body.connected) return desktopStatus(body)
  if (body.install.restart) return { tone: 'warn', label: '待重启', detail: '新版已安装，重启桌面程序后生效。', action: 'restart' }
  if (body.wallpaperFailed) return { tone: 'bad', label: '挂载失败', detail: 'Windows 没能把壁纸放到桌面图标后面。', action: 'retry' }
  if (body.wallpaperState === 'timeout') return { tone: 'bad', label: '加载超时', detail: '15 秒内没有收到壁纸播放确认。', action: 'retry' }
  if (body.wallpaperState === 'loading') return { tone: 'warn', label: '加载中', detail: '桌面程序已连上，正在加载壁纸。' }
  if (body.mode === 'wallpaper' && body.wallpaperState === 'playing') return { tone: 'ok', label: '播放中' }
  if (body.wallpaperState === 'missing' || !body.web.canBackground || body.mode === 'overlay') {
    return { tone: 'warn', label: '缺少场景', detail: '当前形象缺少壁纸场景。请在「设计图 → 壁纸 → 平时」添加图片或视频。' }
  }
  // Older bodies only acknowledge the mode, not the first clip.
  return { tone: 'off', label: '未确认', detail: '桌面程序没有回报壁纸是否在播放，请在「关于」检查更新。' }
}
