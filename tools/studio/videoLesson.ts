import { randomUUID } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import type http from 'node:http'
import path from 'node:path'
import { finished } from 'node:stream/promises'
import {
  FfmpegError,
  checkFfmpegAvailability,
  killTrackedFfmpegProcesses,
  probeMediaFile,
  requireFfmpegBinaries,
  runBinary,
  type FfmpegAvailability,
  type FfmpegResolveOptions,
} from './ffmpeg.ts'
import { log } from './log.ts'
import { hasDotSegment, isInsideRoot } from './safePath.ts'

export const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024
export const MAX_VIDEO_DURATION_MS = 7_200_000
export const MAX_VIDEO_WIDTH = 3840
export const MAX_VIDEO_HEIGHT = 2160
export const MAX_VIDEO_SESSIONS = 2
export const VIDEO_SESSION_TTL_MS = 2 * 60 * 60 * 1000
export const VIDEO_SESSION_SWEEP_MS = 60_000
export const ALLOWED_VIDEO_EXTENSIONS = ['.mkv', '.mp4', '.mov', '.webm'] as const

const ALLOWED_FORMAT_NAMES = new Set(['matroska', 'webm', 'mov', 'mp4'])
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const PREVIEW_TIMEOUT_MS = 30_000
const PROBE_TIMEOUT_MS = 30_000

export class VideoLessonError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'VideoLessonError'
    this.status = status
  }
}

export type VideoProbeMetadata = {
  durationMs: number
  width: number
  height: number
  fps: number
  codec: string
  hasAudio: boolean
  sizeBytes: number
}

export type VideoSessionStatus = 'uploading' | 'ready' | 'error'

export type VideoSessionPublic = VideoProbeMetadata & {
  id: string
  status: VideoSessionStatus
}

type VideoSession = {
  id: string
  dir: string
  sourceFile: string
  status: VideoSessionStatus
  createdAt: number
  lastAccessAt: number
  abort: AbortController
  probe: VideoProbeMetadata | null
}

type ProbeStream = {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
  avg_frame_rate?: string
  r_frame_rate?: string
  duration?: string
}

type ProbeFormat = {
  format_name?: string
  duration?: string
  size?: string
}

type ProbeJson = {
  streams?: ProbeStream[]
  format?: ProbeFormat
}

let sessionsRoot = ''
let lessonsDirRef = ''
let resolveOptions: FfmpegResolveOptions = {}
const sessions = new Map<string, VideoSession>()
let sweepTimer: ReturnType<typeof setInterval> | null = null

export function isVideoSessionId(value: string): boolean {
  return SESSION_ID.test(value)
}

export function videoSessionsRoot(lessonsDir: string): string {
  return path.join(path.dirname(lessonsDir), 'video-sessions')
}

export function sessionDirFor(root: string, sessionId: string): string {
  if (!isVideoSessionId(sessionId)) throw new VideoLessonError(400, 'Некорректный идентификатор сессии')
  const dir = path.resolve(root, sessionId)
  if (!isInsideRoot(root, dir) || hasDotSegment(root, dir) || path.basename(dir) !== sessionId) {
    throw new VideoLessonError(400, 'Некорректный идентификатор сессии')
  }
  return dir
}

function sourceFileFor(dir: string, ext: string): string {
  const safeExt = ALLOWED_VIDEO_EXTENSIONS.includes(ext as typeof ALLOWED_VIDEO_EXTENSIONS[number]) ? ext : '.bin'
  const file = path.resolve(dir, `source${safeExt}`)
  if (!isInsideRoot(dir, file) || hasDotSegment(dir, file)) {
    throw new VideoLessonError(400, 'Некорректный путь сессии')
  }
  return file
}

function touch(session: VideoSession): void {
  session.lastAccessAt = Date.now()
}

function publicSession(session: VideoSession): VideoSessionPublic {
  if (!session.probe) throw new VideoLessonError(409, 'Сессия ещё не готова')
  return { id: session.id, status: session.status, ...session.probe }
}

export function parseFrameRate(value: string | undefined): number {
  if (!value || value === '0/0') return 0
  const parts = value.split('/')
  const num = Number(parts[0])
  const den = parts.length > 1 ? Number(parts[1]) : 1
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return 0
  return Math.round((num / den) * 1000) / 1000
}

