import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PNG } from 'pngjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkFfmpegAvailability, resolveFfmpegBinary } from './ffmpeg.ts'
import { openPackage } from '../package/lessonPackage.ts'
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
  uploadFilenameOf,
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

function generateSceneVideo(file: string): void {
  const result = spawnSync('ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=0xcc3333:s=320x240:d=2.4:r=10,drawbox=x=120:y=40:w=20:h=20:color=white:t=fill',
    '-f', 'lavfi', '-i', 'color=c=0x33cc33:s=320x240:d=2.4:r=10,drawbox=x=120:y=40:w=20:h=20:color=white:t=fill',
    '-f', 'lavfi', '-i', 'color=c=0x3333cc:s=320x240:d=2.4:r=10,drawbox=x=120:y=40:w=20:h=20:color=white:t=fill',
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p',
    file,
  ], { encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`Не удалось создать ролик со сменой экранов: ${result.stderr}`)
  }
}

function pixelAt(pngBytes: Buffer, x: number, y: number): { r: number; g: number; b: number } {
  const png = PNG.sync.read(pngBytes)
  const idx = (png.width * y + x) << 2
  return { r: png.data[idx] ?? 0, g: png.data[idx + 1] ?? 0, b: png.data[idx + 2] ?? 0 }
}

async function readSseUntilSettled(url: string, timeoutMs = 30_000): Promise<Array<{ phase: string; frames?: { index: number; tMs: number }[]; error?: string }>> {
  const response = await fetch(url)
  if (!response.ok || !response.body) throw new Error(`SSE ${response.status}`)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const events: Array<{ phase: string; frames?: { index: number; tMs: number }[]; error?: string }> = []
  const started = Date.now()
  let buffer = ''
  while (Date.now() - started < timeoutMs) {
    const chunk = await Promise.race([
      reader.read(),
      new Promise<{ done: true; value: undefined }>((resolve) => {
        setTimeout(() => resolve({ done: true, value: undefined }), Math.max(50, timeoutMs - (Date.now() - started)))
      }),
    ])
    if (chunk.done && !chunk.value) break
    buffer += decoder.decode(chunk.value, { stream: true })
    const parts = buffer.split('\n\n')
    buffer = parts.pop() ?? ''
    for (const part of parts) {
      const line = part.split('\n').find((item) => item.startsWith('data: '))
      if (!line) continue
      const event = JSON.parse(line.slice(6)) as { phase: string; frames?: { index: number; tMs: number }[]; error?: string }
      events.push(event)
      if (event.phase === 'done' || event.phase === 'error' || event.phase === 'cancelled') {
        await reader.cancel().catch(() => undefined)
        return events
      }
    }
    if (chunk.done) break
  }
  throw new Error(`SSE не завершился: ${JSON.stringify(events)}`)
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

  it('читает имя файла из percent-encoded заголовка X-Filename', () => {
    const request = { headers: { 'x-filename': encodeURIComponent('секретный ролик.mp4') } } as unknown as http.IncomingMessage
    const url = new URL('http://127.0.0.1/api/video-sessions')
    expect(uploadFilenameOf(request, url)).toBe('секретный ролик.mp4')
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

describe.skipIf(!ffmpegAvailable)('нарезка видео, маски и создание урока', () => {
  const root = mkdtemp(path.join(tmpdir(), 'ui-video-slice-'))
  let lessons = ''
  let base = ''
  let secret = ''
  let origin = ''
  let close: () => Promise<void> = async () => undefined
  let sample = ''

  beforeAll(async () => {
    const dir = await root
    lessons = path.join(dir, 'lessons')
    sample = path.join(dir, 'scenes.mp4')
    generateSceneVideo(sample)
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

  async function uploadSample(): Promise<{ id: string; durationMs: number }> {
    const bytes = await readFile(sample)
    const created = await fetch(`${base}api/video-sessions?filename=lesson-source.mp4`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/octet-stream' }),
      body: bytes,
    })
    expect(created.status).toBe(201)
    return await created.json() as { id: string; durationMs: number }
  }

  it('нарезает устойчивые кадры, шлёт SSE и применяет crop с интервальной маской', async () => {
    const session = await uploadSample()
    const range = { startMs: 0, endMs: Math.min(session.durationMs, 7000) }
    const crop = { x: 20, y: 10, width: 200, height: 120 }
    const masks = [
      { x: 40, y: 30, width: 50, height: 24, mode: 'fill' as const },
      { x: 120, y: 40, width: 40, height: 20, mode: 'blur' as const, startMs: 2400, endMs: 4700 },
    ]
    const sse = readSseUntilSettled(`${base}api/video-sessions/${session.id}/events`)
    const sliced = await fetch(`${base}api/video-sessions/${session.id}/slice`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ range, crop, masks, sensitivity: 700, maxFrames: 100 }),
    })
    expect(sliced.status).toBe(202)
    const events = await sse
    expect(events.some((event) => event.phase === 'analyzing')).toBe(true)
    expect(events.some((event) => event.phase === 'extracting')).toBe(true)
    const done = events.find((event) => event.phase === 'done')
    expect(done?.frames?.length).toBeGreaterThanOrEqual(2)
    expect(done?.frames?.length).toBeLessThanOrEqual(3)
    expect(done?.frames?.[0]).toMatchObject({ index: 0 })

    const extracted = await fetch(`${base}api/video-sessions/${session.id}/frames/0`)
    expect(extracted.status).toBe(200)
    expect(extracted.headers.get('content-type')).toBe('image/png')
    const firstPng = Buffer.from(await extracted.arrayBuffer())
    const first = PNG.sync.read(firstPng)
    expect(first.width).toBe(200)
    expect(first.height).toBe(120)
    const fillPixel = pixelAt(firstPng, 40 - 20, 30 - 10)
    expect(fillPixel.r).toBeLessThan(20)
    expect(fillPixel.g).toBeLessThan(20)
    expect(fillPixel.b).toBeLessThan(20)

    const outside = await fetch(`${base}api/video-sessions/${session.id}/frame`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ tMs: 800, crop, masks }),
    })
    expect(outside.status).toBe(200)
    const outsidePng = Buffer.from(await outside.arrayBuffer())
    const outsideBlur = pixelAt(outsidePng, 130 - 20, 50 - 10)
    expect(outsideBlur.r).toBeGreaterThan(180)
    expect(outsideBlur.g).toBeGreaterThan(180)
    expect(outsideBlur.b).toBeGreaterThan(180)

    const inside = await fetch(`${base}api/video-sessions/${session.id}/frame`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ tMs: 3200, crop, masks }),
    })
    expect(inside.status).toBe(200)
    const insidePng = Buffer.from(await inside.arrayBuffer())
    const insideBlur = pixelAt(insidePng, 130 - 20, 50 - 10)
    expect(insideBlur.r).toBeLessThan(outsideBlur.r - 15)
    expect(Math.abs(insideBlur.g - outsideBlur.g) + Math.abs(insideBlur.r - outsideBlur.r)).toBeGreaterThan(20)

    await fetch(`${base}api/video-sessions/${session.id}`, { method: 'DELETE', headers: authHeaders() })
  })

  it('создаёт урок из скриншотов, чистит временное видео и не кладёт секреты в zip', async () => {
    const session = await uploadSample()
    const range = { startMs: 0, endMs: Math.min(session.durationMs, 7000) }
    const crop = { x: 16, y: 12, width: 240, height: 160 }
    const masks = [
      { x: 30, y: 24, width: 36, height: 18, mode: 'fill' as const },
      { x: 90, y: 28, width: 32, height: 16, mode: 'blur' as const, startMs: 2500, endMs: 4600 },
    ]
    const sse = readSseUntilSettled(`${base}api/video-sessions/${session.id}/events`)
    const sliced = await fetch(`${base}api/video-sessions/${session.id}/slice`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ range, crop, masks, minStableMs: 700 }),
    })
    expect(sliced.status).toBe(202)
    const events = await sse
    const done = events.find((event) => event.phase === 'done')
    expect(done?.frames?.length).toBeGreaterThanOrEqual(2)
    const timestamps = [
      ...(done?.frames ?? []).map((frame) => frame.tMs),
      3600,
    ]
    const created = await fetch(`${base}api/video-sessions/${session.id}/lesson`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        title: 'Урок из видео',
        courseId: 'course-video',
        containsSensitiveData: true,
        frameTimestampsMs: timestamps,
        range,
        crop,
        masks,
      }),
    })
    expect(created.status).toBe(201)
    const lesson = await created.json() as {
      id: string
      meta: {
        sourceKind?: string
        containsSensitiveData?: boolean
        courseId?: string
        importSource?: {
          kind: string
          fileName?: string
          range: { startMs: number; endMs: number }
          crop?: { width: number; height: number }
          masks?: unknown[]
          frameTimestampsMs: number[]
        }
      }
      screens: unknown[]
    }
    expect(lesson.meta.sourceKind).toBe('screenshots')
    expect(lesson.meta.containsSensitiveData).toBe(true)
    expect(lesson.meta.courseId).toBe('course-video')
    expect(lesson.meta.importSource).toMatchObject({
      kind: 'video',
      fileName: 'lesson-source.mp4',
      range,
      frameTimestampsMs: timestamps,
    })
    expect(lesson.meta.importSource?.masks?.length).toBe(2)
    expect(lesson.screens).toHaveLength(timestamps.length)

    const sessionDir = path.join(videoSessionsRoot(lessons), session.id)
    expect(existsSync(sessionDir)).toBe(false)
    expect(existsSync(path.join(lessons, lesson.id, 'lesson.json'))).toBe(true)
    expect(existsSync(path.join(lessons, lesson.id, 'source.mp4'))).toBe(false)

    const packed = await fetch(`${base}api/lessons/${lesson.id}/package`)
    expect(packed.status).toBe(200)
    const archive = openPackage(new Uint8Array(await packed.arrayBuffer()))
    const names = [...archive.files.keys()]
    expect(names.some((name) => /\.(?:mp4|mkv|mov|webm)$/i.test(name))).toBe(false)
    expect(archive.lesson.meta.importSource?.fileName).toBeUndefined()
    expect(archive.lesson.meta.importSource?.masks).toBeUndefined()
    expect(archive.lesson.meta.importSource?.frameTimestampsMs).toEqual(timestamps)
    const lessonJson = JSON.parse(new TextDecoder().decode(archive.files.get('lesson.json'))) as {
      meta: { importSource?: { fileName?: string; masks?: unknown } }
    }
    expect(lessonJson.meta.importSource?.fileName).toBeUndefined()
    expect(lessonJson.meta.importSource?.masks).toBeUndefined()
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
