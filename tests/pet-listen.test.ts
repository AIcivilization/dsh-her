import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readTar } from '../src/core/tar.ts'
import { listenBytes, nativePackage, PetListen } from '../src/standalone/pet-listen.ts'

/** A ustar archive of these files, the way npm packs them. */
function tar(files: Array<{ name: string; data: string }>): Uint8Array {
  const blocks: Uint8Array[] = []
  for (const file of files) {
    const data = new TextEncoder().encode(file.data)
    const header = new Uint8Array(512)
    header.set(new TextEncoder().encode(file.name), 0)
    header.set(new TextEncoder().encode(`${data.length.toString(8).padStart(11, '0')}\0`), 124)
    header[156] = '0'.charCodeAt(0)
    header.set(new TextEncoder().encode('ustar\0'), 257)
    blocks.push(header)
    const body = new Uint8Array(Math.ceil(data.length / 512) * 512)
    body.set(data)
    blocks.push(body)
  }
  blocks.push(new Uint8Array(1024))
  return Buffer.concat(blocks)
}

test('a tar archive is read file by file, folders from the names', () => {
  const files = readTar(tar([{ name: 'package/package.json', data: '{"name":"x"}' }, { name: 'package/lib/a.js', data: 'x'.repeat(700) }]))
  assert.deepEqual(files.map(f => f.name), ['package/package.json', 'package/lib/a.js'])
  assert.equal(new TextDecoder().decode(files[0]!.data), '{"name":"x"}')
  assert.equal(files[1]!.data.length, 700)
  assert.throws(() => readTar(tar([{ name: 'a', data: 'abc' }]).subarray(0, 514)), /不完整/)
})

test('listening: which recognizer for which computer, and how much comes down', () => {
  assert.equal(nativePackage('darwin', 'arm64'), 'sherpa-onnx-darwin-arm64')
  assert.equal(nativePackage('win32', 'x64'), 'sherpa-onnx-win-x64')
  assert.equal(nativePackage('linux', 'arm'), undefined)
  // The model (166 MB) and the recognizer (about 10 MB).
  assert.ok(listenBytes('darwin', 'arm64') > 170_000_000 && listenBytes('darwin', 'arm64') < 190_000_000)
})

test('listening: nothing until asked; a download that does not match is refused and leaves nothing behind', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'her-listen-')), 'listen')
  const urls: string[] = []
  const listen = new PetListen({
    dir, changed: () => {}, log: () => {},
    // Every registry answers with something else than the package.
    fetch: (async (url: string) => { urls.push(url); return new Response(new Uint8Array(100)) }) as typeof fetch,
  })
  assert.equal(listen.state().state, nativePackage() === undefined ? 'unsupported' : 'absent')
  assert.equal(urls.length, 0, 'nothing downloaded by itself')
  if (nativePackage() === undefined) return
  await assert.rejects(listen.install(), /sherpa-onnx-node.*校验不对/)
  assert.deepEqual(urls.map(u => new URL(u).host), ['registry.npmjs.org', 'registry.npmmirror.com'])
  const s = listen.state()
  assert.equal(s.state, 'failed')
  assert.equal(existsSync(join(dir, 'node_modules', 'sherpa-onnx-node')), false)
  assert.deepEqual(existsSync(join(dir, 'node_modules')) ? readdirSync(join(dir, 'node_modules')) : [], [])
  await assert.rejects(listen.recognize(new Uint8Array(4), 16000), /还不能听/)
})