export function allowedContainer(formatName: string | undefined): boolean {
  if (!formatName) return false
  return formatName.split(',').map((part) => part.trim().toLowerCase()).some((part) => ALLOWED_FORMAT_NAMES.has(part))
}

export function normalizeProbe(raw: unknown, sizeBytes: number): VideoProbeMetadata {
  const probe = (raw ?? {}) as ProbeJson
  if (!allowedContainer(probe.format?.format_name)) {
    throw new VideoLessonError(400, 'Допустимы только контейнеры MKV, MP4, MOV и WebM')
  }
  const video = (probe.streams ?? []).find((stream) => stream.codec_type === 'video')
  if (!video) throw new VideoLessonError(400, 'В файле нет видеодорожки')
  const width = Number(video.width)
  const height = Number(video.height)
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new VideoLessonError(400, 'Не удалось определить разрешение видео')
  }
  const durationSec = Number(probe.format?.duration ?? video.duration)
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new VideoLessonError(400, 'Не удалось определить длительность видео')
  }
  const durationMs = Math.round(durationSec * 1000)
  const fps = parseFrameRate(video.avg_frame_rate) || parseFrameRate(video.r_frame_rate)
  const codec = typeof video.codec_name === 'string' && video.codec_name ? video.codec_name : 'unknown'
  const hasAudio = (probe.streams ?? []).some((stream) => stream.codec_type === 'audio')
  const metadata: VideoProbeMetadata = { durationMs, width, height, fps, codec, hasAudio, sizeBytes }
  assertVideoLimits(metadata)
  return metadata
}

export function assertVideoLimits(metadata: VideoProbeMetadata): void {
  if (metadata.sizeBytes > MAX_VIDEO_BYTES) {
    throw new VideoLessonError(413, 'Размер видео не больше 2 ГБ')
  }
  if (metadata.durationMs > MAX_VIDEO_DURATION_MS) {
    throw new VideoLessonError(400, 'Длительность видео не больше 2 часов')
  }
  const longSide = Math.max(metadata.width, metadata.height)
  const shortSide = Math.min(metadata.width, metadata.height)
  if (longSide > MAX_VIDEO_WIDTH || shortSide > MAX_VIDEO_HEIGHT) {
    throw new VideoLessonError(400, 'Разрешение видео не больше 3840×2160')
  }
}

export function sanitizeUploadExtension(filename: string | undefined): string | null {
  if (!filename) return null
  const normalized = filename.replace(/\\/g, '/')
  if (!normalized || normalized.includes('\0') || normalized.includes('..') || normalized.includes('/')) {
    throw new VideoLessonError(400, 'Некорректное имя файла')
  }
  const ext = path.extname(normalized).toLowerCase()
  if (!ext) return null
  if (!ALLOWED_VIDEO_EXTENSIONS.includes(ext as typeof ALLOWED_VIDEO_EXTENSIONS[number])) {
    throw new VideoLessonError(400, 'Допустимы только файлы MKV, MP4, MOV и WebM')
  }
  return ext
}

function headerValue(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim()
  return undefined
}

function filenameFromContentDisposition(header: string | undefined): string | undefined {
  if (!header) return undefined
  const utf = header.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf?.[1]) {
    try {
      return decodeURIComponent(utf[1])
    } catch {
      throw new VideoLessonError(400, 'Некорректное имя файла')
    }
  }
  const quoted = header.match(/filename="([^"]*)"/i)
  if (quoted?.[1] !== undefined) return quoted[1]
  const plain = header.match(/filename=([^;]+)/i)
  return plain?.[1]?.trim()
}

export function uploadFilenameOf(request: http.IncomingMessage, url: URL): string | undefined {
  return headerValue(request.headers['x-filename'])
    ?? headerValue(request.headers['x-file-name'])
    ?? filenameFromContentDisposition(headerValue(request.headers['content-disposition']))
    ?? url.searchParams.get('filename')
    ?? url.searchParams.get('name')
    ?? undefined
}

