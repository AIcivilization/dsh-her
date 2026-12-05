/**
 * 真人桌宠: the body as an app of its own (docs/独立安装包设计.md,
 * docs/实施计划.md step 4). No DSH: the small brain (src/standalone/pet-brain.ts)
 * runs inside this program and the body connects to it over the same
 * protocol it speaks to DSH. Its data is in the app's own folder, never in
 * `~/.dsh-her`.
 *
 * Here: whether this is that app, the brain, the small settings window (which
 * is also where a 设计包 is dropped when there is nobody yet), opening a
 * `.her` file, and the two things to tell someone who started it from the
 * wrong place (inside a zip on Windows, before moving it to 应用程序 on macOS).
 */

import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { execFile } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { MAX_DESIGN_BYTES } from '../../src/core/design-pack.ts'
import { PROVIDERS } from '../../src/engine/brains/providers.ts'
import { pickDsh } from '../../src/engine/brains/acp.ts'
import type { DesignPreview } from '../../src/engine/design-packs.ts'
import type { DeskPlaces } from '../../src/protocol/index.ts'
import { PetBrain, type PetState } from '../../src/standalone/pet-brain.ts'
import { petLog } from '../../src/standalone/pet-log.ts'
import type { BrainChoice } from '../../src/standalone/pet-chat.ts'
import { FIRST_CHECK_AFTER_MS, PlayerUpdates, type UpdateState } from '../../src/standalone/player-update.ts'
import { Autoloop, type AutoloopState } from '../../src/standalone/autoloop.ts'
import { cardWords, HerChannel, type Card } from '../../src/standalone/her-channel.ts'
import { findHands, HAND_IDS, Hands, newPlaceId, writeHandRules, type DeskJob, type HandAccess, type HandId, type HandsSettings } from '../../src/standalone/hands.ts'
import { cannotReplace, goBack, replaceWith } from './update.ts'
import { PACKAGED } from './packaged.ts'
import { DESIGN_FILE, translocated } from './standalone-where.ts'

export { designArg, designBeside, insideZip, translocated } from './standalone-where.ts'

export const APP_NAME = '真人桌宠'

function packagedAsPet(): boolean {
  try {
    return (JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')) as { standalone?: unknown }).standalone === true
  } catch {
    return false
  }
}

export { PACKAGED }

/** This program is 真人桌宠: packaged as it (body/scripts/package.mjs), or started so in development (`--standalone`). */
export const STANDALONE = process.argv.includes('--standalone') || process.env.DSH_HER_STANDALONE === '1' || packagedAsPet()

/**
 * 真人桌宠's own version: a product apart from dsh-her (`petVersion` in
 * body/package.json while developing; packaged, the app's version is it).
 */
export function petVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')) as { petVersion?: unknown }
    if (typeof pkg.petVersion === 'string') return pkg.petVersion
  } catch {
    // The app's own version, below.
  }
  return app.getVersion()
}

/** Her data: the folder the system gives the app (`~/Library/Application Support/真人桌宠`, `%APPDATA%\真人桌宠`). */
export const standaloneHome = (): string => join(app.getPath('appData'), APP_NAME)

/** What the body lends the settings window: where she shows, how big, on or off. */
export interface BodyHooks {
  places(): DeskPlaces
  setPlaces(next: DeskPlaces): void
  petScale(): number
  setPetScale(next: number): void
  /** After anything the tray shows has changed. */
  changed(): void
  /** Open her talk bar. */
  talk(): void
  /** Holding right Option / Alt anywhere to talk (a keyboard hook, asks for 辅助功能 on a Mac). */
  setHoldKey(on: boolean): void
  /** She is switched off (no window), as from the tray's 关掉她 / 叫她出来. */
  off(): boolean
  setOff(off: boolean): void
  /** Her look's scenes, when it has more than one: which she is in, and whether she changes by herself. */
  scenes(): SceneView | undefined
  setScene(change: { go?: string; auto?: boolean }): void
}

export interface SceneView {
  list: Array<{ id: string; name: string }>
  current: string
  auto: boolean
}

