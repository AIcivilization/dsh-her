/**
 * 真人桌宠 talking (docs/实施计划.md step 11, docs/脑子和手设计.md): the
 * character of now with a front brain of the user's choosing — dsh,
 * OpenCode or Claude Code already set up on this computer, or an
 * OpenAI-compatible service with their own key (chosen from a list). The same conversation as in DSH (src/engine/conversation.ts):
 * you type in her talk bar, she answers sentence by sentence in a bubble and,
 * when the Edge voice is there, out loud; she can be cut off, and she
 * remembers you (her memory and tools, as in DSH).
 *
 * She hears you once listening is set up (pet-listen.ts), and speaks first
 * with the same rules as in DSH (src/engine/initiative.ts). Not yet: Ming
 * and the paid voices.
 */

import { join } from 'node:path'
import type { Character } from '../core/character.ts'
import { extractCues } from '../core/cues.ts'
import { buildSystemPrompt, memoryContext, partOfDay } from '../core/prompt.ts'
import { readingMs } from '../core/sentences.ts'
import { speakable } from '../core/speakable.ts'
import { DEFAULT_VOICE, serviceOf } from '../core/voices.ts'
import { AcpBrain } from '../engine/brains/acp.ts'
import { ApiKeyBrain, DEFAULT_BASE, DEFAULT_MODEL } from '../engine/brains/api-key.ts'
import { allowedBase, API_KEY_NAME_LEGACY, CUSTOM, keyNameOf, providerOf } from '../engine/brains/providers.ts'
import { ClaudeCodeBrain, findClaude } from '../engine/brains/claude-code.ts'
import { Conversation } from '../engine/conversation.ts'
import { Initiative } from '../engine/initiative.ts'
import { initiativePrompt, parseOpening } from '../core/initiative.ts'
import type { FrontBrain, ReplyEvents } from '../engine/front-brain.ts'
import { herTools, type HerTool } from '../engine/her-tools.ts'
import { FileMemory } from '../memory/store.ts'
import type { BrainMessage, PackSummary } from '../protocol/index.ts'
import { EdgeVoice } from '../voice/edge.ts'
import type { Secrets } from '../voice/secrets.ts'
import { SpeechQueue } from '../voice/speech-queue.ts'

/** Which brain she talks with. */
export type BrainChoice =
  | { kind: 'none' }
  | { kind: 'claude-code'; model?: string }
  | { kind: 'dsh'; model?: string }
  | { kind: 'opencode'; model?: string }
  /** A service from the list (`provider`), or "自己填" (`custom`, or none: before there was a list) with its `base`. */
  | { kind: 'api-key'; provider?: string; base?: string; model?: string }

export const API_KEY_NAME = API_KEY_NAME_LEGACY

/** Where an API choice sends her words: the service's address, or the one typed in. */
export function baseOf(choice: Extract<BrainChoice, { kind: 'api-key' }>): string {
  const provider = providerOf(choice.provider)
  return provider?.base ?? choice.base ?? DEFAULT_BASE
}
const STUCK_AFTER_MS = 30_000
const MAX_NOTES = 4
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

export function cleanBrainChoice(value: unknown): BrainChoice {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const text = (x: unknown, max: number) => (typeof x === 'string' && x.trim() !== '' ? x.trim().slice(0, max) : undefined)
  const model = text(v.model, 200)
  const withModel = model === undefined ? {} : { model }
  if (v.kind === 'claude-code') return { kind: 'claude-code', ...withModel }
  if (v.kind === 'dsh' || v.kind === 'opencode') return { kind: v.kind, ...withModel }
  if (v.kind === 'api-key') {
    const base = text(v.base, 200)
    const provider = typeof v.provider === 'string' && (v.provider === CUSTOM || providerOf(v.provider) !== undefined) ? v.provider : undefined
    return { kind: 'api-key', ...(provider === undefined ? {} : { provider }), ...(base !== undefined && allowedBase(base) && providerOf(provider) === undefined ? { base } : {}), ...withModel }
  }
  return { kind: 'none' }
}

export interface PetChatDeps {
  home: string
  cid: string
  /** Her folder: memory, room, conversation. */
  dir: string
  character: () => Character
  choice: BrainChoice
  secrets: Secrets
  /** Her voice out loud (Edge); off: words only. */
  voice: () => boolean
  broadcast: (message: BrainMessage) => void
  broadcastWithAudio: (message: BrainMessage, stream: number, audio: Uint8Array) => void
  bodyPack: () => PackSummary | undefined
  playAction: (action: string) => Promise<{ ok: boolean; reason?: string }>
  off: () => boolean
  /** A body is connected (she speaks first only to someone who can see her). */
  bodyHere: () => boolean
  /** She can hear you (pet-listen.ts): her talk bar shows the hold-to-talk button. */
  listening: () => boolean
  /** Her hands' tools (hands.ts), when she has hands: handing a job over, and how the jobs are going. */
  hands?: () => HerTool[]
  log: (entry: Record<string, unknown>) => void
  /** Her Edge voice tool (kept by the pet brain, so the settings window can show it). */
  edge: EdgeVoice
  /** For tests: a brain to use instead of making one. */
  brain?: FrontBrain
}

