/**
 * 真人桌宠's settings window (docs/独立安装包设计.md §6), wide like a system
 * settings window: her column on the left (who she is, the sections), the
 * section on the right. Sections: 总览 (whether she is out, where, what she
 * shows, every other section in a line), 她 (who she is now, the others, 设计包,
 * ready-made pets),
 * 在桌面上 (where and how big, her 编排, the opening clip), 聊天 (her brain,
 * her voice), 日常 (speaking first, quiet hours), 接活 (agent-autoloop,
 * experimental), 关于 (start with the computer, updates, this app).
 *
 * With nobody yet the whole window is the place to drop her 设计包, and a
 * 设计包 looked at takes the whole window until it is put in or not.
 *
 * Everything shown comes from the main process as one view; every control
 * asks for a change and draws the view that comes back. Her design's accent
 * colour is the window's accent.
 */

import type { PetBridge } from '../main/preload-settings.ts'
import type { PetView } from '../main/standalone.ts'
import type { DeskJob } from '../../src/standalone/hands.ts'
import { VOICES } from '../../src/core/voices.ts'

declare global {
  interface Window { pet: PetBridge }
}

type Child = Node | string | false | undefined | null
/** A DOM node: tag, attributes (`on*` are listeners, `class` and the rest are set), children. Text is always text. */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue
    if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value as EventListener)
    else if (key === 'class') node.className = String(value)
    else if (key in node) (node as unknown as Record<string, unknown>)[key] = value
    else node.setAttribute(key, String(value))
  }
  for (const child of children) if (child !== false && child !== undefined && child !== null) node.append(child)
  return node
}

/** Line icons (our own, 24×24, drawn with the text colour). */
const ICONS = {
  home: '<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>',
  her: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>',
  desk: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 10h8"/>',
  voice: '<path d="M4 10v4h4l5 4V6L8 10z"/><path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>',
  days: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  jobs: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>',
  work: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18"/>',
  about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  drop: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 16v4M16.5 18h4"/>',
} as const