/** What the settings window shows. */
export interface PetView extends PetState {
  /** A 设计包 looked at and not put in yet. */
  pending?: DesignPreview
  places: DeskPlaces
  petScale: number
  /** Switched off: not on the desktop at all. */
  off: boolean
  scenes?: SceneView
  app: { name: string; version: string; packaged: boolean; autostart: boolean; translocated: boolean }
  /** The loop she lives by (agent-autoloop): on or off, and which one. */
  loop: AutoloopState & { on: boolean }
  /** Its questions waiting for your answer. */
  cards: Card[]
  /** Her hands (hands.ts): which are on this computer, which she may use and how far, where they work, what she handed over. */
  hands: HandsSettings & { found: Record<HandId, boolean>; own: boolean; jobs: Array<{ task: string; place: string; hand: HandId; at: string }> }
  /** Updates: what was found, the download under way, why this copy cannot replace itself. */
  update: UpdateState & { progress?: { done: number; total: number }; busy: boolean; cannot?: string }
  /** What just went wrong, in words. */
  error?: string
}

export interface PetChange {
  wallpaper?: boolean
  overlay?: boolean
  petScale?: number
  stage?: boolean
  quietFrom?: number
  quietTo?: number
  introOn?: boolean
  introWhen?: 'every' | 'daily'
  autostart?: boolean
  /** Look for a new version once a day. */
  autoUpdate?: boolean
  /** Who she talks with (pet-chat.ts), and whether out loud. */
  brain?: BrainChoice
  voice?: boolean
  /** She speaks first (on), at most this many times a day. */
  firstOn?: boolean
  firstPerDay?: number
  /** Hold right Option / Alt anywhere to talk. */
  holdKey?: boolean
  /** Her voice (an Edge voice id) and how fast she talks; kept with her. */
  herVoice?: string
  herSpeed?: number
  /** She takes on work (agent-autoloop); and which one, when the user was asked. */
  loop?: boolean
  loopUse?: 'own' | 'bundled'
  /** A hand on or off, how far it may go; the main one. */
  hand?: { id: HandId; on?: boolean; access?: HandAccess }
  mainHand?: HandId
  /** Stop working in a place (its folder is left as it is). */
  removePlace?: string
  /** Switch her off or bring her back. */
  off?: boolean
  /** Go to a scene of her look; change scenes by herself or not. */
  scene?: string
  sceneAuto?: boolean
}

/** How often the daily look is considered (it goes out only once a day). */
const UPDATE_TICK_MS = 3_600_000

export class Standalone {
  readonly brain: PetBrain
  readonly updates: PlayerUpdates
  readonly loop: Autoloop
  /** She is the loop's channel: its cards come to her. */
  readonly channel: HerChannel
  /** Her hands: jobs handed to the loop (hands.ts). */
  readonly hands: Hands
  private updateTimer: NodeJS.Timeout | undefined
  private readonly hooks: BodyHooks
  private readonly version = petVersion()
  private readonly log: (entry: Record<string, unknown>) => void
  private window: BrowserWindow | undefined
  private pending: DesignPreview | undefined
  private error: string | undefined

