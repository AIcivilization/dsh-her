/**
 * 设计包 on disk (docs/设计包格式.md): looking at one before anything is
 * written, putting the chosen parts in (a new character with her 编排 and
 * materials, a skin, an opening clip), remembering what came from whom, and
 * making one from the character of now. Never over what is there: a new
 * character, and materials and skins renamed when a name is taken.
 */

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { DESIGN_FORMAT, DESIGN_ROWS, freeName, parseDesignManifest, planDesign, versionAtLeast, type DesignManifest, type DesignPlan, type DesignRow } from '../core/design-pack.ts'
import { MAX_PROMPT_CHARS } from '../core/design-prompts.ts'
import { communityReadme, inheritCommunity, readCommunity, sourceLink, type Community, type ExportPart, type RightsSource } from '../core/design-credits.ts'
import type { PixelStyle } from '../core/pixel.ts'
import { invalidCharacter, saveCharacter, type Character } from '../core/character.ts'
import { cleanIntro } from '../core/intro.ts'
import { makeZip, readZip, type ZipEntry } from '../core/zip.ts'
import { parseStage, renameMaterial, type Stage } from '../pack/stage.ts'
import type { Characters } from './characters.ts'
import type { Library, LibraryRow } from './library.ts'
import type { Skins } from './skins.ts'
import { Pixels } from './pixels.ts'
import { backgroundFileOf, introFileOf } from './materials-move.ts'
import { StageStore } from './stage-store.ts'
import { readPlay, writePlay } from './stage-play.ts'

export interface DesignDepsDisk {
  home: string
  charactersDir: string
  /** This dsh-her's version, for a pack that needs a newer one. */
  version: string
  library: Library
  /** A character's own materials (a new one's, when a pack brings her). */
  libraryOf: (cid: string) => Library
  skins: Skins
  people: Characters
  /** The character of now: who, her folder, what she is. */
  current: () => { cid: string; dir: string; character: Character }
  /** Her opening clip: which 素材库 clip, how often (undefined: it is not one of the 素材库's). */
  intro: () => { source?: string; when: 'every' | 'daily' }
  setIntro: (source: string, when: 'every' | 'daily') => void
  /** 像素动画 (docs/像素动画设计.md §9). */
  pixels: Pixels
  /** After materials came in: look at them against the spec. */
  examine: () => void
}

/** What the page shows before anything is put in. */
export interface DesignPreview {
  token: string
  prompts?: string
  manifest: Pick<DesignManifest, 'id' | 'name' | 'version' | 'author' | 'license' | 'homepage' | 'description' | 'engine' | 'community'>
  cover?: string
  character?: { name: string; persona: string }
  stage?: { scenes: number }
  skin?: { name: string }
  intro?: { name: string; when: 'every' | 'daily'; pixel?: boolean }
  /** 像素动画 in it (file names), and the one for dsh's chat background. */
  pixels?: string[]
  background?: string
  materials: Record<DesignRow, number>
  bytes: number
  skipped: string[]
  problems: string[]
  /** The pack wants a newer dsh-her than this. */
  newer?: string
}

export interface DesignChoice {
  /** The character, with her 编排, its materials and her 三视图. */
  character: boolean
  switchTo: boolean
  skin: boolean
  wearSkin: boolean
  intro: boolean
  setIntro: boolean
  /** Its 像素动画 into the list; the one it names behind dsh's conversation. */
  pixels?: boolean
  pixelBackground?: boolean
  /** Materials into the 素材库 when there is no character to take them. */
  materials: boolean
}

/** What came in from whom (for credits), in `<home>/designs.json`. */
export interface InstalledDesign {
  /** An installation, not the author's id: the same zip can be installed twice. */
  key: string
  id: string
  name: string
  version: string
  author: string
  license: string
  homepage?: string
  community?: Community
  /** Library ids follow renames and are scoped to the receiving character. */
  communityMaterials?: string[]
  communityPixels?: Array<{ id: string; file: string }>
  at: number
  cid?: string
  character?: string
  skinId?: string
  materials: number
  ownerCid?: string
  intro?: { source: string; when: 'every' | 'daily' }
  background?: { id: string; opacity?: number; look?: { style: PixelStyle } }
  pixels?: number
}

