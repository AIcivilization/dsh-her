/**
 * HTTP endpoints for the "她" page, on DSH's own authenticated `/api` channel
 * (`ctx.connection.fetch`), so every request has already passed DSH's browser
 * authentication before it gets here.
 *
 * Every endpoint is POST with a JSON body and answers `{ ok: true, … }` or
 * `{ ok: false, message }`. The page polls `/state`; changes answer with the
 * fresh state, so the page never shows something the brain does not have.
 */

import type { Character } from '../core/index.ts'
import type { BodyMessage, LookView, PackSummary, SettingsPage, TalkView, WallpaperState, WindowMode } from '../protocol/index.ts'
import type { ClipUse, ClipsView } from '../pack/types.ts'
import type { Stage } from '../pack/stage.ts'
import type { Skin } from '../core/skin.ts'
import type { IntroSettings } from '../core/intro.ts'
import type { PixelBackground, PixelLook } from '../core/pixel.ts'
import type { PixelEntry } from './pixels.ts'
import type { DraftSummary, DraftView } from './pixel-drafts.ts'
import type { ChatView } from './pixel-chat.ts'
import type { PluginStatus, PluginVoiceEntry, VoicesConfig } from '../voice/external.ts'
import type { LibraryRow, Material } from './library.ts'
import type { StageVersion } from './stage-store.ts'
import type { CharacterCard } from './characters.ts'
import type { DesignChoice, DesignPacks, InstalledDesign } from './design-packs.ts'
import type { StarterProgress } from './starter-designs.ts'
import type { ShowMedia, WebConfig, WebMode, WebPlace, WebScope, WebVeil } from './web-body.ts'

/** 编排 for the page: the stage, what is wrong in it, the 素材库, the looks it can use whole, the versions to go back to. */
export interface StageView {
  stage?: Stage
  problems: string[]
  library: Record<LibraryRow, Material[]>
  missing: string[]
  packs: Array<{ id: string; name: string; layer: 'overlay' | 'scene' }>
  versions: StageVersion[]
  /** She plays this stage (else what was chosen under 外形), and what of it cannot be played yet. */
  playing: boolean
  playNotes: string[]
}

/** Outside voices for the page. `keys`: which are set ("xf.apiKey": true), never their values. */
export interface VoicesView extends VoicesConfig {
  /** Voice plugins (docs/声音插件约定.md): what each offers, whether it can speak, whether it is shown here. */
  plugins: Array<{ provider: string; name: string; about?: string; api: number; voices: PluginVoiceEntry[]; status: PluginStatus; shown: boolean; listens: boolean }>
  /** 小米 MiMo's own voices. */
  mimoVoices: PluginVoiceEntry[]
  /** 阿里云百炼's key comes from DASHSCOPE_API_KEY (the page cannot change it). */
  dashscopeFromEnv: boolean
  keys: Record<string, boolean>
  /** Her voice now. */
  current: string
}

/** Skins for the page: each with what is wrong in it and when its files changed; the one in use; her opening clip. */
export interface SkinsView {
  skins: Array<Skin & { problems: string[]; rev: number }>
  current: string | null
  intro: IntroSettings
  introClips: Material[]
  /** The skin in use has an opening clip of its own. */
  skinIntro: boolean
}

/** 像素动画 for the page (docs/像素动画设计.md §8): all of them, the chat background, the opening clip. */
export interface PixelsView {
  items: PixelEntry[]
  background: PixelBackground
  intro: IntroSettings
  /** 像素工坊's drafts not thrown away (docs/像素工坊设计.md). */
  drafts: DraftSummary[]
}

/** The opening clip a dsh page plays: a clip's address, or a 像素动画 and how it is drawn. */
export interface WebIntro {
  url?: string
  pixel?: { id: string; look: PixelLook }
  when: 'every' | 'daily'
}

/** Her small picture in the page, and its moving version when she has one. */
export interface AvatarView {
  url: string
  clipUrl?: string
  /** A plain clip from the 素材库 (编排's avatar row), played as it is. */
  videoUrl?: string
  /** How much of its bottom hangs below the table's edge. */
  overhang: number
}
import type { Fact, Episode } from '../memory/store.ts'
import type { ReportLine } from './import-status.ts'
import type { LookProject, WorkshopCard } from '../core/workshop.ts'
import type { ProjectStatus } from './workshop.ts'
import type { InstallState, ManualInstall } from './body-install.ts'
import type { ConnectionIssue } from './body-launcher.ts'
import type { MingStatus } from '../voice/ming.ts'
import type { MingSettings, OwnVoice } from '../voice/ming-voices.ts'

import type { InitiativeSettings, PersonaFromCard, SplitSettings } from '../core/index.ts'
import type { FocusChoice, InitiativeView } from './initiative.ts'
import type { Preset } from './presets.ts'

export const API_BASE = '/api/dsh-her'

/** What a clip of a development pack can be used for (the "画面" card). */
const CLIP_USES: ClipUse[] = ['idle', 'listen', 'talk', 'think', 'shy', 'happy', 'fall-asleep', 'sleep', 'none']

