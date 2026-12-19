import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkFfmpegAvailability, resolveFfmpegBinary } from './ffmpeg.ts'
import { startStudio } from './server.ts'
import {
  MAX_VIDEO_BYTES,
  MAX_VIDEO_DURATION_MS,
  VideoLessonError,
  assertVideoLimits,
  isVideoSessionId,
  normalizeProbe,
  sanitizeUploadExtension,
  sessionDirFor,
  videoSessionsRoot,
} from './videoLesson.ts'

const availability = await checkFfmpegAvailability()
const ffmpegAvailable = availability.available

function generateTestVideo(file: string): void {
  const result = spawnSync('ffmpeg', [
    '-y',
    '-f', 'lavfi',
    '-i', 'testsrc=duration=2:size=320x240:rate=10',
    '-f', 'lavfi',
    '-i', 'sine=frequency=1000:duration=2',
    '-pix_fmt', 'yuv420p',
    '-shortest',
    file,
  ], { encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`Не удалось создать тестовое видео: ${result.stderr}`)
  }
}

describe('идентификатор и лимиты видеосессии', () => {
  it('принимает только UUID v4 и не выпускает путь из каталога сессий', () => {
    const id = '123e4567-e89b-42d3-a456-426614174000'
    expect(isVideoSessionId(id)).toBe(true)
    expect(isVideoSessionId('not-a-uuid')).toBe(false)
    expect(isVideoSessionId('../etc/passwd')).toBe(false)
    const root = '/data/video-sessions'
    expect(sessionDirFor(root, id)).toBe(path.resolve(root, id))
    expect(() => sessionDirFor(root, '../lessons')).toThrow(VideoLessonError)
  })

  it('отклоняет недопустимое расширение и traversal в имени файла', () => {
    expect(sanitizeUploadExtension('clip.mp4')).toBe('.mp4')
    expect(sanitizeUploadExtension('clip.MKV')).toBe('.mkv')
    expect(() => sanitizeUploadExtension('clip.avi')).toThrow(VideoLessonError)
    expect(() => sanitizeUploadExtension('../secret.mp4')).toThrow(VideoLessonError)
    expect(() => sanitizeUploadExtension('dir/clip.mp4')).toThrow(VideoLessonError)
  })

  it('нормализует probe и проверяет длительность, размер и контейнер', () => {
    const raw = {
      format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '2.0' },
      streams: [
        { codec_type: 'video', codec_name: 'h264', width: 320, height: 240, avg_frame_rate: '10/1' },
        { codec_type: 'audio', codec_name: 'aac' },
      ],
    }
    expect(normalizeProbe(raw, 1234)).toEqual({
      durationMs: 2000,
      width: 320,
      height: 240,
      fps: 10,
      codec: 'h264',
      hasAudio: true,
      sizeBytes: 1234,
    })
    expect(() => normalizeProbe({ format: { format_name: 'avi', duration: '1' }, streams: raw.streams }, 10)).toThrow(/MKV, MP4, MOV/)
    expect(() => assertVideoLimits({
      durationMs: MAX_VIDEO_DURATION_MS + 1,
      width: 320,
      height: 240,
      fps: 10,
      codec: 'h264',
      hasAudio: false,
      sizeBytes: 10,
    })).toThrow(/2 часов/)
    expect(() => assertVideoLimits({
      durationMs: 1000,
      width: 320,
      height: 240,
      fps: 10,
      codec: 'h264',
      hasAudio: false,
      sizeBytes: MAX_VIDEO_BYTES + 1,
    })).toThrow(VideoLessonError)
  })
})

describe('поиск ffmpeg', () => {
  it('находит бинарники в PATH, если они установлены', async () => {
    const resolved = await resolveFfmpegBinary('ffmpeg')
    if (!ffmpegAvailable) {
      expect(resolved === null || resolved.source === 'path' || resolved.source === 'env').toBe(true)
      return
    }
    expect(resolved?.path).toBeTruthy()
    expect(availability.ffmpeg.version).toBeTruthy()
    expect(availability.ffprobe.version).toBeTruthy()
  })
})

