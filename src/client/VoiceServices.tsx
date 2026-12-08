/**
 * The 声音 page's two lower cards (docs/设置页与编排设计.md §7, §20;
 * docs/声音插件约定.md): 你配的服务 — 阿里云百炼, 小米 MiMo, 讯飞, an
 * OpenAI-style service, a GPT-SoVITS server of your own, each with its key —
 * and 声音插件 — the dsh plugins that give her voices, each shown or not as
 * the person chooses, and, when there are none, a word about one to install.
 * Their voices are chosen above, in the picker. Keys go to the keychain (or
 * a file only you can read) and are never shown again.
 */

import { useEffect, useState } from 'react'
import { herApi, type StateView, type VoicesView } from './api.ts'
import type { Apply } from './parts.tsx'
import type { ProviderConfig, ProviderKind } from '../voice/external.ts'
import { serviceOf } from '../core/voices.ts'

export const KIND: Record<ProviderKind, string> = { xfyun: '讯飞', openai: 'OpenAI 兼容', sovits: 'GPT-SoVITS', mimo: '小米 MiMo', plugin: '声音插件' }
const SECRET: Record<ProviderKind, string[]> = { xfyun: ['apiKey', 'apiSecret'], openai: ['apiKey'], sovits: [], mimo: ['apiKey'], plugin: [] }
const FIELDS: Record<ProviderKind, Array<[keyof ProviderConfig, string, string]>> = {
  xfyun: [['appId', 'APPID', '讯飞控制台里的 APPID']],
  openai: [['baseUrl', '地址', 'https://api.openai.com/v1，或本地的 http://127.0.0.1:8000/v1'], ['model', '合成模型', 'tts-1'], ['asrModel', '识别模型', 'whisper-1']],
  sovits: [['baseUrl', '地址', 'http://127.0.0.1:9880'], ['refAudio', '参考音频（服务器上的路径）', '/path/参考.wav'], ['promptText', '参考音频里说的话', ''], ['promptLang', '参考语言', 'zh']],
  mimo: [],
  plugin: [],
}
/** Where to get each one's key. */
const HELP: Partial<Record<ProviderKind | 'dashscope', { text: string; url: string }>> = {
  dashscope: { text: '在阿里云百炼控制台新建 API Key，复制过来', url: 'https://bailian.console.aliyun.com/?tab=model#/api-key' },
  mimo: { text: '用小米账号登录 MiMo 开放平台，新建一个普通 API Key（不是 Token Plan 的）；语音合成官方标的是限时免费', url: 'https://platform.xiaomimimo.com/console/api-keys' },
  xfyun: { text: '在讯飞开放平台控制台建一个应用，复制 APPID、APIKey、APISecret', url: 'https://console.xfyun.cn/services/tts' },
}
const fieldName = (field: string) => (field === 'apiKey' ? 'API Key' : field === 'apiSecret' ? 'API Secret' : field)

/** One key: typed once, kept, never shown again. */
function KeyField({ view, provider, field, onView }: { view: VoicesView; provider: string; field: string; onView: (view: VoicesView, said?: string) => void }) {
  const [value, setValue] = useState('')
  const name = `${provider}.${field}`
  return (
    <div className="her-row">
      <label className="her-muted" style={{ width: 110 }}>{fieldName(field)}</label>
      <input className="her-input" style={{ flex: 1 }} type="password" autoComplete="off" placeholder={view.keys[name] === true ? '已填（要换就再填一次）' : '还没填'} value={value} onChange={e => setValue(e.target.value)} />
      <button className="her-btn small" disabled={value.trim() === ''} onClick={() => void herApi.voicesSecret(provider, field, value).then(r => { setValue(''); if (r.ok) onView(r, '已存好。') })}>存好</button>
    </div>
  )
}

/** 阿里云百炼's key, here and wherever she says she has none. */
export function DashscopeKey({ view, onView }: { view: VoicesView; onView: (view: VoicesView, said?: string) => void }) {
  if (view.dashscopeFromEnv) return <p className="her-faint">百炼的 key 来自环境变量 DASHSCOPE_API_KEY，在这里改不了。</p>
  return (
    <>
      <KeyField view={view} provider="dashscope" field="apiKey" onView={onView} />
      <p className="her-faint">{HELP.dashscope!.text}：<a href={HELP.dashscope!.url} target="_blank" rel="noreferrer">打开百炼的 API Key 页面</a>。{view.keys['dashscope.apiKey'] ? '已经有了，能用。' : ''}</p>
    </>
  )
}

