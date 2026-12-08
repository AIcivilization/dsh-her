/**
 * The Model Studio (百炼) API key: the environment variable
 * `DASHSCOPE_API_KEY`, or on macOS the keychain item `dsh-her-dashscope`
 * (what the 声音 page writes, or `security add-generic-password -a dsh-her
 * -s dsh-her-dashscope -w`), or elsewhere what the page wrote to the key
 * file only you can read (Secrets, `dashscope`).
 *
 * Read on every connection, so a key added later works without restarting DSH.
 */

import { execFile } from 'node:child_process'

export const KEYCHAIN_SERVICE = 'dsh-her-dashscope'

/** Where the page keeps it where there is no keychain (set by the plugin: its Secrets). */
let kept: (() => Promise<string | undefined>) | undefined
export function keepCloudKeyIn(read: () => Promise<string | undefined>): void {
  kept = read
}

export function readCloudKey(): Promise<string | undefined> {
  const fromEnv = process.env.DASHSCOPE_API_KEY?.trim()
  if (fromEnv) return Promise.resolve(fromEnv)
  if (process.platform !== 'darwin') return kept?.() ?? Promise.resolve(undefined)
  return new Promise(resolve => {
    execFile('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w'], { timeout: 10_000 }, (error, stdout) => {
      const key = stdout.trim()
      resolve(error === null && key !== '' ? key : undefined)
    })
  })
}
