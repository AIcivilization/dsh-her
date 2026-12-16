/** The author's prompts and local edits belong to this installation. They are never sent to the model. */
import { useMemo, useRef, useState } from 'react'
import { designPrompts, MAX_PROMPT_CHARS, type DesignPrompt } from '../core/design-prompts.ts'
import { herApi, type InstalledDesign, type StageView, type StateView } from './api.ts'
import { CopyButton } from './MaterialGuide.tsx'
import type { Section } from './settings-nav.ts'

export function PromptText({ text }: { text: string }) {
  return <div className="her-prompt"><pre>{text}</pre><CopyButton text={text} /></div>
}

const titleOf = (item: DesignPrompt) => [item.group, item.title].filter(Boolean).join(' · ')
const materialRows = { avatar: '头像', desktop: '壁纸', pet: '桌宠', intro: '开机动画', sheet: '三视图' }

export function PackPrompts({ pack, text, state, busy, go, save }: {
  pack: InstalledDesign; text: string; state: StateView; busy: boolean; go: (to: Section) => void; save: (text: string) => Promise<boolean>
}) {
  const items = useMemo(() => designPrompts(text), [text])
  const [draft, setDraft] = useState<string>()
  const [selected, setSelected] = useState(0)
  const [library, setLibrary] = useState<StageView['library']>()
  const editor = useRef<HTMLTextAreaElement>(null)
  const active = items[selected]
  const edit = async () => {
    setDraft(text)
    const stage = await herApi.stageGet()
    if (stage.ok) setLibrary(stage.library)
  }
  const insertHeading = (name: string) => {
    if (!name || draft === undefined) return
    setDraft((draft ? draft.trimEnd() + '\n\n' : '') + `## ${name}\n`)
    requestAnimationFrame(() => {
      const area = editor.current
      if (!area) return
      area.focus()
      area.setSelectionRange(area.value.length, area.value.length)
      area.scrollTop = area.scrollHeight
    })
  }
  return (
    <details className="her-more her-pack-prompts">
      <summary>当前设计包提示词 · {pack.name}{items.length > 0 && `（${items.length} 条）`}</summary>
      {draft !== undefined
        ? <>
          <p>可以直接写，也可以选素材在末尾插入「## 素材名」。写在标题下的提示词会显示在设计图的对应格子里。</p>
          {library && <div className="her-row">
            <select className="her-select" aria-label="插入素材标题" disabled={busy} value="" onChange={e => insertHeading(e.target.value)}>
              <option value="">选择素材，插入标题…</option>
              {Object.entries(library).map(([row, files]) => files.length > 0 && (
                <optgroup key={row} label={materialRows[row as keyof typeof materialRows]}>
                  {files.map(file => <option key={file.id} value={file.name} disabled={draft.length + file.name.length + 6 >= MAX_PROMPT_CHARS}>{file.name}</option>)}
                </optgroup>
              ))}
            </select>
          </div>}
          <textarea ref={editor} disabled={busy} className="her-textarea" aria-label="设计包制作提示词" rows={9} value={draft} maxLength={MAX_PROMPT_CHARS}
            placeholder={'## 窗边\n在这里填写这张图或这段视频的提示词'} onChange={e => setDraft(e.target.value)} />
          <div className="her-row">
            <button className="her-btn small primary" disabled={busy || draft === text} onClick={async () => {
              if (await save(draft)) {
                setDraft(undefined)
                setSelected(0)
              }
            }}>保存提示词</button>
            <button className="her-btn small" disabled={busy} onClick={() => setDraft(undefined)}>取消</button>
          </div>
        </>
        : <>
          <div className="her-row">
            {items.length > 0 && <select className="her-select" aria-label="选择提示词" value={active ? selected : -1} onChange={e => setSelected(Number(e.target.value))}>
              {items.map((item, i) => <option key={i} value={i}>{titleOf(item)}</option>)}
              <option value={-1}>查看全部原文</option>
            </select>}
            <button className="her-btn small" disabled={busy} onClick={() => void edit()}>{text ? '编辑提示词' : '补写提示词'}</button>
            <button className="her-btn small" onClick={() => go('guide')}>素材指南模板</button>
          </div>
          {text ? <PromptText text={active?.text ?? text} />
            : <p>这个包还没有制作提示词。可以在这里补写，或点「添加设计包」选择带提示词的原版 zip，只补入提示词。</p>}
        </>}
      {pack.cid === state.cid && <details className="her-more">
        <summary>当前人设提示词 · {state.character.name}</summary>
        <PromptText text={state.character.persona} />
        <button className="her-btn small" onClick={() => go('persona')}>编辑人设</button>
      </details>}
    </details>
  )
}