  constructor(home: string, hooks: BodyHooks) {
    this.hooks = hooks
    // Printed, and kept in <home>/logs/pet.jsonl: opened from the Dock nothing reads what is printed.
    const log = petLog(home)
    this.log = log
    this.brain = new PetBrain({
      home, version: this.version, log,
      // Listening's own process, bundled beside main.cjs (body/scripts/build.mjs).
      listenWorker: join(__dirname, 'asr-worker.cjs'),
      changed: () => {
        this.refresh()
        this.hooks.changed()
      },
    })
    this.updates = new PlayerUpdates({ home, version: this.version })
    // Ours runs in this program's own Node (Electron as Node); its code is in the app, or in body/vendor while developing.
    this.loop = new Autoloop({
      home,
      root: PACKAGED ? join(process.resourcesPath, 'agent-autoloop') : join(app.getAppPath(), 'vendor', 'agent-autoloop'),
      node: process.execPath,
      nodeEnv: { ELECTRON_RUN_AS_NODE: '1' },
      log,
    })
    this.channel = new HerChannel({
      access: async () => this.loop.channelAccess(),
      tell: card => { this.brain.tellCard(cardWords(card)) },
      changed: () => this.hooks.changed(),
      log,
    })
    this.brain.setCards({ meant: text => this.channel.meant(text), answer: (id, choice) => this.channel.answer(id, choice) })
    this.hands = new Hands({
      home,
      settings: () => this.brain.handsSettings(),
      found: () => this.found ?? findHands(),
      access: () => this.loop.sourceAccess(),
      why: () => this.noHandsWhy(),
      loopHome: () => (this.loop.state().kind === 'bundled' ? this.loop.dataDir : undefined),
      log,
    })
    this.brain.setHandTools(() => this.hands.tools())
    const answer = <T>(work: () => T | Promise<T>) => async (): Promise<PetView> => {
      this.error = undefined
      try {
        await work()
      } catch (error) {
        this.error = (error as Error).message
      }
      this.hooks.changed()
      return this.view()
    }
    ipcMain.handle('pet:state', () => this.view())
    ipcMain.handle('pet:pick', () => answer(() => this.pick())())
    ipcMain.handle('pet:place-add', () => answer(() => this.addPlace())())
    // The task desk: read when the window shows it (it walks the places and reads what the hands wrote).
    ipcMain.handle('pet:desk', () => this.hands.desk())
    ipcMain.handle('pet:run-stop', (_event, run: number) => answer(() => this.stopRun(run))())
    ipcMain.handle('pet:open-in-hand', (_event, key: string) => answer(() => this.openInHand(key))())
    ipcMain.handle('pet:show-file', (_event, key: string, path: string) => answer(() => this.showFile(key, path))())
    ipcMain.handle('pet:card-answer', (_event, id: number, choice: number) => answer(() => this.answerCard(id, choice))())
    ipcMain.handle('pet:open', (_event, path: string) => answer(() => this.look(path))())
    ipcMain.handle('pet:dismiss', () => answer(() => { this.pending = undefined })())
    ipcMain.handle('pet:install', () => answer(async () => {
      if (this.pending === undefined) throw new Error('没有要装的设计包（重新选一次文件）')
      const token = this.pending.token
      this.pending = undefined
      await this.brain.installDesign(token)
    })())
    ipcMain.handle('pet:use', (_event, cid: string) => answer(() => this.brain.useCharacter(cid))())
    ipcMain.handle('pet:remove', (_event, cid: string) => answer(() => this.brain.removeCharacter(cid))())
    ipcMain.handle('pet:set', (_event, change: PetChange) => answer(() => this.set(change))())
    ipcMain.handle('pet:update-check', () => answer(() => this.updates.check())())
    ipcMain.handle('pet:update-get', () => answer(() => this.update())())
    ipcMain.handle('pet:update-back', () => answer(() => goBack(this.updates))())
    // Her API key: from the settings window straight to where keys are kept (never into a file of hers or a log).
    ipcMain.handle('pet:key', (_event, key: string) => answer(() => this.brain.setKey(typeof key === 'string' ? key : ''))())
    // Reading the models and trying the brain take seconds: they go on, and the window follows (changed → refresh).
    ipcMain.handle('pet:brain-models', () => answer(() => this.brain.loadBrainModels())())
    ipcMain.handle('pet:brain-try', () => answer(() => this.brain.tryBrain())())
    // Where to get a key: only the addresses in the list of services, in the user's browser.
    ipcMain.handle('pet:open-key-page', (_event, id: string) => {
      const url = PROVIDERS.find(p => p.id === id)?.keyUrl
      if (url !== undefined) void shell.openExternal(url)
    })
    // The download takes minutes: it goes on by itself, and the window follows it (changed → refresh).
    ipcMain.handle('pet:listen-install', () => answer(() => { void this.brain.installListen().catch(() => undefined) })())
    ipcMain.handle('pet:listen-remove', () => answer(() => this.brain.removeListen())())
    // Tried from the settings window: she says it on the desktop, or the window plays what comes back.
    ipcMain.handle('pet:voice-try', async (_event, id: string) => {
      let audio: Uint8Array | undefined
      const view = await answer(async () => { audio = await this.brain.previewVoice(String(id)) })()
      return { view, ...(audio === undefined ? {} : { audio }) }
    })
    ipcMain.handle('pet:first-try', () => answer(() => this.brain.tryFirst())())
    // Ready-made pets (docs/默认宠物设计.md): the list when the window shows it, a picture, and a download that
    // goes on by itself; when it is in and checked it is looked at like any 设计包 (pending).
    ipcMain.handle('pet:pets', () => answer(() => this.brain.loadPets())())
    ipcMain.handle('pet:pet-picture', (_event, id: string) => this.brain.petPicture(String(id)))
    ipcMain.handle('pet:pet-get', (_event, id: string) => answer(() => {
      void this.brain.downloadPet(String(id)).then(bytes => {
        this.pending = this.brain.previewDesign(bytes)
        this.hooks.changed()
      }, () => undefined)
    })())
    ipcMain.on('pet:talk', () => this.hooks.talk())
    ipcMain.on('pet:quit', () => app.quit())
  }

