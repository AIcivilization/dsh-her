/**
 * Reading a tar archive (already un-gzipped) without the system's tar: the
 * npm packages 真人桌宠 downloads for listening (src/standalone/pet-listen.ts)
 * are unpacked with this, so no outside program has to cope with a folder
 * whose name is Chinese (Windows' tar.exe cannot).
 *
 * Plain files only (ustar, with its name prefix); folders are made from the
 * files' paths, and links, devices and the pax/GNU extra headers are skipped.
 */

export interface TarFile {
  name: string
  data: Uint8Array
}

const text = (bytes: Uint8Array, from: number, length: number): string => {
  const slice = bytes.subarray(from, from + length)
  const end = slice.indexOf(0)
  return new TextDecoder().decode(end < 0 ? slice : slice.subarray(0, end))
}

export function readTar(bytes: Uint8Array): TarFile[] {
  const files: TarFile[] = []
  let at = 0
  while (at + 512 <= bytes.length) {
    const header = bytes.subarray(at, at + 512)
    // Two empty blocks end the archive.
    if (header.every(b => b === 0)) break
    const name = text(header, 0, 100)
    const size = parseInt(text(header, 124, 12).trim() || '0', 8)
    if (!Number.isFinite(size) || size < 0) throw new Error('tar 文件坏了')
    const type = String.fromCharCode(header[156] ?? 0)
    const magic = text(header, 257, 6)
    const prefix = magic.startsWith('ustar') ? text(header, 345, 155) : ''
    const start = at + 512
    if (start + size > bytes.length) throw new Error('tar 文件不完整')
    if (type === '0' || type === '\0') {
      const full = prefix === '' ? name : `${prefix}/${name}`
      files.push({ name: full, data: bytes.slice(start, start + size) })
    }
    at = start + Math.ceil(size / 512) * 512
  }
  return files
}
