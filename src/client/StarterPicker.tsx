import { useState } from 'react'
import { STARTER_AUTHOR, STARTER_LICENSE, STARTER_SITE, STARTERS, sameDesign } from '../core/starter-designs.ts'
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
    && sameDesign(d, { ...item, author: STARTER_AUTHOR }))
  const count = selected.reduce((size, item) => size + (added(item) ? 0 : item.size), 0)
  const active = state.starter
  const sizeOf = (n: number) => (n / 1024 / 1024).toFixed(1) + ' MB'
  return (
    <div className="her-starters">
      <h2>选一个喜欢的她</h2>
      <p className="her-muted">两个都喜欢就一起选，之后可以在总览切换。{desktopOffered(state.body)
        ? '桌面程序就绪后会直接显示桌宠。' : '这台设备可以使用对话背景和头像。'}</p>
      <div className="her-starter-grid">
        {STARTERS.map(item => {
          const checked = ids.includes(item.id)
          return (
            <label key={item.id} className={checked ? 'on' : ''}>
              <img alt="" src={STARTER_SITE + 'designs/' + item.id + '.jpg'} referrerPolicy="no-referrer" onError={e => { e.currentTarget.hidden = true }} />
              <span><input type="checkbox" checked={checked} disabled={locked} onChange={() => setIds(checked ? ids.filter(id => id !== item.id) : [...ids, item.id])} />
                <b>{item.name}</b>{item.style}<small>{added(item) ? '已添加' : sizeOf(item.size)}</small>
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
      <p className="her-faint">作者 {STARTER_AUTHOR} · {STARTER_LICENSE} <a href={STARTER_SITE + '#designs'} target="_blank" rel="noreferrer">看演示和下载 ZIP ↗</a></p>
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
        {skip && <button className="her-btn link" disabled={locked} onClick={skip}>先跳过，以后自己做</button>}
      </div>
    </div>
  )
}