interface SourceParts {
  parts: ExportPart[]
  source: RightsSource
  backgroundFile?: string
}

export interface DesignExport {
  parts: ReadonlySet<ExportPart>
  id: string
  name: string
  author: string
  version: string
  license: string
  description?: string
  homepage?: string
  changes?: string
  /** First publication of a design using third-party materials. */
  community?: Community
}

/** Replace a small settings file only after the new contents have been written. */
function writeText(file: string, text: string): void {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(`${file}.tmp`, text)
  renameSync(`${file}.tmp`, file)
}

const COVER_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }

export class DesignPacks {
  private readonly deps: DesignDepsDisk
  private readonly pending: string

  constructor(deps: DesignDepsDisk) {
    this.deps = deps
    this.pending = join(deps.home, 'uploads', 'designs')
  }

  private plan(token: string): DesignPlan {
    if (!/^[\w-]{8,64}$/.test(token)) throw new Error('没有这个设计包（重新选一次文件）')
    const path = join(this.pending, `${token}.zip`)
    if (!existsSync(path)) throw new Error('没有这个设计包（重新选一次文件）')
    const { plan, problems } = planDesign(readZip(readFileSync(path)))
    if (plan === undefined) throw new Error(problems.join('；'))
    return plan
  }

  /** Keep the zip for a while and say what is in it; nothing is put in yet. */
  preview(zip: Uint8Array): DesignPreview {
    const { plan, problems } = planDesign(readZip(zip))
    if (plan === undefined) throw new Error(problems.join('；'))
    // Packs looked at and not put in do not pile up.
    if (existsSync(this.pending)) for (const f of readdirSync(this.pending)) if (Date.now() - statSync(join(this.pending, f)).mtimeMs > 24 * 3_600_000) rmSync(join(this.pending, f), { force: true })
    const token = randomUUID()
    mkdirSync(this.pending, { recursive: true })
    writeFileSync(join(this.pending, `${token}.zip`), zip)
    const m = plan.manifest
    const stage = plan.stage === undefined ? undefined : parseStage(plan.stage)
    if (stage !== undefined && stage.stage === undefined) plan.problems.push(`编排用不了：${stage.problems.join('；')}`)
    const skinJson = plan.skinFiles.find(f => f.name === 'skin.json')
    let skinName: string | undefined
    try {
      skinName = skinJson === undefined ? undefined : (JSON.parse(new TextDecoder().decode(skinJson.data)) as { name?: string }).name ?? m.name
    } catch {
      plan.problems.push('皮肤的 skin.json 读不了')
    }
    const coverType = plan.cover === undefined ? undefined : COVER_TYPES[extname(plan.cover.file).toLowerCase()]
    return {
      token,
      ...(plan.prompts ? { prompts: plan.prompts } : {}),
      manifest: { id: m.id, name: m.name, version: m.version, author: m.author, license: m.license, ...(m.community ? { community: m.community } : {}), ...(m.homepage === undefined ? {} : { homepage: m.homepage }), ...(m.description === undefined ? {} : { description: m.description }), ...(m.engine === undefined ? {} : { engine: m.engine }) },
      ...(plan.cover !== undefined && coverType !== undefined && plan.cover.data.length <= 2 * 1024 * 1024 ? { cover: `data:${coverType};base64,${Buffer.from(plan.cover.data).toString('base64')}` } : {}),
      ...(m.character === undefined ? {} : { character: { name: m.character.name, persona: m.character.persona.slice(0, 200) } }),
      ...(stage?.stage === undefined ? {} : { stage: { scenes: stage.stage.scenes.length } }),
      ...(skinName === undefined ? {} : { skin: { name: skinName } }),
      ...(m.intro === undefined ? {} : { intro: { name: m.intro.material ?? m.intro.pixel ?? '', when: m.intro.when, ...(m.intro.pixel === undefined ? {} : { pixel: true }) } }),
      ...(plan.pixelFiles.length === 0 ? {} : { pixels: plan.pixelFiles.map(f => f.file) }),
      ...(m.background === undefined ? {} : { background: m.background.pixel }),
      materials: Object.fromEntries(DESIGN_ROWS.map(r => [r, plan.materials[r].length])) as Record<DesignRow, number>,
      bytes: plan.bytes,
      skipped: plan.skipped,
      problems: plan.problems,
      ...(m.engine !== undefined && !versionAtLeast(this.deps.version, m.engine) ? { newer: m.engine } : {}),
    }
  }

