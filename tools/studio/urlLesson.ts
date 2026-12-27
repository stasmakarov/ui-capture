import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  classifyUrl,
  downloadGoogleDriveFile,
  listGoogleDriveFolder,
  listYandexFolderFiles,
  resolveYandexDownloadUrl,
} from './cloudLinks.ts'
import { FfmpegError, requireFfmpegBinaries, runBinary } from './ffmpeg.ts'
import { log } from './log.ts'
import {
  MAX_LESSON_IMAGE_BYTES,
  MAX_SCREENSHOT_FILE_BYTES,
  MAX_SCREENS_PER_LESSON,
  ScreenshotLessonError,
  createLessonFromScreenshots,
  detectArchiveKind,
  inspectImageBytes,
  readScreenshotArchive,
  type ScreenshotImportResult,
} from './screenshotLesson.ts'
import {
  UrlDownloadError,
  URL_FILE_TIMEOUT_MS,
  URL_VIDEO_TIMEOUT_MS,
  downloadUrlToBuffer,
  downloadUrlToFile,
  isArchiveKind,
  isImageKind,
  isVideoKind,
  kindFromHints,
  looksLikeVideoName,
  parseHttpUrl,
  parseUrlList,
  videoExtensionForKind,
  type UrlDownloadOptions,
} from './urlDownload.ts'
import {
  MAX_VIDEO_BYTES,
  VideoLessonError,
  allocateVideoDownloadSession,
  assignVideoSessionSource,
  currentFfmpegResolveOptions,
  currentLessonsDir,
  failVideoDownloadSession,
  finalizeVideoDownloadSession,
  updateVideoDownloadProgress,
  type VideoSessionPublic,
} from './videoLesson.ts'
import { YtdlpError, downloadWithYtdlp, readConfiguredYtdlpPath, type YtdlpResolveOptions } from './ytdlp.ts'
import type { Lesson } from '../../shared/lesson.ts'

const MAX_ARCHIVE_DOWNLOAD_BYTES = MAX_LESSON_IMAGE_BYTES + 8 * 1024 * 1024

export class UrlLessonError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'UrlLessonError'
    this.status = status
  }
}

function wrapError(error: unknown, fallback: string): UrlLessonError {
  if (error instanceof UrlLessonError) return error
  if (
    error instanceof UrlDownloadError
    || error instanceof ScreenshotLessonError
    || error instanceof VideoLessonError
    || error instanceof YtdlpError
    || error instanceof FfmpegError
  ) {
    return new UrlLessonError(error.status, error.message)
  }
  return new UrlLessonError(400, error instanceof Error ? error.message : fallback)
}

function downloadOptions(maxBytes: number, timeoutMs: number, signal?: AbortSignal, onProgress?: UrlDownloadOptions['onProgress']): UrlDownloadOptions {
  return { maxBytes, timeoutMs, signal, onProgress }
}

async function ytdlpOptions(): Promise<YtdlpResolveOptions> {
  const lessonsDir = currentLessonsDir()
  const cacheDir = lessonsDir ? path.join(path.dirname(lessonsDir), 'ytdlp') : null
  return {
    configuredYtdlpPath: lessonsDir ? await readConfiguredYtdlpPath(lessonsDir) : '',
    cacheDir,
  }
}

