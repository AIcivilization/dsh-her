/**
 * The services her API brain can use (docs/脑子和手设计.md, decision 6): pick
 * one instead of typing an address. Two aggregators first (one key, many
 * models), then single services, models on this computer, and "自己填".
 * Each keeps its own key, so switching back and forth asks for nothing again.
 */

/** Where the one key was kept before there was a list (DeepSeek and "自己填" still use it). */
export const API_KEY_NAME_LEGACY = 'zhenren-api-key'

export interface Provider {
  id: string
  name: string
  /** One line under its name. */
  line: string
  /** Its OpenAI-compatible address (up to `/chat/completions`). */
  base: string
  /** Where to get a key; none for models on this computer. */
  keyUrl?: string
  /** Shown first, with this word. */
  recommended?: string
  /** On this computer: no key, and found by asking it. */
  local?: boolean
  /** Models to choose by default, best first (matched against its list); the first one when none match. */
  prefer: RegExp[]
}

/** Quick chat models that use tools, before reasoning ones (they think before the first word). */
const QUICK = [/deepseek.*(v3|v4|chat|flash)(?!.*(r1|reason|think))/i, /qwen.*(plus|turbo|flash)/i, /(kimi|moonshot)/i, /glm.*(flash|air|4)/i]

export const PROVIDERS: Provider[] = [
  { id: 'siliconflow', name: '硅基流动', line: '国内，支付宝充值；DeepSeek、通义、Kimi、GLM 一个 key 都能用，有免费模型', base: 'https://api.siliconflow.cn/v1', keyUrl: 'https://cloud.siliconflow.cn/account/ak', recommended: '推荐 · 国内', prefer: QUICK },
  { id: 'openrouter', name: 'OpenRouter', line: '海外，几百个模型（Claude、GPT、Gemini、DeepSeek……）一个 key 都能用', base: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys', recommended: '推荐 · 海外', prefer: [/deepseek.*(chat|v3|v4)(?!.*(r1|reason))/i, /claude.*haiku/i, /gpt.*mini/i, /gemini.*flash/i] },
  { id: 'deepseek', name: 'DeepSeek 官方', line: 'DeepSeek 自己的服务', base: 'https://api.deepseek.com/v1', keyUrl: 'https://platform.deepseek.com/api_keys', prefer: [/^deepseek-chat$/, ...QUICK] },
  { id: 'bailian', name: '阿里百炼', line: '通义千问，也有 DeepSeek、Kimi、GLM', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', keyUrl: 'https://bailian.console.aliyun.com/?tab=model#/api-key', prefer: [/^qwen-plus$/, /^qwen-turbo$/, ...QUICK] },
  { id: 'moonshot', name: 'Kimi（月之暗面）', line: 'Kimi 自己的服务', base: 'https://api.moonshot.cn/v1', keyUrl: 'https://platform.moonshot.cn/console/api-keys', prefer: [/kimi.*latest/i, /moonshot.*8k/i, ...QUICK] },
  { id: 'zhipu', name: '智谱 GLM', line: 'GLM 自己的服务，有免费的 Flash 模型', base: 'https://open.bigmodel.cn/api/paas/v4', keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys', prefer: [/glm.*flash/i, ...QUICK] },
  { id: 'ollama', name: 'Ollama（本机）', line: '这台电脑上的模型，不要钱、不联网；要先打开 Ollama', base: 'http://127.0.0.1:11434/v1', local: true, prefer: [/qwen/i, /deepseek/i, /llama/i] },
  { id: 'lmstudio', name: 'LM Studio（本机）', line: '这台电脑上的模型；要先在 LM Studio 里开着服务', base: 'http://127.0.0.1:1234/v1', local: true, prefer: [/qwen/i, /deepseek/i, /llama/i] },
]

/** "自己填": any OpenAI-compatible address. */
export const CUSTOM = 'custom'

export function providerOf(id: string | undefined): Provider | undefined {
  return PROVIDERS.find(p => p.id === id)
}

/**
 * Where a service's key is kept. DeepSeek and "自己填" keep the name the
 * only key had before there was a list, so a key kept then is still there.
 */
export function keyNameOf(provider: string | undefined): string {
  return provider === undefined || provider === CUSTOM || provider === 'deepseek' ? API_KEY_NAME_LEGACY : `${API_KEY_NAME_LEGACY}-${provider}`
}

/** An address she may send a key to: https, or this computer. */
export function allowedBase(base: string): boolean {
  return /^https:\/\/[^\s/]+/.test(base) || /^http:\/\/127\.0\.0\.1:\d+(\/|$)/.test(base)
}

/** The models a service offers (`GET /models`), names only, sorted; throws with words for what went wrong. */
export async function listModels(base: string, key: string | undefined, fetcher: typeof fetch = fetch): Promise<string[]> {
  if (!allowedBase(base)) throw new Error('服务地址要以 https:// 开头')
  let res: Response
  try {
    res = await fetcher(`${base.replace(/\/+$/, '')}/models`, { headers: key === undefined || key === '' ? {} : { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) })
  } catch (error) {
    throw new Error(/127\.0\.0\.1/.test(base) ? '连不上这台电脑上的模型服务：先把它打开' : `连不上 ${new URL(base).host}：${(error as Error).message.slice(0, 80)}`)
  }
  if (res.status === 401 || res.status === 403) throw new Error('API key 不对，或者没有权限')
  if (!res.ok) throw new Error(`读不到模型列表（${res.status}）`)
  const body = await res.json().catch(() => undefined) as { data?: Array<{ id?: unknown }> } | undefined
  const names = (body?.data ?? []).map(m => m.id).filter((id): id is string => typeof id === 'string' && id.length <= 200)
  return [...new Set(names)].sort()
}

/** The model to start with: the first preferred one it has, else its first. */
export function pickModel(provider: Provider | undefined, models: string[]): string | undefined {
  for (const pattern of provider?.prefer ?? QUICK) {
    const hit = models.find(m => pattern.test(m))
    if (hit !== undefined) return hit
  }
  return models[0]
}
