/**
 * 素材跟人物走 (docs/设计图与整体整理.md §4.1, §7): the 素材库 that all
 * characters shared (`<home>/library/`) is handed out once, each material
 * to the characters whose 编排, 三视图 or 开机动画 use it (a hard link for
 * each one after the first, so no room is taken twice), the rest to the
 * character of now. The opening-clip settings go with each character too.
 *
 * Nothing is deleted: what was where is written down first
 * (`<home>/before-design-map/<time>/`), and 回到整理前 puts every file back
 * into the shared library, those added since included.
 */

import { copyFileSync, cpSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { isLibraryRow, Library, LIBRARY_ROWS, type LibraryRow } from './library.ts'

export const MOVE_FILE = 'materials-moved.json'

export interface MoveState {
  state: 'moved' | 'reverted'
  at: number
  /** Where what was there before is written down. */
  backup?: string
}

export interface MoveReport {
  /** Materials handed out, by character. */
  moved: Record<string, number>
  /** Materials that went to more than one character. */
  shared: number
  backup?: string
}

export function moveState(home: string): MoveState | undefined {
  try {
    const raw = JSON.parse(readFileSync(join(home, MOVE_FILE), 'utf8')) as Partial<MoveState>
    return raw.state === 'moved' || raw.state === 'reverted' ? { state: raw.state, at: Number(raw.at) || 0, ...(typeof raw.backup === 'string' ? { backup: raw.backup } : {}) } : undefined
  } catch {
    return undefined
  }
}

function writeState(home: string, state: MoveState): void {
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, MOVE_FILE), `${JSON.stringify(state)}\n`)
}

const charDir = (home: string, cid: string) => join(home, 'characters', cid)
export const materialsDir = (home: string, cid: string) => join(charDir(home, cid), 'materials')

/** A character's materials: her own, or the shared ones while the move is taken back. */
export function materialsLibrary(home: string, cid: string): Library {
  return moveState(home)?.state === 'reverted' ? new Library(home) : Library.at(materialsDir(home, cid))
}

/**
 * A character's opening-clip settings: her own file, begun from the shared
 * one the first time; the shared one while the move is taken back.
 */
export function introFileOf(home: string, cid: string): string {
  const shared = join(home, 'intro.json')
  if (moveState(home)?.state === 'reverted') return shared
  const own = join(charDir(home, cid), 'intro.json')
  if (!existsSync(own) && existsSync(shared)) {
    try {
      mkdirSync(charDir(home, cid), { recursive: true })
      copyFileSync(shared, own)
    } catch {
      // read the shared one then
      return shared
    }
  }
  return own
}

const readJson = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

/** The names a character's 编排 uses, row by row (a pack is not a material). */
function stageNames(home: string, cid: string, first: string): Map<LibraryRow, Set<string>> {
  const out = new Map<LibraryRow, Set<string>>()
  let stage = readJson(join(charDir(home, cid), 'stages', 'stage.json')) as { scenes?: Array<{ cells?: Record<string, { use?: unknown }> }> } | undefined
  // The first character's 编排 may still be the shared one, from before there were several.
  if (stage === undefined && cid === first) stage = readJson(join(home, 'stages', 'stage.json')) as typeof stage
  for (const scene of stage?.scenes ?? []) {
    for (const [row, cell] of Object.entries(scene.cells ?? {})) {
      if (!isLibraryRow(row) || !Array.isArray(cell.use)) continue
      for (const use of cell.use) if (typeof use === 'string' && !use.startsWith('pack:')) (out.get(row) ?? out.set(row, new Set()).get(row)!).add(use)
    }
  }
  return out
}

/** Put `from` at `to`: moved, or (another character's copy) linked, or copied where links cannot be. */
function place(from: string, to: string, how: 'move' | 'link'): void {
  mkdirSync(join(to, '..'), { recursive: true })
  if (existsSync(to)) return
  if (how === 'move') {
    renameSync(from, to)
    return
  }
  try {
    linkSync(from, to)
  } catch {
    copyFileSync(from, to)
  }
}

/**
 * Hand the shared 素材库 out to the characters, once. `cids`: every
 * character; `active`: the one of now (she gets what nobody uses).
 * Undefined when there is nothing to do (done already, or taken back and
 * not asked again).
 */
