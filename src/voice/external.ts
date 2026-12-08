/**
 * Voices from outside (docs/设置页与编排设计.md §7): 讯飞, any service that
 * speaks the OpenAI audio API (many clouds and local servers do), a
 * GPT-SoVITS server of your own, 小米 MiMo, or another dsh plugin that
 * registers one (docs/声音插件约定.md).
 * Each can also listen (讯飞 听写, OpenAI-style transcription). A voice of
 * these is `ext:<provider>:<voice>`; the providers are in
 * `<home>/voices.json`, their keys in Secrets. Her mouth and moves follow
 * only how long the audio is, so any of them works.
 */

import { createHmac } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import WebSocket from 'ws'
import { decodeWav, wavFromPcm16 } from '../core/wav.ts'
import type { Secrets } from './secrets.ts'

export type ProviderKind = 'xfyun' | 'openai' | 'sovits' | 'mimo' | 'plugin'
export const PROVIDER_KINDS: ProviderKind[] = ['xfyun', 'openai', 'sovits', 'mimo', 'plugin']

export interface ProviderConfig {
  id: string
  kind: ProviderKind
  name: string
  /** openai, sovits: where it is (http…); xfyun: not used. */
  baseUrl?: string
  /** xfyun: its APPID (not secret). */
  appId?: string
  /** openai: the speech model (tts-1 …) and the transcription model (whisper-1 …). */
  model?: string
  asrModel?: string
  /** sovits: the reference clip on its server, what is said in it, its language. */
  refAudio?: string
  promptText?: string
  promptLang?: string
}

export interface VoicesConfig {
  providers: ProviderConfig[]
  /** Who listens: a provider id; none: the local recognition. */
  listen?: string
  /** Voice plugins whose voices are not shown (each is shown until the person says not to). */
  hidden?: string[]
}

/** The keys each kind needs, kept in Secrets as `<provider>.<field>`. */
export const SECRET_FIELDS: Record<ProviderKind, string[]> = { xfyun: ['apiKey', 'apiSecret'], openai: ['apiKey'], sovits: [], mimo: ['apiKey'], plugin: [] }

/** One voice a plugin offers (docs/声音插件约定.md): all but id and name may be left out. */
export interface PluginVoiceEntry {
  id: string
  name: string
  gender?: 'female' | 'male' | 'neutral' | 'unknown'
  /** zh, en, ja … */
  lang?: string
  /** Where it comes from (讯飞, Edge, 克隆的 …): the page groups by it. */
  source?: string
  /** A few words a person picks by: 温柔、御姐、少年. */
  tags?: string[]
  /** Each sentence costs money. */
  paid?: boolean
  /** A cloned voice (someone's own). */
  cloned?: boolean
}

/** Whether a plugin can speak now, and if not why and what to do. */
export interface PluginStatus {
  ready: boolean
  reason?: string
  fix?: string
}

/** A voice another plugin gives her, through the `herVoices` service (docs/声音插件约定.md). */
export interface PluginVoice {
  id: string
  name: string
  /** Which version of the agreement it follows (1 now; left out: the first, with id and name only). */
  api?: number
  /** One line about it, for the page. */
  about?: string
  voices?: PluginVoiceEntry[]
  status?(): PluginStatus
  /** `emotion`: what she feels in this sentence (happy, sad, angry, surprised …), for one that can say it so. */
  synthesize(text: string, options: { voice: string; speed: number; emotion?: string }): Promise<{ audio: Uint8Array; format: 'wav' | 'mp3'; durationMs?: number }>
  recognize?(pcm16: Uint8Array, sampleRate: number): Promise<string>
}