function icon(name: keyof typeof ICONS): HTMLElement {
  const span = h('span', { style: 'display:contents' })
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`
  return span
}

const page = document.getElementById('page')!
const isMac = navigator.platform.startsWith('Mac')
if (isMac) document.documentElement.classList.add('mac')
const talkKey = isMac ? '⌃⌥↩' : 'Ctrl+Alt+Enter'
const holdName = isMac ? '右边的 Option' : '右边的 Alt'
let busy = false
let last: PetView | undefined

type Tab = 'home' | 'her' | 'desk' | 'chat' | 'voice' | 'days' | 'work' | 'jobs' | 'about'
const TABS: Array<{ id: Tab; label: string; icon: keyof typeof ICONS; title: string; lead: string }> = [
  { id: 'home', label: '总览', icon: 'home', title: '总览', lead: '她现在在哪、显示什么，常用的开关都在这里；细的设置点进各个分栏' },
  { id: 'her', label: '她', icon: 'her', title: '她', lead: '现在是谁，还有装进来的其他人物和设计包' },
  { id: 'desk', label: '在桌面上', icon: 'desk', title: '在桌面上', lead: '她住在哪、多大，按不按设计包里的编排来' },
  { id: 'chat', label: '聊天', icon: 'chat', title: '聊天', lead: '给她接一个大脑，她就能和你说话' },
  { id: 'voice', label: '声音', icon: 'voice', title: '声音', lead: '她用什么声音说话，能不能听见你' },
  { id: 'days', label: '日常', icon: 'days', title: '日常', lead: '她什么时候主动找你，什么时候安静' },
  { id: 'work', label: '手', icon: 'work', title: '手', lead: '她把你交代的活交给这台电脑上的 Claude Code、OpenCode、dsh、Codex 去干，干完告诉你；拿不准才来问你' },
  { id: 'jobs', label: '任务台', icon: 'jobs', title: '任务台', lead: '交给手的活：等你决定的、在做的、做完的；每一件都能看它干了什么、改了哪些文件' },
  { id: 'about', label: '关于', icon: 'about', title: '关于', lead: '这个程序：开机启动、更新、版本' },
]
let tab: Tab = (() => {
  try {
    const saved = localStorage.getItem('tab')
    return TABS.some(t => t.id === saved) ? saved as Tab : 'home'
  } catch {
    return 'home'
  }
})()
/** With nobody yet, the welcome page is passed once "先进去看看" is clicked (remembered on this computer). */
let entered = (() => {
  try {
    return localStorage.getItem('entered') === '1'
  } catch {
    return false
  }
})()
function enter(): void {
  entered = true
  try {
    localStorage.setItem('entered', '1')
  } catch {
    // only a convenience
  }
  tab = 'home'
  if (last !== undefined) draw(last)
}

function go(next: Tab): void {
  tab = next
  watchDesk()
  try {
    localStorage.setItem('tab', next)
  } catch {
    // only a convenience
  }
  if (last === undefined) return
  draw(last)
  const area = page.querySelector('.content')
  if (area !== null) area.scrollTop = 0
}

/** Ask the main process for a change and draw what comes back; one at a time. */
async function ask(work: () => Promise<PetView>): Promise<void> {
  if (busy) return
  busy = true
  document.body.style.cursor = 'progress'
  try {
    draw(await work())
  } finally {
    busy = false
    document.body.style.cursor = ''
  }
}

const clock = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
const minutesOf = (value: string): number | undefined => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value)
  return match === null ? undefined : Number(match[1]) * 60 + Number(match[2])
}
const megabytes = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
const initial = (name: string): string => [...name.trim()][0] ?? '她'

// ── building blocks ─────────────────────────────────────────────────────────

function row(title: Child, note: Child, ...controls: Child[]): HTMLElement {
  return h('div', { class: 'row' },
    h('div', { class: 'text' }, h('div', { class: 'title' }, title), note === undefined || note === '' ? undefined : h('small', {}, note)),
    controls.length === 0 ? undefined : h('div', { class: 'ctl' }, ...controls))
}

const card = (...rows: Child[]): HTMLElement => h('div', { class: 'card' }, ...rows)
const section = (title: string, ...children: Child[]): Child[] => [h('h3', {}, title), ...children]

const toggle = (checked: boolean, change: (on: boolean) => void, disabled = false): HTMLInputElement =>
  h('input', { type: 'checkbox', class: 'switch', checked, disabled, onchange: (event: Event) => change((event.target as HTMLInputElement).checked) })

/** A few choices side by side, the one in use lit. */
function seg<T>(options: ReadonlyArray<readonly [string, T]>, value: T, pick: (value: T) => void, disabled = false): HTMLElement {
  return h('div', { class: `seg${disabled ? ' off' : ''}` },
    ...options.map(([label, v]) => h('button', { class: v === value ? 'on' : '', onclick: () => { if (v !== value) pick(v) } }, label)))
}

function tile(title: string, note: string, on: boolean, pick: () => void): HTMLElement {
  return h('button', { class: `tile${on ? ' on' : ''}`, onclick: () => { if (!on) pick() } }, h('b', {}, title, h('span', { class: 'dot' })), h('small', {}, note))
}

const button = (label: string, click: () => void, kind = '', disabled = false): HTMLButtonElement =>
  h('button', { class: `btn ${kind}`, disabled, onclick: click }, label)

function avatar(name: string, big = false): HTMLElement {
  return h('div', { class: `avatar${big ? ' big' : ''}` }, initial(name))
}

/** A place to drop a 设计包, and a button for those who would rather choose. */
function dropZone(title: string, note: string): HTMLElement {
  const zone = h('div', { class: 'drop' },
    icon('drop'),
    h('div', { class: 'text' }, h('b', {}, title), h('small', { class: 'note', style: 'margin:2px 0 0' }, note)),
    button('选一个文件…', () => void ask(() => window.pet.pick()), 'main'),
  )
  zone.addEventListener('dragover', event => { event.preventDefault(); zone.classList.add('over') })
  zone.addEventListener('dragleave', () => zone.classList.remove('over'))
  zone.addEventListener('drop', event => {
    event.preventDefault()
    zone.classList.remove('over')
    const file = event.dataTransfer?.files[0]
    if (file !== undefined) void ask(() => window.pet.drop(file))
  })
  return zone
}

/** What went wrong just now, and a copy opened where it will not stay: shown above any section. */
function notices(view: PetView): Child[] {
  return [
    view.app.translocated ? h('div', { class: 'warn' }, `请先退出，把「${view.app.name}」拖进"应用程序"文件夹，再从那里打开。现在这样打开，下次可能找不到她。`) : undefined,
    view.error === undefined ? undefined : h('div', { class: 'warn bad' }, view.error),
  ]
}

// ── a 设计包 looked at ──────────────────────────────────────────────────────

/** Who made it and under what licence come first; nothing is in until "装进来". */
function pendingView(view: PetView): HTMLElement {
  const p = view.pending!
  const m = p.manifest
  const materials = Object.values(p.materials).reduce((n, count) => n + count, 0)
  const inside = [
    p.character === undefined ? undefined : `人物「${p.character.name}」${p.character.lines === undefined ? '' : `，带 ${p.character.lines} 句写好的台词`}`,
    p.stage === undefined ? undefined : `编排：${p.stage.scenes} 个场景`,
    materials === 0 ? undefined : `${materials} 个素材（${megabytes(p.bytes)}）`,
    p.intro === undefined ? undefined : `开机动画「${p.intro.name}」`,
  ].filter((line): line is string => line !== undefined)
  return h('div', { class: 'preview' },
    h('div', { class: 'drag' }),
    h('div', { class: 'pic' }, p.cover === undefined ? h('div', { class: 'avatar big', style: 'width:120px;height:120px;font-size:48px' }, initial(p.character?.name ?? m.name)) : h('img', { src: p.cover, alt: '' })),
    h('div', { class: 'body' },
      h('div', { class: 'inner' },
        ...notices(view),
        h('div', { class: 'head' }, h('h1', {}, m.name), h('p', {}, '设计包 · 装之前先看看里面有什么')),
        ...section('作者和许可', card(
          row('作者', undefined, h('span', {}, m.author)),
          row('许可', '装之前请看清：这是作者允许你怎么用它', h('span', { class: 'licence' }, m.license)),
          row('版本', undefined, h('span', {}, m.version)),
          m.homepage === undefined ? undefined : row('主页', m.homepage),
        )),
        m.description === undefined ? undefined : h('p', { class: 'note' }, m.description),
        ...section('里面有', card(inside.length === 0 ? row('（空的）', undefined) : h('ul', { class: 'plain' }, ...inside.map(line => h('li', {}, line))))),
        p.character === undefined ? h('div', { class: 'warn', style: 'margin-top:14px' }, '这个设计包里没有人物：只会把素材放进来，她不会出现。') : h('p', { class: 'quote' }, `「${p.character.persona}…」`),
        p.skin === undefined ? undefined : h('p', { class: 'note' }, `里面的皮肤「${p.skin.name}」只用它的对话框颜色；整套皮肤是给 dsh 的界面用的。`),
        p.newer === undefined ? undefined : h('div', { class: 'warn', style: 'margin-top:14px' }, `它是给更新的版本（${p.newer}）做的，有些东西这一版可能显示不出来。`),
        p.problems.length === 0 ? undefined : h('div', { class: 'warn', style: 'margin-top:14px' }, '要注意：', h('ul', {}, ...p.problems.map(line => h('li', {}, line)))),
        p.skipped.length === 0 ? undefined : h('p', { class: 'note' }, `没收的文件：${p.skipped.join('、')}`),
        h('p', { class: 'note' }, '装进来是多一个人物，不会覆盖已有的。'),
      ),
      h('div', { class: 'bar' },
        button('不装', () => void ask(() => window.pet.dismiss())),
        button('装进来', () => void ask(() => window.pet.install()), 'main'),
      ),
    ),
  )
}

// ── nobody yet ──────────────────────────────────────────────────────────────

function welcomeView(view: PetView): HTMLElement {
  return h('div', { class: 'welcome' },
    h('div', { class: 'drag' }),
    h('div', { class: 'box' },
      ...notices(view),
      h('div', { class: 'logo' }, icon('spark')),
      h('h1', {}, `欢迎来到${view.app.name}`),
      h('p', { class: 'lead' }, '还没有人物，所以桌面上现在什么都没有。把她的设计包放进来，她就来了。'),
      ...petsSection(view, '选一个开始'),
      ...(view.pets.list.length === 0 ? [] : [h('h3', {}, '或者装你手上的')]),
      dropZone('把她的设计包拖到这里', '和这个程序一起收到的 .her 文件（或 .zip）。装之前会先给你看里面有什么。'),
      h('div', { class: 'later' }, h('span', {}, '手上还没有设计包？设置都能先调好，有了再装。'), button('先进去看看', () => enter())),
      h('div', { class: 'small' }, card(...updateRows(view), row(`${view.app.name} ${view.app.version}`, undefined, button('退出', () => window.pet.quit())))),
    ),
  )
}

// ── ready-made pets (docs/默认宠物设计.md) ──────────────────────────────────

/** The list is read once each time the window opens (the brain keeps it a day); pictures once each. */
let petsAsked = false
const pictures = new Map<string, string | null>()

function petPicture(id: string): Child {
  const got = pictures.get(id)
  if (got === undefined) {
    pictures.set(id, null)
    void window.pet.petPicture(id).then(url => {
      if (url === undefined) return
      pictures.set(id, url)
      if (last !== undefined) draw(last)
    })
  }
  return typeof got === 'string' ? h('img', { src: got, alt: '' }) : undefined
}

/** A row of ready-made pets: download one, or switch to it when it is in already. Nothing when none are offered. */
function petsSection(view: PetView, title: string, note?: string): Child[] {
  if (!petsAsked) {
    petsAsked = true
    void window.pet.loadPets().then(draw)
  }
  const { list, downloading, failed } = view.pets
  if (list.length === 0) return []
  const cards = list.map(p => {
    const loading = downloading?.id === p.id
    const now = p.cid !== undefined && p.cid === view.character?.cid
    const action = p.cid !== undefined
      ? (now ? h('span', { class: 'chip accent' }, '现在就是她') : button('换成她', () => void ask(() => window.pet.use(p.cid!))))
      : loading
        ? h('progress', { max: 100, value: downloading!.total === 0 ? 0 : Math.round(downloading!.done / downloading!.total * 100) })
        : button(`下载（${megabytes(p.size)}）`, () => void ask(() => window.pet.getPet(p.id)), 'main', downloading !== undefined)
    return h('div', { class: 'card pet' },
      h('div', { class: 'pic' }, petPicture(p.id) ?? h('div', { class: 'avatar big' }, initial(p.name))),
      h('div', { class: 'text' },
        h('b', {}, p.name, p.cid === undefined ? undefined : h('span', { class: 'had' }, '已装')),
        p.desc === undefined ? undefined : h('small', {}, p.desc),
        loading ? h('small', {}, `正在下载 ${megabytes(downloading!.done)} / ${megabytes(downloading!.total)}`) : undefined,
        failed?.id === p.id && !loading ? h('small', { class: 'bad' }, `没下载成功：${failed.error}`) : undefined,
        h('div', { class: 'acts' }, action)))
  })
  return [...section(title, h('div', { class: 'pets' }, ...cards)), h('p', { class: 'note' }, note ?? '都是用 dsh 做的设计包。下载完会先给你看作者、许可和里面有什么，再决定装不装。')]
}

// ── the sections ────────────────────────────────────────────────────────────

/** Her hands, in a few words. */
function handsLine(view: PetView): string {
  if (!view.loop.on) return '没开：打开以后她能把活交给 Claude Code、OpenCode、dsh、Codex 去干'
  const on = (['claude', 'opencode', 'dsh', 'codex'] as const).filter(id => view.hands.hands[id]?.on === true && view.hands.found[id])
  return on.length === 0 ? '开着，但还没选交给谁' : `${on.map(id => HAND_LABEL[id]).join('、')}，在${view.hands.places.map(p => `「${p.name}」`).join('、')}`
}

/** Who she talks with, in a few words. */
function brainName(chat: PetView['chat']): string {
  const choice = chat.choice
  const model = 'model' in choice && choice.model !== undefined ? `（${choice.model.replace(/^\["[^"]*","(.*)"\]$/, '$1')}）` : ''
  if (choice.kind === 'none') return '没接：只当桌宠，说设计包里写好的话'
  if (choice.kind === 'claude-code') return `Claude Code${model}`
  if (choice.kind === 'dsh') return `dsh${model}`
  if (choice.kind === 'opencode') return `OpenCode${model}`
  const provider = chat.providers.find(p => p.id === choice.provider)
  return `${provider?.name ?? '自己填的服务'}${model}${provider?.local === true || chat.key ? '' : '，还没填 key'}`
}

/** A summary line that leads to its section. */
function goRow(title: string, note: string, to: Tab, ...controls: Child[]): HTMLElement {
  return row(title, note, ...controls, h('button', { class: 'link', onclick: () => go(to) }, '设置 ›'))
}

/**
 * 总览: who she is and whether she is out; where she is and how big (界面);
 * what she shows (内容: scene, 编排, opening clip); every other section in
 * one line with what it is set to, the simple switches right there.
 */
function homeTab(view: PetView): Child[] {
  if (view.empty) {
    return [
      card(h('div', { class: 'hero' },
        h('div', { class: 'avatar big empty' }, '?'),
        h('div', { style: 'flex:1;min-width:0' }, h('div', { class: 'name' }, '还没有人物'), h('div', { class: 'line' }, '选一套现成的，或者装进朋友发给你的设计包，她就住到你的桌面上了。')),
        button('装设计包', () => go('her')),
      )),
      ...petsSection(view, '选一个开始'),
    ]
  }
  const now = view.characters.find(c => c.active)
  const brain = brainName(view.chat)
  const voiceName = VOICES.find(v => v.id === view.herVoice.id)?.name ?? view.herVoice.id
  const first = view.chat.first
  const scenes = view.scenes
  const u = view.update
  return [
    card(h('div', { class: 'hero' },
      avatar(view.character?.name ?? '她', true),
      h('div', { style: 'flex:1;min-width:0' },
        h('div', { class: 'name' }, view.character?.name ?? ''),
        now?.line === undefined || now.line === '' ? undefined : h('div', { class: 'line' }, now.line),
        view.characters.length > 1 ? h('div', { class: 'chips' }, h('span', { class: 'chip' }, `共 ${view.characters.length} 个人物`)) : undefined),
      h('div', { class: 'ctl' },
        h('small', { style: 'color:var(--soft)' }, view.off ? '关着' : '在桌面上'),
        toggle(!view.off, on => void ask(() => window.pet.set({ off: !on })))),
    )),
    ...section('她在哪', h('div', { class: 'tiles' },
      placeTile('浮在桌面上', '在所有窗口上面，可以拖动、可以碰她', view.places.overlay, on => void ask(() => window.pet.set({ overlay: on }))),
      placeTile('住在壁纸里', '在桌面图标后面，安安静静地待着', view.places.wallpaper, on => void ask(() => window.pet.set({ wallpaper: on }))),
    )),
    h('div', { class: 'card', style: 'margin-top:10px' }, row('大小', undefined, seg([['小', 0.7], ['中', 1], ['大', 1.3], ['特大', 1.6]] as const, ([0.7, 1, 1.3, 1.6] as const).reduce((a, b) => Math.abs(view.petScale - b) < Math.abs(view.petScale - a) ? b : a), v => void ask(() => window.pet.set({ petScale: v }))))),
    ...section('她显示什么', card(
      scenes === undefined ? undefined : row('场景', scenes.auto ? '她会按设计包里排好的自己换；点一个就先去那里' : '待在你选的场景里',
        scenes.list.length <= 4
          ? seg(scenes.list.map(sc => [sc.name, sc.id] as const), scenes.current, id => void ask(() => window.pet.set({ scene: id })))
          : h('select', { class: 'field', onchange: (event: Event) => void ask(() => window.pet.set({ scene: (event.target as HTMLSelectElement).value })) },
            ...scenes.list.map(sc => h('option', { value: sc.id, selected: sc.id === scenes.current }, sc.name)))),
      scenes === undefined ? undefined : row('自动换场景', undefined, toggle(scenes.auto, on => void ask(() => window.pet.set({ sceneAuto: on })))),
      view.stage.has
        ? row('按编排来', '设计包里排好的：什么时候显示什么', toggle(view.stage.playing, on => void ask(() => window.pet.set({ stage: on }))))
        : row('编排', '这个设计包里没有编排'),
      view.introName === undefined ? undefined : row('开机动画', `「${view.introName}」，${view.intro.when === 'every' ? '每次出场' : '每天第一次'}`, toggle(view.intro.on, on => void ask(() => window.pet.set({ introOn: on })))),
    )),
    ...section('她身上用的是什么', card(
      goRow('脸和身体', `设计包「${view.character?.name ?? ''}」`, 'her'),
      goRow('脑子', brain, 'chat'),
      goRow('嘴', `${voiceName}，${view.chat.voice ? '说话出声' : '只出字'}`, 'voice', toggle(view.chat.voice, on => void ask(() => window.pet.set({ voice: on })))),
      goRow('耳朵', view.listen.state === 'ready' ? '能听你说话（在这台电脑上识别，声音不上传）' : '还听不见你：在"声音"里下载听你说话', 'voice'),
      goRow('手', handsLine(view), 'work'),
    )),
    ...section('其他设置', card(
      goRow('日常', `${first === undefined ? '没接大脑，不会主动说话' : first.on ? `会先开口，一天最多 ${first.perDay} 次` : '不主动说话'}；安静时段 ${clock(view.settings.quietFrom)}–${clock(view.settings.quietTo)}`, 'days',
        first === undefined ? undefined : toggle(first.on, on => void ask(() => window.pet.set({ firstOn: on })))),
      goRow('关于', `${view.app.name} ${view.app.version}${u.available === undefined ? '' : `；有新版本 ${u.available.version}`}`, 'about'),
    )),
    ...petsSection(view, '现成的宠物'),
  ]
}

/** Nobody yet: an empty place for her, and where her 设计包 goes. */
function nobodyTab(view: PetView): Child[] {
  return [
    card(h('div', { class: 'hero' },
      h('div', { class: 'avatar big empty' }, '?'),
      h('div', { style: 'flex:1;min-width:0' },
        h('div', { class: 'name' }, '还没有人物'),
        h('div', { class: 'line' }, '这里先空着。装进一个设计包，她就住到你的桌面上了。'),
      ),
    )),
    ...petsSection(view, '选一个开始'),
    ...section('装一个设计包', dropZone('把她的设计包拖到这里', '.her 或 .zip 文件，朋友发的、作品墙上的或你自己做的。装之前会先给你看里面有什么。')),
  ]
}

function herTab(view: PetView): Child[] {
  if (view.empty) return nobodyTab(view)
  const now = view.characters.find(c => c.active)
  const others = view.characters.filter(c => !c.active)
  const design = view.designs.find(d => d.cid === view.character?.cid)
  return [
    card(h('div', { class: 'hero' },
      avatar(view.character?.name ?? '她', true),
      h('div', { style: 'flex:1;min-width:0' },
        h('div', { class: 'name' }, view.character?.name ?? ''),
        now?.line === undefined || now.line === '' ? undefined : h('div', { class: 'line' }, now.line),
        h('div', { class: 'chips' },
          design === undefined ? undefined : h('span', { class: 'chip' }, `设计包「${design.name}」${design.version}`),
          design === undefined ? undefined : h('span', { class: 'chip' }, `作者 ${design.author}`),
          design === undefined ? undefined : h('span', { class: 'chip' }, design.license),
          view.colors === null ? undefined : h('span', { class: 'chip accent' }, '用她的颜色'),
          h('span', { class: 'chip' }, view.chat.choice.kind === 'none' ? '还没接大脑' : '能聊天'),
        )),
      view.chat.choice.kind === 'none' ? button('给她接大脑', () => go('chat'), 'main') : button('和她说话', () => window.pet.talk(), 'main'),
    )),
    ...(others.length === 0 ? [] : section('其他人物', h('div', { class: 'people' }, ...others.map(c => h('div', { class: 'card person' },
      avatar(c.name),
      h('div', { class: 'text' }, h('div', { class: 'title' }, c.name), c.line === '' ? undefined : h('small', {}, c.line),
        h('div', { class: 'acts' },
          h('button', { class: 'link', onclick: () => void ask(() => window.pet.use(c.cid)) }, '换成她'),
          h('button', { class: 'link danger', onclick: () => { if (confirm(`移走「${c.name}」？\n不会删除，她会被放进数据文件夹里的 characters/.removed。`)) void ask(() => window.pet.remove(c.cid)) } }, '移走'))),
    ))))),
    ...petsSection(view, '现成的宠物'),
    ...section('再装一个', dropZone('拖一个设计包进来', '.her 或 .zip；装进来是多一个人物，不会覆盖她')),
    ...(view.designs.length === 0 ? [] : section('装过的设计包', card(...view.designs.map(d => row(`${d.name} ${d.version}`, `作者：${d.author} · 许可：${d.license}${d.homepage === undefined ? '' : ` · ${d.homepage}`}`))))),
  ]
}

function deskTab(view: PetView): Child[] {
  return [
    ...section('住在哪', h('div', { class: 'tiles' },
      placeTile('浮在桌面上', '在所有窗口上面，可以拖动、可以碰她', view.places.overlay, on => void ask(() => window.pet.set({ overlay: on }))),
      placeTile('住在壁纸里', '在桌面图标后面，安安静静地待着', view.places.wallpaper, on => void ask(() => window.pet.set({ wallpaper: on }))),
    )),
    h('p', { class: 'note' }, '两个可以都开，也可以只开一个。'),
    ...section('样子', card(
      row('大小', undefined, seg([['小', 0.7], ['中', 1], ['大', 1.3], ['特大', 1.6]] as const, ([0.7, 1, 1.3, 1.6] as const).reduce((a, b) => Math.abs(view.petScale - b) < Math.abs(view.petScale - a) ? b : a), v => void ask(() => window.pet.set({ petScale: v })))),
      view.stage.has
        ? row('按编排来', '设计包里排好的：什么时候显示什么', toggle(view.stage.playing, on => void ask(() => window.pet.set({ stage: on }))))
        : row('编排', '这个设计包里没有编排，所以桌面上没有她的画面'),
      view.introName === undefined ? undefined : row('开机动画', `「${view.introName}」`,
        seg([['每天第一次', 'daily'], ['每次出场', 'every']] as const, view.intro.when, v => void ask(() => window.pet.set({ introWhen: v })), !view.intro.on),
        toggle(view.intro.on, on => void ask(() => window.pet.set({ introOn: on })))),
    )),
    view.stage.notes.length === 0 ? undefined : h('div', { class: 'warn', style: 'margin-top:14px' }, '编排里有放不出来的：', h('ul', {}, ...view.stage.notes.map(line => h('li', {}, line)))),
  ]
}

/** A place she may be, switched on and off on its own (she may be in both). */
function placeTile(title: string, note: string, on: boolean, change: (on: boolean) => void): HTMLElement {
  return h('div', { class: `tile${on ? ' on' : ''}`, onclick: (event: Event) => { if ((event.target as HTMLElement).tagName !== 'INPUT') change(!on) } },
    h('b', {}, title, h('span', { style: 'margin-left:auto' }, toggle(on, change))), h('small', {}, note))
}

/**
 * Talking with her (src/standalone/pet-chat.ts): which brain, its key, her
 * voice. A key typed here goes straight to where keys are kept (the keychain
 * on a Mac); the field is emptied and never shows it again.
 */
/** The brain whose models were last asked for (reading starts the program or asks the service): asked again only when it changes. */
let modelsAskedFor: string | undefined

/** "试一下" and what came of it. */
function tryRow(chat: PetView['chat']): HTMLElement {
  const tried = chat.tried
  const result = tried === undefined ? '让她用这个脑子说一句话，看看通不通、要几秒'
    : tried.running === true ? '正在问……'
    : tried.ok === true ? h('span', { class: 'ok-text' }, `通了，${((tried.ms ?? 0) / 1000).toFixed(1)} 秒：「${tried.text ?? ''}」`)
    : h('span', { class: 'bad-text' }, `没通：${tried.error ?? '不知道为什么'}`)
  return row('试一下', result, button(tried?.running === true ? '问着呢' : '试一下', () => void ask(() => window.pet.tryBrain()), '', tried?.running === true))
}

/** The model row: a list when it has been read, else a box to type a name in. */
function modelRow(chat: PetView['chat'], note: string, value: string | undefined, save: (model: string | undefined) => void, own?: string): HTMLElement {
  const models = chat.models
  const read = button(models?.loading === true ? '读取中' : '读取列表', () => void ask(() => window.pet.loadBrainModels()), '', models?.loading === true)
  if (models !== undefined && models.list.length > 0) {
    const names = new Map(models.list.map(m => [m.value, m.name]))
    const current = models.current === undefined ? undefined : names.get(models.current) ?? models.current
    const options = [
      ...(own === undefined ? [] : [h('option', { value: '', selected: value === undefined }, current === undefined ? own : `${own}（${current}）`)]),
      ...(value !== undefined && !names.has(value) ? [h('option', { value, selected: true }, value)] : []),
      ...models.list.map(m => h('option', { value: m.value, selected: m.value === value }, m.name)),
    ]
    return row('模型', note, h('select', { class: 'field', style: 'max-width:280px', onchange: (event: Event) => { const v = (event.target as HTMLSelectElement).value; save(v === '' ? undefined : v) } }, ...options), read)
  }
  const box = h('input', { type: 'text', value: value ?? '', placeholder: own === undefined ? '模型名' : own, style: 'width:200px', class: 'field',
    onchange: (event: Event) => { const v = (event.target as HTMLInputElement).value.trim(); save(v === '' ? undefined : v) } })
  return row('模型', models?.error !== undefined ? h('span', { class: 'bad-text' }, models.error) : note, box, read)
}

function chatTab(view: PetView): Child[] {
  const chat = view.chat
  const choice = chat.choice
  const set = (next: typeof choice) => void ask(() => window.pet.set({ brain: next }))
  const brainKey = JSON.stringify([choice.kind, choice.kind === 'api-key' ? choice.provider ?? '' : ''])
  const autoload = (ready: boolean) => {
    if (!ready || chat.models !== undefined || modelsAskedFor === brainKey) return
    modelsAskedFor = brainKey
    // After this drawing (a click that is still being answered would skip it); the list comes in by itself.
    setTimeout(() => void window.pet.loadBrainModels().then(draw, () => undefined), 0)
  }
  const out: Child[] = [
    ...section('她用谁的脑子', h('div', { class: 'tiles' },
      tile('不聊天', '只当桌宠：会动、会被碰、会说设计包里写好的话', choice.kind === 'none', () => set({ kind: 'none' })),
      tile('dsh', chat.found.dsh ? '用这台电脑上的 dsh 和它里面的模型、账号' : '这台电脑上还没找到 dsh', choice.kind === 'dsh', () => set({ kind: 'dsh' })),
      tile('OpenCode', chat.found.opencode ? '用 OpenCode 登录好的模型，也有免费的' : '这台电脑上还没找到 OpenCode', choice.kind === 'opencode', () => set({ kind: 'opencode' })),
      tile('Claude Code', chat.claude ? '用这台电脑上已经登录的 Claude Code' : '这台电脑上还没找到 claude', choice.kind === 'claude-code', () => set({ kind: 'claude-code' })),
      tile('API', '硅基流动、OpenRouter、DeepSeek……选一家，填 key', choice.kind === 'api-key', () => set({ kind: 'api-key', provider: chat.providers[0]?.id ?? 'deepseek' })),
    )),
  ]
  if (choice.kind === 'dsh' || choice.kind === 'opencode') {
    const found = chat.found[choice.kind]
    const name = choice.kind === 'dsh' ? 'dsh' : 'OpenCode'
    autoload(found)
    out.push(...section(name, card(
      row(h('span', { class: `status${found ? ' ok' : ''}` }, found ? '找到了' : '没找到'), found
        ? choice.kind === 'dsh'
          ? '在这里她只陪你聊天。dsh 自己能不能读写文件、跑命令，照你在 dsh 里的权限设置；它来问的一律不同意'
          : '在这里她只陪你聊天：OpenCode 改文件、跑命令、上网这些都关掉了，也不读你自己的 OpenCode 配置'
        : choice.kind === 'dsh' ? '先装好 dsh（DeepSeek Harness），在里面选好模型，再回来' : '先装好 OpenCode 并在终端里登录（opencode auth login），再回来'),
      found ? modelRow(chat, choice.kind === 'dsh' ? '有的模型要先在 dsh 里填好 key 或登录，选了以后点"试一下"' : '名字带 Free 的是免费的', choice.model, m => set({ kind: choice.kind, ...(m === undefined ? {} : { model: m }) }), `${name} 自己的默认`) : undefined,
      found ? tryRow(chat) : undefined,
    )))
  }
  if (choice.kind === 'claude-code') {
    out.push(...section('Claude Code', card(
      row(h('span', { class: `status${chat.claude ? ' ok' : ''}` }, chat.claude ? '找到了' : '没找到'), chat.claude
        ? '它的工具都关掉了，她只能聊天，碰不到你的文件。登录过期时她会告诉你'
        : '先装好 Claude Code 并在终端里登录（运行 claude），再回来'),
      row('模型', undefined, seg([['默认', ''], ['Haiku', 'haiku'], ['Sonnet', 'sonnet'], ['Opus', 'opus']] as const, choice.model ?? '', m => set(m === '' ? { kind: 'claude-code' } : { kind: 'claude-code', model: m }))),
      chat.claude ? tryRow(chat) : undefined,
    )))
  }
  if (choice.kind === 'api-key') {
    const provider = chat.providers.find(p => p.id === choice.provider)
    const custom = provider === undefined
    const pick = (id: string) => set({ kind: 'api-key', provider: id })
    out.push(...section('用哪家', h('div', { class: 'tiles' },
      ...chat.providers.map(p => tile(p.recommended === undefined ? p.name : `${p.name} · ${p.recommended}`, p.line, choice.provider === p.id, () => pick(p.id))),
      tile('自己填', '别的兼容 OpenAI 接口的服务：填地址、模型和 key', custom, () => set({ kind: 'api-key', provider: 'custom' })),
    )))
    const keyRow = () => {
      const key = h('input', { type: 'password', placeholder: chat.key ? '已经存好了（填新的就换掉）' : '粘贴 key', style: 'width:200px', autocomplete: 'off' })
      return row(h('span', { class: `status${chat.key ? ' ok' : ''}` }, chat.key ? 'API key 已存好' : 'API key'),
        h('span', {}, '每家的 key 分开存，存在系统钥匙串里（Windows：只有你能读的文件），只发给这一家。',
          provider?.keyUrl === undefined ? undefined : h('button', { class: 'link', onclick: () => void window.pet.openKeyPage(provider.id) }, ' 去哪拿 key ›')),
        key,
        button('保存', () => { const value = key.value; key.value = ''; if (value.trim() !== '') void ask(async () => { const next = await window.pet.setKey(value); modelsAskedFor = undefined; return next }) }),
        chat.key ? h('button', { class: 'link danger', onclick: () => { if (confirm('删掉存着的这家的 API key？')) void ask(() => window.pet.setKey('')) } }, '删掉') : undefined)
    }
    const local = provider?.local === true
    autoload(local || chat.key || choice.provider === 'openrouter')
    const keep = (m: string | undefined) => set({ kind: 'api-key', ...(choice.provider === undefined ? {} : { provider: choice.provider }), ...(choice.base === undefined ? {} : { base: choice.base }), ...(m === undefined ? {} : { model: m }) })
    out.push(...section(custom ? '自己填' : provider.name, card(
      custom ? row('服务地址', '兼容 OpenAI 接口的都行；不填就是 DeepSeek', h('input', {
        type: 'text', value: choice.base ?? '', placeholder: 'https://api.deepseek.com/v1', style: 'width:240px', class: 'field',
        onchange: (event: Event) => { const v = (event.target as HTMLInputElement).value.trim(); set({ kind: 'api-key', provider: 'custom', ...(v === '' ? {} : { base: v }), ...(choice.model === undefined ? {} : { model: choice.model }) }) },
      })) : undefined,
      local ? row('不用 key', '在这台电脑上跑，说的话不出这台电脑') : keyRow(),
      modelRow(chat, local ? '这台电脑上装了的模型' : '选一个快、会用工具的聊天模型；会先"思考"的模型开口慢', choice.model, keep),
      tryRow(chat),
    )))
  }
  if (choice.kind !== 'none') {
    out.push(...section('她的声音和听你说话', card(row('在"声音"里', '选她的声音、语速，打开听你说话', button('去看看', () => go('voice'))))))
    out.push(h('p', { class: 'note' }, '她每说一句都算在你自己的 dsh、OpenCode、Claude 或 API 账号上（免费模型除外）。各家更建议经常自动用的场合用 API key；个人订阅的额度主要是给人自己用的。'))
  }
  return out
}

let playing: HTMLAudioElement | undefined

/** A voice tried: she says it on the desktop, or this window plays the MP3 that comes back. */
async function tryVoice(id: string): Promise<PetView> {
  const { view, audio } = await window.pet.tryVoice(id)
  if (audio !== undefined) {
    playing?.pause()
    const url = URL.createObjectURL(new Blob([new Uint8Array(audio)], { type: 'audio/mpeg' }))
    const sound = new Audio(url)
    sound.onended = () => URL.revokeObjectURL(url)
    playing = sound
    void sound.play().catch(() => undefined)
  }
  return view
}

/**
 * Her voice: on or off, the tool that speaks (installed by itself the first
 * time), which voice (women's and men's, each can be tried out loud) and how
 * fast. The voice is kept with her.
 */
function voiceTab(view: PetView): Child[] {
  // Voices can be listened to (and chosen) before she has a brain; talking and listening need one.
  if (view.chat.choice.kind === 'none') {
    return [card(row('先给她接一个大脑', '她开口说话、听见你，都要先在"聊天"里选她用谁的脑子；声音可以先挑好', button('去选', () => go('chat'), 'main'))), ...voiceSection(view)]
  }
  const hears = view.listen.state === 'ready'
  return [
    ...voiceSection(view),
    ...section('听你说话', card(
      ...listenRows(view),
      row('和她说话', `按 ${talkKey}，或双击她，打开对话条。${hears ? `打字，或按住麦克风（对话条里也可以按住${holdName}）说话` : '现在只能打字'}`, button('打开对话条', () => window.pet.talk(), 'main')),
    )),
  ]
}

function voiceSection(view: PetView): Child[] {
  const v = view.herVoice
  const on = view.chat.voice
  const tool = v.tool.status === 'ready' ? '微软 Edge 的声音，要联网'
    : v.tool.status === 'installing' ? '正在装出声用的小工具（第一次要几分钟），装好之前她只出字'
      : v.tool.status === 'failed' ? (v.tool.error ?? '出声用的小工具没装成')
        : '第一次要装一个出声用的小工具，装好之前她只出字'
  // Her voice and speed are kept with her: with nobody in yet, they can only be listened to.
  const nobody = view.empty
  const voiceTile = (id: string, name: string, desc: string) => {
    const chosen = !nobody && id === v.id
    return h('div', { class: `tile voice${chosen ? ' on' : ''}${nobody ? ' off' : ''}`, onclick: () => { if (!chosen && !nobody) void ask(() => window.pet.set({ herVoice: id })) } },
      h('b', {}, name, h('span', { class: 'dot' })),
      h('small', {}, desc),
      h('button', { class: 'link play', onclick: (event: Event) => { event.stopPropagation(); void ask(() => tryVoice(id)) } }, '▶ 试听'))
  }
  const edge = VOICES.filter(x => x.service === 'edge')
  return [
    ...section('她的声音', card(
      row(v.tool.status === 'failed' ? h('span', { class: 'bad' }, '她出声') : '她出声', tool,
        v.tool.status === 'failed' || v.tool.status === 'missing' ? button(v.tool.status === 'failed' ? '再试一次' : '现在装', () => void ask(() => window.pet.set({ voice: true }))) : undefined,
        toggle(on, x => void ask(() => window.pet.set({ voice: x })))),
      nobody ? undefined : row('语速', undefined, seg([['慢一点', 0.85], ['正常', 1], ['快一点', 1.15], ['再快些', 1.3]] as const, ([0.85, 1, 1.15, 1.3] as const).reduce((a, b) => Math.abs(v.speed - b) < Math.abs(v.speed - a) ? b : a), x => void ask(() => window.pet.set({ herSpeed: x })))),
    )),
    v.designed === undefined ? undefined : h('p', { class: 'note' }, `她的设计包里选的是「${v.designed}」，这个程序还用不了（要付费服务或本机模型），先用下面选的声音。`),
    h('h3', {}, '女声'),
    h('div', { class: 'tiles' }, ...edge.filter(x => x.male !== true).map(x => voiceTile(x.id, x.name, x.desc))),
    h('h3', {}, '男声'),
    h('div', { class: 'tiles' }, ...edge.filter(x => x.male === true).map(x => voiceTile(x.id, x.name, x.desc))),
    h('p', { class: 'note' }, nobody
      ? '声音和语速跟着人物走：装进一个设计包以后，在这里给她换（设计包里可能已经选好了）。现在可以先试听。'
      : '点一个就换上，从她下一句开始。试听时她在桌面上就由她说一句，不在就从这个窗口放。'),
  ]
}

/**
 * Hearing you (src/standalone/pet-listen.ts): nothing is downloaded until you
 * say so here; then how far it is, and the way to take it away again.
 */
function listenRows(view: PetView): HTMLElement[] {
  const l = view.listen
  const size = megabytes(l.bytes)
  const what = '在这台电脑上把你的话变成字，声音不上传'
  switch (l.state) {
    case 'unsupported':
      return [row('听你说话', '这台电脑的系统还没有识别程序，先打字吧')]
    case 'absent':
      return [row('听你说话', `${what}。第一次要下载识别程序和模型，大约 ${size}`, button(`下载（${size}）`, () => {
        if (confirm(`下载听写用的识别程序和模型？\n大约 ${size}，下载期间可以接着用。之后都在这台电脑上识别，不上传你的声音。`)) void ask(() => window.pet.installListen())
      }, 'main'))]
    case 'downloading': {
      const share = l.total === 0 ? 0 : Math.round((l.done / l.total) * 100)
      return [row('听你说话', h('span', {}, `正在下载 ${megabytes(l.done)} / ${megabytes(l.total)}`, h('progress', { max: 100, value: share, style: 'display:block;width:100%;margin-top:6px;accent-color:var(--accent)' })), undefined)]
    }
    case 'loading':
      return [row('听你说话', '下好了，正在准备…')]
    case 'failed':
      return [row(h('span', { class: 'bad' }, '听你说话：没成'), l.error, button('再试一次', () => void ask(() => window.pet.installListen())))]
    case 'ready':
      return [
        row(h('span', { class: 'status ok' }, '听你说话：能听见了'), `${what}。在对话条里按住麦克风说，松开发出去`,
          h('button', { class: 'link danger', onclick: () => { if (confirm(`删掉听写用的识别程序和模型？\n省下大约 ${size}，以后要用再下载。`)) void ask(() => window.pet.removeListen()) } }, '删掉')),
        row(`任何程序里按住${holdName}说话`, isMac ? '不用先打开对话条。第一次打开时，Mac 会让你在"系统设置 → 隐私与安全性 → 辅助功能"里允许「真人桌宠」' : '不用先打开对话条',
          toggle(view.settings.holdKey === true, on => void ask(() => window.pet.set({ holdKey: on })))),
      ]
  }
}

function daysTab(view: PetView): Child[] {
  const s = view.settings
  const quiet = (key: 'quietFrom' | 'quietTo') => h('input', {
    type: 'time', value: clock(s[key]),
    onchange: (event: Event) => {
      const minutes = minutesOf((event.target as HTMLInputElement).value)
      if (minutes !== undefined) void ask(() => window.pet.set({ [key]: minutes }))
    },
  })
  const first = view.chat.first
  let firstCard: HTMLElement
  if (first === undefined) {
    firstCard = card(row('她会先开口', '要先在"聊天"里给她接一个大脑。没接时，你离开一阵再回来，她会说一句设计包里写好的问候', button('去接大脑', () => go('chat'))))
  } else {
    const said = first.last === undefined ? undefined : `上一次：「${[...first.last.text].slice(0, 40).join('')}」`
    const status = !first.on ? '关着：她只在你找她时说话'
      : first.focus ? '专注中，她不主动说话（托盘菜单里可以取消）'
        : `今天说过 ${first.today} 次${first.why === undefined ? '' : `；现在不说：${first.why}`}`
    firstCard = card(
      row('她会先开口', '你回到电脑前、到了你记着的事、或者陪了你一阵，她会主动说一句', toggle(first.on, on => void ask(() => window.pet.set({ firstOn: on })))),
      row('一天最多', undefined, seg([['1 次', 1], ['3 次', 3], ['5 次', 5], ['8 次', 8]] as const, ([1, 3, 5, 8] as const).reduce((a, b) => Math.abs(first.perDay - b) < Math.abs(first.perDay - a) ? b : a), v => void ask(() => window.pet.set({ firstPerDay: v })), !first.on)),
      row('现在', said === undefined ? status : `${status}。${said}`, button('试一下', () => void ask(() => window.pet.tryFirst()), '', !first.on)),
    )
  }
  return [
    ...section('主动说话', firstCard),
    ...section('安静时段', card(
      row('从几点到几点', '这段时间她不主动说话；开始的时候说一句晚安', quiet('quietFrom'), h('span', { style: 'color:var(--soft)' }, '到'), quiet('quietTo')),
    )),
    ...section('写好的话', card(
      row('碰她时', view.lines.touch ? '用设计包里写好的' : '设计包里没写，用几句通用的'),
      row('出场和晚安', `出场 ${view.lines.hello} 句，晚安 ${view.lines.night} 句（都是设计包里写好的）`),
    )),
  ]
}

/** The loop she lives by (src/standalone/autoloop.ts): agent-autoloop, the user's own when they run one, else the copy that comes with the app. */
const HAND_LABEL: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', dsh: 'dsh', opencode: 'OpenCode' }
const HAND_LINE: Record<string, string> = {
  claude: '这台电脑上登录好的 Claude Code，最会改代码、写东西',
  codex: '这台电脑上登录好的 Codex',
  dsh: '这台电脑上的 dsh，用它里面的模型',
  opencode: 'OpenCode，可以用免费模型干活',
}
const HAND_INSTALL: Record<string, string> = { claude: '没找到：先装好 Claude Code 并登录', codex: '没找到：先装好 Codex 并登录', dsh: '没找到：先装好 dsh', opencode: '没找到：先装好 OpenCode 并登录' }

/**
 * 手 (docs/脑子和手设计.md): agent-autoloop on or off, which programs she may
 * hand work to and how far each may go, the places they work in, the last
 * jobs she handed over.
 */
function workTab(view: PetView): Child[] {
  const loop = view.loop
  const hands = view.hands
  const status = !loop.on ? '关着。打开以后，你对她说"帮我把……整理一下"，她会交给下面的手去做，做完告诉你'
    : loop.kind === 'own' ? `用的是你自己装的 agent-autoloop（${loop.url}）`
      : loop.kind === 'bundled' ? `开着：用自带的 agent-autoloop ${loop.version} 派活${loop.running ? '' : '（没在运行）'}，数据在她自己的文件夹里`
        : loop.kind === 'none' ? loop.why : '正在启动…'
  const out: Child[] = [
    card(
      row('让她派活', status, toggle(loop.on, on => void ask(() => window.pet.set({ loop: on })))),
      loop.kind === 'bundled' && loop.ownAppeared ? row('你自己也装了 agent-autoloop', '一台电脑上跑一份就够了。要改用你自己装的那份吗？自带的那份会停掉',
        button('改用我的', () => void ask(() => window.pet.set({ loopUse: 'own' })), 'main'),
        button('还用自带的', () => void ask(() => window.pet.set({ loopUse: 'bundled' })))) : undefined,
    ),
  ]
  if (hands.own) {
    out.push(h('p', { class: 'note' }, '用你自己装的 agent-autoloop 时，规则由你自己写：她派的活是来源 her、类型 job.<地方>.<手>。这里的手和地方只用在自带的那份上。'))
  }
  const levels = [['只看', 'read'], ['能改', 'edit'], ['全部', 'full']] as const
  out.push(...section('交给谁', card(
    ...(['claude', 'opencode', 'dsh', 'codex'] as const).map(id => {
      const found = hands.found[id]
      const hand = hands.hands[id] ?? { on: false, access: 'edit' as const }
      const isMain = hand.on && found && (hands.main === id || hands.main === undefined)
      return row(
        h('span', {}, HAND_LABEL[id], isMain ? h('span', { class: 'exp' }, '主力') : undefined),
        found ? HAND_LINE[id] : HAND_INSTALL[id],
        found && hand.on ? seg(levels, hand.access, access => void ask(() => window.pet.set({ hand: { id, access } }))) : undefined,
        found && hand.on && !isMain ? h('button', { class: 'link', onclick: () => void ask(() => window.pet.set({ mainHand: id })) }, '当主力') : undefined,
        toggle(hand.on && found, on => void ask(() => window.pet.set({ hand: { id, on } })), !found),
      )
    }),
  ), h('p', { class: 'note' }, '只看：只读文件、查资料；能改：只在下面的地方里改文件（默认）；全部：什么都能做，包括跑命令、装东西，要小心。超出这一档的事，它会停下来问你。没说交给谁时交给主力。')))
  out.push(...section('在哪干活', card(
    ...hands.places.map((p, i) => row(i === 0 ? h('span', {}, p.name, h('span', { class: 'exp' }, '默认')) : p.name, p.path,
      hands.places.length > 1 ? h('button', { class: 'link danger', onclick: () => { if (confirm(`不在「${p.name}」干活了？文件夹本身和里面的东西都留着。`)) void ask(() => window.pet.set({ removePlace: p.id })) } }, '不用了') : undefined)),
    row('再加一个地方', '比如"下载"或某个项目的文件夹：手只在登记过的地方干活', button('选文件夹…', () => void ask(() => window.pet.addPlace()))),
  ), h('p', { class: 'note' }, '对她说的时候带上地方的名字，比如"在下载里把截图挑出来"；不说就在默认的地方。')))
  if (hands.jobs.length > 0) {
    out.push(...section('最近交出去的', card(...hands.jobs.slice(0, 3).map(j => row(j.task, `交给 ${HAND_LABEL[j.hand]}，在「${j.place}」，${when(Date.parse(j.at))}`)),
      row('看它们干了什么', '在任务台里：每一件的过程、改了哪些文件、停掉', button('打开任务台', () => go('jobs'))))))
  }
  if (view.cards.length > 0) out.push(h('p', { class: 'note' }, `有 ${view.cards.length} 件事等你决定：在托盘菜单里点，或者在对话条里直接打选项的字。`))
  out.push(h('p', { class: 'note' }, '手干活算在你自己的 Claude、OpenCode、dsh 或 Codex 账号上（免费模型除外）。派活用的是 agent-autoloop，MIT 许可的开源程序，作者 数字生命卡兹克。'))
  return out
}

const when = (at: number): string => {
  const d = new Date(at)
  const today = new Date().toDateString() === d.toDateString()
  return `${today ? '今天' : `${d.getMonth() + 1} 月 ${d.getDate()} 日`} ${clock(d.getHours() * 60 + d.getMinutes())}`
}

/** Updates (docs/独立安装包设计.md, decision 6): the daily look, a newer version, going back. */
function updateRows(view: PetView): HTMLElement[] {
  const u = view.update
  const rows: HTMLElement[] = []
  const status = u.progress !== undefined
    ? `正在下载 ${megabytes(u.progress.done)} / ${megabytes(u.progress.total)}，下完会核对，然后重新打开`
    : u.available !== undefined
      ? `有新版本 ${u.available.version}（${megabytes(u.available.size)}）`
      : u.checkedAt === undefined
        ? '还没看过'
        : `${u.latest !== undefined && u.error === undefined ? '已经是最新的' : '没看成'}（${when(u.checkedAt)}看的）`
  rows.push(row('每天看一次有没有新版', status, toggle(u.auto, on => void ask(() => window.pet.set({ autoUpdate: on })))))
  if (u.error !== undefined && u.progress === undefined) rows.push(row(h('span', { class: 'bad' }, '上次没成'), u.error))
  rows.push(row('更新', u.cannot,
    button('现在看看', () => void ask(() => window.pet.checkUpdate()), '', u.busy),
    u.available === undefined ? undefined : button(`更新到 ${u.available.version}`, () => {
      if (confirm(`下载 ${u.available!.version} 并换上？\n大约 ${megabytes(u.available!.size)}。换好以后会自己重新打开，她和设置都还在。`)) void ask(() => window.pet.getUpdate())
    }, 'main', u.busy || u.cannot !== undefined)))
  if (u.previous !== undefined) {
    rows.push(row(`上一版 ${u.previous.version}`, '新版本用着不对，可以退回去', button('退回', () => {
      if (confirm(`退回 ${u.previous!.version}？会重新打开。`)) void ask(() => window.pet.goBack())
    }, '', u.busy || u.cannot !== undefined)))
  }
  return rows
}

function aboutTab(view: PetView): Child[] {
  return [
    ...section('启动', card(row('开机自动启动', view.app.packaged ? '电脑开机后她自己出来' : '开发版里不能设', toggle(view.app.autostart, on => void ask(() => window.pet.set({ autostart: on })), !view.app.packaged)))),
    ...section('更新', card(...updateRows(view))),
    ...section('这个程序', card(
      row(`${view.app.name} ${view.app.version}`, `身体引擎：dsh-her。${view.chat.choice.kind === 'none' ? '不要账号、不要 key' : '聊天时只和你选的那一家说话'}${view.update.auto ? '；除此之外只每天看一次有没有新版' : ''}。`),
      row('退出', '她会下班，托盘图标也会消失', button('退出', () => window.pet.quit())),
    )),
  ]
}

// ── the window ──────────────────────────────────────────────────────────────

/** Her design's accent is the window's (light or dark as the system is). */
const dark = window.matchMedia('(prefers-color-scheme: dark)')
function wearColors(view: PetView): void {
  const accent = view.colors?.accent
  const style = document.documentElement.style
  if (accent === undefined) style.removeProperty('--accent')
  else style.setProperty('--accent', dark.matches ? accent.dark : accent.light)
}
dark.addEventListener('change', () => { if (last !== undefined) wearColors(last) })

function settingsView(view: PetView): HTMLElement {
  const name = view.character?.name ?? (view.empty ? '还没有人物' : view.app.name)
  const current = TABS.find(t => t.id === tab)!
  const body = tab === 'home' ? homeTab(view) : tab === 'her' ? herTab(view) : tab === 'desk' ? deskTab(view) : tab === 'chat' ? chatTab(view) : tab === 'voice' ? voiceTab(view) : tab === 'days' ? daysTab(view) : tab === 'work' ? workTab(view) : tab === 'jobs' ? jobsTab(view) : aboutTab(view)
  return h('div', { class: 'app' },
    h('div', { class: 'drag' }),
    h('aside', { class: 'side' },
      h('div', { class: 'who' }, view.empty ? h('div', { class: 'avatar empty' }, '?') : avatar(name), h('div', { style: 'min-width:0' }, h('div', { class: 'name' }, name), h('small', {}, `${view.app.name} ${view.app.version}`))),
      h('nav', {}, ...TABS.map(t => h('button', { class: t.id === tab ? 'on' : '', onclick: () => go(t.id) },
        icon(t.icon), t.label,
        t.id === 'jobs' && waitingCount(view) > 0 ? h('span', { class: 'badge' }, String(waitingCount(view))) : undefined))),
      h('div', { class: 'grow' }),
      h('div', { class: 'foot' },
        view.chat.choice.kind === 'none' ? undefined : button(`和她说话  ${talkKey}`, () => window.pet.talk(), 'main')),
    ),
    h('main', { class: 'content' },
      h('div', { class: 'inner' },
        ...notices(view),
        h('div', { class: 'head' }, h('h1', {}, current.title), h('p', {}, current.lead)),
        ...body,
      )),
  )
}

// ── the task desk ───────────────────────────────────────────────────────────

let desk: DeskJob[] | undefined
let deskTimer: ReturnType<typeof setInterval> | undefined
/** Which jobs are opened up (their steps and files shown). */
const openJobs = new Set<string>()

async function readDesk(): Promise<void> {
  try {
    desk = await window.pet.desk()
  } catch {
    desk = []
  }
  if (last !== undefined && tab === 'jobs') draw(last)
}

/** While the desk is shown it is read again: every 2 s while something is going, else every 15 s. */
function watchDesk(): void {
  if (deskTimer !== undefined) clearInterval(deskTimer)
  deskTimer = undefined
  if (tab !== 'jobs') return
  void readDesk()
  let tick = 0
  deskTimer = setInterval(() => {
    tick++
    const going = desk?.some(j => j.state === 'working' || j.state === 'queued') === true
    if (going || tick % 8 === 0) void readDesk()
  }, 2000)
}

const STATE_WORDS: Record<DeskJob['state'], string> = {
  queued: '排队中', working: '在做', done: '做完了', nothing: '看过了，没什么要做', failed: '没做成', cancelled: '停掉了', unknown: '不确定做没做完', gone: '查不到了',
}
const STEP_MARK: Record<string, string> = { read: '看', write: '改', run: '跑', search: '找', web: '网', say: '说', other: '用' }

function since(at: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60_000))
  return minutes < 1 ? '刚刚' : minutes < 60 ? `${minutes} 分钟前` : when(Date.parse(at))
}

