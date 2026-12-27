import { spawnSync } from 'node:child_process'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { crc32 } from '../package/zipStore.ts'
import { checkFfmpegAvailability } from './ffmpeg.ts'
import { startStudio } from './server.ts'

process.env.UITRAINER_ALLOW_LOOPBACK_DOWNLOAD = '1'
process.env.UITRAINER_YTDLP_AUTO_DOWNLOAD = '0'

const availability = await checkFfmpegAvailability()
const ffmpegAvailable = availability.available

function minimalPng(width: number, height: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const chunk = Buffer.alloc(25)
  chunk.writeUInt32BE(13, 0)
  chunk.write('IHDR', 4)
  chunk.writeUInt32BE(width, 8)
  chunk.writeUInt32BE(height, 12)
  chunk[16] = 8
  chunk[17] = 2
  chunk.writeUInt32BE(0, 21)
  return Buffer.concat([signature, chunk])
}

function buildZip(entries: { path: string; bytes: Buffer }[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8')
    const compressed = deflateRawSync(entry.bytes)
    const crc = crc32(entry.bytes)
    const local = Buffer.alloc(30 + name.length + compressed.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(entry.bytes.length, 22)
    local.writeUInt16LE(name.length, 26)
    name.copy(local, 30)
    compressed.copy(local, 30 + name.length)
    locals.push(local)
    const central = Buffer.alloc(46 + name.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(entry.bytes.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    name.copy(central, 46)
    centrals.push(central)
    offset += local.length
  }
  const centralDir = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralDir.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, centralDir, end])
}

function generateTestVideo(file: string): void {
  const result = spawnSync(availability.ffmpeg.path ?? 'ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x240:d=1:r=10',
    '-pix_fmt', 'yuv420p',
    file,
  ], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(result.stderr)
}

async function waitForSession(base: string, id: string): Promise<Record<string, unknown>> {
  for (let i = 0; i < 50; i += 1) {
    const response = await fetch(`${base}api/video-sessions/${id}`)
    const body = await response.json() as Record<string, unknown>
    if (body.status === 'ready' || body.status === 'error') return body
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('Сессия не стала готовой')
}

describe('уроки по URL', () => {
  const rootPromise = mkdtemp(path.join(tmpdir(), 'ui-url-lesson-'))
  let root = ''
  let lessons = ''
  let base = ''
  let secret = ''
  let origin = ''
  let close: () => Promise<void> = async () => undefined
  let fileBase = ''
  let closeFiles: () => Promise<void> = async () => undefined
  const pngA = minimalPng(12, 10)
  const pngB = minimalPng(8, 6)
  const zip = buildZip([
    { path: '2.png', bytes: pngA },
    { path: '10.png', bytes: pngB },
  ])
  let videoBytes = Buffer.alloc(0)

  beforeAll(async () => {
    root = await rootPromise
    lessons = path.join(root, 'lessons')
    if (ffmpegAvailable) {
      const videoPath = path.join(root, 'clip.mp4')
      generateTestVideo(videoPath)
      videoBytes = await readFile(videoPath)
    }
    const files = createServer((request: IncomingMessage, response: ServerResponse) => {
      if (request.url === '/a.png') {
        response.writeHead(200, { 'Content-Type': 'image/png' })
        response.end(pngA)
        return
      }
      if (request.url === '/b.png') {
        response.writeHead(200, { 'Content-Type': 'image/png' })
        response.end(pngB)
        return
      }
      if (request.url === '/pack.zip') {
        response.writeHead(200, { 'Content-Type': 'application/zip' })
        response.end(zip)
        return
      }
      if (request.url === '/clip.mp4') {
        response.writeHead(200, { 'Content-Type': 'video/mp4' })
        response.end(videoBytes)
        return
      }
      response.writeHead(404)
      response.end()
    })
    await new Promise<void>((resolve) => files.listen(0, '127.0.0.1', resolve))
    const address = files.address()
    const port = typeof address === 'object' && address ? address.port : 0
    fileBase = `http://127.0.0.1:${port}`
    closeFiles = () => new Promise((resolve, reject) => files.close((error) => error ? reject(error) : resolve()))

    const studio = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(root, 'captures'),
    })
    close = studio.close
    base = studio.url
    secret = studio.secret
    origin = new URL(base).origin
  })

  afterAll(async () => {
    await close()
    await closeFiles()
    await rm(root, { recursive: true, force: true })
    delete process.env.UITRAINER_ALLOW_LOOPBACK_DOWNLOAD
    delete process.env.UITRAINER_YTDLP_AUTO_DOWNLOAD
  })

  function authHeaders(): Record<string, string> {
    return { 'X-Studio-Secret': secret, Origin: origin, 'Content-Type': 'application/json' }
  }

  it('создаёт урок из нескольких прямых ссылок на картинки', async () => {
    const created = await fetch(`${base}api/lessons/from-screenshots-url`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        title: 'Урок по ссылкам',
        urls: `${fileBase}/b.png\n${fileBase}/a.png`,
      }),
    })
    expect(created.status).toBe(201)
    const lesson = await created.json() as { screens: { viewport: { width: number } }[] }
    expect(lesson.screens.map((screen) => screen.viewport.width)).toEqual([8, 12])
  })

  it('создаёт урок из zip по ссылке', async () => {
    const created = await fetch(`${base}api/lessons/from-screenshots-url`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        title: 'Урок из архива по ссылке',
        url: `${fileBase}/pack.zip`,
      }),
    })
    expect(created.status).toBe(201)
    const payload = await created.json() as { lesson: { screens: unknown[] }; imported: number }
    expect(payload.imported).toBe(2)
    expect(payload.lesson.screens).toHaveLength(2)
  })

  it('отклоняет локальные ссылки без тестового флага на уровне валидации протокола', async () => {
    const created = await fetch(`${base}api/lessons/from-screenshots-url`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ title: 'Плохая ссылка', url: 'file:///etc/passwd' }),
    })
    expect(created.status).toBe(400)
  })

  it.skipIf(!ffmpegAvailable)('создаёт видеосессию по прямой ссылке', async () => {
    const started = await fetch(`${base}api/video-sessions/from-url`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ url: `${fileBase}/clip.mp4` }),
    })
    expect(started.status).toBe(202)
    const session = await started.json() as { id: string }
    const ready = await waitForSession(base, session.id)
    expect(ready.status).toBe('ready')
    expect(ready.width).toBe(320)
    expect(ready.height).toBe(240)
    await fetch(`${base}api/video-sessions/${session.id}`, { method: 'DELETE', headers: authHeaders() })
  })
})
