import { useState } from 'react'
import { STARTER_AUTHOR, STARTER_LICENSE, STARTER_SITE, STARTERS, WHALE_STARTER, matchesStarter } from '../core/starter-designs.ts'
import { desktopOffered, herApi, type InstalledDesign, type StateView } from './api.ts'

export function StarterPicker({ state, installed, locked, start, upload, skip }: {
  state: StateView
  installed: InstalledDesign[]
  locked: boolean
  start: (ids: string[]) => void
  upload: () => void
  skip?: () => void
}) {
  const [ids, setIds] = useState<string[]>([])
  const selected = ids.map(id => STARTERS.find(s => s.id === id)!)
  const added = (item: typeof STARTERS[number]) => installed.some(d => d.skinId && d.materials > 0 && d.cid && state.characters.some(c => c.cid === d.cid)
    && matchesStarter(item, d, true))
  const count = selected.reduce((size, item) => size + (added(item) ? 0 : item.size), 0)
  const active = state.starter
  const whale = WHALE_STARTER
  const sizeOf = (n: number) => (n / 1024 / 1024).toFixed(1) + ' MB'
  return (
    <div className="her-starters">
      <h2>选一个喜欢的她</h2>
      <p className="her-muted">可以多选，之后在总览切换。{desktopOffered(state.body)
        ? '桌面程序就绪后会直接显示桌宠。' : '这台设备可以使用对话背景和头像。'}</p>
      <div className="her-starter-grid">
        {STARTERS.map(item => {
          const checked = ids.includes(item.id)
          return (
            <label key={item.id} className={checked ? 'on' : ''}>
              <img alt="" src={'/api/dsh-her/web/starter-cover?id=' + encodeURIComponent(item.id)} referrerPolicy="no-referrer" onError={e => { e.currentTarget.hidden = true }} />
              <span className="her-starter-info">
                <span className="her-starter-title">
                  <b>{item.name}</b>{item.community && <strong>社区版</strong>}
                  <input type="checkbox" aria-label={item.community ? item.name + ' · ' + item.style + '社区版' : item.name}
                    checked={checked} disabled={locked} onChange={() => setIds(checked ? ids.filter(id => id !== item.id) : [...ids, item.id])} />
                </span>
                <small>{item.style} · {added(item) ? '已添加' : sizeOf(item.size)}</small>
              </span>
            </label>
          )
        })}
      </div>
      {selected.length > 1 && <label className="her-row">先使用
        <select className="her-select" disabled={locked} value={ids[0]} onChange={e => setIds([e.target.value, ...ids.filter(id => id !== e.target.value)])}>
          {selected.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
      <div className="her-starter-rights">
        <div className="her-starter-license">
          <b>小鲸 · 经典鲸鱼娘社区版</b>
          <a href={whale.community.licenseUrl} target="_blank" rel="noreferrer">{whale.license} ↗</a>
          <span>{whale.community.terms}</span>
        </div>
        <div className="her-starter-authors">
          {whale.community.credits.map(c => <span key={c.role}>{c.role} <a href={c.source} target="_blank" rel="noreferrer">{c.author} ↗</a></span>)}
        </div>
        <div>原作来源 <a href={whale.community.source} target="_blank" rel="noreferrer">{whale.community.source}</a></div>
        <div>非官方同人作品。保留原动画，新增三幅静态壁纸、三视图、皮肤与像素背景。完整署名和改动见包内 README.md。</div>
      </div>
      <p className="her-faint"><b>听澜、汐音</b> · 作者 {STARTER_AUTHOR} · {STARTER_LICENSE}</p>
      {active && <div className="her-row" role="status">
        <span>正在添加{active.name} · {Math.round(100 * active.done / active.total)}%</span>
        <progress max={active.total} value={active.done} />
        <button className="her-btn small" onClick={() => void herApi.designCancel()}>取消下载</button>
      </div>}
      <div className="her-row">
        <button className="her-btn primary" disabled={locked || !ids.length} onClick={() => start(ids)}>
          {active ? '正在添加…' : count ? `下载并使用（${sizeOf(count)}）` : ids.length ? '直接使用' : '选择后使用'}
        </button>
        <button className="her-btn" disabled={locked} onClick={upload}>导入自己的 ZIP</button>
        <a href={STARTER_SITE + '#designs'} target="_blank" rel="noreferrer">看演示和下载 ZIP ↗</a>
        {skip && <button className="her-btn link" disabled={locked} onClick={skip}>先跳过，以后自己做</button>}
      </div>
    </div>
  )
}
