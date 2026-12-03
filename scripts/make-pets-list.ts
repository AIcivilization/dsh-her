// The list of 真人桌宠's ready-made pets (docs/默认宠物设计.md) for a folder
// of .her files and their pictures; then upload the folder to the pet-pets
// release (docs/开发.md).
//
//   node scripts/make-pets-list.ts <folder>

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makePetsList, PETS_FILE } from '../src/engine/pets.ts'

const dir = process.argv[2]
if (dir === undefined) throw new Error('usage: node scripts/make-pets-list.ts <folder with .her files>')
const list = makePetsList(dir)
if (list.pets.length === 0) throw new Error(`${dir} 里没有 .her`)
writeFileSync(join(dir, PETS_FILE), `${JSON.stringify(list, null, 2)}\n`)
for (const p of list.pets) console.log(`${p.id}  ${p.name}  ${(p.size / 1024 / 1024).toFixed(1)} MB${p.preview === undefined ? '  （没有预览图）' : ''}`)
console.log(`→ ${join(dir, PETS_FILE)}`)
