/**
 * The small brain of the pet that does not chat (docs/实施计划.md, step 3;
 * docs/独立安装包设计.md): everything she does without DSH and without a
 * model. A body connects to it with the same protocol it speaks to DSH.
 *
 * What it does: says who she is and what she wears (her 编排, compiled into
 * the look the body already knows), answers a touch with one of her written
 * lines in a bubble, says hello when she comes out and good night when the
 * quiet hours begin, lets chance scenes come up, plays her opening clip,
 * puts 设计包 in (looked at first), switches between characters, and keeps
 * where the body shows her.
 *
 * What it does not: a model, conversation, voice, listening, memory, skins.
 * There is no network in here at all.
 *
 * The home has the same layout as dsh-her's own (`characters/`, `packs/`,
 * `library/`, `looks/`), so the body finds what to show where it always did.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadCharacter, saveCharacter, type Character } from '../core/character.ts'
import { cleanIntro, introPixel, type IntroSettings } from '../core/intro.ts'
import { loadLines, type WrittenLines } from '../core/lines.ts'
import { herPaths, type HerPaths } from '../core/paths.ts'
import { FALLBACK_LINES, touchClip, TouchTracker } from '../core/touch.ts'
import { DEFAULT_VOICE, serviceOf, VOICES, voiceName } from '../core/voices.ts'
import { speakable } from '../core/speakable.ts'
import { EdgeVoice } from '../voice/edge.ts'
import { Characters, type CharacterCard } from '../engine/characters.ts'
import { DesignPacks, type DesignChoice, type DesignPreview, type InstalledDesign } from '../engine/design-packs.ts'
import { Library } from '../engine/library.ts'
import { Pixels } from '../engine/pixels.ts'
import { Skins } from '../engine/skins.ts'
import { compileStage, readPlay, STAGE_LOOK, STAGE_LOOK_ID, writePlay } from '../engine/stage-play.ts'
import { StageStore } from '../engine/stage-store.ts'
import { useFfmpeg } from '../pack/media.ts'
import { listPacks } from '../pack/settings.ts'
import type { Scene, When } from '../pack/stage.ts'
import { PROTOCOL_VERSION, type BarColors, type BodyMessage, type BrainMessage, type DeskPlaces, type LookView, type PackSummary } from '../protocol/index.ts'
import { planDesign } from '../core/design-pack.ts'
import { parseSkin } from '../core/skin.ts'
import { readZip } from '../core/zip.ts'
import { BrainServer, type BodyClient, type Discovery } from '../server/brain-server.ts'
import { findClaude } from '../engine/brains/claude-code.ts'
import { findAcp, listAcpModels } from '../engine/brains/acp.ts'
import { keyNameOf, listModels, pickModel, PROVIDERS, providerOf } from '../engine/brains/providers.ts'
import type { FrontBrain } from '../engine/front-brain.ts'
import { Secrets } from '../voice/secrets.ts'
import { baseOf, cleanBrainChoice, makeBrain, PetChat, type BrainChoice } from './pet-chat.ts'
import { PetListen, type ListenState } from './pet-listen.ts'
import { cleanHands, type HandsSettings } from './hands.ts'
import type { HerTool } from '../engine/her-tools.ts'
import { PetGallery, type PetEntry } from '../engine/pets.ts'

/** The models the chosen brain offers (read when the settings window asks), for the choice they were read for. */
export interface BrainModels {
  for: string
  list: Array<{ value: string; name: string }>
  current?: string
  loading?: boolean
  error?: string
}

/** "试一下": one sentence from the chosen brain, how long it took, or why not. */
export interface BrainTry {
  for: string
  running?: boolean
  ok?: boolean
  ms?: number
  text?: string
  error?: string
}

/** A service in the settings window's list. */
export interface ProviderView {
  id: string
  name: string
  line: string
  keyUrl?: string
  recommended?: string
  local?: boolean
}

/** Which brain a choice is (its model aside): what models and a try were for. */
export const brainKey = (choice: BrainChoice): string => JSON.stringify([choice.kind, choice.kind === 'api-key' ? choice.provider ?? '' : '', choice.kind === 'api-key' && providerOf(choice.provider) === undefined ? choice.base ?? '' : ''])

/** The id the list of characters is built around when nobody has come in yet. */
const NOBODY = 'nobody'
const NO_ONE: Character = { name: '', persona: '', callYou: '', pronoun: 'TA', voice: { id: DEFAULT_VOICE, speed: 1 }, onboarded: false }
/** A body that reconnects (sleep, a restart) is not greeted again at once. */
const HELLO_EVERY_MS = 30 * 60_000
const TICK_MS = 60_000
/** A bubble stays long enough to be read. */
const bubbleMs = (text: string): number => Math.max(3000, 1500 + [...text].length * 260)

export interface PetSettings {
  /** Where the body shows her; undefined until the body has said. */
  wallpaper?: boolean
  overlay?: boolean
  tray?: boolean
  holdKey?: boolean
  petScale?: number
  /** She is switched off (no window). */
  off: boolean
  /** Her quiet hours, minutes from midnight; may run past midnight. Good night is said when they begin. */
  quietFrom: number
  quietTo: number
  /** The day she last said good night (YYYY-MM-DD). */
  nightDay?: string
  /** Who she talks with (pet-chat.ts): nobody until the user chooses. */
  brain: BrainChoice
  /** Her voice out loud when she talks (Edge); off: words only. */
  voice: boolean
  /** She takes on work through agent-autoloop (autoloop.ts); off by default while it is being built. */
  loop: boolean
}

export const DEFAULT_PET: PetSettings = { off: false, quietFrom: 23 * 60 + 30, quietTo: 8 * 60 + 30, brain: { kind: 'none' }, voice: true, loop: false }

export function cleanPet(value: unknown): PetSettings {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const minutes = (x: unknown, fallback: number) => (typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < 24 * 60 ? x : fallback)
  const out: PetSettings = { off: v.off === true, quietFrom: minutes(v.quietFrom, DEFAULT_PET.quietFrom), quietTo: minutes(v.quietTo, DEFAULT_PET.quietTo), brain: cleanBrainChoice(v.brain), voice: v.voice !== false, loop: v.loop === true }
  for (const key of ['wallpaper', 'overlay', 'tray', 'holdKey'] as const) if (typeof v[key] === 'boolean') out[key] = v[key]
  if (typeof v.petScale === 'number' && Number.isFinite(v.petScale)) out.petScale = Math.min(3, Math.max(0.3, v.petScale))
  if (typeof v.nightDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.nightDay)) out.nightDay = v.nightDay
  return out
}