function contentLengthOf(request: http.IncomingMessage): number | null {
  const raw = headerValue(request.headers['content-length'])
  if (!raw) return null
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) throw new VideoLessonError(400, 'Некорректный Content-Length')
  return value
}

async function writeProbeJson(session: VideoSession, metadata: VideoProbeMetadata): Promise<void> {
  const file = path.join(session.dir, 'probe.json')
  if (!isInsideRoot(session.dir, file)) throw new VideoLessonError(400, 'Некорректный путь сессии')
  await writeFile(file, JSON.stringify(metadata, null, 2))
}

async function destroySessionFiles(session: VideoSession): Promise<void> {
  session.abort.abort()
  killTrackedFfmpegProcesses(session.id)
  sessions.delete(session.id)
  if (session.dir && isInsideRoot(sessionsRoot, session.dir)) {
    await rm(session.dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

function ensureRoot(): string {
  if (!sessionsRoot) throw new VideoLessonError(500, 'Хранилище видеосессий не настроено')
  return sessionsRoot
}

async function createSessionDir(ext: string | null): Promise<VideoSession> {
  if (sessions.size >= MAX_VIDEO_SESSIONS) {
    throw new VideoLessonError(429, 'Одновременно можно открыть не больше двух видеосессий')
  }
  const root = ensureRoot()
  await mkdir(root, { recursive: true })
  const id = randomUUID()
  const dir = sessionDirFor(root, id)
  await mkdir(dir, { recursive: false })
  const session: VideoSession = {
    id,
    dir,
    sourceFile: sourceFileFor(dir, ext ?? '.bin'),
    status: 'uploading',
    createdAt: Date.now(),
    lastAccessAt: Date.now(),
    abort: new AbortController(),
    probe: null,
  }
  sessions.set(id, session)
  return session
}

async function streamToFile(
  request: http.IncomingMessage,
  dest: string,
  limit: number,
  session: VideoSession,
): Promise<number> {
  const declared = contentLengthOf(request)
  if (declared !== null && declared > limit) {
    request.resume()
    throw new VideoLessonError(413, 'Размер видео не больше 2 ГБ')
  }
  await mkdir(path.dirname(dest), { recursive: true })
  const output = createWriteStream(dest)
  let size = 0
  try {
    for await (const chunk of request) {
      if (session.abort.signal.aborted) throw new VideoLessonError(499, 'Загрузка отменена')
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > limit) {
        throw new VideoLessonError(413, 'Размер видео не больше 2 ГБ')
      }
      if (!output.write(buffer)) {
        await new Promise<void>((resolve, reject) => {
          output.once('drain', resolve)
          output.once('error', reject)
        })
      }
    }
    output.end()
    await finished(output)
    return size
  } catch (error) {
    output.destroy()
    await rm(dest, { force: true }).catch(() => undefined)
    throw error
  }
}

function multipartBoundary(contentType: string): string {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i)
  const boundary = (match?.[1] ?? match?.[2] ?? '').trim()
  if (!boundary) throw new VideoLessonError(400, 'В multipart нет boundary')
  return boundary
}

type MultipartFileResult = {
  filename: string | undefined
  sizeBytes: number
}

async function streamMultipartFile(
  request: http.IncomingMessage,
  destForExt: (ext: string | null) => string,
  session: VideoSession,
): Promise<MultipartFileResult> {
  const contentType = headerValue(request.headers['content-type']) ?? ''
  const boundary = multipartBoundary(contentType)
  const declared = contentLengthOf(request)
  if (declared !== null && declared > MAX_VIDEO_BYTES + 8 * 1024 * 1024) {
    request.resume()
    throw new VideoLessonError(413, 'Размер видео не больше 2 ГБ')
  }

  const delimiter = Buffer.from(`--${boundary}`)
  const headerSep = Buffer.from('\r\n\r\n')
  let buffer = Buffer.alloc(0)
  let stage: 'preamble' | 'headers' | 'body' | 'done' = 'preamble'
  let filename: string | undefined
  let dest = ''
  let output: ReturnType<typeof createWriteStream> | null = null
  let size = 0
  let fileSeen = false
  let total = 0

  const ensureOutput = async (name: string | undefined) => {
    const ext = sanitizeUploadExtension(name)
    dest = destForExt(ext)
    session.sourceFile = dest
    output = createWriteStream(dest)
  }

  const writeBody = async (chunk: Buffer) => {
    if (!output) throw new VideoLessonError(400, 'В запросе нет файла')
    size += chunk.length
    if (size > MAX_VIDEO_BYTES) throw new VideoLessonError(413, 'Размер видео не больше 2 ГБ')
    if (!output.write(chunk)) {
      await new Promise<void>((resolve, reject) => {
        output?.once('drain', resolve)
        output?.once('error', reject)
      })
    }
  }

  try {
    for await (const chunk of request) {
      if (session.abort.signal.aborted) throw new VideoLessonError(499, 'Загрузка отменена')
      const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += piece.length
      if (total > MAX_VIDEO_BYTES + 8 * 1024 * 1024) {
        throw new VideoLessonError(413, 'Размер видео не больше 2 ГБ')
      }
      buffer = Buffer.concat([buffer, piece])

      while (stage !== 'done') {
        if (stage === 'preamble') {
          const start = buffer.indexOf(delimiter)
          if (start < 0) {
            if (buffer.length > delimiter.length) buffer = buffer.subarray(buffer.length - delimiter.length)
            break
          }
          buffer = buffer.subarray(start + delimiter.length)
          if (buffer.length >= 2 && buffer[0] === 0x2d && buffer[1] === 0x2d) {
            stage = 'done'
            break
          }
          if (buffer.length >= 2 && buffer[0] === 0x0d && buffer[1] === 0x0a) buffer = buffer.subarray(2)
          stage = 'headers'
          continue
        }
        if (stage === 'headers') {
          const split = buffer.indexOf(headerSep)
          if (split < 0) break
          const headerText = buffer.subarray(0, split).toString('utf8')
          buffer = buffer.subarray(split + headerSep.length)
          const disposition = headerText.split('\r\n').find((line) => line.toLowerCase().startsWith('content-disposition:'))
          const partName = disposition?.match(/name="([^"]+)"/i)?.[1]
          const partFile = filenameFromContentDisposition(disposition)
          if (partFile || partName === 'file' || partName === 'video') {
            if (fileSeen) throw new VideoLessonError(400, 'Ожидается один видеофайл')
            filename = partFile
            sanitizeUploadExtension(filename)
            fileSeen = true
            await ensureOutput(filename)
            stage = 'body'
          } else {
            stage = 'body'
          }
          continue
        }
        if (stage === 'body') {
          const next = buffer.indexOf(Buffer.concat([Buffer.from('\r\n'), delimiter]))
          if (next < 0) {
            const keep = delimiter.length + 4
            if (buffer.length > keep) {
              const flush = buffer.subarray(0, buffer.length - keep)
              buffer = buffer.subarray(buffer.length - keep)
              if (fileSeen && output) await writeBody(flush)
            }
            break
          }
          const body = buffer.subarray(0, next)
          if (fileSeen && output) await writeBody(body)
          buffer = buffer.subarray(next + 2 + delimiter.length)
          if (buffer.length >= 2 && buffer[0] === 0x2d && buffer[1] === 0x2d) {
            stage = 'done'
            break
          }
          if (buffer.length >= 2 && buffer[0] === 0x0d && buffer[1] === 0x0a) buffer = buffer.subarray(2)
          stage = 'headers'
        }
      }
    }
    const stream = output as ReturnType<typeof createWriteStream> | null
    if (!fileSeen || !stream) throw new VideoLessonError(400, 'В запросе нет файла')
    stream.end()
    await finished(stream)
    return { filename, sizeBytes: size }
  } catch (error) {
    const stream = output as ReturnType<typeof createWriteStream> | null
    stream?.destroy()
    if (dest) await rm(dest, { force: true }).catch(() => undefined)
    throw error
  }
}

