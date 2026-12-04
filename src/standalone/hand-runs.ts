/**
 * What her hands did, so the work is not a black box (docs/脑子和手设计.md,
 * the task desk): each step read from the run's own output, kept by
 * agent-autoloop's worker in `<its home>/worker/runs/<run>-<attempt>/stdout-<turn>.log`
 * while it works (14 days); and what changed in the folder, compared with a
 * note of it taken when the job went out.
 *
 * Each hand writes its own way: Claude Code (stream-json), Codex (`exec
 * --json`), dsh (`headless --json`), OpenCode through agent-autoloop's ACP
 * bridge (only its last words: no steps).
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'

export type StepKind = 'read' | 'write' | 'run' | 'search' | 'web' | 'say' | 'other'

export interface Step {
  kind: StepKind
  text: string
}

export interface RunLog {
  steps: Step[]
  /** The hand's own conversation, to open it there. */
  session?: string
  /** Whether the hand writes its steps (OpenCode through ACP does not: only its last words). */
  detailed: boolean
}

const MAX_STEPS = 200
const cut = (text: string, n: number) => {
  const one = text.replace(/\s+/g, ' ').trim()
  return [...one].length > n ? `${[...one].slice(0, n).join('')}…` : one
}

/** A path as she shows it: inside the place, from the place. */
function shown(path: unknown, cwd: string): string {
  if (typeof path !== 'string' || path === '') return ''
  if (!isAbsolute(path)) return path
  const inside = relative(cwd, path)
  return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside) ? inside.split(sep).join('/') : path
}

/** What a hand's tool call did, in a few words. */
export function toolStep(name: string, input: Record<string, unknown> | undefined, cwd: string): Step | undefined {
  const i = input ?? {}
  const path = shown(i.file_path ?? i.path ?? i.filePath ?? i.notebook_path ?? i.file, cwd)
  const n = name.toLowerCase().replace(/^mcp__[^_]+__/, '')
  if (/^(todowrite|todo_write|todoread|update_goal|get_goal|create_goal|working_directory)$/.test(n)) return undefined
  if (/^(read|read_file|view|cat|read_image|notebookread)$/.test(n)) return { kind: 'read', text: `看了 ${path || '一个文件'}` }
  if (/^(write|write_file|create_file)$/.test(n)) return { kind: 'write', text: `写了 ${path || '一个文件'}` }
  if (/^(edit|multiedit|str_replace|str_replace_editor|apply_patch|patch|notebookedit)$/.test(n)) return { kind: 'write', text: `改了 ${path || '文件'}` }
  if (/^(bash|shell|exec|exec_command|run|terminal|powershell)$/.test(n)) {
    const command = i.command ?? i.cmd ?? (Array.isArray(i.argv) ? i.argv.join(' ') : undefined)
    return { kind: 'run', text: `运行 ${cut(String(Array.isArray(command) ? command.join(' ') : command ?? ''), 120)}` }
  }
  if (/^(grep|glob|ls|list|find|search|codesearch)$/.test(n)) return { kind: 'search', text: `找了 ${cut(String(i.pattern ?? i.query ?? i.glob ?? path ?? ''), 80) || '文件'}` }
  if (/^(webfetch|web_fetch|fetch)$/.test(n)) return { kind: 'web', text: `打开网页 ${cut(String(i.url ?? ''), 100)}` }
  if (/^(websearch|web_search)$/.test(n)) return { kind: 'web', text: `上网搜 ${cut(String(i.query ?? ''), 80)}` }
  return { kind: 'other', text: `用了 ${name}` }
}

/** Her words without the receipt agent-autoloop reads (the fenced block at the end). */
const said = (text: string): string => text.replace(/```agent-autoloop[\s\S]*?```/g, '').trim()

