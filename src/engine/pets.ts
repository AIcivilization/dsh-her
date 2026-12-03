/**
 * Ready-made pets for 真人桌宠 (docs/默认宠物设计.md): ordinary 设计包 made
 * in dsh, a list and the files on the `pet-pets` release. Choosing one
 * downloads its `.her`, checked, and it goes the way of any 设计包: looked at
 * first, then put in. No list on the release just means none offered.
 *
 * The list comes from GitHub itself, never a mirror: it carries the sizes
 * and checksums that make a mirror's download safe to use. It is read when
 * the settings window shows it, at most once a day.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { MAX_DESIGN_BYTES, parseDesignManifest } from '../core/design-pack.ts'
import { readZip } from '../core/zip.ts'
import { fetchChecked, httpFetch } from '../net.ts'
import { downloadChecked, validFile, type PresetFile } from './presets.ts'

export const PETS_FILE = 'pets.json'
export const PETS_FORMAT = 'dsh-her-pets@1'
export const PETS_BASE = 'https://github.com/AIcivilization/dsh-her/releases/download/pet-pets/'
const DAY_MS = 86_400_000
const MAX_PREVIEW = 3_000_000

export interface PetEntry extends PresetFile {
  /** The `id` in its design.json: how an installed one is recognised. */
  id: string
  name: string
  desc?: string
  preview?: PresetFile
}

const ID = /^[a-z0-9][a-z0-9-]{0,40}$/

/** The entries of a list that can be used; a bad one is left out rather than failing the rest. */
export function validatePets(value: unknown): PetEntry[] {
  const v = value as { format?: unknown; pets?: unknown } | undefined
  if (v?.format !== PETS_FORMAT || !Array.isArray(v.pets)) return []
  const seen = new Set<string>()
  const out: PetEntry[] = []
  for (const raw of v.pets as Array<Partial<PetEntry>>) {
    if (typeof raw?.id !== 'string' || !ID.test(raw.id) || seen.has(raw.id)) continue
    if (typeof raw.name !== 'string' || raw.name.trim() === '' || !validFile(raw, /\.her$/) || raw.size! > MAX_DESIGN_BYTES) continue
    if (raw.preview !== undefined && (!validFile(raw.preview, /\.(png|jpg|jpeg)$/i) || raw.preview.size > MAX_PREVIEW)) continue
    seen.add(raw.id)
    out.push({
      id: raw.id, name: raw.name.trim().slice(0, 40), file: raw.file!, size: raw.size!, sha256: raw.sha256!,
      ...(typeof raw.desc === 'string' && raw.desc.trim() !== '' ? { desc: raw.desc.trim().slice(0, 120) } : {}),
      ...(raw.preview === undefined ? {} : { preview: { file: raw.preview.file, size: raw.preview.size, sha256: raw.preview.sha256 } }),
    })
  }
  return out
}

/**
 * Where to look: our release, or (to try by hand) an address on this
 * computer given in `ZHENREN_PETS_BASE`.
 */
export function petsBase(env: NodeJS.ProcessEnv = process.env): string {
  const given = env.ZHENREN_PETS_BASE
  if (given !== undefined && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(given)) return given
  return PETS_BASE
}

export interface PetGalleryOptions {
  /** Where the list and pictures are kept (`<home>/pets`). */
  dir: string
  base?: string
  now?: () => number
  /** Why the list could not be read (kept in her log). */
  log?: (entry: Record<string, unknown>) => void
}

/** The list (kept a day), the pictures (kept), and a pet's `.her`, downloaded on request. */
export class PetGallery {
  private readonly dir: string
  private readonly base: string
  private readonly now: () => number
  private readonly log: (entry: Record<string, unknown>) => void
  private reading: Promise<PetEntry[]> | undefined

  constructor(options: PetGalleryOptions) {
    this.dir = options.dir
    this.base = options.base ?? petsBase()
    this.now = options.now ?? Date.now
    this.log = options.log ?? (() => {})
  }

  /** What was read last time, without going out. */
  cached(): PetEntry[] {
    return this.saved()?.pets ?? []
  }

  /** The list: from the copy kept here when it is less than a day old, else from GitHub (the kept copy when that fails). */
  async list(): Promise<PetEntry[]> {
    const kept = this.saved()
    if (kept !== undefined && this.now() - kept.at < DAY_MS) return kept.pets
    this.reading ??= this.read(kept?.pets ?? []).finally(() => { this.reading = undefined })
    return this.reading
  }

