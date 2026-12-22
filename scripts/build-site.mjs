// Build the project page (site/) into _site/ for GitHub Pages: the page and
// its style copied, the script bundled with our own pixel animation code.
// The page's 真人桌宠 download buttons get its version (`petVersion` in
// body/package.json), so they point at that version's release `pet-v<it>`.
// Runs the same on macOS, Windows and Linux.
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { STARTER_AUTHOR, STARTER_LICENSE, STARTER_RELEASE, STARTERS, WHALE_STARTER, matchesStarter } from '../src/core/starter-designs.ts'
import { planDesign } from '../src/core/design-pack.ts'
import { readZip } from '../src/core/zip.ts'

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
  ...STARTERS.map(s => ({ file: s.id + '.jpg', sha256: s.coverSha256, release: s.release })),
  { file: 'dsh-her-tinglan-xiyin.jpg', sha256: 'f5be9ded3f306b56e5d3ea0ba6baad9cf4733fa4e6fe4f4f23322c92d6513dc6' },
  { file: 'dsh-her-tinglan-xiyin.mp4', sha256: 'dbbf8164b985f22791d72d75ce152ddf95ed2bfe1739b8b854c5681b22b5a068' },
]
for (const { file, sha256, release = STARTER_RELEASE } of media) {
  const local = new URL('../release/' + file, import.meta.url)
  let data
  if (existsSync(local)) data = readFileSync(local)
  else {
    const response = await fetch(release + file, { signal: AbortSignal.timeout(120_000) })
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`)
    data = Buffer.from(await response.arrayBuffer())
  }
  if (createHash('sha256').update(data).digest('hex') !== sha256) throw new Error(`${file}: SHA-256 mismatch`)
  const item = STARTERS.find(s => s.file === file)
  if (item) {
    const entries = readZip(data)
    const { plan } = planDesign(entries)
    if (data.length !== item.size || !plan || !matchesStarter(item, plan.manifest) || plan.manifest.character?.name !== item.name) {
      throw new Error(`${file}: starter identity, credits or size mismatch`)
    }
    if (item.community) {
      const readme = entries.find(f => /(^|\/)README\.md$/i.test(f.name))
      if (!readme) throw new Error(`${file}: missing community notice`)
      writeFileSync(new URL(item.id + '-credits.txt', folder), readme.data)
    }
  }
  writeFileSync(new URL(file, folder), data)
}
const cards = STARTERS.map(item => `<a class="design-download" href="designs/${item.file}" download aria-label="下载${item.name}${item.community ? '社区版' : ''}设计包 ZIP">
  <img src="designs/${item.id}.jpg" width="704" height="396" alt="" loading="lazy">
  <span><strong>${item.name}</strong>${item.community ? ' <em>社区版</em>' : ''}<small>${item.style}</small><small>v${item.version} · ${(item.size / 1024 / 1024).toFixed(1)} MB</small></span>
  <b>下载 ZIP ↓</b>
</a>`).join('\n')
const { community, license, id } = WHALE_STARTER
const attribution = `<div class="design-community">
  <h3>小鲸 · 经典鲸鱼娘社区版</h3>
  <p><a href="${community.licenseUrl}">${license}</a> · ${community.terms}</p>
  <ul>${community.credits.map(c => `<li>${c.role} <a href="${c.source}">${c.author} ↗</a></li>`).join('')}</ul>
  <p>原作来源 <a href="${community.source}">${community.source}</a></p>
  <p>非官方同人作品。保留 12 段原动画，新增三幅静态壁纸、三视图、皮肤和像素背景。<a href="designs/${id}-credits.txt">完整署名、修改记录与许可正文 ↗</a></p>
</div>`
const page = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8')
  .replaceAll('{{PET_VERSION}}', petVersion)
  .replace('{{DESIGNS}}', cards)
  .replace('{{COMMUNITY}}', attribution)
  .replace('{{CREDIT}}', '听澜、汐音与演示视频 · 作者 ' + STARTER_AUTHOR + ' · ' + STARTER_LICENSE)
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
