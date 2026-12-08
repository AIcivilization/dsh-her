/**
 * 照着做一遍 (docs/设计图与整体整理.md §5.4): what to make for her, in the
 * order that works (the person first, then her small picture, then the
 * rest), each step one cell of the 设计图. A step ticks itself off when its
 * cell has something; "去做" opens that cell, with its sizes and prompt.
 */

import { useCallback, useEffect, useState } from 'react'
import { herApi, type StateView } from './api.ts'
import { toMap } from '../pack/design-map.ts'
import type { Stage } from '../pack/stage.ts'

/** Ask the 设计图 on this page to open a cell. */
export const openMapCell = (row: string, scene: string) => window.dispatchEvent(new CustomEvent('dsh-her:map-open', { detail: { row, scene } }))
/** The 设计图 changed: who shows what of it looks again. */
export const mapChanged = () => window.dispatchEvent(new Event('dsh-her:map-changed'))

interface Step {
  title: string
  about: string
  /** The cell it fills; none for what is not shown (定妆照). */
  cell?: { row: string; scene: string }
  done: (stage: Stage, state: StateView) => boolean
}

const has = (stage: Stage, row: string, scene: string) => (stage.scenes.find(s => s.id === scene)?.cells[row]?.use.length ?? 0) > 0

const STEPS: Step[] = [
  { title: '三视图', about: '先定人：做一张定妆照，再照着它做正面、侧面、背面。以后每张图、每段视频都拿它当参考。', done: (_, state) => state.sheet !== null },
  { title: 'dsh 头像 · 平时', about: 'Q 版小她站在对话框上：一张站姿图，再做一段待机。', cell: { row: 'avatar', scene: 'base' }, done: stage => has(stage, 'avatar', 'base') },
  { title: '桌宠 · 平时', about: '浮在桌面上的她，背景透明。', cell: { row: 'pet', scene: 'base' }, done: stage => has(stage, 'pet', 'base') },
  { title: 'dsh 头像 · 她说话', about: '她说话时那一段，有了它嘴才会动。', cell: { row: 'avatar', scene: 'm-speaking' }, done: stage => has(stage, 'avatar', 'm-speaking') },
  { title: 'dsh 头像 · 听你说', about: '你说话时她在听。', cell: { row: 'avatar', scene: 'm-listening' }, done: stage => has(stage, 'avatar', 'm-listening') },
  { title: 'dsh 头像 · 在想', about: '她想怎么回答的那几秒。', cell: { row: 'avatar', scene: 'm-thinking' }, done: stage => has(stage, 'avatar', 'm-thinking') },
  { title: 'dsh 头像 · 被摸', about: '点她、摸她头时播一遍。', cell: { row: 'avatar', scene: 'm-touched' }, done: stage => has(stage, 'avatar', 'm-touched') },
  { title: 'dsh 头像 · 打招呼', about: '你回到电脑前、她刚出来的时候。', cell: { row: 'avatar', scene: 'm-hello' }, done: stage => has(stage, 'avatar', 'm-hello') },
  { title: '壁纸 · 平时', about: '铺满屏幕的场景；只放一张图也行，她就是一张会呼吸的壁纸。', cell: { row: 'desktop', scene: 'base' }, done: stage => has(stage, 'desktop', 'base') },
  { title: '夜里', about: '头像犯困、桌宠睡着、壁纸换成夜晚，有哪个做哪个。', cell: { row: 'avatar', scene: 'm-night' }, done: stage => has(stage, 'avatar', 'm-night') || has(stage, 'pet', 'm-night') || has(stage, 'desktop', 'm-night') },
  { title: '开机', about: '她出场时播一遍的短片，或者一个像素动画。', cell: { row: 'intro', scene: 'base' }, done: () => false },
]

export function FollowAlong({ state, go }: { state: StateView; go: (section: 'map') => void }) {
  const [stage, setStage] = useState<Stage>()
  const [intro, setIntro] = useState(false)
  const load = useCallback(async () => {
    const [v, s] = await Promise.all([herApi.stageGet(), herApi.skinsGet()])
    if (v.ok && v.stage !== undefined) setStage(toMap(v.stage).stage)
    if (s.ok) setIntro(s.intro.on && (s.intro.source !== 'skin' || s.skinIntro))
  }, [])
  useEffect(() => {
    void load()
    const again = () => void load()
    window.addEventListener('dsh-her:map-changed', again)
    return () => window.removeEventListener('dsh-her:map-changed', again)
  }, [load])
  if (stage === undefined) return null
  const done = (step: Step) => (step.title === '开机' ? intro : step.done(stage, state))
  const left = STEPS.filter(s => !done(s)).length
  const next = STEPS.find(s => !done(s))
  return (
    <section className="her-card">
      <div className="her-card-head">
        <h2>照着做一遍</h2>
        <span className="her-muted">{left === 0 ? '都做好了' : `还有 ${left} 步`}</span>
      </div>
      <p className="her-muted">从头做一个她，照这个顺序最顺：先定人，再做头像和桌宠，其余慢慢补。每一步就是设计图里的一格，点"去做"会打开那一格，里面有尺寸和能直接复制的提示词。我们不替你生成，你用自己常用的工具做好传上来。</p>
      <ol className="her-follow">
        {STEPS.map(step => {
          const ok = done(step)
          return (
            <li key={step.title} className={ok ? 'ok' : step === next ? 'next' : ''}>
              <span className="her-follow-mark">{ok ? '✓' : ''}</span>
              <div><b>{step.title}</b><span>{step.about}</span></div>
              {!ok && (step.cell === undefined
                ? <button className="her-btn small" onClick={() => go('map')}>在上面的「三视图」里传</button>
                : <button className={`her-btn small${step === next ? ' primary' : ''}`} onClick={() => openMapCell(step.cell!.row, step.cell!.scene)}>去做</button>)}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