const dayOf = (at: Date): string => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`

export interface PetBrainOptions {
  /** Her home: `characters/`, `packs/`, `library/`, `looks/` and this brain's own files. */
  home: string
  /** The engine's version, for a 设计包 that wants a newer one. */
  version: string
  preferredPort?: number
  /** The ffmpeg to make clips out of pictures with (the body app ships one); the one on PATH when not given. */
  ffmpeg?: string
  log?: (entry: Record<string, unknown>) => void
  now?: () => number
  random?: () => number
  /** How long after a body is welcomed she comes out (her opening clip, hello); the body needs a moment to draw her. */
  comeOutAfterMs?: number
  /** For tests: the brain she talks with, instead of the one chosen. */
  chatBrain?: FrontBrain
  /** Where her API key is kept (the keychain on a Mac); tests give a folder. */
  secrets?: Secrets
  /** The recognizer's process file (the body's dist/asr-worker.cjs); src/voice/worker.ts when not given. */
  listenWorker?: string
  /** Something the settings window shows changed by itself (listening downloading, ready). */
  changed?: () => void
  /** For tests: listening without downloading anything. */
  listen?: PetListen
  /** For tests: never install the voice tool (edge-tts) in the background. */
  noVoiceInstall?: boolean
  /** For tests: the voice tool, instead of `<home>/edge-tts` or one this computer already has. */
  edge?: EdgeVoice
  /** For tests: where the ready-made pets are listed (docs/默认宠物设计.md). */
  pets?: PetGallery
}

/** What the small settings window shows. */
export interface PetState {
  /** Nobody yet: a 设计包 has to come in first. */
  empty: boolean
  character?: { cid: string; name: string }
  characters: CharacterCard[]
  designs: InstalledDesign[]
  /** Her 编排: on, and what of it could not be played. */
  stage: { has: boolean; playing: boolean; notes: string[] }
  lines: { touch: boolean; hello: number; night: number }
  settings: PetSettings
  intro: IntroSettings
  /** What the opening clip is called (a 像素动画's name rather than its id). */
  introName?: string
  bodies: number
  /** Talking with her: the brain chosen, whether Claude Code is on this computer, whether a key is kept. */
  chat: {
    choice: BrainChoice
    claude: boolean
    /** dsh and OpenCode found on this computer. */
    found: { dsh: boolean; opencode: boolean }
    /** A key kept for the service chosen. */
    key: boolean
    voice: boolean
    first?: FirstView
    providers: ProviderView[]
    models?: BrainModels
    tried?: BrainTry
  }
  /** Hearing you: downloaded or not, how far, ready. */
  listen: ListenState
  /** Her voice: which Edge voice, how fast, and whether the tool that speaks is there yet. */
  herVoice: HerVoiceView
  /** Her design's colours (the settings window wears them too); null: the app's own. */
  colors: BarColors | null
  /** Ready-made pets (docs/默认宠物设计.md): the list as last read, which are in already, the one downloading. */
  pets: PetsView
}

/** A ready-made pet as the settings window shows it: `cid` when it is in already. */
export type PetCard = PetEntry & { cid?: string }

export interface PetsView {
  list: PetCard[]
  downloading?: { id: string; done: number; total: number }
  /** The last download that failed, and why. */
  failed?: { id: string; error: string }
}

/** Her voice as the settings window shows it. */
export interface HerVoiceView {
  id: string
  speed: number
  /** The edge-tts tool: there, being installed (the first time), or not installed. */
  tool: { status: 'missing' | 'installing' | 'ready' | 'failed'; error?: string }
  /** Her 设计包 chose a voice this app cannot use (a paid or local one): its name; she speaks with `id` instead. */
  designed?: string
}

/** Her speaking first (src/engine/initiative.ts), as the settings window shows it. */
export interface FirstView {
  on: boolean
  perDay: number
  /** How many times she spoke first today. */
  today: number
  focus: boolean
  /** Why she is quiet right now, in plain words. */
  why?: string
  last?: { text: string; at: number }
}

export class PetBrain {
  readonly paths: HerPaths
  private readonly options: PetBrainOptions
  private readonly now: () => number
  private readonly random: () => number
  private readonly people: Characters
  private readonly library: Library
  private readonly pixels: Pixels
  private readonly designs: DesignPacks
  private server: BrainServer | undefined
  private timer: NodeJS.Timeout | undefined
  private settings: PetSettings
  private tracker = new TouchTracker()
  private bodyPack: PackSummary | undefined
  private bodyLook: LookView | undefined
  private stageNotes: string[] = []
  /** Her 编排 is written as a look the body can show. */
  private dressed = false
  private helloAt = 0
  private readonly randomNext = new Map<string, number>()
  private chosenUntil = 0
  private actId = 0
  /** Talking with her, while a brain is chosen and someone is here. */
  private chat: PetChat | undefined
  private readonly secrets: Secrets
  /** Whether a key is kept, by where it is kept. */
  private readonly keys = new Map<string, boolean>()
  private brainModels: BrainModels | undefined
  private brainTry: BrainTry | undefined
  readonly listen: PetListen
  /** Her voice tool (edge-tts), installed by itself the first time it is needed. */
  private readonly edge: EdgeVoice
  private readonly pets: PetGallery
  private petLoad: { id: string; done: number; total: number } | undefined
  private petFailed: { id: string; error: string } | undefined
  /** Performances asked of the body, waiting for it to say they are done. */
  private readonly pendingActs = new Map<string, (result: { ok: boolean; reason?: string }) => void>()

  constructor(options: PetBrainOptions) {
    this.options = options
    this.now = options.now ?? Date.now
    this.random = options.random ?? Math.random
    this.paths = herPaths(options.home)
    mkdirSync(this.paths.root, { recursive: true })
    if (options.ffmpeg !== undefined) useFfmpeg(options.ffmpeg)
    this.people = new Characters(this.paths.root, this.paths.characters, { cid: NOBODY, name: '' })
    this.library = new Library(this.paths.root)
    this.pixels = new Pixels(this.paths.root)
    this.settings = cleanPet(this.readJson('pet.json'))
    this.secrets = options.secrets ?? new Secrets(this.paths.root)
    this.checkKey()
    this.designs = new DesignPacks({
      home: this.paths.root, charactersDir: this.paths.characters, version: options.version,
      library: this.library, skins: new Skins(this.paths.root), people: this.people,
      current: () => this.current(),
      intro: () => { const intro = this.intro(); return { ...(intro.source === 'skin' ? {} : { source: intro.source }), when: intro.when } },
      setIntro: (source, when) => this.saveIntro({ ...this.intro(), on: true, source, when }),
      pixels: this.pixels,
      // Nothing here looks at materials against the spec: that is the designer's page in dsh-her.
      examine: () => {},
    })
    this.edge = options.edge ?? new EdgeVoice(join(this.paths.root, 'edge-tts'))
    this.pets = options.pets ?? new PetGallery({ dir: join(this.paths.root, 'pets'), log: entry => this.log(entry) })
    this.listen = options.listen ?? new PetListen({
      dir: join(this.paths.root, 'listen'),
      ...(options.listenWorker === undefined ? {} : { worker: options.listenWorker }),
      changed: () => {
        // Ready: her talk bar shows the button to hold.
        this.chat?.broadcastTalk()
        this.options.changed?.()
      },
      log: entry => this.log(entry),
    })
  }

  // ── files ───────────────────────────────────────────────────────────────

  private readJson(name: string): unknown {
    try {
      return JSON.parse(readFileSync(join(this.paths.root, name), 'utf8'))
    } catch {
      return undefined
    }
  }

  private writeJson(name: string, value: unknown): void {
    mkdirSync(this.paths.root, { recursive: true })
    writeFileSync(join(this.paths.root, name), `${JSON.stringify(value)}\n`)
  }

  private log(entry: Record<string, unknown>): void {
    this.options.log?.({ at: new Date(this.now()).toISOString(), ...entry })
  }

  private saveSettings(change: Partial<PetSettings>): void {
    this.settings = cleanPet({ ...this.settings, ...change })
    this.writeJson('pet.json', this.settings)
  }

  private intro(): IntroSettings {
    return cleanIntro(this.readJson('intro.json'))
  }

  private introName(): { introName?: string } {
    const intro = this.intro()
    if (intro.source === 'skin') return {}
    const pixel = introPixel(intro)
    if (pixel === undefined) return { introName: intro.source }
    const name = this.pixels.list().find(p => p.id === pixel)?.name
    return name === undefined ? {} : { introName: `${name}（像素动画）` }
  }

  private saveIntro(intro: IntroSettings): void {
    this.writeJson('intro.json', intro)
  }

  // ── who she is ──────────────────────────────────────────────────────────

  /** The character of now; `NOBODY` with an empty character before any 设计包 came in. */
  private current(): { cid: string; dir: string; character: Character } {
    const cid = this.people.active()
    const dir = join(this.paths.characters, cid)
    return { cid, dir, character: cid === NOBODY ? NO_ONE : loadCharacter(dir, NO_ONE) }
  }

  private someone(): boolean {
    return this.people.active() !== NOBODY
  }

  private lines(): WrittenLines {
    const { dir, character } = this.current()
    return this.someone() ? loadLines(dir, character) : {}
  }

  private characters(): CharacterCard[] {
    return this.people.list().filter(c => c.cid !== NOBODY)
  }

  // ── what she wears ──────────────────────────────────────────────────────

  /** Her 编排 as the look the body knows; what could not be played is kept in words. */
  private dress(): boolean {
    this.stageNotes = []
    if (!this.someone()) return false
    const { dir } = this.current()
    if (!readPlay(dir).on) return false
    const { stage, problems } = new StageStore(dir).load()
    if (stage === undefined) {
      this.stageNotes = problems
      return false
    }
    const { look, notes } = compileStage(stage, this.paths.root, this.paths.packs, this.library, listPacks(this.paths.packs).map(p => p.packId))
    this.stageNotes = notes
    this.log({ event: 'stage', action: 'play', notes: notes.length, shown: look !== undefined })
    return look !== undefined
  }

  private broadcast(message: BrainMessage): void {
    this.server?.broadcast(message)
  }

  private bubble(text: string): void {
    this.broadcast({ t: 'bubble', cid: this.current().cid, text, ttlMs: bubbleMs(text) })
  }

  private pick(lines: string[] | undefined): string | undefined {
    return lines === undefined || lines.length === 0 ? undefined : lines[Math.floor(this.random() * lines.length)]
  }

  // ── a body ──────────────────────────────────────────────────────────────

  private places(): DeskPlaces | undefined {
    const { wallpaper, overlay } = this.settings
    return wallpaper === undefined || overlay === undefined ? undefined : { wallpaper, overlay }
  }

  private welcome(client: BodyClient): BrainMessage {
    this.bodyPack = client.hello.packs[0] ?? this.bodyPack
    const { cid, character } = this.current()
    const places = this.places()
    const { tray, holdKey, petScale } = this.settings
    if (this.someone() && !this.settings.off) {
      // What she wears was written when this brain started (start()), before any body could look for it.
      if (this.dressed) setTimeout(() => client.send({ t: 'pack.use', packId: STAGE_LOOK_ID }), 300)
      this.people.dressed('desktop')
      setTimeout(() => this.comeOut(client), this.options.comeOutAfterMs ?? 1500)
    }
    return {
      t: 'welcome',
      v: PROTOCOL_VERSION,
      sessionId: '',
      characters: this.someone() ? [{ cid, name: character.name, mode: 'overlay' }] : [],
      // No brain to talk to: the microphone is only ever held, and nothing answers it.
      config: {
        mic: 'push-to-talk', bargeIn: false, focus: this.chat?.initiative.focused ?? false, off: this.settings.off,
        ...(places === undefined ? {} : { places }),
        ...(tray === undefined ? {} : { tray }),
        ...(holdKey === undefined ? {} : { holdKey }),
        ...(petScale === undefined ? {} : { petScale }),
        colors: this.colors(),
      },
    }
  }

  /** The colours of her bubble and talk bar from a 设计包's skin, if it has them. */
  private skinColors(token: string): BarColors | undefined {
    try {
      const { plan } = planDesign(readZip(readFileSync(join(this.paths.root, 'uploads', 'designs', `${token}.zip`))))
      const file = plan?.skinFiles.find(f => f.name === 'skin.json')
      if (plan === undefined || file === undefined) return undefined
      const { skin } = parseSkin(JSON.parse(new TextDecoder().decode(file.data)), 'design', plan.skinFiles.map(f => f.name))
      return skin?.bar === undefined || Object.keys(skin.bar).length === 0 ? undefined : skin.bar
    } catch {
      return undefined
    }
  }

  /** The colours of the character of now (null: the body's own). */
  private colors(): BarColors | null {
    if (!this.someone()) return null
    const saved = this.readJson(join('characters', this.current().cid, 'colors.json')) as BarColors | undefined
    return saved !== undefined && typeof saved === 'object' && saved !== null ? saved : null
  }

  /** She comes out on a body: her opening clip when its time has come, then a word of hello. */
  private comeOut(client: BodyClient): void {
    const intro = this.intro()
    // A 像素动画 goes as its code (the body draws it in its sandboxed player); a clip as its file.
    const pixel = introPixel(intro)
    const code = pixel === undefined ? undefined : this.pixels.code(pixel)
    const path = pixel !== undefined || intro.source === 'skin' ? undefined : this.library.path('intro', intro.source)
    const today = dayOf(new Date(this.now()))
    let played = false
    if ((path !== undefined || code !== undefined) && intro.on && !(intro.when === 'daily' && intro.lastDay === today)) {
      client.send(code === undefined ? { t: 'intro', path: path! } : { t: 'intro', path: '', pixel: { code, look: intro.look } })
      this.saveIntro({ ...intro, lastDay: today })
      played = true
      this.log({ event: 'intro', ...(pixel === undefined ? {} : { pixel }) })
    }
    if (this.now() - this.helloAt < HELLO_EVERY_MS) return
    const line = this.pick(this.lines().hello)
    if (line === undefined) return
    this.helloAt = this.now()
    // After the clip, not over it.
    setTimeout(() => this.bubble(line), played ? 4000 : 0)
    this.log({ event: 'hello', line })
  }

  /** What you said while holding to talk: into words, then like what you type. */
  private heard(uttId: string, format: string, audio: Uint8Array | undefined): void {
    if (!this.someone()) return
    const cid = this.current().cid
    if (!this.listen.ready) {
      this.broadcast({ t: 'heard', cid, uttId, text: '' })
      const s = this.listen.state()
      this.bubble(s.state === 'downloading' ? '（还在下载听写用的东西，下好了就能听见你了。）'
        : s.state === 'loading' ? '（马上就能听见了，再说一次？）'
          : s.state === 'unsupported' ? '（这台电脑上我还听不见，打字和我说吧。）'
            : '（要听见你说话，先在设置 → 声音里打开"听你说话"。）')
      return
    }
    if (audio === undefined) {
      this.broadcast({ t: 'heard', cid, uttId, text: '' })
      return
    }
    const rate = Number(/@(\d+)k/.exec(format)?.[1] ?? 16) * 1000
    this.listen.recognize(audio, rate).then(({ text, ms }) => {
      this.log({ event: 'heard', chars: [...text].length, asrMs: ms })
      this.broadcast({ t: 'heard', cid, uttId, text })
      if (text.trim() === '') return
      if (this.answerTyped(text)) return
      const chat = this.ensureChat()
      if (chat !== undefined) chat.hear(text, 'voice')
      else this.bubble('（听见了，可我还不会聊天：在设置 → 聊天里给我接一个大脑。）')
    }, (error: Error) => {
      this.broadcast({ t: 'heard', cid, uttId, text: '' })
      this.bubble(`（我没听清：${error.message}）`)
    })
  }

  private onMessage(client: BodyClient, message: BodyMessage, audio?: Uint8Array): void {
    switch (message.t) {
      case 'touch':
        this.touched(message)
        break
      case 'off.set':
        this.setOff(message.off)
        break
      case 'body.prefs':
        this.saveSettings({ wallpaper: message.places.wallpaper, overlay: message.places.overlay, tray: message.tray, holdKey: message.holdKey, ...(message.petScale === undefined ? {} : { petScale: message.petScale }) })
        break
      case 'pack.list':
        this.bodyPack = message.packs.find(p => p.packId === message.active) ?? this.bodyPack
        break
      case 'look.state':
        this.bodyLook = message.look ?? undefined
        break
      case 'user.text': {
        // An answer to the question she is waiting on goes back to the loop, not into the conversation.
        if (this.answerTyped(message.text)) break
        const chat = this.ensureChat()
        if (chat !== undefined) chat.hear(message.text)
        // No brain chosen: say so rather than seem broken.
        else if (this.someone()) this.bubble('（我现在还不会聊天：在设置 → 聊天里给我接一个大脑。）')
        break
      }
      case 'user.utterance':
        this.heard(message.uttId, message.format, audio)
        break
      case 'interrupt':
        this.chat?.interrupted(message.uid, message.seq, message.playedMs)
        break
      case 'presence':
        this.presence(message.state)
        break
      case 'focus.set':
        this.chat?.initiative.setFocus(message.on ? 'span' : 'off')
        break
      case 'talk.get': {
        const chat = this.ensureChat()
        if (chat !== undefined) client.send({ t: 'talk', ...chat.talkView() })
        break
      }
      case 'act.done':
        this.pendingActs.get(message.id)?.({ ok: message.ok, ...(message.reason === undefined ? {} : { reason: message.reason }) })
        this.pendingActs.delete(message.id)
        break
      default:
        // Everything else belongs to a brain that talks.
        break
    }
  }

  private touched(message: Extract<BodyMessage, { t: 'touch' }>): void {
    if (!this.someone() || this.settings.off) return
    const part = message.part === 'head' ? 'head' : 'body'
    const kind = message.kind === 'long' ? 'long' : 'tap'
    const { cid } = this.current()
    const clip = touchClip(this.bodyPack, part)
    if (clip !== undefined && 'act' in clip) this.broadcast({ t: 'act', cid, id: `touch-${++this.actId}`, action: clip.act })
    else if (clip !== undefined) this.broadcast({ t: 'emotion', cid, emotion: clip.emotion })
    const mood = this.tracker.next(part, kind, this.now())
    if (mood === undefined) return
    const line = this.tracker.pick((this.lines().touch ?? FALLBACK_LINES)[mood], this.random)
    if (line === undefined) return
    const chat = this.ensureChat()
    // With a brain, out loud and noted for her next turn; without one, a bubble.
    if (chat !== undefined) {
      const where = kind === 'long' ? '摸了摸你的头' : part === 'head' ? '点了点你的头' : '戳了你一下'
      chat.sayOwnLine(line, `（备注：对方刚才${where}，你说了"${line}"。）`)
    } else this.bubble(line)
    this.log({ event: 'touch', part, kind, line })
  }

  // ── time ────────────────────────────────────────────────────────────────

  /** Every minute: good night when the quiet hours begin, scenes that come up by chance, and whether she says something first. */
  tick(): void {
    if (!this.someone() || this.settings.off) return
    this.ensureChat()?.initiative.tick(new Date(this.now()))
    const at = new Date(this.now())
    const minute = at.getHours() * 60 + at.getMinutes()
    const today = dayOf(at)
    // Within a few minutes of the beginning, so a tick that ran late still says it; once a day.
    const since = (minute - this.settings.quietFrom + 24 * 60) % (24 * 60)
    if (since < 5 && this.settings.nightDay !== today && (this.server?.bodies.length ?? 0) > 0) {
      const line = this.pick(this.lines().night)
      this.saveSettings({ nightDay: today })
      if (line !== undefined) {
        this.bubble(line)
        this.log({ event: 'night', line })
      }
    }
    this.chance()
  }

  /** "隔一会儿随机": a scene of her 编排 whose time has come comes up, when the body's look has it. */
  private chance(): void {
    const { dir } = this.current()
    if (!readPlay(dir).on) return
    const { stage } = new StageStore(dir).load()
    if (stage === undefined) return
    const now = this.now()
    const hold = (scene: Scene) => (scene.hold === 'once' ? 60_000 : typeof scene.hold === 'object' ? scene.hold.minutes * 60_000 : 15 * 60_000)
    for (const scene of stage.scenes.slice(1)) {
      const random = scene.off === true ? undefined : scene.when?.find((w): w is Extract<When, { on: 'random' }> => w.on === 'random')
      if (random === undefined) {
        this.randomNext.delete(scene.id)
        continue
      }
      const [low, high] = random.everyMinutes
      const wait = () => (low + this.random() * (high - low)) * 60_000
      const due = this.randomNext.get(scene.id)
      if (due === undefined) this.randomNext.set(scene.id, now + wait())
      else if (now >= due && now >= this.chosenUntil) {
        this.chosenUntil = now + hold(scene)
        this.randomNext.set(scene.id, this.chosenUntil + wait())
        if (this.bodyLook?.id === STAGE_LOOK && this.bodyLook.scenes.some(s => s.id === scene.id)) this.broadcast({ t: 'look.set', go: scene.id })
        this.log({ event: 'stage', action: 'enter', scene: scene.id, why: 'random' })
      }
    }
  }

  // ── running ─────────────────────────────────────────────────────────────

  async start(): Promise<Discovery> {
    const server = new BrainServer({
      tokenFile: join(this.paths.root, 'token'),
      discoveryFile: this.paths.discovery,
      ...(this.options.preferredPort === undefined ? {} : { preferredPort: this.options.preferredPort }),
      welcome: client => this.welcome(client),
      message: (client, message, audio) => this.onMessage(client, message, audio),
      logger: { info: () => {}, warn: text => this.log({ event: 'body-message', error: text }) },
    })
    // Pictures of her 编排 become clips here (ffmpeg, it can take a while): done before a body is let in.
    try {
      this.dressed = this.dress()
    } catch (error) {
      this.dressed = false
      this.stageNotes = [`编排没能放上去：${(error as Error).message}`]
      this.log({ event: 'stage', error: (error as Error).message })
    }
    const discovery = await server.start()
    this.server = server
    this.timer = setInterval(() => this.tick(), TICK_MS)
    this.timer.unref()
    this.log({ event: 'start', url: discovery.url, someone: this.someone() })
    // Listening downloaded before: loaded in the background (once; it stays across a change of who she is).
    void this.listen.start()
    return discovery
  }

  /** Quit: everything, listening's process too. */
  async stop(): Promise<void> {
    await this.stopServing()
    this.listen.stop()
  }

  /** Download what listening needs (about 170 MB), after you agreed in the settings window. */
  async installListen(): Promise<void> {
    await this.listen.install()
  }

  removeListen(): void {
    this.listen.remove()
    this.chat?.broadcastTalk()
  }

  private async stopServing(): Promise<void> {
    clearInterval(this.timer)
    this.timer = undefined
    const chat = this.chat
    this.chat = undefined
    await chat?.dispose()
    for (const settle of this.pendingActs.values()) settle({ ok: false, reason: 'no body' })
    this.pendingActs.clear()
    const server = this.server
    this.server = undefined
    await server?.stop()
  }

  /** She is someone else, or wears something else: bodies are let go and come back to a new welcome. */
  private async again(): Promise<void> {
    if (this.server === undefined) return
    this.bodyLook = undefined
    this.randomNext.clear()
    this.chosenUntil = 0
    this.helloAt = 0
    this.tracker = new TouchTracker()
    await this.stopServing()
    await this.start()
  }

  // ── the settings window ─────────────────────────────────────────────────

  state(): PetState {
    const someone = this.someone()
    const { cid, dir, character } = this.current()
    const lines = this.lines()
    return {
      empty: !someone,
      ...(someone ? { character: { cid, name: character.name } } : {}),
      characters: this.characters(),
      designs: this.designs.installed(),
      stage: { has: someone && new StageStore(dir).load().stage !== undefined, playing: someone && readPlay(dir).on, notes: this.stageNotes },
      lines: { touch: lines.touch !== undefined, hello: lines.hello?.length ?? 0, night: lines.night?.length ?? 0 },
      settings: this.settings,
      intro: this.intro(),
      ...this.introName(),
      bodies: this.server?.bodies.length ?? 0,
      chat: this.chatView(),
      listen: this.listen.state(),
      herVoice: this.herVoice(),
      colors: this.colors(),
      pets: this.petsView(),
    }
  }

  // ── ready-made pets (docs/默认宠物设计.md) ─────────────────────────────────

  private petsView(): PetsView {
    const here = new Set(this.characters().map(c => c.cid))
    const designs = this.designs.installed()
    const list = this.pets.cached().map(pet => {
      const cid = designs.find(d => d.id === pet.id && d.cid !== undefined && here.has(d.cid))?.cid
      return cid === undefined ? pet : { ...pet, cid }
    })
    return { list, ...(this.petLoad === undefined ? {} : { downloading: this.petLoad }), ...(this.petFailed === undefined ? {} : { failed: this.petFailed }) }
  }

  /** Read the list (at most once a day; the window asks when it shows it). */
  async loadPets(): Promise<void> {
    await this.pets.list()
  }

  /** A pet's picture, as a `data:` URL. */
  petPicture(id: string): Promise<string | undefined> {
    return this.pets.picture(id)
  }

  /** Download a pet's `.her` (checked); its bytes go the way of any 设计包 (previewDesign). One at a time. */
  async downloadPet(id: string): Promise<Uint8Array> {
    if (this.petLoad !== undefined) throw new Error('正在下载另一套，等它下完')
    const pet = this.pets.cached().find(p => p.id === id)
    if (pet === undefined) throw new Error('没有这一套')
    this.petFailed = undefined
    this.petLoad = { id, done: 0, total: pet.size }
    this.options.changed?.()
    let shown = 0
    try {
      return await this.pets.download(id, (done, total) => {
        this.petLoad = { id, done, total }
        // The window follows it; not on every chunk.
        if (done - shown > total / 50 || done === total) {
          shown = done
          this.options.changed?.()
        }
      })
    } catch (error) {
      this.petFailed = { id, error: (error as Error).message }
      this.log({ event: 'pet-download', id, error: (error as Error).message.slice(0, 200) })
      throw error
    } finally {
      this.petLoad = undefined
      this.options.changed?.()
    }
  }

  private firstView(): { first?: FirstView } {
    const chat = this.ensureChat()
    if (chat === undefined) return {}
    const view = chat.initiative.view(new Date(this.now()))
    return { first: { on: view.settings.on, perDay: view.settings.perDay, today: view.today, focus: view.focus.on, ...(view.why === undefined ? {} : { why: view.why }), ...(view.last === undefined ? {} : { last: view.last }) } }
  }

  /** Whether she speaks first, and at most how often a day. */
  setFirst(change: { on?: boolean; perDay?: number }): void {
    const chat = this.ensureChat()
    if (chat === undefined) throw new Error('先选她用谁的脑子')
    chat.initiative.setSettings(change)
  }

  /** Have her say something of her own now (the settings window's 试一下). */
  async tryFirst(): Promise<string> {
    const chat = this.ensureChat()
    if (chat === undefined) throw new Error('先选她用谁的脑子')
    return chat.initiative.tryNow()
  }

  /** Whether you are at the computer: she may speak first when you come back (with a brain), or greet you (without one). */
  private lastPresence: 'active' | 'idle' | 'away' | undefined
  private presence(state: 'active' | 'idle' | 'away'): void {
    const before = this.lastPresence
    this.lastPresence = state
    const chat = this.ensureChat()
    if (chat !== undefined) {
      chat.initiative.report('desktop', state, this.now())
      return
    }
    // No brain: back after being away, one of her written hellos (not more than every half hour).
    if (before === 'away' && state === 'active' && this.someone() && !this.settings.off && !this.quietNow() && this.now() - this.helloAt >= HELLO_EVERY_MS) {
      const line = this.pick(this.lines().hello)
      if (line === undefined) return
      this.helloAt = this.now()
      this.bubble(line)
      this.log({ event: 'hello', line, why: 'back' })
    }
  }

  // ── talking ─────────────────────────────────────────────────────────────

  /** The conversation with the character of now, when a brain is chosen. */
  private ensureChat(): PetChat | undefined {
    if (!this.someone() || this.settings.brain.kind === 'none') return undefined
    if (this.chat !== undefined) return this.chat
    const { cid, dir } = this.current()
    const chat = new PetChat({
      home: this.paths.root, cid, dir,
      character: () => this.current().character,
      choice: this.settings.brain,
      secrets: this.secrets,
      voice: () => this.settings.voice,
      broadcast: message => this.broadcast(message),
      broadcastWithAudio: (message, stream, audio) => this.server?.broadcastWithAudio(message, stream, audio),
      bodyPack: () => this.bodyPack,
      playAction: action => this.playAction(action),
      off: () => this.settings.off,
      bodyHere: () => (this.server?.bodies.length ?? 0) > 0,
      listening: () => this.listen.ready,
      hands: () => this.handTools?.() ?? [],
      edge: this.edge,
      log: entry => this.log(entry),
      ...(this.options.chatBrain === undefined ? {} : { brain: this.options.chatBrain }),
    })
    if (this.settings.voice) this.prepareVoice()
    // Her quiet hours are one setting: good night and speaking first keep the same ones.
    chat.initiative.setSettings({ quietFrom: this.settings.quietFrom, quietTo: this.settings.quietTo })
    this.chat = chat
    return chat
  }

  /** A longer performance by the body (her play_action tool): done when the body says so. */
  private playAction(action: string): Promise<{ ok: boolean; reason?: string }> {
    if ((this.server?.bodies.length ?? 0) === 0) return Promise.resolve({ ok: false, reason: 'no body' })
    const id = `act-${++this.actId}`
    return new Promise(resolve => {
      const timer = setTimeout(() => { this.pendingActs.delete(id); resolve({ ok: false, reason: 'timeout' }) }, 60_000)
      timer.unref()
      this.pendingActs.set(id, result => { clearTimeout(timer); resolve(result) })
      this.broadcast({ t: 'act', cid: this.current().cid, id, action })
    })
  }

  /** Who she talks with; the conversation so far is kept by each brain. */
  async setBrain(choice: BrainChoice): Promise<void> {
    const brain = cleanBrainChoice(choice)
    this.saveSettings({ brain })
    this.checkKey()
    const chat = this.chat
    this.chat = undefined
    await chat?.dispose()
  }

  /** Where the chosen service's key is kept (none: no key for this brain). */
  private keyName(): string | undefined {
    const choice = this.settings.brain
    return choice.kind === 'api-key' && providerOf(choice.provider)?.local !== true ? keyNameOf(choice.provider) : undefined
  }

  /** Find out (once per service) whether its key is kept. */
  private checkKey(): void {
    const name = this.keyName()
    if (name === undefined || this.keys.has(name)) return
    void this.secrets.has(name).then(has => {
      this.keys.set(name, has)
      this.options.changed?.()
    }, () => undefined)
  }

  /** Keep the chosen service's API key (empty: forget it). Never logged, never in a file anyone else can read. */
  async setKey(key: string): Promise<void> {
    const name = this.keyName()
    if (name === undefined) throw new Error('这个脑子不用 API key')
    await this.secrets.set(name, key)
    this.keys.set(name, key.trim() !== '')
    // A new key may see other models, or answer where the old one did not.
    this.brainModels = undefined
    this.brainTry = undefined
  }

  private chatView(): PetState['chat'] {
    const choice = this.settings.brain
    const key = brainKey(choice)
    const name = this.keyName()
    return {
      choice,
      claude: findClaude() !== undefined,
      found: { dsh: findAcp('dsh') !== undefined, opencode: findAcp('opencode') !== undefined },
      key: name === undefined ? false : this.keys.get(name) === true,
      voice: this.settings.voice,
      ...this.firstView(),
      providers: PROVIDERS.map(p => ({ id: p.id, name: p.name, line: p.line, ...(p.keyUrl === undefined ? {} : { keyUrl: p.keyUrl }), ...(p.recommended === undefined ? {} : { recommended: p.recommended }), ...(p.local === true ? { local: true } : {}) })),
      ...(this.brainModels?.for === key ? { models: this.brainModels } : {}),
      ...(this.brainTry?.for === key ? { tried: this.brainTry } : {}),
    }
  }

  /**
   * Read the models the chosen brain offers (dsh and OpenCode: from the
   * program; a service: its list). Goes on after this answers. When no model
   * is chosen yet for a service, a quick one is chosen.
   */
  loadBrainModels(): void {
    const choice = this.settings.brain
    const key = brainKey(choice)
    if (this.brainModels?.for === key && this.brainModels.loading === true) return
    this.brainModels = { for: key, list: [], loading: true }
    this.options.changed?.()
    const done = (models: BrainModels) => {
      if (brainKey(this.settings.brain) !== key) return
      this.brainModels = models
      this.options.changed?.()
    }
    const read = async (): Promise<BrainModels> => {
      if (choice.kind === 'dsh' || choice.kind === 'opencode') {
        const { models, current } = await listAcpModels({ program: choice.kind, cwd: join(this.paths.root, 'room') })
        return { for: key, list: models, ...(current === undefined ? {} : { current }) }
      }
      if (choice.kind === 'api-key') {
        const provider = providerOf(choice.provider)
        const name = this.keyName()
        const secret = name === undefined ? undefined : await this.secrets.get(name)
        if (name !== undefined && secret === undefined && choice.provider !== 'openrouter') throw new Error('先填好 API key，再读模型列表')
        const models = await listModels(baseOf(choice), secret)
        if (models.length === 0) throw new Error(provider?.local === true ? '这台电脑上的模型服务开着，但里面还没有模型' : '这个服务没有给出模型列表，可以自己填模型名')
        // Nothing chosen yet: start with a quick one.
        if (choice.model === undefined) {
          const picked = pickModel(provider, models)
          if (picked !== undefined) await this.setBrain({ ...choice, model: picked })
        }
        return { for: key, list: models.map(m => ({ value: m, name: m })) }
      }
      return { for: key, list: [] }
    }
    void read().then(done, error => {
      this.log({ event: 'brain-models', error: (error as Error).message.slice(0, 200) })
      done({ for: key, list: [], error: (error as Error).message })
    })
  }

  /** "试一下": one sentence from the chosen brain, outside her conversation. Goes on after this answers. */
  tryBrain(): void {
    const choice = this.settings.brain
    const key = brainKey(choice)
    if (this.brainTry?.for === key && this.brainTry.running === true) return
    this.brainTry = { for: key, running: true }
    this.options.changed?.()
    const room = join(this.paths.root, 'try')
    const brain = makeBrain(choice, {
      dir: room, secrets: this.secrets, prompt: () => '', context: () => '', tools: () => [],
      events: { start: () => {}, sentence: () => {}, end: () => {} }, log: entry => this.log(entry),
    })
    const name = this.someone() ? this.current().character.name : ''
    const started = this.now()
    const finish = (tried: Omit<BrainTry, 'for'>) => {
      void brain?.dispose()
      if (brainKey(this.settings.brain) !== key) return
      this.brainTry = { for: key, ...tried, ms: this.now() - started }
      this.log({ event: 'brain-try', kind: choice.kind, ok: tried.ok === true, ms: this.now() - started, ...(tried.error === undefined ? {} : { error: tried.error.slice(0, 200) }) })
      this.options.changed?.()
    }
    if (brain?.complete === undefined) {
      finish({ ok: false, error: '还没选脑子' })
      return
    }
    brain.complete(`你是${name === '' ? '一只住在桌面上的小宠物' : `「${name}」`}，说话简短亲切。`, '用一句话跟对方打个招呼，不超过二十个字。', 120)
      .then(text => finish({ ok: true, text: text.slice(0, 200) }), error => finish({ ok: false, error: (error as Error).message }))
  }

  // ── the loop's cards (her-channel.ts) ──────────────────────────────────

  private cards: { meant(text: string): { id: number; choice: number } | undefined; answer(id: number, choice: number): Promise<string> } | undefined

  /** Where answers to the loop's questions go (set when she is its channel). */
  setCards(cards: PetBrain['cards']): void {
    this.cards = cards
  }

  /** In her quiet hours now. */
  private quietNow(): boolean {
    const at = new Date(this.now())
    const minute = at.getHours() * 60 + at.getMinutes()
    const { quietFrom: from, quietTo: to } = this.settings
    return from <= to ? minute >= from && minute < to : minute >= from || minute < to
  }

  /**
   * Tell you something from the loop: out loud and noted for her brain when
   * she talks, a bubble when she does not. Not while she is switched off or in
   * her quiet hours: the question waits in her tray menu.
   */
  tellCard(words: string): boolean {
    if (!this.someone() || this.settings.off || this.quietNow()) return false
    const chat = this.ensureChat()
    if (chat !== undefined) chat.sayOwnLine(words, `（备注：你刚才替接活的程序转告了对方：「${words.replace(/\n/g, ' ')}」。对方要是回答，会直接交回去，不用你再问。）`)
    else this.broadcast({ t: 'bubble', cid: this.current().cid, text: words, ttlMs: 20_000 })
    this.log({ event: 'card-told' })
    return true
  }

  /** What you typed, when it answers the question waiting: sent back, and she says what you chose. */
  private answerTyped(text: string): boolean {
    const meant = this.cards?.meant(text)
    if (meant === undefined || this.cards === undefined) return false
    void this.cards.answer(meant.id, meant.choice).then(
      chosen => this.confirmAnswer(chosen),
      (error: Error) => this.bubble(`（${error.message}）`),
    )
    return true
  }

  /** She says what you chose (out loud when she talks). */
  confirmAnswer(chosen: string): void {
    if (!this.someone()) return
    const line = `好，就按「${chosen}」来，我交回去了。`
    const chat = this.ensureChat()
    if (chat !== undefined) chat.sayOwnLine(line, `（备注：对方选了「${chosen}」，已经交回给接活的程序。）`)
    else this.bubble(line)
  }

  setVoice(on: boolean): void {
    this.saveSettings({ voice: on })
    if (on) this.prepareVoice()
  }

  private herVoice(): HerVoiceView {
    const { id, speed } = this.current().character.voice
    const usable = serviceOf(id) === 'edge'
    const tool = this.edge.status
    return { id: usable ? id : DEFAULT_VOICE, speed, tool: { status: tool.status as HerVoiceView['tool']['status'], ...(tool.error === undefined ? {} : { error: tool.error }) }, ...(usable ? {} : { designed: voiceName(id) }) }
  }

  /** Install the voice tool now (in the background) rather than at her first sentence, which would then be silent. */
  prepareVoice(): void {
    if (this.options.noVoiceInstall === true || this.edge.bin() !== undefined || this.edge.status.status === 'installing') return
    const done = this.edge.ensure().catch(() => undefined).finally(() => this.options.changed?.())
    void done
    this.options.changed?.()
  }

  /** Her voice and how fast she talks: kept with her (her character), used from her next sentence. */
  setHerVoice(change: { id?: string; speed?: number }): void {
    if (!this.someone()) throw new Error('还没有人物')
    if (change.id !== undefined && !VOICES.some(v => v.id === change.id && v.service === 'edge')) throw new Error('没有这个声音')
    const { dir, character } = this.current()
    const speed = change.speed === undefined ? character.voice.speed : Math.min(1.6, Math.max(0.6, change.speed))
    saveCharacter(dir, { ...character, voice: { id: change.id ?? character.voice.id, speed } })
  }

  /**
   * One sentence in a voice, out loud, for choosing. She says it herself when
   * she is on the desktop and has a brain to speak through; otherwise the MP3
   * comes back for the settings window to play (nobody installed yet, no brain
   * chosen yet, or she is hidden).
   */
  async previewVoice(id: string): Promise<Uint8Array | undefined> {
    const voice = VOICES.find(v => v.id === id && v.service === 'edge')
    if (voice === undefined) throw new Error('没有这个声音')
    if (this.edge.bin() === undefined) {
      this.prepareVoice()
      throw new Error('出声用的小工具还在装（第一次要几分钟），装好了再试听')
    }
    const { character } = this.current()
    const speed = this.someone() ? character.voice.speed : 1
    const text = this.someone() ? `你好呀，我是${character.name}。以后用${voice.name}的声音和你说话，好吗？` : `你好呀，这是${voice.name}的声音。`
    const chat = this.someone() && (this.server?.bodies.length ?? 0) > 0 ? this.ensureChat() : undefined
    if (chat !== undefined) {
      await chat.preview(text, id, speed)
      return undefined
    }
    return (await this.edge.synthesize(speakable(text), id, speed)).audio
  }

  setLoop(on: boolean): void {
    this.saveSettings({ loop: on })
  }

  /** Her hands and the places they work in (hands.ts), kept in `hands.json`. */
  handsSettings(): HandsSettings {
    return cleanHands(this.readJson('hands.json'))
  }

  setHandsSettings(next: HandsSettings): HandsSettings {
    const clean = cleanHands(next)
    writeFileSync(join(this.paths.root, 'hands.json'), `${JSON.stringify(clean, null, 2)}\n`)
    return clean
  }

  private handTools: (() => HerTool[]) | undefined

  /** Her hands' tools, given by whoever runs the loop (main/standalone.ts). */
  setHandTools(tools: () => HerTool[]): void {
    this.handTools = tools
  }

  /** Look at a 设计包: nothing is written but the zip, kept for `installDesign`. */
  previewDesign(zip: Uint8Array): DesignPreview {
    return this.designs.preview(zip)
  }

  /**
   * Put a 设计包 in. Everything it has that a pet can use, unless said
   * otherwise: the character with her 编排 and materials, her opening clip;
   * never the skin (there is no DSH to wear it). She becomes the one shown.
   */
  async installDesign(token: string, choice: Partial<DesignChoice> = {}): Promise<{ record: InstalledDesign; notes: string[] }> {
    // The skin itself is for DSH's page; its colours for her bubble and talk bar are kept with her.
    const colors = this.skinColors(token)
    const { record, notes } = this.designs.apply(token, { character: true, switchTo: true, intro: true, setIntro: true, materials: true, ...choice, skin: false, wearSkin: false })
    this.log({ event: 'design-pack', action: 'install', id: record.id, cid: record.cid ?? null })
    if (record.cid !== undefined && colors !== undefined) writeFileSync(join(this.paths.characters, record.cid, 'colors.json'), `${JSON.stringify(colors, null, 2)}\n`)
    if (record.cid === undefined) notes.push('这个设计包里没有人物，只把素材放进来了')
    else if (choice.switchTo !== false) {
      this.people.use(record.cid)
      await this.again()
    }
    return { record, notes }
  }

  async useCharacter(cid: string): Promise<void> {
    if (cid === NOBODY) throw new Error('没有这个人物')
    this.people.use(cid)
    await this.again()
  }

  /** Out of the list (kept in `characters/.removed`); not the one shown now. */
  removeCharacter(cid: string): void {
    if (cid === NOBODY) throw new Error('没有这个人物')
    this.people.remove(cid)
  }

  /** Whether she follows her 编排 (off: the body keeps what it last wore). */
  async playStage(on: boolean): Promise<void> {
    if (!this.someone()) throw new Error('还没有人物')
    writePlay(this.current().dir, { on })
    await this.again()
  }

  setOff(off: boolean): void {
    this.saveSettings({ off })
    this.broadcast({ t: 'config', off })
  }

  /** Where the body shows her, and how big. */
  setPlaces(change: { wallpaper?: boolean; overlay?: boolean; tray?: boolean; petScale?: number }): void {
    this.saveSettings(change)
    const places = this.places()
    this.broadcast({
      t: 'config',
      ...(places === undefined ? {} : { places }),
      ...(this.settings.tray === undefined ? {} : { tray: this.settings.tray }),
      ...(this.settings.petScale === undefined ? {} : { petScale: this.settings.petScale }),
    })
  }

  setQuiet(quietFrom: number, quietTo: number): void {
    this.saveSettings({ quietFrom, quietTo })
    this.chat?.initiative.setSettings({ quietFrom, quietTo })
  }

  setIntro(change: { on?: boolean; when?: 'every' | 'daily' }): void {
    this.saveIntro(cleanIntro({ ...this.intro(), ...change }))
  }
}
