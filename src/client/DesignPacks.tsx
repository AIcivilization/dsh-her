/**
 * 设计包 (docs/设计包格式.md): the one way designs come into the body
 * engine and go out of it. Choose a zip and see what it is first — name,
 * author, licence, what is inside — then choose which parts to put in. What
 * came in is listed with its author and licence. The character of now can
 * go out as one too.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { herApi, type DesignChoice, type DesignPreview, type DesignsList, type InstalledDesign, type StateView } from './api.ts'
import { changingCharacter } from './Characters.tsx'
import { PackPrompts } from './PackPrompts.tsx'
import { StarterPicker } from './StarterPicker.tsx'
import { sameDesign } from '../core/starter-designs.ts'
import { communityAttribution, communityReadme, sourceLink } from '../core/design-credits.ts'
import { CopyButton } from './MaterialGuide.tsx'
import type { Section } from './settings-nav.ts'
import { uploadFile, type UploadProgress } from './upload.ts'
import type { Apply } from './parts.tsx'

const SPEC = 'https://github.com/AIcivilization/dsh-her/blob/main/docs/设计包格式.md'
const LICENSES = ['仅个人使用，不许转发', 'CC BY 4.0', 'CC BY-SA 4.0', 'CC BY-NC 4.0', 'CC BY-NC-SA 4.0', 'MIT']
const ROW_LABEL: Record<string, string> = { avatar: '头像', desktop: '桌面', pet: '宠物', intro: '开机动画', sheet: '三视图' }
const mb = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

function CommunityCredits({ pack, preview = false }: { pack: DesignPreview['manifest']; preview?: boolean }) {
  const c = pack.community
  if (!c) return null
  return <details className="her-credits" open={preview}>
    <summary>社区设计包 · {pack.name} · 署名与来源</summary>
    {!preview && <p>制包署名 · {pack.author} · {pack.version}
      {sourceLink(pack.homepage) && <> · <a href={pack.homepage} target="_blank" rel="noreferrer">主页 ↗</a></>}</p>}
    <div className="her-credits-row">
      <a href={sourceLink(c.licenseUrl)} target="_blank" rel="noreferrer">{pack.license} ↗</a>
      <CopyButton text={communityAttribution({ ...pack, community: c })} label="复制发布署名" primary={false} />
    </div>
    {c.credits.map((credit, index) => <div key={index} className="her-credit">
      <span>{credit.role}</span>
      <div><a href={sourceLink(credit.source)} target="_blank" rel="noreferrer">{credit.author} ↗</a>
        {credit.work && <div>{credit.work}</div>}{credit.license && <small>{credit.license}</small>}</div>
    </div>)}
    <b>修改记录</b>
    <ul>{c.changes.map((change, index) => <li key={index}>{change}</li>)}</ul>
    {c.notice && <details><summary>版权说明与附注</summary><pre>{c.notice}</pre>
      <CopyButton text={communityReadme({ ...pack, community: c })} label="复制完整版权说明" primary={false} />
    </details>}
    <p className="her-faint">署名和来源由制包者提供。再次导出相关内容时会保留这些记录。</p>
  </details>
}

/** Shared by the current pack picker and the material prompts in the design map. */
export function useDesigns(section: Section) {
  const [list, setList] = useState<DesignsList>()
  const [error, setError] = useState<string>()
  const [revision, setRevision] = useState(0)
  const serial = useRef(0)
  const load = useCallback(async (applied = false) => {
    const id = ++serial.current
    const result = await herApi.designsList()
    if (id !== serial.current) return
    setError(result.ok ? undefined : result.message)
    if (result.ok) setList(result)
    if (applied) setRevision(n => n + 1)
  }, [])
  useEffect(() => {
    if (section === 'home' || section === 'designs' || section === 'map') void load()
  }, [section, load])
  const current = list?.installed.find(d => d.key === list.active)
  return { list, current, load, error, revision }
}