  /** Put the chosen parts in. What was made, and what to know. */
  apply(token: string, choice: DesignChoice): { record: InstalledDesign; notes: string[] } {
    const plan = this.plan(token)
    const m = plan.manifest
    const { skins } = this.deps
    let library = this.deps.library
    const notes: string[] = []
    const importedMaterials: string[] = []
    const renamed: Record<string, Record<string, string>> = {}
    const put = (row: DesignRow, only?: string): number => {
      let count = 0
      for (const material of plan.materials[row]) {
        if (only !== undefined && material.name !== only) continue
        const name = freeName(material.name, n => library.path(row, n) !== undefined, m.name)
        const target = library.target(row, `${name}${extname(material.file).toLowerCase()}`)
        if (target === undefined) {
          notes.push(`素材「${material.name}」的名字放不进素材库，没装`)
          continue
        }
        mkdirSync(join(target, '..'), { recursive: true })
        writeFileSync(target, material.data)
        library.cleanSvg(target)
        if (m.community) {
          const entry = library.find(row, name)
          if (entry) importedMaterials.push(entry.material.id)
        }
        if (name !== material.name) (renamed[row] ??= {})[material.name] = name
        count++
      }
      return count
    }
    const record: InstalledDesign = { key: token, id: m.id, name: m.name, version: m.version, author: m.author, license: m.license, ...(m.homepage === undefined ? {} : { homepage: m.homepage }), at: Date.now(), materials: 0 }
    const withCharacter = choice.character && m.character !== undefined
    if (withCharacter) {
      const c = m.character!
      const now = this.deps.current().character
      let next: Character = {
        name: c.name, persona: c.persona, callYou: c.callYou ?? now.callYou, pronoun: c.pronoun ?? now.pronoun,
        voice: c.voice ?? now.voice, onboarded: true,
      }
      // A voice this dsh-her does not know: hers of now.
      if (invalidCharacter(next) !== undefined) next = { ...next, voice: now.voice }
      const problem = invalidCharacter(next)
      if (problem !== undefined) throw new Error(`人物装不进来：${problem}`)
      const cid = this.deps.people.create(next)
      record.cid = cid
      record.character = c.name
      // Her materials are hers (docs/设计图与整体整理.md §4.1).
      library = this.deps.libraryOf(cid)
      for (const row of DESIGN_ROWS) if (row !== 'intro') record.materials += put(row)
      if (c.sheet !== undefined) saveCharacter(join(this.deps.charactersDir, cid), { ...next, sheet: renamed.sheet?.[c.sheet] ?? c.sheet })
      const parsed = plan.stage === undefined ? undefined : parseStage(plan.stage).stage
      if (parsed !== undefined) {
        const stage = parsed as Stage
        for (const [row, names] of Object.entries(renamed)) for (const [from, to] of Object.entries(names)) renameMaterial(stage, row, from, to)
        const dir = join(this.deps.charactersDir, cid)
        new StageStore(dir).save(stage)
        writePlay(dir, { on: true })
      } else if (plan.stage !== undefined) notes.push('编排用不了，人物装好了但没有编排')
    } else {
      if (choice.materials && m.character === undefined) for (const row of DESIGN_ROWS) if (row !== 'intro') record.materials += put(row)
      if (plan.stage !== undefined && !choice.character) notes.push('编排跟着人物走：没装人物，编排就没装')
    }
    if (choice.skin && plan.skinFiles.length > 0) {
      const { id, skipped } = skins.importFiles(plan.skinFiles, [m.id, m.name])
      record.skinId = id
      // The new character's skin is this one (皮肤跟着人物走).
      if (record.cid !== undefined) new StageStore(join(this.deps.charactersDir, record.cid)).setSkin(id, record.character)
      if (skipped.length > 0) notes.push(`皮肤里没收的文件：${skipped.join('、')}`)
      if (choice.wearSkin) {
        skins.use(id)
        if (record.cid === undefined || !choice.switchTo) new StageStore(this.deps.current().dir).setSkin(id)
      }
    }
    // The opening clip is the new character's when she came too, else hers of now.
    // 像素动画: each file once, whichever part asked for it.
    const pixelIds = new Map<string, string>()
    const pixel = (file: string): string | undefined => {
      const known = pixelIds.get(file)
      if (known !== undefined) return known
      const found = plan.pixelFiles.find(f => f.file === file)
      if (found === undefined) return undefined
      try {
        const id = this.deps.pixels.addUntried(`${file.replace(/\.js$/i, '')}（${m.name}）`.slice(0, 40), found.code)
        pixelIds.set(file, id)
        return id
      } catch (error) {
        notes.push(`像素动画 ${file} 没装：${(error as Error).message}`)
        return undefined
      }
    }
    if (choice.pixels === true) for (const f of plan.pixelFiles) pixel(f.file)
    if (choice.intro && m.intro?.material !== undefined) {
      const added = put('intro', m.intro.material)
      record.materials += added
      const name = renamed.intro?.[m.intro.material] ?? m.intro.material
      if (added) record.intro = { source: name, when: m.intro.when }
    }
    if (choice.intro && m.intro?.pixel !== undefined) {
      const id = pixel(m.intro.pixel)
      if (id !== undefined) record.intro = { source: `pixel:${id}`, when: m.intro.when }
    }
    if (record.intro && choice.setIntro) this.setIntro(record.cid, record.intro)
    if (choice.pixelBackground === true && m.background !== undefined) {
      const id = pixel(m.background.pixel)
      if (id !== undefined) {
        // Switching characters happens after apply(). Only the animation files
        // are shared. Save this choice alongside the new character's intro.
        const owner = record.cid === undefined ? this.deps.pixels : new Pixels(this.deps.home, backgroundFileOf(this.deps.home, record.cid))
        record.background = { id, ...(m.background.opacity === undefined ? {} : { opacity: m.background.opacity }), ...(m.background.style === undefined ? {} : { look: { style: m.background.style } }) }
        owner.setBackground({ on: true, ...record.background })
      }
    }
    if (pixelIds.size) record.pixels = pixelIds.size
    if (m.community) {
      record.community = m.community
      record.communityMaterials = importedMaterials
      record.communityPixels = [...pixelIds].map(([file, id]) => ({ id, file }))
    }
    if (!record.cid && !record.skinId && !record.materials && !record.pixels) throw new Error('没有可安装的内容，请至少选一项')
    if (record.materials > 0) {
      if (!record.cid) record.ownerCid = this.deps.current().cid
      this.deps.examine()
    }
    const list = this.installed()
    if (plan.prompts) writeText(this.promptFile(record), plan.prompts)
    this.saveList([record, ...list])
    if (!record.cid && ((record.skinId && choice.wearSkin) || (record.intro && choice.setIntro) || record.background)) this.select(record)
    rmSync(join(this.pending, `${token}.zip`), { force: true })
    return { record, notes }
  }

