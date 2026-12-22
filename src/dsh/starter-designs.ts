/** Fetch only the listed archives. An id from the page can never be a URL or a filesystem path. */
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { STARTER_SITE, STARTERS, matchesStarter, type Starter } from '../core/starter-designs.ts'
import { fetchChecked, httpFetch } from '../net.ts'
import type { DesignPacks, InstalledDesign } from './design-packs.ts'

export interface StarterProgress {
  name: string
  done: number
  total: number
}

// An optional local staging directory lets a designer test a release before publishing.
// Only pinned assets can be used. The npm package excludes this directory.
async function stagedAsset(name: string, sha256: string, size?: number, signal?: AbortSignal) {
  const url = new URL(`../../release/${name}`, import.meta.url)
  try {
    const file = await stat(url)
    if (!file.isFile() || (size === undefined ? file.size > 2 * 1024 * 1024 : file.size !== size)) return
    const data = await readFile(url, { signal })
    if (createHash('sha256').update(data).digest('hex') === sha256) return data
  } catch {
    signal?.throwIfAborted()
  }
}

/** The page requests only a catalog id, never a path. */
export async function starterCover(id: string): Promise<Response> {
  const item = STARTERS.find(s => s.id === id)
  if (!item) return new Response('not found', { status: 404 })
  const name = item.id + '.jpg'
  const staged = await stagedAsset(name, item.coverSha256)
  if (!staged) return Response.redirect(STARTER_SITE + 'designs/' + name)
  return new Response(staged, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, no-cache' } })
}

async function download(item: Starter, signal: AbortSignal): Promise<Response> {
  // Fall back if Pages cannot be reached. A slow transfer after headers has the full download budget.
  const opening = new AbortController()
  const timer = setTimeout(() => opening.abort(), 12_000)
  try {
    const res = await httpFetch(STARTER_SITE + 'designs/' + item.file, { signal: AbortSignal.any([signal, opening.signal]) })
    if (res.ok) return res
    await res.body?.cancel()
  } catch {
    signal.throwIfAborted()
  } finally {
    clearTimeout(timer)
  }
  return fetchChecked(item.release + item.file, { signal })
}

async function loadArchive(item: Starter, signal: AbortSignal, progress: (n: number) => void): Promise<Uint8Array> {
  const staged = await stagedAsset(item.file, item.sha256, item.size, signal)
  signal.throwIfAborted()
  if (staged) {
    progress(staged.length)
    return staged
  }
  return checkedZip(await download(item, signal), item, progress)
}

/** Enforce the size even if a server does not send Content-Length. */
export async function checkedZip(res: Response, item: { size: number; sha256: string }, progress: (n: number) => void): Promise<Buffer> {
  if (!res.ok || !res.body) throw new Error(`下载失败（HTTP ${res.status}）`)
  const bytes = Buffer.alloc(item.size)
  let done = 0
  const reader = res.body.getReader()
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      if (done + part.value.byteLength > bytes.length) throw new Error('文件比预期大，已停止下载')
      bytes.set(part.value, done)
      done += part.value.byteLength
      progress(done)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  if (done !== item.size || createHash('sha256').update(bytes).digest('hex') !== item.sha256) throw new Error('文件校验失败，请重新下载')
  return bytes
}

/** The first id is the character to use. Never switch while another ZIP still needs installing. */
export class StarterDesigns {
  active?: StarterProgress
  private controller?: AbortController

  cancel(): void {
    this.controller?.abort()
  }

  async install(ids: string[], designs: DesignPacks, hasPerson: (cid: string) => boolean, load = loadArchive): Promise<InstalledDesign> {
    if (this.controller) throw new Error('正在添加设计包，请稍候')
    if (!ids.length || ids.length > STARTERS.length || new Set(ids).size !== ids.length) throw new Error('请至少选择一个设计包，不能重复选择')
    const requested = ids.map(id => {
      const item = STARTERS.find(s => s.id === id)
      if (!item) throw new Error('没有这个默认设计包')
      return item
    })
    const existing = (item: Starter) => designs.installed().find(d => d.cid && hasPerson(d.cid) && d.skinId && d.materials > 0
      && matchesStarter(item, d, true))
    const controller = this.controller = new AbortController()
    try {
      for (const item of requested) {
        if (existing(item)) continue
        const progress = this.active = { name: item.name, done: 0, total: item.size }
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)])
        const zip = await load(item, signal, done => { progress.done = done })
        signal.throwIfAborted()
        if (existing(item)) continue
        const preview = designs.preview(zip)
        const m = preview.manifest
        if (!matchesStarter(item, m) || (item.community && (!preview.background || !preview.intro || !preview.prompts))
          || preview.character?.name !== item.name || !preview.stage || !preview.skin || !preview.materials.pet) throw new Error('默认设计包内容与说明不符')
        designs.apply(preview.token, {
          character: true, switchTo: false, skin: true, wearSkin: false, intro: true, setIntro: true,
          materials: true, pixels: true, pixelBackground: preview.background !== undefined,
        })
      }
      const first = existing(requested[0]!)
      if (!first) throw new Error('找不到刚添加的设计包，请重试')
      return first
    } catch (error) {
      if (controller.signal.aborted) throw new Error('已取消下载，装好的包会保留')
      throw new Error(`${this.active?.name ?? '设计包'}添加失败，${(error as Error).message}`)
    } finally {
      this.active = undefined
      this.controller = undefined
    }
  }
}
