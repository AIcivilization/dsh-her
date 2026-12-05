/**
 * Programs that speak ACP (Agent Client Protocol: JSON-RPC, one message per
 * line, over the program's stdin and stdout) as her front brain
 * (docs/脑子和手设计.md): dsh (`dsh acp`) and OpenCode (`opencode acp`), the
 * ones already installed and set up on this computer, with their own models
 * and logins. We never see or keep a key.
 *
 * - Who she is goes in at the start of a conversation and again when it
 *   changes: ACP has no system prompt of its own. What changes during the
 *   day goes before your words when it changed, as with Claude Code.
 * - Her tools are an MCP server of ours (her-mcp.ts) given to the session.
 * - Her reply comes as `agent_message_chunk`s and is cut into sentences
 *   (reply-stream.ts); a turn ends when `session/prompt` answers. An
 *   interruption sends `session/cancel`.
 * - Here it only talks. When it asks to do something (`session/request_permission`)
 *   the answer is no; OpenCode's own editing, commands and web tools are
 *   switched off in its config. What dsh may do without asking follows the
 *   user's own dsh settings: it cannot be changed from here, so her prompt
 *   says to only talk. Work goes to the hands (agent-autoloop), not here.
 * - The conversation id is kept, so the next start goes on with it
 *   (`session/resume`); if that fails, a new one starts.
 */

import { randomUUID } from 'node:crypto'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, posix, win32 } from 'node:path'
import type { FrontBrain, ReplyEvents } from '../front-brain.ts'
import type { HerTool } from '../her-tools.ts'
import { startHerMcp, type HerMcp } from '../her-mcp.ts'
import { ReplyStream } from '../reply-stream.ts'

export type AcpId = 'dsh' | 'opencode'

export interface AcpProgram {
  id: AcpId
  name: string
  /** Arguments that start its ACP server. */
  args: string[]
  /** Added to its environment. */
  env?: Record<string, string>
  /** Session settings (`session/set_config_option`) applied when it has them: quick answers for talking. */
  settings?: Record<string, string>
  /** Where its installers put it, besides PATH. */
  usual(home: string, platform: string, env: NodeJS.ProcessEnv): string[]
  /** What to do when it is not found. */
  install: string
  /** Run with a config folder of hers (XDG_CONFIG_HOME in her room) instead of the user's. */
  ownConfig?: boolean
}

/** OpenCode's own tools that act (edit, run, fetch…), off while it only talks. Reading cannot be switched off: it stops answering. */
const OPENCODE_TALK_ONLY = JSON.stringify({
  permission: { edit: 'deny', bash: 'deny', webfetch: 'deny', websearch: 'deny', task: 'deny', skill: 'deny', todowrite: 'deny' },
})

