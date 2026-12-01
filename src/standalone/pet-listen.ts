/**
 * 真人桌宠 listening (docs/实施计划.md, D): what you say, held to talk, turned
 * into words on this computer, as in DSH (src/voice/engine.ts: sherpa-onnx
 * SenseVoice in a process of its own).
 *
 * Nothing of it comes with the app: the first time, after you agree in the
 * settings window, she downloads the recognizer (the sherpa-onnx npm packages
 * for this computer, about 10 MB) and its model (about 166 MB). Every file is
 * checked against the size and hash written here before it is kept, so a
 * mirror cannot change it. It all lives in `<home>/listen` and can be removed
 * again.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { readTar } from '../core/tar.ts'
import { LocalVoice } from '../voice/engine.ts'
import { fetchModel, MODELS, modelPath } from '../voice/models.ts'
import { explain, httpFetch } from '../net.ts'

const SHERPA = '1.13.8'
/** The npm packages: the JavaScript part, and the native part for each computer she runs on. sha512 as npm gives it. */
const PACKAGES: Record<string, { bytes: number; sha512: string }> = {
  'sherpa-onnx-node': { bytes: 11_954, sha512: 'MsDMBdhLFTZ1GwvcGSSQhnS7g/EA8OMH6IYysCVUOM7j8Icty9KRc0E6YT1A5fWBsZwRfKOeh88QC95aRvS8ag==' },
  'sherpa-onnx-darwin-arm64': { bytes: 10_047_754, sha512: 'FPNgJMgnWVl/KhRTIhG3KL3A4Om63Rn4YKXc9/uHY7SzLcvqLJLc/h7UBWJwduXvv7K18t5NpxHR6XgXn4sjWw==' },
  'sherpa-onnx-darwin-x64': { bytes: 11_191_481, sha512: '7BLRpjM6w4f9W46/nmkmq8lEKUayhebvcpslCVQ+6QN2uReYlZEMDZlSpXMjme+hUFrPfRz8P3UNq8ep/4d19g==' },
  'sherpa-onnx-win-x64': { bytes: 8_894_875, sha512: 'oZF1c9VPOKtMwn83Bboc5XSWL+76BRoyB3eUuVnCknBKxwSULZU2Foia9VHWzU+n4I12rPsP6z6H9Rp1hD9o8g==' },
}
/** npm itself, then a mirror reachable from China; the hash decides, not the address. */
const REGISTRIES = ['https://registry.npmjs.org', 'https://registry.npmmirror.com']
const ASR = MODELS.find(m => m.id === 'asr')!

/** The native package for this computer, or undefined when there is none. */
export function nativePackage(platform: string = process.platform, arch: string = process.arch): string | undefined {
  const name = `sherpa-onnx-${platform === 'win32' ? 'win' : platform}-${arch}`
  return name in PACKAGES ? name : undefined
}

/** About how much is downloaded, in bytes. */
export function listenBytes(platform: string = process.platform, arch: string = process.arch): number {
  const native = nativePackage(platform, arch)
  return PACKAGES['sherpa-onnx-node']!.bytes + (native === undefined ? 0 : PACKAGES[native]!.bytes) + ASR.bytes
}

export type ListenState =
  | { state: 'unsupported'; bytes: number }
  /** Not downloaded: she asks first. */
  | { state: 'absent'; bytes: number }
  | { state: 'downloading'; bytes: number; done: number; total: number }
  | { state: 'loading'; bytes: number }
  | { state: 'ready'; bytes: number }
  | { state: 'failed'; bytes: number; error: string }

export interface PetListenOptions {
  /** `<home>/listen`. */
  dir: string
  /** The recognizer's process (the body's dist/asr-worker.cjs); beside engine.ts when not given. */
  worker?: string
  threads?: number
  changed: () => void
  log: (entry: Record<string, unknown>) => void
  fetch?: typeof fetch
}

export class PetListen {
  private readonly options: PetListenOptions
  private now: ListenState
  private voice: LocalVoice | undefined
  private installing: Promise<void> | undefined

  constructor(options: PetListenOptions) {
    this.options = options
    const bytes = listenBytes()
    this.now = nativePackage() === undefined ? { state: 'unsupported', bytes } : this.installed() ? { state: 'loading', bytes } : { state: 'absent', bytes }
  }

  private get modules(): string {
    return join(this.options.dir, 'node_modules')
  }

  private get models(): string {
    return join(this.options.dir, 'models')
  }

  /** Everything is there (a download that stopped half way leaves no package folder and no model folder). */
  installed(): boolean {
    const native = nativePackage()
    return native !== undefined && existsSync(join(this.modules, 'sherpa-onnx-node', 'package.json')) && existsSync(join(this.modules, native, 'package.json')) && existsSync(modelPath(this.models, ASR))
  }

  state(): ListenState {
    return this.now
  }

  get ready(): boolean {
    return this.now.state === 'ready'
  }

  private set(next: ListenState): void {
    this.now = next
    this.options.changed()
  }

