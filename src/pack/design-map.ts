/**
 * 设计图 (docs/设计图与整体整理.md §3): a 编排 seen as rows (where she is)
 * × moments (when). It is still a 编排 file (`dsh-her-stage@1`): the eight
 * moments are scenes with fixed ids, the ones you add are ordinary scenes.
 * Scenes are kept in the order that decides which wins when several hold
 * (§3.2): 初始, 夜里, 你不在, the ones you add, 打招呼, 在想, 听你说, 她说话,
 * 被摸 — the further right in the file, the stronger, within a layer (see
 * `scenesOn`). The page shows them in its own order.
 *
 * Pure: tested in Node.
 */

import { emptyStage, type Hold, type Scene, type Stage, type When, type WhenKind } from './stage.ts'

export type MomentId = 'base' | 'm-speaking' | 'm-listening' | 'm-thinking' | 'm-touched' | 'm-hello' | 'm-night' | 'm-away'

export interface Moment {
  id: MomentId
  name: string
  /** When it is, in plain words. */
  about: string
  when: When[]
  hold: Hold
}

/** The eight, as the page shows them, left to right. */
export const MOMENTS: Moment[] = [
  { id: 'base', name: '平时', about: '其余所有时候', when: [], hold: 'while' },
  { id: 'm-speaking', name: '她说话', about: '她出声说话的时候', when: [{ on: 'her-speaking' }], hold: 'while' },
  { id: 'm-listening', name: '听你说', about: '你对她说话的时候', when: [{ on: 'you-speaking' }], hold: 'while' },
  { id: 'm-thinking', name: '在想', about: '她在想怎么回答的那几秒', when: [{ on: 'thinking' }], hold: 'while' },
  { id: 'm-touched', name: '被摸', about: '你点她、摸她头的时候，播一遍', when: [{ on: 'touched' }], hold: 'once' },
  { id: 'm-hello', name: '打招呼', about: '你回到电脑前、她刚出来的时候，播一遍', when: [{ on: 'back' }, { on: 'opening' }], hold: 'once' },
  { id: 'm-night', name: '夜里', about: '夜里不打扰的时段（在「主动说话」里设）', when: [{ on: 'quiet-hours' }], hold: 'while' },
  { id: 'm-away', name: '你不在', about: '你离开电脑一阵子以后', when: [{ on: 'idle' }], hold: 'while' },
]

const MOMENT_IDS = new Set<string>(MOMENTS.map(m => m.id))
export const isMoment = (id: string): id is MomentId => MOMENT_IDS.has(id)
export const momentOf = (id: string): Moment | undefined => MOMENTS.find(m => m.id === id)

/** The order in the file, weakest first (the ones you add go where `*` is). */
const FILE_ORDER: Array<MomentId | '*'> = ['base', 'm-night', 'm-away', '*', 'm-hello', 'm-thinking', 'm-listening', 'm-speaking', 'm-touched']

/** The rows of the map that are rows of the 编排 file. */
export type MapRow = 'avatar' | 'pet' | 'desktop' | 'skin'

/**
 * The moments a row can follow now. The dsh 头像 follows every one (the
 * brain picks it). The desktop app (0.8.x) changes the 桌宠 and 壁纸 only
 * by time and by whether you are at the computer, so the moments of a
 * second (说话、听、想、被摸、打招呼) are not theirs yet. A skin changes
 * by time only.
 */
export const ROW_MOMENTS: Record<MapRow, MomentId[]> = {
  avatar: ['base', 'm-speaking', 'm-listening', 'm-thinking', 'm-touched', 'm-hello', 'm-night', 'm-away'],
  pet: ['base', 'm-night', 'm-away'],
  desktop: ['base', 'm-night', 'm-away'],
  skin: ['base'],
}
/** Moments a row cannot follow yet, and why, for the page. */
export const NOT_YET = '桌面程序现在只会按时间、按你在不在换桌宠和壁纸；她说话、被摸这些一下子的事，只换 dsh 头像。整套形象包自己会演说话、听、睡。'

/** The kinds a scene you add may have (the moments' own are theirs). */
export const CUSTOM_KINDS: WhenKind[] = ['hours', 'days', 'dates', 'active', 'idle', 'random', 'she-chooses', 'you-ask']

/**
 * A scene that is a moment in all but its id (an older 编排 had "她开口"
 * as a scene of its own): which moment. Only when its conditions are the
 * moment's, nothing else.
 */
function looksLike(scene: Scene): MomentId | undefined {
  const kinds = (scene.when ?? []).map(w => w.on)
  if (kinds.length === 0) return undefined
  // Touched only on the head, or only a long press: a moment of its own, not 被摸.
  if ((scene.when ?? []).some(w => w.on === 'touched' && (w.part !== undefined || w.kind !== undefined))) return undefined
  for (const moment of MOMENTS) {
    if (moment.id === 'base') continue
    const own = new Set(moment.when.map(w => w.on))
    if (kinds.every(k => own.has(k))) return moment.id
  }
  return undefined
}

export interface MapNote {
  /** The scene's name as it was. */
  scene: string
  /** It is this moment now. */
  moment?: MomentId
}

/**
 * Any 编排 as a 设计图 (§7.2): its first scene is 平时; a scene that is a
 * moment in all but name becomes that moment (the first one of each); the
 * others are scenes you added, in their order; the moments it lacks are
 * there, empty; everything in the file order. What it does stays the same,
 * but for empty moments now being there (they show nothing of their own).
 */