/** What the desk's mark counts: questions waiting for you, and jobs going. */
const waitingCount = (view: PetView): number => view.cards.length + (desk?.filter(j => j.state === 'working' || j.state === 'queued').length ?? 0)

function jobCard(job: DeskJob): HTMLElement {
  const key = job.key ?? String(job.event)
  const open = openJobs.has(key) || job.state === 'working'
  const toggleOpen = () => { if (openJobs.has(key)) openJobs.delete(key); else openJobs.add(key); if (last !== undefined) draw(last) }
  const going = job.state === 'working' || job.state === 'queued'
  const head = h('div', { class: 'job-head' },
    h('div', { class: 'job-title' }, h('b', {}, job.task), h('span', { class: `job-state ${job.state}` }, STATE_WORDS[job.state])),
    h('small', {}, `交给 ${HAND_LABEL[job.hand]}，在「${job.place}」，${since(job.at)}派的`),
    job.summary !== undefined && !going ? h('p', { class: 'job-summary' }, job.summary.split('\n')[0]) : undefined,
    job.error !== undefined && job.state === 'failed' ? h('p', { class: 'bad-text' }, job.error) : undefined,
  )
  const actions = h('div', { class: 'job-actions' },
    going && job.run !== undefined ? button('停掉', () => { if (confirm('停掉这件活？做到一半的改动会留在文件夹里。')) void ask(() => window.pet.stopRun(job.run!)).then(readDesk) }) : undefined,
    job.session !== undefined ? button(`在 ${HAND_LABEL[job.hand]} 里打开`, () => void ask(() => window.pet.openInHand(key))) : undefined,
    job.key !== undefined ? h('button', { class: 'link', onclick: toggleOpen }, open ? '收起' : '看过程和改动 ›') : undefined,
  )
  const body: Child[] = []
  if (open) {
    const c = job.changes
    if (c !== undefined) {
      const files = [...c.added.map(f => ['新', f] as const), ...c.changed.map(f => ['改', f] as const), ...c.removed.map(f => ['删', f] as const)]
      body.push(h('div', { class: 'job-sub' }, `改了哪些文件${files.length === 0 ? '：没有' : `（${files.length}）`}`))
      if (files.length > 0) {
        body.push(h('ul', { class: 'files' }, ...files.slice(0, 50).map(([mark, f]) => h('li', {},
          h('span', { class: `mark ${mark === '删' ? 'del' : mark === '新' ? 'add' : 'mod'}` }, mark), h('code', {}, f),
          mark === '删' ? undefined : h('button', { class: 'link', onclick: () => void ask(() => window.pet.showFile(key, f)) }, '在文件夹里显示')))))
        if (files.length > 50) body.push(h('small', {}, `还有 ${files.length - 50} 个`))
      }
    }
    body.push(h('div', { class: 'job-sub' }, '它干了什么'))
    if (job.steps.length === 0) {
      body.push(h('small', {}, job.state === 'queued' ? '还没开始。' : job.detailed ? '还没有记下步骤。' : `${HAND_LABEL[job.hand]} 不一步一步记下来，只留了最后的话；改了哪些文件看上面${job.session === undefined ? '' : '，全部过程可以"在 ' + HAND_LABEL[job.hand] + ' 里打开"看'}。`))
    } else {
      body.push(h('ol', { class: 'steps' }, ...job.steps.slice(-80).map(s => h('li', { class: `step ${s.kind}` }, h('span', { class: 'mark' }, STEP_MARK[s.kind] ?? '·'), h('span', {}, s.text)))))
    }
  }
  return h('div', { class: 'card job' }, head, actions, ...body)
}

