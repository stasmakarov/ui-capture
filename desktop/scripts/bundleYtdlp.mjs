import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const outDir = path.join(desktop, 'ytdlp')
const RELEASE = '2026.12.12'
const BASE_URL = `https://github.com/yt-dlp/yt-dlp/releases/download/${RELEASE}`

const ARTIFACTS = {
  'yt-dlp.exe': {
    file: 'yt-dlp.exe',
    sha256: '4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6',
  },
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function isPeExecutable(bytes) {
  return bytes.length > 2 && bytes[0] === 0x4d && bytes[1] === 0x5a
}

async function download(name) {
  const url = `${BASE_URL}/${name}`
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) {
    throw new Error(`Не удалось скачать ${url}: HTTP ${response.status}`)
  }
  return Buffer.from(await response.arrayBuffer())
}

async function ensureArtifact(name, spec) {
  const dest = path.join(outDir, spec.file)
  if (existsSync(dest)) {
    const current = readFileSync(dest)
    if (sha256(current) === spec.sha256 && isPeExecutable(current)) {
      console.log(`yt-dlp bundle: ${spec.file} уже на месте`)
      return
    }
  }
  console.log(`yt-dlp bundle: скачиваю ${name}`)
  const bytes = await download(name)
  const digest = sha256(bytes)
  if (digest !== spec.sha256) {
    throw new Error(`Контрольная сумма ${name} не совпала: ${digest}`)
  }
  if (!isPeExecutable(bytes)) {
    throw new Error(`${name} не похож на исполняемый файл Windows`)
  }
  writeFileSync(dest, bytes)
  try {
    chmodSync(dest, 0o755)
  } catch {
    /* Windows не требует бит исполнения */
  }
}

mkdirSync(outDir, { recursive: true })

for (const [name, spec] of Object.entries(ARTIFACTS)) {
  await ensureArtifact(name, spec)
}

writeFileSync(path.join(outDir, 'NOTICE.txt'), [
  'yt-dlp binary bundled with uitrainer Studio for Windows.',
  `Source: ${BASE_URL}`,
  'yt-dlp is released under the Unlicense.',
  'See https://github.com/yt-dlp/yt-dlp',
  '',
].join('\n'))

console.log(`yt-dlp bundle: готово (${outDir})`)