  /** What came in, newest first. */
  installed(): InstalledDesign[] {
    try {
      const value = JSON.parse(readFileSync(join(this.deps.home, 'designs.json'), 'utf8')) as unknown
      if (!Array.isArray(value)) return []
      return value.flatMap(d => {
        if (!d || typeof d.name !== 'string' || typeof d.id !== 'string' || !Number.isSafeInteger(d.at)) return []
        // Old installations already have an author id and a timestamp. No re-import required.
        const key = d.key ?? `${d.id}-${d.at}`
        return typeof key === 'string' && /^[\w-]{1,90}$/.test(key) ? [{ ...d, key }] : []
      })
    } catch {
      return []
    }
  }

  private saveList(records: InstalledDesign[]): void {
    writeText(join(this.deps.home, 'designs.json'), `${JSON.stringify(records, null, 1)}\n`)
  }

  private find(key: string, records = this.installed()): InstalledDesign {
    const record = records.find(d => d.key === key)
    if (!record) throw new Error('这个设计包已经不在列表里了')
    return record
  }

  private promptFile(record: InstalledDesign): string {
    return join(this.deps.home, 'design-prompts', `${record.key}.md`)
  }

  private prompts(record: InstalledDesign): string {
    const path = this.promptFile(record)
    return existsSync(path) ? readFileSync(path, 'utf8') : ''
  }

