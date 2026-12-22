/** Optional, portable attribution for community packs. All text is plain text.
 * Keep the licence notice independent of the editable, opt-in prompt sheet. */
export interface DesignCredit {
  role: string
  author: string
  source: string
  work?: string
  license?: string
}

export interface Community {
  licenseUrl: string
  credits: DesignCredit[]
  changes: string[]
  notice?: string
}

export const EXPORT_PARTS = ['character', 'stage', 'sheet', 'skin', 'intro', 'background', 'prompts'] as const
export type ExportPart = typeof EXPORT_PARTS[number]

export function sourceLink(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 1200 || !/^https:\/\/[^/?#]/i.test(raw) || /[\s<>\\\u0000-\u001f\u007f]/.test(raw)) return
  try {
    const url = new URL(raw)
    if (!url.username && !url.password && url.hostname) return raw
  } catch { /* invalid URL */ }
  return
}

function line(raw: unknown, max: number): raw is string {
  return typeof raw === 'string' && raw.trim().length > 0 && raw.length <= max && !/[\u0000-\u001f\u007f]/.test(raw)
}

/** Invalid credits must never silently turn a community package into an uncredited one. */
export function readCommunity(raw: unknown, license?: string): Community {
  const c = raw as Partial<Community> | null
  const licenseUrl = sourceLink(c?.licenseUrl)
  if (!licenseUrl) throw new Error('社区包要提供有效的 HTTPS 许可链接')
  const cc = /^CC (BY(?:-NC)?(?:-ND|-SA)?) 4\.0$/i.exec(license ?? '')
  if (cc) {
    const url = new URL(licenseUrl)
    const path = `/licenses/${cc[1]!.toLowerCase()}/4.0`
    if (!['creativecommons.org', 'www.creativecommons.org'].includes(url.host) ||
        (url.pathname !== path && !url.pathname.startsWith(path + '/'))) {
      throw new Error(`社区包的许可名称与链接不一致，请核对 https://creativecommons.org${path}/`)
    }
  }
  if (!Array.isArray(c?.credits) || !c.credits.length || c.credits.length > 64) throw new Error('社区包须有 1 至 64 条署名')
  const credits = c.credits.map((v, i) => {
    const source = sourceLink(v?.source)
    if (!source || !line(v.author, 120) || !line(v.role, 80)
      || (v.work !== undefined && !line(v.work, 240)) || (v.license !== undefined && !line(v.license, 200))) {
      throw new Error(`第 ${i + 1} 条社区署名需要作者、贡献和有效的 HTTPS 来源，请检查字段长度`)
    }
    return { author: v.author, role: v.role, source, ...(v.work ? { work: v.work } : {}), ...(v.license ? { license: v.license } : {}) }
  })
  if (!Array.isArray(c.changes) || !c.changes.length || c.changes.length > 100 || c.changes.some(s => !line(s, 800))) {
    throw new Error('社区包需写明改动或注明原样收录，最多 100 条，每条 800 字以内')
  }
  if (c.notice !== undefined && (typeof c.notice !== 'string' || c.notice.length > 65536 || c.notice.includes('\0'))) {
    throw new Error('社区包的版权说明应为 65536 字以内的纯文本')
  }
  return { licenseUrl, credits, changes: [...c.changes], ...(c.notice ? { notice: c.notice } : {}) }
}

export interface RightsSource {
  name: string
  version: string
  author: string
  license: string
  homepage?: string
  community: Community
}

/** Keep previous adapters and work titles as well as every original source.
 * Never absorb private prompts, personal information or the rest of a README. */
export function inheritCommunity(sources: RightsSource[], license: string, adapter: string, changes: string): Community {
  const { licenseUrl } = sources[0]!.community
  const credits = new Map<string, DesignCredit>()
  const history = new Set<string>()
  const notices = new Set<string>()
  for (const s of sources) {
    if (s.license !== license || s.community.licenseUrl !== licenseUrl) {
      throw new Error('导出须沿用社区包的原许可。所选内容的许可不一致时，请分开导出。')
    }
    for (const row of s.community.credits) credits.set(JSON.stringify(row), row)
    if (s.homepage) {
      const previous = { author: s.author, role: '上游设计包', source: s.homepage, work: `${s.name} · ${s.version}` }
      credits.set(JSON.stringify(previous), previous)
    } else history.add(`上游设计包《${s.name}》${s.version} · ${s.author}`)
    for (const note of s.community.changes) history.add(note)
    if (s.community.notice) notices.add(s.community.notice)
  }
  if (!line(adapter, 60) || !line(changes, 400)) throw new Error('请填写本次适配者和改动说明，未修改可写「原样收录」')
  history.add(`${adapter} · ${changes}`)
  return readCommunity({ licenseUrl, credits: [...credits.values()], changes: [...history], notice: [...notices].join('\n\n') }, license)
}

/** A short credit for a download page. The full notice stays with the ZIP. */
export function communityAttribution(s: RightsSource): string {
  const c = s.community
  return [
    [`《${s.name}》`, s.version, s.author, s.homepage].filter(Boolean).join(' · '),
    ...c.credits.map(v => [v.role, v.author, v.work, v.source, v.license].filter(Boolean).join(' · ')),
    ...c.changes.map(line => '修改记录 · ' + line),
    `${s.license}  ${c.licenseUrl}`,
    '完整署名、许可与附注见包内 README.md。',
  ].join('\n')
}

/** Indent untrusted content as literal text, including any Markdown or HTML. */
export function communityReadme(s: RightsSource): string {
  const c = s.community
  const block = (str: string) => str.split(/\r\n?|\n/).map(line => '    ' + line).join('\n')
  return [
    '# 社区设计包 · 署名与许可',
    block([s.name, s.version, s.author, s.homepage, s.license, c.licenseUrl].filter(Boolean).join('\n')),
    '## 作者与作品来源',
    ...c.credits.map(v => block([v.role, v.author, v.work, v.source, v.license].filter(Boolean).join('\n'))),
    '## 修改记录', block(c.changes.join('\n')),
    ...(c.notice ? ['## 随附版权说明', block(c.notice)] : []),
  ].join('\n\n') + '\n'
}