/** 小米 MiMo's own voices (MiMo-V2.5-TTS). */
export const MIMO_VOICES: PluginVoiceEntry[] = [
  { id: 'mimo_default', name: 'MiMo 默认', lang: 'zh' },
  { id: '冰糖', name: '冰糖', lang: 'zh' },
  { id: '茉莉', name: '茉莉', lang: 'zh' },
  { id: '苏打', name: '苏打', lang: 'zh' },
  { id: '白桦', name: '白桦', lang: 'zh' },
  { id: 'Mia', name: 'Mia', gender: 'female', lang: 'en' },
  { id: 'Chloe', name: 'Chloe', gender: 'female', lang: 'en' },
  { id: 'Milo', name: 'Milo', gender: 'male', lang: 'en' },
  { id: 'Dean', name: 'Dean', gender: 'male', lang: 'en' },
]
const MIMO_URL = 'https://api.xiaomimimo.com/v1/chat/completions'

/** A plugin's voices, kept to what the page can show (whatever it sent). */
export function cleanPluginVoices(raw: unknown): PluginVoiceEntry[] {
  if (!Array.isArray(raw)) return []
  const out: PluginVoiceEntry[] = []
  for (const v of raw.slice(0, 2000)) {
    const r = v as Record<string, unknown>
    if (typeof r.id !== 'string' || r.id === '' || typeof r.name !== 'string') continue
    const entry: PluginVoiceEntry = { id: r.id.slice(0, 200), name: r.name.slice(0, 80) }
    if (r.gender === 'female' || r.gender === 'male' || r.gender === 'neutral') entry.gender = r.gender
    if (typeof r.lang === 'string' && /^[\w-]{2,12}$/.test(r.lang)) entry.lang = r.lang
    if (typeof r.source === 'string' && r.source.trim() !== '') entry.source = r.source.trim().slice(0, 40)
    if (Array.isArray(r.tags)) entry.tags = r.tags.filter((t): t is string => typeof t === 'string').map(t => t.slice(0, 16)).slice(0, 8)
    if (r.paid === true) entry.paid = true
    if (r.cloned === true) entry.cloned = true
    // The first agreement had no source: "音色 · 来源" in the name.
    if (entry.source === undefined && entry.name.includes(' · ')) {
      const at = entry.name.lastIndexOf(' · ')
      entry.source = entry.name.slice(at + 3)
      entry.name = entry.name.slice(0, at)
    }
    out.push(entry)
  }
  return out
}

export const isExtVoice = (id: string) => id.startsWith('ext:')
/** `ext:<provider>:<voice>` → its parts. */
export function parseExtVoice(id: string): { provider: string; voice: string } | undefined {
  const m = /^ext:([\w-]+):(.*)$/.exec(id)
  return m === null ? undefined : { provider: m[1]!, voice: m[2]! }
}

const cleanUrl = (v: unknown) => (typeof v === 'string' && /^https?:\/\/[^\s]+$/.test(v.trim()) ? v.trim().replace(/\/+$/, '') : undefined)
const cleanText = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : undefined)

export function cleanVoices(raw: unknown): VoicesConfig {
  const v = (typeof raw === 'object' && raw !== null ? raw : {}) as { providers?: unknown; listen?: unknown }
  const providers: ProviderConfig[] = []
  for (const p of Array.isArray(v.providers) ? v.providers : []) {
    const r = p as Record<string, unknown>
    if (typeof r.id !== 'string' || !/^[\w-]{1,30}$/.test(r.id) || !PROVIDER_KINDS.includes(r.kind as ProviderKind) || providers.some(x => x.id === r.id)) continue
    const out: ProviderConfig = { id: r.id, kind: r.kind as ProviderKind, name: cleanText(r.name, 40) ?? r.id }
    const url = cleanUrl(r.baseUrl)
    if (url !== undefined) out.baseUrl = url
    for (const key of ['appId', 'model', 'asrModel', 'refAudio', 'promptText', 'promptLang'] as const) {
      const text = cleanText(r[key], key === 'promptText' || key === 'refAudio' ? 400 : 80)
      if (text !== undefined) out[key] = text
    }
    providers.push(out)
  }
  const listen = typeof v.listen === 'string' && /^[\w-]{1,30}$/.test(v.listen) ? v.listen : undefined
  const hidden = Array.isArray((v as { hidden?: unknown }).hidden) ? ((v as { hidden: unknown[] }).hidden.filter((h): h is string => typeof h === 'string' && /^[\w-]{1,30}$/.test(h))) : []
  return { providers, ...(listen === undefined ? {} : { listen }), ...(hidden.length === 0 ? {} : { hidden }) }
}

