/**
 * 总览's own pieces (docs/设置页与编排设计.md §22, docs/设计图与整体整理.md
 * §2.2): every page in one place, what it is set to, the simple switches
 * right on it; and a 像素动画 playing in a box, and the opening clip as a
 * page plays it, which the 设计图's 开机 and 对话背景 rows show.
 */

import { useEffect, useRef, useState } from 'react'
import { herApi, type SkinsView } from './api.ts'
import { Icon } from './icons.tsx'
import { inkOf, PixelFrame } from './pixel/host.ts'
import type { PixelLook } from '../core/pixel.ts'

/** A 像素动画 playing over and over in a box. */
export function Loop({ id, look, opacity = 1 }: { id: string; look: PixelLook; opacity?: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [problem, setProblem] = useState(false)
  useEffect(() => {
    const frame = new PixelFrame()
    frame.el.style.opacity = String(opacity)
    box.current?.append(frame.el)
    frame.on(event => { if (event.t === 'problem') setProblem(true) })
    setProblem(false)
    let gone = false
    void herApi.pixelsCode(id).then(r => {
      if (!gone && r.ok) frame.play(r.code, look, inkOf(look.color, '--dsw-alias-label-primary'), { mode: 'loop', fade: true })
    })
    return () => {
      gone = true
      frame.destroy()
    }
  }, [id, look.style, look.color, look.size, look.fit, opacity])
  return <div ref={box} className="her-ov-play">{problem && <span className="her-danger">播不了</span>}</div>
}

/** The opening clip as dsh's page plays it: a 像素动画, a skin's clip, or one from the 素材库. */
export function introOf(skins: SkinsView): { pixel?: string; url?: string } {
  const source = skins.intro.source
  if (source.startsWith('pixel:')) return { pixel: source.slice('pixel:'.length) }
  if (source === 'skin') {
    const skin = skins.skins.find(s => s.id === skins.current)
    return skin?.intro === undefined ? {} : { url: `/api/dsh-her/web/skin-file?id=${encodeURIComponent(skin.id)}&f=${encodeURIComponent(skin.intro)}` }
  }
  return { url: `/api/dsh-her/web/library-file?row=intro&name=${encodeURIComponent(source)}` }
}

type Section = 'persona' | 'voice' | 'memory' | 'map' | 'look' | 'stage' | 'library' | 'guide' | 'skin' | 'pixels' | 'designs' | 'workshop' | 'speak' | 'initiative' | 'talk' | 'model' | 'about'

export interface Tile {
  to: Section
  icon: string
  label: string
  value: string
  /** A plain on/off this page has, changed right here. */
  toggle?: { on: boolean; set: (on: boolean) => void; disabled?: boolean }
  /** Made to stand out. */
  feature?: boolean
}

/** Every page, grouped as the menu is, with what it is set to now. */
export function AllSettings({ groups, go, foot }: { groups: Array<{ title: string; tiles: Tile[] }>; go: (to: Section) => void; foot?: string }) {
  return (
    <section className="her-card">
      <h2>全部设置</h2>
      {groups.map(group => (
        <div key={group.title} className="her-ov-group">
          <div className="her-ov-title">{group.title}</div>
          <div className="her-tiles">
            {group.tiles.map(tile => (
              <div key={tile.label} className={`her-tile her-ov-tile${tile.toggle === undefined ? '' : ' has-toggle'}${tile.feature === true ? ' feature' : ''}`}>
                <button className="her-ov-go" onClick={() => go(tile.to)} aria-label={`${tile.label}：${tile.value}`}>
                  <Icon name={tile.icon} />
                  <span className="her-tile-label">{tile.label}</span>
                  <span className="her-tile-value" title={tile.value}>{tile.value}</span>
                </button>
                {tile.toggle !== undefined && (
                  <input type="checkbox" aria-label={`${tile.label}开关`} checked={tile.toggle.on} disabled={tile.toggle.disabled} onChange={e => tile.toggle!.set(e.target.checked)} />
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
      {foot !== undefined && <p className="her-faint">{foot}</p>}
    </section>
  )
}