  /** Download the version offered, check it, put it in and start again (the window shows how far it is). */
  async update(): Promise<void> {
    const why = cannotReplace()
    if (why !== undefined) throw new Error(why)
    const { app: next } = await this.updates.download(() => this.refresh())
    replaceWith(this.updates, next, this.version)
  }

  /** The daily look, when it is on and due; a newer version shows in the tray. */
  private async lookForUpdate(): Promise<void> {
    if (!this.updates.due()) return
    try {
      await this.updates.check()
    } catch (error) {
      this.log({ event: 'update-check', error: (error as Error).message })
    }
    this.hooks.changed()
  }

  async start(): Promise<void> {
    await this.brain.start()
    if (PACKAGED && process.platform === 'win32') registerDesignFiles()
    this.updates.tidy()
    // Windows put the new version in after this program quit: what went wrong, if anything.
    const failed = this.updates.takeWindowsError()
    if (failed !== undefined) this.error = `上次没能换上新版本：${failed}`
    setTimeout(() => void this.lookForUpdate(), FIRST_CHECK_AFTER_MS).unref()
    this.updateTimer = setInterval(() => void this.lookForUpdate(), UPDATE_TICK_MS)
    this.updateTimer.unref()
    if (this.brain.state().settings.loop) void this.startLoop().then(() => this.hooks.changed())
  }

  /** The loop, and her as its channel when it is ours. */
  private async startLoop(): Promise<void> {
    await this.loop.start()
    if (this.loop.channelAccess() !== undefined) this.channel.start()
    this.writeHands()
  }

  /** Her part of the rules of ours, after a change to her hands or places (theirs is not touched). */
  private writeHands(): void {
    void this.handsFound().then(found => {
      if (this.loop.state().kind !== 'bundled') return
      writeHandRules(this.loop.rulesFile, this.brain.handsSettings(), found)
    }).catch(error => this.log({ event: 'hand-rules', error: (error as Error).message.slice(0, 200) }))
  }

  /** The hands found, kept for handing jobs over; dsh only when it is new enough to work (pickDsh). */
  private found: Record<HandId, string | undefined> | undefined

  private async handsFound(): Promise<Record<HandId, string | undefined>> {
    const found = { ...findHands(), dsh: (await pickDsh()).path }
    this.found = found
    return found
  }

  /** Why she cannot hand a job over now, for her to say. */
  private noHandsWhy(): string {
    const state = this.loop.state()
    if (!this.brain.state().settings.loop) return '手还没打开：请对方在设置 → 手 里打开。'
    if (state.kind === 'own') return '对方用的是自己装的 agent-autoloop，她派活要在那边的规则里加上来源 her，现在还派不了。'
    if (state.kind === 'none') return `手用不了：${state.why}`
    return '派活的地方还没准备好，过一会儿再试。'
  }