export interface StateView {
  platform: string
  /** This plugin's version. */
  version: string
  character: Character
  /** The model she uses now; `chosen` = picked on the "她" page (else the config's or DSH's default). */
  model: { provider: string; model: string; effort?: string; chosen: boolean } | null
  /** status: listening (local recognition); speaking: the service of her voice; ming: the local Ming voice and her own voices. */
  voice: {
    status: string
    speaking: { status: string; service: string; error?: string }
    id: string
    /** The name of her voice when it is an outside one (a plugin's, 小米 MiMo's …), not its id. */
    extName?: string
    speed: number
    ming: MingStatus & { installed: boolean; settings: MingSettings; own: OwnVoice[] }
  }
  body: {
    connected: boolean
    /** A body process is running (it may still be connecting). */
    running: boolean
    connectionIssue?: ConnectionIssue
    /** There is a body to start (the development one, or the installed app). */
    canStart: boolean
    /** This computer can have the desktop body; else she only lives in the web page (a VPS, Linux). */
    desktopExists: boolean
    /** The installed body app: installing, updating, a newer version waiting for a restart. */
    install: InstallState
    info?: { kind: string; version: string; os: string }
    pack?: PackSummary
    packs: PackSummary[]
    activePack?: string
    mode?: WindowMode
    /** The desktop could not put the scene behind the icons. The switch stays on for retry. */
    wallpaperFailed?: boolean
    wallpaperState?: WallpaperState | 'timeout'
    /** The look on screen, with its scenes (when a look rather than a single pack is chosen). */
    look?: LookView
    /** The web body: she in DSH's own page (no desktop needed). */
    web: { mode: WebMode; connected: boolean; show: boolean; place: WebPlace; scope: WebScope; canBackground: boolean; veil: WebVeil; avatar?: AvatarView }
    /** The body's screens (logical size, scale), for advice on sizes. */
    screens?: Array<{ w: number; h: number; scale: number }>
  }
  import: { state: 'idle' | 'picking' | 'running' | 'done' | 'failed'; done: number; total: number; step: string; lines: ReportLine[] }
  heard?: { text: string; at: number }
  /** Her conversations: the bar's lines, this one and the earlier ones, when a new one starts by itself. */
  talk: TalkView & { split: SplitSettings; current: string | null }
  /** Her speaking first: settings, focus, and why she is quiet right now. */
  initiative: InitiativeView
  /** Ready-made looks offered on the release, and the one being fetched. */
  presets: { list: Preset[]; active?: { id: string; state: 'downloading' | 'failed'; done: number; total: number; error?: string } }
  starter?: StarterProgress
  /** Where she appears, each on its own (§13). The desktop ones are the desktop body's; `holdKey`: hold a key in any program to talk. */
  places: { wallpaper: boolean; overlay: boolean; web: boolean; webAlways: boolean; avatar: boolean; tray: boolean; holdKey: boolean; petScale: number }
  /** What she shows now in the wallpaper and floating on top, for the picture on 总览. */
  show: { desktop?: ShowMedia; pet?: ShowMedia }
  /** Her 三视图 (素材库's `sheet` row): what every other picture and clip of her is made from. */
  sheet: { name: string; url: string; chosen: boolean } | null
  /** Who the brain runs for now, and everyone there is (several characters). */
  cid: string
  characters: CharacterCard[]
  /** She is switched off: not shown, not listening, not speaking (the big button on her page). */
  off: boolean
  /** The skin dsh wears (its name), and whether she plays 编排 — for the picture on 主界面. */
  skin: string | null
  stagePlaying: boolean
  /** Her last reply failed with no words (the model had no key, no quota …): why, and what to do. */
  problem?: { text: string; at: number }
  memory: { facts: Fact[]; episodes: Episode[]; diary: string[]; lastDigestDay: string | null }
  /** 素材跟人物走 (docs/设计图与整体整理.md §7): handed out to each character, or taken back to one for all. */
  materials: { state: 'moved' | 'reverted' | 'none'; at?: number }
}

