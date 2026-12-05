/**
 * Her hands (docs/脑子和手设计.md, decisions 2 and 3; docs/实施计划.md step
 * 14): the programs on this computer that do the work — Claude Code, Codex,
 * dsh, OpenCode — sent by agent-autoloop, and the places they work in.
 *
 * - Who does what where is in the loop's rules, not in what she says
 *   (agent-autoloop's sixth principle): each place is a rule per hand that is
 *   on, its folder the rule's `cwd`, the hand's level (只看 / 能改 / 全部: its
 *   `read` / `edit` / `full`) the agent's `access`. She can only pick among them.
 * - She hands a job over with a tool (`hand_off`): an event from the source
 *   `her`, typed `job.<place>.<hand>`, what to do in its words. The rule says
 *   to tell when it is done (`tell: always`), so the conclusion comes back to
 *   her as a card, through her channel (her-channel.ts), and she says it.
 * - She keeps what she handed over (`hands-jobs.json`), so "弄得怎么样了"
 *   has an answer (`hand_progress`, which asks the loop about each).
 * - Only the loop that comes with 真人桌宠 has rules written by her. The
 *   user's own agent-autoloop is theirs: nothing of it is changed.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { findAcp } from '../engine/brains/acp.ts'
import { findClaude } from '../engine/brains/claude-code.ts'
import type { HerTool } from '../engine/her-tools.ts'
import { readRun, Snapshots, type Changes, type Step } from './hand-runs.ts'

export const HAND_IDS = ['claude', 'codex', 'dsh', 'opencode'] as const
export type HandId = typeof HAND_IDS[number]
export type HandAccess = 'read' | 'edit' | 'full'

export const HAND_NAMES: Record<HandId, string> = { claude: 'Claude Code', codex: 'Codex', dsh: 'dsh', opencode: 'OpenCode' }

/** A folder her hands work in. */
export interface Place {
  /** In the job's type: lowercase letters and digits. */
  id: string
  name: string
  path: string
}

export interface HandsSettings {
  /** Which hands she may use, and how far each may go. */
  hands: Partial<Record<HandId, { on: boolean; access: HandAccess }>>
  /** The one a job goes to when she was not told whom. */
  main?: HandId
  places: Place[]
}

/** Where her own work goes when nothing else is said: a folder you can find (in 文稿). */
export function defaultPlace(home: string = homedir()): Place {
  return { id: 'desk', name: '她的工作台', path: join(home, 'Documents', '她的工作台') }
}

const ACCESS: HandAccess[] = ['read', 'edit', 'full']
const PLACE_ID = /^[a-z][a-z0-9]{0,15}$/

export function cleanHands(value: unknown, home: string = homedir()): HandsSettings {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const hands: HandsSettings['hands'] = {}
  const given = (typeof v.hands === 'object' && v.hands !== null ? v.hands : {}) as Record<string, unknown>
  for (const id of HAND_IDS) {
    const h = given[id] as { on?: unknown; access?: unknown } | undefined
    if (h === undefined || typeof h !== 'object' || h === null) continue
    hands[id] = { on: h.on === true, access: ACCESS.includes(h.access as HandAccess) ? (h.access as HandAccess) : 'edit' }
  }
  const places: Place[] = []
  for (const p of Array.isArray(v.places) ? v.places : []) {
    const place = p as Partial<Place>
    if (typeof place?.id !== 'string' || !PLACE_ID.test(place.id) || places.some(x => x.id === place.id)) continue
    if (typeof place.name !== 'string' || place.name.trim() === '' || typeof place.path !== 'string' || !(posix.isAbsolute(place.path) || win32.isAbsolute(place.path))) continue
    places.push({ id: place.id, name: place.name.trim().slice(0, 30), path: place.path })
  }
  const main = HAND_IDS.includes(v.main as HandId) ? (v.main as HandId) : undefined
  return { hands, ...(main === undefined ? {} : { main }), places: places.length === 0 ? [defaultPlace(home)] : places }
}

/** A new place's id, not taken yet. */
export function newPlaceId(places: Place[]): string {
  for (let n = 1; ; n++) if (!places.some(p => p.id === `p${n}`)) return `p${n}`
}