export function toMap(stage: Stage): { stage: Stage; adopted: MapNote[] } {
  const next = structuredClone(stage)
  const adopted: MapNote[] = []
  const [first, ...rest] = next.scenes
  const base: Scene = first === undefined ? emptyStage(next.name).scenes[0]! : first
  if (base.id !== 'base' && !next.scenes.some(s => s.id === 'base')) base.id = 'base'
  const moments = new Map<MomentId, Scene>([['base', base]])
  const custom: Scene[] = []
  for (const scene of rest) {
    if (isMoment(scene.id) && !moments.has(scene.id)) {
      moments.set(scene.id, scene)
      continue
    }
    const like = looksLike(scene)
    if (like !== undefined && !moments.has(like) && !isMoment(scene.id) && scene.off !== true) {
      adopted.push({ scene: scene.name, moment: like })
      moments.set(like, { ...scene, id: like, name: momentOf(like)!.name })
      continue
    }
    // An id taken by a moment, the second of its kind: it keeps being a scene of its own.
    if (isMoment(scene.id)) scene.id = `s-${scene.id}`
    custom.push(scene)
  }
  const scenes: Scene[] = []
  for (const slot of FILE_ORDER) {
    if (slot === '*') {
      scenes.push(...custom)
      continue
    }
    const moment = momentOf(slot)!
    const own = moments.get(slot)
    if (slot === 'base') {
      scenes.push({ ...own!, name: own!.name === '' || own!.name === '初始' ? '平时' : own!.name })
      continue
    }
    scenes.push(own ?? { id: slot, name: moment.name, when: structuredClone(moment.when), hold: moment.hold, cells: {} })
  }
  if (!next.rows.includes('skin')) next.rows = ['skin', ...next.rows]
  return { stage: { ...next, scenes, map: 1 }, adopted }
}

/** The scenes you added, as the page shows them (in the file order: further right wins). */
export const customScenes = (stage: Stage): Scene[] => stage.scenes.filter(s => !isMoment(s.id))

/** Put a scene you added at `index` among the scenes you added. */
export function moveCustom(stage: Stage, id: string, index: number): void {
  const custom = customScenes(stage)
  const from = custom.findIndex(s => s.id === id)
  if (from < 0) return
  const [scene] = custom.splice(from, 1)
  custom.splice(Math.max(0, Math.min(custom.length, index)), 0, scene!)
  const fixed = stage.scenes.filter(s => isMoment(s.id))
  const at = fixed.findIndex(s => s.id === 'm-hello')
  stage.scenes = [...fixed.slice(0, at), ...custom, ...fixed.slice(at)]
}

/** A new scene you add: its name and when; the column id. */
export function addCustom(stage: Stage, name: string, when: When[], now = Date.now()): string {
  const id = `s${now.toString(36)}`
  const scene: Scene = { id, name: name.trim() === '' ? `时刻${customScenes(stage).length + 1}` : name.trim(), when, hold: when.some(w => w.on === 'she-chooses' || w.on === 'you-ask' || w.on === 'random') ? { minutes: 15 } : 'while', cells: {} }
  const at = stage.scenes.findIndex(s => s.id === 'm-hello')
  stage.scenes.splice(at < 0 ? stage.scenes.length : at, 0, scene)
  return id
}

/** Which 素材指南 entry tells how to make a cell's material (§3.4). */
export function guideFor(row: string, moment: string): string[] {
  const key = `${row}:${moment}`
  const map: Record<string, string[]> = {
    'avatar:base': ['avatar-still', 'avatar-idle', 'avatar-walk', 'avatar-flip', 'avatar-roll'],
    'avatar:m-speaking': ['avatar-speak'],
    'avatar:m-listening': ['avatar-listen'],
    'avatar:m-thinking': ['avatar-think'],
    'avatar:m-touched': ['avatar-touch'],
    'avatar:m-hello': ['avatar-hello'],
    'avatar:m-night': ['avatar-sleepy'],
    'avatar:m-away': ['avatar-away'],
    'desktop:base': ['desktop-still', 'desktop-day'],
    'desktop:m-night': ['desktop-night'],
    'desktop:m-away': ['desktop-away'],
    'pet:base': ['pet-still', 'pet-idle', 'pet-move'],
    'pet:m-night': ['pet-sleep'],
    'pet:m-away': ['pet-away'],
    'intro:base': ['intro'],
    'skin:base': ['skin-bg'],
  }
  return map[key] ?? (row === 'desktop' && !isMoment(moment) ? ['desktop-play'] : [])
}

/** How many cells of the map have something, of how many it has (§2.2's 完成度). */
export function filled(stage: Stage, extra: { intro: boolean; background: boolean }): { done: number; of: number } {
  let done = 0, of = 0
  for (const row of ['avatar', 'pet', 'desktop'] as const) {
    for (const id of ROW_MOMENTS[row]) {
      of++
      const scene = stage.scenes.find(s => s.id === id)
      if ((scene?.cells[row]?.use.length ?? 0) > 0) done++
    }
  }
  of += 3
  if (extra.intro) done++
  if (extra.background) done++
  if ((stage.scenes[0]?.cells.skin?.use.length ?? 0) > 0) done++
  return { done, of }
}