  /** Stop a hand's run (the owner's request to the loop). */
  private async stopRun(run: number): Promise<void> {
    if (!Number.isSafeInteger(run) || run <= 0) throw new Error('不知道是哪一件')
    const owner = await this.loop.ownerAccess()
    if (owner === undefined) throw new Error('现在停不了：派活的程序没在运行')
    const res = await fetch(`${owner.url.replace(/\/+$/, '')}/v1/runs/${run}/cancel`, { method: 'POST', headers: { authorization: `Bearer ${owner.key}` }, signal: AbortSignal.timeout(10_000) })
    if (!res.ok) throw new Error(`没停下来（${res.status}）`)
    this.log({ event: 'run-stop', run })
  }

  /** A job she handed over, by her id for it. */
  private async deskJob(key: string): Promise<DeskJob> {
    const job = (await this.hands.desk(30)).find(j => j.key === key)
    if (job === undefined) throw new Error('找不到这件活了')
    return job
  }

  /** Open the hand's own conversation for a job, in a terminal in its folder: everything it did, and you can go on with it. */
  private async openInHand(key: string): Promise<void> {
    const job = await this.deskJob(key)
    if (job.session === undefined || job.path === undefined) throw new Error('这一件还没有能打开的对话')
    if (!/^[\w.:-]+$/.test(job.session)) throw new Error('对话号不对')
    const program = (await this.handsFound())[job.hand]
    if (program === undefined) throw new Error('这台电脑上找不到那只手了')
    const args = job.hand === 'claude' ? ['--resume', job.session]
      : job.hand === 'codex' ? ['resume', job.session]
        : job.hand === 'opencode' ? ['-s', job.session]
          : ['--profile', 'tui', '--resume', job.session]
    if (process.platform === 'win32') {
      const quote = (s: string) => `"${s.replace(/"/g, '')}"`
      execFile('cmd.exe', ['/c', 'start', '""', '/D', job.path, 'cmd.exe', '/k', [quote(program), ...args].join(' ')], { windowsHide: false })
    } else {
      const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
      const line = `cd ${sh(job.path)} && ${[program, ...args].map(sh).join(' ')}`
      const apple = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
      execFile('osascript', ['-e', `tell application "Terminal" to do script ${apple(line)}`, '-e', 'tell application "Terminal" to activate'])
    }
    this.log({ event: 'open-in-hand', hand: job.hand })
  }