export const ACP_PROGRAMS: Record<AcpId, AcpProgram> = {
  dsh: {
    id: 'dsh',
    name: 'dsh',
    // The full form: some dsh (seen on Windows) want `--profile` and refuse the short `dsh acp`.
    args: ['--profile', 'acp'],
    settings: { reasoning_effort: 'off' },
    usual: (home, platform, env) => platform === 'win32'
      ? [
          win32.join(env.APPDATA ?? win32.join(home, 'AppData', 'Roaming'), 'npm', 'dsh.cmd'),
          // The desktop app's own copy (where its installer usually puts it; not seen yet on a real computer).
          win32.join(env.LOCALAPPDATA ?? win32.join(home, 'AppData', 'Local'), 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
        ]
      : ['/usr/local/bin/dsh', '/opt/homebrew/bin/dsh', posix.join(home, '.local', 'bin', 'dsh'), posix.join(home, '.npm-global', 'bin', 'dsh'),
          '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
          posix.join(home, 'Applications', 'DeepSeek Harness.app', 'Contents', 'Resources', 'runtime', 'cli', 'bin', 'dsh')],
    install: '先装好 dsh（DeepSeek Harness），在里面选好模型，再回来',
  },
  opencode: {
    id: 'opencode',
    name: 'OpenCode',
    // Without the user's own plugins: quicker to start, and nothing of theirs runs in her.
    args: ['acp', '--pure'],
    env: { OPENCODE_CONFIG_CONTENT: OPENCODE_TALK_ONLY, OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_DISABLE_EXTERNAL_SKILLS: '1' },
    // The user's own OpenCode setup (its instructions, MCP servers, plugins) is for their work, not her: a config folder of hers.
    // Logins are kept elsewhere (its data folder), so the models they signed in to are still there.
    ownConfig: true,
    usual: (home, platform, env) => platform === 'win32'
      ? [win32.join(home, '.opencode', 'bin', 'opencode.exe'), win32.join(env.APPDATA ?? win32.join(home, 'AppData', 'Roaming'), 'npm', 'opencode.cmd')]
      : [posix.join(home, '.opencode', 'bin', 'opencode'), '/opt/homebrew/bin/opencode', '/usr/local/bin/opencode', posix.join(home, '.local', 'bin', 'opencode'), posix.join(home, '.npm-global', 'bin', 'opencode')],
    install: '先装好 OpenCode 并在终端里登录（opencode auth login），再回来',
  },
}

/** Every copy of a program on this computer: on PATH, then where its installers put it (an app started from the Dock has a bare PATH). */
export function findAllAcp(id: AcpId, env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, exists: (path: string) => boolean = existsSync): string[] {
  const program = ACP_PROGRAMS[id]
  const paths = platform === 'win32' ? win32 : posix
  const home = (platform === 'win32' ? env.USERPROFILE ?? env.HOME : env.HOME) ?? homedir()
  const names = platform === 'win32' ? [`${id}.exe`, `${id}.cmd`] : [id]
  const onPath = (env.PATH ?? env.Path ?? '').split(paths.delimiter).filter(Boolean).flatMap(dir => names.map(name => paths.join(dir, name)))
  const all = [...onPath, ...program.usual(home, platform, env)].filter(path => exists(path))
  return all.filter((path, i) => all.findIndex(p => (platform === 'win32' ? p.toLowerCase() === path.toLowerCase() : p === path)) === i)
}

/** Where a program is: the first copy found. */
export function findAcp(id: AcpId, env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, exists: (path: string) => boolean = existsSync): string | undefined {
  return findAllAcp(id, env, platform, exists)[0]
}

/** dsh has `acp` from 0.2.0 on; 0.1.x has no such profile and fails as it starts. */
export const MIN_DSH = '0.2.0'

/** A version's numbers (a pre-release counts as its release). */
const numbers = (version: string): number[] => (/(\d+)\.(\d+)\.(\d+)/.exec(version) ?? []).slice(1, 4).map(Number)

/** Which of two versions is newer (by their numbers): positive when `a` is. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [numbers(a), numbers(b)]
  for (let i = 0; i < 3; i++) if ((x[i] ?? -1) !== (y[i] ?? -1)) return (x[i] ?? -1) - (y[i] ?? -1)
  return 0
}

export function versionAtLeast(version: string, min: string): boolean {
  return numbers(version).length === 3 && compareVersions(version, min) >= 0
}

/** What `<program> --version` says (undefined when it says nothing like a version). */
export function programVersion(path: string): Promise<string | undefined> {
  const shell = process.platform === 'win32' && /\.cmd$/i.test(path)
  return new Promise(resolve => {
    execFile(shell ? `"${path}"` : path, ['--version'], { timeout: 15_000, windowsHide: true, shell }, (_error, stdout, stderr) => {
      resolve(/\d+\.\d+\.\d+[\w.+-]*/.exec(`${stdout}\n${stderr}`)?.[0])
    })
  })
}

let dshPick: { at: number; pick: Promise<{ path?: string; old?: { path: string; version: string } }> } | undefined

/**
 * The dsh to use: the newest copy that has `acp` (0.2.0 or later). A
 * computer can have an old one from npm on PATH beside a newer one (the
 * desktop app's). Asked again after a minute (an update may have come).
 */
export function pickDsh(versionOf: (path: string) => Promise<string | undefined> = programVersion, all: string[] = findAllAcp('dsh'), now: number = Date.now()): Promise<{ path?: string; old?: { path: string; version: string } }> {
  if (dshPick !== undefined && now - dshPick.at < 60_000 && versionOf === programVersion) return dshPick.pick
  const pick = (async () => {
    const seen = await Promise.all(all.map(async path => ({ path, version: await versionOf(path) })))
    const known = seen.filter((s): s is { path: string; version: string } => s.version !== undefined)
    // The newest; of the same version, the one found first.
    const newest = (list: Array<{ path: string; version: string }>) => list.reduce<{ path: string; version: string } | undefined>((best, s) => (best === undefined || compareVersions(s.version, best.version) > 0 ? s : best), undefined)
    const good = newest(known.filter(s => versionAtLeast(s.version, MIN_DSH)))
    if (good !== undefined) return { path: good.path }
    // None says a version (an unusual launcher): the first one, and see.
    if (known.length === 0) return all[0] === undefined ? {} : { path: all[0] }
    return { old: newest(known)! }
  })()
  if (versionOf === programVersion) dshPick = { at: now, pick }
  return pick
}

/** The program to run: dsh, the newest that has `acp` (an old one only says so); OpenCode, where it is. */
async function resolveProgram(id: AcpId): Promise<string> {
  if (id === 'dsh') {
    const { path, old } = await pickDsh()
    if (path !== undefined) return path
    if (old !== undefined) throw new Error(`这台电脑上的 dsh 是 ${old.version}，太旧了（${MIN_DSH} 以后才能这样接）。更新一下：命令行里运行 npm install -g @deepseek-ai/dsh@latest，或者装新版的 DeepSeek Harness`)
  }
  const path = findAcp(id)
  if (path === undefined) throw new Error(`这台电脑上没有 ${ACP_PROGRAMS[id].name}`)
  return path
}

/** Words for what the program said went wrong. */
export function explainAcpError(id: AcpId, text: string): string {
  const name = ACP_PROGRAMS[id].name
  // Already in plain words (an old dsh, nothing installed).
  if (text.startsWith('这台电脑上')) return text
  if (/no API key|api[_ ]?key|credential/i.test(text)) return `${name} 里这个模型还没有 key：在 ${name} 里填好，或者在设置里换一个模型`
  if (/auth|log ?in|401|unauthori[sz]ed/i.test(text)) return id === 'opencode' ? 'OpenCode 还没登录：在终端里运行 opencode auth login' : `${name} 的登录过期了：打开 ${name} 重新登录`
  if (/rate|limit|quota|429|insufficient|balance/i.test(text)) return `${name} 的用量或余额到上限了，过一会儿再试，或者换一个模型`
  if (/ENOENT|not found|没有/i.test(text) && /spawn/i.test(text)) return `这台电脑上没有 ${name}`
  return `${name} 出错了：${text.slice(0, 160)}`
}

interface Rpc {
  jsonrpc: '2.0'
  id?: number | string
  method?: string
  params?: Record<string, unknown>
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

/** One running ACP program: requests out, updates and its own requests in. */
class Connection {
  private readonly child: ChildProcess
  private buffer = ''
  private next = 0
  private readonly waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  private stderr = ''
  exited: string | undefined

  private readonly onUpdate: (params: Record<string, unknown>) => void

  constructor(child: ChildProcess, onUpdate: (params: Record<string, unknown>) => void, onExit: (why: string | undefined) => void) {
    this.child = child
    this.onUpdate = onUpdate
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => this.read(chunk))
    child.stderr?.on('data', (chunk: Buffer) => { this.stderr = `${this.stderr}${chunk}`.slice(-2000) })
    const done = (why: string | undefined) => {
      if (this.exited !== undefined) return
      this.exited = why ?? 'exited'
      for (const { reject } of this.waiting.values()) reject(new Error(why ?? '程序已经退出'))
      this.waiting.clear()
      onExit(why)
    }
    child.on('error', error => done(error.message))
    child.on('exit', code => done(code === 0 || code === null ? undefined : this.lastWords() || `退出码 ${code}`))
  }

  /** Why it stopped, from what it wrote to stderr: the line that says what went wrong, not the stack under it. */
  lastWords(): string {
    const lines = this.stderr.split('\n').map(l => l.trim()).filter(l => l !== '' && !/^at\s/.test(l) && !/^Node\.js v\d/.test(l) && !/^\^+$/.test(l))
    const said = lines.find(l => /error|错误|失败|not found|cannot|无法|找不到/i.test(l)) ?? lines.at(-1) ?? ''
    return said.slice(0, 300)
  }

  private read(chunk: string): void {
    this.buffer += chunk
    let at: number
    while ((at = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, at).trim()
      this.buffer = this.buffer.slice(at + 1)
      if (line === '') continue
      let message: Rpc
      try {
        message = JSON.parse(line) as Rpc
      } catch {
        continue
      }
      this.handle(message)
    }
  }

  private handle(message: Rpc): void {
    if (message.method === undefined && typeof message.id === 'number') {
      const waiter = this.waiting.get(message.id)
      if (waiter === undefined) return
      this.waiting.delete(message.id)
      if (message.error !== undefined) waiter.reject(new Error(String(message.error.message ?? message.error.code ?? 'error')))
      else waiter.resolve(message.result)
      return
    }
    if (message.method === 'session/update') {
      this.onUpdate(message.params ?? {})
      return
    }
    if (message.id === undefined) return
    if (message.method === 'session/request_permission') {
      // Here she only talks: no to anything it asks to do.
      const options = (message.params?.options ?? []) as Array<{ optionId?: string; kind?: string }>
      const no = options.find(o => typeof o.kind === 'string' && o.kind.startsWith('reject'))
      this.write({ jsonrpc: '2.0', id: message.id, result: { outcome: no?.optionId === undefined ? { outcome: 'cancelled' } : { outcome: 'selected', optionId: no.optionId } } })
      return
    }
    // Files and terminals are not offered (initialize says so): anything else is refused.
    this.write({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'not offered' } })
  }

  private write(message: Rpc): void {
    if (this.exited === undefined) this.child.stdin?.write(`${JSON.stringify(message)}\n`)
  }

  request<T>(method: string, params: Record<string, unknown>, timeoutMs = 60_000): Promise<T> {
    if (this.exited !== undefined) return Promise.reject(new Error(this.exited))
    const id = ++this.next
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs > 0 ? setTimeout(() => {
        this.waiting.delete(id)
        reject(new Error(`${method} 没有回答`))
      }, timeoutMs) : undefined
      timer?.unref()
      this.waiting.set(id, {
        resolve: value => { if (timer !== undefined) clearTimeout(timer); resolve(value as T) },
        reject: error => { if (timer !== undefined) clearTimeout(timer); reject(error) },
      })
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params: Record<string, unknown>): void {
    this.write({ jsonrpc: '2.0', method, params })
  }

  close(): void {
    if (this.exited !== undefined) return
    this.child.stdin?.end()
    const child = this.child
    setTimeout(() => { if (child.exitCode === null) child.kill() }, 2000).unref()
  }
}

