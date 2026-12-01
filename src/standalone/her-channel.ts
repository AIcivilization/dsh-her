/**
 * She is a channel of agent-autoloop (docs/大脑与手设计.md §4; docs/实施计划.md
 * step 13): its cards — a question for you to decide, a notice — come to her,
 * she says them, and your answer goes back. The protocol is agent-autoloop's
 * (docs/protocol.md, "通道"): a long poll for the next card, a report that it
 * reached you (with a reference of hers), and an answer carrying that
 * reference.
 *
 * How you answer: type in her talk bar ("2", "第二个", or the option's
 * words), or click it in her tray menu (her window lets clicks through, and in
 * the wallpaper takes none, so the options are not buttons over her head).
 */

export interface Card {
  id: number
  version: number
  ref: string | null
  kind: 'ask' | 'notice'
  state: 'open' | 'decided' | 'done' | 'closed'
  title: string
  text: string
  options: string[]
  recommend: number | null
  choice: number | null
  answer: string | null
  by: string | null
  result: string | null
  link: string | null
  rule?: string | null
}

/** Who answers through her (the channel's `answerers` in rules.json). */
export const ANSWERER = 'owner'

export interface HerChannelDeps {
  /** Where the hub is and her channel's key; undefined while there is none. */
  access: () => Promise<{ url: string; key: string } | undefined>
  /** Say a card to you (a new one, ask or notice). */
  tell: (card: Card) => void
  /** The questions waiting for you changed (for her tray menu). */
  changed: (open: Card[]) => void
  log?: (entry: Record<string, unknown>) => void
  fetch?: typeof fetch
}

const CHINESE_NUMBERS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']

/** Which option a few typed words mean: a number, "第二个", or (a part of) the option's words; undefined when unclear. */
export function optionMeant(text: string, options: readonly string[]): number | undefined {
  const said = text.trim().replace(/[。.!！?？~～\s]+$/g, '').replace(/^(选|就|要|那就|我选|就选)/, '').replace(/(吧|吧。|好了|就行)$/, '').trim()
  if (said === '') return undefined
  const digit = /^(?:第)?\s*([0-9]+)\s*(?:个|项|种)?$/.exec(said)
  if (digit !== null) {
    const n = Number(digit[1])
    return n >= 1 && n <= options.length ? n - 1 : undefined
  }
  const chinese = /^(?:第)?([一二三四五六七八九十])(?:个|项|种)?$/.exec(said)
  if (chinese !== null) {
    const n = CHINESE_NUMBERS.indexOf(chinese[1]!) + 1
    return n >= 1 && n <= options.length ? n - 1 : undefined
  }
  const exact = options.findIndex(o => o.trim() === said)
  if (exact >= 0) return exact
  // The option's words in what you said (or yours in the option), when only one fits.
  const fits = options.map((o, i) => ({ o: o.trim(), i })).filter(({ o }) => o !== '' && (said.includes(o) || (said.length >= 2 && o.includes(said))))
  return fits.length === 1 ? fits[0]!.i : undefined
}

/** How she says a card. */
export function cardWords(card: Card): string {
  const head = card.title.trim()
  const body = card.text.trim()
  const said = body === '' || body === head ? head : `${head}${/[。！？!?.…]$/.test(head) ? '' : '。'}${body}`
  if (card.kind !== 'ask' || card.options.length === 0) return said
  const options = card.options.map((o, i) => `${i + 1}. ${o}${i === card.recommend ? '（我推荐这个）' : ''}`).join('；')
  return `${said}\n你选一个：${options}`
}

export class HerChannel {
  private readonly deps: HerChannelDeps
  private running = false
  private abort: AbortController | undefined
  private readonly open = new Map<number, Card>()

  constructor(deps: HerChannelDeps) {
    this.deps = deps
  }

  private log(entry: Record<string, unknown>): void {
    this.deps.log?.({ channel: 'her', ...entry })
  }

  private async call(path: string, body?: unknown, signal?: AbortSignal): Promise<Response | undefined> {
    const access = await this.deps.access()
    if (access === undefined) return undefined
    return (this.deps.fetch ?? fetch)(`${access.url.replace(/\/+$/, '')}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${access.key}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal === undefined ? {} : { signal }),
    })
  }

  /** The questions waiting for you, oldest first. */
  waiting(): Card[] {
    return [...this.open.values()].sort((a, b) => a.id - b.id)
  }

  /** Take cards until stopped; a hub that is not there yet is tried again in a while. */
  start(): void {
    if (this.running) return
    this.running = true
    void (async () => {
      while (this.running) {
        const abort = new AbortController()
        this.abort = abort
        try {
          const res = await this.call('/v1/cards/next?wait=50', undefined, abort.signal)
          if (res === undefined) {
            await new Promise(r => setTimeout(r, 5000))
            continue
          }
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const { card } = await res.json() as { card: Card | null }
          if (card !== null) await this.handle(card)
        } catch (error) {
          if (!this.running) break
          this.log({ event: 'poll', error: (error as Error).message })
          await new Promise(r => setTimeout(r, 5000))
        }
      }
    })()
  }

  stop(): void {
    this.running = false
    this.abort?.abort()
  }

  private async handle(card: Card): Promise<void> {
    const ref = card.ref ?? `her-${card.id}`
    if (card.ref === null) {
      // A new card: she says it; a question waits for your answer.
      if (card.kind === 'ask' && card.state === 'open') this.open.set(card.id, card)
      this.log({ event: 'card', id: card.id, kind: card.kind })
      this.deps.tell(card)
    } else if (card.state !== 'open') {
      // Answered somewhere else, or settled: no longer waiting here.
      this.open.delete(card.id)
    } else if (this.open.has(card.id)) this.open.set(card.id, card)
    this.deps.changed(this.waiting())
    const res = await this.call(`/v1/cards/${card.id}/delivered`, { version: card.version, ref })
    if (res !== undefined && !res.ok) this.log({ event: 'delivered', id: card.id, status: res.status })
  }

  /** Answer a question: an option's number (from 0), or words of your own. */
  async answer(id: number, choice: number | { text: string }): Promise<string> {
    const card = this.open.get(id)
    if (card === undefined) throw new Error('这个问题已经不用回答了')
    const res = await this.call(`/v1/cards/${id}/answer`, {
      ...(typeof choice === 'number' ? { choice } : { text: choice.text }),
      by: ANSWERER, ref: `her-${id}`,
    })
    if (res === undefined) throw new Error('现在连不上接活的程序')
    if (!res.ok) throw new Error(`没交上去（${res.status}）：${(await res.text()).slice(0, 120)}`)
    this.open.delete(id)
    this.deps.changed(this.waiting())
    this.log({ event: 'answer', id, ...(typeof choice === 'number' ? { choice } : { text: true }) })
    return typeof choice === 'number' ? card.options[choice] ?? '' : choice.text
  }

  /**
   * What you typed, when it answers the question waiting (the newest one she
   * asked): the option it means. Undefined when there is none, or the words do
   * not clearly pick one (then they go to her as conversation).
   */
  meant(text: string): { id: number; choice: number } | undefined {
    const latest = this.waiting().at(-1)
    if (latest === undefined) return undefined
    const choice = optionMeant(text, latest.options)
    return choice === undefined ? undefined : { id: latest.id, choice }
  }
}
