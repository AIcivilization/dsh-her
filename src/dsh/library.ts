/**
 * 素材库 (docs/设置页与编排设计.md §2, docs/设计图与整体整理.md §4): one
 * folder per row, a file's name (without its extension) is the material's
 * name. Each character has her own (`characters/<cid>/materials/`); before
 * that there was one for all (`<home>/library/`), and that is still where
 * it is when the move was taken back.
 *
 * A material is one picture or clip and the transparent versions made from
 * it ("抠掉背景": `<name>-透明`, `<name>-透明2` …), shown as one; each has
 * an id that stays when it is renamed. Removing moves files into
 * `.removed/` rather than deleting them.
 */

import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { checkMaterial, cleanSvg, parseFfmpegInfo, type MaterialInfo } from '../pack/material-check.ts'
import { borderColor, ffmpegCommand, keyToAlpha } from '../pack/media.ts'
import { extname, join, resolve, sep } from 'node:path'

/**
 * The rows that keep files here (皮肤 has its own folders); `intro` holds
 * opening clips (§4.5), `sheet` the character's 三视图 and other reference
 * pictures everything else is made from (§14).
 */
export const LIBRARY_ROWS = ['avatar', 'desktop', 'pet', 'intro', 'sheet'] as const
export type LibraryRow = typeof LIBRARY_ROWS[number]

const VIDEO = new Set(['.mp4', '.webm', '.mov', '.m4v'])
const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'])

export interface Material {
  /** Stays the same when it is renamed (docs/设计图与整体整理.md §4.2). */
  id: string
  name: string
  /** The file shown and played: for 头像, 宠物 and 开机 its transparent version when there is one. */
  file: string
  kind: 'video' | 'image'
  size: number
  /** ms since epoch. */
  addedAt: number
  /** Every file of it: the original first (when there is one), then its transparent versions. */
  files: string[]
  /** It has a transparent version. */
  alpha: boolean
  /** Size, length, transparency, once looked at (§2.2). */
  info?: MaterialInfo
  /** What does not fit the spec, and what will happen. */
  warnings?: string[]
}

interface InfoCache {
  [file: string]: { mtime: number; info: MaterialInfo }
}

/** Ids by `<row>/<name>`. */
interface IdIndex {
  ids: Record<string, string>
}

export const isLibraryRow = (row: string): row is LibraryRow => (LIBRARY_ROWS as readonly string[]).includes(row)
export const materialKind = (file: string): Material['kind'] | undefined => {
  const ext = extname(file).toLowerCase()
  return VIDEO.has(ext) ? 'video' : IMAGE.has(ext) ? 'image' : undefined
}
const nameOf = (file: string) => file.slice(0, file.length - extname(file).length)
/** A transparent version's name: what it was made from, and which one. */
const ALPHA = /^(.*)-透明(\d*)$/
/** The material a file belongs to: `海边-透明2` is 海边's. */
export const baseName = (stem: string): string => ALPHA.exec(stem)?.[1] || stem
/** Rows where she is cut out, so the transparent version is the one to play. */
const CUT_OUT = new Set<LibraryRow>(['avatar', 'pet', 'intro'])