export function moveLibrary(home: string, who: { cids: string[]; active: string; first: string }, again = false, now = Date.now()): MoveReport | undefined {
  const state = moveState(home)
  if (state?.state === 'moved' || (state?.state === 'reverted' && !again)) return undefined
  const shared = new Library(home)
  const all = shared.all()
  const count = LIBRARY_ROWS.reduce((n, row) => n + all[row].length, 0)
  if (count === 0) {
    writeState(home, { state: 'moved', at: now })
    return { moved: {}, shared: 0 }
  }

  // What was there, written down before anything moves.
  const backup = join(home, 'before-design-map', String(now))
  mkdirSync(backup, { recursive: true })
  for (const file of ['intro.json', 'places.json', 'skin.json', 'pixel-background.json']) {
    if (existsSync(join(home, file))) copyFileSync(join(home, file), join(backup, file))
  }
  if (existsSync(join(home, 'stages'))) cpSync(join(home, 'stages'), join(backup, 'stages'), { recursive: true })
  for (const cid of who.cids) {
    const dir = charDir(home, cid)
    for (const file of ['character.json', 'intro.json']) if (existsSync(join(dir, file))) {
      mkdirSync(join(backup, 'characters', cid), { recursive: true })
      copyFileSync(join(dir, file), join(backup, 'characters', cid, file))
    }
    if (existsSync(join(dir, 'stages'))) cpSync(join(dir, 'stages'), join(backup, 'characters', cid, 'stages'), { recursive: true })
  }

  // Who uses what: her 编排, her 三视图, and the opening clip (shared until now, so everyone's).
  const owners = new Map<string, Set<string>>()
  const own = (row: LibraryRow, key: string, cid: string) => {
    const found = shared.find(row, key)
    if (found === undefined) return
    const k = `${row}/${found.material.name}`
    ;(owners.get(k) ?? owners.set(k, new Set()).get(k)!).add(cid)
  }
  const intro = readJson(join(home, 'intro.json')) as { source?: unknown } | undefined
  for (const cid of who.cids) {
    for (const [row, names] of stageNames(home, cid, who.first)) for (const name of names) own(row, name, cid)
    const character = readJson(join(charDir(home, cid), 'character.json')) as { sheet?: unknown } | undefined
    if (typeof character?.sheet === 'string') own('sheet', character.sheet, cid)
    if (typeof intro?.source === 'string' && intro.source !== 'skin' && !intro.source.startsWith('pixel:')) own('intro', intro.source, cid)
  }

  const moved: Record<string, number> = {}
  const record: Array<{ row: string; name: string; files: string[]; to: string[] }> = []
  let many = 0
  for (const row of LIBRARY_ROWS) {
    for (const material of all[row]) {
      const to = [...(owners.get(`${row}/${material.name}`) ?? new Set([who.active]))]
      if (to.length > 1) many++
      const [first, ...rest] = to as [string, ...string[]]
      for (const file of material.files) {
        const from = join(shared.root, row, file)
        const there = join(materialsDir(home, first), row, file)
        place(from, there, 'move')
        for (const cid of rest) place(there, join(materialsDir(home, cid), row, file), 'link')
        // An SVG's earlier versions go with it.
        const history = join(shared.root, '.history', row)
        if (existsSync(history)) {
          for (const old of readdirSync(history)) if (old.startsWith(`${file}.`)) place(join(history, old), join(materialsDir(home, first), '.history', row, old), 'move')
        }
      }
      for (const cid of to) moved[cid] = (moved[cid] ?? 0) + 1
      record.push({ row, name: material.name, files: material.files, to })
    }
  }
  // The opening-clip settings, one for each.
  for (const cid of who.cids) introFileOf(home, cid)
  writeFileSync(join(backup, 'moved.json'), `${JSON.stringify({ at: now, materials: record }, null, 1)}\n`)
  writeState(home, { state: 'moved', at: now, backup })
  return { moved, shared: many, backup }
}

