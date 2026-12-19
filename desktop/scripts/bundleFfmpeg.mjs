import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const outDir = path.join(desktop, 'ffmpeg')
const RELEASE = 'b6.1.1'
const BASE_URL = `https://github.com/eugeneware/ffmpeg-static/releases/download/${RELEASE}`

/** Статические сборки ffmpeg 6.1.1 / ffprobe из релизов ffmpeg-static (Windows x64 для desktop). */
const ARTIFACTS = {
  'ffmpeg-win32-x64': {
    file: 'ffmpeg.exe',
    sha256: '04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00',
  },
  'ffprobe-win32-x64': {
    file: 'ffprobe.exe',
    sha256: '3a7e2dc003dc2cd1472827e4c7c4f056ae1ae0ae7c5bbc580c99b49827351ba4',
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
      console.log(`ffmpeg bundle: ${spec.file} уже на месте`)
      return
    }
  }
  console.log(`ffmpeg bundle: скачиваю ${name}`)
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
  'ffmpeg and ffprobe binaries bundled with uitrainer Studio for Windows.',
  `Source: ${BASE_URL}`,
  'These binaries are redistributed under the FFmpeg license (GPL/LGPL, depending on the build).',
  'See https://ffmpeg.org/legal.html and the ffmpeg-static release notes.',
  '',
].join('\n'))

console.log(`ffmpeg bundle: готово (${outDir})`)