  savePrompts(key: string, text: string): void {
    if (text.length > MAX_PROMPT_CHARS) throw new Error('提示词太长，请缩短后再保存')
    writeText(this.promptFile(this.find(key)), text)
  }

  /** Character packs follow the character. A separate skin or intro can also be selected for her. */
  private select(record: InstalledDesign): void {
    const dir = record.cid ? join(this.deps.charactersDir, record.cid) : this.deps.current().dir
    writeText(join(dir, 'active-design'), record.key)
  }

  private active(records: InstalledDesign[]): InstalledDesign | undefined {
    const { dir, cid } = this.deps.current()
    const file = join(dir, 'active-design')
    const key = existsSync(file) ? readFileSync(file, 'utf8') : ''
    const selected = records.find(d => d.key === key)
    if (selected && !selected.cid && (!selected.skinId || selected.skinId === this.deps.skins.current())
      && (!selected.intro || selected.intro.source === this.deps.intro().source)
      && (!selected.background || selected.background.id === this.deps.pixels.background().id)) return selected
    return records.find(d => d.cid === cid)
  }

  list() {
    const installed = this.installed()
    const active = this.active(installed)
    return { installed, active: active?.key ?? null, prompts: active ? this.prompts(active) : '', exportable: this.exportable(installed) }
  }

  private setIntro(cid: string | undefined, intro: NonNullable<InstalledDesign['intro']>): void {
    if (!cid || cid === this.deps.current().cid) return this.deps.setIntro(intro.source, intro.when)
    const file = introFileOf(this.deps.home, cid)
    const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
    writeText(file, `${JSON.stringify(cleanIntro({ ...saved, ...intro, on: true, dsh: true }))}\n`)
  }

  /** Use the installed files and edited stage in place. The caller switches the live character last. */
  use(key: string): InstalledDesign {
    const record = this.find(key)
    const { people, skins, pixels, current, charactersDir } = this.deps
    const { cid, skinId, intro, background } = record
    const switching = cid !== undefined && cid !== current().cid
    if (cid && !people.list().some(c => c.cid === cid)) throw new Error('这个设计包的人物已移走，请重新导入设计包')
    if (skinId && !skins.get(skinId)) throw new Error('这个设计包的皮肤已移走，请重新导入设计包')
    if (intro) {
      const library = switching ? this.deps.libraryOf(cid) : this.deps.library
      if (intro.source.startsWith('pixel:')) {
        if (!pixels.code(intro.source.slice(6))) throw new Error('开机用的像素动画已移走')
      } else {
        if (record.ownerCid && record.ownerCid !== current().cid) throw new Error('开机素材属于另一个人物，请先切回安装时的人物')
        if (!library.path('intro', intro.source)) throw new Error('设计包的开机动画已移走')
      }
    }
    if (background && !pixels.code(background.id)) throw new Error('背景用的像素动画已移走')
    const dir = switching ? join(charactersDir, cid) : current().dir
    const stage = new StageStore(dir)
    if (skinId) {
      stage.setSkin(skinId, record.character)
      if (!switching) skins.use(skinId)
    }
    if (cid && stage.load().stage?.scenes.some(s => s.cells.avatar || s.cells.desktop || s.cells.pet)) {
      const play = readPlay(dir)
      if (!play.on) writePlay(dir, { ...play, on: true })
    }
    if (intro) this.setIntro(cid, intro)
    if (background) {
      const owner = switching ? new Pixels(this.deps.home, backgroundFileOf(this.deps.home, cid)) : pixels
      owner.setBackground({ on: true, ...background })
    }
    this.select(record)
    return record
  }