  /** Show a file a hand changed, in Finder / Explorer: only inside that job's place. */
  private async showFile(key: string, path: string): Promise<void> {
    const job = await this.deskJob(key)
    if (job.path === undefined) throw new Error('找不到这件活的文件夹')
    const full = resolve(job.path, path)
    const inside = relative(job.path, full)
    if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) throw new Error('这个文件不在它干活的地方')
    shell.showItemInFolder(full)
  }

  /** A folder for her hands to work in, chosen in the system's dialog. */
  private async addPlace(): Promise<void> {
    const choice = await dialog.showOpenDialog({ title: '选一个让她的手干活的文件夹', buttonLabel: '就在这里', properties: ['openDirectory', 'createDirectory'] })
    const path = choice.filePaths[0]
    if (choice.canceled || path === undefined) return
    const settings = this.brain.handsSettings()
    if (settings.places.some(p => p.path === path)) return
    const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path
    this.brain.setHandsSettings({ ...settings, places: [...settings.places, { id: newPlaceId(settings.places), name, path }] })
    this.writeHands()
  }

  /** A question answered from her tray menu: sent back, and she says what you chose. */
  async answerCard(id: number, choice: number): Promise<void> {
    const chosen = await this.channel.answer(id, choice)
    this.brain.confirmAnswer(chosen)
  }

  async stop(): Promise<void> {
    this.channel.stop()
    clearInterval(this.updateTimer)
    await this.loop.stop()
    await this.brain.stop()
  }

  view(): PetView {
    return {
      ...this.brain.state(),
      ...(this.pending === undefined ? {} : { pending: this.pending }),
      places: this.hooks.places(),
      petScale: this.hooks.petScale(),
      off: this.hooks.off(),
      ...(this.hooks.scenes() === undefined ? {} : { scenes: this.hooks.scenes() }),
      app: {
        name: APP_NAME, version: this.version, packaged: PACKAGED,
        autostart: PACKAGED && app.getLoginItemSettings().openAtLogin,
        translocated: translocated(),
      },
      loop: { ...this.loop.state(), on: this.brain.state().settings.loop },
      cards: this.channel.waiting(),
      hands: (() => {
        const found = findHands()
        return {
          ...this.brain.handsSettings(),
          found: Object.fromEntries(HAND_IDS.map(id => [id, found[id] !== undefined])) as Record<HandId, boolean>,
          own: this.loop.state().kind === 'own',
          jobs: this.hands.jobs().slice(-5).reverse().map(({ task, place, hand, at }) => ({ task, place, hand, at })),
        }
      })(),
      update: {
        ...this.updates.state(),
        ...(this.updates.progress === undefined ? {} : { progress: this.updates.progress }),
        busy: this.updates.busyNow(),
        ...(cannotReplace() === undefined ? {} : { cannot: cannotReplace() }),
      },
      ...(this.error === undefined ? {} : { error: this.error }),
    }
  }

  private async set(change: PetChange): Promise<void> {
    if (change.wallpaper !== undefined || change.overlay !== undefined) {
      const now = this.hooks.places()
      this.hooks.setPlaces({ wallpaper: change.wallpaper ?? now.wallpaper, overlay: change.overlay ?? now.overlay })
    }
    if (change.petScale !== undefined) this.hooks.setPetScale(change.petScale)
    if (change.off !== undefined) this.hooks.setOff(change.off)
    if (change.scene !== undefined || change.sceneAuto !== undefined) this.hooks.setScene({ ...(change.scene === undefined ? {} : { go: change.scene }), ...(change.sceneAuto === undefined ? {} : { auto: change.sceneAuto }) })
    if (change.quietFrom !== undefined || change.quietTo !== undefined) {
      const { quietFrom, quietTo } = this.brain.state().settings
      this.brain.setQuiet(change.quietFrom ?? quietFrom, change.quietTo ?? quietTo)
    }
    if (change.introOn !== undefined || change.introWhen !== undefined) this.brain.setIntro({ ...(change.introOn === undefined ? {} : { on: change.introOn }), ...(change.introWhen === undefined ? {} : { when: change.introWhen }) })
    if (change.autostart !== undefined && PACKAGED) app.setLoginItemSettings({ openAtLogin: change.autostart })
    if (change.autoUpdate !== undefined) this.updates.setAuto(change.autoUpdate)
    if (change.brain !== undefined) await this.brain.setBrain(change.brain)
    if (change.voice !== undefined) this.brain.setVoice(change.voice)
    if (change.holdKey !== undefined) this.hooks.setHoldKey(change.holdKey)
    if (change.herVoice !== undefined || change.herSpeed !== undefined) this.brain.setHerVoice({ ...(change.herVoice === undefined ? {} : { id: change.herVoice }), ...(change.herSpeed === undefined ? {} : { speed: change.herSpeed }) })
    if (change.firstOn !== undefined || change.firstPerDay !== undefined) this.brain.setFirst({ ...(change.firstOn === undefined ? {} : { on: change.firstOn }), ...(change.firstPerDay === undefined ? {} : { perDay: change.firstPerDay }) })
    if (change.loop !== undefined) {
      this.brain.setLoop(change.loop)
      if (change.loop) await this.startLoop()
      else {
        this.channel.stop()
        await this.loop.off()
      }
    }
    if (change.loopUse !== undefined) {
      this.channel.stop()
      await this.loop.choose(change.loopUse)
      if (this.loop.channelAccess() !== undefined) this.channel.start()
    }
    if (change.stage !== undefined) await this.brain.playStage(change.stage)
    if (change.hand !== undefined || change.mainHand !== undefined || change.removePlace !== undefined) {
      const settings = this.brain.handsSettings()
      const next: HandsSettings = { ...settings, hands: { ...settings.hands } }
      if (change.hand !== undefined && HAND_IDS.includes(change.hand.id)) {
        const was = settings.hands[change.hand.id] ?? { on: false, access: 'edit' as HandAccess }
        next.hands[change.hand.id] = { on: change.hand.on ?? was.on, access: change.hand.access ?? was.access }
        // The first hand switched on is the main one.
        if (next.main === undefined && change.hand.on === true) next.main = change.hand.id
      }
      if (change.mainHand !== undefined) next.main = change.mainHand
      if (change.removePlace !== undefined) {
        if (settings.places.length <= 1) throw new Error('至少要留一个干活的地方')
        next.places = settings.places.filter(p => p.id !== change.removePlace)
      }
      this.brain.setHandsSettings(next)
      this.writeHands()
    }
  }

  /** Look at a 设计包 file: nothing is put in until it is confirmed in the window. */
  private look(path: string): void {
    if (!DESIGN_FILE.test(path)) throw new Error('设计包是一个 .her 或 .zip 文件')
    if (statSync(path).size > MAX_DESIGN_BYTES) throw new Error('这个文件太大了，不像是设计包')
    this.pending = this.brain.previewDesign(readFileSync(path))
  }

  private async pick(): Promise<void> {
    const choice = await dialog.showOpenDialog({ title: '选一个设计包', buttonLabel: '看看', properties: ['openFile'], filters: [{ name: '设计包', extensions: ['her', 'zip'] }] })
    const path = choice.filePaths[0]
    if (choice.canceled || path === undefined) return
    this.look(path)
  }

  /** A 设计包 was double-clicked or dropped on the app: show what is in it. */
  openDesign(path: string): void {
    this.error = undefined
    try {
      this.look(path)
    } catch (error) {
      this.error = (error as Error).message
    }
    this.openSettings()
  }

  /** The small settings window; with nobody yet, it is where her 设计包 is dropped. */
  openSettings(): void {
    if (this.window !== undefined && !this.window.isDestroyed()) {
      this.window.webContents.send('pet:changed')
      this.window.show()
      this.window.focus()
      return
    }
    const window = new BrowserWindow({
      width: 880, height: 600, minWidth: 720, minHeight: 480, title: APP_NAME, show: false,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#16171c' : '#f4f5f8', autoHideMenuBar: true, fullscreenable: false,
      // On a Mac the page runs up under the title bar: the buttons sit over her column, as in the system's own settings.
      ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 18 } } : {}),
      webPreferences: { preload: join(__dirname, 'preload-settings.cjs'), contextIsolation: true, sandbox: false },
    })
    this.window = window
    // A file dropped beside the drop zone must not replace the page.
    window.webContents.on('will-navigate', event => event.preventDefault())
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.once('ready-to-show', () => {
      window.show()
      if (process.platform === 'darwin') app.focus({ steal: true })
    })
    window.on('closed', () => { if (this.window === window) this.window = undefined })
    void window.loadFile(join(__dirname, 'settings.html'))
  }

  /** The window shows what is true now (after the tray changed something). */
  refresh(): void {
    if (this.window !== undefined && !this.window.isDestroyed()) this.window.webContents.send('pet:changed')
  }
}

/**
 * Windows, the packaged app: a double click on a `.her` file opens this
 * program. Written for the current user only (no administrator), again at
 * every start because the unzipped folder may have been moved.
 */
function registerDesignFiles(): void {
  const kind = 'ZhenrenZhuochong.Design'
  const add = (key: string, value: string) => new Promise<void>(resolve => execFile('reg', ['add', `HKCU\\Software\\Classes\\${key}`, '/ve', '/d', value, '/f'], { windowsHide: true }, () => resolve()))
  void (async () => {
    await add('.her', kind)
    await add(kind, `${APP_NAME} 设计包`)
    await add(`${kind}\\shell\\open\\command`, `"${process.execPath}" "%1"`)
  })()
}