export interface ApiRuntime {
  state(): StateView
  saveCharacter(patch: Partial<Character>): Character
  expandPersona(input: { name: string; idea: string; callYou: string; pronoun: string }): Promise<string>
  tryPersona(input: { name: string; persona: string; callYou: string; pronoun: string; history: Array<{ who: 'you' | 'her'; text: string }>; message: string }): Promise<string>
  /** A persona card someone has, written up as her name and persona (not saved). */
  personaFromCard(text: string): Promise<PersonaFromCard>
  talkNew(): Promise<void>
  /** 回到整理前, and handing out again: the brain starts again after either. */
  materialsUndo(): void
  materialsRedo(): void
  talkResume(id: string): Promise<void>
  /** Ask a dsh page to open this conversation (the next one that checks in). */
  talkOpen(): void
  talkSplit(change: Partial<SplitSettings>): void
  initiativeSet(change: Partial<InitiativeSettings>): void
  initiativeFocus(choice: FocusChoice): void
  /** Switch her off, or call her back. */
  setOff(off: boolean): void
  /** Several characters: a new one (her id), choosing who is here (the brain starts again for her), removing one. */
  characterNew(input: { name: string; copy: boolean }): string
  characterUse(cid: string): void
  characterRemove(cid: string): void
  /** 编排 and 素材库 (docs/设置页与编排设计.md §2, §3). */
  stageGet(): StageView
  /** "+AI": the design session, told what to change; its id to open in dsh. */
  designOpen(focus: string): Promise<{ sessionId: string }>
  /** "AI 做一套" (§18): a new guided skin conversation (or one changing skin `id`); its id to open in dsh. */
  designSkin(id: string | undefined): Promise<{ sessionId: string }>
  /** An SVG back to the one before its last change. */
  libraryUndo(row: string, name: string): StageView
  /** Outside voices (§7): the services, which keys are set (never the keys), who listens. */
  voicesGet(): Promise<VoicesView>
  voicesSave(config: unknown): Promise<VoicesView>
  voicesSecret(provider: string, field: string, value: string): Promise<VoicesView>
  voicesTest(voice: string): Promise<{ ms: number; durationMs: number; audio: string; format: string }>
  /** Skins and her opening clip (§4). */
  skinsGet(): SkinsView
  skinsUse(id: string | undefined): SkinsView
  skinsRemove(id: string): SkinsView
  introSet(change: Partial<IntroSettings>): SkinsView
  introPlay(): void
  /** 像素动画 (docs/像素动画设计.md): the list, a file's code, keeping one the page has tried, the chat background. */
  pixelsGet(): PixelsView
  pixelsCode(id: string): string
  pixelsAdd(input: { name: string; code: string; info: unknown; thumb?: unknown; frameMs?: unknown }): PixelsView & { id: string }
  pixelsRemove(id: string): PixelsView
  pixelsBackground(change: unknown): PixelsView
  /** 像素工坊 (docs/像素工坊设计.md): drafts and their versions; saving one as a 像素动画. */
  draftNew(from?: string): DraftView
  draftGet(id: string): DraftView
  draftAdd(id: string, code: string, note: string, look?: unknown): DraftView
  draftPick(id: string, n: number): DraftView
  draftSet(id: string, change: { name?: unknown; look?: unknown; auto?: unknown }): DraftView
  draftSave(id: string, tried: { info: unknown; thumb?: unknown; frameMs?: unknown }): PixelsView & { pixel: string; draft: DraftView }
  draftRemove(id: string): PixelsView
  /** 像素工坊's AI (docs/像素工坊设计.md §3): the chat, saying something, stopping it, the page's answer to a try, the session to open in dsh. */
  chatView(id: string): ChatView
  chatSend(id: string, text: string): Promise<ChatView>
  chatStop(id: string): ChatView
  chatNote(id: string, text: string): ChatView
  chatProbe(id: string, req: string, result: unknown): void
  chatSession(id: string): Promise<string>
  stagePlay(on: boolean): StageView
  stageSave(stage: unknown): StageView
  stageRestore(id: string): StageView
  libraryRename(row: string, from: string, to: string): StageView
  libraryRemove(row: string, name: string): StageView
  /** "抠掉背景": a transparent copy of a material; its name. */
  libraryKey(row: string, name: string): Promise<StageView & { made: string }>
  /** Which picture of the `sheet` row is her 三视图 (undefined: none chosen). */
  sheetSet(name: string | undefined): void
  /** Have her say something now; what she said. */
  initiativeTry(): Promise<string>
  /** Read the list of ready-made looks, with their pictures. */
  presetsRefresh(): Promise<Preset[]>
  /** Download a ready-made look and show it (progress in the state). */
  presetUse(id: string): void
  presetCancel(): void
  previewVoice(id: string, speed: number, text: string): Promise<{ audio: string; format: 'wav' | 'mp3'; durationMs: number }>
  /** Downloading the body by hand: the links, where the file goes, whether it is there yet. */
  bodyManual(): Promise<ManualInstall>
  /** Check and install the zip downloaded by hand. */
  bodyInstallDownloaded(): Promise<void>
  bodyCancelDownload(): void
  bodyOpenFolder(): void
  /** The web body: whether to show, her config, a message from the page, the setting. */
  /** `remote`: the page is open on another device than the one running dsh. */
  webStatus(screen: { w: number; h: number; scale: number } | undefined, remote: boolean): { cid: string; show: boolean; pill: boolean; veil: WebVeil; mode: WebMode; place: WebPlace; scope: WebScope; canBackground: boolean; focus: boolean; open?: string; page?: SettingsPage; chat?: boolean; avatar?: AvatarView; skin?: { id: string; rev: number }; intro?: WebIntro; pixelBg?: PixelBackground }
  /** A new folder for files coming from the browser, and importing it as a pack (with no desktop body). */
  webNewBatch(): string
  importBatch(batch: string, name?: string): Promise<void>
  /** Framing a 形象工坊 scene in the page: its photo and region, and saving the region. */
  workshopFrameInfo(id: string, sceneId: string): Promise<{ width: number; height: number; file: string; region?: { x: number; y: number; width: number; height: number } }>
  workshopFrameSave(id: string, sceneId: string, region: { x: number; y: number; width: number; height: number }): Promise<ProjectStatus>
  webConfig(remote: boolean): WebConfig
  webSend(message: BodyMessage): void
  webSetPlace(change: { place?: WebPlace; scope?: WebScope }): void
  webSetVeil(change: Partial<WebVeil>): void
  /** 设计包: what came in, and what the character of now could go out with. */
  designsList(): ReturnType<DesignPacks['list']>
  designStart(ids: string[]): Promise<InstalledDesign>
  designCancel(): void
  designUse(key: string): InstalledDesign
  designRemove(key: string): void
  designPrompts(key: string, text: string): void
  /** Put in the parts chosen of a pack looked at before. */
  designApply(token: string, choice: DesignChoice): { record: InstalledDesign; notes: string[] }
  /** "移走" on the 形象 page: a 外形包 or 形象 (`look:<id>`) aside, kept in `.removed`; its name. */
  packRemove(id: string): string
  /** "移走" on the 形象工坊 page: a project's folder aside; its name. */
  workshopRemove(id: string): string
  /** 纯聊模式: her scenes to go round, and her figure. */
  chatScenes(): { name: string; scenes: ShowMedia[]; pet?: ShowMedia }
  placesSet(change: { wallpaper?: boolean; overlay?: boolean; web?: boolean; webAlways?: boolean; avatar?: boolean; tray?: boolean; holdKey?: boolean; petScale?: number }): void
  webSetMode(mode: WebMode): void
  /** The newest plugin on npm, for hosts without dshmarket (which otherwise answers this). */
  pluginLatest(): Promise<{ latest: string; updateAvailable: boolean }>
  /** The local Ming voice: install (progress shows in the state), uninstall, start again after errors, settings. */
  mingInstall(): void
  mingUninstall(): void
  mingRestart(): Promise<void>
  mingSettings(patch: Partial<MingSettings>): void
  /** audio.cpp's Ming: download the CUDA build and measure it; measure every backend again; use one of them. */
  mingAddCuda(): void
  mingRecheck(): void
  mingBackend(build: string, backend: string): void
  /** Three takes of a voice from its description, each kept as a draft to listen to. */
  mingDesign(description: string): Promise<Array<{ id: string; audio: string; durationMs: number }>>
  /** A recording to clone (base64, its file name for the format): a draft, with what it says as recognized. */
  mingClone(audio: string, name: string): Promise<{ id: string; audio: string; durationMs: number; text: string }>
  /** Keep a draft as one of her voices (a clone needs consent and the recording's words). */
  mingKeep(draft: string, name: string, change: { text?: string; consent?: boolean }): OwnVoice
  mingRemove(id: string): void
  startBody(): string
  /** Download and install the body app (or a newer one); progress shows in the state. */
  installBody(): void
  /** 两种装法: "dsh" stops a download and is remembered; "both" installs the desktop program. */
  bodyChoose(choice: 'dsh' | 'both'): void
  /** Stop the running body and start it again (to use a newly installed version). */
  restartBody(): Promise<void>
  setMode(mode: WindowMode): void
  pickPack(): void
  usePack(packId: string): void
  setLook(change: { auto?: boolean; locked?: boolean; go?: string; on?: Record<string, boolean> }): void
  /** 形象工坊: projects in the materials folder; create, save, open, frame a scene, import. */
  workshopList(): Array<{ project: LookProject; status: ProjectStatus }>
  workshopNew(name: string): { project: LookProject; status: ProjectStatus }
  workshopSave(project: unknown): { project: LookProject; status: ProjectStatus }
  /** Copy a project to a folder the user picks on the body (undefined: cancelled). */
  workshopExport(id: string, media: boolean): Promise<{ dir: string; files: number } | undefined>
  /** Bring in a project folder (or its 形象.json) the user picks on the body. */
  workshopImportProject(): Promise<{ project: LookProject; status: ProjectStatus } | undefined>
  workshopExamples(): Array<{ card: WorkshopCard; file: string; label: string; ready: boolean }>
  workshopOpen(id: string): void
  /** The "画面" card: the packs there are, and one pack's clips (the one she shows when none is named). */
  lookClips(packId: string | undefined): { packs: Array<{ id: string; name: string }>; view?: ClipsView }
  /** What each clip of a development pack is used for; she shows it at once. */
  lookClipsSave(packId: string, changes: Array<{ id: string; use: ClipUse; desc: string }>): void
  /** Make her small picture from the uploaded one. */
  workshopAvatar(id: string): Promise<ProjectStatus>
  /** The same, moving, from the uploaded clip. */
  workshopAvatarClip(id: string): Promise<ProjectStatus>
  /** A video in a part's folder is this clip; or it is not wanted. */
  workshopAssignClip(id: string, folder: string, file: string, clip: string): { project: LookProject; status: ProjectStatus }
  workshopRemoveStray(id: string, folder: string, file: string): ProjectStatus
  workshopImport(id: string): void | Promise<void>
  memoryRemove(ids: string[]): number
  memoryConfirm(ids: string[]): number
  digest(): Promise<string>
  exportMemory(): string
}