  private async read(fallback: PetEntry[]): Promise<PetEntry[]> {
    try {
      const res = await httpFetch(`${this.base}${PETS_FILE}`, { redirect: 'follow', signal: AbortSignal.timeout(15_000) })
      // No list on the release: none offered (remembered for the day, like a list).
      const pets = res.status === 404 ? [] : res.ok ? validatePets(await res.json()) : undefined
      if (pets === undefined) {
        this.log({ event: 'pets', error: `HTTP ${res.status}` })
        return fallback
      }
      mkdirSync(this.dir, { recursive: true })
      writeFileSync(join(this.dir, PETS_FILE), `${JSON.stringify({ at: this.now(), pets })}\n`)
      return pets
    } catch (error) {
      this.log({ event: 'pets', error: (error as Error).message.slice(0, 200) })
      return fallback
    }
  }

  private saved(): { at: number; pets: PetEntry[] } | undefined {
    try {
      const v = JSON.parse(readFileSync(join(this.dir, PETS_FILE), 'utf8')) as { at?: unknown; pets?: unknown }
      return typeof v.at === 'number' ? { at: v.at, pets: validatePets({ format: PETS_FORMAT, pets: v.pets }) } : undefined
    } catch {
      return undefined
    }
  }

  /** A pet's picture as a `data:` URL, fetched (checked) the first time; undefined when it has none or it fails. */
  async picture(id: string): Promise<string | undefined> {
    const pet = this.cached().find(p => p.id === id)
    const preview = pet?.preview
    if (preview === undefined) return undefined
    const path = join(this.dir, `${id}.preview`)
    const mime = /\.png$/i.test(preview.file) ? 'image/png' : 'image/jpeg'
    try {
      let bytes = existsSync(path) ? readFileSync(path) : undefined
      if (bytes === undefined || createHash('sha256').update(bytes).digest('hex') !== preview.sha256) {
        const res = await fetchChecked(`${this.base}${preview.file}`, { signal: AbortSignal.timeout(30_000) })
        if (!res.ok) return undefined
        bytes = Buffer.from(await res.arrayBuffer())
        if (bytes.length !== preview.size || createHash('sha256').update(bytes).digest('hex') !== preview.sha256) return undefined
        mkdirSync(this.dir, { recursive: true })
        writeFileSync(path, bytes)
      }
      return `data:${mime};base64,${bytes.toString('base64')}`
    } catch {
      return undefined
    }
  }

  /** Download a pet's `.her`, checked; its bytes (the download itself is not kept). */
  async download(id: string, onProgress: (done: number, total: number) => void, signal?: AbortSignal): Promise<Uint8Array> {
    const pet = this.cached().find(p => p.id === id)
    if (pet === undefined) throw new Error('没有这一套')
    mkdirSync(this.dir, { recursive: true })
    const path = join(this.dir, `${id}.her.part`)
    try {
      await downloadChecked(this.base, pet, path, onProgress, signal)
      return new Uint8Array(readFileSync(path))
    } finally {
      rmSync(path, { force: true })
    }
  }
}

const fileOf = (path: string, name: string): PresetFile => {
  const bytes = readFileSync(path)
  return { file: name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
}

/**
 * The list for a folder of `.her` files (and a picture each, same name, .png
 * or .jpg): id, name and line from each design.json. For whoever puts the
 * ready-made pets on the release (docs/开发.md).
 */
export function makePetsList(dir: string): { format: string; pets: PetEntry[] } {
  const pets: PetEntry[] = []
  const names = readdirSync(dir)
  for (const name of names.filter(n => /\.her$/.test(n)).sort()) {
    if (!/^[\w.-]+$/.test(name)) throw new Error(`${name}：文件名只用英文字母、数字和 - _ .（下载地址里不出现中文）`)
    const path = join(dir, name)
    const design = readZip(new Uint8Array(readFileSync(path)), MAX_DESIGN_BYTES).find(e => e.name.split('/').pop() === 'design.json' && e.name.split('/').length <= 2)
    if (design === undefined) throw new Error(`${name}：里面没有 design.json，不是设计包`)
    const { manifest, problems } = parseDesignManifest(JSON.parse(new TextDecoder().decode(design.data)))
    if (manifest === undefined) throw new Error(`${name}：${problems.join('；')}`)
    if (!ID.test(manifest.id)) throw new Error(`${name}：design.json 的 id「${manifest.id}」只能用小写字母、数字和 -`)
    if (pets.some(p => p.id === manifest.id)) throw new Error(`${name}：id「${manifest.id}」和前面的重复了`)
    const base = name.replace(/\.her$/, '')
    const picture = names.find(n => n === `${base}.png` || n === `${base}.jpg` || n === `${base}.jpeg`)
    const preview = picture === undefined ? undefined : fileOf(join(dir, picture), picture)
    if (preview !== undefined && preview.size > MAX_PREVIEW) throw new Error(`${picture}：预览图要小于 3 MB`)
    const desc = manifest.description?.split(/[。\n]/)[0]?.trim()
    pets.push({ id: manifest.id, name: manifest.name, ...(desc === undefined || desc === '' ? {} : { desc: desc.slice(0, 120) }), ...fileOf(path, name), ...(preview === undefined ? {} : { preview }) })
  }
  return { format: PETS_FORMAT, pets }
}