/** 你配的服务. */
export function VoiceServices({ state, onChange }: { state: StateView; apply: Apply; onChange?: () => void }) {
  const [view, setView] = useState<VoicesView>()
  const [draft, setDraft] = useState<ProviderConfig[]>([])
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string }>()
  const take = (result: Awaited<ReturnType<typeof herApi.voicesGet>>, text?: string) => {
    if (!result.ok) return setNote({ kind: 'error', text: result.message })
    setView(result)
    setDraft(result.providers.map(p => ({ ...p })))
    if (text !== undefined) setNote({ kind: 'ok', text })
    onChange?.()
    window.dispatchEvent(new Event('dsh-her:voices-changed'))
  }
  useEffect(() => { void herApi.voicesGet().then(r => take(r)) }, [])
  if (view === undefined) return <p className="her-muted">正在读…</p>

  const save = async (providers = draft, listen = view.listen) => take(await herApi.voicesSave({ providers, ...(listen === undefined ? {} : { listen }), ...(view.hidden === undefined ? {} : { hidden: view.hidden }) }), '已保存。上面"选一个声音"里多了它的标签。')
  const add = (kind: ProviderKind) => {
    const id = `${kind}${draft.filter(p => p.kind === kind).length + 1}`
    setDraft([...draft, { id, kind, name: KIND[kind] }])
  }
  const listeners = [...draft.filter(p => p.kind === 'xfyun' || p.kind === 'openai'), ...view.plugins.filter(p => p.listens && p.shown).map((p): ProviderConfig => ({ id: p.provider, kind: 'plugin', name: p.name }))]

  return (
    <div>
      <p className="her-muted">要 key 的声音服务在这里填；填好以后，在上面"选一个声音"里点它的标签选音色、试听。她的口型和动作只看声音多长，换哪家都行。key 存进系统钥匙串（Mac）或只有你能读的文件，填完就不再显示。</p>

      <div className="her-card her-voice-provider">
        <b>阿里云百炼 <span className="her-faint">· CosyVoice{serviceOf(state.character.voice.id) === 'cosyvoice' ? ' · 她正在用' : ''}</span></b>
        <DashscopeKey view={view} onView={(r, said) => take({ ok: true, ...r }, said)} />
      </div>

      {draft.map((p, i) => {
        const using = state.character.voice.id.startsWith(`ext:${p.id}:`)
        const saved = view.providers.some(x => x.id === p.id)
        return (
          <div key={p.id} className="her-card her-voice-provider">
            <div className="her-row">
              <b style={{ flex: 1 }}>{p.name} <span className="her-faint">· {KIND[p.kind]}{using ? ' · 她正在用' : ''}{saved ? '' : ' · 还没保存'}</span></b>
              <button className="her-btn small" onClick={() => { const next = draft.filter((_, j) => j !== i); setDraft(next); void save(next, view.listen === p.id ? undefined : view.listen) }}>去掉</button>
            </div>
            <div className="her-row">
              <label className="her-muted" style={{ width: 110 }}>名字</label>
              <input className="her-input" style={{ flex: 1 }} value={p.name} onChange={e => setDraft(draft.map((d, j) => j === i ? { ...d, name: e.target.value } : d))} />
            </div>
            {FIELDS[p.kind].map(([field, label, hint]) => (
              <div key={field} className="her-row">
                <label className="her-muted" style={{ width: 110 }}>{label}</label>
                <input className="her-input" style={{ flex: 1 }} placeholder={hint} value={String(p[field] ?? '')} onChange={e => setDraft(draft.map((d, j) => j === i ? { ...d, [field]: e.target.value } : d))} />
              </div>
            ))}
            {saved
              ? SECRET[p.kind].map(field => <KeyField key={field} view={view} provider={p.id} field={field} onView={(r, said) => take({ ok: true, ...r }, said)} />)
              : SECRET[p.kind].length > 0 && <p className="her-faint">先点下面的"保存"，再填 key。</p>}
            {HELP[p.kind] !== undefined && <p className="her-faint">{HELP[p.kind]!.text}：<a href={HELP[p.kind]!.url} target="_blank" rel="noreferrer">打开</a></p>}
            {p.kind === 'mimo' && <p className="her-faint">小米 MiMo 不能调语速，用正常语速说。</p>}
          </div>
        )
      })}
      <div className="her-row">
        <span className="her-muted">加一个：</span>
        {(['mimo', 'xfyun', 'openai', 'sovits'] as const).map(k => <button key={k} className="her-btn small" onClick={() => add(k)}>{KIND[k]}</button>)}
        <button className="her-btn primary" onClick={() => void save()}>保存</button>
      </div>
      <div className="her-row">
        <span className="her-muted">听你说话用：</span>
        <select className="her-select" style={{ width: 'auto' }} value={view.listen ?? ''} onChange={e => void save(draft, e.target.value === '' ? undefined : e.target.value)}>
          <option value="">本机识别（离线）</option>
          {listeners.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <span className="her-faint">外接的出错时，自动退回本机识别。</span>
      </div>
      {note !== undefined && <p className={note.kind === 'ok' ? 'her-ok' : 'her-danger'}>{note.text}</p>}
    </div>
  )
}