/** 讯飞's signed address (its WebSocket APIs): HMAC-SHA256 of host, date and request line with the APISecret. */
export function xfyunUrl(host: string, path: string, apiKey: string, apiSecret: string, date = new Date().toUTCString()): string {
  const origin = `host: ${host}\ndate: ${date}\nGET ${path} HTTP/1.1`
  const signature = createHmac('sha256', apiSecret).update(origin).digest('base64')
  const authorization = Buffer.from(`api_key="${apiKey}", algorithm="hmac-sha256", headers="host date request-line", signature="${signature}"`).toString('base64')
  return `wss://${host}${path}?authorization=${encodeURIComponent(authorization)}&date=${encodeURIComponent(date)}&host=${host}`
}

const wavMs = (wav: Uint8Array) => {
  const { samples, sampleRate } = decodeWav(wav)
  return Math.round(samples.length / sampleRate * 1000)
}

export interface Spoken {
  audio: Uint8Array
  durationMs: number
  format: 'wav' | 'mp3'
}

export class ExternalVoices {
  private readonly file: string
  private readonly secrets: Secrets
  private readonly plugins = new Map<string, PluginVoice>()

  constructor(home: string, secrets: Secrets) {
    this.file = join(home, 'voices.json')
    this.secrets = secrets
  }