type Body = Record<string, unknown>
type Handler = (body: Body) => Promise<Record<string, unknown>>

class ApiError extends Error {}

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string') throw new ApiError(`${name} 不对`)
  return v
}
const num = (v: unknown, name: string): number => {
  const n = Number(v)
  if (!Number.isFinite(n)) throw new ApiError(`${name} 不对`)
  return n
}
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean) : [])

const MODES = new Set<WindowMode>(['overlay', 'wallpaper', 'window'])

export function apiHandlers(rt: ApiRuntime): Record<string, Handler> {
  const withState = (extra: Record<string, unknown> = {}) => ({ ...extra, state: rt.state() })
  return {
    '/state': async () => withState(),
    '/character': async body => {
      const patch: Partial<Character> = {}
      if (body.name !== undefined) patch.name = str(body.name, '名字').trim()
      if (body.persona !== undefined) patch.persona = str(body.persona, '人设').trim()
      if (body.callYou !== undefined) patch.callYou = str(body.callYou, '称呼').trim()
      if (body.pronoun !== undefined) {
        const p = str(body.pronoun, '人称')
        if (p !== '他' && p !== '她' && p !== 'TA') throw new ApiError('人称只能是 他 / 她 / TA')
        patch.pronoun = p
      }
      if (body.voice !== undefined || body.speed !== undefined) {
        const current = rt.state().character.voice
        patch.voice = { id: body.voice === undefined ? current.id : str(body.voice, '音色'), speed: body.speed === undefined ? current.speed : num(body.speed, '语速') }
      }
      if (body.onboarded !== undefined) patch.onboarded = body.onboarded === true
      if (body.pixel !== undefined) {
        // 0 or null: off; else how many pixels high she is drawn.
        const cells = body.pixel === null ? 0 : num(body.pixel, '像素化显示')
        if (cells !== 0 && (cells < 32 || cells > 480)) throw new ApiError('像素化显示的高度要在 32 到 480 之间')
        patch.pixel = cells === 0 ? undefined : Math.round(cells)
      }
      if (body.model !== undefined) {
        if (body.model === null) patch.model = undefined
        else {
          const m = body.model as Record<string, unknown>
          patch.model = { provider: str(m.provider, '模型'), model: str(m.model, '模型'), ...(m.effort ? { effort: str(m.effort, '思考强度') } : {}) }
        }
      }
      rt.saveCharacter(patch)
      return withState()
    },
    '/persona/card': async body => ({ card: await rt.personaFromCard(str(body.text, '人设卡')) }),
    '/initiative/set': async body => {
      const change: Partial<InitiativeSettings> = {}
      if (body.on !== undefined) change.on = body.on === true
      if (body.perDay !== undefined) change.perDay = num(body.perDay, '次数')
      if (body.quietFrom !== undefined) change.quietFrom = num(body.quietFrom, '安静时段')
      if (body.quietTo !== undefined) change.quietTo = num(body.quietTo, '安静时段')
      rt.initiativeSet(change)
      if (body.focus !== undefined) {
        const focus = str(body.focus, '专注')
        if (focus !== 'off' && focus !== 'span' && focus !== 'always') throw new ApiError('专注的选项不对')
        rt.initiativeFocus(focus)
      }
      return withState()
    },
    '/stage/get': async () => ({ ...rt.stageGet() }),
    '/design/open': async body => rt.designOpen(typeof body.focus === 'string' ? body.focus : ''),
    '/design/skin': async body => rt.designSkin(typeof body.id === 'string' && body.id !== '' ? body.id : undefined),
    '/library/undo': async body => ({ ...rt.libraryUndo(str(body.row, '行'), str(body.name, '素材')) }),
    '/voices/get': async () => ({ ...await rt.voicesGet() }),
    '/voices/save': async body => ({ ...await rt.voicesSave(body.config) }),
    '/voices/secret': async body => ({ ...await rt.voicesSecret(str(body.provider, '服务'), str(body.field, '哪一项'), typeof body.value === 'string' ? body.value : '') }),
    '/voices/test': async body => ({ ...await rt.voicesTest(str(body.voice, '声音')) }),
    '/skins/get': async () => ({ ...rt.skinsGet() }),
    '/skins/use': async body => ({ ...rt.skinsUse(body.id === null || body.id === undefined ? undefined : str(body.id, '皮肤')) }),
    '/skins/remove': async body => ({ ...rt.skinsRemove(str(body.id, '皮肤')) }),
    '/intro/set': async body => {
      const change: Partial<IntroSettings> = {}
      if (typeof body.on === 'boolean') change.on = body.on
      if (typeof body.dsh === 'boolean') change.dsh = body.dsh
      if (body.when === 'every' || body.when === 'daily') change.when = body.when
      if (typeof body.source === 'string') change.source = body.source
      if (typeof body.look === 'object' && body.look !== null) change.look = body.look as PixelLook
      return { ...rt.introSet(change) }
    },
    '/pixels/get': async () => ({ ...rt.pixelsGet() }),
    '/pixels/code': async body => ({ code: rt.pixelsCode(str(body.id, '像素动画')) }),
    '/pixels/add': async body => {
      const code = str(body.code, '代码')
      return { ...rt.pixelsAdd({ name: typeof body.name === 'string' ? body.name : '', code, info: body.info, thumb: body.thumb, frameMs: body.frameMs }) }
    },
    '/pixels/remove': async body => ({ ...rt.pixelsRemove(str(body.id, '像素动画')) }),
    '/pixels/background': async body => ({ ...rt.pixelsBackground(body.change) }),
    '/pixels/draft/new': async body => ({ draft: rt.draftNew(typeof body.from === 'string' && body.from !== '' ? body.from : undefined) }),
    '/pixels/draft/get': async body => ({ draft: rt.draftGet(str(body.id, '草稿')) }),
    '/pixels/draft/add': async body => {
      const code = str(body.code, '代码')
      return { draft: rt.draftAdd(str(body.id, '草稿'), code, typeof body.note === 'string' ? body.note : '', body.look) }
    },
    '/pixels/draft/pick': async body => {
      if (typeof body.n !== 'number' || !Number.isInteger(body.n)) throw new ApiError('哪一版？')
      return { draft: rt.draftPick(str(body.id, '草稿'), body.n) }
    },
    '/pixels/draft/set': async body => ({ draft: rt.draftSet(str(body.id, '草稿'), { name: body.name, look: body.look, auto: body.auto }) }),
    '/pixels/draft/save': async body => ({ ...rt.draftSave(str(body.id, '草稿'), { info: body.info, thumb: body.thumb, frameMs: body.frameMs }) }),
    '/pixels/draft/remove': async body => ({ ...rt.draftRemove(str(body.id, '草稿')) }),
    '/pixels/chat/view': async body => ({ chat: rt.chatView(str(body.id, '草稿')) }),
    '/pixels/chat/send': async body => ({ chat: await rt.chatSend(str(body.id, '草稿'), str(body.text, '要说的话')) }),
    '/pixels/chat/stop': async body => ({ chat: rt.chatStop(str(body.id, '草稿')) }),
    '/pixels/chat/note': async body => ({ chat: rt.chatNote(str(body.id, '草稿'), str(body.text, '要说的话')) }),
    '/pixels/chat/probe': async body => {
      rt.chatProbe(str(body.id, '草稿'), str(body.req, '试跑'), body.result)
      return {}
    },
    '/pixels/chat/session': async body => ({ sessionId: await rt.chatSession(str(body.id, '草稿')) }),
    '/intro/play': async () => {
      rt.introPlay()
      return {}
    },
    '/stage/save': async body => ({ ...rt.stageSave(body.stage) }),
    '/stage/play': async body => {
      if (typeof body.on !== 'boolean') throw new ApiError('缺少 on')
      return { ...rt.stagePlay(body.on) }
    },
    '/stage/restore': async body => ({ ...rt.stageRestore(str(body.id, '版本')) }),
    '/library/rename': async body => ({ ...rt.libraryRename(str(body.row, '行'), str(body.from, '素材'), str(body.to, '新名字')) }),
    '/library/remove': async body => ({ ...rt.libraryRemove(str(body.row, '行'), str(body.name, '素材')) }),
    '/library/key': async body => ({ ...await rt.libraryKey(str(body.row, '行'), str(body.name, '素材')) }),
    '/library/sheet': async body => {
      rt.sheetSet(typeof body.name === 'string' && body.name !== '' ? body.name : undefined)
      return withState()
    },
    '/characters/new': async body => {
      const cid = rt.characterNew({ name: typeof body.name === 'string' ? body.name : '', copy: body.copy === true })
      if (body.use !== false) rt.characterUse(cid)
      return { cid, characters: rt.state().characters }
    },
    '/characters/use': async body => {
      rt.characterUse(str(body.cid, '人物'))
      return {}
    },
    '/characters/remove': async body => {
      rt.characterRemove(str(body.cid, '人物'))
      return withState()
    },
    '/off': async body => {
      if (typeof body.off !== 'boolean') throw new ApiError('缺少 off')
      rt.setOff(body.off)
      return withState()
    },
    '/materials/undo': async () => {
      rt.materialsUndo()
      return withState()
    },
    '/materials/redo': async () => {
      rt.materialsRedo()
      return withState()
    },
    '/talk/state': async () => ({ talk: rt.state().talk }),
    '/talk/new': async () => {
      await rt.talkNew()
      return withState()
    },
    '/talk/resume': async body => {
      await rt.talkResume(str(body.id, '对话'))
      return withState()
    },
    '/talk/open': async () => {
      rt.talkOpen()
      return withState()
    },
    '/talk/split': async body => {
      const hours = body.idleHours === null ? null : body.idleHours === undefined ? undefined : num(body.idleHours, '时间')
      const tokens = body.maxTokens === null ? null : body.maxTokens === undefined ? undefined : num(body.maxTokens, '长度')
      rt.talkSplit({ ...(hours === undefined ? {} : { idleHours: hours }), ...(tokens === undefined ? {} : { maxTokens: tokens }), ...(body.daily === undefined ? {} : { daily: body.daily === true }) })
      return withState()
    },
    '/initiative/try': async () => ({ said: await rt.initiativeTry(), state: rt.state() }),
    '/presets/list': async () => ({ presets: await rt.presetsRefresh(), state: rt.state() }),
    '/presets/use': async body => {
      rt.presetUse(str(body.id, '预设'))
      return withState()
    },
    '/presets/cancel': async () => {
      rt.presetCancel()
      return withState()
    },
    '/persona/expand': async body => ({
      persona: await rt.expandPersona({ name: str(body.name, '名字'), idea: str(body.idea, '描述'), callYou: str(body.callYou ?? '', '称呼'), pronoun: str(body.pronoun ?? '他', '人称') }),
    }),
    '/persona/try': async body => ({
      reply: await rt.tryPersona({
        name: str(body.name, '名字'), persona: str(body.persona, '人设'), callYou: str(body.callYou ?? '', '称呼'), pronoun: str(body.pronoun ?? '他', '人称'),
        history: Array.isArray(body.history) ? (body.history as Array<{ who: 'you' | 'her'; text: string }>).slice(-6) : [],
        message: str(body.message, '消息'),
      }),
    }),
    '/voice/preview': async body => rt.previewVoice(str(body.voice, '音色'), num(body.speed ?? 1, '语速'), str(body.text ?? '你好呀，我在你桌面上等你好久啦。', '试听的话')),
    '/update/plugin-latest': async () => rt.pluginLatest(),
    '/web/status': async body => {
      const s = body.screen as { w?: unknown; h?: unknown; scale?: unknown } | undefined
      const screen = typeof s?.w === 'number' && typeof s.h === 'number' && typeof s.scale === 'number' ? { w: s.w, h: s.h, scale: s.scale } : undefined
      return rt.webStatus(screen, body.remote === true)
    },
    '/web/new-batch': async () => ({ batch: rt.webNewBatch() }),
    '/web/import-batch': async body => {
      await rt.importBatch(str(body.batch, '上传'), typeof body.name === 'string' && body.name.trim() !== '' ? body.name.trim() : undefined)
      return withState()
    },
    '/workshop/frame-info': async body => rt.workshopFrameInfo(str(body.id, '项目'), str(body.scene, '场景')),
    '/workshop/frame-save': async body => {
      const r = body.region as Record<string, unknown> | undefined
      return { status: await rt.workshopFrameSave(str(body.id, '项目'), str(body.scene, '场景'), { x: num(r?.x, '人物区'), y: num(r?.y, '人物区'), width: num(r?.width, '人物区'), height: num(r?.height, '人物区') }) }
    },
    '/web/config': async body => ({ config: rt.webConfig(body.remote === true) }),
    '/web/send': async body => {
      const message = body.message as BodyMessage | undefined
      if (typeof message?.t !== 'string') throw new ApiError('消息不对')
      rt.webSend(message)
      return {}
    },
    '/web/place': async body => {
      const place = body.place
      const scope = body.scope
      if (place !== undefined && place !== 'pet' && place !== 'background') throw new ApiError('放置方式不对')
      if (scope !== undefined && scope !== 'page' && scope !== 'chat') throw new ApiError('背景范围不对')
      rt.webSetPlace({ ...(place === undefined ? {} : { place }), ...(scope === undefined ? {} : { scope }) })
      return withState()
    },
    '/chat/scenes': async () => ({ ...rt.chatScenes() }),
    '/designs/list': async () => ({ ...rt.designsList() }),
    '/designs/start': async body => {
      if (!Array.isArray(body.ids) || !body.ids.every(id => typeof id === 'string')) throw new ApiError('请选择默认设计包')
      return { record: await rt.designStart(body.ids) }
    },
    '/designs/cancel': async () => {
      rt.designCancel()
      return {}
    },
    '/designs/use': async body => ({ record: rt.designUse(str(body.key, '设计包')) }),
    '/designs/remove': async body => {
      rt.designRemove(str(body.key, '设计包'))
      return {}
    },
    '/designs/prompts': async body => {
      rt.designPrompts(str(body.key, '设计包'), str(body.text, '提示词'))
      return {}
    },
    '/pack/remove': async body => {
      const name = rt.packRemove(str(body.id, '外形'))
      return { name, ...withState() }
    },
    '/workshop/remove': async body => ({ name: rt.workshopRemove(str(body.id, '项目')) }),
    '/designs/apply': async body => {
      const c = (body.choice ?? {}) as Record<string, unknown>
      const flag = (key: string) => c[key] === true
      return { ...rt.designApply(str(body.token, '设计包'), { character: flag('character'), switchTo: flag('switchTo'), skin: flag('skin'), wearSkin: flag('wearSkin'), intro: flag('intro'), setIntro: flag('setIntro'), materials: flag('materials'), pixels: flag('pixels'), pixelBackground: flag('pixelBackground') }) }
    },
    '/web/veil': async body => {
      rt.webSetVeil({ ...(typeof body.dim === 'number' ? { dim: body.dim } : {}), ...(typeof body.blur === 'number' ? { blur: body.blur } : {}) })
      return withState()
    },
    '/places': async body => {
      const change: Record<string, boolean | number> = {}
      for (const key of ['wallpaper', 'overlay', 'web', 'webAlways', 'avatar', 'tray', 'holdKey']) if (typeof body[key] === 'boolean') change[key] = body[key] as boolean
      if (typeof body.petScale === 'number') change.petScale = body.petScale
      if (Object.keys(change).length === 0) throw new ApiError('没有要改的')
      rt.placesSet(change)
      return withState()
    },
    '/web/set': async body => {
      const mode = str(body.mode, '显示方式')
      if (mode !== 'auto' && mode !== 'on' && mode !== 'off') throw new ApiError('显示方式不对')
      rt.webSetMode(mode)
      return withState()
    },
    '/body/manual': async () => ({ manual: await rt.bodyManual() }),
    '/body/install-downloaded': async () => {
      await rt.bodyInstallDownloaded()
      return withState()
    },
    '/body/cancel': async () => {
      rt.bodyCancelDownload()
      return withState()
    },
    '/body/open-folder': async () => {
      rt.bodyOpenFolder()
      return {}
    },
    '/voice/ming/install': async () => {
      rt.mingInstall()
      return withState()
    },
    '/voice/ming/uninstall': async () => {
      rt.mingUninstall()
      return withState()
    },
    '/voice/ming/restart': async () => {
      await rt.mingRestart()
      return withState()
    },
    '/voice/ming/cuda': async () => {
      rt.mingAddCuda()
      return withState()
    },
    '/voice/ming/recheck': async () => {
      rt.mingRecheck()
      return withState()
    },
    '/voice/ming/backend': async body => {
      rt.mingBackend(str(body.build, '程序'), str(body.backend, '方式'))
      return withState()
    },
    '/voice/ming/settings': async body => {
      const patch: Partial<MingSettings> = {}
      if (body.quality === 'quality' || body.quality === 'speed') patch.quality = body.quality
      if (typeof body.moods === 'boolean') patch.moods = body.moods
      if (body.idleMinutes !== undefined) {
        // -1: back to the default for this Mac's memory.
        const minutes = num(body.idleMinutes, '停止前的分钟数')
        if (minutes !== -1 && (minutes < 0 || minutes > 24 * 60)) throw new ApiError('停止前的分钟数不对')
        Object.assign(patch, { idleMinutes: minutes === -1 ? undefined : minutes })
      }
      rt.mingSettings(patch)
      return withState()
    },
    '/voice/ming/design': async body => {
      const description = str(body.description, '声音描述').trim()
      if (description.length < 4 || description.length > 300) throw new ApiError('声音描述写 4 到 300 个字')
      return { drafts: await rt.mingDesign(description) }
    },
    '/voice/ming/clone': async body => {
      const audio = str(body.audio, '录音')
      // About 20 MB of recording: far more than the 15 seconds that are used.
      if (audio.length > 28_000_000) throw new ApiError('录音文件太大了，剪一段 15 秒以内的')
      return { draft: await rt.mingClone(audio, str(body.name ?? 'recording.wav', '文件名')) }
    },
    '/voice/ming/keep': async body => {
      const change: { text?: string; consent?: boolean } = {}
      if (body.text !== undefined) change.text = str(body.text, '录音里说的话')
      if (body.consent !== undefined) change.consent = body.consent === true
      return withState({ voice: rt.mingKeep(str(body.draft, '试听'), str(body.name, '名字'), change) })
    },
    '/voice/ming/remove': async body => {
      rt.mingRemove(str(body.id, '声音'))
      return withState()
    },
    '/body/start': async () => withState({ message: rt.startBody() }),
    '/body/mode': async body => {
      const mode = str(body.mode, '模式') as WindowMode
      if (!MODES.has(mode)) throw new ApiError('模式不对')
      rt.setMode(mode)
      return withState()
    },
    '/pack/pick': async () => {
      rt.pickPack()
      return withState()
    },
    '/pack/use': async body => {
      rt.usePack(str(body.packId, '外形包'))
      return withState()
    },
    '/look/set': async body => {
      const change: Parameters<ApiRuntime['setLook']>[0] = {}
      if (typeof body.auto === 'boolean') change.auto = body.auto
      if (typeof body.locked === 'boolean') change.locked = body.locked
      if (typeof body.go === 'string') change.go = body.go
      if (typeof body.on === 'object' && body.on !== null) {
        change.on = Object.fromEntries(Object.entries(body.on as Record<string, unknown>).filter(([, v]) => typeof v === 'boolean')) as Record<string, boolean>
      }
      rt.setLook(change)
      return withState()
    },
    '/body/install': async () => {
      rt.installBody()
      return withState()
    },
    '/body/choose': async body => {
      if (body.choice !== 'dsh' && body.choice !== 'both') throw new ApiError('只有两种装法：dsh 版，或 dsh + 桌面版')
      rt.bodyChoose(body.choice)
      return withState()
    },
    '/body/restart': async () => {
      await rt.restartBody()
      return withState()
    },
    '/workshop/list': async () => ({ projects: rt.workshopList() }),
    '/workshop/new': async body => rt.workshopNew(str(body.name, '名字').trim()),
    '/workshop/save': async body => rt.workshopSave(body.project),
    '/workshop/export': async body => (await rt.workshopExport(str(body.id, '项目'), body.media === true)) ?? { cancelled: true },
    '/workshop/import-project': async () => (await rt.workshopImportProject()) ?? { cancelled: true },
    '/workshop/examples': async () => ({ examples: rt.workshopExamples() }),
    '/workshop/open': async body => {
      rt.workshopOpen(str(body.id, '项目'))
      return {}
    },
    '/look/clips': async body => rt.lookClips(typeof body.pack === 'string' && body.pack !== '' ? body.pack : undefined),
    '/look/clips/save': async body => {
      if (!Array.isArray(body.changes)) throw new Error('缺少要保存的片段')
      const changes = body.changes.map(raw => {
        const c = raw as Record<string, unknown>
        const use = str(c.use, '用途') as ClipUse
        if (!CLIP_USES.includes(use)) throw new Error(`不认识的用途：${use}`)
        return { id: str(c.id, '片段'), use, desc: typeof c.desc === 'string' ? c.desc : '' }
      })
      rt.lookClipsSave(str(body.pack, '外形'), changes)
      return {}
    },
    '/workshop/avatar': async body => ({ status: await rt.workshopAvatar(str(body.id, '项目')) }),
    '/workshop/avatar-clip': async body => ({ status: await rt.workshopAvatarClip(str(body.id, '项目')) }),
    '/workshop/assign-clip': async body => rt.workshopAssignClip(str(body.id, '项目'), str(body.folder, '部分'), str(body.file, '文件'), str(body.clip, '片段')),
    '/workshop/remove-stray': async body => ({ status: rt.workshopRemoveStray(str(body.id, '项目'), str(body.folder, '部分'), str(body.file, '文件')) }),
    '/workshop/import': async body => {
      await rt.workshopImport(str(body.id, '项目'))
      return withState()
    },
    '/memory/remove': async body => withState({ removed: rt.memoryRemove(ids(body.ids)) }),
    '/memory/confirm': async body => withState({ confirmed: rt.memoryConfirm(ids(body.ids)) }),
    '/memory/digest': async () => withState({ report: await rt.digest() }),
    '/memory/export': async () => ({ markdown: rt.exportMemory() }),
  }
}

function json(status: number, value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

export async function handle(handler: Handler, request: Request): Promise<Response> {
  let body: Body = {}
  try {
    const text = await request.text()
    body = text === '' ? {} : JSON.parse(text) as Body
  } catch {
    return json(400, { ok: false, message: '请求不是 JSON' })
  }
  try {
    return json(200, { ok: true, ...(await handler(body)) })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return json(error instanceof ApiError ? 400 : 500, { ok: false, message })
  }
}
