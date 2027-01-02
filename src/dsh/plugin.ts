/**
 * The DSH shell: opens her session as soon as DSH's agent services are ready,
 * serves the body protocol, starts the body, and exposes `/her`. Everything
 * hangs off `ctx.effect`, so disabling or uninstalling the plugin closes her
 * session handle and the server (the body stays up and waits, asleep).
 *
 * Every reply of her session, whoever prompted it (the body's input box or
 * microphone, the DSH page, `/her`), goes to connected bodies as `speak.*`
 * sentences, each with its synthesized audio (or, without a voice, timed by
 * reading speed). Replies are live only: a body that connects later never gets
 * earlier ones replayed.
 *
 * Listening: a body sends what you said as audio; it is recognized here and
 * goes to her like typed text. When a body cuts her off (you started talking),
 * it reports how far she got; her next turn is told what you actually heard.
 *
 * Performing: the connected body's pack decides what she can do. Her prompt
 * lists it; inline tags in her reply become cues on the sentence they are in,
 * and longer performances go through her `play_action` tool, which waits for
 * the body's `act.done`.
 *
 * Memory: files under `<home>/characters/<cid>/memory/` (src/memory). She
 * writes with `remember`, reads with `recall`, and her prompt carries what she
 * knows about you, her last diary days and what has a date today or tomorrow.
 * A minute after each talk, a short note picks out of the new turns what is
 * worth keeping (as candidates), so it shows on the "她记得的事" page at once.
 * Once a day (30 minutes after you last talked, or from 23:30) a digest reads
 * the day back from her session and writes her diary page and candidates.
 *
 * Her replies are also logged with timings to `<home>/logs/stream.jsonl`.
 */