export class PetChat {
  readonly memory: FileMemory
  readonly conv: Conversation
  /** Her speaking first (the same rules as in DSH: src/engine/initiative.ts). */
  readonly initiative: Initiative
  private readonly deps: PetChatDeps
  private brain: FrontBrain | undefined
  private readonly speech: SpeechQueue
  private readonly edge: EdgeVoice
  private nextStream = 1
  private lines: Array<{ who: 'you' | 'her'; text: string }> = []

  constructor(deps: PetChatDeps) {
    this.deps = deps
    this.memory = new FileMemory(join(deps.dir, 'memory'))
    this.edge = deps.edge
    const { cid, broadcast } = deps
    this.speech = new SpeechQueue((text) => this.synthesize(text), {
      sentence: (uid, seq, text, audio, cues) => {
        const withCues = cues.length === 0 ? {} : { cues }
        this.conv.playing(audio?.durationMs ?? readingMs(text))
        if (audio === undefined) {
          broadcast({ t: 'speak.seg', cid, uid, seq, text, durationMs: text === '' ? 300 : readingMs(text), ...withCues })
          return
        }
        const stream = this.nextStream++
        deps.broadcastWithAudio({ t: 'speak.seg', cid, uid, seq, text, durationMs: audio.durationMs, format: audio.format, stream, ...withCues }, stream, audio.audio)
      },
      end: uid => broadcast({ t: 'speak.end', cid, uid }),
    })
    this.conv = new Conversation({
      cid,
      brain: () => this.ensureBrain(),
      speech: () => this.speech,
      speak: (uid, seq, text) => {
        if (deps.off()) return
        const performed = extractCues(text, deps.bodyPack())
        if (performed.text !== '' || performed.cues.length > 0) this.speech.say(uid, seq, performed.text, performed.cues)
      },
      broadcast,
      off: deps.off,
      log: deps.log,
      heardYou: at => this.initiative.heardYou(at),
      warm: () => {},
      beforeTurn: async text => {
        this.lines = [...this.lines, { who: 'you' as const, text }].slice(-12)
        this.broadcastTalk()
      },
      emptyReply: (_trace, outcome) => {
        const why = this.brain?.lastError
        if (outcome === 'stuck' || why === undefined) return
        broadcast({ t: 'bubble', cid, text: `（${why}）`, ttlMs: 12_000 })
      },
      replyEnded: () => {
        const reply = this.conv.finished.at(-1)
        if (reply !== undefined && reply.sentences.length > 0) {
          this.lines = [...this.lines, { who: 'her' as const, text: reply.sentences.join('') }].slice(-12)
          this.broadcastTalk()
        }
      },
      ownLine: text => {
        this.lines = [...this.lines, { who: 'her' as const, text }].slice(-12)
        this.broadcastTalk()
      },
      stuckAfterMs: STUCK_AFTER_MS,
      stuckText: '（我好像卡住了，没能开始回答。看看设置里的"聊天"？）',
      maxNotes: MAX_NOTES,
    })
    this.initiative = new Initiative({
      file: join(deps.dir, 'initiative.json'),
      dayOf: at => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`,
      ready: () => true,
      bodyHere: deps.bodyHere,
      off: deps.off,
      busy: () => this.conv.busy(),
      due: now => this.memory.due(now),
      // One small call of its own (never the conversation), with her prompt and the day's context.
      compose: async (moment, recent) => {
        const brain = this.ensureBrain()
        if (brain?.complete === undefined) return undefined
        const lastTalk = this.lines.slice(-6).map(l => `${l.who === 'you' ? '对方' : '你'}：${l.text}`)
        const answer = await brain.complete(`${this.prompt()}\n\n# 现在\n${this.context()}`, initiativePrompt(moment ?? { kind: 'company' }, recent, lastTalk), 600)
        return parseOpening(answer)
      },
      speak: text => this.conv.sayOwnLine(text, `（备注：刚才是你主动对对方说的："${text}"。）`),
      log: deps.log,
      focusChanged: on => broadcast({ t: 'config', focus: on }),
    })
  }

  /** Her voice, when it is ready; words only until then (the tool installs itself the first time). */
  private async synthesize(text: string) {
    if (!this.deps.voice()) return undefined
    const c = this.deps.character()
    const voice = serviceOf(c.voice.id) === 'edge' ? c.voice.id : DEFAULT_VOICE
    if (this.edge.bin() === undefined) {
      void this.edge.ensure().catch(() => undefined)
      return undefined
    }
    try {
      const audio = await this.edge.synthesize(speakable(text), voice, c.voice.speed)
      return { audio: audio.audio, durationMs: audio.durationMs, format: 'mp3' as const }
    } catch (error) {
      this.deps.log({ event: 'voice', error: (error as Error).message.slice(0, 200) })
      return undefined
    }
  }

  /**
   * A voice tried from the settings window: one sentence out loud in it, not
   * in the conversation, whether "她出声" is on or not.
   */
  async preview(text: string, voice: string, speed: number): Promise<void> {
    const audio = await this.edge.synthesize(speakable(text), voice, speed)
    const uid = `preview-${this.nextStream}`
    const stream = this.nextStream++
    const { cid } = this.deps
    this.deps.broadcastWithAudio({ t: 'speak.seg', cid, uid, seq: 0, text, durationMs: audio.durationMs, format: 'mp3', stream }, stream, audio.audio)
    this.deps.broadcast({ t: 'speak.end', cid, uid })
  }

  /** Who she is: changes start Claude Code again on the same conversation. */
  private prompt(): string {
    const c = this.deps.character()
    return buildSystemPrompt({ name: c.name, persona: c.persona, you: { call: c.callYou, pronoun: c.pronoun } })
  }

  /** What changes during the day: the date, and what she remembers about you. */
  private context(): string {
    const now = new Date()
    const day = `今天是 ${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日，星期${WEEKDAYS[now.getDay()]}，${partOfDay(now)}`
    const about = memoryContext({ profile: this.memory.profile(), recent: this.memory.recent(now), due: this.memory.due(now) })
    return about === '' ? day : `${day}\n${about}`
  }

  private ensureBrain(): FrontBrain | undefined {
    if (this.brain !== undefined) return this.brain
    if (this.deps.brain !== undefined) return (this.brain = this.deps.brain)
    const { choice, dir } = this.deps
    const common = {
      prompt: () => this.prompt(),
      context: () => this.context(),
      tools: () => [...herTools({ playAction: this.deps.playAction, memory: this.memory }), ...(this.deps.hands?.() ?? [])],
      events: this.conv.events,
      log: this.deps.log,
    }
    this.brain = makeBrain(choice, { dir, secrets: this.deps.secrets, ...common })
    return this.brain
  }

  /** You typed or said something. */
  hear(text: string, via: 'text' | 'voice' = 'text'): void {
    const clean = text.trim().slice(0, 2000)
    if (clean !== '') this.conv.hear(clean, via)
  }

  interrupted(uid: string, seq: number, playedMs: number): void {
    this.conv.interrupted(uid, seq, playedMs)
  }

  /** A line of her own (a touch, a hello), out loud and noted for her brain. */
  sayOwnLine(text: string, note: string): void {
    this.conv.sayOwnLine(text, note)
  }

  talkView() {
    const c = this.deps.character()
    return { name: c.name, lines: this.lines.slice(-6), segments: [], simple: true, ...(this.deps.listening() ? { mic: true } : {}) }
  }

  broadcastTalk(): void {
    this.deps.broadcast({ t: 'talk', ...this.talkView() })
  }

  async dispose(): Promise<void> {
    this.conv.cut()
    this.conv.dispose()
    await this.brain?.dispose()
    this.brain = undefined
  }
}