export interface AcpModel {
  value: string
  name: string
}

interface ConfigOption {
  id?: string
  type?: string
  currentValue?: unknown
  options?: Array<{ value?: unknown; name?: unknown; options?: Array<{ value?: unknown; name?: unknown }> }>
}

/** The models a session offers (its `model` config option, groups flattened), and the one it uses now. */
export function modelsOf(options: unknown): { models: AcpModel[]; current?: string } {
  const list = Array.isArray(options) ? (options as ConfigOption[]) : []
  const model = list.find(o => o.id === 'model' && o.type === 'select')
  if (model === undefined) return { models: [] }
  const models: AcpModel[] = []
  for (const option of model.options ?? []) {
    for (const o of Array.isArray(option.options) ? option.options : [option]) {
      if (typeof o.value === 'string') models.push({ value: o.value, name: typeof o.name === 'string' ? o.name : o.value })
    }
  }
  return { models, ...(typeof model.currentValue === 'string' ? { current: model.currentValue } : {}) }
}

export interface AcpOptions {
  program: AcpId
  /** Her room: where the program runs. */
  cwd: string
  /** Where the conversation id is kept. */
  sessionFile: string
  /** The program; found when not given. */
  path?: string
  /** A model it offers (`session/set_config_option`); its own default when not given. */
  model?: string
  /** Who she is. A change is told again at the next turn. */
  prompt: () => string
  /** What changes during the day; told before your words when it changed since it was last told. */
  context: () => string
  tools: () => HerTool[]
  events: ReplyEvents
  log?: (entry: Record<string, unknown>) => void
  /** For tests: what to run instead of spawning the program. */
  spawn?: (program: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) => ChildProcess
}