export type DesignLibrary = ReturnType<typeof useDesigns>

export function DesignPacks({ state, apply, designs, go, compact = false, skip }: {
  state: StateView; apply: Apply; designs: DesignLibrary; go: (to: Section) => void; compact?: boolean; skip?: () => void
}) {
  const { list, current, load, error } = designs
  const [preview, setPreview] = useState<DesignPreview>()
  const [choice, setChoice] = useState<DesignChoice>({ character: true, switchTo: true, skin: true, wearSkin: false, intro: true, setIntro: true, materials: true, pixels: true, pixelBackground: false })
  const [read, setRead] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<UploadProgress>()
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string }>()
  const file = useRef<HTMLInputElement>(null)

  const refresh = async (record: InstalledDesign, switching: boolean) => {
    if (switching && record.cid && record.cid !== state.cid) {
      changingCharacter(record.cid, record.character ?? record.name)
      return
    }
    await Promise.all([load(true), apply(herApi.state())])
    window.__herFloat?.refresh()
  }
  const usePack = async (selection: InstalledDesign | string[]) => {
    setBusy(true)
    setNote(undefined)
    const result = Array.isArray(selection) ? await herApi.designStart(selection) : await herApi.designUse(selection.key)
    if (result.ok) {
      const pack = result.record
      await refresh(pack, true)
      const linked = pack.cid || pack.skinId || pack.intro || pack.background
      setNote({ kind: 'ok', text: linked ? `已选择「${pack.name}」` : '这个包仅提供素材或像素动画，可以在设计图里选用。' })
    } else {
      if (Array.isArray(selection)) await load()
      setNote({ kind: 'error', text: result.message })
    }
    setBusy(false)
  }
  const remove = async (pack: InstalledDesign) => {
    if (!window.confirm(`从列表删除「${pack.name}」和它的提示词？\n人物、记忆、对话、皮肤和素材都会保留。`)) return
    setBusy(true)
    const result = await herApi.designRemove(pack.key)
    if (result.ok) await load()
    setNote(result.ok ? { kind: 'ok', text: `已从列表删除「${pack.name}」` } : { kind: 'error', text: result.message })
    setBusy(false)
  }
  const savePrompts = async (text: string) => {
    if (!current) return false
    setBusy(true)
    const result = await herApi.designPrompts(current.key, text)
    if (result.ok) await load()
    setNote(result.ok ? { kind: 'ok', text: `已保存「${current.name}」的提示词` } : { kind: 'error', text: result.message })
    setBusy(false)
    return result.ok
  }

  const choose = async (files: FileList | null) => {
    const zip = [...(files ?? [])].find(f => /\.zip$/i.test(f.name))
    if (zip === undefined) return setNote({ kind: 'error', text: '要选一个 .zip 文件' })
    setNote(undefined)
    setPreview(undefined)
    setRead(false)
    try {
      const answer = await uploadFile(zip, `/api/dsh-her/web/upload?design=1&path=${encodeURIComponent(zip.name)}`, setProgress) as { preview?: DesignPreview }
      if (answer.preview !== undefined) {
        setPreview(answer.preview)
        setChoice({ character: answer.preview.character !== undefined, switchTo: true, skin: answer.preview.skin !== undefined, wearSkin: answer.preview.character === undefined, intro: answer.preview.intro !== undefined, setIntro: true, materials: true, pixels: answer.preview.pixels !== undefined, pixelBackground: answer.preview.background !== undefined })
      }
    } catch (error) {
      setNote({ kind: 'error', text: (error as Error).message })
    }
    setProgress(undefined)
  }
  const install = async () => {
    if (preview === undefined) return
    setBusy(true)
    const result = await herApi.designApply(preview.token, choice)
    if (!result.ok) {
      setBusy(false)
      return setNote({ kind: 'error', text: result.message })
    }
    const r = result.record
    setNote({ kind: 'ok', text: `已添加「${r.name}」。${result.notes.join('；')}` })
    setPreview(undefined)
    await refresh(r, choice.switchTo)
    setBusy(false)
  }
  const toggle = (key: keyof DesignChoice) => (e: { target: { checked: boolean } }) => setChoice(c => ({ ...c, [key]: e.target.checked }))
  const p = preview
  const materialCount = p === undefined ? 0 : Object.values(p.materials).reduce((a, b) => a + b, 0)
  const locked = busy || progress !== undefined || !!state.starter
  const picker = <StarterPicker state={state} installed={list?.installed ?? []} locked={locked} start={ids => void usePack(ids)} upload={() => file.current?.click()} skip={skip} />
  const canInstall = p && (choice.character || choice.skin || choice.intro || choice.pixelBackground || choice.pixels || (!p.character && choice.materials && materialCount > (p.materials.intro ?? 0)))

  return (
    <>
      <section className="her-card her-designs">
        {skip ? (!p && picker) : <>
          <div className="her-card-head">
            <h2>已有设计包{list && <small> · {list.installed.length}</small>}</h2>
            <span className="her-row" style={{ margin: 0 }}>
              {compact ? <button className="her-btn small" onClick={() => go('designs')}>详情与导出</button>
                : <a className="her-btn small" href={SPEC} target="_blank" rel="noreferrer">设计包格式</a>}
              <button className="her-btn small primary" disabled={locked} onClick={() => file.current?.click()}>＋ 添加设计包</button>
            </span>
          </div>
          {!compact && !p && <details className="her-more" open={list?.installed.length === 0 || !!state.starter}><summary>默认设计包 · 听澜、汐音、小鲸（社区版）</summary>{picker}</details>}
        </>}
        <input ref={file} type="file" accept=".zip,application/zip" hidden onChange={e => { void choose(e.target.files); e.target.value = '' }} />
        {error && <p className="her-danger" role="alert">{error} <button className="her-btn small" onClick={() => void load()}>重试</button></p>}
        {!skip && !list && !error && <p className="her-muted">正在读取设计包…</p>}
        {!skip && list && (list.installed.length === 0
          ? <p className="her-muted">还没有设计包。可以添加 ZIP{compact && <>，也可以<button className="her-btn link" onClick={() => go('designs')}>选默认设计包</button></>}。</p>
          : <>
            <p className="her-muted">点选即应用。带人物的设计包会一起切换人物和对话。</p>
            <div className="her-design-list" role="group" aria-label="选择设计包">
              {list.installed.map(pack => {
                const active = pack.key === current?.key
                const missing = pack.cid && !state.characters.some(c => c.cid === pack.cid)
                return <div key={pack.key} className={`her-design-option${active ? ' on' : ''}`}>
                  <button className="her-design-use" disabled={locked || !!missing} aria-pressed={active} onClick={() => void usePack(pack)}
                    title={missing ? '人物已移走' : `${active ? '重新应用' : '应用'}「${pack.name}」 · ${new Date(pack.at).toLocaleString()}`}>
                    <b>{pack.name}</b>
                    <small>{pack.community && '社区 · '}{missing ? '人物已移走' : active ? '✓ 正在使用' : pack.character ?? (pack.skinId ? '皮肤' : pack.intro ? '开机动画' : pack.background ? '像素背景' : '素材')} · {pack.version} · {pack.materials} 个素材</small>
                  </button>
                  <button className="her-btn small" disabled={locked} aria-label={`删除设计包「${pack.name}」`} onClick={() => void remove(pack)}>删除</button>
                </div>
              })}
            </div>
            {current
              ? <PackPrompts key={current.key} pack={current} text={list.prompts} state={state} busy={locked} go={go} save={savePrompts} />
              : <p className="her-faint">当前人物没有选用列表中的设计包。</p>}
          </>)}
        {progress !== undefined && <p className="her-muted">正在读 {progress.file}（{Math.round(progress.done / Math.max(progress.total, 1) * 100)}%）</p>}
        {p !== undefined && (
          <div className="her-design">
            <div className="her-design-head">
              {p.cover !== undefined && <img className="her-design-cover" src={p.cover} alt="" />}
              <div>
                <h3>{p.manifest.name} <small>{p.manifest.version}</small></h3>
                <p className="her-muted">作者：{p.manifest.author}{p.manifest.homepage !== undefined && <> · <a href={p.manifest.homepage} target="_blank" rel="noreferrer">主页</a></>} · {mb(p.bytes)}</p>
                {p.manifest.description !== undefined && <p>{p.manifest.description}</p>}
                <p className="her-design-license"><b>许可</b>{p.manifest.license}</p>
              </div>
            </div>
            <CommunityCredits pack={p.manifest} preview />
            {p.newer !== undefined && <p className="her-warn">这个设计包是给 dsh-her {p.newer} 以上做的，你装的是 {state.version}：有的地方可能用不上，最好先更新。</p>}
            {p.prompts && <div className="her-row">
              <span className="her-muted">包含制作提示词，可随包保存。</span>
              {current && sameDesign(current, p.manifest) && (!p.manifest.community
                || (current.license === p.manifest.license && JSON.stringify(current.community) === JSON.stringify(p.manifest.community))) && (
                <button className="her-btn small" disabled={busy} onClick={async () => {
                  if (list?.prompts && !window.confirm('用原包里的提示词替换当前包已保存的提示词？')) return
                  if (await savePrompts(p.prompts!)) setPreview(undefined)
                }}>只补入当前包的提示词</button>
              )}
            </div>}
            <div className="her-design-parts">
              {p.character !== undefined && (
                <label className="her-setrow"><div><b>人物「{p.character.name}」</b><span>{p.stage === undefined ? '' : `带编排（${p.stage.scenes} 个场景）和 ${materialCount - (p.materials.intro ?? 0)} 个素材。`}装成一个新人物，你现在的人物不变。「{p.character.persona}…」</span></div><input type="checkbox" checked={choice.character} onChange={toggle('character')} /></label>
              )}
              {p.character !== undefined && choice.character && (
                <label className="her-setrow sub"><div><b>装好就换成她</b><span>不换的话，在「人设」顶上的人物卡里点她。</span></div><input type="checkbox" checked={choice.switchTo} onChange={toggle('switchTo')} /></label>
              )}
              {p.character === undefined && materialCount - (p.materials.intro ?? 0) > 0 && (
                <label className="her-setrow"><div><b>素材</b><span>{Object.entries(p.materials).filter(([row, n]) => n > 0 && row !== 'intro').map(([row, n]) => `${ROW_LABEL[row]} ${n} 个`).join('、')}，放进素材库，在编排里用。</span></div><input type="checkbox" checked={choice.materials} onChange={toggle('materials')} /></label>
              )}
              {p.skin !== undefined && (
                <label className="her-setrow"><div><b>皮肤「{p.skin.name}」</b><span>变成一套新皮肤。</span></div><input type="checkbox" checked={choice.skin} onChange={toggle('skin')} /></label>
              )}
              {p.skin !== undefined && choice.skin && (
                <label className="her-setrow sub"><div><b>马上换上这套皮肤</b><span>不换的话，在「皮肤」里点它试。</span></div><input type="checkbox" checked={choice.wearSkin} onChange={toggle('wearSkin')} /></label>
              )}
              {p.pixels !== undefined && (
                <label className="her-setrow"><div><b>像素动画 {p.pixels.length} 个</b><span>{p.pixels.join('、')}：放进「像素动画」。它们是代码，只在隔离的环境里运行，连不了网，读不到你的文件。</span></div><input type="checkbox" checked={choice.pixels === true} onChange={toggle('pixels')} /></label>
              )}
              {p.background !== undefined && (
                <label className="her-setrow"><div><b>dsh 对话背景用「{p.background}」</b><span>在对话后面播这个像素动画（点一下空白处播一遍）。</span></div><input type="checkbox" checked={choice.pixelBackground === true} onChange={toggle('pixelBackground')} /></label>
              )}
              {p.intro !== undefined && (
                <label className="her-setrow"><div><b>开机动画「{p.intro.name}」</b><span>{p.intro.pixel === true ? '一个像素动画，放进「像素动画」。' : '放进素材库。'}</span></div><input type="checkbox" checked={choice.intro} onChange={toggle('intro')} /></label>
              )}
              {p.intro !== undefined && choice.intro && (
                <label className="her-setrow sub"><div><b>设成开机动画</b><span>{p.intro.when === 'every' ? '每次她出场都播' : '每天第一次出场时播'}。</span></div><input type="checkbox" checked={choice.setIntro} onChange={toggle('setIntro')} /></label>
              )}
            </div>
            {(p.problems.length > 0 || p.skipped.length > 0) && (
              <ul className="her-warnlist">
                {p.problems.map(x => <li key={x}>{x}</li>)}
                {p.skipped.length > 0 && <li>不收的文件：{p.skipped.slice(0, 8).join('、')}{p.skipped.length > 8 ? ` 等 ${p.skipped.length} 个` : ''}</li>}
              </ul>
            )}
            <label className="her-check her-design-read"><input type="checkbox" checked={read} onChange={e => setRead(e.target.checked)} />我看过许可（{p.manifest.license}），会按它来用</label>
            <div className="her-row">
              <button className="her-btn" onClick={() => setPreview(undefined)}>不装了</button>
              <button className="her-btn primary" disabled={!read || !canInstall || busy} onClick={() => void install()}>{busy ? '正在装…' : '装进来'}</button>
            </div>
          </div>
        )}
        {note !== undefined && <p role="status" className={note.kind === 'ok' ? 'her-ok' : 'her-danger'}>{note.text}</p>}
      </section>

      {!compact && list !== undefined && list.installed.length > 0 && (
        <section className="her-card">
          <h2>作者和许可</h2>
          <p className="her-muted">别人的设计，用的时候请按它的许可注明出处。</p>
          {list.installed.filter(d => d.community).map(d => <CommunityCredits key={d.key} pack={d} />)}
          {list.installed.some(d => !d.community) && <div className="her-license-table"><table className="her-table">
            <thead><tr><th>名字</th><th>作者</th><th>许可</th><th>装了什么</th></tr></thead>
            <tbody>{list.installed.filter(d => !d.community).map(d => (
              <tr key={d.key}>
                <td>{d.homepage === undefined ? d.name : <a href={d.homepage} target="_blank" rel="noreferrer">{d.name}</a>} <span className="her-faint">{d.version}</span></td>
                <td>{d.author}</td>
                <td>{d.license}</td>
                <td>{[d.character === undefined ? '' : `人物「${d.character}」`, d.skinId === undefined ? '' : '皮肤', d.materials > 0 ? `${d.materials} 个素材` : ''].filter(Boolean).join('、') || '—'}<br /><span className="her-faint">{new Date(d.at).toLocaleDateString()}</span></td>
              </tr>
            ))}</tbody>
          </table></div>}
        </section>
      )}

      {!compact && list !== undefined && <ExportCard key={state.cid + '/' + list.active} list={list} />}
    </>
  )
}