/** Voice plugins we know of, to tell a person about when none is installed (ours first; more as there are good ones). */
const KNOWN_PLUGINS = [
  { npm: 'dsh-voice-engine', provider: 'voice-engine', name: '声音引擎', about: '讯飞、Edge、本机 Ming、小米 MiMo、DeepSeek 等几百个音色，还能克隆你自己的声音。也是我们做的，装不装你说了算。' },
]

/** 声音插件: every plugin that gives her voices, its state, and whether its voices are shown above. */
export function VoicePlugins({ onChange }: { onChange?: () => void }) {
  const [view, setView] = useState<VoicesView>()
  const [error, setError] = useState<string>()
  useEffect(() => { void herApi.voicesGet().then(r => (r.ok ? setView(r) : setError(r.message))) }, [])
  if (view === undefined) return error === undefined ? <p className="her-muted">正在读…</p> : <p className="her-danger">{error}</p>
  const show = async (provider: string, on: boolean) => {
    const hidden = new Set(view.hidden ?? [])
    if (on) hidden.delete(provider)
    else hidden.add(provider)
    const r = await herApi.voicesSave({ providers: view.providers, ...(view.listen === undefined ? {} : { listen: view.listen }), hidden: [...hidden] })
    if (r.ok) {
      setView(r)
      onChange?.()
      window.dispatchEvent(new Event('dsh-her:voices-changed'))
    window.dispatchEvent(new Event('dsh-her:voices-changed'))
    } else setError(r.message)
  }
  const missing = KNOWN_PLUGINS.filter(k => !view.plugins.some(p => p.provider === k.provider))
  return (
    <div>
      {view.plugins.length > 0 && <p className="her-muted">装在 dsh 里、给她提供声音的插件。打开"在这里显示"，它的音色就出现在上面"选一个声音"的标签里。</p>}
      {view.plugins.map(p => (
        <div key={p.provider} className="her-setrow">
          <div>
            <b>{p.name}</b>
            <span>
              {p.status.ready ? `${p.voices.length} 个音色${p.listens ? '，也能听你说话' : ''}` : `现在用不了：${p.status.reason ?? '没说原因'}${p.status.fix === undefined ? '' : `（${p.status.fix}）`}`}
              {p.voices.some(v => v.paid) ? '；有些音色收费，选的时候会标出来' : ''}
              {p.about === undefined ? '' : `。${p.about}`}
            </span>
          </div>
          <label className="her-muted"><input type="checkbox" checked={p.shown} onChange={e => void show(p.provider, e.target.checked)} /> 在这里显示</label>
        </div>
      ))}
      {missing.length > 0 && (
        <div className="her-card her-voice-provider">
          <b>{view.plugins.length === 0 ? '想要更多声音？' : '还可以装'}</b>
          {missing.map(k => (
            <p key={k.npm} className="her-muted"><b>{k.name}</b>（<code>{k.npm}</code>）：{k.about} 在 dsh 的插件页搜 <code>{k.npm}</code> 安装，装好后回到这里就能选它的音色。</p>
          ))}
        </div>
      )}
      <p className="her-faint">别人做的声音插件也能接：照着<a href="https://github.com/AIcivilization/dsh-her/blob/main/docs/声音插件约定.md" target="_blank" rel="noreferrer">声音插件约定</a>登记，就和上面的一样出现在这里。克隆真人的声音要本人同意。</p>
    </div>
  )
}
