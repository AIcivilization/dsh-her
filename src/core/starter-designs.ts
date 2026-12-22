import type { Community } from './design-credits.ts'

/** The public ZIPs stay in their own releases across plugin updates. */
export const STARTER_RELEASE = 'https://github.com/AIcivilization/dsh-her/releases/download/v0.11.0/'
export const STARTER_SITE = 'https://aicivilization.github.io/dsh-her/'
export const STARTER_AUTHOR = 'AIcivilization'
export const STARTER_LICENSE = '授权 dsh-her 官方分发和演示。仅限个人使用，请保留原署名，未经许可不得再分发。'

const originals = { author: STARTER_AUTHOR, license: STARTER_LICENSE, release: STARTER_RELEASE, community: undefined } as const

const whaleSource = 'https://github.com/PC2005-cloud/dsh-pet'

/** This public summary is shown before download. The archive carries the full notice and changes. */
export const WHALE_STARTER = {
  id: 'whale-maid-community', name: '小鲸', style: '经典鲸鱼娘', version: '1.0.0', previousAuthor: undefined,
  file: 'whale-maid-community-1.0.0.zip', size: 12020019, sha256: '44477f95918e9f25e87d2cb138c163441ce18f4df4f77314357b88a19d286067',
  coverSha256: 'cffb151770f0051f9b45332742193dd874a1e0776254eea3ae333511d3836b19',
  release: 'https://github.com/AIcivilization/dsh-her/releases/download/design-whale-maid-community-v1.0.0/',
  author: '上善无形 / ZipZipPipe / PC2005-cloud · AIcivilization 适配',
  license: 'CC BY-NC-SA 4.0',
  community: {
    source: whaleSource,
    licenseUrl: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
    terms: '署名、非商业性使用、相同方式共享',
    credits: [
      { author: '上善无形', role: '原始角色设计', source: 'https://www.bilibili.com/opus/1231977657712771073' },
      { author: 'ZipZipPipe', role: '女仆版二次设计', source: 'https://space.bilibili.com/4168597' },
      { author: 'PC2005-cloud', role: '成品动画与动作提示词', source: whaleSource },
      { author: 'AIcivilization', role: '社区包适配', source: 'https://github.com/AIcivilization/dsh-her' },
    ],
  },
} as const

export const STARTERS = [
  {
    ...originals,
    id: 'tinglan-whale', name: '听澜', style: '真人风格', version: '1.0.1', previousAuthor: '鲸鱼娘个人设计',
    file: 'tinglan-whale-1.0.1.zip', size: 38979033, sha256: '21e629c8dee4ef7efc64325814a34cce702fb195ca8627f0b53af22466f259de',
    coverSha256: 'a04ec0105f0637539908d98a8b8896b51bfdf6168b96ede1f7db0de5c1b6728c',
  },
  {
    ...originals,
    id: 'xiyin-tide', name: '汐音', style: '二次元风格', version: '1.0.0', previousAuthor: '白岬灯塔 · 个人设计',
    file: 'xiyin-tide-1.0.0.zip', size: 24471556, sha256: 'e67583b22d1659b5260d6ad907536013708144d8315c70833b00baa36dcf1a95',
    coverSha256: 'e181622bf2f8200bac2448e6fa30f70cc0c7b2f605095b0f287c383af6c6ca8a',
  },
  WHALE_STARTER,
] as const
export type Starter = typeof STARTERS[number]

interface Identity { id: string; version: string; author: string }

/** Same pack and version, including the original author credits of the pre-release samples. */
export function sameDesign(a: Identity, b: Identity): boolean {
  if (a.id !== b.id || a.version !== b.version) return false
  if (a.author === b.author) return true
  const known = STARTERS.find(s => s.id === a.id && s.version === a.version)
  return !!known?.previousAuthor && [a.author, b.author].every(author => author === known.author || author === known.previousAuthor)
}

/** Check the same public credit lines in the picker, the site build and the installer. */
export function matchesStarter(item: Starter, pack: Identity & { license: string; homepage?: string; community?: Community }, installed = false): boolean {
  if (!sameDesign(item, pack)) return false
  if (installed && item.previousAuthor === pack.author && !pack.community) return true
  if (pack.author !== item.author || pack.license !== item.license) return false
  const c = pack.community
  if (!item.community) return !c
  return pack.homepage === item.community.source && !!c?.notice && c.licenseUrl === item.community.licenseUrl
    && item.community.credits.every(v => c.credits.some(row => row.author === v.author && row.role === v.role && row.source === v.source))
}