/** The character of now as a 设计包: choose the parts, say who made it and under what licence. */
function ExportCard({ list }: { list: DesignsList }) {
  const e = list.exportable
  const [parts, setParts] = useState<Record<string, boolean>>({ character: true, stage: true, sheet: true, skin: false, intro: false })
  const [form, setForm] = useState({ name: e.character, id: '', author: '', version: '1.0.0', license: LICENSES[0]!, description: '' })
  const [credit, setCredit] = useState({ enabled: false, sourceAuthor: '', sourceUrl: '', sourceRole: '', changes: '', homepage: '' })
  useEffect(() => setForm(f => ({ ...f, name: e.character })), [e.character])
  const available: Array<{ key: string; label: string; text: string; ok: boolean }> = [
    { key: 'character', label: `人设：${e.character}`, text: '名字、人设、称呼、声音。不带模型、记忆和对话。', ok: true },
    { key: 'stage', label: '编排和它用到的素材', text: e.stage === undefined ? '这个人物还没有编排。' : `${e.stage.scenes} 个场景、${e.stage.materials} 个素材。${e.stage.skipped.length > 0 ? `带不走的：${e.stage.skipped.slice(0, 3).join('、')}${e.stage.skipped.length > 3 ? '…' : ''}` : ''}`, ok: e.stage !== undefined },
    { key: 'sheet', label: '三视图', text: e.sheet === undefined ? '素材库里还没有她的三视图。' : `「${e.sheet}」`, ok: e.sheet !== undefined },
    { key: 'skin', label: '现在的皮肤', text: e.skin === undefined ? '现在用的不是你自己的皮肤。' : `「${e.skin}」`, ok: e.skin !== undefined },
    { key: 'intro', label: '开机动画', text: e.intro === undefined ? '开机动画不是素材库里的。' : `「${e.intro}」`, ok: e.intro !== undefined },
    { key: 'background', label: '自定义像素背景', text: e.background ? `「${e.background}」` : '没有启用自定义像素背景。', ok: !!e.background },
    { key: 'prompts', label: '当前设计包提示词', text: list.prompts ? '包含全部已保存的制作提示词，请先确认有权分享。' : '当前没有已保存的制作提示词。', ok: !!list.prompts },
  ]
  const chosen = available.filter(a => a.ok && parts[a.key]).map(a => a.key)
  const selected = e.sources?.filter(s => s.parts.some(p => chosen.includes(p))) ?? []
  const inherited = selected[0]
  const conflict = selected.some(s => s.license !== inherited?.license || s.licenseUrl !== inherited.licenseUrl)
  const community = !!inherited || credit.enabled
  const license = inherited?.license ?? form.license
  const licenseUrl = inherited?.licenseUrl ?? (license.startsWith('CC ') ? `https://creativecommons.org/licenses/${license.split(' ')[1]!.toLowerCase()}/4.0/` : '')
  const warning = conflict ? '所选社区素材的许可不同，请分开导出。'
    : credit.homepage && !sourceLink(credit.homepage) ? '请填写有效的 HTTPS 主页链接。'
    : !chosen.some(key => key !== 'prompts') ? '请先选择要导出的内容。'
    : community && (!form.author.trim() || !credit.changes.trim()) ? '请填写本次适配者和改动说明。'
    : !inherited && community && (!credit.sourceAuthor.trim() || !sourceLink(credit.sourceUrl) || !credit.sourceRole.trim() || !licenseUrl) ? '请补全原作者、贡献、HTTPS 来源和许可。' : ''
  const canExport = !warning
  const id = (form.id || form.name).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
  const href = `/api/dsh-her/web/design-export?${new URLSearchParams({ parts: chosen.join(','), id: id.length >= 2 ? id : `her-${Date.now().toString(36)}`, name: form.name, author: form.author, version: form.version, license, description: form.description, homepage: credit.homepage,
    ...(community ? { changes: credit.changes } : {}),
    ...(!inherited && community ? { community: '1', sourceAuthor: credit.sourceAuthor, sourceUrl: credit.sourceUrl, sourceRole: credit.sourceRole, licenseUrl } : {}) })}`
  return (
    <section className="her-card">
      <h2>把现在的她导出成设计包</h2>
      <p className="her-muted">选择要随「{e.character}」导出的内容。分享前请确认拥有所选素材和提示词的相应权限。</p>
      {available.map(a => (
        <label key={a.key} className={`her-setrow${a.ok ? '' : ' her-off'}`}>
          <div><b>{a.label}</b><span>{a.text}</span></div>
          <input type="checkbox" disabled={!a.ok} checked={a.ok && parts[a.key] === true} onChange={ev => setParts(x => ({ ...x, [a.key]: ev.target.checked }))} />
        </label>
      ))}
      {inherited
        ? <div className="her-credits"><b>沿用社区授权</b><p>{selected.map(s => s.name).join('、')} · <a href={sourceLink(inherited.licenseUrl)} target="_blank" rel="noreferrer">{license} ↗</a></p>
          原署名、来源和修改记录会随包导出。只需补充这次的改动。</div>
        : <label className="her-check"><input type="checkbox" checked={credit.enabled} onChange={ev => {
          const enabled = ev.target.checked
          setCredit(c => ({ ...c, enabled }))
          setForm(f => ({ ...f, license: enabled ? 'CC BY-NC-SA 4.0' : LICENSES[0]! }))
        }} />制作社区设计包，注明外部作品和来源</label>}
      <div className="her-design-form">
        {community && !inherited && <>
          <label>原作者<input className="her-input" value={credit.sourceAuthor} maxLength={120} onChange={ev => setCredit(c => ({ ...c, sourceAuthor: ev.target.value }))} /></label>
          <label>贡献或作品<input className="her-input" placeholder="例如角色立绘" value={credit.sourceRole} maxLength={80} onChange={ev => setCredit(c => ({ ...c, sourceRole: ev.target.value }))} /></label>
          <label>原作来源<input className="her-input" placeholder="https://" value={credit.sourceUrl} maxLength={1200} onChange={ev => setCredit(c => ({ ...c, sourceUrl: ev.target.value }))} /></label>
        </>}
        <label>名字<input className="her-input" value={form.name} maxLength={40} onChange={ev => setForm(f => ({ ...f, name: ev.target.value }))} /></label>
        <label>id（英文、数字、-）<input className="her-input" value={form.id} placeholder={id || 'my-her'} maxLength={40} onChange={ev => setForm(f => ({ ...f, id: ev.target.value }))} /></label>
        <label>{community ? '本次适配者' : '作者'}<input className="her-input" value={form.author} maxLength={60} onChange={ev => setForm(f => ({ ...f, author: ev.target.value }))} /></label>
        <label>版本<input className="her-input" value={form.version} maxLength={20} onChange={ev => setForm(f => ({ ...f, version: ev.target.value }))} /></label>
        <label>许可<select className="her-select" disabled={!!inherited} value={license} onChange={ev => setForm(f => ({ ...f, license: ev.target.value }))}>{(inherited ? [license] : community ? LICENSES.filter(s => s.startsWith('CC ')) : LICENSES).map(l => <option key={l} value={l}>{l}</option>)}</select></label>
        <label>本次作品主页（选填）<input className="her-input" placeholder="https://" value={credit.homepage} maxLength={300} onChange={ev => setCredit(c => ({ ...c, homepage: ev.target.value }))} /></label>
        {community && <label className="wide">本次改动<input className="her-input" value={credit.changes} placeholder="例如调整出场顺序，未改动可写原样收录" maxLength={400} onChange={ev => setCredit(c => ({ ...c, changes: ev.target.value }))} /></label>}
        <label className="wide">说明<input className="her-input" value={form.description} maxLength={400} placeholder="一两句话：这是一个什么样的她" onChange={ev => setForm(f => ({ ...f, description: ev.target.value }))} /></label>
      </div>
      <div className="her-row">
        <a className={`her-btn primary${canExport ? '' : ' disabled'}`} aria-disabled={!canExport} href={canExport ? href : undefined} download={`${form.name || 'her'}.zip`}>导出（zip）</a>
        <span className={canExport ? 'her-faint' : 'her-warn'} role="status">{warning || (community ? '请核对原作的许可范围。提示词须单独勾选。' : '可以在 ZIP 中添加封面 cover.png。')}</span>
      </div>
    </section>
  )
}
