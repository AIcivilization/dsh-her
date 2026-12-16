/** Plain text only. A design can carry a prompt sheet, or include it in its README. */
export const MAX_PROMPT_CHARS = 256 * 1024

/** Keep Markdown headings together with their text. A heading inside a code block is literal. */
function sections(text: string) {
  const parts: Array<{ level: number; title: string; lines: string[]; blocks: string[] }> = []
  let current = { level: 0, title: '', lines: [] as string[], blocks: [] as string[] }
  let fence = ''
  let start = 0
  for (const line of text.split(/\r?\n/)) {
    const mark = /^\s*(~{3,}|`{3,})/.exec(line)?.[1]
    if (mark && !fence) {
      fence = mark
      start = current.lines.length + 1
    } else if (fence && mark?.startsWith(fence) && mark === line.trim()) {
      current.blocks.push(current.lines.slice(start).join('\n').trim())
      fence = ''
    }
    const heading = !fence && /^(#{1,6})\s+(.+)$/.exec(line)
    if (heading) {
      parts.push(current)
      current = { level: heading[1]!.length, title: heading[2]!.trim(), lines: [], blocks: [] }
    }
    current.lines.push(line)
  }
  parts.push(current)
  return parts
}

/** Ignore installation and licence text. Keep all subsections of each prompt chapter. */
export function readmePrompts(readme: string): string {
  let level = 0
  const kept: string[] = []
  for (const part of sections(readme)) {
    if (part.level <= level) level = 0
    if (!level && /提示词|生成记录|prompts?\b/i.test(part.title)) level = part.level
    if (level) kept.push(part.lines.join('\n'))
  }
  return kept.join('\n').trim()
}

export interface DesignPrompt {
  group: string
  title: string
  text: string
}

/** Copy the prompt itself, leaving its heading and reference notes in the document. */
export function designPrompts(text: string): DesignPrompt[] {
  const entries: DesignPrompt[] = []
  const path: string[] = []
  const parts = sections(text)
  for (const [i, part] of parts.entries()) {
    path.length = part.level
    const group = path.filter(Boolean).at(-1) ?? ''
    path.push(part.title)
    const body = part.lines.slice(part.level ? 1 : 0).join('\n').trim()
    if (!body) continue
    if (!part.blocks.length && (parts[i + 1]?.level ?? 0) > part.level) continue
    const prompt = part.blocks.length ? part.blocks.join('\n\n') : body
    if (prompt) entries.push({ group, title: part.title || '制作提示词', text: prompt })
  }
  return entries
}

/** A material named 灯塔听潮 matches “21　灯塔听潮”, including a second original-art version. */
export function promptsForMaterial(prompts: DesignPrompt[], name: string): DesignPrompt[] {
  return prompts.filter(p => {
    const title = p.title.replace(/^\d+[\s.、-]+/, '')
    return p.title === name || title === name || title.split(/[·（(]/, 1)[0]!.trim() === name
  })
}
