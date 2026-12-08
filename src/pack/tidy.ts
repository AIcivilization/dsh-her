/**
 * 整理 (docs/设计图与整体整理.md §7.3, §7.4): what in a 设计图 looks wrong,
 * each with a suggestion the person takes or leaves — a name in a cell that
 * no material has (a close one offered), a material in 平时 whose name says
 * it is for another moment ("打瞌睡" is 夜里's), a material in no cell at
 * all. Guessed from words in names only; nothing moves until it is taken.
 * Pure: tested in Node.
 */

import { ROW_MOMENTS, momentOf, type MapRow, type MomentId } from './design-map.ts'
import type { Stage } from './stage.ts'

export interface TidyItem {
  /** Stays the same while the thing it is about does: "不用" keeps it from being asked again. */
  key: string
  text: string
  /** The button that takes the suggestion. */
  suggest?: string
  action?: { row: string; add?: Array<[string, string]>; remove?: Array<[string, string]> }
}

/** Words in a name, and the moment they say (§7.3); the first that matches wins. */
const WORDS: Array<[MomentId, RegExp]> = [
  ['m-speaking', /说话|讲话|张嘴|talk|speak/i],
  ['m-listening', /倾听|听你|聆听|listen/i],
  ['m-thinking', /思考|想一想|想事|think/i],
  ['m-touched', /摸头|被摸|摸|害羞|脸红|touch|pat/i],
  ['m-hello', /招手|打招呼|挥手|你好|hello|wave|hi\b/i],
  ['m-night', /困|睡|瞌睡|哈欠|夜|晚安|sleep|night/i],
  ['m-away', /不在|离开|away/i],
  ['base', /待机|站着|站姿|呼吸|发呆|idle|loop|走|跳|伸懒腰|翻|动作|stand/i],
]

/** The moment a name says, when it says one. */
export function guessMoment(name: string): MomentId | undefined {
  return WORDS.find(([, words]) => words.test(name))?.[0]
}

interface Material {
  id: string
  name: string
  files: string[]
}

const stem = (file: string) => file.replace(/\.[^.]+$/, '')
const answers = (m: Material, use: string) => m.name === use || m.id === use || m.files.some(f => stem(f) === use)
const ROW_NAME: Record<string, string> = { avatar: 'dsh 头像', pet: '桌宠', desktop: '壁纸' }

export function tidyItems(stage: Stage, library: Partial<Record<string, Material[]>>): TidyItem[] {
  const ignored = new Set(Array.isArray(stage.tidyIgnored) ? (stage.tidyIgnored as string[]) : [])
  const out: TidyItem[] = []
  const sceneName = (id: string) => stage.scenes.find(s => s.id === id)?.name ?? id
  for (const row of ['avatar', 'pet', 'desktop'] as const) {
    const materials = library[row] ?? []
    const used = new Set<string>()
    // Names no material has.
    for (const scene of stage.scenes) {
      for (const use of scene.cells[row]?.use ?? []) {
        if (use.startsWith('pack:')) continue
        const found = materials.find(m => answers(m, use))
        if (found !== undefined) {
          used.add(found.id)
          continue
        }
        const key = `lost:${row}:${scene.id}:${use}`
        if (ignored.has(key)) continue
        // "…-透明2" when there is only "…-透明": the material it was most likely.
        const bare = use.replace(/\d+$/, '').replace(/-透明$/, '')
        const close = materials.find(m => m.name === bare || answers(m, bare))
        out.push(close === undefined
          ? { key, text: `${ROW_NAME[row]}·${sceneName(scene.id)} 里写着「${use}」，素材里没有这个`, suggest: '拿掉', action: { row, remove: [[scene.id, use]] } }
          : { key, text: `${ROW_NAME[row]}·${sceneName(scene.id)} 里写着「${use}」，找不到；像是「${close.name}」`, suggest: `换成「${close.name}」`, action: { row, remove: [[scene.id, use]], add: [[scene.id, close.name]] } })
      }
    }
    // In 平时, but its name says another moment this row follows.
    const base = stage.scenes[0]
    for (const use of base?.cells[row]?.use ?? []) {
      const m = materials.find(x => answers(x, use))
      if (m === undefined) continue
      const moment = guessMoment(m.name)
      if (moment === undefined || moment === 'base' || !ROW_MOMENTS[row as MapRow].includes(moment)) continue
      const target = stage.scenes.find(s => s.id === moment)
      if (target === undefined || (target.cells[row]?.use ?? []).some(u => answers(m, u))) continue
      const key = `move:${row}:${m.id}`
      if (ignored.has(key)) continue
      out.push({ key, text: `「${m.name}」在 ${ROW_NAME[row]}·平时，名字像是"${momentOf(moment)!.name}"的`, suggest: `挪到"${momentOf(moment)!.name}"`, action: { row, remove: [[base!.id, use]], add: [[moment, m.name]] } })
    }
    // In no cell.
    for (const m of materials) {
      if (used.has(m.id)) continue
      const key = `place:${row}:${m.id}`
      if (ignored.has(key)) continue
      const guessed = guessMoment(m.name)
      const moment = guessed !== undefined && ROW_MOMENTS[row as MapRow].includes(guessed) ? guessed : undefined
      const name = moment === undefined ? '平时' : momentOf(moment)!.name
      out.push({ key, text: `「${m.name}」还没放进${ROW_NAME[row]}的任何一格${moment === undefined ? '' : `，名字像是"${name}"的`}`, suggest: `放进"${name}"`, action: { row, add: [[moment ?? 'base', m.name]] } })
    }
  }
  return out
}