  /** Load what was downloaded before (at start); nothing when it is not there. */
  async start(): Promise<void> {
    if (!this.installed() || this.voice !== undefined) return
    await this.load()
  }

  private async load(): Promise<void> {
    const bytes = this.now.bytes
    this.set({ state: 'loading', bytes })
    const native = nativePackage()!
    this.voice = new LocalVoice(
      { asrDir: modelPath(this.models, ASR), threads: this.options.threads ?? 2, sherpa: join(this.modules, 'sherpa-onnx-node') },
      { ...(this.options.worker === undefined ? {} : { worker: this.options.worker }), libDir: join(this.modules, native) },
    )
    try {
      const { loadMs } = await this.voice.start()
      this.options.log({ event: 'listen', ready: true, loadMs })
      this.set({ state: 'ready', bytes })
    } catch (error) {
      this.voice.stop()
      this.voice = undefined
      this.options.log({ event: 'listen', error: (error as Error).message.slice(0, 200) })
      this.set({ state: 'failed', bytes, error: `识别没能启动：${(error as Error).message}` })
    }
  }

  /** Download, check and put in what listening needs, then load it. Asked for by you in the settings window. */
  install(): Promise<void> {
    this.installing ??= this.download().finally(() => { this.installing = undefined })
    return this.installing
  }

  private async download(): Promise<void> {
    const native = nativePackage()
    if (native === undefined) throw new Error('这台电脑上还不能听：识别程序没有这个系统的版本')
    const bytes = this.now.bytes
    const total = listenBytes()
    let done = 0
    const progress = (more: number) => {
      done += more
      this.set({ state: 'downloading', bytes, done: Math.min(done, total), total })
    }
    progress(0)
    try {
      for (const name of ['sherpa-onnx-node', native]) {
        if (existsSync(join(this.modules, name, 'package.json'))) {
          progress(PACKAGES[name]!.bytes)
          continue
        }
        await this.fetchPackage(name, progress)
      }
      if (!existsSync(modelPath(this.models, ASR))) {
        let seen = 0
        await fetchModel(this.models, ASR, received => { progress(received - seen); seen = received })
      }
    } catch (error) {
      this.options.log({ event: 'listen', download: 'failed', error: (error as Error).message.slice(0, 200) })
      this.set({ state: 'failed', bytes, error: (error as Error).message })
      throw error
    }
    this.options.log({ event: 'listen', download: 'done' })
    await this.load()
  }

  /** One npm package: downloaded whole, checked, unpacked into a folder of its own, then put in place. */
  private async fetchPackage(name: string, progress: (bytes: number) => void): Promise<void> {
    const want = PACKAGES[name]!
    let data: Uint8Array | undefined
    let why = ''
    for (const registry of REGISTRIES) {
      const url = `${registry}/${name}/-/${name}-${SHERPA}.tgz`
      try {
        const response = await (this.options.fetch ?? httpFetch)(url)
        if (!response.ok || response.body === null) throw new Error(`HTTP ${response.status}`)
        const chunks: Uint8Array[] = []
        const reader = response.body.getReader()
        let got = 0
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          chunks.push(value)
          got += value.byteLength
          progress(value.byteLength)
        }
        const whole = Buffer.concat(chunks)
        if (whole.byteLength !== want.bytes || createHash('sha512').update(whole).digest('base64') !== want.sha512) {
          progress(-got)
          throw new Error('校验不对')
        }
        data = whole
        break
      } catch (error) {
        why = explain(url, error)
      }
    }
    if (data === undefined) throw new Error(`下载 ${name} 没成：${why}`)
    const staging = join(this.modules, `.${name}.unpack`)
    rmSync(staging, { recursive: true, force: true })
    for (const file of readTar(gunzipSync(data))) {
      // npm packs everything under package/.
      const relative = file.name.replace(/^package\//, '')
      if (relative === file.name || relative.split('/').some(part => part === '..' || part === '')) continue
      const target = join(staging, relative)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, file.data)
    }
    rmSync(join(this.modules, name), { recursive: true, force: true })
    renameSync(staging, join(this.modules, name))
  }

  /** What you said, from 16-bit mono PCM; empty when nothing was understood. */
  async recognize(pcm16: Uint8Array, sampleRate: number): Promise<{ text: string; ms: number }> {
    if (this.voice === undefined || !this.ready) throw new Error('还不能听')
    const view = new DataView(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength)
    const samples = new Float32Array(Math.floor(pcm16.byteLength / 2))
    for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 0x8000
    const heard = await this.voice.recognize(samples, sampleRate)
    return { text: heard.text, ms: heard.ms }
  }

  /** Take it all away again (about 170 MB back). */
  remove(): void {
    if (this.installing !== undefined) throw new Error('正在下载，等它下完')
    this.stop()
    rmSync(this.options.dir, { recursive: true, force: true })
    this.set({ state: nativePackage() === undefined ? 'unsupported' : 'absent', bytes: this.now.bytes })
  }

  stop(): void {
    this.voice?.stop()
    this.voice = undefined
  }
}