async function currentResolveOptions(): Promise<FfmpegResolveOptions> {
  const configuredFfmpegPath = lessonsDirRef ? await readConfiguredFfmpegPath(lessonsDirRef) : ''
  return {
    ...resolveOptions,
    configuredFfmpegPath: configuredFfmpegPath || resolveOptions.configuredFfmpegPath,
  }
}

async function finalizeUpload(session: VideoSession, sizeBytes: number): Promise<VideoSessionPublic> {
  if (sizeBytes <= 0) throw new VideoLessonError(400, 'Пустой файл')
  if (sizeBytes > MAX_VIDEO_BYTES) throw new VideoLessonError(413, 'Размер видео не больше 2 ГБ')
  const info = await stat(session.sourceFile)
  const raw = await probeMediaFile(session.sourceFile, {
    ...(await currentResolveOptions()),
    timeoutMs: PROBE_TIMEOUT_MS,
    signal: session.abort.signal,
    sessionId: session.id,
  })
  const metadata = normalizeProbe(raw, info.size)
  session.probe = metadata
  session.status = 'ready'
  touch(session)
  await writeProbeJson(session, metadata)
  log.info('Видеосессия создана', {
    sessionId: session.id,
    durationMs: metadata.durationMs,
    width: metadata.width,
    height: metadata.height,
    sizeBytes: metadata.sizeBytes,
    hasAudio: metadata.hasAudio,
  })
  return publicSession(session)
}