/** 任务台: what waits for you, the jobs going and done, and what each did. */
function jobsTab(view: PetView): Child[] {
  const out: Child[] = []
  if (view.cards.length > 0) {
    out.push(...section('等你决定', ...view.cards.map(c => h('div', { class: 'card job' },
      h('div', { class: 'job-head' }, h('b', {}, c.title), c.text === '' ? undefined : h('p', { class: 'job-summary' }, c.text)),
      c.kind === 'ask' && c.options.length > 0
        ? h('div', { class: 'job-actions' }, ...c.options.map((o, i) => button(c.recommend === i ? `${o}（推荐）` : o, () => void ask(() => window.pet.answerCard(c.id, i)), c.recommend === i ? 'main' : '')))
        : undefined))))
  }
  if (desk === undefined) return [...out, h('p', { class: 'note' }, '读取中…')]
  if (!view.loop.on) out.push(card(row('手还没打开', '在"手"里打开让她派活，再对她说要做什么', button('去打开', () => go('work')))))
  const going = desk.filter(j => j.state === 'working' || j.state === 'queued')
  const done = desk.filter(j => !going.includes(j))
  if (going.length > 0) out.push(...section('在做的', ...going.map(jobCard)))
  if (done.length > 0) out.push(...section('做完的', ...done.map(jobCard)))
  if (desk.length === 0 && view.loop.on) out.push(card(row('还没有交出去的活', '对她说"帮我把……整理一下"，她会交给手去做，这里能看到它干了什么')))
  out.push(h('p', { class: 'note' }, '过程和改动是从这台电脑上读的：每一轮的原始输出留 14 天。OpenCode 只留最后的话，改了哪些文件照样看得到。'))
  return out
}

function draw(view: PetView): void {
  last = view
  wearColors(view)
  document.title = view.character === undefined ? view.app.name : `${view.character.name} · ${view.app.name}`
  // Keep where the section was scrolled to when it is drawn again.
  const scrolled = page.querySelector('.content, .preview .body')?.scrollTop ?? 0
  const shown = view.pending !== undefined ? pendingView(view) : view.empty && !entered ? welcomeView(view) : settingsView(view)
  page.replaceChildren(shown)
  const area = page.querySelector('.content, .preview .body')
  if (area !== null) area.scrollTop = scrolled
}

// A 设计包 dropped anywhere on the window is looked at, whatever the page shows.
window.addEventListener('dragover', event => event.preventDefault())
window.addEventListener('drop', event => {
  event.preventDefault()
  const file = event.dataTransfer?.files[0]
  if (file !== undefined) void ask(() => window.pet.drop(file))
})
// Something changed outside the window (the tray, a file, a download moving along): drawn even while a click is still being answered.
window.pet.onChanged(() => void window.pet.state().then(draw))
watchDesk()
void ask(() => window.pet.state())