  /** Only the pack entry and its prompt sheet are retired. Imported assets may now be shared. */
  remove(key: string): void {
    const list = this.installed()
    const record = this.find(key, list)
    writeText(join(this.deps.home, 'designs', '.removed', `${record.key}.json`), JSON.stringify({ ...record, prompts: this.prompts(record) }))
    // The files and character are retained. Removing a card must not erase attribution.
    if (record.community) writeText(join(this.deps.home, 'designs', 'credits', `${record.key}.json`), JSON.stringify(record))
    this.saveList(list.filter(d => d.key !== key))
    rmSync(this.promptFile(record), { force: true })
  }

  /** Resolve the actual components, even when a different standalone skin is selected. */
  private sources(records: InstalledDesign[], stage: Stage | undefined): SourceParts[] {
    const { cid, character } = this.deps.current()
    const retained = join(this.deps.home, 'designs', 'credits')
    const all = [...records]
    if (existsSync(retained)) for (const file of readdirSync(retained)) {
      if (/^[\w-]+\.json$/.test(file)) all.push(JSON.parse(readFileSync(join(retained, file), 'utf8')) as InstalledDesign)
    }
    if (!all.some(d => d.community)) return []
    const active = this.active(records)
    const library = this.deps.library
    const sheet = library.find('sheet', this.sheetName(character) ?? '')?.material.id
    const used = new Set<string>()
    for (const scene of stage?.scenes ?? []) for (const [row, cell] of Object.entries(scene.cells)) {
      if (row === 'skin' || !cell) continue
      for (const name of cell.use) {
        const id = library.find(row, name)?.material.id
        if (id) used.add(id)
      }
    }
    const skinId = this.deps.skins.current()
    const intro = library.find('intro', this.deps.intro().source ?? '')?.material.id
    const bg = this.deps.pixels.worn()
    const sources: SourceParts[] = []
    for (const d of all) {
      if (!d.community) continue
      const parts: ExportPart[] = []
      const own = d.cid === cid
      const files = own || d.ownerCid === cid ? d.communityMaterials ?? [] : []
      if (own) parts.push('character')
      if (stage && (own || files.some(f => used.has(f)))) parts.push('stage')
      if (sheet && files.includes(sheet)) parts.push('sheet')
      if (intro && files.includes(intro)) parts.push('intro')
      if (skinId && skinId === d.skinId) parts.push('skin')
      const backgroundFile = bg && d.communityPixels?.find(p => p.id === bg.id)?.file
      if (backgroundFile) parts.push('background')
      if (active?.key === d.key) parts.push('prompts')
      if (parts.length) sources.push({ parts, backgroundFile, source: { name: d.name, author: d.author, version: d.version,
        license: d.license, homepage: d.homepage, community: readCommunity(d.community) } })
    }
    return sources
  }

