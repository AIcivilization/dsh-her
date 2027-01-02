/**
 * Start the body app when no body is connected: the development body (the
 * repository's `body/` next to this package, built with `npm run build`
 * there) when there is one, else the installed app (body-install.ts).
 *
 * The Electron binary is found through `node_modules/electron/path.txt`, not
 * `require('electron')`: inside the DSH desktop app that require returns
 * Electron's API instead of the binary path. The body is detached so it
 * outlives DSH (she sleeps until DSH is back), and ELECTRON_RUN_AS_NODE is
 * removed or the body would start as plain Node.
 */

import { execFile, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { uptime } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

export interface LaunchPlan {
  binary: string
  args: string[]
  cwd: string
}

/** The development body next to this package, if it is built. */
export function findDevBody(packageRoot = fileURLToPath(new URL('../../', import.meta.url))): LaunchPlan | { missing: string } {
  const bodyDir = join(packageRoot, 'body')
  const pathFile = join(bodyDir, 'node_modules', 'electron', 'path.txt')
  if (!existsSync(join(bodyDir, 'dist', 'main.cjs'))) return { missing: `${bodyDir}/dist（在 body/ 里运行 npm run build）` }
  if (!existsSync(pathFile)) return { missing: `${pathFile}（在 body/ 里运行 npm install）` }
  const binary = join(bodyDir, 'node_modules', 'electron', 'dist', readFileSync(pathFile, 'utf8').trim())
  return { binary, args: [bodyDir], cwd: bodyDir }
}

export interface BodyProcess {
  pid: number
  startedAt?: string
  issue?: string
}

/** Windows can reuse the pid left by a shutdown. Never use a record from
 * before this boot, an invalid pid or a process we cannot signal. */
export function runningBody(home: string): BodyProcess | undefined {
  try {
    const record = JSON.parse(readFileSync(join(home, 'body.json'), 'utf8')) as BodyProcess
    if (!Number.isSafeInteger(record.pid) || record.pid <= 0) return undefined
    if (record.startedAt !== undefined && !(Date.parse(record.startedAt) >= Date.now() - uptime() * 1000 - 2000)) return undefined
    process.kill(record.pid, 0)
    return record
  } catch {
    return undefined
  }
}

export const bodyRunning = (home: string) => runningBody(home) !== undefined

const issues = ['discovery', 'unreachable', 'timeout', 'token', 'version', 'disconnected'] as const
export type ConnectionIssue = typeof issues[number] | 'server' | 'launch'

/** Time is measured from this server's start, disconnection or last launch.
 * Repeated polling and socket retries must not extend the wait forever. */
export function connectionState(record: BodyProcess | undefined, elapsed: number, launched: boolean, failure?: 'server' | 'launch'): { running: boolean; connectionIssue?: ConnectionIssue } {
  if (failure) return { running: !!record, connectionIssue: failure }
  if (!record) {
    if (!launched) return { running: false }
    return elapsed < 10_000 ? { running: true } : { running: false, connectionIssue: 'launch' }
  }
  const issue = issues.find(value => value === record.issue)
  if (elapsed < 10_000 && issue !== 'token' && issue !== 'version') return { running: true }
  return { running: true, connectionIssue: issue ?? 'timeout' }
}

/** A pid on its own is never permission to terminate a process. Allow the
 * previous installed version too, since an update changes current.json. */
export function bodyExecutable(home: string, file: string, plan: LaunchPlan): boolean {
  if (!file) return false
  if (relative(plan.binary, file) === '') return true
  const path = relative(join(home, 'body'), file).replaceAll('\\', '/')
  return /^\d[\w.-]*\/dsh-her\/dsh-her\.exe$/i.test(path) || /^\d[\w.-]*\/dsh-her\.app\/Contents\/MacOS\/Electron$/.test(path)
}

/** Check only before launching or restarting, never on the page's poll. */
export async function matchesBody(home: string, plan: LaunchPlan, record: BodyProcess): Promise<boolean> {
  if (record.pid === process.pid || !Number.isSafeInteger(record.pid) || record.pid <= 0) return false
  const pid = String(record.pid)
  const win = process.platform === 'win32'
  const command = win ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '/bin/ps'
  const args = win
    ? ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-Process -Id ${pid}).Path`]
    : ['-ww', '-p', pid, '-o', 'comm=']
  let file: string
  try {
    const result = await promisify(execFile)(command, args, { windowsHide: true, timeout: 5000 })
    file = result.stdout.trim()
    if (!file) throw new Error('Could not read the executable path')
  } catch {
    if (!runningBody(home)) return false
    throw new Error('无法确认桌面程序的进程。请从托盘或菜单栏退出“她”，再点启动。')
  }
  return bodyExecutable(home, file, plan)
}

export async function stopBody(home: string, plan: LaunchPlan): Promise<void> {
  const record = runningBody(home)
  if (!record || !await matchesBody(home, plan, record) || runningBody(home)?.pid !== record.pid) return
  try {
    process.kill(record.pid)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }
  for (let i = 0; i < 50; i++) {
    if (runningBody(home)?.pid !== record.pid) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('桌面程序还没退出。请从托盘或菜单栏退出“她”，再点启动。')
}

export function launchBody(plan: LaunchPlan, env: { url: string; token: string; home: string; pack: string }, onError: (error: Error) => void): number | undefined {
  const childEnv: NodeJS.ProcessEnv = { ...process.env, DSH_HER_URL: env.url, DSH_HER_TOKEN: env.token, DSH_HER_HOME: env.home }
  delete childEnv.ELECTRON_RUN_AS_NODE
  const args = env.pack === '' ? plan.args : [...plan.args, '--pack', env.pack]
  const child = spawn(plan.binary, args, { cwd: plan.cwd, env: childEnv, detached: true, stdio: 'ignore', windowsHide: true })
  child.once('error', onError)
  child.unref()
  return child.pid
}