export async function createVideoSessionFromRequest(
  request: http.IncomingMessage,
  url: URL,
): Promise<VideoSessionPublic> {
  const contentType = (headerValue(request.headers['content-type']) ?? '').toLowerCase()
  const hintedName = uploadFilenameOf(request, url)
  const hintedExt = hintedName ? sanitizeUploadExtension(hintedName) : null
  const declared = contentLengthOf(request)
  const multipart = contentType.includes('multipart/form-data')
  const maxBody = multipart ? MAX_VIDEO_BYTES + 8 * 1024 * 1024 : MAX_VIDEO_BYTES
  if (declared !== null && declared > maxBody) {
    request.resume()
    throw new VideoLessonError(413, 'Размер видео не больше 2 ГБ')
  }
  if (
    !multipart
    && !contentType.includes('application/octet-stream')
    && !contentType.includes('video/')
    && contentType !== ''
  ) {
    throw new VideoLessonError(400, 'Ожидается multipart/form-data или поток application/octet-stream')
  }
  await requireFfmpegBinaries(await currentResolveOptions())
  const session = await createSessionDir(hintedExt)
  try {
    let sizeBytes = 0
    if (multipart) {
      const uploaded = await streamMultipartFile(request, (ext) => sourceFileFor(session.dir, ext ?? hintedExt ?? '.bin'), session)
      sizeBytes = uploaded.sizeBytes
    } else {
      sizeBytes = await streamToFile(request, session.sourceFile, MAX_VIDEO_BYTES, session)
    }
    return await finalizeUpload(session, sizeBytes)
  } catch (error) {
    await destroySessionFiles(session)
    if (error instanceof VideoLessonError || error instanceof FfmpegError) throw error
    log.warn('Не удалось принять видео', { sessionId: session.id })
    throw new VideoLessonError(400, 'Не удалось загрузить видео')
  }
}

function requireSession(sessionId: string): VideoSession {
  if (!isVideoSessionId(sessionId)) throw new VideoLessonError(400, 'Некорректный идентификатор сессии')
  const session = sessions.get(sessionId)
  if (!session) throw new VideoLessonError(404, 'Видеосессия не найдена')
  const dir = sessionDirFor(ensureRoot(), sessionId)
  if (dir !== session.dir) throw new VideoLessonError(400, 'Некорректный идентификатор сессии')
  touch(session)
  return session
}

export function getVideoSession(sessionId: string): VideoSessionPublic {
  return publicSession(requireSession(sessionId))
}

