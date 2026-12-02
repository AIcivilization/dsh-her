/**
 * 真人桌宠's log: what happened and when (started, heard you, her sentences,
 * an answer that never came …), one JSON line each. Printed, and kept in
 * `<home>/logs/pet.jsonl` on this computer only, so that something that went
 * wrong once can still be looked at afterwards (opened from the Dock or the
 * Start menu, nothing reads the printed copy).
 *
 * It stays small: past about 2 MB the file becomes `pet.old.jsonl` (the one
 * before is dropped) and a new one starts. Writing never throws: a log that
 * cannot be written is not a reason for her to stop.
 */

import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const LOG_LIMIT_BYTES = 2_000_000

export type Log = (entry: Record<string, unknown>) => void

export function petLog(home: string, options: { limit?: number; print?: (line: string) => void; now?: () => number } = {}): Log {
  const dir = join(home, 'logs')
  const file = join(dir, 'pet.jsonl')
  const limit = options.limit ?? LOG_LIMIT_BYTES
  const print = options.print ?? (line => console.log(line))
  const now = options.now ?? Date.now
  let size: number
  try {
    mkdirSync(dir, { recursive: true })
    size = statSync(file).size
  } catch {
    size = 0
  }
  return entry => {
    const line = JSON.stringify('at' in entry ? entry : { at: new Date(now()).toISOString(), ...entry })
    print(line)
    try {
      if (size > 0 && size + line.length + 1 > limit) {
        rmSync(join(dir, 'pet.old.jsonl'), { force: true })
        renameSync(file, join(dir, 'pet.old.jsonl'))
        size = 0
      }
      appendFileSync(file, `${line}\n`)
      size += Buffer.byteLength(line) + 1
    } catch {
      // Not written: she goes on.
    }
  }
}
