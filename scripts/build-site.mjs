// Build the project page (site/) into _site/ for GitHub Pages: the page and
// its style copied, the script bundled with our own pixel animation code.
// The page's 真人桌宠 download buttons get its version (`petVersion` in
// body/package.json), so they point at that version's release `pet-v<it>`.
// Runs the same on macOS, Windows and Linux.
import { build } from 'esbuild'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const out = new URL('../_site/', import.meta.url)
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const { petVersion } = JSON.parse(readFileSync(new URL('../body/package.json', import.meta.url), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(petVersion ?? '')) throw new Error(`body/package.json: petVersion is not x.y.z: ${petVersion}`)
const page = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8').replaceAll('{{PET_VERSION}}', petVersion)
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