export async function extractPreviewFrame(sessionId: string, tMs: number): Promise<{ bytes: Buffer; contentType: string }> {
  const session = requireSession(sessionId)
  if (session.status !== 'ready' || !session.probe) throw new VideoLessonError(409, 'Сессия ещё не готова')
  if (!Number.isFinite(tMs)) throw new VideoLessonError(400, 'Нужен параметр t в миллисекундах')
  const clamped = Math.min(session.probe.durationMs, Math.max(0, Math.round(tMs)))
  const seekMs = clamped >= session.probe.durationMs ? Math.max(0, session.probe.durationMs - 1) : clamped
  const seconds = (seekMs / 1000).toFixed(3)
  const { ffmpeg } = await requireFfmpegBinaries(await currentResolveOptions())
  const result = await runBinary({
    binary: ffmpeg,
    args: [
      '-hide_banner',
      '-loglevel', 'error',
      '-ss', seconds,
      '-i', session.sourceFile,
      '-frames:v', '1',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      'pipe:1',
    ],
    timeoutMs: PREVIEW_TIMEOUT_MS,
    signal: session.abort.signal,
    sessionId: session.id,
    collectStdout: true,
    maxStdoutBytes: 20 * 1024 * 1024,
    cwd: session.dir,
  })
  if (result.code !== 0 || result.stdout.length === 0) {
    throw new VideoLessonError(500, 'Не удалось извлечь кадр предпросмотра')
  }
  return { bytes: result.stdout, contentType: 'image/jpeg' }
}

export async function deleteVideoSession(sessionId: string): Promise<void> {
  if (!isVideoSessionId(sessionId)) throw new VideoLessonError(400, 'Некорректный идентификатор сессии')
  const session = sessions.get(sessionId)
  if (!session) {
    const dir = sessionDirFor(ensureRoot(), sessionId)
    if (existsSync(dir) && isInsideRoot(ensureRoot(), dir)) {
      await rm(dir, { recursive: true, force: true })
      return
    }
    throw new VideoLessonError(404, 'Видеосессия не найдена')
  }
  await destroySessionFiles(session)
  log.info('Видеосессия удалена', { sessionId })
}

export async function sweepStaleVideoSessions(now = Date.now()): Promise<number> {
  let removed = 0
  for (const session of [...sessions.values()]) {
    if (now - session.lastAccessAt > VIDEO_SESSION_TTL_MS) {
      await destroySessionFiles(session)
      removed += 1
    }
  }
  return removed
}

export async function cleanupOrphanVideoSessions(): Promise<void> {
  const root = sessionsRoot
  if (!root) return
  await mkdir(root, { recursive: true })
  let names: string[] = []
  try {
    names = await readdir(root)
  } catch {
    return
  }
  for (const name of names) {
    const dir = path.join(root, name)
    if (!isVideoSessionId(name) || !isInsideRoot(root, dir) || hasDotSegment(root, dir)) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
      continue
    }
    if (!sessions.has(name)) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

export async function shutdownVideoSessions(): Promise<void> {
  if (sweepTimer) {
    clearInterval(sweepTimer)
    sweepTimer = null
  }
  killTrackedFfmpegProcesses()
  for (const session of [...sessions.values()]) {
    await destroySessionFiles(session)
  }
}

export async function startVideoSessionRuntime(lessonsDir: string, options: FfmpegResolveOptions = {}): Promise<void> {
  lessonsDirRef = lessonsDir
  sessionsRoot = videoSessionsRoot(lessonsDir)
  resolveOptions = options
  if (!isInsideRoot(path.dirname(lessonsDir), sessionsRoot) || isInsideRoot(lessonsDir, sessionsRoot)) {
    throw new Error('Каталог видеосессий должен быть вне lessons/')
  }
  await mkdir(sessionsRoot, { recursive: true })
  await cleanupOrphanVideoSessions()
  if (sweepTimer) clearInterval(sweepTimer)
  sweepTimer = setInterval(() => {
    void sweepStaleVideoSessions().catch(() => undefined)
  }, VIDEO_SESSION_SWEEP_MS)
  sweepTimer.unref()
}

export async function ffmpegAvailabilityForStudio(): Promise<FfmpegAvailability> {
  return checkFfmpegAvailability(await currentResolveOptions())
}

export async function readConfiguredFfmpegPath(lessonsDir: string): Promise<string> {
  try {
    const parsed = JSON.parse(await readFile(path.join(lessonsDir, '.studio-settings.json'), 'utf8')) as {
      ffmpegPath?: unknown
    }
    return typeof parsed.ffmpegPath === 'string' ? parsed.ffmpegPath.trim() : ''
  } catch {
    return ''
  }
}

export function currentVideoSessionsRoot(): string {
  return sessionsRoot
}

export function videoSessionCount(): number {
  return sessions.size
}