async function convertToPng(bytes: Buffer, hint: string): Promise<Buffer> {
  const resolve = await currentFfmpegResolveOptions()
  let ffmpeg: string
  try {
    ffmpeg = (await requireFfmpegBinaries(resolve)).ffmpeg
  } catch {
    throw new UrlLessonError(400, `Формат ${hint} можно принять только при установленном ffmpeg. Сохраните картинку как PNG или JPEG.`)
  }
  const tmpDir = path.join(currentLessonsDir() ? path.dirname(currentLessonsDir()) : process.cwd(), 'url-convert')
  await mkdir(tmpDir, { recursive: true })
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`
  const input = path.join(tmpDir, `${stamp}.bin`)
  const output = path.join(tmpDir, `${stamp}.png`)
  try {
    await writeFile(input, bytes)
    const result = await runBinary({
      binary: ffmpeg,
      args: ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-frames:v', '1', output],
      timeoutMs: 30_000,
      collectStdout: false,
    })
    if (result.code !== 0) throw new UrlLessonError(400, `Не удалось прочитать изображение ${hint}`)
    return await readFile(output)
  } finally {
    await rm(input, { force: true }).catch(() => undefined)
    await rm(output, { force: true }).catch(() => undefined)
  }
}

async function normalizeScreenshotBytes(bytes: Buffer, fileName: string | null, contentType: string | null, url: string): Promise<Buffer> {
  const kind = kindFromHints({ bytes, fileName, contentType, url })
  if (kind === 'png' || kind === 'jpeg') {
    inspectImageBytes(bytes)
    return bytes
  }
  if (kind === 'webp' || kind === 'bmp') {
    const converted = await convertToPng(bytes, kind.toUpperCase())
    inspectImageBytes(converted)
    return converted
  }
  throw new UrlLessonError(400, 'По ссылке нужен PNG, JPEG, WEBP или BMP')
}

async function downloadDirectBuffer(url: string, maxBytes: number, signal?: AbortSignal): Promise<{
  bytes: Buffer
  fileName: string | null
  contentType: string | null
}> {
  const downloaded = await downloadUrlToBuffer(url, downloadOptions(maxBytes, URL_FILE_TIMEOUT_MS, signal))
  return { bytes: downloaded.bytes, fileName: downloaded.fileName, contentType: downloaded.contentType }
}

async function downloadCloudFile(url: string, maxBytes: number, signal?: AbortSignal): Promise<{
  bytes: Buffer
  fileName: string | null
  contentType: string | null
  archiveHint: boolean
}> {
  const classified = classifyUrl(url)
  const options = downloadOptions(maxBytes, URL_FILE_TIMEOUT_MS, signal)
  if (classified.kind === 'yandex' && classified.yandex) {
    const resolved = await resolveYandexDownloadUrl(classified.yandex, options)
    const downloaded = await downloadUrlToBuffer(resolved.href, options)
    return {
      bytes: downloaded.bytes,
      fileName: resolved.name ?? downloaded.fileName,
      contentType: downloaded.contentType,
      archiveHint: resolved.type === 'dir',
    }
  }
  if (classified.kind === 'gdrive' && classified.gdrive) {
    if (classified.gdrive.resource === 'folder') {
      throw new UrlLessonError(400, 'Для папки Google Диска используйте импорт скриншотов')
    }
    const downloaded = await downloadGoogleDriveFile(classified.gdrive.id, options)
    return { ...downloaded, archiveHint: false }
  }
  if (classified.kind === 'hosting') {
    throw new UrlLessonError(400, 'Ссылки видеохостингов принимаются только на экране «Из видео»')
  }
  const downloaded = await downloadDirectBuffer(url, maxBytes, signal)
  return { ...downloaded, archiveHint: false }
}

async function imagesFromArchive(bytes: Buffer): Promise<{ buffers: Buffer[]; skipped: ScreenshotImportResult['skipped']; warnings: ScreenshotImportResult['warnings'] }> {
  const parsed = await readScreenshotArchive(bytes)
  const { orderByIndexFile } = await import('../../shared/screenshotOrder.ts')
  const ordered = orderByIndexFile(parsed.images, (item) => item.path, parsed.indexText, parsed.rootPrefix)
  return {
    buffers: ordered.ordered.map((item) => item.bytes),
    skipped: parsed.skipped,
    warnings: ordered.warnings,
  }
}

async function imagesFromGoogleFolder(folderId: string, signal?: AbortSignal): Promise<Buffer[]> {
  const options = downloadOptions(MAX_SCREENSHOT_FILE_BYTES, URL_FILE_TIMEOUT_MS, signal)
  const items = await listGoogleDriveFolder(folderId, { ...options, maxBytes: 8 * 1024 * 1024 })
  const buffers: Buffer[] = []
  let total = 0
  for (const item of items) {
    if (buffers.length >= MAX_SCREENS_PER_LESSON) {
      throw new UrlLessonError(400, `В уроке не больше ${MAX_SCREENS_PER_LESSON} скриншотов`)
    }
    try {
      const downloaded = await downloadGoogleDriveFile(item.id, options)
      const kind = kindFromHints({
        bytes: downloaded.bytes,
        fileName: downloaded.fileName ?? item.name,
        contentType: downloaded.contentType,
      })
      if (!isImageKind(kind) && kind !== 'unknown') continue
      const image = await normalizeScreenshotBytes(downloaded.bytes, downloaded.fileName ?? item.name, downloaded.contentType, item.id)
      total += image.length
      if (total > MAX_LESSON_IMAGE_BYTES) {
        throw new UrlLessonError(400, `Суммарный размер скриншотов урока не больше ${MAX_LESSON_IMAGE_BYTES} байт`)
      }
      buffers.push(image)
    } catch (error) {
      if (error instanceof UrlLessonError && /не больше/.test(error.message)) throw error
      log.warn('Пропущен файл из папки Google Диска', { name: item.name })
    }
  }
  if (buffers.length === 0) throw new UrlLessonError(400, 'В папке Google Диска нет PNG/JPG')
  return buffers
}

async function collectScreenshotBuffers(urls: string[], signal?: AbortSignal): Promise<{
  buffers: Buffer[]
  skipped: ScreenshotImportResult['skipped']
  warnings: ScreenshotImportResult['warnings']
  report: boolean
}> {
  if (urls.length === 0) throw new UrlLessonError(400, 'Укажите ссылку')
  if (urls.length > 1) {
    if (urls.length > MAX_SCREENS_PER_LESSON) {
      throw new UrlLessonError(400, `В уроке не больше ${MAX_SCREENS_PER_LESSON} скриншотов`)
    }
    const buffers: Buffer[] = []
    let total = 0
    for (const url of urls) {
      parseHttpUrl(url)
      const classified = classifyUrl(url)
      if (classified.kind !== 'direct' && classified.kind !== 'gdrive' && classified.kind !== 'yandex') {
        throw new UrlLessonError(400, 'В списке допустимы только прямые ссылки на изображения')
      }
      const downloaded = classified.kind === 'direct'
        ? await downloadDirectBuffer(url, MAX_SCREENSHOT_FILE_BYTES, signal)
        : await downloadCloudFile(url, MAX_SCREENSHOT_FILE_BYTES, signal)
      const image = await normalizeScreenshotBytes(downloaded.bytes, downloaded.fileName, downloaded.contentType, url)
      total += image.length
      if (total > MAX_LESSON_IMAGE_BYTES) {
        throw new UrlLessonError(400, `Суммарный размер скриншотов урока не больше ${MAX_LESSON_IMAGE_BYTES} байт`)
      }
      buffers.push(image)
    }
    return { buffers, skipped: [], warnings: [], report: false }
  }

  const url = urls[0]!
  parseHttpUrl(url)
  const classified = classifyUrl(url)
  if (classified.kind === 'gdrive' && classified.gdrive?.resource === 'folder') {
    return { buffers: await imagesFromGoogleFolder(classified.gdrive.id, signal), skipped: [], warnings: [], report: true }
  }
  if (classified.kind === 'yandex' && classified.yandex) {
    const options = downloadOptions(MAX_ARCHIVE_DOWNLOAD_BYTES, URL_FILE_TIMEOUT_MS, signal)
    const resolved = await resolveYandexDownloadUrl(classified.yandex, options)
    if (resolved.type === 'dir') {
      const zip = await downloadUrlToBuffer(resolved.href, options)
      const parsed = await imagesFromArchive(zip.bytes)
      return { ...parsed, report: true }
    }
    const files = await listYandexFolderFiles(classified.yandex, options).catch(() => [])
    if (files.length > 0) {
      const zip = await downloadUrlToBuffer(resolved.href, options)
      const parsed = await imagesFromArchive(zip.bytes)
      return { ...parsed, report: true }
    }
  }

  const downloaded = await downloadCloudFile(url, MAX_ARCHIVE_DOWNLOAD_BYTES, signal)
  const archiveKind = detectArchiveKind(downloaded.bytes)
  const hinted = kindFromHints({
    bytes: downloaded.bytes,
    fileName: downloaded.fileName,
    contentType: downloaded.contentType,
    url,
  })
  if (downloaded.archiveHint || archiveKind || isArchiveKind(hinted)) {
    const parsed = await imagesFromArchive(downloaded.bytes)
    return { ...parsed, report: true }
  }
  if (downloaded.bytes.length > MAX_SCREENSHOT_FILE_BYTES) {
    throw new UrlLessonError(413, `Файл больше ${MAX_SCREENSHOT_FILE_BYTES} байт`)
  }
  const image = await normalizeScreenshotBytes(downloaded.bytes, downloaded.fileName, downloaded.contentType, url)
  return { buffers: [image], skipped: [], warnings: [], report: false }
}

export async function createLessonFromScreenshotUrls(
  lessonsDir: string,
  body: unknown,
): Promise<Lesson | ScreenshotImportResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new UrlLessonError(400, 'Ожидается JSON со ссылками')
  }
  const raw = body as Record<string, unknown>
  const title = typeof raw.title === 'string' ? raw.title.trim() : ''
  const description = typeof raw.description === 'string' ? raw.description : ''
  if (!title) throw new UrlLessonError(400, 'Укажите название урока')
  const text = typeof raw.urls === 'string'
    ? raw.urls
    : typeof raw.url === 'string'
      ? raw.url
      : Array.isArray(raw.urls)
        ? raw.urls.filter((item): item is string => typeof item === 'string').join('\n')
        : ''
  const urls = parseUrlList(text)
  try {
    const collected = await collectScreenshotBuffers(urls)
    const lesson = await createLessonFromScreenshots(lessonsDir, title, description, collected.buffers)
    if (!collected.report) return lesson
    return {
      lesson,
      imported: collected.buffers.length,
      skipped: collected.skipped,
      warnings: collected.warnings,
    }
  } catch (error) {
    throw wrapError(error, 'Не удалось создать урок по ссылке')
  }
}

async function downloadVideoFromClassified(
  sessionId: string,
  dir: string,
  url: string,
  signal: AbortSignal,
): Promise<{ file: string; fileName: string; ext: string; sizeBytes: number }> {
  const classified = classifyUrl(url)
  const dest = path.join(dir, 'download.bin')
  const onBytes = (loaded: number, total: number | null) => {
    const percent = total && total > 0 ? (loaded / total) * 90 : Math.min(90, loaded / (1024 * 1024))
    updateVideoDownloadProgress(sessionId, percent, 'Скачиваю видео…')
  }

  if (classified.kind === 'hosting') {
    updateVideoDownloadProgress(sessionId, 1, 'Скачиваю с видеохостинга…')
    const ffmpeg = await requireFfmpegBinaries(await currentFfmpegResolveOptions())
    const downloaded = await downloadWithYtdlp({
      url,
      destDir: dir,
      outputName: 'source.%(ext)s',
      resolveOptions: await ytdlpOptions(),
      ffmpegPath: ffmpeg.ffmpeg,
      signal,
      sessionId,
      onProgress: (percent) => updateVideoDownloadProgress(sessionId, Math.min(95, percent), 'Скачиваю с видеохостинга…'),
    })
    const info = await stat(downloaded.file)
    const ext = path.extname(downloaded.file).toLowerCase() || '.mp4'
    return { file: downloaded.file, fileName: path.basename(downloaded.file), ext, sizeBytes: info.size }
  }

  let sourceUrl = url
  let fileName: string | null = null
  if (classified.kind === 'yandex' && classified.yandex) {
    updateVideoDownloadProgress(sessionId, 2, 'Открываю Яндекс Диск…')
    const resolved = await resolveYandexDownloadUrl(classified.yandex, downloadOptions(MAX_VIDEO_BYTES, URL_VIDEO_TIMEOUT_MS, signal))
    if (resolved.type === 'dir') {
      throw new UrlLessonError(400, 'Для видео укажите ссылку на файл, а не на папку Яндекс Диска')
    }
    sourceUrl = resolved.href
    fileName = resolved.name
  } else if (classified.kind === 'gdrive' && classified.gdrive) {
    if (classified.gdrive.resource === 'folder') {
      throw new UrlLessonError(400, 'Для видео укажите ссылку на файл Google Диска')
    }
    updateVideoDownloadProgress(sessionId, 2, 'Открываю Google Диск…')
    const downloaded = await downloadGoogleDriveFile(
      classified.gdrive.id,
      downloadOptions(MAX_VIDEO_BYTES, URL_VIDEO_TIMEOUT_MS, signal, (progress) => onBytes(progress.loadedBytes, progress.totalBytes)),
    )
    await writeFile(dest, downloaded.bytes)
    const kind = kindFromHints({ bytes: downloaded.bytes, fileName: downloaded.fileName, contentType: downloaded.contentType, url })
    if (!isVideoKind(kind) && kind !== 'unknown') {
      throw new UrlLessonError(400, 'По ссылке Google Диска нужен видеофайл')
    }
    const ext = isVideoKind(kind) ? videoExtensionForKind(kind) : '.mp4'
    return { file: dest, fileName: downloaded.fileName ?? `video${ext}`, ext, sizeBytes: downloaded.bytes.length }
  }

  const downloaded = await downloadUrlToFile(
    sourceUrl,
    dest,
    downloadOptions(MAX_VIDEO_BYTES, URL_VIDEO_TIMEOUT_MS, signal, (progress) => onBytes(progress.loadedBytes, progress.totalBytes)),
  )
  const handle = await import('node:fs/promises').then((fs) => fs.open(dest, 'r'))
  const head = Buffer.alloc(64)
  try {
    await handle.read(head, 0, 64, 0)
  } finally {
    await handle.close()
  }
  const kind = kindFromHints({
    bytes: head,
    fileName: fileName ?? downloaded.fileName,
    contentType: downloaded.contentType,
    url,
  })
  if (kind === 'html') {
    throw new UrlLessonError(400, 'По ссылке открылась веб-страница, а не видеофайл')
  }
  if (!isVideoKind(kind) && !looksLikeVideoName(fileName ?? downloaded.fileName) && kind !== 'unknown') {
    throw new UrlLessonError(400, 'По ссылке нужен видеофайл MKV, MP4, MOV или WebM')
  }
  const ext = isVideoKind(kind) ? videoExtensionForKind(kind) : (path.extname(fileName ?? downloaded.fileName ?? '').toLowerCase() || '.mp4')
  return {
    file: dest,
    fileName: fileName ?? downloaded.fileName ?? `video${ext}`,
    ext,
    sizeBytes: downloaded.sizeBytes,
  }
}

async function runVideoUrlDownload(sessionId: string, dir: string, url: string, signal: AbortSignal): Promise<void> {
  try {
    const downloaded = await downloadVideoFromClassified(sessionId, dir, url, signal)
    if (downloaded.sizeBytes > MAX_VIDEO_BYTES) throw new UrlLessonError(413, 'Размер видео не больше 2 ГБ')
    await assignVideoSessionSource(sessionId, downloaded.file, downloaded.fileName, downloaded.ext)
    await finalizeVideoDownloadSession(sessionId, downloaded.sizeBytes)
  } catch (error) {
    const wrapped = wrapError(error, 'Не удалось скачать видео по ссылке')
    log.warn('Не удалось скачать видео по ссылке', { sessionId })
    await failVideoDownloadSession(sessionId, wrapped.message)
    await rm(path.join(dir, 'download.bin'), { force: true }).catch(() => undefined)
  }
}

export async function startVideoSessionFromUrl(body: unknown): Promise<VideoSessionPublic> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new UrlLessonError(400, 'Ожидается JSON со ссылкой')
  }
  const raw = body as Record<string, unknown>
  const url = typeof raw.url === 'string' ? raw.url.trim() : ''
  try {
    parseHttpUrl(url)
    classifyUrl(url)
  } catch (error) {
    throw wrapError(error, 'Некорректная ссылка')
  }
  const session = await allocateVideoDownloadSession('video-from-url')
  updateVideoDownloadProgress(session.id, 0, 'Начинаю скачивание…')
  void runVideoUrlDownload(session.id, session.dir, url, session.signal)
  return {
    id: session.id,
    status: 'uploading',
    progress: 0,
    phase: 'Начинаю скачивание…',
  }
}

export async function ytdlpAvailabilityForStudio() {
  const { checkYtdlpAvailability } = await import('./ytdlp.ts')
  return checkYtdlpAvailability(await ytdlpOptions())
}