/** The steps in one stdout file's lines, whichever hand wrote them. */
export function stepsOf(lines: string[], cwd: string): RunLog {
  const steps: Step[] = []
  let session: string | undefined
  let detailed = false
  const say = (text: unknown) => {
    if (typeof text !== 'string') return
    const words = said(text)
    if (words !== '') steps.push({ kind: 'say', text: cut(words, 300) })
  }
  for (const line of lines) {
    let e: Record<string, any>
    try {
      e = JSON.parse(line) as Record<string, any>
    } catch {
      continue
    }
    if (e === null || typeof e !== 'object') continue
    // Claude Code
    if (e.type === 'system' && e.subtype === 'init' && typeof e.session_id === 'string') { session = e.session_id; detailed = true; continue }
    if (e.type === 'assistant' && Array.isArray(e.message?.content)) {
      detailed = true
      if (e.parent_tool_use_id) continue
      for (const block of e.message.content) {
        if (block?.type === 'text') say(block.text)
        else if (block?.type === 'tool_use') { const s = toolStep(String(block.name), block.input, cwd); if (s) steps.push(s) }
      }
      continue
    }
    // Codex
    if (e.type === 'thread.started' && typeof e.thread_id === 'string') { session = e.thread_id; detailed = true; continue }
    if (e.type === 'item.completed' && e.item !== undefined) {
      detailed = true
      const item = e.item
      if (item.type === 'agent_message') say(item.text)
      else if (item.type === 'command_execution') steps.push({ kind: 'run', text: `运行 ${cut(String(item.command ?? ''), 120)}` })
      else if (item.type === 'file_change' && Array.isArray(item.changes)) for (const c of item.changes) steps.push({ kind: 'write', text: `${c.kind === 'add' ? '写了' : c.kind === 'delete' ? '删了' : '改了'} ${shown(c.path, cwd)}` })
      else if (item.type === 'web_search') steps.push({ kind: 'web', text: `上网搜 ${cut(String(item.query ?? ''), 80)}` })
      else if (item.type === 'mcp_tool_call') steps.push({ kind: 'other', text: `用了 ${item.tool ?? item.server ?? '工具'}` })
      continue
    }
    // dsh
    if (e.type === 'session' && typeof e.sessionId === 'string') { session = e.sessionId; detailed = true; continue }
    if (e.type === 'tool_call' && typeof e.tool === 'string') { detailed = true; const s = toolStep(e.tool, e.input, cwd); if (s) steps.push(s); continue }
    if (e.type === 'text' && typeof e.text === 'string') { say(e.text); continue }
    // agent-autoloop's ACP bridge (OpenCode): the session, and the last words only.
    if (typeof e.session === 'string') session = e.session
    if (typeof e.text === 'string' && e.finished === true) say(e.text)
  }
  return { steps: steps.slice(-MAX_STEPS), ...(session === undefined ? {} : { session }), detailed }
}

/** Everything a run wrote, every attempt and turn, in order. */
export function readRun(loopHome: string, run: number, cwd: string): RunLog {
  const runs = join(loopHome, 'worker', 'runs')
  let dirs: string[] = []
  try {
    dirs = readdirSync(runs).filter(d => d.startsWith(`${run}-`)).sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1]))
  } catch {
    return { steps: [], detailed: false }
  }
  const lines: string[] = []
  for (const dir of dirs) {
    const files = readdirSync(join(runs, dir)).filter(f => /^stdout-\d+\.log$/.test(f)).sort((a, b) => Number(a.slice(7, -4)) - Number(b.slice(7, -4)))
    for (const file of files) {
      try {
        lines.push(...readFileSync(join(runs, dir, file), 'utf8').split('\n'))
      } catch {
        // gone (kept 14 days)
      }
    }
  }
  return stepsOf(lines, cwd)
}

/** A note of a folder: each file's size and when it last changed. */
export type Snapshot = Record<string, [number, number]>

const SKIP = new Set(['node_modules', '.git', '.DS_Store', '.venv', '__pycache__', '.Trash'])
const MAX_FILES = 5000

export function snapshot(dir: string): Snapshot {
  const out: Snapshot = {}
  let count = 0
  const walk = (at: string, depth: number) => {
    if (depth > 8 || count >= MAX_FILES) return
    let names: string[]
    try {
      names = readdirSync(at)
    } catch {
      return
    }
    for (const name of names) {
      if (SKIP.has(name) || count >= MAX_FILES) continue
      const path = join(at, name)
      try {
        const s = statSync(path)
        // Hidden folders are tools' own (.git, an editor's, a plugin's notes), not the work.
        if (s.isDirectory()) { if (!name.startsWith('.')) walk(path, depth + 1) }
        else if (s.isFile()) {
          out[relative(dir, path).split(sep).join('/')] = [s.size, Math.round(s.mtimeMs)]
          count++
        }
      } catch {
        // gone while looking
      }
    }
  }
  walk(dir, 0)
  return out
}

export interface Changes {
  added: string[]
  changed: string[]
  removed: string[]
}

export function compare(before: Snapshot, after: Snapshot): Changes {
  const added: string[] = []
  const changed: string[] = []
  for (const [path, [size, at]] of Object.entries(after)) {
    const was = before[path]
    if (was === undefined) added.push(path)
    else if (was[0] !== size || was[1] !== at) changed.push(path)
  }
  const removed = Object.keys(before).filter(path => after[path] === undefined)
  return { added: added.sort(), changed: changed.sort(), removed: removed.sort() }
}

/** Notes of the places taken when jobs went out, kept beside her jobs. */
export class Snapshots {
  private readonly dir: string

  constructor(home: string) {
    this.dir = join(home, 'hands-snapshots')
  }

  take(job: string, place: string): void {
    mkdirSync(this.dir, { recursive: true })
    writeFileSync(join(this.dir, `${job}.json`), JSON.stringify(snapshot(place)))
  }

  /** What changed in the place since the job went out; undefined when no note was taken. */
  changes(job: string, place: string): Changes | undefined {
    const file = join(this.dir, `${job}.json`)
    if (!existsSync(file)) return undefined
    try {
      return compare(JSON.parse(readFileSync(file, 'utf8')) as Snapshot, snapshot(place))
    } catch {
      return undefined
    }
  }
}
