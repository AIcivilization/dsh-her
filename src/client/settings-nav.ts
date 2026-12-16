/** The sidebar groups pages by task. Existing links can still open a specific tool. */
export type Section = 'home' | 'persona' | 'voice' | 'memory' | 'map' | 'look' | 'stage' | 'library' | 'guide' | 'skin' | 'pixels' | 'designs' | 'workshop' | 'speak' | 'initiative' | 'talk' | 'model' | 'about'

export const CREATION_TOOLS = [
  { id: 'workshop', label: '形象工坊', icon: 'workshop' },
  { id: 'library', label: '素材库', icon: 'library' },
  { id: 'guide', label: '素材指南', icon: 'guide' },
] as const

export const MAP_DETAILS: Partial<Record<Section, string>> = { look: '形象包', stage: '编排表（高级）' }

export function sidebarSection(section: Section): Section {
  if (CREATION_TOOLS.some(tool => tool.id === section)) return 'workshop'
  return MAP_DETAILS[section] === undefined ? section : 'map'
}

export const GROUPS: Array<{ title?: string; items: Array<{ id: Section; label: string; icon: string }> }> = [
  { items: [{ id: 'home', label: '总览', icon: 'home' }] },
  { title: '她是谁', items: [{ id: 'persona', label: '人设', icon: 'persona' }, { id: 'voice', label: '声音', icon: 'voice' }, { id: 'memory', label: '记忆', icon: 'memory' }] },
  { title: '她的样子', items: [{ id: 'workshop', label: '制作形象', icon: 'workshop' }, { id: 'map', label: '设计图', icon: 'stage' }, { id: 'skin', label: '皮肤', icon: 'skin' }, { id: 'pixels', label: '像素动画', icon: 'pixel' }, { id: 'designs', label: '设计包', icon: 'copy' }] },
  { title: '相处', items: [{ id: 'speak', label: '说话和聆听', icon: 'speak' }, { id: 'initiative', label: '主动说话', icon: 'initiative' }, { id: 'talk', label: '对话', icon: 'talk' }] },
  { title: '系统', items: [{ id: 'model', label: '模型', icon: 'model' }, { id: 'about', label: '关于', icon: 'about' }] },
]