/** What she is told with who she is: here she talks, and work goes elsewhere. */
export const TALK_ONLY = '（以上是你的设定，一直照着它说话。这里你只陪对方聊天：不要读写文件、不要运行命令、不要上网查东西；需要的话只用名字以 her 开头的那几个工具。回答用她的口吻，像说话一样，不要用 Markdown。）'

function startProgram(options: Pick<AcpOptions, 'program' | 'cwd' | 'spawn'>, path: string): ChildProcess {
  const program = ACP_PROGRAMS[options.program]
  mkdirSync(options.cwd, { recursive: true })
  const env = { ...process.env, ...program.env, ...(program.ownConfig === true ? { XDG_CONFIG_HOME: join(options.cwd, '.config') } : {}) }
  if (options.spawn !== undefined) return options.spawn(path, program.args, options.cwd, env)
  // npm puts a .cmd on Windows, which only a shell runs; the arguments are ours and plain.
  const shell = process.platform === 'win32' && /\.cmd$/i.test(path)
  return spawn(shell ? `"${path}"` : path, program.args, { cwd: options.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell })
}

async function handshake(connection: Connection): Promise<{ resume: boolean }> {
  const init = await connection.request<{ agentCapabilities?: { sessionCapabilities?: { resume?: unknown } } }>('initialize', {
    protocolVersion: 1,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    clientInfo: { name: 'zhenren', title: '真人桌宠', version: '1' },
  }, 30_000)
  return { resume: init?.agentCapabilities?.sessionCapabilities?.resume !== undefined }
}

