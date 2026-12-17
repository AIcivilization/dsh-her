// Build the project page (site/) into _site/ for GitHub Pages: the page and
// its style copied, the script bundled with our own pixel animation code.
// The page's 真人桌宠 download buttons get its version (`petVersion` in
// body/package.json), so they point at that version's release `pet-v<it>`.
// Runs the same on macOS, Windows and Linux.
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { STARTER_AUTHOR, STARTER_LICENSE, STARTER_RELEASE, STARTERS } from '../src/core/starter-designs.ts'

const out = new URL('../_site/', import.meta.url)
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const { petVersion } = JSON.parse(readFileSync(new URL('../body/package.json', import.meta.url), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(petVersion ?? '')) throw new Error(`body/package.json: petVersion is not x.y.z: ${petVersion}`)
// Host a checked copy on Pages for inline playback, same-origin downloads and a second source for dsh.
// Release binaries, including the authors' artwork, stay out of the git history.
const folder = new URL('designs/', out)
mkdirSync(folder)
const media = [
  ...STARTERS,
  { file: 'tinglan-whale.jpg', sha256: 'a04ec0105f0637539908d98a8b8896b51bfdf6168b96ede1f7db0de5c1b6728c' },
  { file: 'xiyin-tide.jpg', sha256: 'e181622bf2f8200bac2448e6fa30f70cc0c7b2f605095b0f287c383af6c6ca8a' },
  { file: 'dsh-her-tinglan-xiyin.jpg', sha256: 'f5be9ded3f306b56e5d3ea0ba6baad9cf4733fa4e6fe4f4f23322c92d6513dc6' },
  { file: 'dsh-her-tinglan-xiyin.mp4', sha256: 'dbbf8164b985f22791d72d75ce152ddf95ed2bfe1739b8b854c5681b22b5a068' },
]
for (const { file, sha256 } of media) {
  const local = new URL('../release/' + file, import.meta.url)
  let data
  if (existsSync(local)) data = readFileSync(local)
  else {
    const response = await fetch(STARTER_RELEASE + file, { signal: AbortSignal.timeout(120_000) })
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`)
    data = Buffer.from(await response.arrayBuffer())
  }
  if (createHash('sha256').update(data).digest('hex') !== sha256) throw new Error(`${file}: SHA-256 mismatch`)
  writeFileSync(new URL(file, folder), data)
}
const cards = STARTERS.map(item => `<a class="design-download" href="designs/${item.file}" download aria-label="下载${item.name}设计包 ZIP">
  <img src="designs/${item.id}.jpg" width="704" height="396" alt="" loading="lazy">
  <span><strong>${item.name}</strong> ${item.style}<small>v${item.version} · ${(item.size / 1024 / 1024).toFixed(1)} MB</small></span>
  <b>下载 ZIP ↓</b>
</a>`).join('\n')
const page = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8')
  .replaceAll('{{PET_VERSION}}', petVersion)
  .replace('{{DESIGNS}}', cards)
  .replace('{{CREDIT}}', '作者 ' + STARTER_AUTHOR + ' · ' + STARTER_LICENSE)
if (page.includes('{{')) throw new Error('site/index.html: a {{…}} left unfilled')
writeFileSync(new URL('index.html', out), page)
copyFileSync(new URL('../site/style.css', import.meta.url), new URL('style.css', out))
await build({
  entryPoints: ['site/main.ts'],
  outfile: '_site/main.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
})
console.log('site → _site/')
