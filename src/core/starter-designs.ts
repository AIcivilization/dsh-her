/** The signed-off public ZIPs are separate from the plugin. Pin the release, including after the next plugin update. */
export const STARTER_RELEASE = 'https://github.com/AIcivilization/dsh-her/releases/download/v0.11.0/'
export const STARTER_SITE = 'https://aicivilization.github.io/dsh-her/'
export const STARTER_AUTHOR = 'AIcivilization'
export const STARTER_LICENSE = '授权 dsh-her 官方分发和演示。仅限个人使用，请保留原署名，未经许可不得再分发。'

export const STARTERS = [
  {
    id: 'tinglan-whale', name: '听澜', style: '真人风格', version: '1.0.1', previousAuthor: '鲸鱼娘个人设计',
    file: 'tinglan-whale-1.0.1.zip', size: 38979033, sha256: '21e629c8dee4ef7efc64325814a34cce702fb195ca8627f0b53af22466f259de',
  },
  {
    id: 'xiyin-tide', name: '汐音', style: '二次元风格', version: '1.0.0', previousAuthor: '白岬灯塔 · 个人设计',
    file: 'xiyin-tide-1.0.0.zip', size: 24471556, sha256: 'e67583b22d1659b5260d6ad907536013708144d8315c70833b00baa36dcf1a95',
  },
] as const
export type Starter = typeof STARTERS[number]

/** Same pack and version, including the original author credits of the pre-release samples. */
export function sameDesign(a: { id: string; version: string; author: string }, b: typeof a): boolean {
  if (a.id !== b.id || a.version !== b.version) return false
  if (a.author === b.author) return true
  const known = STARTERS.find(s => s.id === a.id && s.version === a.version)
  return !!known && [a.author, b.author].every(author => author === STARTER_AUTHOR || author === known.previousAuthor)
}
