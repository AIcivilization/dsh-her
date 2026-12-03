import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makePetsList, PETS_FORMAT, PetGallery, petsBase, validatePets } from '../src/engine/pets.ts'
import { DESIGN_FORMAT } from '../src/core/design-pack.ts'
import { makeZip } from '../src/core/zip.ts'

const sha = 'a'.repeat(64)
const good = { id: 'whale-anime', name: '鲸鱼娘', file: 'whale-anime.her', size: 10, sha256: sha }
const list = (...pets: unknown[]) => ({ format: PETS_FORMAT, pets })

test('the list of pets keeps what can be used and leaves out the rest', () => {
  assert.deepEqual(validatePets(list(good)), [good])
  assert.deepEqual(validatePets(list(good, { ...good, id: 'b', file: 'b.zip' }, { ...good, id: '../x' }, { ...good, id: 'c', file: 'a/c.her' }, { ...good, id: 'd', name: ' ' }, { ...good, id: 'e', sha256: 'no' })), [good])
  // The same id twice: the first one.
  assert.deepEqual(validatePets(list(good, { ...good, name: '又一个' })), [good])
  assert.deepEqual(validatePets(list({ ...good, preview: { file: 'p.png', size: 9_000_000, sha256: sha } })), [])
  assert.deepEqual(validatePets(list({ ...good, desc: ' 一句话 ', preview: { file: 'p.png', size: 9, sha256: sha } })), [{ ...good, desc: '一句话', preview: { file: 'p.png', size: 9, sha256: sha } }])
  assert.deepEqual(validatePets({ pets: [good] }), [])
  assert.deepEqual(validatePets(undefined), [])
})

test('the place to look is our release, or this computer when asked', () => {
  assert.match(petsBase({}), /^https:\/\/github\.com\/.*\/pet-pets\/$/)
  assert.equal(petsBase({ ZHENREN_PETS_BASE: 'http://127.0.0.1:4000/' }), 'http://127.0.0.1:4000/')
  assert.match(petsBase({ ZHENREN_PETS_BASE: 'https://evil.example/' }), /github\.com/)
})

/** A release on this computer: files by name, and how many times the list was asked for. */
async function release(files: Record<string, Buffer | string>): Promise<{ base: string; server: Server; asked: () => number }> {
  let asked = 0
  const server = createServer((req, res) => {
    const name = decodeURIComponent((req.url ?? '/').slice(1))
    if (name === 'pets.json') asked++
    const body = files[name]
    if (body === undefined) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200).end(body)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as { port: number }
  return { base: `http://127.0.0.1:${port}/`, server, asked: () => asked }
}

const hashOf = (b: Buffer) => createHash('sha256').update(b).digest('hex')

test('pets: the list is kept for a day, pictures and a .her are checked, a bad download is not kept', async () => {
  const her = Buffer.from('a design pack, pretend')
  const png = Buffer.from('a picture')
  const pets = list(
    { id: 'whale', name: '鲸鱼娘', file: 'whale.her', size: her.length, sha256: hashOf(her), preview: { file: 'whale.png', size: png.length, sha256: hashOf(png) } },
    { id: 'broken', name: '坏的', file: 'broken.her', size: her.length, sha256: 'b'.repeat(64) },
  )
  const r = await release({ 'pets.json': JSON.stringify(pets), 'whale.her': her, 'whale.png': png, 'broken.her': her })
  const dir = join(mkdtempSync(join(tmpdir(), 'her-pets-')), 'pets')
  let now = 1_000
  const gallery = new PetGallery({ dir, base: r.base, now: () => now })
  try {
    assert.deepEqual(gallery.cached(), [])
    assert.deepEqual((await gallery.list()).map(p => p.id), ['whale', 'broken'])
    await gallery.list()
    assert.equal(r.asked(), 1)
    now += 86_400_001
    await gallery.list()
    assert.equal(r.asked(), 2)

    assert.equal(await gallery.picture('whale'), `data:image/png;base64,${png.toString('base64')}`)
    assert.equal(await gallery.picture('broken'), undefined)

    const seen: number[] = []
    assert.deepEqual(Buffer.from(await gallery.download('whale', done => seen.push(done))), her)
    assert.equal(seen.at(-1), her.length)
    await assert.rejects(gallery.download('broken', () => {}), /校验不对/)
    await assert.rejects(gallery.download('nobody', () => {}), /没有这一套/)
    // Downloads are not kept: what is in is in her folder.
    assert.deepEqual(readdirSync(dir).filter(f => f.includes('.her')), [])
  } finally {
    r.server.close()
  }
})

test('pets: no list on the release means none; a list that cannot be read keeps the last one', async () => {
  const none = await release({})
  const dir = join(mkdtempSync(join(tmpdir(), 'her-pets-')), 'pets')
  try {
    assert.deepEqual(await new PetGallery({ dir, base: none.base }).list(), [])
    assert.equal(existsSync(join(dir, 'pets.json')), true)
  } finally {
    none.server.close()
  }
  const her = Buffer.from('x')
  const ok = await release({ 'pets.json': JSON.stringify(list({ id: 'a', name: 'A', file: 'a.her', size: 1, sha256: hashOf(her) })) })
  const dir2 = join(mkdtempSync(join(tmpdir(), 'her-pets-')), 'pets')
  let now = 0
  try {
    assert.equal((await new PetGallery({ dir: dir2, base: ok.base, now: () => now }).list()).length, 1)
  } finally {
    ok.server.close()
  }
  now = 86_400_001
  // Nothing answers now: the copy kept from before.
  assert.equal((await new PetGallery({ dir: dir2, base: ok.base, now: () => now }).list()).length, 1)
})

test('the list for a folder of .her files: id, name and line from design.json, sizes, checksums, pictures', () => {
  const dir = mkdtempSync(join(tmpdir(), 'her-pets-list-'))
  const her = (id: string, extra: Record<string, unknown> = {}) => Buffer.from(makeZip([{ name: 'design.json', data: new TextEncoder().encode(JSON.stringify({ format: DESIGN_FORMAT, id, name: `名字${id}`, version: '1.0.0', author: '我', license: 'CC BY-NC 4.0', ...extra })) }]))
  const a = her('whale-anime', { description: '银白发尾的海浪礼裙少女。第二句不要。' })
  writeFileSync(join(dir, 'whale-anime.her'), a)
  writeFileSync(join(dir, 'whale-anime.png'), 'pic')
  writeFileSync(join(dir, 'boyfriend.her'), her('boyfriend'))
  const list = makePetsList(dir)
  assert.equal(list.format, PETS_FORMAT)
  assert.deepEqual(list.pets.map(p => p.id), ['boyfriend', 'whale-anime'])
  const w = list.pets[1]!
  assert.equal(w.desc, '银白发尾的海浪礼裙少女')
  assert.equal(w.size, a.length)
  assert.equal(w.sha256, hashOf(a))
  assert.equal(w.preview?.file, 'whale-anime.png')
  assert.equal(list.pets[0]!.preview, undefined)
  // What it writes is what the app reads.
  assert.deepEqual(validatePets(JSON.parse(JSON.stringify(list))), list.pets)

  writeFileSync(join(dir, 'again.her'), her('boyfriend'))
  assert.throws(() => makePetsList(dir), /重复/)
  const bad = mkdtempSync(join(tmpdir(), 'her-pets-list-'))
  writeFileSync(join(bad, '鲸鱼.her'), a)
  assert.throws(() => makePetsList(bad), /英文/)
})