/** Set what it offers of `wanted`; what it does not have is left alone. */
async function applySettings(connection: Connection, sessionId: string, configOptions: unknown, wanted: Record<string, string>): Promise<void> {
  const have = Array.isArray(configOptions) ? (configOptions as ConfigOption[]) : []
  for (const [id, value] of Object.entries(wanted)) {
    const option = have.find(o => o.id === id)
    if (option === undefined || option.currentValue === value) continue
    const allowed = modelsOf([{ ...option, id: 'model', type: 'select' }]).models.some(m => m.value === value)
    if (!allowed) continue
    await connection.request('session/set_config_option', { sessionId, configId: id, value }, 15_000)
  }
}

/** The models a program offers here (it starts once, opens a conversation and stops). */
export async function listAcpModels(options: Pick<AcpOptions, 'program' | 'path' | 'cwd' | 'spawn'>): Promise<{ models: AcpModel[]; current?: string }> {
  const child = startProgram(options, options.path ?? await resolveProgram(options.program))
  const connection = new Connection(child, () => {}, () => {})
  try {
    await handshake(connection)
    const session = await connection.request<{ configOptions?: unknown }>('session/new', { cwd: options.cwd, mcpServers: [] }, 60_000)
    return modelsOf(session?.configOptions)
  } catch (error) {
    throw new Error(explainAcpError(options.program, (error as Error).message || connection.lastWords()))
  } finally {
    connection.close()
  }
}

export class AcpBrain implements FrontBrain {
  private readonly options: AcpOptions
  private readonly stream: ReplyStream
  private readonly program: AcpProgram
  private connection: Connection | undefined
  private starting: Promise<{ connection: Connection; session: string }> | undefined
  private session: string | undefined
  private mcp: HerMcp | undefined
  private pending: string[] = []
  private toldContext: string | undefined
  private toldPrompt: string | undefined
  /** The turns sent and not answered yet, in order. */
  private turns: Array<{ words: boolean; cut: boolean }> = []
  private chain: Promise<unknown> = Promise.resolve()
  private turn = 0
  private step = 0
  private readonly run = randomUUID().slice(0, 8)
  lastError: string | undefined

  constructor(options: AcpOptions) {
    this.options = options
    this.program = ACP_PROGRAMS[options.program]
    this.stream = new ReplyStream(options.events)
  }