  /** What the character of now could go out with, for the page's choices. */
  exportable(records = this.installed()): {
    character: string; stage?: { scenes: number; materials: number; skipped: string[] }
    sheet?: string; skin?: string; intro?: string; background?: string
    sources?: Array<{ parts: ExportPart[]; name: string; license: string; licenseUrl: string }>
  } {
    const { character, dir } = this.deps.current()
    const out: ReturnType<DesignPacks['exportable']> = { character: character.name }
    const stage = new StageStore(dir).load().stage
    if (stage !== undefined) {
      const { files, skipped } = this.stageMaterials(stage)
      out.stage = { scenes: stage.scenes.length, materials: files.length, skipped }
    }
    const sheet = this.sheetName(character)
    if (sheet !== undefined) out.sheet = sheet
    const skinId = this.deps.skins.current()
    const skin = skinId === undefined ? undefined : this.deps.skins.get(skinId)
    if (skin !== undefined && skin.skin.builtin !== true) out.skin = skin.skin.name
    const intro = this.deps.intro().source
    if (intro !== undefined && this.deps.library.path('intro', intro) !== undefined) out.intro = intro
    const bg = this.deps.pixels.worn()
    if (bg && !bg.id.startsWith('builtin:')) out.background = this.deps.pixels.get(bg.id)?.name
    const sources = this.sources(records, stage)
    if (sources.length) out.sources = sources.map(({ parts, source }) => ({ parts, name: source.name, license: source.license, licenseUrl: source.community.licenseUrl }))
    return out
  }

  private sheetName(character: Character): string | undefined {
    const sheets = this.deps.library.list('sheet').filter(m => m.kind === 'image')
    return sheets.find(m => m.name === character.sheet)?.name ?? (sheets.length === 1 ? sheets[0]!.name : undefined)
  }

  /** The 素材库 files a stage uses; cells of 外形包 cannot go out. */
  private stageMaterials(stage: Stage): { files: Array<{ row: LibraryRow; name: string; path: string }>; skipped: string[] } {
    const files = new Map<string, { row: LibraryRow; name: string; path: string }>()
    const skipped = new Set<string>()
    for (const scene of stage.scenes) {
      for (const [row, cell] of Object.entries(scene.cells)) {
        if (row === 'skin' || cell === undefined) continue
        for (const use of cell.use) {
          if (use.startsWith('pack:')) {
            skipped.add(`${scene.name}·${use.slice(5)}（外形包）`)
            continue
          }
          const path = this.deps.library.path(row, use)
          if (path === undefined) skipped.add(`${scene.name}·${use}（素材库里没有了）`)
          else files.set(`${row}/${use}`, { row: row as LibraryRow, name: use, path })
        }
      }
    }
    return { files: [...files.values()], skipped: [...skipped] }
  }