/** A name that stays one plain file name: no folders, nothing hidden, not too long. */
export function cleanName(name: string): string | undefined {
  const trimmed = name.trim()
  if (trimmed === '' || trimmed.length > 80 || trimmed.startsWith('.') || /[/\\:*?"<>|\u0000-\u001f]/.test(trimmed)) return undefined
  return trimmed
}

export class Library {
  readonly root: string

  /** The one for all, under `<home>/library/` (as it was, and in tests). */
  constructor(home: string) {
    this.root = join(home, 'library')
  }

  /** One kept in `dir` itself: a character's `materials/`. */
  static at(dir: string): Library {
    const library = new Library(dir)
    ;(library as { root: string }).root = dir
    return library
  }

  private dir(row: LibraryRow): string {
    return join(this.root, row)
  }

  /** The files of a row, a material each (its original and transparent versions together). */
  private groups(row: LibraryRow): Array<{ name: string; files: string[]; original?: string; alphas: string[] }> {
    const dir = this.dir(row)
    if (!existsSync(dir)) return []
    const groups = new Map<string, { name: string; files: string[]; original?: string; alphas: string[] }>()
    for (const file of readdirSync(dir)) {
      if (file.startsWith('.') || materialKind(file) === undefined) continue
      try {
        if (!statSync(join(dir, file)).isFile()) continue
      } catch {
        continue
      }
      const stem = nameOf(file)
      const name = baseName(stem)
      const group = groups.get(name) ?? { name, files: [], alphas: [] }
      if (stem === name && group.original === undefined) group.original = file
      else group.alphas.push(file)
      groups.set(name, group)
    }
    const number = (file: string) => Number(ALPHA.exec(nameOf(file))?.[2] || 1)
    for (const group of groups.values()) {
      group.alphas.sort((a, b) => number(a) - number(b) || a.localeCompare(b))
      group.files = [...(group.original === undefined ? [] : [group.original]), ...group.alphas]
    }
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh'))
  }

  private ids(): IdIndex {
    try {
      const raw = JSON.parse(readFileSync(join(this.root, 'materials.json'), 'utf8')) as IdIndex
      return typeof raw.ids === 'object' && raw.ids !== null ? raw : { ids: {} }
    } catch {
      return { ids: {} }
    }
  }

  private saveIds(index: IdIndex): void {
    mkdirSync(this.root, { recursive: true })
    writeFileSync(join(this.root, 'materials.json.tmp'), `${JSON.stringify(index, null, 1)}\n`)
    renameSync(join(this.root, 'materials.json.tmp'), join(this.root, 'materials.json'))
  }

  list(row: LibraryRow): Material[] {
    const groups = this.groups(row)
    if (groups.length === 0) return []
    const index = this.ids()
    let fresh = false
    const cache = this.cache()
    const out: Material[] = []
    for (const group of groups) {
      const key = `${row}/${group.name}`
      let id = index.ids[key]
      if (id === undefined) {
        id = newId(new Set(Object.values(index.ids)))
        index.ids[key] = id
        fresh = true
      }
      const file = CUT_OUT.has(row) ? group.alphas[0] ?? group.original! : group.original ?? group.alphas[0]!
      const stat = statSync(join(this.dir(row), file))
      const known = cache[`${row}/${file}`]
      const looked = known !== undefined && known.mtime === Math.floor(stat.mtimeMs) ? known.info : undefined
      out.push({
        id, name: group.name, file, kind: materialKind(file)!, size: stat.size, addedAt: stat.mtimeMs, files: group.files, alpha: group.alphas.length > 0,
        ...(looked === undefined ? {} : { info: looked, warnings: checkMaterial(row, looked) }),
      })
    }
    if (fresh) {
      try {
        this.saveIds(index)
      } catch {
        // ids are made again next time
      }
    }
    return out
  }

  all(): Record<LibraryRow, Material[]> {
    return Object.fromEntries(LIBRARY_ROWS.map(row => [row, this.list(row)])) as Record<LibraryRow, Material[]>
  }

  /**
   * A material by its id, its name, or the name of one of its files (an
   * older 编排 may name `海边-透明` itself): it, and the file meant.
   */
  find(row: string, key: string): { material: Material; file: string } | undefined {
    if (!isLibraryRow(row)) return undefined
    const list = this.list(row)
    const byName = list.find(m => m.id === key || m.name === key)
    if (byName !== undefined) return { material: byName, file: byName.file }
    for (const material of list) {
      const file = material.files.find(f => nameOf(f) === key)
      if (file !== undefined) return { material, file }
    }
    return undefined
  }

  /** Where an upload of `file` to `row` goes; undefined when it is not a picture or a clip, or not a plain name. */
  target(row: string, file: string): string | undefined {
    if (!isLibraryRow(row) || materialKind(file) === undefined) return undefined
    const name = cleanName(nameOf(file))
    if (name === undefined) return undefined
    const target = resolve(this.dir(row), `${name}${extname(file).toLowerCase()}`)
    return target.startsWith(resolve(this.dir(row)) + sep) ? target : undefined
  }

  /** The file of a material (by id, name, or one of its files' names), to show it. */
  path(row: string, key: string): string | undefined {
    const found = this.find(row, key)
    return found === undefined ? undefined : join(this.dir(row as LibraryRow), found.file)
  }

  /**
   * A new name for a material, its transparent versions too; its id stays.
   * The names that changed, old to new (an 编排 that names one follows).
   */
  rename(row: string, from: string, to: string): Array<[string, string]> {
    if (!isLibraryRow(row)) throw new Error('没有这一行')
    const found = this.find(row, from)
    if (found === undefined) throw new Error(`素材库里没有"${from}"`)
    const name = cleanName(to)
    if (name === undefined) throw new Error('名字不能为空，不能有 / \\ : * ? " < > |，也不能以 . 开头')
    const { material } = found
    if (name === material.name) return []
    if (baseName(name) !== name) throw new Error('名字不能以"-透明"结尾：那是抠好背景的版本用的')
    if (this.list(row).some(m => m.name === name)) throw new Error(`已经有一个叫"${name}"的了`)
    const moves = material.files.map(file => {
      const stem = nameOf(file)
      return [file, `${name}${stem.slice(material.name.length)}${extname(file)}`] as const
    })
    for (const [, next] of moves) if (existsSync(join(this.dir(row), next))) throw new Error(`已经有一个叫"${nameOf(next)}"的文件了`)
    for (const [file, next] of moves) renameSync(join(this.dir(row), file), join(this.dir(row), next))
    const index = this.ids()
    index.ids[`${row}/${name}`] = material.id
    delete index.ids[`${row}/${material.name}`]
    this.saveIds(index)
    return moves.map(([file, next]) => [nameOf(file), nameOf(next)])
  }

  private cache(): InfoCache {
    try {
      return JSON.parse(readFileSync(join(this.root, '.info.json'), 'utf8')) as InfoCache
    } catch {
      return {}
    }
  }

  /** Materials not looked at yet. */
  unexamined(): Array<{ row: LibraryRow; name: string }> {
    return LIBRARY_ROWS.flatMap(row => this.list(row).filter(m => m.info === undefined).map(m => ({ row, name: m.name })))
  }

  /** Look at a material once (ffmpeg): its size, length, transparency; kept in `.info.json`. */
  async examine(row: LibraryRow, name: string): Promise<MaterialInfo | undefined> {
    const found = this.find(row, name)
    if (found === undefined) return undefined
    const path = join(this.dir(row), found.file)
    const kind = materialKind(found.file)!
    let info: MaterialInfo
    if (/\.svg$/i.test(found.file)) info = { kind: 'image', alpha: true, bytes: statSync(path).size }
    else {
      const text = await new Promise<string>(resolve => {
        execFile(ffmpegCommand(), ['-hide_banner', '-i', path], { timeout: 30_000 }, (_error, _stdout, stderr) => resolve(String(stderr)))
      })
      info = parseFfmpegInfo(text, kind, statSync(path).size)
      if (info.width === undefined) return undefined
    }
    const cache = this.cache()
    cache[`${row}/${found.file}`] = { mtime: Math.floor(statSync(path).mtimeMs), info }
    mkdirSync(this.root, { recursive: true })
    writeFileSync(join(this.root, '.info.json.tmp'), JSON.stringify(cache))
    renameSync(join(this.root, '.info.json.tmp'), join(this.root, '.info.json'))
    return info
  }

  /**
   * "抠掉背景": a transparent version of the material, made from its
   * original (its plain background, the colour along its top edge, taken
   * away); the original stays. It is the same material: its name.
   */
  async keyOut(row: string, name: string): Promise<string> {
    if (!isLibraryRow(row)) throw new Error('没有这一行')
    const found = this.find(row, name)
    if (found === undefined) throw new Error(`素材库里没有"${name}"`)
    const { material } = found
    const original = material.files[0]!
    if (nameOf(original) !== material.name) throw new Error('这个素材只有抠好背景的版本了')
    if (/\.svg$/i.test(original)) throw new Error('SVG 本来就是透明的')
    const input = join(this.dir(row), original)
    const taken = new Set(material.files.map(nameOf))
    let made = `${material.name}-透明`
    for (let i = 2; taken.has(made); i++) made = `${material.name}-透明${i}`
    const ext = material.kind === 'video' ? '.webm' : '.png'
    const output = join(this.dir(row), `${made}${ext}`)
    const part = join(this.root, `.keying-${Date.now()}${ext}`)
    try {
      // A clip's background is read from its first frame.
      await keyToAlpha(input, part, await borderColor(input))
      renameSync(part, output)
    } catch (error) {
      try { rmSync(part, { force: true }) } catch { /* nothing made */ }
      const text = (error as Error).message
      throw new Error(/libvpx|Unknown encoder|Encoder not found/i.test(text) ? '这台电脑上的 ffmpeg 不能做带透明的视频（缺 VP9 编码）' : `没抠成：${text.split('\n').pop() ?? text}`)
    }
    return material.name
  }

  /** An uploaded SVG made safe to show (nothing in it runs); whether anything was taken out. */
  cleanSvg(path: string): boolean {
    if (!/\.svg$/i.test(path)) return false
    const { svg, removed } = cleanSvg(readFileSync(path, 'utf8'))
    if (removed) writeFileSync(path, svg)
    return removed
  }

  /**
   * Out of the library, into `.removed` (kept, not deleted): the whole
   * material, or, named by one of its transparent versions' names, just that one.
   */
  remove(row: string, name: string): void {
    if (!isLibraryRow(row)) throw new Error('没有这一行')
    const found = this.find(row, name)
    if (found === undefined) throw new Error(`素材库里没有"${name}"`)
    const { material } = found
    const one = name !== material.name && name !== material.id && material.files.length > 1
    const files = one ? [found.file] : material.files
    const bin = join(this.root, '.removed', row)
    mkdirSync(bin, { recursive: true })
    const at = Date.now()
    for (const file of files) renameSync(join(this.dir(row), file), join(bin, `${at}-${file}`))
    if (!one) {
      const index = this.ids()
      delete index.ids[`${row}/${material.name}`]
      this.saveIds(index)
    }
  }
}

/** A short id no other material has: `m` and six letters or digits. */
function newId(taken: Set<string>): string {
  for (;;) {
    const id = `m${randomBytes(4).readUInt32BE(0).toString(36).padStart(6, '0').slice(-6)}`
    if (!taken.has(id)) return id
  }
}