  get sessionId(): string | undefined {
    try {
      const saved = JSON.parse(readFileSync(this.options.sessionFile, 'utf8')) as { sessionId?: unknown; brain?: unknown }
      return typeof saved.sessionId === 'string' && saved.brain === this.program.id ? saved.sessionId : undefined
    } catch {
      return undefined
    }
  }

  private saveSession(id: string): void {
    mkdirSync(dirname(this.options.sessionFile), { recursive: true })
    writeFileSync(this.options.sessionFile, `${JSON.stringify({ sessionId: id, brain: this.program.id }, null, 2)}\n`)
  }

  private log(entry: Record<string, unknown>): void {
    this.options.log?.({ brain: this.program.id, ...entry })
  }

  private onUpdate(params: Record<string, unknown>): void {
    if (params.sessionId !== this.session) return
    const update = params.update as { sessionUpdate?: string; content?: { type?: string; text?: unknown } } | undefined
    if (update?.sessionUpdate !== 'agent_message_chunk') return
    const text = update.content?.type === 'text' && typeof update.content.text === 'string' ? update.content.text : ''
    const head = this.turns[0]
    if (text === '' || head === undefined || head.cut) return
    if (!this.stream.active) this.stream.start(`${this.run}@${this.turn}.${this.step++}`)
    head.words = true
    this.stream.delta(text)
  }

  private gone(connection: Connection, why: string | undefined): void {
    if (this.connection !== connection) return
    this.connection = undefined
    this.session = undefined
    this.toldPrompt = undefined
    if (why !== undefined) {
      this.log({ event: 'exit', why: why.slice(0, 300) })
      this.lastError = explainAcpError(this.program.id, why)
    }
  }

  /** The running program and conversation: started (going on with the last conversation) when there is none. */
  private ensure(): Promise<{ connection: Connection; session: string }> {
    if (this.connection !== undefined && this.connection.exited === undefined && this.session !== undefined) return Promise.resolve({ connection: this.connection, session: this.session })
    this.starting ??= this.start().finally(() => { this.starting = undefined })
    return this.starting
  }

  private async start(): Promise<{ connection: Connection; session: string }> {
    this.mcp ??= await startHerMcp(this.options.tools, entry => this.log(entry))
    const child = startProgram(this.options, this.options.path ?? await resolveProgram(this.options.program))
    const connection: Connection = new Connection(child, params => this.onUpdate(params), why => this.gone(connection, why))
    this.connection = connection
    this.toldContext = undefined
    this.toldPrompt = undefined
    try {
      const { resume } = await handshake(connection)
      const her = this.mcp.config().mcpServers.her!
      const mcpServers = [{ type: 'http', name: 'her', url: her.url, headers: Object.entries(her.headers).map(([name, value]) => ({ name, value })) }]
      const saved = this.sessionId
      let session: string | undefined
      let configOptions: unknown
      if (saved !== undefined && resume) {
        try {
          const resumed = await connection.request<{ configOptions?: unknown }>('session/resume', { sessionId: saved, cwd: this.options.cwd, mcpServers }, 60_000)
          session = saved
          configOptions = resumed?.configOptions
        } catch (error) {
          this.log({ event: 'resume-failed', why: (error as Error).message.slice(0, 200) })
        }
      }
      if (session === undefined) {
        const created = await connection.request<{ sessionId?: unknown; configOptions?: unknown }>('session/new', { cwd: this.options.cwd, mcpServers }, 60_000)
        if (typeof created?.sessionId !== 'string') throw new Error('没有开始对话')
        session = created.sessionId
        configOptions = created.configOptions
        this.saveSession(session)
      }
      this.session = session
      await applySettings(connection, session, configOptions, { ...this.program.settings, ...(this.options.model === undefined ? {} : { model: this.options.model }) })
      this.log({ event: 'start', resume: session === saved })
      return { connection, session }
    } catch (error) {
      connection.close()
      if (this.connection === connection) this.connection = undefined
      const message = (error as Error).message || connection.lastWords()
      this.lastError = explainAcpError(this.program.id, message)
      throw new Error(this.lastError)
    }
  }