export interface BrainParts {
  /** Her folder: the brain's conversation and room are in it. */
  dir: string
  secrets: Secrets
  prompt: () => string
  context: () => string
  tools: () => HerTool[]
  events: ReplyEvents
  log?: (entry: Record<string, unknown>) => void
}

/** The brain for a choice (none for "不聊天"). */
export function makeBrain(choice: BrainChoice, parts: BrainParts): FrontBrain | undefined {
  const { dir, secrets, ...common } = parts
  const model = 'model' in choice && choice.model !== undefined ? { model: choice.model } : {}
  if (choice.kind === 'claude-code') return new ClaudeCodeBrain({ cwd: join(dir, 'room'), sessionFile: join(dir, 'claude-session.json'), ...model, ...common })
  if (choice.kind === 'dsh' || choice.kind === 'opencode') return new AcpBrain({ program: choice.kind, cwd: join(dir, 'room'), sessionFile: join(dir, `${choice.kind}-session.json`), ...model, ...common })
  if (choice.kind === 'api-key') {
    return new ApiKeyBrain({
      base: baseOf(choice), model: choice.model ?? DEFAULT_MODEL, keyless: providerOf(choice.provider)?.local === true,
      key: () => secrets.get(keyNameOf(choice.provider)), historyFile: join(dir, 'chat.json'), ...common,
    })
  }
  return undefined
}

/** What the settings window shows about her brain. */
export async function brainStatus(choice: BrainChoice, secrets: Secrets): Promise<{ choice: BrainChoice; claude: boolean; key: boolean }> {
  return { choice, claude: findClaude() !== undefined, key: await secrets.has(choice.kind === 'api-key' ? keyNameOf(choice.provider) : API_KEY_NAME) }
}