/** Codex: on PATH, else where its installers put it. */
export function findCodex(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, exists: (path: string) => boolean = existsSync): string | undefined {
  const paths = platform === 'win32' ? win32 : posix
  const home = (platform === 'win32' ? env.USERPROFILE ?? env.HOME : env.HOME) ?? homedir()
  const names = platform === 'win32' ? ['codex.exe', 'codex.cmd'] : ['codex']
  const onPath = (env.PATH ?? env.Path ?? '').split(paths.delimiter).filter(Boolean).flatMap(dir => names.map(n => paths.join(dir, n)))
  const usual = platform === 'win32'
    ? [paths.join(env.APPDATA ?? paths.join(home, 'AppData', 'Roaming'), 'npm', 'codex.cmd')]
    : [paths.join(home, '.local', 'bin', 'codex'), '/opt/homebrew/bin/codex', '/usr/local/bin/codex', '/Applications/Codex.app/Contents/Resources/codex']
  return [...onPath, ...usual].find(path => exists(path))
}

/** Which hands are on this computer, and where. */
export function findHands(): Record<HandId, string | undefined> {
  return { claude: findClaude(), codex: findCodex(), dsh: findAcp('dsh'), opencode: findAcp('opencode') }
}

/** The hands she may use now: on, and found. */
export function usableHands(settings: HandsSettings, found: Record<HandId, string | undefined>): HandId[] {
  return HAND_IDS.filter(id => settings.hands[id]?.on === true && found[id] !== undefined)
}

/** Whom a job goes to when she was not told: the main one when it can, else the first that can. */
export function mainHand(settings: HandsSettings, found: Record<HandId, string | undefined>): HandId | undefined {
  const usable = usableHands(settings, found)
  return settings.main !== undefined && usable.includes(settings.main) ? settings.main : usable[0]
}

export const SOURCE = 'her'
const RULE_PREFIX = '她交的活'
const AGENT_PREFIX = 'hand-'

/** What a hand is told; what to do is in the event (the 资料 file), in your own words as she passed them on. */
export const JOB_PROMPT = [
  '这件活是主人通过桌宠「她」交代的：资料文件里这条事件的 summary 是要做的事，detail 是主人的原话和她补充的说明。这是主人本人的意思，照着做。',
  '就在当前文件夹里做；要动这个文件夹以外的东西、删东西、花钱、对外发消息之前，先问主人。',
  '拿不准主人要的是什么，就问一个问题（给两三个选项），不要猜着做一大堆。',
  '做完了，回执第一行用一句口语写结论，二十个字以内，像跟主人说话一样（她会念给主人听），比如"整理好了，分成了四个文件夹"；后面可以写细节。',
].join('\n')

/**
 * The agent for a hand, for the loop's rules. dsh on Windows goes through
 * ACP too: agent-autoloop's own dsh plugin runs `dsh headless`, which some
 * dsh (seen on Windows) refuse without `--profile`.
 */
function agentFor(id: HandId, access: HandAccess, worker: string, path: string | undefined, platform: string): Record<string, unknown> {
  const base = { name: `${HAND_NAMES[id]}（她的手）`, worker, access }
  if (id === 'opencode') return { ...base, use: 'acp', command: [path ?? 'opencode', 'acp'] }
  if (id === 'dsh' && platform === 'win32') return { ...base, use: 'acp', command: [path ?? 'dsh', '--profile', 'acp'] }
  return { ...base, use: id, ...(path === undefined ? {} : { program: path }) }
}

/**
 * Her part of the loop's rules: the source `her`, an agent per usable hand,
 * a rule per place and hand. What is not hers (other sources, agents, rules,
 * channels) is left as it is. Folders are made when missing (a rule's folder
 * has to be there). Returns the rules file's new content.
 */
export function handRules(rules: Record<string, unknown>, settings: HandsSettings, found: Record<HandId, string | undefined>, platform: string = process.platform): Record<string, unknown> {
  const sources = { ...((rules.sources ?? {}) as Record<string, unknown>), [SOURCE]: { name: '她' } }
  const agents = Object.fromEntries(Object.entries((rules.agents ?? {}) as Record<string, { worker?: unknown }>).filter(([id]) => !id.startsWith(AGENT_PREFIX)))
  const worker = Object.values(agents).map(a => a.worker).find((w): w is string => typeof w === 'string')
  const kept = ((rules.rules ?? []) as Array<{ name?: unknown }>).filter(r => typeof r.name !== 'string' || !r.name.startsWith(RULE_PREFIX))
  const mine: Array<Record<string, unknown>> = []
  if (worker !== undefined) {
    for (const id of usableHands(settings, found)) agents[`${AGENT_PREFIX}${id}`] = agentFor(id, settings.hands[id]!.access, worker, found[id], platform)
    for (const place of settings.places) {
      for (const id of usableHands(settings, found)) {
        mine.push({
          name: `${RULE_PREFIX} · ${place.name} · ${HAND_NAMES[id]}`,
          when: { source: SOURCE, types: [`job.${place.id}.${id}`] },
          to: `${AGENT_PREFIX}${id}`,
          cwd: place.path,
          prompt: JOB_PROMPT,
          // One job at a time in a place: two hands do not change the same folder together.
          group: `${RULE_PREFIX} · ${place.name}`,
          tell: 'always',
        })
      }
    }
  }
  return { ...rules, sources, agents, rules: [...kept, ...mine] }
}

