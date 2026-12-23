import * as esbuild from 'esbuild'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const extensionDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.dirname(extensionDir)
const outdir = path.join(extensionDir, 'unpacked')

const inpage = spawnSync(process.execPath, [path.join(root, 'tools/capture/buildInpage.mjs')], {
  cwd: root,
  stdio: 'inherit',
})
if (inpage.status !== 0) process.exit(inpage.status ?? 1)

rmSync(outdir, { recursive: true, force: true })
mkdirSync(outdir, { recursive: true })

await esbuild.build({
  entryPoints: [path.join(extensionDir, 'src/background.ts')],
  outfile: path.join(outdir, 'background.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome109',
  logLevel: 'info',
})

await esbuild.build({
  entryPoints: [path.join(extensionDir, 'src/popup.ts')],
  outfile: path.join(outdir, 'popup.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome109',
  logLevel: 'info',
})

const require = createRequire(import.meta.url)
const tsxCli = path.join(path.dirname(require.resolve('tsx/package.json')), 'dist', 'cli.mjs')
if (!existsSync(tsxCli)) {
  console.error('Не найден локальный tsx для сборки recorder.js')
  process.exit(1)
}
const recorder = spawnSync(process.execPath, [tsxCli, path.join(extensionDir, 'printRecorder.ts')], {
  cwd: root,
  encoding: 'utf8',
})
if (recorder.status !== 0) {
  process.stderr.write(recorder.stderr || recorder.stdout || 'Не удалось собрать recorder.js\n')
  process.exit(recorder.status ?? 1)
}

writeFileSync(path.join(outdir, 'recorder.js'), recorder.stdout)
copyFileSync(path.join(root, 'dist-inpage/inpage.js'), path.join(outdir, 'inpage.js'))
copyFileSync(path.join(extensionDir, 'manifest.json'), path.join(outdir, 'manifest.json'))
copyFileSync(path.join(extensionDir, 'popup.html'), path.join(outdir, 'popup.html'))
copyFileSync(path.join(extensionDir, 'popup.css'), path.join(outdir, 'popup.css'))

const manifest = JSON.parse(readFileSync(path.join(outdir, 'manifest.json'), 'utf8'))
if (manifest.manifest_version !== 3) {
  console.error('Ожидался Manifest V3')
  process.exit(1)
}
console.log(`Расширение собрано: ${outdir}`)