  async say(text: string, via: 'voice' | 'text' | 'command'): Promise<void> {
    const turn = { words: false, cut: false }
    this.turns.push(turn)
    this.lastError = undefined
    // One prompt at a time: the next waits for the one before.
    this.chain = this.chain.then(() => this.ask(turn, text, via), () => this.ask(turn, text, via))
  }

  private async ask(turn: { words: boolean; cut: boolean }, text: string, via: string): Promise<void> {
    this.turn++
    this.step = 0
    try {
      if (turn.cut) return
      const { connection, session } = await this.ensure()
      const prompt = this.options.prompt()
      const context = this.options.context()
      const parts = [
        ...(prompt !== this.toldPrompt ? [`# 你是谁\n${prompt}\n\n${TALK_ONLY}`] : []),
        ...(context !== '' && context !== this.toldContext ? [`（现场：${context}）`] : []),
        ...this.pending,
        text,
      ]
      this.toldPrompt = prompt
      this.toldContext = context
      this.pending = []
      this.log({ event: 'say', via })
      const result = await connection.request<{ stopReason?: string }>('session/prompt', { sessionId: session, prompt: [{ type: 'text', text: parts.join('\n\n') }] }, 0)
      if (this.stream.active) this.stream.end(turn.cut || result?.stopReason === 'cancelled' ? 'interrupted' : 'committed')
      else if (!turn.words && !turn.cut) {
        // A turn with no words: one empty reply, so she is not left thinking.
        this.stream.start(`${this.run}@${this.turn}.${this.step++}`)
        this.stream.end('committed')
      }
    } catch (error) {
      const message = (error as Error).message
      this.lastError ??= explainAcpError(this.program.id, message)
      this.log({ event: 'error', text: message.slice(0, 300) })
      if (turn.cut) {
        if (this.stream.active) this.stream.end('interrupted')
      } else {
        if (!this.stream.active) this.stream.start(`${this.run}@${this.turn}.${this.step++}`)
        this.stream.end('error')
      }
    } finally {
      this.turns = this.turns.filter(t => t !== turn)
    }
  }

  /** Kept for the next turn. */
  async note(text: string): Promise<void> {
    this.pending = [...this.pending, text].slice(-8)
  }

  interrupt(): void {
    this.stream.interrupt()
    const open = this.turns.filter(t => !t.cut)
    if (open.length === 0) return
    for (const turn of open) turn.cut = true
    if (this.connection !== undefined && this.session !== undefined) this.connection.notify('session/cancel', { sessionId: this.session })
  }

  /** One answer from a conversation of its own (no tools): her opening lines, "试一下". */
  async complete(system: string, user: string, _maxTokens: number): Promise<string> {
    const child = startProgram(this.options, this.options.path ?? await resolveProgram(this.options.program))
    let session: string | undefined
    let text = ''
    const connection = new Connection(child, params => {
      const update = params.update as { sessionUpdate?: string; content?: { type?: string; text?: unknown } } | undefined
      if (params.sessionId === session && update?.sessionUpdate === 'agent_message_chunk' && typeof update.content?.text === 'string') text += update.content.text
    }, () => {})
    const timer = setTimeout(() => connection.close(), 90_000)
    try {
      await handshake(connection)
      const created = await connection.request<{ sessionId?: unknown; configOptions?: unknown }>('session/new', { cwd: this.options.cwd, mcpServers: [] }, 60_000)
      if (typeof created?.sessionId !== 'string') throw new Error('没有开始对话')
      session = created.sessionId
      await applySettings(connection, session, created.configOptions, { ...this.program.settings, ...(this.options.model === undefined ? {} : { model: this.options.model }) })
      await connection.request('session/prompt', { sessionId: session, prompt: [{ type: 'text', text: `${system}\n\n${TALK_ONLY}\n\n${user}` }] }, 0)
      if (text.trim() === '') throw new Error('没有回答')
      return text.trim()
    } catch (error) {
      throw new Error(explainAcpError(this.program.id, (error as Error).message || connection.lastWords()))
    } finally {
      clearTimeout(timer)
      connection.close()
    }
  }

  async dispose(): Promise<void> {
    this.interrupt()
    this.connection?.close()
    this.connection = undefined
    this.session = undefined
    await this.mcp?.close()
    this.mcp = undefined
  }
}