/** Write her part into the loop's rules file (the loop sees the change by itself). */
export function writeHandRules(rulesFile: string, settings: HandsSettings, found: Record<HandId, string | undefined>): void {
  const rules = JSON.parse(readFileSync(rulesFile, 'utf8')) as Record<string, unknown>
  for (const place of settings.places) mkdirSync(place.path, { recursive: true })
  const next = handRules(rules, settings, found)
  const text = `${JSON.stringify(next, null, 2)}\n`
  if (text !== `${JSON.stringify(rules, null, 2)}\n`) writeFileSync(rulesFile, text)
}

/** A job she handed over. */
export interface Job {
  /** The loop's number for the event. */
  event: number
  /** Her id for it (the event's id). */
  key?: string
  task: string
  place: string
  /** The place's folder. */
  path?: string
  hand: HandId
  at: string
}

/** A job as the task desk shows it: how it is going, what the hand did, what changed. */
export interface DeskJob extends Job {
  state: 'queued' | 'working' | 'done' | 'nothing' | 'failed' | 'cancelled' | 'unknown' | 'gone'
  run?: number
  summary?: string
  error?: string
  steps: Step[]
  /** The hand writes its steps (OpenCode through ACP does not). */
  detailed: boolean
  /** The hand's own conversation. */
  session?: string
  changes?: Changes
  finishedAt?: string
}

export interface HandsOptions {
  /** 真人桌宠's home: the jobs she handed over are kept there. */
  home: string
  settings: () => HandsSettings
  found?: () => Record<HandId, string | undefined>
  /** The loop's own folder (its worker keeps what each run wrote there); undefined when it is not ours. */
  loopHome?: () => string | undefined
  /** Where to send jobs, and her source key: undefined while the loop is off, or not ours. */
  access: () => { url: string; key: string } | undefined
  /** Why she has no hands now, in words for her to say (the loop is off, not ours…). */
  why: () => string
  log?: (entry: Record<string, unknown>) => void
  now?: () => Date
  fetch?: typeof fetch
}

const MAX_JOBS = 30

export class Hands {
  private readonly options: HandsOptions
  private readonly snapshots: Snapshots

  constructor(options: HandsOptions) {
    this.options = options
    this.snapshots = new Snapshots(options.home)
  }

  private get jobsFile(): string {
    return join(this.options.home, 'hands-jobs.json')
  }

  jobs(): Job[] {
    try {
      const v = JSON.parse(readFileSync(this.jobsFile, 'utf8')) as { jobs?: unknown }
      return Array.isArray(v.jobs) ? (v.jobs as Job[]) : []
    } catch {
      return []
    }
  }

  private keep(job: Job): void {
    mkdirSync(this.options.home, { recursive: true })
    writeFileSync(this.jobsFile, `${JSON.stringify({ jobs: [...this.jobs(), job].slice(-MAX_JOBS) }, null, 1)}\n`)
  }

  private found(): Record<HandId, string | undefined> {
    return (this.options.found ?? findHands)()
  }