/** Two paths are one file (a hard link), or the same bytes. */
function same(a: string, b: string): boolean {
  try {
    const sa = statSync(a), sb = statSync(b)
    if (sa.ino === sb.ino && sa.dev === sb.dev) return true
    return sa.size === sb.size && readFileSync(a).equals(readFileSync(b))
  } catch {
    return false
  }
}

/** A name in `dir` not yet taken: `海边（小禾）.mp4`, `海边（小禾）2.mp4` … */
function freeFile(dir: string, file: string, who: string): string {
  const ext = extname(file)
  const stem = file.slice(0, file.length - ext.length)
  let next = `${stem}（${who}）${ext}`
  for (let i = 2; existsSync(join(dir, next)); i++) next = `${stem}（${who}）${i}${ext}`
  return next
}

/**
 * 回到整理前: every character's materials back into the shared library
 * (one file where they were links or the same; another name, with hers in
 * it, where two characters have different files of one name), and the
 * shared opening clip is the active character's. How many files came back.
 */
export function undoMove(home: string, who: { cids: string[]; active: string; names: Record<string, string> }, now = Date.now()): number {
  if (moveState(home)?.state !== 'moved') throw new Error('素材没有分给人物，不用回去')
  const shared = join(home, 'library')
  let back = 0
  for (const cid of who.cids) {
    const dir = materialsDir(home, cid)
    if (!existsSync(dir)) continue
    for (const row of LIBRARY_ROWS) {
      const from = join(dir, row)
      if (!existsSync(from)) continue
      for (const file of readdirSync(from)) {
        const path = join(from, file)
        const target = join(shared, row, file)
        mkdirSync(join(shared, row), { recursive: true })
        if (!existsSync(target)) renameSync(path, target)
        else if (same(path, target)) rmSync(path)
        else renameSync(path, join(shared, row, freeFile(join(shared, row), file, who.names[cid] ?? cid)))
        back++
      }
    }
    // Their put-aside and earlier SVG versions too.
    for (const kept of ['.removed', '.history']) {
      const from = join(dir, kept)
      if (!existsSync(from)) continue
      for (const row of readdirSync(from)) {
        mkdirSync(join(shared, kept, row), { recursive: true })
        for (const file of readdirSync(join(from, row))) {
          const target = join(shared, kept, row, file)
          if (!existsSync(target)) renameSync(join(from, row, file), target)
        }
      }
    }
    rmSync(dir, { recursive: true, force: true })
  }
  for (const file of ['intro.json', 'pixel-background.json']) {
    const active = join(charDir(home, who.active), file)
    if (existsSync(active)) copyFileSync(active, join(home, file))
  }
  writeState(home, { state: 'reverted', at: now, ...(moveState(home)?.backup === undefined ? {} : { backup: moveState(home)!.backup! }) })
  return back
}

/**
 * A character's chat-background settings (设计图's 对话背景 row): her own
 * file, begun from the shared one the first time; the shared one while the
 * move is taken back.
 */
export function backgroundFileOf(home: string, cid: string): string {
  const shared = join(home, 'pixel-background.json')
  if (moveState(home)?.state === 'reverted') return shared
  const own = join(charDir(home, cid), 'pixel-background.json')
  if (!existsSync(own) && existsSync(shared)) {
    try {
      mkdirSync(charDir(home, cid), { recursive: true })
      copyFileSync(shared, own)
    } catch {
      return shared
    }
  }
  return own
}

/** A copy of a character's materials for another (hard links: no room taken), and her opening clip. */
export function copyMaterials(home: string, from: string, to: string): void {
  if (moveState(home)?.state === 'reverted') return
  const src = materialsDir(home, from)
  if (existsSync(src)) {
    for (const row of LIBRARY_ROWS) {
      if (!existsSync(join(src, row))) continue
      for (const file of readdirSync(join(src, row))) place(join(src, row, file), join(materialsDir(home, to), row, file), 'link')
    }
    if (existsSync(join(src, 'materials.json'))) copyFileSync(join(src, 'materials.json'), join(materialsDir(home, to), 'materials.json'))
  }
  for (const file of ['intro.json', 'pixel-background.json']) {
    const path = join(charDir(home, from), file)
    if (existsSync(path)) copyFileSync(path, join(charDir(home, to), file))
  }
}