import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { basename, dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { buildSystemPrompt, cardText, DEFAULT_VOICE, extractCues, extractSounds, FALLBACK_LINES, herPaths, initiativePrompt, invalidCharacter, judgeBargeIn, loadCharacter, memoryContext, OWN_PREFIX, parseOpening, parsePersonaCard, parseTouchLines, performanceSection, personaCardPrompt, readingMs, saveCharacter, SentenceSplitter, serviceOf, SOUND_SECTION, speakable, touchClip, touchLinesPrompt, TouchTracker, withSounds, cleanSplit, lastLines, sizeText, splitReason, type Character, type Moment, type SplitSettings, type TalkLine, type TouchLines } from '../core/index.ts'
import { digestPrompt, notePrompt, parseDigest, transcriptOf } from '../memory/digest.ts'
import { dayOf, FileMemory } from '../memory/store.ts'
import { PROTOCOL_VERSION, SETTINGS_PAGES, type BodyMessage, type BrainMessage, type DeskPlaces, type LookView, type PackSummary, type SettingsPage, type TalkView, type WallpaperState, type WindowMode } from '../protocol/index.ts'
import { saveClipUses } from '../pack/load.ts'
import { listPacks, loadSettings } from '../pack/settings.ts'
import { listLooks } from '../pack/looks.ts'
import { dayOf as stageDay, emptyStage, missingMaterials, parseStage, Picker, renameMaterial, resolveStage, stageFromLook, stageFromPack, type Scene, type When } from '../pack/stage.ts'
import { inQuietHours } from '../core/initiative.ts'
import { compileStage, quietAsHours, readPlay, removeStageLook, STAGE_LOOK, STAGE_LOOK_ID, writePlay } from './stage-play.ts'
import type { LibraryRow } from './library.ts'
import { backgroundFileOf, copyMaterials, materialsLibrary, moveLibrary, moveState, introFileOf, undoMove } from './materials-move.ts'
import { safeSkinCss, Skins } from './skins.ts'
import { makeZip } from '../core/zip.ts'
import { SKIN_TEMPLATE, SKIN_TEMPLATE_SVG, skinReadme } from '../core/skin-guide.ts'
import { designTools, herLookTools, undoSvg, type DesignDeps } from './design-tools.ts'
import { DesignSession } from './design-session.ts'
import { Secrets } from '../voice/secrets.ts'
import { cleanVoices, ExternalVoices, MIMO_VOICES, SECRET_FIELDS, type PluginVoice } from '../voice/external.ts'
import { keepCloudKeyIn, readCloudKey } from '../voice/cloud-key.ts'
import { cleanIntro, introPixel, type IntroSettings } from '../core/intro.ts'
import { Pixels } from './pixels.ts'
import { PixelDrafts } from './pixel-drafts.ts'
import { PixelChats } from './pixel-chat.ts'
import { forOlderPlayers } from '../core/pixel-compat.ts'
import { checkMaterial, cleanSvg } from '../pack/material-check.ts'
import { StageStore } from './stage-store.ts'
import { Characters } from './characters.ts'
import { DesignPacks } from './design-packs.ts'
import { EXPORT_PARTS } from '../core/design-credits.ts'
import { StarterDesigns, starterCover } from './starter-designs.ts'
import { BrainServer } from '../server/brain-server.ts'
import { type AvatarView, API_BASE, apiHandlers, handle, type ApiRuntime } from './api.ts'
import { connectionState, findDevBody, launchBody, matchesBody, runningBody, stopBody, type LaunchPlan } from './body-launcher.ts'
import { compareVersions, desktopBodyExists, downloadFolder, install, installChoice, installDownloaded, installedBody, installedPlan, latestRelease, manualInstall, setInstallChoice, shouldAutoInstall, type InstallState, type ManualInstall } from './body-install.ts'
import { IDLE_IMPORT, type ImportStatus, type ReportLine } from './import-status.ts'
import { DESK_DIR, newProject, sceneDir } from '../core/workshop.ts'
import { assignClip, avatarIn, avatarOf, exampleFile, examples, exportProject, findProject, importProject, listProjects, prepareImport, projectStatus, removeProject, removeStray, saveProject } from './workshop.ts'
import { removePackOrLook } from './pack-remove.ts'
import type { HerConfig } from './config.ts'
import { HerSession, type DshServices, type ModelRoute } from './her-session.ts'
import { heardText, SpeechQueue } from '../voice/speech-queue.ts'
import { cleanScale, webShows, fileResponse, packFile, WEB_BASE, WebBody, type ShowMedia, type WebMode } from './web-body.ts'
import { saveUpload, uploadAllowed, uploadTarget } from './uploads.ts'
import { Initiative } from './initiative.ts'
import { cachePreview, fetchPresets, installPreset, previewPath, type Preset } from './presets.ts'
import { importLook, type LookRequest } from '../pack/import-look.ts'
import { importPack } from '../pack/import.ts'
import { plateIn, saveFrame } from '../pack/frame.ts'
import { makeAvatar, makeAvatarClip } from '../pack/avatar.ts'
import { ffmpegCommand, stillSize } from '../pack/media.ts'
import { ensureFfmpeg, findFfmpeg } from './ffmpeg-fetch.ts'
import { Voice } from '../voice/voice.ts'
import { httpFetch, NetError, setMirrors } from '../net.ts'
import { defaultIdleMinutes, MingVoice } from '../voice/ming.ts'
import { MING_STEPS, OwnVoices, prepareRecording } from '../voice/ming-voices.ts'

interface CommandsLike {
  register(definition: {
    name: string
    description: string
    input?: { hint: string }
    handler: (invocation: { rawInput: string }) => Promise<{ kind: 'success' | 'error'; text: string }>
  }): () => void
}

const SERVICES = ['agents', 'agentDefaultModel', 'workspaceRegistry', 'sessionTitle', 'sessionQuery', 'llm'] as const

interface LlmLike {
  stream(options: {
    provider: string
    model: string
    reasoningEffort?: string
    system?: string
    messages: Array<{ role: 'user'; content: Array<{ type: 'text'; text: string }> }>
    maxTokens?: number
  }): AsyncIterable<{ type: string; text?: string; reason?: unknown; error?: unknown; message?: unknown }>
}

/** The error a model stream chunk carries, if any (an `error` chunk, or a finish whose reason is an error). */
function chunkError(chunk: { type: string; reason?: unknown; error?: unknown; message?: unknown }): string | undefined {
  const reason = chunk.reason as { kind?: string; error?: { message?: string } } | undefined
  if (chunk.type === 'error') return String((chunk.error as { message?: string } | undefined)?.message ?? chunk.message ?? '模型出错了')
  if (reason?.kind === 'error') return reason.error?.message ?? '模型出错了'
  return undefined
}

/** What to tell you when her model failed: the likely fix, in plain words. */
export function explainModelError(message: string, model: string): string {
  if (/no API key|api[_ ]?key|401|unauthori[sz]ed/i.test(message)) return `她用的模型（${model}）没有 API key，没法回答。到「她 → 模型」换一个能用的模型，或者在 dsh 的设置里给它填上 key。`
  if (/quota|insufficient|balance|余额|429/i.test(message)) return `她用的模型（${model}）额度不够或请求太多，暂时没法回答。可以等一会儿，或在「她 → 模型」换一个。`
  if (/timeout|timed out|ECONN|network|fetch failed/i.test(message)) return `连不上她用的模型（${model}），检查一下网络，或者换一个模型。`
  return `她用的模型（${model}）出错了：${message.slice(0, 160)}`
}

/** This plugin's version, from its package.json (two folders up from src/dsh and lib/dsh alike). */
/** The first body that draws a 像素动画 as its opening clip. */
const PIXEL_BODY = '0.8.5'
const PLUGIN_VERSION = (JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as { version: string }).version

/** The newest published plugin: npm itself, or its China mirror where that cannot be reached. */
async function npmLatest(): Promise<string> {
  let failure: unknown
  for (const registry of ['https://registry.npmjs.org/', 'https://registry.npmmirror.com/']) {
    try {
      const res = await httpFetch(`${registry}dsh-her/latest`, { signal: AbortSignal.timeout(15_000) })
      if (res.ok) return (await res.json() as { version: string }).version
      failure = new Error(`HTTP ${res.status}`)
    } catch (error) {
      failure = error
    }
  }
  throw new NetError('https://registry.npmjs.org/', failure)
}

/** After a failed digest, wait this long before trying again (the model is probably not usable yet). */
const DIGEST_RETRY_MS = 60 * 60_000

/** The digest runs this long after you last talked, or from DIGEST_HOUR:DIGEST_MINUTE. */
const DIGEST_IDLE_MS = 30 * 60_000
const DIGEST_HOUR = 23
const DIGEST_MINUTE = 30
const DIGEST_CHECK_MS = 5 * 60_000
/** A note is taken once you have been quiet this long and her reply is over. */
const NOTE_QUIET_MS = 60_000
const NOTE_CHECK_MS = 15_000

const STOP_WORDS = new Set(['停', '停下', 'stop'])
const MEMORY_WORDS = new Set(['记忆', 'memory'])
const INTERRUPT_CHECK = '测打断'
const DIAGNOSE = '诊断'
const OPEN_WORD = '开口'

/** How often she looks whether to speak first. */
const INITIATIVE_CHECK_MS = 60_000
/** What she told herself about her own lines and your touches waits for your next words; only the latest few matter. */
const MAX_NOTES = 4
/** After her touch lines could not be written, not again before this. */
const TOUCH_LINES_RETRY_MS = 10 * 60_000

/** How long after DSH starts to wait for a running body before starting one. */
const LAUNCH_AFTER_MS = 3000
/** The installed body checks the release for a newer version this soon after start, then this often. */
const UPDATE_FIRST_MS = 60_000
const UPDATE_CHECK_MS = 6 * 60 * 60_000
/**
 * A turn that has not started this long after you spoke is stuck. Seen in M4:
 * an effort id the route does not accept (`off`) left her session silent with
 * no error at all.
 */
const STUCK_AFTER_MS = 20_000

/** One reply as seen from the stream, for timing and for `/her`'s answer. */
interface ReplyTrace {
  attemptId: string
  startedAt: number
  firstSentenceAt?: number
  sentences: string[]
  outcome?: string
}

/**
 * Several characters (src/dsh/characters.ts): the brain runs for the one
 * chosen, as a plugin of its own inside this one; choosing another closes
 * it (her session, voice, server, timers: everything hangs off its context)
 * and starts it again for her. The bodies find the new server by themselves.
 */
export function apply(ctx: Context, config: HerConfig): void {
  const paths = herPaths(config.home)
  const people = new Characters(paths.root, paths.characters, { cid: config.character.id, name: config.character.name })
  let fiber: { dispose: () => Promise<void> } | undefined
  let changing: Promise<void> = Promise.resolve()
  // 素材跟人物走 (docs/设计图与整体整理.md §7): the shared 素材库 handed out, once, before anyone uses it.
  try {
    const report = moveLibrary(paths.root, { cids: people.list().map(c => c.cid), active: people.active(), first: people.first })
    if (report !== undefined && Object.keys(report.moved).length > 0) ctx.logger.info(`dsh-her: 素材分给了人物 ${JSON.stringify(report.moved)}（${report.shared} 个几个人物都用）`)
  } catch (error) {
    ctx.logger.warn(`dsh-her: could not hand the 素材库 out to the characters (${(error as Error).message})`)
  }
  const start = () => {
    fiber = ctx.plugin({ name: 'dsh-her-character', apply: (inner: Context) => run(inner, config, people, switchTo) })
  }
  const switchTo = (cid: string) => {
    people.use(cid)
    changing = changing.then(async () => {
      await fiber?.dispose()
      start()
    }).catch((error: Error) => ctx.logger.warn(`dsh-her: could not change character (${error.message})`))
  }
  start()
}

function run(ctx: Context, config: HerConfig, people: Characters, switchTo: (cid: string) => void): void {
  const paths = herPaths(config.home)
  setMirrors(config.body.mirrors)
  const cid = people.active()
  const dir = join(paths.characters, cid)
  let services: DshServices | undefined
  let session: HerSession | undefined
  let server: BrainServer | undefined
  let sentAt: number | undefined
  let current: ReplyTrace | undefined
  const finished: ReplyTrace[] = []
  /** Resolves on the first sentence of the next reply. */
  let onFirstSentence: (() => void) | undefined
  let voice: Voice | undefined
  /** The local Ming voice (made with the voice) and her own Ming voices. */
  let ming: MingVoice | undefined
  const ownVoices = new OwnVoices(join(paths.root, 'voices', 'ming'))
  const usesMing = () => serviceOf(character.voice.id) === 'ming'
  let speech: SpeechQueue | undefined
  let nextStream = 1
  /** What you heard of her last cut-off reply; told to her before your next turn. */
  let cutNote: string | undefined
  let stuckTimer: NodeJS.Timeout | undefined
  const memory = new FileMemory(join(dir, 'memory'))
  /** Who she is: the "她" page's saved settings over the plugin config's defaults. */
  let character: Character = loadCharacter(dir, {
    name: config.character.name,
    persona: config.character.persona,
    callYou: '',
    pronoun: '他',
    voice: { id: config.voice.voice, speed: config.voice.speed },
    onboarded: false,
  })
  /** When you last talked to her, and the day of it (for the digest). */
  let lastTalkAt = 0
  let digesting: Promise<string> | undefined
  /** A digest that failed is not tried again before this (it ran every few minutes against a model with no key). */
  let digestRetryAt = 0
  /** The last reply that came out empty because her model failed; cleared by the next sentence she says. */
  let problem: { text: string; at: number } | undefined

  /** Write her diary page for `day` and keep what is worth keeping; a short report. */
  const digest = (day: string): Promise<string> => {
    digesting ??= runDigest(day)
      .then(report => {
        if (report.includes('失败')) digestRetryAt = Date.now() + DIGEST_RETRY_MS
        return report
      }, (error: Error) => {
        digestRetryAt = Date.now() + DIGEST_RETRY_MS
        throw error
      })
      .finally(() => { digesting = undefined })
    return digesting
  }

  /** One model call outside her session (digest, persona drafts): the whole answer as text. */
  const complete = async (system: string, user: string, maxTokens: number): Promise<string> => {
    const llm = (services as unknown as { llm?: LlmLike } | undefined)?.llm
    const target = route()
    if (llm === undefined || target === undefined) throw new Error('dsh 的模型服务还没准备好')
    let answer = ''
    for await (const chunk of llm.stream({
      provider: target.provider, model: target.model, ...(target.reasoningEffort === undefined ? {} : { reasoningEffort: target.reasoningEffort }),
      system, messages: [{ role: 'user', content: [{ type: 'text', text: user }] }], maxTokens,
    })) {
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') answer += chunk.text
      const error = chunkError(chunk)
      if (error !== undefined) throw new Error(error)
    }
    return answer.trim()
  }

  const runDigest = async (day: string): Promise<string> => {
    const id = session?.sessionId
    const query = services?.sessionQuery
    if (id === undefined || query === undefined) return '整理不了：dsh 的服务还没准备好'
    const [y, m, d] = day.split('-').map(Number) as [number, number, number]
    const start = new Date(y, m - 1, d).getTime()
    const lines = transcriptOf((await query.readSession(id)).events as Array<{ type: string; time?: number; data: unknown }>, start, start + 86_400_000)
    if (lines.length === 0) {
      memory.applyDigest(day, { diary: '', facts: [], episodes: [] }, new Date())
      return `${day} 没有聊天，不用整理`
    }
    const { facts, episodes } = memory.list()
    const prompt = digestPrompt(character.name, day, lines, facts.map(f => f.text), episodes.map(e => (e.due === undefined ? e.text : `${e.text}（${e.due}）`)), character.pronoun)
    const answer = await complete(prompt.system, prompt.user, 2000)
    const parsed = parseDigest(answer)
    if (parsed === undefined) {
      log({ event: 'digest', day, error: 'unparsable', answer: answer.slice(0, 400) })
      return `${day} 整理失败：模型没有给出能读懂的结果`
    }
    const added = memory.applyDigest(day, parsed, new Date())
    log({ event: 'digest', day, lines: lines.length, ...added })
    return `${day} 整理好了：日记 1 篇，新的候选事实 ${added.facts} 条，事件 ${added.episodes} 条`
  }

  /** Turns up to here have been noted (the daily digest still reads the whole day). */
  let notedUntil = Date.now()
  let noting: Promise<void> | undefined

  /** Note what in the turns since the last note is worth keeping; never throws. */
  const runNote = async (): Promise<void> => {
    const id = session?.sessionId
    const query = services?.sessionQuery
    if (id === undefined || query === undefined) return
    const from = notedUntil
    const to = Date.now()
    notedUntil = to
    const lines = transcriptOf((await query.readSession(id)).events as Array<{ type: string; time?: number; data: unknown }>, from, to)
    if (!lines.some(l => l.who === 'you')) return
    const now = new Date()
    const { facts, episodes } = memory.list()
    const prompt = notePrompt(character.name, dayOf(now), lines, facts.map(f => f.text), episodes.map(e => (e.due === undefined ? e.text : `${e.text}（${e.due}）`)), character.pronoun)
    const parsed = parseDigest(await complete(prompt.system, prompt.user, 800))
    if (parsed === undefined) {
      log({ event: 'note', error: 'unparsable' })
      return
    }
    log({ event: 'note', lines: lines.length, ...memory.keep(parsed, now) })
  }

  const noteTick = () => {
    if (noting !== undefined || current !== undefined || lastTalkAt <= notedUntil || Date.now() - lastTalkAt < NOTE_QUIET_MS) return
    noting = runNote()
      .catch((error: Error) => ctx.logger.warn(`dsh-her: note failed (${error.message})`))
      .finally(() => { noting = undefined })
  }

  /** Every few minutes: settle old candidates, and digest a day that has ended its talking. */
  const digestTick = () => {
    const now = new Date()
    memory.settle(now)
    if (now.getTime() < digestRetryAt) return
    const done = memory.lastDigestDay()
    if (lastTalkAt === 0) {
      // DSH restarted since you last talked: catch up on yesterday, if it was never digested.
      const yesterday = dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
      if (done === undefined || done < yesterday) void digest(yesterday).then(report => ctx.logger.info(`dsh-her: ${report}`), () => {})
      return
    }
    const talkedDay = dayOf(new Date(lastTalkAt))
    if (done !== undefined && done >= talkedDay) return
    const late = now.getHours() > DIGEST_HOUR || (now.getHours() === DIGEST_HOUR && now.getMinutes() >= DIGEST_MINUTE)
    const quiet = now.getTime() - lastTalkAt >= DIGEST_IDLE_MS
    const nextDay = dayOf(now) !== talkedDay
    if (quiet || late || nextDay) void digest(talkedDay).then(report => ctx.logger.info(`dsh-her: ${report}`), (error: Error) => ctx.logger.warn(`dsh-her: digest failed (${error.message})`))
  }

  const aboutYou = () => {
    const now = new Date()
    return memoryContext({ profile: memory.profile(), recent: memory.recent(now), due: memory.due(now) })
  }
  /** What she said first and how you touched her, told to her session before your next words. */
  let notes: string[] = []
  const addNote = (note: string) => {
    notes = [...notes, note].slice(-MAX_NOTES)
  }
  /** Her own line in progress (an opening, a touch line), outside her session. */
  let ownLine: { uid: string; note: string } | undefined
  let nextOwn = 1
  /** Waiting for a reply to start, and until when her voice is still playing. */
  let awaitingReply = false
  let speakingUntil = 0
  const herBusy = () => current !== undefined || awaitingReply || Date.now() < speakingUntil

  /**
   * Switched off (the button on her page, or the body's menu): no picture,
   * no listening, no voice, nothing of her own. What you type to her in dsh
   * still gets a written answer. Remembered across restarts.
   */
  const offFile = join(paths.root, 'off.json')
  let herOff = (() => {
    try {
      return (JSON.parse(readFileSync(offFile, 'utf8')) as { off?: unknown }).off === true
    } catch {
      return false
    }
  })()
  const setHerOff = (next: boolean) => {
    if (next === herOff) return
    herOff = next
    mkdirSync(paths.root, { recursive: true })
    writeFileSync(offFile, `${JSON.stringify({ off: next })}\n`)
    if (next) cut()
    else for (const body of server?.bodies ?? []) setTimeout(() => playIntro(message => body.send(message), false, body.hello.body.version), 800)
    // The desktop closes or opens her window; the page hides or shows her at its next look (web/status).
    server?.broadcast({ t: 'config', off: next })
    log({ event: 'off', off: next })
  }

  /**
   * Where she appears (docs/设置页与编排设计.md §13), each on its own: in the
   * wallpaper, floating on the desktop, in dsh's page, on dsh's chat box.
   * The two desktop places (and the tray icon, the hold key) are the desktop
   * body's to show; what was chosen is kept here for when it connects.
   */
  const placesFile = join(paths.root, 'places.json')
  interface PlacePrefs { wallpaper?: boolean; overlay?: boolean; avatar?: boolean; tray?: boolean; holdKey?: boolean; petScale?: number }
  let placePrefs: PlacePrefs = (() => {
    try {
      const value = JSON.parse(readFileSync(placesFile, 'utf8')) as Record<string, unknown>
      const out: PlacePrefs = {}
      for (const key of ['wallpaper', 'overlay', 'avatar', 'tray', 'holdKey'] as const) if (typeof value[key] === 'boolean') out[key] = value[key]
      if (typeof value.petScale === 'number') out.petScale = cleanScale(value.petScale)
      return out
    } catch {
      return {}
    }
  })()
  const savePlaces = (change: PlacePrefs) => {
    placePrefs = { ...placePrefs, ...change }
    mkdirSync(paths.root, { recursive: true })
    writeFileSync(placesFile, `${JSON.stringify(placePrefs)}\n`)
  }
  const deskPlaces = (): DeskPlaces | undefined => (placePrefs.wallpaper === undefined || placePrefs.overlay === undefined ? undefined : { wallpaper: placePrefs.wallpaper, overlay: placePrefs.overlay })
  /** For a body's welcome: what was chosen for it. */
  const bodyPrefs = () => ({
    ...(deskPlaces() === undefined ? {} : { places: deskPlaces()! }),
    ...(placePrefs.tray === undefined ? {} : { tray: placePrefs.tray }),
    ...(placePrefs.holdKey === undefined ? {} : { holdKey: placePrefs.holdKey }),
    ...(placePrefs.petScale === undefined ? {} : { petScale: placePrefs.petScale }),
  })
  /** The small picture on dsh's chat box: there unless switched away (or she is off). */
  const pillShown = () => !herOff && placePrefs.avatar !== false

  /** Say one sentence of hers: her sound marks and performance tags are taken out, the rest goes to the voice. */
  const saySentence = (uid: string, seq: number, text: string) => {
    if (herOff) return
    // Ming can sigh and laugh: those tags become its sound markers, out of the subtitle.
    const sounds = usesMing() ? extractSounds(text) : undefined
    const performed = extractCues(sounds?.text ?? text, bodyPack)
    const spoken = sounds !== undefined && sounds.before.length + sounds.after.length > 0 ? withSounds(performed.text, sounds) : undefined
    if (performed.text !== '' || performed.cues.length > 0) speech?.say(uid, seq, performed.text, performed.cues, spoken)
  }

  /** She says something by herself, not as a reply: the session hears of it before your next words. */
  const sayOwnLine = (text: string, note: string) => {
    if (speech === undefined || herOff) return
    voice?.warm()
    const uid = `own-${Date.now().toString(36)}-${nextOwn++}`
    ownLine = { uid, note }
    addNote(note)
    ownLines = [...ownLines, { who: 'her' as const, text, time: Date.now(), conversation: session?.sessionId ?? '' }].slice(-20)
    broadcastTalk()
    broadcast({ t: 'speak.begin', cid, uid })
    const splitter = new SentenceSplitter()
    const sentences = [...splitter.push(text), ...splitter.flush()]
    sentences.forEach((sentence, seq) => saySentence(uid, seq, sentence))
    speech.end(uid)
    speakingUntil = Math.max(speakingUntil, Date.now() + readingMs(text))
  }

  /** The last few lines you two said, for her opening. */
  const lastTalk = async (): Promise<string[]> => {
    const id = session?.sessionId
    const query = services?.sessionQuery
    if (id === undefined || query === undefined) return []
    const now = Date.now()
    const lines = transcriptOf((await query.readSession(id)).events as Array<{ type: string; time?: number; data: unknown }>, now - 3 * 86_400_000, now + 1000)
    return lines.slice(-6).map(line => `${line.who === 'you' ? '对方' : '你'}：${line.text}`)
  }
  const herSystem = () => buildSystemPrompt({
    name: character.name, persona: character.persona, you: { call: character.callYou, pronoun: character.pronoun },
    performance: [performanceSection(bodyPack), stageSection()].filter(Boolean).join('\n'), aboutYou: aboutYou(), now: new Date(),
  })

  const initiative = new Initiative({
    file: join(dir, 'initiative.json'),
    dayOf,
    ready: () => character.onboarded,
    bodyHere: () => desktopConnected() || webBody.connected,
    off: () => herOff,
    busy: herBusy,
    due: now => memory.due(now),
    compose: async (moment: Moment | undefined, recent: string[]) => {
      const user = initiativePrompt(moment ?? { kind: 'company' }, recent, await lastTalk().catch(() => []))
      return parseOpening(await complete(herSystem(), user, 600))
    },
    speak: text => sayOwnLine(text, `（备注：刚才是你主动对对方说的："${text}"。）`),
    log: entry => log(entry),
    focusChanged: focus => server?.broadcast({ t: 'config', focus }),
  })

  /** Her lines for being touched, written once for this persona and kept. */
  const touchFile = join(dir, 'touch-lines.json')
  const tracker = new TouchTracker()
  let touchLines: { hash: string; lines: TouchLines } | undefined
  try {
    touchLines = JSON.parse(readFileSync(touchFile, 'utf8')) as typeof touchLines
  } catch {
    // not written yet
  }
  let writingLines = false
  let touchLinesRetryAt = 0
  const personaHash = () => createHash('sha1').update(`${character.name}\n${character.persona}`).digest('hex').slice(0, 12)
  const ensureTouchLines = () => {
    if (writingLines || !character.onboarded || touchLines?.hash === personaHash() || Date.now() < touchLinesRetryAt) return
    writingLines = true
    const hash = personaHash()
    void complete(herSystem(), touchLinesPrompt(), 800).then(answer => {
      const lines = parseTouchLines(answer)
      if (lines === undefined) {
        log({ event: 'touch-lines', unparsable: answer.slice(0, 400) })
        throw new Error('模型没有给出能读懂的结果')
      }
      touchLines = { hash, lines }
      writeFileSync(touchFile, `${JSON.stringify(touchLines, null, 2)}\n`)
      log({ event: 'touch-lines', hash })
    }).catch((error: Error) => {
      touchLinesRetryAt = Date.now() + TOUCH_LINES_RETRY_MS
      log({ event: 'touch-lines', error: error.message })
    }).finally(() => { writingLines = false })
  }
  const linesNow = (): TouchLines => (touchLines?.hash === personaHash() ? touchLines.lines : FALLBACK_LINES)

  /** You touched her: the body has already moved; a clip she has for it, and now and then a word. */
  const touched = (message: Extract<BodyMessage, { t: 'touch' }>) => {
    const part = message.part === 'head' ? 'head' : 'body'
    const kind = message.kind === 'long' ? 'long' : 'tap'
    initiative.heardYou()
    ensureTouchLines()
    const where = kind === 'long' ? '摸了摸你的头' : part === 'head' ? '点了点你的头' : '戳了你一下'
    if (herBusy()) return
    const clip = touchClip(bodyPack, part)
    if (clip !== undefined && 'act' in clip) void playAction(clip.act)
    else if (clip !== undefined) broadcast({ t: 'emotion', cid, emotion: clip.emotion })
    const mood = tracker.next(part, kind, Date.now())
    const line = mood === undefined ? undefined : tracker.pick(linesNow()[mood])
    if (line === undefined) return
    log({ event: 'touch', part, kind, line })
    sayOwnLine(line, `（备注：对方刚才${where}，你说了"${line}"。）`)
  }

  /**
   * Her conversations (docs/对话入口设计.md): the talk bar's last lines, from her
   * session and what she said by herself (openings and touch lines are not in
   * it); when a new conversation starts by itself; the size of this one.
   */
  const talkFile = join(dir, 'talk.json')
  let talk: { split: SplitSettings; lastAt: number; tokens: Record<string, number> } = { split: cleanSplit(undefined), lastAt: 0, tokens: {} }
  try {
    const saved = JSON.parse(readFileSync(talkFile, 'utf8')) as { split?: unknown; lastAt?: unknown; tokens?: unknown }
    talk = { split: cleanSplit(saved.split), lastAt: typeof saved.lastAt === 'number' ? saved.lastAt : 0, tokens: typeof saved.tokens === 'object' && saved.tokens !== null ? saved.tokens as Record<string, number> : {} }
  } catch {
    // first run
  }
  const saveTalk = () => {
    try {
      writeFileSync(talkFile, `${JSON.stringify(talk, null, 2)}\n`)
    } catch (error) {
      ctx.logger.warn(`dsh-her: talk.json not written (${(error as Error).message})`)
    }
  }
  let sessionLines: TalkLine[] = []
  let ownLines: Array<TalkLine & { conversation: string }> = []
  /** "完整对话" or "设置…" asked for on a body: the dsh page that sees it first opens this session, or her settings on this page. */
  let openRequest: { sessionId?: string; page?: SettingsPage; chat?: boolean; at: number } | undefined
  const talkView = (): TalkView => {
    const id = session?.sessionId
    const segments = session?.segments() ?? []
    const current = segments.find(s => s.id === id)
    const tokens = id === undefined ? 0 : talk.tokens[id] ?? 0
    return {
      name: character.name,
      lines: lastLines(sessionLines, ownLines.filter(l => l.conversation === id), 6).map(({ who, text }) => ({ who, text })),
      ...(current === undefined ? {} : { segment: { id: current.id, title: current.title } }),
      segments: [...segments].reverse().slice(0, 12).map(({ id, title, createdAt }) => ({ id, title, createdAt })),
      ...(tokens > 0 ? { size: sizeText(tokens) } : {}),
    }
  }
  const broadcastTalk = () => broadcast({ t: 'talk', ...talkView() })
  /** Read this conversation back: its last lines, and how big her last request was. */
  const refreshTalk = async (): Promise<void> => {
    const id = session?.sessionId
    const query = services?.sessionQuery
    if (id === undefined || query === undefined) return
    const events = (await query.readSession(id)).events as Array<{ type: string; time?: number; data: unknown }>
    sessionLines = transcriptOf(events, 0, Date.now() + 1000).slice(-12)
    const usage = events.findLast(e => e.type === 'assistant/message' && (e.data as { usage?: unknown }).usage !== undefined)?.data as { usage?: { totalTokens?: number } } | undefined
    if (typeof usage?.usage?.totalTokens === 'number') {
      talk.tokens = { ...talk.tokens, [id]: usage.usage.totalTokens }
      saveTalk()
    }
    broadcastTalk()
  }
  const refreshTalkSoon = () => void refreshTalk().catch((error: Error) => ctx.logger.warn(`dsh-her: talk lines not read (${error.message})`))
  /** A new conversation in her workspace (the old one stays there; her memory is shared). */
  const newConversation = async (why?: string): Promise<void> => {
    if (session === undefined) throw new Error('她的会话还没准备好')
    cut()
    const segment = await session.startNew()
    sessionLines = []
    log({ event: 'conversation', action: 'new', id: segment.id, why: why ?? 'asked' })
    broadcastTalk()
  }
  const resumeConversation = async (id: string): Promise<void> => {
    if (session === undefined) throw new Error('她的会话还没准备好')
    cut()
    await session.resume(id)
    log({ event: 'conversation', action: 'resume', id })
    await refreshTalk()
  }
  const openConversation = () => {
    const id = session?.sessionId
    if (id !== undefined) openRequest = { sessionId: id, at: Date.now() }
  }
  const openSettings = (page: SettingsPage | undefined) => {
    openRequest = { page: page !== undefined && SETTINGS_PAGES.includes(page) ? page : 'home', at: Date.now() }
  }

  /** Ready-made looks offered on the release, and the one being fetched. */
  let presetList: Preset[] = []
  let presetState: { id: string; state: 'downloading' | 'failed'; done: number; total: number; error?: string } | undefined
  let presetDownload: AbortController | undefined

  /** The last barge-in, to check the utterance that follows it for echo. */
  let lastCut: { uid: string; at: number } | undefined
  /** The pack of the most recently connected body: what she can perform. */
  let bodyPack: PackSummary | undefined
  /** She can also live in DSH's own web page (VPS, no desktop). */
  const webBody = new WebBody(paths.root)
  /** The act id's body for the web page (desktop bodies count up from 1). */
  const WEB_BODY_ID = -1
  /** What she can do now: a desktop body speaks for her, else the web page. */
  const refreshBodyPack = () => {
    bodyPack = server?.bodies.at(-1)?.hello.packs[0] ?? (webBody.connected ? webBody.summary() : undefined)
    if (!desktopConnected()) rememberLook(webBody.activeId(), 'web')
  }
  const desktopConnected = () => (server?.bodies.length ?? 0) > 0
  /**
   * What she wears is hers (several characters): remembered when it changes,
   * put on again when she is chosen. Not while a body still wears the one before.
   */
  let dressingUntil = 0
  const rememberLook = (id: string | undefined, from: 'desktop' | 'web', force = false) => {
    if (id === undefined || id === STAGE_LOOK_ID || id.startsWith(`${STAGE_LOOK}-`) || id === character.look) return
    if (!force && (people.needsDress(from) || Date.now() < dressingUntil)) return
    character = { ...character, look: id }
    saveCharacter(dir, character)
  }
  /** What the body reports about itself, for the "她" page. */
  let bodyPacks: PackSummary[] = []
  let activePack: string | undefined
  let bodyLook: LookView | undefined
  let bodyMode: WindowMode | undefined
  let wallpaperFailed = false
  let wallpaperState: WallpaperState | undefined
  let wallpaperSince = 0
  const expectWallpaper = (on: boolean) => {
    wallpaperSince = Date.now()
    wallpaperState = on ? 'loading' : undefined
    wallpaperFailed = false
  }
  let importStatus: ImportStatus = IDLE_IMPORT
  let lastHeard: { text: string; at: number } | undefined
  let discovery: { url: string; token: string } | undefined
  let connectingSince = Date.now()
  let launched = false
  let connectionFailure: 'server' | 'launch' | undefined
  const connection = () => desktopConnected() ? { running: true } : connectionState(runningBody(paths.root), Date.now() - connectingSince, launched, connectionFailure)
  const startDesktop = (plan: LaunchPlan) => {
    if (!discovery) throw new Error('桌面连接服务还没准备好，请稍后重试')
    connectingSince = Date.now()
    launched = true
    connectionFailure = undefined
    const failed = (error: Error) => {
      connectionFailure = 'launch'
      ctx.logger.warn(`dsh-her: body launch failed (${error.message})`)
    }
    try {
      const pid = launchBody(plan, { ...discovery, home: paths.root, pack: config.body.pack }, failed)
      if (pid !== undefined) ctx.logger.info(`dsh-her: started the body (pid ${pid})`)
    } catch (error) {
      failed(error as Error)
    }
  }
  /** Actions sent to a body, waiting for its `act.done`. */
  /** The installed body: download, check, install, update (body-install.ts). */
  /** A server: nowhere to show a window, whatever is in the repository. */
  const noScreen = process.platform === 'linux' && process.env.DISPLAY === undefined && process.env.WAYLAND_DISPLAY === undefined
  const devBody = (): ReturnType<typeof findDevBody> => (noScreen ? { missing: 'no screen on this computer' } : config.body.useDev ? findDevBody() : { missing: 'useDev is off' })
  let installState: InstallState = { state: 'idle', dev: !('missing' in devBody()) }
  /** The body to start: the development one in the repository when there is one, else the installed app. */
  const bodyPlan = (): LaunchPlan | { missing: string } => {
    const dev = devBody()
    if (!('missing' in dev)) return dev
    return installedPlan(paths.root) ?? { missing: '还没有安装，在「她」页面点"下载安装身体"' }
  }
  /**
   * Install the release's body when there is none, or a newer one (`asked`:
   * the user pressed the button, so a first install starts the body too).
   * A development setup never updates itself.
   */
  const installLatest = async (asked: boolean): Promise<void> => {
    if (installState.dev && !asked) return
    const before = installedBody(paths.root)
    if (!asked && before === undefined) return
    installState = { ...installState, state: 'checking' }
    try {
      const { manifest, base } = await latestRelease(config.body.releases)
      installState = { ...installState, latest: manifest.version }
      if (before !== undefined && compareVersions(manifest.version, before.version) <= 0) {
        installState = { ...installState, state: 'idle' }
        return
      }
      installState = { ...installState, state: 'downloading', done: 0, total: 0 }
      downloading = new AbortController()
      const installed = await install(paths.root, base, manifest, (done, total) => {
        installState = { ...installState, state: done < total ? 'downloading' : 'installing', done, total }
      }, downloading.signal)
      afterInstall(installed.version, before !== undefined)
    } catch (error) {
      if (downloading?.signal.aborted === true) {
        installState = { ...installState, state: 'idle' }
        return
      }
      installState = { ...installState, state: 'failed', error: (error as Error).message }
      ctx.logger.warn(`dsh-her: body install/update failed (${(error as Error).message})`)
    } finally {
      downloading = undefined
    }
  }
  /** A body was installed: an update waits for "重启身体", a first install starts at once. */
  const afterInstall = (version: string, updated: boolean) => {
    installState = { ...installState, state: 'idle', installed: version }
    log({ event: 'body-installed', version })
    if (!updated && discovery !== undefined && !connection().running) {
      const plan = bodyPlan()
      if (!('missing' in plan)) startDesktop(plan)
    }
  }
  /** The release the manual download page is about, so a file is checked against what its links said. */
  let manualRelease: Awaited<ReturnType<typeof latestRelease>> | undefined
  /** Cancels a running download. */
  let downloading: AbortController | undefined
  /** Folder dialogs open on the body, waiting for the user's choice. */
  const folderPicks = new Map<string, (path: string | undefined) => void>()
  /** Ask the body to show a folder dialog; undefined when cancelled. */
  const pickFolder = (title: string, button: string, file?: string): Promise<string | undefined> => {
    const body = server?.bodies.at(-1)
    if (body === undefined) return Promise.reject(new Error('身体还没连上：选文件夹的窗口要在身体那边弹出来'))
    const id = `f${Date.now().toString(36)}`
    return new Promise(resolve => {
      const timer = setTimeout(() => { folderPicks.delete(id); resolve(undefined) }, 10 * 60_000)
      folderPicks.set(id, path => { clearTimeout(timer); resolve(path) })
      body.send({ t: 'folder.pick', id, title, button, ...(file === undefined ? {} : { file }) })
    })
  }
  /** Actions sent to a body and not done yet, with the body doing each. */
  const pendingActs = new Map<string, { body: number; settle: (result: { ok: boolean; reason?: string }) => void }>()
  let nextAct = 1

  /** Have the body perform an action and wait (at most 90 s) for it to finish. */
  const playAction = (action: string): Promise<{ ok: boolean; reason?: string; transcript?: string }> => {
    // A scene of the stage: the brain keeps it (her small picture, and the bodies' desktop when it has one).
    if (action.startsWith('stage_')) {
      const choice = stageChoices().find(c => c.scene.id === action.slice('stage_'.length))
      if (choice === undefined) return Promise.resolve({ ok: false, reason: 'unsupported' })
      enterScene(choice.scene, 'she')
      return Promise.resolve({ ok: true })
    }
    // The latest body that shows her (has packs), not a text-only client that connected after it.
    const bodies = server?.bodies ?? []
    const desktop = [...bodies].reverse().find(b => b.hello.packs.length > 0) ?? bodies.at(-1)
    const body = desktop ?? (webBody.connected ? { id: WEB_BODY_ID, send: (message: BrainMessage) => webBody.send(message) } : undefined)
    log({ event: 'play-action', action, body: body?.id ?? null, packActions: bodyPack?.actions.map(a => a.id) ?? null })
    if (body === undefined) return Promise.resolve({ ok: false, reason: 'no body' })
    const known = bodyPack?.actions.find(a => a.id === action)
    if (known === undefined) return Promise.resolve({ ok: false, reason: 'unsupported' })
    const id = `a${nextAct++}`
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        pendingActs.delete(id)
        resolve({ ok: false, reason: 'timeout' })
      }, 90_000)
      pendingActs.set(id, {
        body: body.id,
        settle: result => {
          clearTimeout(timer)
          log({ event: 'act', action, ...result })
          resolve(known.transcript === undefined || !result.ok ? result : { ...result, transcript: known.transcript })
        },
      })
      body.send({ t: 'act', cid, id, action })
    })
  }

  const log = (entry: Record<string, unknown>) => {
    try {
      appendFileSync(join(paths.logs, 'stream.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), cid, ...entry })}\n`)
    } catch (error) {
      ctx.logger.warn(`dsh-her: stream log failed (${(error as Error).message})`)
    }
  }

  const broadcast = (message: BrainMessage) => {
    server?.broadcast(message)
    webBody.send(message)
  }

  /** A reply with no words: record what the turn did instead (tool calls, reasoning only, errors). */
  /** Log the end of her session after a reply with no words; the model's error, when the turn ended on one. */
  const logQuietTurn = async (): Promise<string | undefined> => {
    const id = session?.sessionId
    const query = services?.sessionQuery
    if (id === undefined || query === undefined) return undefined
    try {
      // The reply's end can come before DSH has written the turn's end (and its error): wait for it a little.
      let events = (await query.readSession(id)).events.slice(-12)
      for (let i = 0; i < 10 && !events.some(e => e.type === 'turn/end'); i++) {
        await new Promise(resolve => setTimeout(resolve, 300))
        events = (await query.readSession(id)).events.slice(-12)
      }
      const failed = events.findLast(e => e.type === 'turn/end' && (e.data as { reason?: { kind?: string } }).reason?.kind === 'error')
      log({
        event: 'quiet-turn',
        events: events.map(e => {
          const data = e.data as { name?: string; arguments?: string; message?: { content?: Array<{ type: string; text?: string }> }; reason?: unknown }
          if (e.type === 'tool/call') return `tool/call ${data.name} ${data.arguments ?? ''}`
          if (e.type === 'assistant/message') return `assistant/message [${data.message?.content?.map(b => `${b.type}${b.text === undefined ? '' : `:${b.text.slice(0, 40)}`}`).join(', ') ?? ''}]`
          if (e.type === 'turn/end') return `turn/end ${JSON.stringify(data.reason).slice(0, 120)}`
          return e.type
        }),
      })
      return failed === undefined ? undefined : (failed.data as { reason: { error?: { message?: string } } }).reason.error?.message ?? '模型出错了'
    } catch (error) {
      log({ event: 'quiet-turn', error: (error as Error).message })
      return undefined
    }
  }

  /** Her model: the "她" page's choice, else the plugin config's, else DSH's default. */
  const route = (): ModelRoute | undefined => {
    const chosen = character.model
    if (chosen !== undefined) return { provider: chosen.provider, model: chosen.model, ...(chosen.effort ? { reasoningEffort: chosen.effort } : {}) }
    const effort = config.reasoningEffort === '' ? {} : { reasoningEffort: config.reasoningEffort }
    if (config.provider !== '' && config.model !== '') return { provider: config.provider, model: config.model, ...effort }
    const selected = services?.agentDefaultModel?.currentSelection()
    return selected === undefined ? undefined : { provider: selected.provider, model: selected.model, ...effort }
  }

  const open = () => {
    session?.ensure()
      .then(() => session?.moveToTopOnce())
      .then(() => refreshTalk())
      .catch(error => ctx.logger.warn(`dsh-her: her session not ready (${(error as Error).message})`))
  }

  /** Stop her current reply: generation, synthesis and every body's playback. */
  const cut = () => {
    if (ownLine !== undefined) {
      speech?.cancel(ownLine.uid)
      broadcast({ t: 'speak.cancel', cid, uid: ownLine.uid })
      ownLine = undefined
      speakingUntil = 0
    }
    if (current === undefined) return
    session?.interrupt()
    speech?.cancel(current.attemptId)
    broadcast({ t: 'speak.cancel', cid, uid: current.attemptId })
  }

  /** You said something (typed or spoken): cut her off if she is talking, then pass it on. */
  const hear = (text: string, via: 'text' | 'voice') => {
    if (session === undefined) return
    cut()
    sentAt = Date.now()
    lastTalkAt = sentAt
    awaitingReply = true
    speakingUntil = 0
    initiative.heardYou(sentAt)
    // A voice that has to start up (Ming after a quiet while) starts while she thinks.
    voice?.warm()
    broadcast({ t: 'state', cid, state: 'think' })
    clearTimeout(stuckTimer)
    stuckTimer = setTimeout(() => {
      log({ event: 'stuck', text, waitedMs: STUCK_AFTER_MS })
      awaitingReply = false
      void logQuietTurn()
      broadcast({ t: 'state', cid, state: 'idle' })
      broadcast({ t: 'bubble', cid, text: '（我好像卡住了，没能开始回答。看看 dsh 里她的会话和模型设置？）', ttlMs: 8000 })
    }, STUCK_AFTER_MS)
    stuckTimer.unref()
    const her = session
    const note = [...notes, ...(cutNote === undefined ? [] : [cutNote])].join('\n')
    cutNote = undefined
    notes = []
    const reason = her.sessionId === undefined ? undefined : splitReason(talk.split, { lastAt: talk.lastAt, tokens: talk.tokens[her.sessionId] ?? 0, now: new Date(), dayOf })
    talk.lastAt = sentAt
    saveTalk()
    ;(reason === undefined ? Promise.resolve() : newConversation(reason).then(() => {
      broadcast({ t: 'bubble', cid, text: `（新开了一段对话：${reason}）`, ttlMs: 4000 })
    }))
      .then(() => {
        sessionLines = [...sessionLines, { who: 'you' as const, text, time: Date.now() }].slice(-12)
        broadcastTalk()
      })
      .then(() => (note === '' ? undefined : her.note(note)))
      .then(() => her.say(text, via))
      .catch((error: Error) => {
        awaitingReply = false
        broadcast({ t: 'state', cid, state: 'idle' })
        broadcast({ t: 'bubble', cid, text: `（我还没准备好：${error.message}）`, ttlMs: 6000 })
      })
  }

  /** A body cut her off at `seq`, `playedMs` into it: remember what you heard and stop the rest. */
  const interrupted = (uid: string, seq: number, playedMs: number) => {
    const heard = heardText(speech?.sentOf(uid) ?? [], seq, playedMs)
    cutNote = heard === ''
      ? '（备注：你上一段话刚开口就被对方打断了，对方什么都没听到。）'
      : `（备注：你上一段话只说到"${heard}"就被对方打断了，后面的部分对方没有听到。）`
    log({ event: 'interrupted', uid, seq, playedMs, heard })
    lastCut = { uid, at: Date.now() }
    if (ownLine?.uid === uid) {
      // What she said by herself was cut: the note above says how far she got, not the whole line.
      const whole = ownLine.note
      notes = notes.filter(n => n !== whole)
      ownLine = undefined
      speakingUntil = 0
    }
    if (current?.attemptId === uid) session?.interrupt()
    speech?.cancel(uid)
  }

  const onBodyMessage = (message: BodyMessage, audio: Uint8Array | undefined, source: 'desktop' | 'web' = 'desktop') => {
    switch (message.t) {
      case 'presence':
        if (message.state === 'active' || message.state === 'idle' || message.state === 'away') initiative.report(source, message.state)
        if (message.state === 'active' && moments.user === 'idle') moments.backAt = Date.now()
        if (message.state === 'active' || message.state === 'idle' || message.state === 'away') moments.user = message.state === 'active' ? 'active' : 'idle'
        break
      case 'user.speechStart':
        moments.youAt = Date.now()
        break
      case 'touch':
        moments.touch = { part: message.part === 'head' ? 'head' : 'body', kind: message.kind === 'long' ? 'long' : 'tap', at: Date.now() }
        touched(message)
        break
      case 'off.set':
        setHerOff(message.off)
        break
      case 'focus.set':
        initiative.setFocus(message.on ? 'span' : 'off')
        break
      case 'talk.get':
        broadcastTalk()
        break
      case 'talk.new':
        void newConversation().catch((error: Error) => broadcast({ t: 'bubble', cid, text: `（没能新开一段：${error.message}）`, ttlMs: 6000 }))
        break
      case 'talk.resume':
        void resumeConversation(message.id).catch((error: Error) => broadcast({ t: 'bubble', cid, text: `（没能接上那段：${error.message}）`, ttlMs: 6000 }))
        break
      case 'talk.open':
        openConversation()
        break
      case 'settings.open':
        openSettings(message.page)
        break
      case 'chat.open':
        // 纯聊模式 from the body's menu: the next dsh page that asks opens it.
        openRequest = { chat: true, at: Date.now() }
        break
      case 'user.text': {
        voice?.warm()
        const text = message.text.trim()
        if (text !== '') hear(text, 'text')
        break
      }
      case 'user.utterance': {
        voice?.warm()
        if (message.text !== undefined) {
          broadcast({ t: 'heard', cid, uttId: message.uttId, text: message.text })
          if (message.text.trim() !== '') hear(message.text.trim(), 'voice')
          break
        }
        if (audio === undefined || voice === undefined) break
        const rate = Number(/@(\d+)k/.exec(message.format)?.[1] ?? 16) * 1000
        const endedAt = Date.now()
        voice.recognize(audio, rate).then(({ text, ms }) => {
          // Right after a barge-in: was it you, or her own voice through the speakers?
          const barge = lastCut !== undefined && endedAt - lastCut.at < 10_000 ? lastCut : undefined
          lastCut = undefined
          const verdict = barge === undefined ? 'you' : judgeBargeIn(text, (speech?.sentOf(barge.uid) ?? []).map(s => s.text).join(''))
          log({ event: 'heard', uttId: message.uttId, text, asrMs: ms, audioMs: message.durationMs, verdict })
          if (verdict !== 'you') {
            cutNote = undefined
            broadcast({ t: 'heard', cid, uttId: message.uttId, text: '', ignored: verdict })
            return
          }
          broadcast({ t: 'heard', cid, uttId: message.uttId, text })
          lastHeard = { text, at: Date.now() }
          if (text !== '') hear(text, 'voice')
          sentAt = endedAt
        }, (error: Error) => {
          broadcast({ t: 'heard', cid, uttId: message.uttId, text: '' })
          broadcast({ t: 'bubble', cid, text: `（我没听清：${error.message}）`, ttlMs: 5000 })
        })
        break
      }
      case 'interrupt':
        interrupted(message.uid, message.seq, message.playedMs)
        break
      case 'act.done': {
        const settle = pendingActs.get(message.id)?.settle
        pendingActs.delete(message.id)
        settle?.({ ok: message.ok, ...(message.reason === undefined ? {} : { reason: message.reason }) })
        break
      }
      case 'pack.list':
        bodyPacks = message.packs
        activePack = message.active
        // Just chosen, and she has no look of her own while the body shows the other one's 编排: any other look.
        if (Date.now() < dressingUntil && message.active === STAGE_LOOK_ID && !readPlay(dir).on) {
          const other = message.packs.find(p => p.packId !== STAGE_LOOK_ID && !p.packId.startsWith(`${STAGE_LOOK}-`))
          if (other !== undefined) broadcast({ t: 'pack.use', packId: other.packId })
        } else rememberLook(message.active, 'desktop')
        bodyPack = message.packs.find(p => p.packId === message.active) ?? bodyPack
        break
      case 'mode.changed':
        if (source !== 'desktop') break
        bodyMode = message.mode
        wallpaperFailed = message.wallpaperFailed === true
        if (message.wallpaperState === 'loading' && wallpaperState !== 'loading') wallpaperSince = Date.now()
        wallpaperState = message.wallpaperState
        break
      case 'body.prefs':
        savePlaces({ wallpaper: message.places.wallpaper, overlay: message.places.overlay, tray: message.tray, holdKey: message.holdKey, ...(message.petScale === undefined ? {} : { petScale: cleanScale(message.petScale) }) })
        break
      case 'folder.picked':
        folderPicks.get(message.id)?.(message.path)
        folderPicks.delete(message.id)
        break
      case 'look.state':
        // The desktop has already persisted the new scene. A chat wallpaper uses the same one.
        if (webBody.connected && message.look !== null && message.look.current !== bodyLook?.current && webBody.place().place === 'background') webBody.reload()
        bodyLook = message.look ?? undefined
        break
      case 'pack.progress':
        importStatus = { ...importStatus, state: 'running', done: message.done, total: message.total, step: message.step }
        break
      case 'pack.report':
        importStatus = { ...importStatus, state: message.ok ? 'done' : 'failed', lines: message.lines }
        break
    }
  }

  /** The body's main screen in device pixels, for photo sizes in the prompts. */
  const mainScreen = (): { width: number; height: number } | undefined => {
    const first = server?.bodies.at(-1)?.hello.caps.screens[0] ?? webScreen
    return first === undefined ? undefined : { width: Math.round(first.w * first.scale), height: Math.round(first.h * first.scale) }
  }

  /** The screen of the browser she lives in, as the page reports it (the desktop body knows its own). */
  let webScreen: { w: number; h: number; scale: number } | undefined

  /**
   * With no desktop body the brain imports by itself (it has the files and
   * ffmpeg). Progress and the report show the same way as from a body.
   */
  /** Her small picture: from the 形象工坊 project she was made in, or kept with a ready-made look. */
  const lookAvatar = (lookId: string) => avatarOf(lookId) ?? (/^[\w-]+$/.test(lookId) ? avatarIn(join(paths.root, 'looks', lookId)) : undefined)
  /** Her small picture for the look she wears, with an address that changes when the picture does. */
  const webAvatar = (): AvatarView | undefined => {
    const fromStage = stageAvatar()
    if (fromStage !== undefined) return fromStage
    const active = webBody.activeId()
    const avatar = active?.startsWith('look:') === true ? lookAvatar(active.slice('look:'.length)) : undefined
    if (avatar === undefined) return undefined
    const version = (path: string) => Math.floor(statSync(path).mtimeMs).toString(36)
    return {
      url: `/api/dsh-her/web/avatar?v=${version(avatar.path)}`,
      overhang: avatar.overhang,
      ...(avatar.clip === undefined ? {} : { clipUrl: `/api/dsh-her/web/avatar?clip=1&v=${version(avatar.clip)}` }),
    }
  }
  /** A full path only: a bare name means it is on the PATH the body has too. */
  const ffmpegForBody = () => (ffmpegCommand() === 'ffmpeg' ? {} : { ffmpeg: ffmpegCommand() })
  const importHere = async (work: (onProgress: (done: number, total: number, step: string) => void) => Promise<{ ok: boolean; lines: ReportLine[]; show?: string }>, cleanup?: () => void): Promise<void> => {
    if (importStatus.state === 'running') throw new Error('已经有一个在导入了，等它做完')
    importStatus = { ...IDLE_IMPORT, state: 'running', step: '准备中…' }
    const onProgress = (done: number, total: number, step: string) => {
      importStatus = { ...importStatus, state: 'running', done, total, step }
    }
    void ensureFfmpeg(paths.root, (done, total) => onProgress(done, total, `第一次导入：下载 ffmpeg（约 ${Math.round(total / 1e6)} MB）`)).then(() => work(onProgress)).then(result => {
      importStatus = { ...importStatus, state: result.ok ? 'done' : 'failed', lines: result.lines }
      if (result.show !== undefined) {
        webBody.use(result.show)
        refreshBodyPack()
      }
    }, (error: Error) => {
      importStatus = { ...importStatus, state: 'failed', lines: [{ level: 'error', text: error.message }] }
    }).finally(() => {
      cleanup?.()
    })
  }
  const uploadsDir = join(paths.root, 'uploads')
  const library = materialsLibrary(paths.root, cid)
  // 编排 goes with the character. The one made before there were several is the first character's.
  if (cid === people.first && !existsSync(join(dir, 'stages')) && existsSync(join(paths.root, 'stages'))) {
    try {
      cpSync(join(paths.root, 'stages'), join(dir, 'stages'), { recursive: true })
    } catch {
      // she starts a new one
    }
  }
  const stages = new StageStore(dir)
  /**
   * 编排 as the page shows it. The first time, it is made from what she
   * wears now (a look or a pack, §3.11), and saved; the old files stay.
   */
  const stageView = () => {
    if (!stages.exists) {
      const chosen = loadSettings(paths.root)
      const look = chosen.look === undefined ? undefined : listLooks(paths.root, paths.packs).find(l => l.id === chosen.look)
      const pack = look === undefined && chosen.pack !== undefined ? listPacks(paths.packs).find(p => p.packId === chosen.pack) : undefined
      stages.save(look !== undefined ? stageFromLook(look) : pack !== undefined ? stageFromPack(pack) : emptyStage(character.name))
      log({ event: 'stage', action: 'made', from: look?.id ?? pack?.packId ?? null })
    }
    const { stage, problems } = stages.load()
    examineLater()
    const materials = library.all()
    const packs = listPacks(paths.packs).map(p => ({ id: p.packId, name: p.name, layer: p.layer }))
    const missing = stage === undefined ? [] : [
      // A material answers to its name, its id and its files' names (an older 编排 names `海边-透明`).
      ...missingMaterials(stage, Object.fromEntries(Object.entries(materials).map(([row, list]) => [row, list.flatMap(m => [m.name, m.id, ...m.files.map(f => f.replace(/\.[^.]+$/, ''))])]))),
      ...stage.scenes.flatMap(scene => Object.values(scene.cells).flatMap(cell => cell.use.filter(u => u.startsWith('pack:') && !packs.some(p => `pack:${p.id}` === u)).map(u => `${scene.name}那一格用的外形 ${u.slice(5)} 已经不在了`))),
    ]
    return { ...(stage === undefined ? {} : { stage }), problems, library: materials, missing, packs: packs.filter(p => !p.id.startsWith(`${STAGE_LOOK}-`)), versions: stages.versions(), playing: readPlay(dir).on, playNotes }
  }
  const skins = new Skins(paths.root)
  /**
   * 皮肤跟着人物走 (docs/设计图与整体整理.md §6): her skin is the 皮肤 cell of
   * her 设计图's 平时 ('none': dsh as it is). Chosen in 皮肤, it is written
   * there; when she starts, it is worn — or, the first time, the one worn
   * now is written there, so each keeps what she had.
   */
  const wearOwnSkin = (id: string | null) => stages.setSkin(id ?? undefined)
  if (stages.exists) {
    const own = stages.load().stage?.scenes[0]?.cells.skin?.use[0]
    if (own === undefined) wearOwnSkin(skins.current() ?? null)
    else if (own === 'none' ? skins.current() !== undefined : skins.get(own) !== undefined && skins.current() !== own) skins.use(own === 'none' ? undefined : own)
  }
  /** 像素动画 (docs/像素动画设计.md): shared, like skins. */
  // The 像素动画 are everyone's; which one is behind dsh's chat is hers (设计图 §5.6).
  const pixels = new Pixels(paths.root, backgroundFileOf(paths.root, cid))
  /** 像素工坊's drafts (docs/像素工坊设计.md). */
  const drafts = new PixelDrafts(paths.root)
  /** Voices and listening from outside services; their keys in the keychain (or secrets.json). */
  const secrets = new Secrets(paths.root)
  const externalVoices = new ExternalVoices(paths.root, secrets)
  // 阿里云百炼's key, typed on the 声音 page: the keychain on a Mac (the item it always read), the key file elsewhere.
  keepCloudKeyIn(() => secrets.get('dashscope'))
  const voicesView = async () => {
    const config = externalVoices.config()
    const keys: Record<string, boolean> = {}
    for (const p of config.providers) for (const field of SECRET_FIELDS[p.kind]) keys[`${p.id}.${field}`] = await secrets.has(`${p.id}.${field}`)
    keys['dashscope.apiKey'] = process.env.DASHSCOPE_API_KEY?.trim() ? true : (await readCloudKey()) !== undefined
    return { ...config, plugins: externalVoices.pluginVoices(), keys, current: character.voice.id, mimoVoices: MIMO_VOICES, dashscopeFromEnv: Boolean(process.env.DASHSCOPE_API_KEY?.trim()) }
  }
  /** Her opening clip (§4.5): on or off, which one, every time or once a day, also when dsh's page opens. */
  const introFile = introFileOf(paths.root, cid)
  const introSettings = (): IntroSettings => {
    try {
      return cleanIntro(JSON.parse(readFileSync(introFile, 'utf8')))
    } catch {
      return cleanIntro({})
    }
  }
  const saveIntro = (settings: IntroSettings) => writeFileSync(introFile, `${JSON.stringify(settings)}\n`)
  /** The clip chosen: the skin's own, or one of the 素材库's opening clips. */
  const introPath = (settings = introSettings()): string | undefined => {
    if (settings.source === 'skin') {
      const id = skins.current()
      const skin = id === undefined ? undefined : skins.get(id)?.skin
      return skin?.intro === undefined ? undefined : skins.file(skin.id, skin.intro)
    }
    return library.path('intro', settings.source)
  }
  /** The opening clip is there to play: its file, or its 像素动画. */
  const introReady = (settings = introSettings()): boolean => {
    const pixel = introPixel(settings)
    return pixel === undefined ? introPath(settings) !== undefined : pixels.code(pixel) !== undefined
  }
  /**
   * She comes out on a desktop body: the clip, when it is on and its time has
   * come. A 像素动画 goes as its code, to a body new enough to draw it.
   */
  const playIntro = (send: (message: BrainMessage) => void, force = false, bodyVersion?: string) => {
    const settings = introSettings()
    if (!introReady(settings) || (!force && (!settings.on || herOff))) return
    const pixel = introPixel(settings)
    if (pixel !== undefined && bodyVersion !== undefined && compareVersions(bodyVersion, PIXEL_BODY) < 0) {
      log({ event: 'intro', skipped: `body ${bodyVersion} draws no 像素动画` })
      return
    }
    const today = dayOf(new Date())
    if (!force && settings.when === 'daily' && settings.lastDay === today) return
    // The desktop builds its own player: an older one has no g.sprite, so the file brings it along.
    if (pixel !== undefined) send({ t: 'intro', path: '', pixel: { code: forOlderPlayers(pixels.code(pixel) ?? ''), look: settings.look } })
    else send({ t: 'intro', path: introPath(settings) ?? '' })
    saveIntro({ ...settings, lastDay: today })
    log({ event: 'intro', force, ...(pixel === undefined ? {} : { pixel }) })
  }
  const pixelsView = () => ({ items: pixels.list(), background: pixels.background(), intro: introSettings(), drafts: drafts.list() })
  const skinView = () => ({
    skins: skins.list().map(e => ({ ...e.skin, problems: e.problems, rev: e.rev })),
    current: skins.current() ?? null,
    intro: introSettings(),
    introClips: library.list('intro'),
    skinIntro: introPath({ ...introSettings(), source: 'skin' }) !== undefined,
  })
  /** "+AI" (§6): the design tools, and the session of their own in her workspace. */
  const designDeps: DesignDeps = {
    home: paths.root, library, skins, stages, applied: () => applyStage(), wear: id => skins.use(id), log: entry => log(entry),
    // The Downloads folder of whoever runs dsh here; a server has none, so her own folder.
    exportDir: () => (existsSync(join(homedir(), 'Downloads')) ? join(homedir(), 'Downloads') : join(paths.root, 'exports')),
  }
  const design = new DesignSession({
    home: paths.root, room: join(dir, 'room'), title: session?.title ?? `她 · ${character.name}`,
    services: () => services, route: () => route(), tools: () => designTools(designDeps), logger: ctx.logger,
  })
  /** 像素工坊's AI: a session per draft, in her workspace, apart from the design session. */
  const pixelChats = new PixelChats({
    drafts, room: join(dir, 'room'), title: session?.title ?? `她 · ${character.name}`,
    services: () => services, route: () => route(), logger: ctx.logger,
  })
  /** Files put into the 素材库 by hand (or before this version) are looked at in the background, one at a time. */
  let examining = false
  const examineLater = () => {
    if (examining) return
    const todo = library.unexamined()
    if (todo.length === 0) return
    examining = true
    void (async () => {
      // dsh's own PATH may not have ffmpeg: find it the way imports do (hers, the desktop app's, the login shell's).
      if (!await findFfmpeg(paths.root)) return
      for (const { row, name } of todo) await library.examine(row, name).catch(() => undefined)
    })().finally(() => { examining = false })
  }
  /** What could not be played of the stage last time it was put on. */
  let playNotes: string[] = []
  /** Show a pack or look on every body there is (a look just written is found by the body when it looks again). */
  const showChoice = (id: string) => {
    if (desktopConnected()) broadcast({ t: 'pack.use', packId: id })
    webBody.use(id)
    refreshBodyPack()
  }
  /** Put the stage on her (when she plays it): its look is written again and shown. */
  /** The day the look was made for: 星期 and 日期 are settled when it is made, so it is made again each day. */
  let compiledFor = ''
  const applyStage = () => {
    if (!readPlay(dir).on) return
    const { stage, problems } = stages.load()
    if (stage === undefined) {
      playNotes = problems
      return
    }
    const now = new Date()
    const quiet = initiative.current
    const { look, notes } = compileStage(stage, paths.root, paths.packs, library, listPacks(paths.packs).map(p => p.packId), { ...stageDay(now), quiet: quietAsHours(quiet.quietFrom, quiet.quietTo) })
    compiledFor = stageDay(now).date
    playNotes = notes
    if (look !== undefined) showChoice(STAGE_LOOK_ID)
    log({ event: 'stage', action: 'play', notes: notes.length })
  }
  /**
   * Scenes of the stage she can go into herself or when you ask ("她自己选",
   * "你说了"), or that come up by chance ("隔一会儿随机"): which are on, until when.
   */
  const chosenUntil = new Map<string, number>()
  const randomNext = new Map<string, number>()
  const holdMs = (scene: Scene) => scene.hold === 'once' ? 60_000 : typeof scene.hold === 'object' ? scene.hold.minutes * 60_000 : 15 * 60_000
  const chosenNow = () => [...chosenUntil].filter(([, until]) => until > Date.now()).map(([id]) => id)
  /** The stage's scenes she can go into with play_action (stage_<id>), with how. */
  const stageChoices = (): Array<{ scene: Scene; how: 'she' | 'you' }> => {
    if (!readPlay(dir).on) return []
    const { stage } = stages.load()
    if (stage === undefined) return []
    return stage.scenes.slice(1).filter(s => s.off !== true).flatMap((scene): Array<{ scene: Scene; how: 'she' | 'you' }> => {
      const kinds = (scene.when ?? []).map(w => w.on)
      return kinds.includes('she-chooses') ? [{ scene, how: 'she' }] : kinds.includes('you-ask') ? [{ scene, how: 'you' }] : []
    })
  }
  /** Go into a scene of the stage (she chose it, you asked, or chance): for as long as it holds. */
  const enterScene = (scene: Scene, why: string) => {
    chosenUntil.clear()
    chosenUntil.set(scene.id, Date.now() + holdMs(scene))
    avatarShown = undefined
    // A scene with a desktop of its own: the bodies go there too.
    if (bodyLook?.id === STAGE_LOOK && bodyLook.scenes.some(s => s.id === scene.id)) broadcast({ t: 'look.set', go: scene.id })
    log({ event: 'stage', action: 'enter', scene: scene.id, why })
  }
  const stageSection = () => {
    const choices = stageChoices()
    if (choices.length === 0) return ''
    return ['你可以换到这些场景（调用 play_action，名字一字不差；换过去会持续一阵）：', ...choices.map(({ scene, how }) => `- stage_${scene.id}：${scene.name}${scene.about === undefined ? '' : `——${scene.about}`}（${how === 'she' ? '你想的时候就可以去' : '对方让你去、或者聊到这件事时'}）`)].join('\n')
  }
  /** "隔一会儿随机": every minute, a random scene whose time has come comes up. */
  const stageTick = () => {
    if (!readPlay(dir).on || herOff) return
    if (compiledFor !== '' && compiledFor !== stageDay(new Date()).date) applyStage()
    const { stage } = stages.load()
    if (stage === undefined) return
    const now = Date.now()
    for (const scene of stage.scenes.slice(1)) {
      const random = scene.off === true ? undefined : scene.when?.find((w): w is Extract<When, { on: 'random' }> => w.on === 'random')
      if (random === undefined) {
        randomNext.delete(scene.id)
        continue
      }
      const [low, high] = random.everyMinutes
      const due = randomNext.get(scene.id)
      if (due === undefined) randomNext.set(scene.id, now + (low + Math.random() * (high - low)) * 60_000)
      else if (now >= due && chosenNow().length === 0 && !herBusy()) {
        enterScene(scene, 'random')
        randomNext.set(scene.id, now + holdMs(scene) + (low + Math.random() * (high - low)) * 60_000)
      }
    }
  }
  /** What is going on, for the avatar row: speaking, touched, at the computer. */
  const moments: { youAt?: number; touch?: { part: 'head' | 'body'; kind: 'tap' | 'long'; at: number }; user?: 'active' | 'idle'; backAt?: number } = {}
  /** She has just come out (设计图's 打招呼): the first seconds after the brain starts for her. */
  const startedAt = Date.now()
  const avatarPicker = new Picker()
  let avatarShown: { key: string; name: string; until: number } | undefined
  /** Her small picture from the avatar row of the stage, when she plays it and it has one now. */
  const stageAvatar = (): AvatarView | undefined => {
    if (!readPlay(dir).on) return undefined
    const { stage } = stages.load()
    if (stage === undefined) return undefined
    const now = Date.now()
    const got = resolveStage(stage, {
      hour: new Date(now).getHours(),
      ...stageDay(new Date(now)),
      quiet: inQuietHours(initiative.current, new Date(now)),
      back: moments.backAt !== undefined && now - moments.backAt < 6000,
      opening: now - startedAt < 8000,
      herSpeaking: now < speakingUntil,
      thinking: awaitingReply,
      youSpeaking: moments.youAt !== undefined && now - moments.youAt < 4000,
      ...(moments.touch !== undefined && now - moments.touch.at < 3000 ? { touched: { part: moments.touch.part, kind: moments.touch.kind } } : {}),
      ...(moments.user === undefined ? {} : { user: moments.user }),
      chosen: chosenNow(),
    }).avatar
    if (got === undefined) return undefined
    const key = `${got.scene.id}:${got.cell.use.join('|')}`
    // A new scene picks at once; the same one moves on every half minute.
    if (avatarShown === undefined || avatarShown.key !== key || now >= avatarShown.until) {
      const name = avatarPicker.next(got.scene.id, 'avatar', { ...got.cell, use: got.cell.use.filter(u => library.path('avatar', u) !== undefined) })
      if (name === undefined) return undefined
      avatarShown = { key, name, until: now + 30_000 }
    }
    const path = library.path('avatar', avatarShown.name)
    if (path === undefined) return undefined
    const url = `/api/dsh-her/web/library-file?row=avatar&name=${encodeURIComponent(avatarShown.name)}&v=${Math.floor(statSync(path).mtimeMs).toString(36)}`
    return /\.(mp4|webm|mov|m4v)$/i.test(path) ? { url: '', videoUrl: url, overhang: 0 } : { url, overhang: 0 }
  }
  const browserScreen = () => (webScreen === undefined ? {} : { screen: { width: webScreen.w, height: webScreen.h, scale: webScreen.scale } })

  /** Whether the page should show her: asked for, or (the default) while no desktop body is here. */
  const webShown = (remote = false): boolean => {
    const desktop = connection()
    return !herOff && webShows(webBody.mode, desktop.running && !desktop.connectionIssue, remote)
  }
  /** A message from the page, as main fills in the character id for the desktop page. */
  const withCid = (message: BodyMessage): BodyMessage => ('cid' in message && typeof message.cid === 'string' && message.cid !== '' ? message : { ...message, cid } as BodyMessage)

  /** Her 三视图 for 总览: the one chosen, else the only one there is. */
  const sheetView = (): { name: string; url: string; chosen: boolean } | null => {
    const all = library.list('sheet').filter(m => m.kind === 'image')
    const picked = all.find(m => m.name === character.sheet) ?? (all.length === 1 ? all[0] : undefined)
    if (picked === undefined) return null
    return { name: picked.name, url: `/api/dsh-her/web/library-file?row=sheet&name=${encodeURIComponent(picked.name)}&v=${Math.floor(picked.addedAt).toString(36)}`, chosen: picked.name === character.sheet }
  }

  /** 设计包 (docs/设计包格式.md): others' designs in, hers out. */
  const starters = new StarterDesigns()
  let offerWelcome = !character.onboarded && cid === people.first && people.list().length === 1
  const designs = new DesignPacks({
    home: paths.root, charactersDir: paths.characters, version: PLUGIN_VERSION, library, libraryOf: other => materialsLibrary(paths.root, other), skins, people,
    current: () => ({ cid, dir, character }),
    intro: () => { const settings = introSettings(); return { ...(settings.source === 'skin' ? {} : { source: settings.source }), when: settings.when } },
    setIntro: (source, when) => saveIntro(cleanIntro({ ...introSettings(), on: true, source, when })),
    pixels,
    examine: () => examineLater(),
  })

  /** The "她" page's view of everything, and what it can change. */
  const api: ApiRuntime = {
    state: () => {
      const body = server?.bodies.at(-1)
      const installed = installedBody(paths.root)?.version
      const needsRestart = body !== undefined && installed !== undefined && !installState.dev && compareVersions(installed, body.hello.body.version) > 0
      const target = route()
      const { facts, episodes, diary } = memory.list()
      return {
        platform: process.platform,
        version: PLUGIN_VERSION,
        character,
        model: target === undefined ? null : { provider: target.provider, model: target.model, ...(target.reasoningEffort === undefined ? {} : { effort: target.reasoningEffort }), chosen: character.model !== undefined },
        voice: {
          status: voice?.status ?? 'off', speaking: voice?.speaking ?? { status: 'off', service: serviceOf(character.voice.id) }, id: character.voice.id, speed: character.voice.speed, ...(() => { const name = externalVoices.nameOf(character.voice.id); return name === undefined ? {} : { extName: name } })(),
          ming: { ...(ming?.status ?? { state: 'stopped' }), installed: ming?.installed ?? false, settings: ownVoices.settings(), own: ownVoices.list() },
        },
        body: {
          connected: body !== undefined,
          ...connection(),
          canStart: !('missing' in bodyPlan()),
          desktopExists: desktopBodyExists() || installState.dev,
          install: { ...installState, choice: installChoice(paths.root), restart: needsRestart, ...(installed === undefined ? {} : { installed }) },
          ...(body === undefined ? {} : { info: { kind: body.hello.body.kind, version: body.hello.body.version, os: body.hello.body.os } }),
          ...(bodyPack === undefined ? {} : { pack: bodyPack }),
          // With no desktop body the brain itself knows her packs (docs/网页身体设计.md).
          packs: body === undefined ? webBody.packList() : bodyPacks,
          ...((body === undefined ? webBody.activeId() : activePack) === undefined ? {} : { activePack: body === undefined ? webBody.activeId()! : activePack! }),
          web: { mode: webBody.mode, connected: webBody.connected, show: webShown(), ...webBody.place(), veil: webBody.veil(), ...(webAvatar() === undefined ? {} : { avatar: webAvatar()! }) },
          ...(bodyMode === undefined ? {} : { mode: bodyMode }),
          ...(body !== undefined && wallpaperFailed ? { wallpaperFailed: true } : {}),
          ...(body === undefined || wallpaperState === undefined ? {} : { wallpaperState: wallpaperState === 'loading' && Date.now() - wallpaperSince >= 15_000 ? 'timeout' : wallpaperState }),
          ...(bodyLook === undefined ? {} : { look: bodyLook }),
          ...(body === undefined ? {} : { screens: body.hello.caps.screens.map(({ w, h, scale }) => ({ w, h, scale })) }),
        },
        import: importStatus,
        ...(lastHeard === undefined ? {} : { heard: lastHeard }),
        ...(problem === undefined ? {} : { problem }),
        initiative: initiative.view(),
        talk: { ...talkView(), split: talk.split, current: session?.sessionId ?? null },
        presets: { list: presetList, ...(presetState === undefined ? {} : { active: presetState }) },
        ...(starters.active ? { starter: starters.active } : {}),
        cid,
        characters: people.list(),
        sheet: sheetView(),
        show: webBody.showcase(),
        places: {
          // Not heard from a desktop body yet: as a new one starts, both on.
          wallpaper: placePrefs.wallpaper ?? (bodyMode === undefined || bodyMode === 'wallpaper'),
          overlay: placePrefs.overlay ?? (bodyMode === undefined || bodyMode !== 'wallpaper'),
          web: webBody.mode !== 'off', webAlways: webBody.mode === 'on',
          avatar: placePrefs.avatar !== false, tray: placePrefs.tray !== false, holdKey: placePrefs.holdKey === true, petScale: placePrefs.petScale ?? 1,
        },
        off: herOff,
        skin: (() => { const id = skins.current(); return id === undefined ? null : skins.get(id)?.skin.name ?? null })(),
        stagePlaying: readPlay(dir).on,
        memory: { facts, episodes, diary, lastDigestDay: memory.lastDigestDay() ?? null },
        materials: (() => { const moved = moveState(paths.root); return moved === undefined ? { state: 'none' as const } : { state: moved.state, at: moved.at } })(),
      }
    },
    saveCharacter: patch => {
      const next: Character = { ...character, ...patch, voice: { ...character.voice, ...patch.voice } }
      if ('model' in patch && patch.model === undefined) delete next.model
      if ('pixel' in patch && patch.pixel === undefined) delete next.pixel
      const pixelChanged = next.pixel !== character.pixel
      const problem = invalidCharacter(next)
      if (problem !== undefined) throw new Error(problem)
      const modelChanged = JSON.stringify(next.model) !== JSON.stringify(character.model)
      saveCharacter(dir, next)
      character = next
      if (modelChanged) {
        // The model is fixed when her session is opened: reopen it on the new one (her history stays).
        cut()
        void session?.dispose().then(open)
        log({ event: 'model', ...(route() ?? {}) })
      }
      voice?.setVoice(next.voice.id, next.voice.speed)
      if (pixelChanged) {
        // Her windows draw her again, pixelated or not; the page's body loads again.
        server?.broadcast({ t: 'config', pixel: next.pixel ?? 0 })
        webBody.reload()
        log({ event: 'pixel-display', cells: next.pixel ?? 0 })
      }
      log({ event: 'character', name: next.name, voice: next.voice.id, onboarded: next.onboarded })
      return next
    },
    expandPersona: async ({ name, idea, callYou, pronoun }) => complete(
      [
        '你在帮用户写一个桌面陪伴角色的人设。她住在用户电脑桌面上，陪用户聊天，会记得用户说过的事。',
        '根据用户的一句话描述，写成完整人设：150 到 300 字，用第二人称"你是……"开头。',
        '写清楚：年龄感和性格、说话方式（口头禅、语气）、自己的喜好和小习惯、和对方的关系。',
        `对方的称呼是"${callYou || '对方'}"，提到对方时用"${pronoun}"。`,
        '不要写她能做什么、不能做什么（这部分另有规定）；不要成人内容；只输出人设正文。',
      ].join('\n'),
      `名字：${name}\n用户的描述：${idea}`, 800,
    ),
    tryPersona: async ({ name, persona, callYou, pronoun, history, message }) => complete(
      buildSystemPrompt({ name, persona, you: { call: callYou, pronoun }, now: new Date() }),
      [...history.map(h => `${h.who === 'you' ? '对方' : '你'}：${h.text}`), `对方：${message}`, '（只回复你接下来说的话，不要带"你："前缀。）'].join('\n'),
      300,
    ),
    personaFromCard: async raw => {
      const text = cardText(raw)
      if (text === '') throw new Error('先把人设卡的内容贴进来')
      // A model now and then answers around the JSON: once more before asking you to do anything.
      let parsed: ReturnType<typeof parsePersonaCard>
      for (let tries = 0; tries < 2 && parsed === undefined; tries++) {
        const answer = await complete(personaCardPrompt(), `人设卡：\n${text}`, 1600)
        parsed = parsePersonaCard(answer)
        if (parsed === undefined) log({ event: 'persona-card', unparsable: answer.slice(0, 400) })
      }
      if (parsed === 'refused') throw new Error('这张卡不能用：它把未成年人写成了恋爱或性的对象')
      if (parsed === undefined) throw new Error('模型没能读懂这张卡，再试一次，或者把主要内容直接贴进人设里')
      return parsed
    },
    talkNew: () => newConversation(),
    materialsUndo: () => {
      const list = people.list()
      const back = undoMove(paths.root, { cids: list.map(p => p.cid), active: cid, names: Object.fromEntries(list.map(p => [p.cid, p.name])) })
      log({ event: 'materials', action: 'undo', back })
      // Everything that read her materials reads the shared ones now.
      setTimeout(() => switchTo(cid), 200)
    },
    materialsRedo: () => {
      const report = moveLibrary(paths.root, { cids: people.list().map(p => p.cid), active: cid, first: people.first }, true)
      log({ event: 'materials', action: 'redo', moved: report?.moved ?? {} })
      setTimeout(() => switchTo(cid), 200)
    },
    talkResume: id => resumeConversation(id),
    talkOpen: () => openConversation(),
    talkSplit: change => {
      talk = { ...talk, split: cleanSplit({ ...talk.split, ...change }) }
      saveTalk()
    },
    initiativeSet: change => {
      initiative.setSettings(change)
      // 夜里 follows the quiet hours.
      if (change.quietFrom !== undefined || change.quietTo !== undefined) applyStage()
    },
    initiativeFocus: choice => initiative.setFocus(choice),
    setOff: off => setHerOff(off),
    stageGet: () => stageView(),
    designOpen: async focus => ({ sessionId: await design.open(focus) }),
    designSkin: async id => {
      const entry = id === undefined ? undefined : skins.get(id)
      if (id !== undefined && (entry === undefined || entry.skin.builtin === true)) throw new Error('只能改你自己的皮肤；自带的可以让 AI 照着做一套新的')
      const sessionId = await design.startSkin(entry === undefined ? undefined : { id: entry.skin.id, name: entry.skin.name })
      log({ event: 'design', what: 'skin-start', base: id ?? null })
      return { sessionId }
    },
    libraryUndo: (row, name) => {
      if (!undoSvg(library, row, name)) throw new Error('没有上一版')
      applyStage()
      return stageView()
    },
    voicesGet: () => voicesView(),
    voicesSave: async raw => {
      externalVoices.save(cleanVoices(raw))
      return voicesView()
    },
    voicesSecret: async (provider, field, value) => {
      // 阿里云百炼: one key for all, the item it has always read.
      if (provider === 'dashscope' && field === 'apiKey') {
        await secrets.set('dashscope', value)
        log({ event: 'voice-key', provider, field, set: value.trim() !== '' })
        return voicesView()
      }
      const known = externalVoices.config().providers.find(p => p.id === provider)
      if (known === undefined || !SECRET_FIELDS[known.kind].includes(field)) throw new Error('这个服务没有这一项')
      await secrets.set(`${provider}.${field}`, value)
      log({ event: 'voice-key', provider, field, set: value.trim() !== '' })
      return voicesView()
    },
    voicesTest: async id => {
      const started = Date.now()
      const out = await externalVoices.synthesize(id, '你好，我是这个声音。', 1)
      return { ms: Date.now() - started, durationMs: out.durationMs, audio: Buffer.from(out.audio).toString('base64'), format: out.format }
    },
    skinsGet: () => skinView(),
    skinsUse: id => {
      skins.use(id)
      wearOwnSkin(id === null || id === undefined ? null : id)
      log({ event: 'skin', id: id ?? null })
      return skinView()
    },
    skinsRemove: id => {
      skins.remove(id)
      return skinView()
    },
    introSet: change => {
      const now = introSettings()
      const next: IntroSettings = { ...now, ...change }
      // A clip newly chosen plays the next time she comes out, even when today's has played.
      if (change.source !== undefined && change.source !== now.source) delete next.lastDay
      saveIntro(cleanIntro(next))
      return skinView()
    },
    pixelsGet: () => pixelsView(),
    pixelsCode: id => {
      const code = pixels.code(id)
      if (code === undefined) throw new Error('没有这个像素动画')
      return code
    },
    pixelsAdd: input => {
      const id = pixels.add(input)
      log({ event: 'pixel', action: 'add', id })
      return { ...pixelsView(), id }
    },
    pixelsRemove: id => {
      pixels.remove(id)
      // What used it goes back to what comes with her.
      if (pixels.background().id === id) pixels.setBackground({ id: 'builtin:tail' })
      if (introPixel(introSettings()) === id) saveIntro(cleanIntro({ ...introSettings(), source: 'skin' }))
      return pixelsView()
    },
    pixelsBackground: change => {
      pixels.setBackground(change)
      return pixelsView()
    },
    draftNew: from => {
      if (from === undefined) return drafts.create()
      const entry = pixels.get(from)
      const code = pixels.code(from)
      if (entry === undefined || code === undefined) throw new Error('没有这个像素动画')
      // One's own goes on being itself when saved again; one that comes with her is copied.
      return entry.builtin
        ? drafts.create({ code, note: `照着「${entry.name}」`, name: `我的${entry.name}` })
        : drafts.create({ code, note: `「${entry.name}」`, name: entry.name, saved: entry.id })
    },
    draftGet: id => drafts.get(id),
    draftAdd: (id, code, note, look) => drafts.add(id, code, note, look),
    draftPick: (id, n) => drafts.pick(id, n),
    draftSet: (id, change) => drafts.set(id, change),
    draftSave: (id, tried) => {
      const draft = drafts.get(id)
      if (draft.code === '') throw new Error('还没有画面：先掷一次骰子')
      const input = { name: draft.name, label: draft.name, code: draft.code, info: tried.info, thumb: tried.thumb, frameMs: tried.frameMs }
      const pixel = draft.saved !== undefined && pixels.get(draft.saved)?.builtin === false ? pixels.update(draft.saved, input) : pixels.add(input)
      log({ event: 'pixel', action: 'workshop-save', id: pixel })
      return { ...pixelsView(), pixel, draft: drafts.markSaved(id, pixel) }
    },
    draftRemove: id => {
      pixelChats.forget(id)
      drafts.remove(id)
      return pixelsView()
    },
    chatView: id => pixelChats.view(id),
    chatSend: (id, text) => pixelChats.send(id, text),
    chatStop: id => pixelChats.stop(id),
    chatNote: (id, text) => pixelChats.addNote(id, text),
    chatProbe: (id, req, result) => pixelChats.answerProbe(id, req, result),
    chatSession: id => pixelChats.sessionOf(id),
    introPlay: () => {
      const bodies = server?.bodies ?? []
      if (bodies.length === 0) throw new Error('桌面程序没连上；网页里打开 dsh 时会播')
      for (const body of bodies) playIntro(message => body.send(message), true, body.hello.body.version)
    },
    characterNew: ({ name, copy }) => {
      const list = people.list()
      if (list.length >= 12) throw new Error('最多 12 个人物')
      const next: Character = {
        name: name.trim() === '' ? `新人物 ${list.length + 1}` : name.trim(),
        persona: copy ? character.persona : config.character.persona,
        callYou: character.callYou, pronoun: character.pronoun,
        voice: { ...character.voice },
        ...(copy && character.model !== undefined ? { model: character.model } : {}),
        ...(copy && character.look !== undefined ? { look: character.look } : {}),
        ...(copy && character.sheet !== undefined ? { sheet: character.sheet } : {}),
        onboarded: true,
      }
      const problem = invalidCharacter(next)
      if (problem !== undefined) throw new Error(problem)
      const made = people.create(next)
      // A copy has her materials (linked, no room taken), her 编排 and her opening clip.
      if (copy) {
        try {
          copyMaterials(paths.root, cid, made)
          if (existsSync(join(dir, 'stages', 'stage.json'))) {
            mkdirSync(join(paths.characters, made, 'stages'), { recursive: true })
            copyFileSync(join(dir, 'stages', 'stage.json'), join(paths.characters, made, 'stages', 'stage.json'))
          }
        } catch (error) {
          log({ event: 'character', action: 'copy-materials', error: (error as Error).message })
        }
      }
      log({ event: 'character', action: 'new', made })
      return made
    },
    characterUse: next => {
      if (next === cid) return
      if (!people.list().some(c => c.cid === next)) throw new Error('没有这个人物')
      // What is on now is hers, when she never chose: she comes back to it.
      if (character.look === undefined) rememberLook(desktopConnected() ? activePack : webBody.activeId(), 'desktop', true)
      cut()
      log({ event: 'character', action: 'use', next })
      // After the answer is out: the brain closes and starts again for her.
      setTimeout(() => switchTo(next), 200)
    },
    characterRemove: gone => {
      people.remove(gone)
      log({ event: 'character', action: 'remove', gone })
    },
    stagePlay: on => {
      const play = readPlay(dir)
      if (on === play.on) return stageView()
      if (on) {
        const before = desktopConnected() ? activePack : webBody.activeId()
        writePlay(dir, { on: true, ...(before === undefined || before === STAGE_LOOK_ID ? {} : { before }) })
        applyStage()
      } else {
        writePlay(dir, { on: false })
        playNotes = []
        avatarShown = undefined
        if (play.before !== undefined) {
          showChoice(play.before)
          // Out of the 外形 list too, so it is not picked there by mistake (the bodies have moved off it).
          setTimeout(() => removeStageLook(paths.root, paths.packs), 5000)
        }
      }
      log({ event: 'stage', action: on ? 'play-on' : 'play-off' })
      return stageView()
    },
    stageSave: raw => {
      const { stage, problems } = parseStage(raw)
      if (stage === undefined) throw new Error(problems[0] ?? '编排用不了')
      stages.save(stage)
      log({ event: 'stage', action: 'saved', scenes: stage.scenes.length })
      applyStage()
      return stageView()
    },
    stageRestore: id => {
      stages.restore(id)
      applyStage()
      return stageView()
    },
    libraryRename: (row, from, to) => {
      const renamed = library.rename(row, from, to)
      // 编排 follows the new names, its transparent versions' too (saved as a new version, so it can be taken back).
      const { stage } = stages.load()
      if (stage !== undefined && renamed.map(([a, b]) => renameMaterial(stage, row, a, b)).some(Boolean)) stages.save(stage)
      // So do her 三视图 and her opening clip.
      for (const [a, b] of renamed) {
        if (row === 'sheet' && character.sheet === a) {
          character = { ...character, sheet: b }
          saveCharacter(dir, character)
        }
        if (row === 'intro' && introSettings().source === a) saveIntro({ ...introSettings(), source: b })
      }
      applyStage()
      return stageView()
    },
    libraryRemove: (row, name) => {
      library.remove(row, name)
      applyStage()
      return stageView()
    },
    libraryKey: async (row, name) => {
      if (!await findFfmpeg(paths.root)) await ensureFfmpeg(paths.root, () => {})
      const made = await library.keyOut(row, name)
      void library.examine(row as LibraryRow, made).catch(() => undefined)
      log({ event: 'library', action: 'key', row, name })
      return { ...stageView(), made }
    },
    sheetSet: name => {
      if (name !== undefined && library.path('sheet', name) === undefined) throw new Error('素材库的三视图里没有这一张')
      const { sheet: _sheet, ...rest } = character
      character = name === undefined ? rest : { ...rest, sheet: name }
      saveCharacter(dir, character)
    },
    initiativeTry: () => initiative.tryNow(),
    presetsRefresh: async () => {
      const base = config.body.releases
      presetList = await fetchPresets(base)
      await Promise.all(presetList.map(preset => cachePreview(paths.root, base, preset)))
      return presetList
    },
    presetUse: id => {
      const preset = presetList.find(p => p.id === id)
      if (preset === undefined) throw new Error('没有这个预设')
      if (presetState?.state === 'downloading') throw new Error('已经有一个在下载了，等它做完')
      presetState = { id, state: 'downloading', done: 0, total: preset.size }
      presetDownload = new AbortController()
      void installPreset(paths.root, config.body.releases, preset, (done, total) => {
        presetState = { id, state: 'downloading', done, total }
      }, presetDownload.signal).then(() => {
        presetState = undefined
        log({ event: 'preset', id })
        const packId = preset.kind === 'look' ? `look:${id}` : id
        if (desktopConnected()) broadcast({ t: 'pack.use', packId })
        else {
          webBody.use(packId)
          refreshBodyPack()
        }
      }, (error: Error) => {
        presetState = presetDownload?.signal.aborted === true ? undefined : { id, state: 'failed', done: 0, total: preset.size, error: error.message }
      }).finally(() => { presetDownload = undefined })
    },
    presetCancel: () => presetDownload?.abort(),
    previewVoice: async (id, speed, text) => {
      if (voice === undefined) throw new Error('她的声音还没准备好')
      const audio = await voice.preview(text, id, speed)
      return { audio: Buffer.from(audio.audio).toString('base64'), format: audio.format, durationMs: audio.durationMs }
    },
    startBody: () => {
      if (server?.bodies.length) return '身体已经连上了'
      if (connection().running) return '桌面程序正在运行'
      const plan = bodyPlan()
      if ('missing' in plan) return `找不到身体程序：${plan.missing}`
      if (discovery === undefined) return '大脑还没准备好'
      startDesktop(plan)
      return '已请求启动桌面程序'
    },
    installBody: () => {
      if (installState.state === 'downloading' || installState.state === 'installing' || installState.state === 'checking') return
      void installLatest(true)
    },
    bodyChoose: choice => {
      setInstallChoice(paths.root, choice)
      log({ event: 'install-choice', choice })
      if (choice === 'dsh') downloading?.abort()
      else if (installedBody(paths.root) === undefined && !(installState.state === 'downloading' || installState.state === 'installing' || installState.state === 'checking')) void installLatest(true)
    },
    restartBody: async () => {
      if (discovery === undefined) throw new Error('大脑还没准备好')
      const plan = bodyPlan()
      if ('missing' in plan) throw new Error(`找不到身体程序：${plan.missing}`)
      await stopBody(paths.root, plan)
      startDesktop(plan)
    },
    setMode: mode => broadcast({ t: 'mode', cid, mode }),
    pickPack: () => {
      const body = server?.bodies.at(-1)
      if (body === undefined) throw new Error('身体还没连上，导入素材要在身体所在的电脑上选文件夹')
      importStatus = { ...IDLE_IMPORT, state: 'picking' }
      void findFfmpeg(paths.root).then(() => body.send({ t: 'pack.pick', id: `i${Date.now()}`, ...ffmpegForBody() }))
    },
    usePack: packId => {
      if (!desktopConnected()) {
        if (!webBody.packList().some(p => p.packId === packId)) throw new Error('没有这个外形包')
        webBody.use(packId)
        refreshBodyPack()
        return
      }
      if (!bodyPacks.some(p => p.packId === packId)) throw new Error('没有这个外形包')
      broadcast({ t: 'pack.use', packId })
    },
    webNewBatch: () => {
      const batch = `b${Date.now().toString(36)}`
      mkdirSync(join(uploadsDir, batch), { recursive: true })
      return batch
    },
    webStatus: (screen, remote) => {
      if (screen !== undefined) webScreen = screen
      const { place, scope, canBackground } = webBody.place()
      const avatar = webAvatar()
      // "完整对话" or "设置…" from a body: the first dsh page that asks after it opens her conversation, or her settings.
      const request = openRequest !== undefined && Date.now() - openRequest.at < 30_000 ? openRequest : undefined
      openRequest = undefined
      const open = request?.sessionId
      // Show the chooser once when the first dsh client connects. No downloads before a choice.
      const page = request?.page ?? (!request && offerWelcome && !character.onboarded && !herOff ? 'home' : undefined)
      offerWelcome = false
      const chat = request?.chat === true
      // The skin every dsh page wears, and the opening clip it may play once.
      const skinId = skins.current()
      const skin = skinId === undefined ? undefined : { id: skinId, rev: skins.get(skinId)?.rev ?? 0 }
      const intro = introSettings()
      const introOn = intro.on && intro.dsh && !herOff && introReady(intro)
      const pixelIntro = introOn ? introPixel(intro) : undefined
      const introAt = introOn && pixelIntro === undefined ? introPath(intro) : undefined
      const introClip = introAt === undefined ? undefined : intro.source === 'skin'
        ? `/api/dsh-her/web/skin-file?id=${encodeURIComponent(skinId ?? '')}&f=${encodeURIComponent(introAt.split(/[/\\]/).pop() ?? '')}`
        : `/api/dsh-her/web/library-file?row=intro&name=${encodeURIComponent(intro.source)}`
      const pixelBg = herOff ? undefined : pixels.worn()
      return {
        cid, show: webShown(remote), pill: pillShown(), veil: webBody.veil(), mode: webBody.mode, place, scope, canBackground, focus: initiative.focused,
        ...(open === undefined ? {} : { open }), ...(page === undefined ? {} : { page }), ...(chat ? { chat } : {}), ...(avatar === undefined ? {} : { avatar }),
        ...(skin === undefined ? {} : { skin }), ...(introClip === undefined ? {} : { intro: { url: introClip, when: intro.when } }),
        ...(pixelIntro === undefined ? {} : { intro: { pixel: { id: pixelIntro, look: intro.look }, when: intro.when } }),
        ...(pixelBg === undefined ? {} : { pixelBg }),
      }
    },
    importBatch: async (batch, name) => {
      const dir = uploadTarget(uploadsDir, batch)
      if (dir === undefined || !existsSync(dir)) throw new Error('找不到上传的文件')
      await importHere(async onProgress => {
        // A folder of the same name sent again replaces its pack instead of adding another.
        const id = name === undefined ? {} : { id: `up-${createHash('sha1').update(name).digest('hex').slice(0, 8)}` }
        const result = await importPack(dir, paths.packs, { ...id, ...(name === undefined ? {} : { name }), ...browserScreen(), onProgress })
        return { ok: result.pack !== undefined, lines: result.report, ...(result.pack === undefined ? {} : { show: result.pack.id }) }
      }, () => rmSync(dir, { recursive: true, force: true }))
    },
    workshopFrameInfo: async (id, sceneId) => {
      const found = findProject(id)
      const scene = found?.project.scenes.find(s => s.id === sceneId)
      if (found === undefined || scene === undefined) throw new Error('找不到这个场景')
      const dir = join(found.dir, sceneDir(scene))
      const plate = plateIn(dir)
      if (plate === undefined) throw new Error('这个场景还没有照片：先按提示词生成，存成 plate.png 传上来')
      await ensureFfmpeg(paths.root, () => {})
      const size = await stillSize(join(dir, plate))
      let region: { x: number; y: number; width: number; height: number } | undefined
      try {
        region = (JSON.parse(readFileSync(join(dir, 'scene.json'), 'utf8')) as { region?: typeof region }).region
      } catch {
        // not framed yet
      }
      return { ...size, file: `${sceneDir(scene)}/${plate}`, ...(region === undefined ? {} : { region }) }
    },
    workshopFrameSave: async (id, sceneId, region) => {
      const found = findProject(id)
      const scene = found?.project.scenes.find(s => s.id === sceneId)
      if (found === undefined || scene === undefined) throw new Error('找不到这个场景')
      await ensureFfmpeg(paths.root, () => {})
      await saveFrame(join(found.dir, sceneDir(scene)), region)
      return projectStatus(found.project, found.dir)
    },
    // Beside a desktop body she keeps quiet, unless that desktop is on another computer than this page.
    webConfig: remote => ({ ...webBody.config(desktopConnected() && !remote, placePrefs.petScale ?? 1), ...(character.pixel === undefined ? {} : { pixel: character.pixel }) }),
    webSend: message => onBodyMessage(withCid(message), undefined, 'web'),
    webSetMode: (mode: WebMode) => {
      webBody.mode = mode
    },
    webSetPlace: change => {
      webBody.setPlace(change)
      refreshBodyPack()
    },
    webSetVeil: change => webBody.setVeil(change),
    designsList: () => designs.list(),
    designStart: async ids => {
      const record = await starters.install(ids, designs, id => people.list().some(c => c.cid === id))
      // Validate the installed assets first. A missing file must leave the wizard open.
      const applied = api.designUse(record.key)
      // Enable the floating pet before switching. The desktop may still be downloading on first launch.
      if (!character.onboarded) {
        api.placesSet({ overlay: true, wallpaper: false, avatar: true })
        api.saveCharacter({ onboarded: true })
      } else if (placePrefs.overlay === false) api.placesSet({ overlay: true })
      return applied
    },
    designCancel: () => starters.cancel(),
    designUse: key => {
      const record = designs.use(key)
      if (record.cid && record.cid !== cid) api.characterUse(record.cid)
      else if (record.cid) applyStage()
      return record
    },
    designRemove: key => designs.remove(key),
    designPrompts: (key, text) => designs.savePrompts(key, text),
    designApply: (token, choice) => {
      const { record, notes } = designs.apply(token, choice)
      log({ event: 'design-pack', action: 'install', id: record.id, cid: record.cid ?? null, skin: record.skinId ?? null })
      // Her, from now on: the brain starts again for her once this answer is out.
      if (choice.switchTo && record.cid !== undefined) api.characterUse(record.cid)
      return { record, notes }
    },
    chatScenes: () => {
      // 纯聊模式 goes round her scenes: those of what she wears, then every 桌面 picture or clip of the 素材库.
      const own = webBody.scenes()
      const library_ = library.list('desktop').map((m): ShowMedia => ({
        url: `/api/dsh-her/web/library-file?row=desktop&name=${encodeURIComponent(m.name)}&v=${Math.floor(m.addedAt).toString(36)}`,
        kind: m.kind, layout: 'opaque', name: m.name,
      }))
      const seen = new Set<string>()
      const scenes = [...own, ...library_].filter(m => (seen.has(m.url) ? false : (seen.add(m.url), true)))
      const pet = webBody.showcase().pet
      return { name: character.name, scenes, ...(pet === undefined ? {} : { pet }) }
    },
    placesSet: change => {
      const desk = { ...(change.wallpaper === undefined ? {} : { wallpaper: change.wallpaper }), ...(change.overlay === undefined ? {} : { overlay: change.overlay }) }
      if (Object.keys(desk).length > 0) {
        // Both are sent: the one not named stays as the body shows it now.
        const now = deskPlaces() ?? { wallpaper: bodyMode === undefined || bodyMode === 'wallpaper', overlay: bodyMode === undefined || bodyMode !== 'wallpaper' }
        savePlaces({ ...now, ...desk })
        expectWallpaper(placePrefs.wallpaper === true)
        server?.broadcast({ t: 'config', places: deskPlaces()! })
        // Keep the choice for welcome, and start a stopped desktop on demand.
        if ((desk.wallpaper || desk.overlay) && !herOff && discovery && config.body.launch === 'auto' && !connection().running) api.startBody()
      }
      if (change.tray !== undefined) {
        savePlaces({ tray: change.tray })
        server?.broadcast({ t: 'config', tray: change.tray })
      }
      if (change.holdKey !== undefined) {
        savePlaces({ holdKey: change.holdKey })
        server?.broadcast({ t: 'config', holdKey: change.holdKey })
      }
      if (change.avatar !== undefined) savePlaces({ avatar: change.avatar })
      if (change.petScale !== undefined) {
        const petScale = cleanScale(change.petScale)
        savePlaces({ petScale })
        server?.broadcast({ t: 'config', petScale })
        // The page's floating window takes its new size.
        webBody.reload()
      }
      if (change.web !== undefined) {
        webBody.setChatBackground(change.web)
        if (change.web) refreshBodyPack()
      }
      if (change.webAlways !== undefined && webBody.mode !== 'off') webBody.mode = change.webAlways ? 'on' : 'auto'
      log({ event: 'places', ...change })
    },
    workshopList: () => listProjects(),
    workshopRemove: id => {
      const name = removeProject(id)
      log({ event: 'workshop', action: 'remove', id })
      return name
    },
    packRemove: id => {
      const { name, gone } = removePackOrLook(paths.root, paths.packs, id, [activePack, webBody.activeId(), character.look])
      // The desktop body reads its list from disk the next time; the page's view of it follows now.
      bodyPacks = bodyPacks.filter(p => !gone.includes(p.packId))
      refreshBodyPack()
      log({ event: 'pack', action: 'remove', id, gone })
      return name
    },
    workshopNew: name => {
      if (name === '') throw new Error('先给形象起个名字')
      return saveProject(newProject(`p${Date.now().toString(36)}`, name), mainScreen())
    },
    workshopSave: project => saveProject(project, mainScreen()),
    workshopAvatar: async id => {
      const found = findProject(id)
      if (found === undefined) throw new Error('找不到这个项目')
      await ensureFfmpeg(paths.root, () => {})
      await makeAvatar(found.dir)
      return projectStatus(found.project, found.dir)
    },
    workshopAvatarClip: async id => {
      const found = findProject(id)
      if (found === undefined) throw new Error('找不到这个项目')
      await ensureFfmpeg(paths.root, () => {})
      await makeAvatarClip(found.dir)
      return projectStatus(found.project, found.dir)
    },
    workshopAssignClip: (id, folder, file, clip) => assignClip(id, folder, file, clip, mainScreen()),
    workshopRemoveStray: (id, folder, file) => removeStray(id, folder, file),
    workshopExport: async (id, media) => {
      const dest = await pickFolder('导出到哪个文件夹', '导出到这里')
      return dest === undefined ? undefined : exportProject(id, dest, media)
    },
    workshopImportProject: async () => {
      const path = await pickFolder('选一个形象项目（文件夹，或里面的 形象.json）', '导入', '形象.json')
      return path === undefined ? undefined : importProject(path, mainScreen())
    },
    workshopExamples: () => examples(paths.root),
    workshopOpen: id => {
      const found = findProject(id)
      if (found === undefined) throw new Error('找不到这个项目')
      const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
      spawn(opener, [found.dir], { detached: true, stdio: 'ignore' }).unref()
    },
    lookClips: packId => {
      const packs = listPacks(paths.packs).map(p => ({ id: p.packId, name: p.name }))
      const id = packId ?? webBody.shownPackId() ?? packs[0]?.id
      if (id === undefined || !packs.some(p => p.id === id)) return { packs }
      return { packs, view: webBody.clipsOf(id) }
    },
    lookClipsSave: (packId, changes) => {
      if (!listPacks(paths.packs).some(p => p.packId === packId)) throw new Error('找不到这个外形')
      saveClipUses(join(paths.packs, packId), changes)
      // She shows the new layout at once: the same choice, loaded again.
      const active = desktopConnected() ? activePack : undefined
      if (active !== undefined) broadcast({ t: 'pack.use', packId: active })
      webBody.reload()
    },
    workshopImport: id => {
      const found = findProject(id)
      if (found === undefined) throw new Error('找不到这个项目')
      const body = server?.bodies.at(-1)
      const status = projectStatus(found.project, found.dir)
      if (!status.importable) throw new Error('还没有可以导入的部分：至少要有参考图和桌宠的一段待机，或者一个框好人物区的场景和它的一段待机')
      prepareImport(found.project, found.dir)
      const ready = (folder: string) => status.parts.find(p => p.folder === folder)?.enough === true
      const { project } = found
      const request: LookRequest = {
        id: project.id, name: project.name, dir: found.dir,
        ...(project.desk.on && ready(DESK_DIR) ? { desk: DESK_DIR } : {}),
        ...(project.default === undefined ? {} : { default: project.default }),
        scenes: project.scenes.filter(s => ready(sceneDir(s)) && status.parts.find(p => p.folder === sceneDir(s))?.framed === true).map(s => ({
          id: s.id, name: s.name, folder: sceneDir(s),
          ...(s.hours !== undefined || s.user !== undefined ? { when: { ...(s.hours === undefined ? {} : { hours: s.hours }), ...(s.user === undefined ? {} : { user: s.user }) } } : {}),
        })),
      }
      if (body === undefined) {
        return importHere(async onProgress => {
          const result = await importLook(request, { home: paths.root, packsDir: paths.packs, ...browserScreen(), onProgress })
          return { ok: result.look !== undefined, lines: result.lines, ...(result.look === undefined ? {} : { show: `look:${result.look.id}` }) }
        })
      }
      importStatus = { ...IDLE_IMPORT, state: 'running' }
      void findFfmpeg(paths.root).then(() => body.send({ t: 'look.import', ...request, ...ffmpegForBody() }))
    },
    setLook: change => {
      if (bodyLook === undefined) throw new Error('现在用的不是多场景的形象')
      if (change.go !== undefined && !bodyLook.scenes.some(s => s.id === change.go)) throw new Error('没有这个场景')
      broadcast({ t: 'look.set', ...change })
    },
    bodyManual: async (): Promise<ManualInstall> => {
      manualRelease ??= await latestRelease(config.body.releases)
      return manualInstall(paths.root, manualRelease.base, manualRelease.manifest)
    },
    bodyInstallDownloaded: async () => {
      manualRelease ??= await latestRelease(config.body.releases)
      const updated = installedBody(paths.root) !== undefined
      downloading?.abort()
      installState = { ...installState, state: 'installing', done: 0, total: 0 }
      try {
        const installed = await installDownloaded(paths.root, manualRelease.manifest)
        afterInstall(installed.version, updated)
      } catch (error) {
        installState = { ...installState, state: 'idle' }
        throw error
      }
    },
    bodyCancelDownload: () => {
      downloading?.abort()
    },
    bodyOpenFolder: () => {
      const folder = downloadFolder(paths.root)
      mkdirSync(folder, { recursive: true })
      const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
      spawn(opener, [folder], { detached: true, stdio: 'ignore' }).unref()
    },
    pluginLatest: async () => {
      const latest = await npmLatest()
      return { latest, updateAvailable: compareVersions(latest, PLUGIN_VERSION) > 0 }
    },
    mingInstall: () => {
      if (ming === undefined) throw new Error('声音还没准备好')
      void ming.install().catch(error => ctx.logger.warn(`dsh-her: ${(error as Error).message}`))
    },
    mingUninstall: () => {
      if (usesMing()) api.saveCharacter({ voice: { id: DEFAULT_VOICE, speed: character.voice.speed } })
      ming?.uninstall()
    },
    mingRestart: async () => {
      await ming?.restart()
    },
    mingAddCuda: () => {
      if (ming === undefined) throw new Error('声音还没准备好')
      void ming.addCuda().catch(error => ctx.logger.warn(`dsh-her: ${(error as Error).message}`))
    },
    mingRecheck: () => {
      if (ming === undefined) throw new Error('声音还没准备好')
      void ming.recheck().catch(error => ctx.logger.warn(`dsh-her: ${(error as Error).message}`))
    },
    mingBackend: (build, backend) => {
      if (backend !== 'metal' && backend !== 'vulkan' && backend !== 'cuda' && backend !== 'cpu') throw new Error('没有这种方式')
      ming?.chooseBackend(build, backend)
    },
    mingSettings: patch => {
      const next = ownVoices.saveSettings(patch)
      ming?.setIdleMinutes(next.idleMinutes ?? defaultIdleMinutes())
    },
    mingDesign: async description => {
      if (ming === undefined) throw new Error('声音还没准备好')
      const text = `你好呀，我是${character.name}。今天过得怎么样？有什么想跟我说的吗？`
      const drafts = []
      // Three takes of one description: each comes out a little different; you keep the one you like.
      for (const seed of [11, 22, 33]) {
        const audio = await ming.synthesize({ text, design: description, steps: MING_STEPS.quality, seed })
        const id = ownVoices.addDraft(audio.audio, { kind: 'design', text, description })
        drafts.push({ id, audio: Buffer.from(audio.audio).toString('base64'), durationMs: audio.durationMs })
      }
      return drafts
    },
    mingClone: async (audio, name) => {
      // Off macOS the recording is read by ffmpeg (the desktop body's, one on this computer, or a checked download).
      if (process.platform !== 'darwin' && !await findFfmpeg(paths.root)) await ensureFfmpeg(paths.root, () => {})
      const recording = await prepareRecording(Buffer.from(audio, 'base64'), name, process.platform === 'darwin' ? undefined : ffmpegCommand())
      // What it says, to start from (Ming needs the words); you correct it on the page.
      const heard = await voice?.recognize(recording.pcm16k, 16_000).catch(() => undefined)
      const id = ownVoices.addDraft(recording.wav, { kind: 'clone', text: heard?.text ?? '' })
      return { id, audio: Buffer.from(recording.wav).toString('base64'), durationMs: Math.round(recording.seconds * 1000), text: heard?.text ?? '' }
    },
    mingKeep: (draft, name, change) => ownVoices.keep(draft, name, change),
    mingRemove: id => {
      if (character.voice.id === `${OWN_PREFIX}${id}`) api.saveCharacter({ voice: { id: 'ming:灵风信', speed: character.voice.speed } })
      ownVoices.remove(id)
    },
    memoryRemove: ids => memory.remove(ids),
    memoryConfirm: ids => memory.confirm(ids),
    digest: () => digest(dayOf(new Date())),
    exportMemory: () => memory.exportMarkdown(),
  }

  // Another dsh plugin can give her a voice (docs/设置页与编排设计.md §7):
  // ctx.inject(['herVoices'], c => c.herVoices.register({ id, name, voices, synthesize, recognize? })).
  ctx.effect(() => {
    try {
      return (ctx as unknown as { provide(name: string, value: unknown): () => void }).provide('herVoices', { register: (voice: PluginVoice) => externalVoices.register(voice) })
    } catch (error) {
      ctx.logger.warn(`dsh-her: herVoices not offered (${(error as Error).message})`)
      return () => {}
    }
  }, 'dsh-her: herVoices')
  ctx.effect(() => {
    mkdirSync(dir, { recursive: true })
    mkdirSync(paths.logs, { recursive: true })
    session = new HerSession({
      cid,
      character: () => character,
      performance: () => [performanceSection(bodyPack), stageSection(), usesMing() ? SOUND_SECTION : ''].filter(Boolean).join('\n'),
      playAction,
      // She can put on a skin, or change an SVG of herself, when you ask (§6.4).
      extraTools: () => herLookTools({ ...designDeps, wear: id => skins.use(id) }),
      aboutYou,
      memory,
      dir,
      get route() { return route() },
      services: () => services,
      logger: ctx.logger,
      events: {
        start(attemptId) {
          clearTimeout(stuckTimer)
          awaitingReply = false
          // A reply means someone is talking to her, wherever from (dsh's own page, `/her`).
          initiative.heardYou()
          current = { attemptId, startedAt: Date.now(), sentences: [] }
          log({ event: 'start', attemptId, sinceSendMs: sentAt === undefined ? null : current.startedAt - sentAt })
          broadcast({ t: 'speak.begin', cid, uid: attemptId })
        },
        sentence(attemptId, text) {
          const now = Date.now()
          let seq = 0
          if (current?.attemptId === attemptId) {
            current.firstSentenceAt ??= now
            current.sentences.push(text)
            seq = current.sentences.length - 1
          }
          onFirstSentence?.()
          onFirstSentence = undefined
          problem = undefined
          log({ event: 'sentence', attemptId, text, sinceSendMs: sentAt === undefined ? null : now - sentAt })
          saySentence(attemptId, seq, text)
        },
        end(attemptId, outcome) {
          log({ event: 'end', attemptId, outcome, sinceSendMs: sentAt === undefined ? null : Date.now() - sentAt })
          if (current?.attemptId === attemptId) {
            current.outcome = outcome
            if (current.sentences.length === 0) {
              // No words at all: say why, on her and on the page (a model without a key used to fail silently).
              const model = route()
              void logQuietTurn().then(error => {
                if (error === undefined && outcome === 'committed') return
                const text = error === undefined ? '我刚才没说出话来，模型可能出错了' : explainModelError(error, model === undefined ? '没有模型' : `${model.provider} / ${model.model}`)
                problem = { text, at: Date.now() }
                broadcast({ t: 'bubble', cid, text: `（${text}）`, ttlMs: 12_000 })
              })
            }
            finished.push(current)
            if (finished.length > 20) finished.shift()
          }
          speech?.end(attemptId)
          current = undefined
          refreshTalkSoon()
        },
      },
    } as ConstructorParameters<typeof HerSession>[0])
    if (services !== undefined) open()

    ming = new MingVoice(join(paths.root, 'ming'), join(paths.root, 'uv'), ctx.logger, ownVoices.settings().idleMinutes ?? defaultIdleMinutes())
    voice = new Voice(paths.models, join(paths.root, 'edge-tts'), { ...config.voice, voice: character.voice.id, speed: character.voice.speed }, ctx.logger, { voice: ming, own: ownVoices })
    voice.external = externalVoices
    const herVoice = voice
    void herVoice.start()
    speech = new SpeechQueue((text, cues) => herVoice.synthesize(speakable(text), cues), {
      sentence(uid, seq, text, audio, cues) {
        const withCues = cues.length === 0 ? {} : { cues }
        speakingUntil = Math.max(speakingUntil, Date.now()) + (audio?.durationMs ?? readingMs(text))
        if (audio === undefined) {
          broadcast({ t: 'speak.seg', cid, uid, seq, text, durationMs: text === '' ? 300 : readingMs(text), ...withCues })
          return
        }
        const stream = nextStream++
        if (seq === 0) log({ event: 'first-audio', uid, sinceSendMs: sentAt === undefined ? null : Date.now() - sentAt, durationMs: audio.durationMs })
        const seg: BrainMessage = { t: 'speak.seg', cid, uid, seq, text, durationMs: audio.durationMs, format: audio.format, stream, ...withCues }
        server?.broadcastWithAudio(seg, stream, audio.audio)
        webBody.sendWithAudio(seg, audio.audio)
      },
      end(uid) {
        broadcast({ t: 'speak.end', cid, uid })
      },
    })

    const brain = new BrainServer({
      tokenFile: join(paths.root, 'token'),
      discoveryFile: paths.discovery,
      preferredPort: config.port,
      logger: ctx.logger,
      welcome: client => {
        launched = false
        connectionFailure = undefined
        bodyMode = undefined
        expectWallpaper(placePrefs.wallpaper === true)
        bodyPack = client.hello.packs[0] ?? bodyPack
        // She comes out: her opening clip, when there is one (a body that shows her, not a text client).
        if (client.hello.packs.length > 0) setTimeout(() => playIntro(message => client.send(message), false, client.hello.body.version), 1500)
        // Another character was chosen since this body last dressed: what she wears.
        if (client.hello.packs.length > 0 && people.needsDress('desktop')) {
          const id = readPlay(dir).on ? STAGE_LOOK_ID : character.look
          dressingUntil = Date.now() + 8000
          if (id !== undefined) setTimeout(() => client.send({ t: 'pack.use', packId: id }), 300)
          people.dressed('desktop')
        }
        // The talk bar's lines follow the welcome.
        setTimeout(refreshTalkSoon, 0)
        return {
          t: 'welcome',
          v: PROTOCOL_VERSION,
          sessionId: session?.sessionId ?? '',
          characters: [{ cid, name: character.name, mode: 'overlay' }],
          config: { mic: config.voice.mic, bargeIn: true, focus: initiative.focused, off: herOff, ...bodyPrefs(), ...(character.pixel === undefined ? {} : { pixel: character.pixel }) },
        }
      },
      message: (_client, message, audio) => onBodyMessage(message, audio),
      closed: client => {
        if (!desktopConnected()) {
          connectingSince = Date.now()
          bodyMode = undefined
          expectWallpaper(false)
        }
        refreshBodyPack()
        // Only what that body was doing is lost; another body (or a text-only client) leaving changes nothing.
        for (const [id, pending] of pendingActs) {
          if (pending.body !== client.id) continue
          pendingActs.delete(id)
          pending.settle({ ok: false, reason: 'no body' })
        }
      },
    })
    let launchTimer: NodeJS.Timeout | undefined
    brain.start().then(started => {
      server = brain
      discovery = started
      connectingSince = Date.now()
      if (config.body.launch !== 'auto') return
      launchTimer = setTimeout(async () => {
        if (desktopConnected() || launched) return
        const plan = bodyPlan()
        const record = runningBody(paths.root)
        if (record) {
          if ('missing' in plan) return
          // A recycled pid in body.json must not prevent automatic startup.
          if (await matchesBody(paths.root, plan, record).catch(() => true)) return
          if (server !== brain || desktopConnected() || launched) return
        }
        if ('missing' in plan) {
          // 两种装法: "dsh + 桌面版" is the default, so the desktop program is fetched now, once, unless "dsh 版" was chosen.
          const busy = installState.state === 'checking' || installState.state === 'downloading' || installState.state === 'installing'
          if (shouldAutoInstall({ launch: config.body.launch, desktop: desktopBodyExists(), dev: installState.dev, installed: installedBody(paths.root) !== undefined, choice: installChoice(paths.root), busy })) {
            ctx.logger.info('dsh-her: no desktop program yet; downloading it (dsh + 桌面版, the default)')
            void installLatest(true)
            return
          }
          ctx.logger.info(desktopBodyExists() ? `dsh-her: no body to start yet (${plan.missing}); the "她" page offers to install it` : 'dsh-her: no desktop body on this computer; she lives in the web page')
          return
        }
        startDesktop(plan)
      }, LAUNCH_AFTER_MS)
      launchTimer.unref()
    }, (error: Error) => {
      connectionFailure = 'server'
      ctx.logger.warn(`dsh-her: body server failed to start (${error.message})`)
    })

    // The installed body keeps itself up to date: a check soon after start, then every few hours.
    const updateFirst = setTimeout(() => void installLatest(false), UPDATE_FIRST_MS)
    const updateTimer = setInterval(() => void installLatest(false), UPDATE_CHECK_MS)
    updateFirst.unref()
    updateTimer.unref()
    const digestTimer = setInterval(digestTick, DIGEST_CHECK_MS)
    const noteTimer = setInterval(noteTick, NOTE_CHECK_MS)
    const initiativeTimer = setInterval(() => {
      initiative.tick()
      ensureTouchLines()
    }, INITIATIVE_CHECK_MS)
    initiativeTimer.unref()
    const stageTimer = setInterval(stageTick, 60_000)
    // 素材库 checks and pictures made into clips need ffmpeg: found once now, not on the first click.
    void findFfmpeg(paths.root).catch(() => false)
    // Another character was chosen: the page wears what she wears (a desktop body when it connects).
    if (people.needsDress('web')) {
      try {
        if (readPlay(dir).on) applyStage()
        else {
          const list = webBody.packList()
          const id = character.look !== undefined && list.some(p => p.packId === character.look) ? character.look
            : webBody.activeId() === STAGE_LOOK_ID ? list.find(p => p.packId !== STAGE_LOOK_ID && !p.packId.startsWith(`${STAGE_LOOK}-`))?.packId : undefined
          if (id !== undefined) webBody.use(id)
        }
      } catch (error) {
        ctx.logger.warn(`dsh-her: her look not put on (${(error as Error).message})`)
      }
      people.dressed('web')
      refreshBodyPack()
    }
    stageTimer.unref()
    noteTimer.unref()
    digestTimer.unref()

    return async () => {
      starters.cancel()
      clearTimeout(launchTimer)
      clearTimeout(updateFirst)
      clearInterval(updateTimer)
      clearInterval(digestTimer)
      clearInterval(noteTimer)
      clearInterval(initiativeTimer)
      clearInterval(stageTimer)
      clearTimeout(stuckTimer)
      herVoice.stop()
      voice = undefined
      ming = undefined
      speech = undefined
      const closing = session
      session = undefined
      server = undefined
      closing?.interrupt()
      await Promise.all([closing?.dispose(), brain.stop()])
    }
  })

  // The "她" page's API, on DSH's own authenticated `/api` channel.
  ctx.inject(['connection'], (webCtx) => {
    const connection = (webCtx as unknown as { connection: { fetch: { register(route: { path: string; methods: string[]; requestBody: 'buffered'; fetch: (request: Request) => Promise<Response> }): () => void } } }).connection
    for (const [path, handler] of Object.entries(apiHandlers(api))) {
      webCtx.effect(() => connection.fetch.register({ path: `${API_BASE}${path}`, methods: ['POST'], requestBody: 'buffered', fetch: request => handle(handler, request) }))
    }
    // 形象工坊's example pictures and clips, as files (`?f=reference.png`); only the named slots.
    webCtx.effect(() => connection.fetch.register({
      path: `${API_BASE}/example`, methods: ['GET'], requestBody: 'buffered',
      fetch: async request => {
        const file = exampleFile(paths.root, new URL(request.url).searchParams.get('f') ?? '')
        if (file === undefined) return new Response('not found', { status: 404 })
        const type = file.endsWith('.mp4') ? 'video/mp4' : file.endsWith('.png') ? 'image/png' : 'application/octet-stream'
        return new Response(readFileSync(file), { headers: { 'content-type': type, 'cache-control': 'no-cache' } })
      },
    }))
  })

  ctx.inject(['connection'], (webCtx) => {
    const connection = (webCtx as unknown as { connection: { fetch: { register(route: { path: string; methods: string[]; requestBody: 'buffered' | 'streaming'; fetch: (request: Request) => Response | Promise<Response> }): () => void } } }).connection
    const get = (path: string, fetch: (request: Request) => Response | Promise<Response>) =>
      webCtx.effect(() => connection.fetch.register({ path: `${WEB_BASE}/${path}`, methods: ['GET', 'HEAD'], requestBody: 'buffered', fetch }))
    get('page', () => webBody.asset('index.html'))
    get('renderer.js', () => webBody.asset('renderer.js'))
    get('mic-worklet.js', () => webBody.asset('mic-worklet.js'))
    get('file', request => webBody.file(request))
    get('avatar', request => {
      const active = webBody.activeId()
      const avatar = active?.startsWith('look:') === true ? lookAvatar(active.slice('look:'.length)) : undefined
      const path = new URL(request.url).searchParams.has('clip') ? avatar?.clip : avatar?.path
      return path === undefined ? new Response('not found', { status: 404 }) : fileResponse(path, request, true)
    })
    get('starter-cover', request => starterCover(new URL(request.url).searchParams.get('id') ?? ''))
    get('preset-preview', request => {
      const path = previewPath(paths.root, new URL(request.url).searchParams.get('id') ?? '')
      return path === undefined ? new Response('not found', { status: 404 }) : new Response(readFileSync(path), { headers: { 'content-type': 'image/png', 'cache-control': 'private, no-cache' } })
    })
    get('events', request => webBody.connect(request.signal, () => {
      webBody.send({ t: 'welcome', v: PROTOCOL_VERSION, sessionId: session?.sessionId ?? '', characters: [{ cid, name: character.name, mode: 'overlay' }], config: { mic: config.voice.mic, bargeIn: true, focus: initiative.focused, off: herOff } })
      refreshBodyPack()
      refreshTalkSoon()
      log({ event: 'web-body', state: 'connected' })
    }, () => {
      refreshBodyPack()
      log({ event: 'web-body', state: 'closed' })
      for (const [id, pending] of pendingActs) {
        if (pending.body !== WEB_BODY_ID) continue
        pendingActs.delete(id)
        pending.settle({ ok: false, reason: 'no body' })
      }
    }))
    // A skin of one's own as a zip, to keep or send to someone; and the template for making one by hand.
    const download = (data: Uint8Array, name: string) => new Response(data, { headers: {
      'content-type': 'application/zip', 'content-length': String(data.length), 'x-content-type-options': 'nosniff',
      'content-disposition': `attachment; filename="skin.zip"; filename*=UTF-8''${encodeURIComponent(name)}`,
    } })
    get('skin-zip', request => {
      const id = new URL(request.url).searchParams.get('id') ?? ''
      try {
        return download(skins.zip(id), `${skins.get(id)?.skin.name ?? id}.zip`)
      } catch (error) {
        return new Response((error as Error).message, { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
      }
    })
    // A 设计包 of the character of now (docs/设计包格式.md §7).
    get('design-export', request => {
      const q = new URL(request.url).searchParams
      const requested = (q.get('parts') ?? '').split(',')
      const parts = new Set(EXPORT_PARTS.filter(p => requested.includes(p)))
      try {
        const changes = q.get('changes')?.trim() ?? ''
        const { zip } = designs.export({
          parts, id: q.get('id') ?? '', name: q.get('name') ?? '', author: q.get('author') ?? '', version: q.get('version') ?? '1.0.0', license: q.get('license') ?? '',
          description: q.get('description') ?? '', homepage: q.get('homepage') ?? '', changes,
          ...(q.get('community') === '1' ? { community: {
            licenseUrl: q.get('licenseUrl') ?? '', changes: [changes],
            credits: [{ author: q.get('sourceAuthor') ?? '', source: q.get('sourceUrl') ?? '', role: q.get('sourceRole') ?? '' }],
          } } : {}),
        })
        log({ event: 'design-pack', action: 'export', parts: [...parts] })
        return download(zip, `${q.get('name') || character.name}.zip`)
      } catch (error) {
        return new Response((error as Error).message, { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } })
      }
    })
    get('skin-template', () => download(makeZip([
      { name: 'my-skin/skin.json', data: new TextEncoder().encode(`${JSON.stringify(SKIN_TEMPLATE, null, 2)}\n`) },
      { name: 'my-skin/background.svg', data: new TextEncoder().encode(SKIN_TEMPLATE_SVG) },
      { name: 'my-skin/README.md', data: new TextEncoder().encode(skinReadme()) },
    ]), 'dsh-her 皮肤模板.zip'))
    // A file of a skin (its background, font, clip, CSS).
    get('skin-file', request => {
      const query = new URL(request.url).searchParams
      const path = skins.file(query.get('id') ?? '', query.get('f') ?? '')
      return path === undefined ? new Response('not found', { status: 404 }) : fileResponse(path, request)
    })
    // A file of the 素材库, to show it in its grid and in 编排.
    get('library-file', request => {
      const query = new URL(request.url).searchParams
      const path = library.path(query.get('row') ?? '', query.get('name') ?? '')
      return path === undefined ? new Response('not found', { status: 404 }) : fileResponse(path, request)
    })
    // A file of a 形象工坊 project (its photo, crop.png …), to frame or to download.
    get('project-file', request => {
      const query = new URL(request.url).searchParams
      const found = findProject(query.get('id') ?? '')
      const path = found === undefined ? undefined : packFile(dirname(found.dir), basename(found.dir), query.get('f') ?? '')
      return path === undefined ? new Response('not found', { status: 404 }) : fileResponse(path, request)
    })
    // Files from the browser, streamed to disk: a materials folder (`batch`) or into a project (`project`).
    webCtx.effect(() => connection.fetch.register({
      path: `${WEB_BASE}/upload`, methods: ['POST'], requestBody: 'streaming',
      fetch: async request => {
        const answer = (status: number, value: Record<string, unknown>) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
        // Refused: read the body first, or the browser sees a dropped connection instead of the reason.
        const refuse = async (message: string) => {
          for await (const _chunk of request.body as unknown as AsyncIterable<Uint8Array>) { /* discard */ }
          return answer(400, { ok: false, message })
        }
        const query = new URL(request.url).searchParams
        const file = query.get('path') ?? ''
        const project = query.get('project')
        const row = query.get('library')
        const skin = query.get('skin')
        let target: string | undefined
        if (query.get('design') !== null) {
          // A 设计包: looked at only; put in when its parts are chosen (/designs/apply).
          if (!/\.zip$/i.test(file)) return refuse('设计包要是一个 .zip 文件')
          const temp = join(uploadsDir, `design-${Date.now().toString(36)}.zip`)
          mkdirSync(uploadsDir, { recursive: true })
          try {
            await saveUpload(request, temp)
            return answer(200, { ok: true, preview: designs.preview(readFileSync(temp)) })
          } catch (error) {
            return answer(400, { ok: false, message: (error as Error).message })
          } finally {
            rmSync(temp, { force: true })
          }
        }
        if (query.get('skinzip') !== null) {
          // A skin as one zip (downloaded from here, or the template filled in): unpacked into a folder of its own.
          if (!/\.zip$/i.test(file)) return refuse('要是一个 .zip 文件')
          const temp = join(uploadsDir, `skin-${Date.now().toString(36)}.zip`)
          mkdirSync(uploadsDir, { recursive: true })
          try {
            await saveUpload(request, temp)
            const { id, skipped } = skins.importZip(readFileSync(temp), file.replace(/\.zip$/i, ''))
            log({ event: 'skin', action: 'import', id, skipped: skipped.length })
            return answer(200, { ok: true, id, skipped })
          } catch (error) {
            return answer(400, { ok: false, message: (error as Error).message })
          } finally {
            rmSync(temp, { force: true })
          }
        }
        if (skin !== null) {
          // A skin's folder: skin.json and its pictures, font, clip, CSS (an SVG loses what could run; CSS may not reach out).
          target = skins.target(skin, file)
          if (target === undefined) return refuse(`皮肤里只能放 skin.json、图片（也可以是 svg）、字体、视频和 .css，名字只能用字母、数字、中文和 -：${file}`)
          const size = await saveUpload(request, target)
          if (/\.svg$/i.test(target)) writeFileSync(target, cleanSvg(readFileSync(target, 'utf8')).svg)
          if (/\.css$/i.test(target) && !safeSkinCss(readFileSync(target, 'utf8'))) {
            rmSync(target, { force: true })
            return answer(400, { ok: false, message: `${file}：皮肤的 CSS 里不能有 url() 和 @import，没收` })
          }
          return answer(200, { ok: true, size })
        } else if (row !== null) {
          // 素材库: one picture or clip, by its own name, into its row.
          target = library.target(row, file)
          if (target === undefined) return refuse(`素材库只收图片和视频，名字里不能有 / \\ : * ? " < > |：${file}`)
        } else {
          const root = project === null ? uploadTarget(uploadsDir, query.get('batch') ?? '') : findProject(project)?.dir
          target = root === undefined ? undefined : uploadTarget(root, file)
          if (target === undefined) return refuse(`不能放到这里：${file}`)
          if (!uploadAllowed(file)) return refuse(`不支持这种文件：${file}`)
        }
        try {
          const size = await saveUpload(request, target)
          if (row !== null) {
            // 素材库: an SVG loses what could run; every file is looked at once against the spec.
            const cleaned = library.cleanSvg(target)
            const name = basename(target).replace(/\.[^.]+$/, '')
            const info = await findFfmpeg(paths.root).then(found => (found ? library.examine(row as LibraryRow, name) : undefined)).catch(() => undefined)
            return answer(200, { ok: true, size, cleaned, warnings: info === undefined ? [] : checkMaterial(row, info) })
          }
          return answer(200, { ok: true, size })
        } catch (error) {
          return answer(500, { ok: false, message: (error as Error).message })
        }
      },
    }))
    // What you said in the page: 16-bit mono PCM at 16 kHz, as a desktop body sends it.
    webCtx.effect(() => connection.fetch.register({
      path: `${WEB_BASE}/utterance`, methods: ['POST'], requestBody: 'buffered',
      fetch: async request => {
        const query = new URL(request.url).searchParams
        const pcm = new Uint8Array(await request.arrayBuffer())
        onBodyMessage({ t: 'user.utterance', cid, uttId: query.get('uttId') ?? `w${Date.now()}`, format: 'pcm16@16k', durationMs: Number(query.get('durationMs')) || 0, stream: 0 }, pcm)
        return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } })
      },
    }))
    webCtx.effect(() => () => webBody.close())
  })

  ctx.inject([...SERVICES], (serviceCtx) => {
    serviceCtx.effect(() => {
      services = serviceCtx as unknown as DshServices
      open()
      return () => { services = undefined }
    })
  })

  /**
   * M0 spike: send a prompt, interrupt right after her first sentence, then
   * read her session back and report what DSH recorded for the cut reply.
   */
  const checkInterrupt = async (her: HerSession, prompt: string): Promise<{ kind: 'success' | 'error'; text: string }> => {
    const query = services?.sessionQuery
    const id = her.sessionId
    const before = query === undefined || id === undefined ? -1 : Math.max(-1, ...(await query.readSession(id)).events.map(e => e.seq))
    const first = new Promise<void>(resolve => { onFirstSentence = resolve })
    sentAt = Date.now()
    const agent = await her.say(prompt, 'command')
    const timeout = new Promise<'timeout'>(resolve => setTimeout(() => resolve('timeout'), 60_000).unref())
    if (await Promise.race([first, timeout]) === 'timeout') return { kind: 'error', text: '60 秒内没有等到第一句' }
    const cutAt = Date.now()
    her.interrupt()
    await agent.whenIdle()
    const idleMs = Date.now() - cutAt
    const events = query === undefined || her.sessionId === undefined ? [] : (await query.readSession(her.sessionId)).events.filter(e => e.seq > before)
    const message = events.filter(e => e.type === 'assistant/message').at(-1)?.data as { interrupted?: boolean; usage?: unknown; message?: { content?: Array<{ type: string; text?: string }> } } | undefined
    const kept = message?.message?.content?.filter(b => b.type === 'text').map(b => b.text ?? '').join('') ?? ''
    const end = events.filter(e => e.type === 'turn/end').at(-1)?.data as { reason?: { kind?: string } } | undefined
    log({ event: 'interrupt-check', idleMs, turnEnd: end?.reason?.kind ?? null, interrupted: message?.interrupted ?? null, kept, usage: message?.usage ?? null, eventTypes: events.map(e => e.type) })
    return {
      kind: 'success',
      text: [
        `第一句后 ${idleMs} ms 停稳`,
        `turn/end：${end?.reason?.kind ?? '（无）'}`,
        `assistant/message.interrupted：${message?.interrupted === true ? 'true' : String(message?.interrupted)}`,
        `DSH 记下的前半段（${[...kept].length} 字）：${kept.slice(0, 120)}${[...kept].length > 120 ? '…' : ''}`,
      ].join('\n'),
    }
  }

  /** M0 spike: what her last model request carried (tools, system prompt) and what it cost. */
  const diagnose = async (her: HerSession): Promise<{ kind: 'success' | 'error'; text: string }> => {
    const query = services?.sessionQuery
    const id = her.sessionId
    if (query === undefined || id === undefined) return { kind: 'error', text: '会话还没建好' }
    const events = (await query.readSession(id)).events
    const header = events.filter(e => e.type === 'request/header').at(-1)?.data as Record<string, unknown> | undefined
    const usage = events.filter(e => e.type === 'assistant/message' && (e.data as { usage?: unknown }).usage !== undefined).at(-1)?.data as { usage?: unknown } | undefined
    const system = events.filter(e => e.type === 'system/message').at(-1)?.data as { message?: unknown } | undefined
    const result = {
      headerKeys: header === undefined ? null : Object.keys(header),
      systemChars: system === undefined ? null : JSON.stringify(system.message).length,
      usage: usage?.usage ?? null,
      bodies: server?.bodies.map(b => `${b.hello.body.kind} ${b.hello.body.version} ${b.hello.body.os}`) ?? [],
      voice: voice?.status ?? null,
      server: server?.url ?? null,
    }
    log({ event: 'diagnose', ...result })
    return { kind: 'success', text: JSON.stringify(result, null, 2) }
  }

  /**
   * `/her 记忆`: what she remembers, with ids. `/her 确认 f3 f4`, `/her 忘掉 f3 e2`,
   * `/her 整理` (digest today now), `/her 导出记忆` (a Markdown file).
   */
  const memoryCommand = (text: string): Promise<{ kind: 'success' | 'error'; text: string }> | undefined => {
    const [word = '', ...rest] = text.split(/\s+/)
    const ids = rest.map(id => id.replace(/^#/, '')).filter(Boolean)
    if (MEMORY_WORDS.has(word)) {
      const { facts, episodes, diary } = memory.list()
      const lines = [
        `关于你（${facts.length}）：`,
        ...facts.map(f => `  ${f.id} ${f.text}${f.status === 'candidate' ? '（待确认）' : ''}${f.sensitive ? '（敏感）' : ''}`),
        `事件（${episodes.length}）：`,
        ...episodes.map(e => `  ${e.id} ${e.at.slice(0, 10)} ${e.text}${e.due === undefined ? '' : `（${e.due}）`}`),
        `日记：${diary.length === 0 ? '还没有' : diary.join('、')}`,
        `文件在 ${join(dir, 'memory')}`,
        '确认：/her 确认 f3 ｜ 删除：/her 忘掉 f3 e2 ｜ 现在整理今天：/her 整理 ｜ 导出：/her 导出记忆',
      ]
      return Promise.resolve({ kind: 'success', text: lines.join('\n') })
    }
    if (word === '确认') return Promise.resolve({ kind: 'success', text: `确认了 ${memory.confirm(ids)} 条。` })
    if (word === '忘掉' || word === 'forget') {
      if (ids.length === 0) return Promise.resolve({ kind: 'error', text: '用法：/her 忘掉 f3 e2（编号见 /her 记忆）' })
      return Promise.resolve({ kind: 'success', text: `删掉了 ${memory.remove(ids)} 条。` })
    }
    if (word === '整理') return digest(dayOf(new Date())).then(report => ({ kind: 'success' as const, text: report }))
    if (word === '导出记忆') {
      const file = join(dir, 'memory', `她记得的事-${dayOf(new Date())}.md`)
      writeFileSync(file, memory.exportMarkdown())
      return Promise.resolve({ kind: 'success', text: `导出到 ${file}` })
    }
    return undefined
  }

  ctx.inject(['commands'], (commandCtx) => {
    const commands = (commandCtx as unknown as { commands: CommandsLike }).commands
    commandCtx.effect(() => commands.register({
      name: 'her',
      description: 'dsh-her: talk to her (`/her 你好`), stop her (`/her 停`), or show her session',
      input: { hint: '[想对她说的话 | 停]' },
      async handler(invocation) {
        if (session === undefined) return { kind: 'error', text: 'dsh-her：还没有启动' }
        const text = invocation.rawInput.trim()
        if (text === '') {
          const id = session.sessionId
          const bodies = server?.bodies.length ?? 0
          return {
            kind: 'success',
            text: `${session.title}\n会话：${id ?? '还没建好'}\n身体：${bodies} 个已连接（${server?.url ?? '服务未启动'}）\n日志：${join(paths.logs, 'stream.jsonl')}`,
          }
        }
        if (STOP_WORDS.has(text.toLowerCase())) {
          cut()
          return { kind: 'success', text: '已让她停下。' }
        }
        if (text.startsWith(INTERRUPT_CHECK)) return checkInterrupt(session, text.slice(INTERRUPT_CHECK.length).trim() || '给我讲一个很长很长的睡前故事，至少讲十句。')
        if (text === DIAGNOSE) return diagnose(session)
        if (text === OPEN_WORD) {
          return initiative.tryNow().then(said => ({ kind: 'success' as const, text: `她说：${said}` }), (error: Error) => ({ kind: 'error' as const, text: error.message }))
        }
        const memoryReply = memoryCommand(text)
        if (memoryReply !== undefined) return memoryReply
        sentAt = Date.now()
        broadcast({ t: 'state', cid, state: 'think' })
        const before = finished.length
        const agent = await session.say(text, 'command')
        await agent.whenIdle()
        const reply = finished.slice(before).at(-1)
        if (reply === undefined) return { kind: 'error', text: '她没有回复（看 DSH 日志里的模型错误）' }
        const firstMs = reply.firstSentenceAt === undefined ? '—' : `${reply.firstSentenceAt - sentAt} ms`
        return {
          kind: 'success',
          text: `${reply.sentences.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\n（开始生成 ${reply.startedAt - sentAt} ms · 第一句 ${firstMs} · ${reply.outcome}）`,
        }
      },
    }))
  })
}