  private post(path: string, body?: unknown): Promise<Response> {
    const access = this.options.access()
    if (access === undefined) throw new Error(this.options.why())
    return (this.options.fetch ?? fetch)(`${access.url.replace(/\/+$/, '')}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${access.key}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    })
  }

  /** Hand a job over. Words back for her: whom it went to and where, or why not. */
  async handOff(args: { task: string; place?: string; hand?: string; words?: string }): Promise<{ ok: boolean; text: string }> {
    const task = args.task.trim()
    if (task === '') return { ok: false, text: '没说要做什么。' }
    if (this.options.access() === undefined) return { ok: false, text: this.options.why() }
    const settings = this.options.settings()
    const found = this.found()
    const usable = usableHands(settings, found)
    if (usable.length === 0) return { ok: false, text: '还没有能用的手：请对方在设置 → 手 里打开一个（Claude Code、Codex、dsh 或 OpenCode）。' }
    const wantedPlace = args.place?.trim()
    const place = wantedPlace === undefined || wantedPlace === ''
      ? settings.places[0]!
      : settings.places.find(p => p.name === wantedPlace || p.id === wantedPlace || p.path === wantedPlace)
    if (place === undefined) return { ok: false, text: `"${wantedPlace}"不是登记过的干活的地方。登记过的有：${settings.places.map(p => `「${p.name}」`).join('、')}。要在别的文件夹做，请对方先在设置 → 手 里加上。` }
    const wantedHand = args.hand?.trim().toLowerCase()
    const hand = wantedHand === undefined || wantedHand === ''
      ? mainHand(settings, found)!
      : HAND_IDS.find(id => id === wantedHand || HAND_NAMES[id].toLowerCase() === wantedHand)
    if (hand === undefined || !usable.includes(hand)) return { ok: false, text: `${args.hand} 现在不能用。能用的有：${usable.map(id => HAND_NAMES[id]).join('、')}。` }
    const now = (this.options.now ?? (() => new Date()))()
    const id = `job-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`
    try {
      // A note of the place first: what the hand changed is what differs from it afterwards.
      try {
        mkdirSync(place.path, { recursive: true })
        this.snapshots.take(id, place.path)
      } catch {
        // no note: the desk just cannot say what changed
      }
      const res = await this.post('/v1/events', {
        id, type: `job.${place.id}.${hand}`, subject: place.id,
        summary: [...task].slice(0, 200).join(''),
        ...(args.words === undefined || args.words.trim() === '' ? {} : { detail: [...args.words.trim()].slice(0, 4000).join('') }),
      })
      const body = await res.json().catch(() => ({})) as { event?: unknown; routed?: unknown; paused?: unknown; error?: unknown }
      if (!res.ok || typeof body.event !== 'number') throw new Error(typeof body.error === 'string' ? body.error : `HTTP ${res.status}`)
      const routed = Array.isArray(body.routed) ? body.routed : []
      if (routed.length === 0) {
        this.options.log?.({ event: 'hand-off', ok: false, why: 'no rule', type: `job.${place.id}.${hand}` })
        return { ok: false, text: Array.isArray(body.paused) && body.paused.length > 0 ? '这件活的规则暂停了，没派出去。' : '没派出去：这只手在这里还没有规则（设置刚改过的话，过几秒再试）。' }
      }
      this.keep({ event: body.event, key: id, task: [...task].slice(0, 200).join(''), place: place.name, path: place.path, hand, at: now.toISOString() })
      this.options.log?.({ event: 'hand-off', ok: true, hand, place: place.id, loopEvent: body.event })
      return { ok: true, text: `派出去了：交给 ${HAND_NAMES[hand]}，在「${place.name}」（${place.path}）里做。做完它会告诉你结论，你再告诉对方。` }
    } catch (error) {
      this.options.log?.({ event: 'hand-off', ok: false, why: (error as Error).message.slice(0, 200) })
      return { ok: false, text: `没派出去：${(error as Error).message.slice(0, 120)}` }
    }
  }

  /** How the jobs she handed over are going, in words for her (the latest few). */
  async progress(): Promise<string> {
    const jobs = this.jobs().slice(-5).reverse()
    if (jobs.length === 0) return '还没有交给手去做的活。'
    const now = (this.options.now ?? (() => new Date()))().getTime()
    const lines: string[] = []
    for (const job of jobs) {
      const ago = Math.max(0, Math.round((now - Date.parse(job.at)) / 60_000))
      let state = '不知道现在怎样了'
      try {
        const res = await this.post(`/v1/events/${job.event}`)
        if (res.ok) {
          const body = await res.json() as { runs?: Array<{ state?: string; summary?: string | null; error?: string | null }> }
          const run = body.runs?.at(-1)
          const said = typeof run?.summary === 'string' && run.summary !== '' ? `：${run.summary.split('\n')[0]!.slice(0, 80)}` : ''
          state = run === undefined || run.state === 'queued' ? '还在排队'
            : run.state === 'claimed' ? '正在做'
            : run.state === 'done' ? `这一轮做完了${said}`
            : run.state === 'nothing' ? '看过了，没什么要做的'
            : run.state === 'failed' ? `没做成${typeof run.error === 'string' ? `：${run.error.slice(0, 80)}` : ''}`
            : run.state === 'cancelled' ? '停掉了'
            : '不确定做没做完（手好一阵没回音）'
        }
      } catch {
        // the loop is not there now: say what is known
      }
      lines.push(`「${job.task}」交给 ${HAND_NAMES[job.hand]}，在「${job.place}」，${ago} 分钟前派的：${state}`)
    }
    return lines.join('\n')
  }

  /** The jobs for the task desk, latest first: how each is going, its steps, what changed. */
  async desk(limit = 10): Promise<DeskJob[]> {
    const loopHome = this.options.loopHome?.()
    const out: DeskJob[] = []
    for (const job of this.jobs().slice(-limit).reverse()) {
      const desk: DeskJob = { ...job, state: 'gone', steps: [], detailed: false }
      try {
        const res = await this.post(`/v1/events/${job.event}`)
        if (res.ok) {
          const body = await res.json() as { runs?: Array<{ run?: number; state?: string; summary?: string | null; error?: string | null; finishedAt?: string | null }> }
          const run = body.runs?.at(-1)
          desk.state = run === undefined || run.state === 'queued' ? 'queued'
            : run.state === 'claimed' ? 'working'
            : (['done', 'nothing', 'failed', 'cancelled', 'unknown'] as const).find(s => s === run.state) ?? 'unknown'
          if (typeof run?.run === 'number') desk.run = run.run
          if (typeof run?.summary === 'string' && run.summary !== '') desk.summary = run.summary.replace(/```agent-autoloop[\s\S]*?```/g, '').trim().slice(0, 1000)
          if (typeof run?.error === 'string') desk.error = run.error.slice(0, 300)
          if (typeof run?.finishedAt === 'string') desk.finishedAt = run.finishedAt
        }
      } catch {
        // the loop is not there now: what is kept here
      }
      if (desk.run !== undefined && loopHome !== undefined && job.path !== undefined) {
        const log = readRun(loopHome, desk.run, job.path)
        desk.steps = log.steps
        desk.detailed = log.detailed
        if (log.session !== undefined) desk.session = log.session
      }
      if (job.key !== undefined && job.path !== undefined && desk.state !== 'queued') {
        const changes = this.snapshots.changes(job.key, job.path)
        if (changes !== undefined) desk.changes = changes
      }
      out.push(desk)
    }
    return out
  }

  /** Her two tools for this: hand a job over, and how the jobs are going. Described with the places and hands there are now. */
  tools(): HerTool[] {
    const settings = this.options.settings()
    const usable = usableHands(settings, this.found())
    const main = mainHand(settings, this.found())
    const places = settings.places.map(p => `「${p.name}」`).join('、')
    return [
      {
        name: 'hand_off',
        description: [
          '把一件要动手的活（整理文件、写东西、查资料做总结、改代码……）交给你的"手"去做，派出去就回来，不用等它做完；做完了会有人告诉你结论。',
          '只在对方明确要你去做一件事时用；拿不准对方是在聊天还是要你干活，先问一句。派之前跟对方说一声交给谁、在哪做。',
          `干活的地方：${places}（第一个是默认的）。能用的手：${usable.length === 0 ? '现在没有' : usable.map(id => HAND_NAMES[id]).join('、')}${main === undefined ? '' : `，没说就交给 ${HAND_NAMES[main]}`}。`,
        ].join('\n'),
        parameters: {
          type: 'object',
          properties: {
            task: { type: 'string', description: '要做的事，一两句话写清楚，比如"把下载文件夹里的文件按类型分进子文件夹"' },
            words: { type: 'string', description: '对方的原话，和你知道的有用的补充（可以不填）' },
            place: { type: 'string', description: '在哪个地方做：上面登记过的名字之一；不填就是默认的' },
            hand: { type: 'string', description: '交给谁：Claude Code、Codex、dsh、OpenCode 之一；对方没指定就不填' },
          },
          required: ['task'],
          additionalProperties: false,
        },
        execute: args => this.handOff({
          task: String(args.task ?? ''),
          ...(typeof args.words === 'string' ? { words: args.words } : {}),
          ...(typeof args.place === 'string' ? { place: args.place } : {}),
          ...(typeof args.hand === 'string' ? { hand: args.hand } : {}),
        }),
      },
      {
        name: 'hand_progress',
        description: '看看交给手的活做得怎么样了（最近几件）。对方问"弄得怎么样了""好了没"时用。',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        execute: async () => ({ text: await this.progress() }),
      },
    ]
  }
}