describe.skipIf(!ffmpegAvailable)('видеосессии Studio', () => {
  const root = mkdtemp(path.join(tmpdir(), 'ui-video-lesson-'))
  let lessons = ''
  let base = ''
  let secret = ''
  let origin = ''
  let close: () => Promise<void> = async () => undefined
  let sample = ''

  beforeAll(async () => {
    const dir = await root
    lessons = path.join(dir, 'lessons')
    sample = path.join(dir, 'sample.mp4')
    generateTestVideo(sample)
    const studio = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(dir, 'captures'),
    })
    close = studio.close
    base = studio.url
    secret = studio.secret
    origin = new URL(base).origin
  })

  afterAll(async () => {
    await close()
    await rm(await root, { recursive: true, force: true })
  })

  function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return { 'X-Studio-Secret': secret, Origin: origin, ...extra }
  }

  it('сообщает доступность ffmpeg', async () => {
    const response = await fetch(`${base}api/video-sessions/ffmpeg`)
    expect(response.status).toBe(200)
    const body = await response.json() as { available: boolean; ffmpeg: { version: string | null } }
    expect(body.available).toBe(true)
    expect(body.ffmpeg.version).toBeTruthy()
  })

  it('загружает ролик потоком, отдаёт probe и кадр, затем удаляет временные файлы', async () => {
    const bytes = await readFile(sample)
    const created = await fetch(`${base}api/video-sessions?filename=lesson.mp4`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/octet-stream' }),
      body: bytes,
    })
    expect(created.status).toBe(201)
    const session = await created.json() as {
      id: string
      durationMs: number
      width: number
      height: number
      fps: number
      codec: string
      hasAudio: boolean
      sizeBytes: number
    }
    expect(isVideoSessionId(session.id)).toBe(true)
    expect(session.width).toBe(320)
    expect(session.height).toBe(240)
    expect(session.durationMs).toBeGreaterThan(1000)
    expect(session.durationMs).toBeLessThan(4000)
    expect(session.hasAudio).toBe(true)
    expect(session.sizeBytes).toBe(bytes.length)
    expect(session.codec).toBeTruthy()

    const sessionsRoot = videoSessionsRoot(lessons)
    expect(sessionsRoot.includes(`${path.sep}lessons${path.sep}`)).toBe(false)
    const sessionDir = path.join(sessionsRoot, session.id)
    expect(existsSync(sessionDir)).toBe(true)
    expect(existsSync(path.join(lessons, session.id))).toBe(false)

    const meta = await fetch(`${base}api/video-sessions/${session.id}`)
    expect(meta.status).toBe(200)
    expect(await meta.json()).toMatchObject({ id: session.id, width: 320, height: 240 })

    const frame = await fetch(`${base}api/video-sessions/${session.id}/frame?t=500`)
    expect(frame.status).toBe(200)
    expect(frame.headers.get('content-type')).toBe('image/jpeg')
    const jpeg = Buffer.from(await frame.arrayBuffer())
    expect(jpeg[0]).toBe(0xff)
    expect(jpeg[1]).toBe(0xd8)

    const removed = await fetch(`${base}api/video-sessions/${session.id}`, {
      method: 'DELETE',
      headers: authHeaders(),
    })
    expect(removed.status).toBe(200)
    expect(existsSync(sessionDir)).toBe(false)
    expect((await fetch(`${base}api/video-sessions/${session.id}`)).status).toBe(404)
  })

  it('принимает multipart и отклоняет недопустимый контейнер после probe', async () => {
    const bytes = await readFile(sample)
    const form = new FormData()
    form.append('file', new Blob([bytes], { type: 'video/mp4' }), 'clip.mp4')
    const created = await fetch(`${base}api/video-sessions`, {
      method: 'POST',
      headers: authHeaders(),
      body: form,
    })
    expect(created.status).toBe(201)
    const session = await created.json() as { id: string }
    await fetch(`${base}api/video-sessions/${session.id}`, { method: 'DELETE', headers: authHeaders() })

    const avi = await fetch(`${base}api/video-sessions?filename=clip.avi`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/octet-stream' }),
      body: bytes,
    })
    expect(avi.status).toBe(400)
  })
})

describe.skipIf(ffmpegAvailable)('видеосессии без ffmpeg', () => {
  it('пропускает интеграционные проверки, если ffmpeg недоступен', () => {
    expect(ffmpegAvailable).toBe(false)
    console.info('Пропуск videoLesson: ffmpeg/ffprobe недоступны')
  })
})

describe('превышение размера загрузки', () => {
  it('отвечает 413, если Content-Length больше 2 ГБ', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ui-video-limit-'))
    const lessons = path.join(dir, 'lessons')
    const studio = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(dir, 'captures'),
    })
    try {
      const origin = new URL(studio.url).origin
      const status = await new Promise<number>((resolve, reject) => {
        const request = http.request(`${studio.url}api/video-sessions?filename=big.mp4`, {
          method: 'POST',
          headers: {
            'X-Studio-Secret': studio.secret,
            Origin: origin,
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(MAX_VIDEO_BYTES + 1),
          },
        }, (response) => {
          response.resume()
          resolve(response.statusCode ?? 0)
        })
        request.on('error', reject)
        request.end()
      })
      expect(status).toBe(413)
    } finally {
      await studio.close()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
