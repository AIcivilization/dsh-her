/**
 * The body's connection to the brain (docs/身体协议.md §2).
 *
 * Where to connect: DSH_HER_URL / DSH_HER_TOKEN when the plugin started this
 * body; otherwise, and whenever those stop working (DSH restarted on another
 * port), the discovery file `<home>/brain.json`, re-read on every attempt.
 * Retries back off from 1 s to 30 s with jitter, but a rewritten brain.json
 * (DSH just started) triggers an attempt at once. A ping every 15 s; no answer
 * for 45 s means the brain is gone.
 *
 * `<home>/body.json` holds this body's pid while it runs, so the plugin does
 * not start a second one while this one is still backing off.
 *
 * Audio: a binary frame comes first, then the message naming its stream; the
 * link pairs them and hands the message over with its audio.
 */

import { mkdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { decodeAudioFrame, encodeAudioFrame, parseMessage, PROTOCOL_VERSION, type BodyMessage, type BrainMessage, type Hello } from '../../src/protocol/index.ts'

export type LinkStatus = 'connecting' | 'connected' | 'waiting' | 'rejected'
type LinkIssue = 'discovery' | 'unreachable' | 'timeout' | 'token' | 'version' | 'disconnected'

export interface LinkOptions {
  home: string
  hello: () => Omit<Hello, 't' | 'v' | 'token'>
  onMessage: (message: BrainMessage, audio?: Uint8Array) => void
  onStatus: (status: LinkStatus, detail?: string) => void
}

interface Endpoint {
  url: string
  token: string
}

const expand = (p: string) => p.replace(/^~(?=$|[\\/])/, homedir())

export class BrainLink {
  private socket: WebSocket | undefined
  private endpoint: Endpoint | undefined
  private readonly startedAt = new Date().toISOString()
  private issue: LinkIssue | undefined
  private attempt = 0
  private retry: NodeJS.Timeout | undefined
  private handshake: NodeJS.Timeout | undefined
  private changed: NodeJS.Timeout | undefined
  private heartbeat: NodeJS.Timeout | undefined
  private lastHeard = 0
  private fromEnv: Endpoint | undefined
  private first = true
  private stopped = false
  private watcher: FSWatcher | undefined
  private readonly pendingAudio = new Map<number, Uint8Array>()
  private nextStream = 1
  private readonly options: LinkOptions

  constructor(options: LinkOptions) {
    this.options = options
    const url = process.env.DSH_HER_URL
    const token = process.env.DSH_HER_TOKEN
    if (url && token) this.fromEnv = { url, token }
  }

  start(): void {
    this.stopped = false
    const dir = expand(this.options.home)
    try {
      mkdirSync(dir, { recursive: true })
      this.watcher = watch(dir, (_event, name) => {
        if (name !== 'brain.json' || this.stopped) return
        clearTimeout(this.changed)
        this.changed = setTimeout(() => {
          const current = this.discovery()
          if (!current || (this.endpoint?.url === current.url && this.endpoint.token === current.token)) return
          // A new DSH can be ready before the old connection has closed.
          this.reconnect()
        }, 300)
      })
      this.watcher.on('error', error => console.warn(`cannot watch ${dir}: ${error.message}`))
    } catch (error) {
      console.warn(`cannot watch ${dir}: ${(error as Error).message}`)
    }
    this.connect()
  }

  /** DSH tried to launch a second instance, or published a replacement endpoint. */
  reconnect(): void {
    if (this.stopped) return
    this.resetSocket()
    this.attempt = 0
    this.connect()
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.retry)
    clearTimeout(this.changed)
    this.watcher?.close()
    this.resetSocket()
    try {
      const file = join(expand(this.options.home), 'body.json')
      if ((JSON.parse(readFileSync(file, 'utf8')) as { pid?: number }).pid === process.pid) rmSync(file, { force: true })
    } catch {
      // already gone
    }
  }

  /** A disconnected body cannot report over the socket. Only persist known
   * issue codes, never the endpoint, token or text received from a server. */
  private status(status: LinkStatus, issue?: LinkIssue, detail?: string): void {
    if (status !== 'connecting') this.issue = issue
    const file = join(expand(this.options.home), 'body.json')
    try {
      const record = { pid: process.pid, startedAt: this.startedAt, status, issue: this.issue }
      writeFileSync(`${file}.tmp`, `${JSON.stringify(record)}\n`, { mode: 0o600 })
      renameSync(`${file}.tmp`, file)
    } catch (error) {
      console.warn(`cannot update body.json: ${(error as Error).message}`)
    }
    this.options.onStatus(status, detail)
  }

  private resetSocket(): void {
    clearTimeout(this.handshake)
    clearInterval(this.heartbeat)
    this.pendingAudio.clear()
    const old = this.socket
    this.socket = undefined
    this.endpoint = undefined
    old?.close()
  }

  send(message: BodyMessage): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false
    this.socket.send(JSON.stringify(message))
    return true
  }

  /** Send audio, then the message naming it (built with the stream id it gets). */
  sendWithAudio(payload: Uint8Array, message: (stream: number) => BodyMessage): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false
    const stream = this.nextStream++
    this.socket.send(encodeAudioFrame(stream, payload))
    this.socket.send(JSON.stringify(message(stream)))
    return true
  }

  private discovery(): Endpoint | undefined {
    try {
      const value = JSON.parse(readFileSync(join(expand(this.options.home), 'brain.json'), 'utf8')) as Partial<Endpoint>
      return typeof value.url === 'string' && typeof value.token === 'string' ? { url: value.url, token: value.token } : undefined
    } catch {
      return undefined
    }
  }

  private connect(): void {
    if (this.stopped || this.socket !== undefined) return
    clearTimeout(this.retry)
    // Resetting the backoff after welcome must never revive an old port.
    const endpoint = (this.first ? this.fromEnv : undefined) ?? this.discovery() ?? this.fromEnv
    this.first = false
    if (endpoint === undefined) {
      this.status('waiting', 'discovery', '找不到 dsh（没有 brain.json）')
      this.scheduleRetry()
      return
    }
    this.status('connecting')
    let socket: WebSocket
    try {
      socket = new WebSocket(endpoint.url)
    } catch {
      this.status('waiting', 'unreachable', '无法连接 dsh')
      this.scheduleRetry()
      return
    }
    this.socket = socket
    this.endpoint = endpoint
    socket.binaryType = 'arraybuffer'
    let welcomed = false
    const fail = (issue: LinkIssue, detail: string) => {
      if (this.socket !== socket) return
      this.resetSocket()
      this.status(issue === 'token' || issue === 'version' ? 'rejected' : 'waiting', issue, detail)
      this.scheduleRetry()
    }
    // Bound both the HTTP upgrade and the wait between hello and welcome.
    this.handshake = setTimeout(() => fail('timeout', '连接 dsh 超时'), 8_000)
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return
      this.lastHeard = Date.now()
      const hello: Hello = { t: 'hello', v: PROTOCOL_VERSION, token: endpoint.token, ...this.options.hello() }
      socket.send(JSON.stringify(hello))
    })
    socket.addEventListener('message', event => {
      if (this.socket !== socket) return
      this.lastHeard = Date.now()
      if (event.data instanceof ArrayBuffer) {
        const frame = decodeAudioFrame(new Uint8Array(event.data))
        if (frame === undefined) return
        this.pendingAudio.set(frame.stream, frame.payload)
        while (this.pendingAudio.size > 8) this.pendingAudio.delete(this.pendingAudio.keys().next().value!)
        return
      }
      if (typeof event.data !== 'string') return
      const message = parseMessage<BrainMessage>(event.data)
      if (message === undefined) return
      if (message.t === 'welcome') {
        clearTimeout(this.handshake)
        welcomed = true
        this.attempt = 0
        this.startHeartbeat(socket, () => fail('timeout', 'dsh 长时间没有回应'))
        this.status('connected')
      } else if (message.t === 'reject') {
        fail(message.reason === 'version' ? 'version' : 'token', message.message)
        return
      }
      if (!welcomed) return
      if (message.t === 'pong') return
      const stream = (message as { stream?: unknown }).stream
      if (typeof stream === 'number') {
        const audio = this.pendingAudio.get(stream)
        this.pendingAudio.delete(stream)
        this.options.onMessage(message, audio)
      } else {
        this.options.onMessage(message)
      }
    })
    const disconnected = () => welcomed ? fail('disconnected', '和 dsh 断开了') : fail('unreachable', '无法连接 dsh')
    socket.addEventListener('close', disconnected)
    socket.addEventListener('error', disconnected)
  }

  private startHeartbeat(socket: WebSocket, timeout: () => void): void {
    clearInterval(this.heartbeat)
    this.heartbeat = setInterval(() => {
      if (Date.now() - this.lastHeard > 45_000) {
        timeout()
        return
      }
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ t: 'ping', at: Date.now() }))
    }, 15_000)
  }

  private scheduleRetry(): void {
    clearTimeout(this.retry)
    const base = Math.min(30_000, 1000 * 2 ** Math.min(this.attempt, 5))
    this.attempt++
    this.retry = setTimeout(() => this.connect(), base * (0.8 + Math.random() * 0.4))
  }
}
