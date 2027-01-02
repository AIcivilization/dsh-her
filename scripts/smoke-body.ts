/** Run the packaged desktop app against an isolated real plugin server.
 * Pass an executable, or omit it to use a locally built development body. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { findDevBody } from '../src/dsh/body-launcher.ts'
import { PROTOCOL_VERSION, type BodyMessage } from '../src/protocol/index.ts'
import { BrainServer } from '../src/server/brain-server.ts'

const binary = process.argv[2]
const plan = binary ? { binary, args: [], cwd: dirname(binary) } : findDevBody()
if ('missing' in plan) throw new Error(plan.missing)
const home = mkdtempSync(join(tmpdir(), 'her-smoke-'))
// Start in wallpaper mode with no scene, then switch to the floating window.
const places = { overlay: false, wallpaper: true }
const overlay = { overlay: true, wallpaper: false }
let missing = false
let mode: Extract<BodyMessage, { t: 'mode.changed' }> | undefined
let prefs: Extract<BodyMessage, { t: 'body.prefs' }> | undefined
const brain = new BrainServer({
  tokenFile: join(home, 'token'), discoveryFile: join(home, 'brain.json'), preferredPort: 0,
  welcome: () => ({
    t: 'welcome', v: PROTOCOL_VERSION, sessionId: '', characters: [{ cid: 'test', name: 'test', mode: 'overlay' }],
    config: { mic: 'push-to-talk', bargeIn: true, places },
  }),
  message: (client, message) => {
    if (message.t === 'mode.changed') mode = message
    if (message.t === 'body.prefs') prefs = message
    if (!missing && mode?.mode === 'wallpaper' && mode.wallpaperState === 'missing' && prefs?.places.wallpaper && !prefs.places.overlay) {
      missing = true
      client.send({ t: 'config', places: overlay })
    }
  },
})
try {
  const { url, token } = await brain.start()
  const env: NodeJS.ProcessEnv = { ...process.env, DSH_HER_HOME: home, DSH_HER_URL: url, DSH_HER_TOKEN: token, DSH_HER_PACK: join(home, 'empty') }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(plan.binary, [...plan.args, '--smoke', '--her-mute'], { cwd: plan.cwd, env, stdio: 'inherit', timeout: 75_000 })
  const [code] = await once(child, 'exit')
  assert.equal(code, 0, 'desktop did not finish loading')
  assert.ok(missing, `empty wallpaper should report missing, got ${mode?.wallpaperState ?? 'no status'}`)
  assert.deepEqual(prefs?.places, overlay, 'desktop did not confirm the change of places')
  assert.equal(mode?.mode, 'overlay', 'desktop did not switch to overlay')
  assert.equal(mode.wallpaperState, undefined)
  console.log('Desktop connected, detected the missing wallpaper and switched to overlay.')
} finally {
  await brain.stop()
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