  config(): VoicesConfig {
    try {
      return cleanVoices(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch {
      return { providers: [] }
    }
  }

  save(config: VoicesConfig): VoicesConfig {
    const clean = cleanVoices(config)
    writeFileSync(this.file, `${JSON.stringify(clean, null, 2)}\n`)
    return clean
  }

  /** Another plugin's voice (the `herVoices` service); returns how to take it away. */
  register(voice: PluginVoice): () => void {
    if (!/^[\w-]{1,30}$/.test(voice.id)) throw new Error('voice id: letters, digits, - and _ only')
    this.plugins.set(voice.id, voice)
    return () => { if (this.plugins.get(voice.id) === voice) this.plugins.delete(voice.id) }
  }

  /** Every provider: configured ones, then those of plugins (as kind 'plugin'). */
  providers(): ProviderConfig[] {
    return [...this.config().providers.filter(p => p.kind !== 'plugin'), ...[...this.plugins.values()].map(p => ({ id: p.id, kind: 'plugin' as const, name: p.name }))]
  }

  /** Every voice plugin there is now, as the page shows it: what it offers, whether it can speak, whether it is shown. */
  pluginVoices(): Array<{ provider: string; name: string; about?: string; api: number; voices: PluginVoiceEntry[]; status: PluginStatus; shown: boolean; listens: boolean }> {
    const hidden = new Set(this.config().hidden ?? [])
    return [...this.plugins.values()].map(p => {
      let status: PluginStatus = { ready: true }
      let voices: PluginVoiceEntry[] = []
      try {
        voices = cleanPluginVoices(p.voices)
        if (p.status !== undefined) status = p.status()
      } catch (error) {
        status = { ready: false, reason: `这个插件出错了：${(error as Error).message}` }
      }
      return { provider: p.id, name: p.name, ...(p.about === undefined ? {} : { about: String(p.about).slice(0, 200) }), api: p.api ?? 0, voices, status, shown: !hidden.has(p.id), listens: p.recognize !== undefined }
    })
  }

  /** A voice's own name (for "正在用"), when it is one of these. */
  nameOf(voiceId: string): string | undefined {
    const parsed = parseExtVoice(voiceId)
    if (parsed === undefined) return undefined
    const provider = this.providers().find(p => p.id === parsed.provider)
    if (provider === undefined) return undefined
    const own = provider.kind === 'plugin'
      ? this.pluginVoices().find(p => p.provider === provider.id)?.voices.find(v => v.id === parsed.voice)
      : provider.kind === 'mimo' ? MIMO_VOICES.find(v => v.id === parsed.voice) : undefined
    return own === undefined ? `${provider.name}·${parsed.voice || '默认'}` : `${own.name}（${provider.name}）`
  }

  private provider(id: string): ProviderConfig {
    const found = this.providers().find(p => p.id === id)
    if (found === undefined) throw new Error(`没有这个语音服务：${id}`)
    return found
  }

  private async secret(provider: ProviderConfig, field: string): Promise<string> {
    const value = await this.secrets.get(`${provider.id}.${field}`)
    if (value === undefined) throw new Error(`${provider.name} 还没有填 ${field}`)
    return value
  }

  async synthesize(voiceId: string, text: string, speed: number, emotion?: string): Promise<Spoken> {
    const parsed = parseExtVoice(voiceId)
    if (parsed === undefined) throw new Error(`不是外接的声音：${voiceId}`)
    const provider = this.provider(parsed.provider)
    switch (provider.kind) {
      case 'xfyun': return this.xfyunSpeak(provider, parsed.voice, text, speed)
      case 'openai': return this.openaiSpeak(provider, parsed.voice, text, speed)
      case 'sovits': return this.sovitsSpeak(provider, text, speed)
      case 'mimo': return this.mimoSpeak(provider, parsed.voice, text)
      case 'plugin': {
        const plugin = this.plugins.get(provider.id)
        if (plugin === undefined) throw new Error(`${provider.name} 那个插件没在运行`)
        const status = plugin.status?.()
        if (status !== undefined && !status.ready) throw new Error(`${provider.name}：${status.reason ?? '现在用不了'}${status.fix === undefined ? '' : `（${status.fix}）`}`)
        const out = await plugin.synthesize(text, { voice: parsed.voice, speed, ...(emotion === undefined ? {} : { emotion }) })
        return { audio: out.audio, format: out.format, durationMs: out.durationMs ?? (out.format === 'wav' ? wavMs(out.audio) : Math.round(out.audio.byteLength / 6)) }
      }
    }
  }

  /** What you said, by the provider chosen to listen. */
  async recognize(pcm16: Uint8Array, sampleRate: number): Promise<string> {
    const id = this.config().listen
    if (id === undefined) throw new Error('没有选外接的识别')
    const provider = this.provider(id)
    if (provider.kind === 'xfyun') return this.xfyunListen(provider, pcm16, sampleRate)
    if (provider.kind === 'openai') return this.openaiListen(provider, pcm16, sampleRate)
    if (provider.kind === 'plugin') {
      const plugin = this.plugins.get(provider.id)
      if (plugin?.recognize === undefined) throw new Error(`${provider.name} 不会听`)
      return plugin.recognize(pcm16, sampleRate)
    }
    throw new Error(`${provider.name} 不会听`)
  }

  get listening(): string | undefined {
    return this.config().listen
  }

  private async xfyunSpeak(provider: ProviderConfig, voice: string, text: string, speed: number): Promise<Spoken> {
    if (provider.appId === undefined) throw new Error(`${provider.name} 还没有填 APPID`)
    const url = xfyunUrl('tts-api.xfyun.cn', '/v2/tts', await this.secret(provider, 'apiKey'), await this.secret(provider, 'apiSecret'))
    const chunks: Buffer[] = []
    await new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(url)
      const timer = setTimeout(() => { socket.terminate(); reject(new Error('讯飞没有回音（30 秒）')) }, 30_000)
      socket.on('open', () => socket.send(JSON.stringify({
        common: { app_id: provider.appId },
        business: { aue: 'raw', auf: 'audio/L16;rate=16000', vcn: voice || 'xiaoyan', speed: Math.max(0, Math.min(100, Math.round(50 * speed))), volume: 50, pitch: 50, tte: 'UTF8' },
        data: { status: 2, text: Buffer.from(text, 'utf8').toString('base64') },
      })))
      socket.on('message', raw => {
        const reply = JSON.parse(String(raw)) as { code: number; message?: string; data?: { audio?: string; status?: number } }
        if (reply.code !== 0) {
          clearTimeout(timer)
          socket.close()
          reject(new Error(`讯飞：${reply.message ?? reply.code}`))
          return
        }
        if (reply.data?.audio) chunks.push(Buffer.from(reply.data.audio, 'base64'))
        if (reply.data?.status === 2) {
          clearTimeout(timer)
          socket.close()
          resolve()
        }
      })
      socket.on('error', error => { clearTimeout(timer); reject(error) })
    })
    const pcm = new Uint8Array(Buffer.concat(chunks))
    return { audio: wavFromPcm16(pcm, 16000), durationMs: Math.round(pcm.byteLength / 32), format: 'wav' }
  }