  /** A design pack of the character of now, with the parts chosen. */
  export(options: DesignExport): { zip: Uint8Array; skipped: string[] } {
    const { character, dir } = this.deps.current()
    const id = options.id.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'my-design'
    if (id.length < 2) throw new Error('id 太短')
    if (options.license.trim() === '') throw new Error('要写许可')
    const files: ZipEntry[] = []
    const add = (path: string, data: Uint8Array | string) => files.push({ name: `${id}/${path}`, data: typeof data === 'string' ? new TextEncoder().encode(data) : data })
    const skipped: string[] = []
    const records = this.installed()
    const stage = new StageStore(dir).load().stage
    const selected = this.sources(records, stage).filter(r => r.parts.some(p => options.parts.has(p)))
    const sources = selected.map(r => r.source)
    const community = sources.length
      ? inheritCommunity(sources, options.license.trim(), options.author.trim(), options.changes?.trim() ?? '')
      : options.community ? readCommunity(options.community) : undefined
    const homepage = options.homepage?.trim()
    if (homepage && (homepage.length > 300 || !sourceLink(homepage))) throw new Error('请填写有效的 HTTPS 主页链接')
    if (community && (!options.author.trim() || options.author.trim().length > 60 || options.license.trim().length > 200)) throw new Error('请完整填写适配者和许可')
    const manifest: DesignManifest = {
      format: DESIGN_FORMAT, id, name: options.name.trim().slice(0, 40) || character.name, version: options.version.trim() || '1.0.0',
      author: options.author.trim() || '（没写）', license: options.license.trim(),
      ...(options.description?.trim() ? { description: options.description.trim() } : {}),
      ...(homepage ? { homepage } : {}),
      ...(community ? { community } : {}),
      engine: this.deps.version.replace(/-.*$/, ''),
    }
    const sheet = this.sheetName(character)
    if (options.parts.has('character')) {
      manifest.character = {
        name: character.name, persona: character.persona, callYou: character.callYou, pronoun: character.pronoun, voice: character.voice,
        ...(options.parts.has('sheet') && sheet !== undefined ? { sheet } : {}),
      }
    }
    if (options.parts.has('stage')) {
      if (stage === undefined) skipped.push('这个人物还没有编排')
      else {
        const used = this.stageMaterials(stage)
        skipped.push(...used.skipped)
        for (const f of used.files) add(`library/${f.row}/${f.path.split(/[/\\]/).pop()}`, readFileSync(f.path))
        add('stage.json', `${JSON.stringify(stage, null, 2)}\n`)
        manifest.stage = 'stage.json'
      }
    }
    if (options.parts.has('sheet') && sheet !== undefined) {
      const path = this.deps.library.path('sheet', sheet)!
      add(`library/sheet/${path.split(/[/\\]/).pop()}`, readFileSync(path))
    }
    if (options.parts.has('skin')) {
      const skinId = this.deps.skins.current()
      const entry = skinId === undefined ? undefined : this.deps.skins.get(skinId)
      if (entry === undefined || entry.skin.builtin === true) skipped.push('现在用的不是你自己的皮肤（自带的不用导出）')
      else {
        for (const f of readZip(this.deps.skins.zip(skinId!))) add(`skin/${f.name.split('/').pop()}`, f.data)
        manifest.skin = 'skin'
      }
    }
    if (options.parts.has('intro')) {
      const intro = this.deps.intro()
      const path = intro.source === undefined ? undefined : this.deps.library.path('intro', intro.source)
      if (path === undefined) skipped.push('开机动画不是素材库里的（用的是皮肤自带的，或者没设）')
      else {
        add(`library/intro/${path.split(/[/\\]/).pop()}`, readFileSync(path))
        manifest.intro = { material: intro.source, when: intro.when }
      }
    }
    if (options.parts.has('background')) {
      const bg = this.deps.pixels.worn()
      if (bg && !bg.id.startsWith('builtin:')) {
        const original = selected.find(r => r.backgroundFile)?.backgroundFile
        const file = original && /^[^/\\\u0000-\u001f]{1,77}\.js$/i.test(original) ? original : `${bg.id}.js`
        add(`pixels/${file}`, this.deps.pixels.code(bg.id)!)
        manifest.background = { pixel: file, opacity: bg.opacity, style: bg.look.style }
      } else skipped.push('未启用可导出的自定义像素背景')
    }
    if (!manifest.character && !manifest.stage && !manifest.skin && !manifest.intro && !manifest.background && !files.some(f => f.name.includes('/library/'))) throw new Error('没有可以导出的东西')
    if (options.parts.has('prompts')) {
      const record = this.active(records)
      const text = record && this.prompts(record)
      if (text) add('prompts.md', text)
    }
    if (community) {
      const parsed = parseDesignManifest(manifest)
      if (!parsed.manifest) throw new Error(parsed.problems.join('；'))
      add('README.md', communityReadme({ ...manifest, community }))
    }
    files.unshift({ name: `${id}/design.json`, data: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`) })
    const bytes = files.reduce((n, f) => n + f.data.length, 0)
    if (bytes > 500 * 1024 * 1024) throw new Error(`太大了（${Math.round(bytes / 1024 / 1024)} MB，设计包最多 500 MB）`)
    return { zip: makeZip(files), skipped }
  }
}