  private async xfyunListen(provider: ProviderConfig, pcm16: Uint8Array, sampleRate: number): Promise<string> {
    if (provider.appId === undefined) throw new Error(`${provider.name} 还没有填 APPID`)
    if (sampleRate !== 16000) throw new Error('讯飞听写要 16k 的声音')
    const url = xfyunUrl('iat-api.xfyun.cn', '/v2/iat', await this.secret(provider, 'apiKey'), await this.secret(provider, 'apiSecret'))
    const words: string[] = []
    await new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(url)
      const timer = setTimeout(() => { socket.terminate(); reject(new Error('讯飞听写没有回音')) }, 30_000)
      socket.on('open', () => {
        const FRAME = 1280
        for (let i = 0, n = 0; i < pcm16.byteLength || n === 0; i += FRAME, n++) {
          const audio = Buffer.from(pcm16.subarray(i, i + FRAME)).toString('base64')
          const data = { status: n === 0 ? 0 : 1, format: 'audio/L16;rate=16000', encoding: 'raw', audio }
          socket.send(JSON.stringify(n === 0 ? { common: { app_id: provider.appId }, business: { language: 'zh_cn', domain: 'iat', accent: 'mandarin', vad_eos: 3000 }, data } : { data }))
          if (i + FRAME >= pcm16.byteLength) break
        }
        socket.send(JSON.stringify({ data: { status: 2, format: 'audio/L16;rate=16000', encoding: 'raw', audio: '' } }))
      })
      socket.on('message', raw => {
        const reply = JSON.parse(String(raw)) as { code: number; message?: string; data?: { status?: number; result?: { ws?: Array<{ cw?: Array<{ w?: string }> }> } } }
        if (reply.code !== 0) {
          clearTimeout(timer)
          socket.close()
          reject(new Error(`讯飞听写：${reply.message ?? reply.code}`))
          return
        }
        for (const w of reply.data?.result?.ws ?? []) words.push(w.cw?.[0]?.w ?? '')
        if (reply.data?.status === 2) {
          clearTimeout(timer)
          socket.close()
          resolve()
        }
      })
      socket.on('error', error => { clearTimeout(timer); reject(error) })
    })
    return words.join('').trim()
  }

  /** 小米 MiMo (MiMo-V2.5-TTS): OpenAI-style chat, the words as the assistant's, WAV back; it cannot change speed. */
  private async mimoSpeak(provider: ProviderConfig, voice: string, text: string): Promise<Spoken> {
    const key = await this.secret(provider, 'apiKey')
    const res = await fetch(MIMO_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'api-key': key },
      body: JSON.stringify({ model: 'mimo-v2.5-tts', messages: [{ role: 'assistant', content: text }], audio: { format: 'wav', voice: voice || 'mimo_default' }, stream: false }),
      signal: AbortSignal.timeout(60_000),
    })
    if (res.status === 401 || res.status === 403) throw new Error(`${provider.name} 不认这个 API Key：要小米 MiMo 开放平台的普通 API Key，Token Plan 的不行`)
    if (res.status === 429) throw new Error(`${provider.name} 限流了，等一会儿再试`)
    if (!res.ok) throw new Error(`${provider.name}：HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 120)}`)
    const data = ((await res.json()) as { choices?: Array<{ message?: { audio?: { data?: unknown } } }> }).choices?.[0]?.message?.audio?.data
    if (typeof data !== 'string' || data === '') throw new Error(`${provider.name} 没有返回声音`)
    const audio = new Uint8Array(Buffer.from(data, 'base64'))
    return { audio, durationMs: wavMs(audio), format: 'wav' }
  }

  private async openaiSpeak(provider: ProviderConfig, voice: string, text: string, speed: number): Promise<Spoken> {
    if (provider.baseUrl === undefined) throw new Error(`${provider.name} 还没有填地址`)
    const key = await this.secrets.get(`${provider.id}.apiKey`)
    const res = await fetch(`${provider.baseUrl}/audio/speech`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(key === undefined ? {} : { authorization: `Bearer ${key}` }) },
      body: JSON.stringify({ model: provider.model ?? 'tts-1', input: text, voice: voice || 'alloy', response_format: 'wav', speed }),
      signal: AbortSignal.timeout(60_000),
    })
    if (!res.ok) throw new Error(`${provider.name}：HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 120)}`)
    const audio = new Uint8Array(await res.arrayBuffer())
    return { audio, durationMs: wavMs(audio), format: 'wav' }
  }

  private async openaiListen(provider: ProviderConfig, pcm16: Uint8Array, sampleRate: number): Promise<string> {
    if (provider.baseUrl === undefined) throw new Error(`${provider.name} 还没有填地址`)
    const key = await this.secrets.get(`${provider.id}.apiKey`)
    const form = new FormData()
    form.append('file', new Blob([Buffer.from(wavFromPcm16(pcm16, sampleRate))], { type: 'audio/wav' }), 'speech.wav')
    form.append('model', provider.asrModel ?? 'whisper-1')
    form.append('language', 'zh')
    const res = await fetch(`${provider.baseUrl}/audio/transcriptions`, {
      method: 'POST', body: form, signal: AbortSignal.timeout(60_000),
      ...(key === undefined ? {} : { headers: { authorization: `Bearer ${key}` } }),
    })
    if (!res.ok) throw new Error(`${provider.name}：HTTP ${res.status}`)
    return String(((await res.json()) as { text?: unknown }).text ?? '').trim()
  }

  private async sovitsSpeak(provider: ProviderConfig, text: string, speed: number): Promise<Spoken> {
    if (provider.baseUrl === undefined) throw new Error(`${provider.name} 还没有填地址`)
    const query = new URLSearchParams({ text, text_lang: 'zh', media_type: 'wav', speed_factor: String(speed), streaming_mode: 'false' })
    if (provider.refAudio !== undefined) query.set('ref_audio_path', provider.refAudio)
    if (provider.promptText !== undefined) query.set('prompt_text', provider.promptText)
    query.set('prompt_lang', provider.promptLang ?? 'zh')
    const res = await fetch(`${provider.baseUrl}/tts?${query}`, { signal: AbortSignal.timeout(120_000) })
    if (!res.ok) throw new Error(`${provider.name}：HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 120)}`)
    const audio = new Uint8Array(await res.arrayBuffer())
    return { audio, durationMs: wavMs(audio), format: 'wav' }
  }
}
