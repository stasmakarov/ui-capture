import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, stat, unlink, writeFile } from 'node:fs/promises'
import type http from 'node:http'
import path from 'node:path'
import {
  parseLesson,
  type Box,
  type Lesson,
  type LessonImportSource,
  type LessonScreen,
  type LessonStep,
} from '../../shared/lesson.ts'
import { writeCatalog } from '../builder/build.ts'
import { lessonIdFromName } from '../capture/interactive.ts'
import { inflateZipEntry, readZipCatalog, type ZipCatalogEntry } from '../package/zipStore.ts'
import { detectRarKind, extractRarEntries, listRarEntries } from '../../shared/rarExtract.ts'
import { loadNodeUnrarWasm } from './rarWasm.ts'
import {
  commonArchiveRootPrefix,
  decodeIndexFileBytes,
  isRootIndexPath,
  normalizeOrderPath,
  orderByIndexFile,
  type IndexOrderWarning,
} from '../../shared/screenshotOrder.ts'
import { hasDotSegment, isInsideRoot } from './safePath.ts'
import { lessonFile, withLessonLock, writeLessonAtomic } from './lessonLock.ts'

export const MAX_SCREENSHOT_FILE_BYTES = 15 * 1024 * 1024
export const MAX_SCREENS_PER_LESSON = 100
export const MAX_LESSON_IMAGE_BYTES = 200 * 1024 * 1024
export const MAX_IMAGE_DIMENSION = 16_384
export const MAX_ARCHIVE_ENTRIES = 500
export const MAX_COMPRESSION_RATIO = 100
export const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04])
/** Запас на поля multipart поверх лимита размера картинок урока. */
export const MULTIPART_BODY_LIMIT = MAX_LESSON_IMAGE_BYTES + 8 * 1024 * 1024

const LESSON_ID = /^[a-z0-9-]{2,48}$/
const SCREEN_ID = /^s[0-9]+$/
const SCREENSHOT_REL = /^original\/[a-z0-9][a-z0-9-]*(?:-r[0-9]+)?\.(?:png|jpe?g)$/

export class ScreenshotLessonError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ScreenshotLessonError'
    this.status = status
  }
}

export type InspectedImage = {
  format: 'png' | 'jpeg'
  width: number
  height: number
  bytes: number
}

export type ScreenshotSkip = { path: string; reason: string }

export type ScreenshotImportReport = {
  imported: number
  skipped: ScreenshotSkip[]
  warnings: IndexOrderWarning[]
}

export type ScreenshotImportResult = ScreenshotImportReport & {
  lesson: Lesson
}

type NamedImage = {
  path: string
  bytes: Buffer
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function isPng(buffer: Buffer): boolean {
  return buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)
}

function isJpeg(buffer: Buffer): boolean {
  return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
}

function readPngDimensions(buffer: Buffer): { width: number; height: number } {
  if (buffer.length < 24) throw new ScreenshotLessonError(400, 'Повреждённый PNG')
  const type = buffer.subarray(12, 16).toString('ascii')
  if (type !== 'IHDR') throw new ScreenshotLessonError(400, 'Повреждённый PNG: нет IHDR')
  const width = buffer.readUInt32BE(16)
  const height = buffer.readUInt32BE(20)
  return { width, height }
}

function readJpegDimensions(buffer: Buffer): { width: number; height: number } {
  let offset = 2
  while (offset + 3 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1
      continue
    }
    const marker = buffer[offset + 1]
    if (marker === undefined) break
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2
      continue
    }
    if (offset + 3 >= buffer.length) break
    const length = buffer.readUInt16BE(offset + 2)
    if (length < 2) throw new ScreenshotLessonError(400, 'Повреждённый JPEG')
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (offset + 8 >= buffer.length) throw new ScreenshotLessonError(400, 'Повреждённый JPEG')
      const height = buffer.readUInt16BE(offset + 5)
      const width = buffer.readUInt16BE(offset + 7)
      return { width, height }
    }
    offset += 2 + length
  }
  throw new ScreenshotLessonError(400, 'Повреждённый JPEG: не найден кадр SOF')
}

export function inspectImageBytes(buffer: Buffer): InspectedImage {
  if (buffer.length === 0) throw new ScreenshotLessonError(400, 'Пустой файл изображения')
  if (isPng(buffer)) {
    const { width, height } = readPngDimensions(buffer)
    return { format: 'png', width, height, bytes: buffer.length }
  }
  if (isJpeg(buffer)) {
    const { width, height } = readJpegDimensions(buffer)
    return { format: 'jpeg', width, height, bytes: buffer.length }
  }
  throw new ScreenshotLessonError(400, 'Поддерживаются только PNG и JPEG')
}

export function assertImageLimits(
  inspected: InspectedImage,
  context: { screenCount: number; totalBytes: number; addingScreens: number },
): void {
  if (inspected.bytes > MAX_SCREENSHOT_FILE_BYTES) {
    throw new ScreenshotLessonError(400, `Файл больше ${MAX_SCREENSHOT_FILE_BYTES} байт`)
  }
  if (inspected.width <= 0 || inspected.height <= 0 || inspected.width > MAX_IMAGE_DIMENSION || inspected.height > MAX_IMAGE_DIMENSION) {
    throw new ScreenshotLessonError(400, 'Недопустимый размер изображения')
  }
  if (context.screenCount + context.addingScreens > MAX_SCREENS_PER_LESSON) {
    throw new ScreenshotLessonError(400, `В уроке не больше ${MAX_SCREENS_PER_LESSON} скриншотов`)
  }
  if (context.totalBytes + inspected.bytes > MAX_LESSON_IMAGE_BYTES) {
    throw new ScreenshotLessonError(400, `Суммарный размер скриншотов урока не больше ${MAX_LESSON_IMAGE_BYTES} байт`)
  }
}

export function rescaleBox(box: Box, oldW: number, oldH: number, newW: number, newH: number): Box {
  if (oldW <= 0 || oldH <= 0) return { ...box }
  const scaleX = newW / oldW
  const scaleY = newH / oldH
  const x = Math.round(box.x * scaleX)
  const y = Math.round(box.y * scaleY)
  const width = Math.round(box.width * scaleX)
  const height = Math.round(box.height * scaleY)
  const clampedWidth = Math.max(0, Math.min(width, newW - Math.min(x, newW)))
  const clampedHeight = Math.max(0, Math.min(height, newH - Math.min(y, newH)))
  return {
    x: Math.max(0, Math.min(x, newW)),
    y: Math.max(0, Math.min(y, newH)),
    width: clampedWidth,
    height: clampedHeight,
  }
}

export function relinkScreenshotSteps(steps: LessonStep[]): void {
  const ordered = [...steps].sort((a, b) => a.index - b.index)
  for (let i = 0; i < ordered.length; i += 1) {
    const step = ordered[i]
    if (!step) continue
    step.nextScreenId = i < ordered.length - 1 ? ordered[i + 1]!.screenId : null
  }
}

export function screenshotExtension(format: InspectedImage['format']): 'png' | 'jpg' {
  return format === 'png' ? 'png' : 'jpg'
}

function parseRevisionBase(relative: string): { base: string; revision: number; ext: string } {
  const file = path.posix.basename(relative)
  const match = /^((?:s[0-9]+))(?:-r([0-9]+))?\.(png|jpe?g)$/i.exec(file)
  if (!match) throw new ScreenshotLessonError(400, 'Некорректный путь к скриншоту')
  return {
    base: match[1]!,
    revision: match[2] ? Number.parseInt(match[2], 10) : 1,
    ext: match[3]!.toLowerCase() === 'png' ? 'png' : 'jpg',
  }
}

export function nextScreenshotPath(currentRelative: string, format: InspectedImage['format']): string {
  assertSafeScreenshotRelative(currentRelative)
  const { base, revision } = parseRevisionBase(currentRelative)
  const ext = screenshotExtension(format)
  return `original/${base}-r${revision + 1}.${ext}`
}

export function assertSafeScreenshotRelative(relative: string): void {
  if (!SCREENSHOT_REL.test(relative)) {
    throw new ScreenshotLessonError(400, 'Некорректный путь к скриншоту')
  }
}

export function assertScreenId(screenId: string): void {
  if (!SCREEN_ID.test(screenId)) {
    throw new ScreenshotLessonError(400, 'Некорректный идентификатор экрана')
  }
}

export function allocateLessonId(lessonsDir: string, title: string): string {
  const trimmed = title.trim()
  if (!trimmed) throw new ScreenshotLessonError(400, 'Укажите название урока')
  const slug = lessonIdFromName(trimmed)
  if (!LESSON_ID.test(slug)) {
    const hash = createHash('sha1').update(trimmed).digest('hex').slice(0, 8)
    return allocateLessonId(lessonsDir, `urok-${hash}`)
  }
  if (!existsSync(path.join(lessonsDir, slug))) return slug
  for (let n = 2; n < 10_000; n += 1) {
    const suffix = `-${n}`
    const candidate = `${slug.slice(0, Math.max(2, 48 - suffix.length))}${suffix}`
    if (!LESSON_ID.test(candidate)) continue
    if (!existsSync(path.join(lessonsDir, candidate))) return candidate
  }
  throw new ScreenshotLessonError(409, 'Не удалось выбрать свободный идентификатор урока')
}

function lessonDir(lessonsDir: string, lessonId: string): string {
  if (!LESSON_ID.test(lessonId)) throw new ScreenshotLessonError(400, 'Некорректный идентификатор урока')
  const dir = path.resolve(lessonsDir, lessonId)
  if (!isInsideRoot(lessonsDir, dir) || hasDotSegment(lessonsDir, dir)) {
    throw new ScreenshotLessonError(400, 'Некорректный идентификатор урока')
  }
  return dir
}

function resolveOriginalFile(lessonRoot: string, relative: string): string {
  assertSafeScreenshotRelative(relative)
  const file = path.resolve(lessonRoot, relative)
  if (!isInsideRoot(lessonRoot, file) || hasDotSegment(lessonRoot, file)) {
    throw new ScreenshotLessonError(400, 'Некорректный путь к скриншоту')
  }
  return file
}

async function totalOriginalBytes(lessonRoot: string, lesson: Lesson): Promise<number> {
  let total = 0
  for (const screen of lesson.screens) {
    const file = resolveOriginalFile(lessonRoot, screen.screenshot)
    try {
      total += (await stat(file)).size
    } catch {
      throw new ScreenshotLessonError(400, `Отсутствует файл ${screen.screenshot}`)
    }
  }
  return total
}

function nextScreenNumber(screens: LessonScreen[]): number {
  let max = 0
  for (const screen of screens) {
    const match = /^s([0-9]+)$/.exec(screen.id)
    if (match) max = Math.max(max, Number.parseInt(match[1]!, 10))
  }
  return max + 1
}

function emptyHotspot(screenId: string): LessonScreen['hotspots'][number] {
  return {
    id: `hs-${screenId}-1`,
    kind: 'clickable',
    label: '',
    selector: '',
    box: { x: 0, y: 0, width: 0, height: 0 },
  }
}

function defaultStep(screenId: string, index: number, screenTitle: string): LessonStep {
  const stepId = `step-${index + 1}`
  return {
    id: stepId,
    index,
    screenId,
    action: 'click',
    hotspotId: `hs-${screenId}-1`,
    expectedValue: '',
    confirm: null,
    nextScreenId: null,
    instruction: `Шаг ${index + 1}: отметьте действие на экране «${screenTitle}».`,
    hint: '',
    errorText: '',
  }
}

function screenshotMeta(now = new Date()): Lesson['meta'] {
  return {
    generatedAt: now.toISOString(),
    generator: 'studio-screenshots',
    stepCount: 0,
    manuallyEditedSteps: 0,
    autoStepRatio: 0,
    fidelity: [],
    warnings: [],
    defaultRenderMode: 'screenshot',
    sourceKind: 'screenshots',
  }
}

function buildLessonSkeleton(id: string, title: string, description: string): Lesson {
  return {
    schemaVersion: 1,
    id,
    title: title.trim(),
    description: description.trim(),
    sourceSite: '',
    viewport: { width: 1280, height: 800 },
    screens: [],
    steps: [],
    meta: screenshotMeta(),
  }
}

function reindexSteps(lesson: Lesson): void {
  lesson.steps.sort((a, b) => {
    const ai = lesson.screens.findIndex((screen) => screen.id === a.screenId)
    const bi = lesson.screens.findIndex((screen) => screen.id === b.screenId)
    return ai - bi
  })
  lesson.steps.forEach((step, index) => {
    step.index = index
    step.id = `step-${index + 1}`
  })
  relinkScreenshotSteps(lesson.steps)
  lesson.meta.stepCount = lesson.steps.length
  lesson.meta.manuallyEditedSteps = lesson.steps.length
}

function assertScreenshotLesson(lesson: Lesson): void {
  if (lesson.meta.sourceKind !== 'screenshots') {
    throw new ScreenshotLessonError(409, 'Урок не собран из скриншотов')
  }
}

function screenFromImage(
  screenId: string,
  index: number,
  inspected: InspectedImage,
  relativePath: string,
): LessonScreen {
  return {
    id: screenId,
    title: `Экран ${index + 1}`,
    url: '',
    html: '',
    screenshot: relativePath,
    hotspots: [emptyHotspot(screenId)],
    viewport: { width: inspected.width, height: inspected.height },
  }
}

async function readRequestRaw(request: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new ScreenshotLessonError(413, 'Слишком большой запрос'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks)))
    request.on('error', reject)
  })
}

export async function readMultipart(request: http.IncomingMessage, limit = MULTIPART_BODY_LIMIT): Promise<FormData> {
  const contentType = request.headers['content-type']
  if (!contentType || !contentType.toLowerCase().includes('multipart/form-data')) {
    throw new ScreenshotLessonError(400, 'Ожидается multipart/form-data')
  }
  const buffer = await readRequestRaw(request, limit)
  return new Response(new Uint8Array(buffer), { headers: { 'content-type': contentType } }).formData()
}

function safeUploadName(name: string): string {
  const normalized = name.replace(/\\/g, '/')
  if (!normalized || normalized.includes('..') || normalized.includes('/') || normalized.includes('\0')) {
    throw new ScreenshotLessonError(400, 'Некорректное имя файла')
  }
  const base = path.posix.basename(normalized)
  if (!base || base === '.' || base === '..') throw new ScreenshotLessonError(400, 'Некорректное имя файла')
  return base
}

const NESTED_ARCHIVE_EXT = /\.(?:zip|7z|rar|tar|gz|tgz|bz2|xz)$/i
const JUNK_BASENAMES = new Set(['thumbs.db', 'desktop.ini'])

export function assertSafeImportPath(raw: string): string {
  if (!raw || raw.includes('\0')) throw new ScreenshotLessonError(400, 'Некорректный путь в импорте')
  if (raw.includes('\\')) throw new ScreenshotLessonError(400, 'Недопустимый путь в архиве')
  if (raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) {
    throw new ScreenshotLessonError(400, 'Абсолютный путь в архиве запрещён')
  }
  const parts = raw.split('/')
  if (parts.some((part) => part === '..')) {
    throw new ScreenshotLessonError(400, 'Путь с .. в архиве запрещён')
  }
  if (parts.some((part) => part === '' || part === '.')) {
    throw new ScreenshotLessonError(400, 'Некорректный путь в импорте')
  }
  return raw
}

function pathSegments(relative: string): string[] {
  return normalizeOrderPath(relative).split('/').filter(Boolean)
}

export function skipReasonForImportPath(relative: string): string | null {
  const normalized = normalizeOrderPath(relative)
  const segments = pathSegments(normalized)
  if (segments.some((part) => part === '__MACOSX')) return 'служебный каталог __MACOSX'
  if (segments.some((part) => part.startsWith('.'))) return 'скрытый файл'
  const base = segments[segments.length - 1] ?? ''
  if (JUNK_BASENAMES.has(base.toLowerCase())) return 'служебный файл'
  if (NESTED_ARCHIVE_EXT.test(base)) return 'вложенный архив'
  return null
}

function isIndexFileName(relative: string): boolean {
  const base = pathSegments(relative).pop() ?? ''
  return base.toLowerCase() === 'index.txt'
}

function looksLikePngOrJpeg(buffer: Buffer): boolean {
  return isPng(buffer) || isJpeg(buffer)
}

function zipError(error: unknown): never {
  if (error instanceof ScreenshotLessonError) throw error
  const message = error instanceof Error ? error.message : String(error)
  throw new ScreenshotLessonError(400, message)
}

function rarError(error: unknown): never {
  if (error instanceof ScreenshotLessonError) throw error
  const message = error instanceof Error ? error.message : String(error)
  throw new ScreenshotLessonError(400, message)
}

export function detectArchiveKind(archiveBytes: Buffer): 'zip' | 'rar' | null {
  if (archiveBytes.length >= 4 && archiveBytes[0] === 0x50 && archiveBytes[1] === 0x4b) {
    const third = archiveBytes[2]
    const fourth = archiveBytes[3]
    if (
      (third === 0x03 && fourth === 0x04)
      || (third === 0x05 && fourth === 0x06)
      || (third === 0x07 && fourth === 0x08)
    ) {
      return 'zip'
    }
  }
  if (detectRarKind(new Uint8Array(archiveBytes))) return 'rar'
  return null
}

function normalizeRarImportPath(raw: string): string {
  return raw.replace(/\\/g, '/')
}

function assertCompressionRatio(pathName: string, compressedSize: number, unpacked: number): void {
  if (unpacked === 0) return
  if (compressedSize <= 0 || unpacked / compressedSize > MAX_COMPRESSION_RATIO) {
    throw new ScreenshotLessonError(400, `Слишком высокий коэффициент сжатия: ${pathName}`)
  }
}

function unpackArchiveEntry(
  archive: Uint8Array,
  entry: ZipCatalogEntry,
  unpackedTotal: number,
): { bytes: Uint8Array; unpackedTotal: number } {
  const remaining = MAX_LESSON_IMAGE_BYTES - unpackedTotal
  if (remaining < 0) {
    throw new ScreenshotLessonError(400, `Суммарный размер скриншотов урока не больше ${MAX_LESSON_IMAGE_BYTES} байт`)
  }
  const maxOutputLength = Math.min(MAX_SCREENSHOT_FILE_BYTES, remaining)
  let bytes: Uint8Array
  try {
    bytes = inflateZipEntry(archive, entry, { maxOutputLength })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/больше допустимого размера/i.test(message)) {
      if (remaining < MAX_SCREENSHOT_FILE_BYTES) {
        throw new ScreenshotLessonError(400, `Суммарный размер скриншотов урока не больше ${MAX_LESSON_IMAGE_BYTES} байт`)
      }
      throw new ScreenshotLessonError(400, `Файл больше ${MAX_SCREENSHOT_FILE_BYTES} байт`)
    }
    zipError(error)
  }
  if (bytes.length > MAX_SCREENSHOT_FILE_BYTES) {
    throw new ScreenshotLessonError(400, `Файл больше ${MAX_SCREENSHOT_FILE_BYTES} байт`)
  }
  const nextTotal = unpackedTotal + bytes.length
  if (nextTotal > MAX_LESSON_IMAGE_BYTES) {
    throw new ScreenshotLessonError(400, `Суммарный размер скриншотов урока не больше ${MAX_LESSON_IMAGE_BYTES} байт`)
  }
  assertCompressionRatio(entry.path, entry.compressedSize, bytes.length)
  return { bytes, unpackedTotal: nextTotal }
}

export type ArchiveReadResult = {
  images: NamedImage[]
  skipped: ScreenshotSkip[]
  indexText: string | null
  rootPrefix: string
}

function readZipScreenshotArchive(archiveBytes: Buffer): ArchiveReadResult {
  if (archiveBytes.length < 4 || !archiveBytes.subarray(0, 4).equals(ZIP_MAGIC)) {
    if (!(archiveBytes.length >= 4 && archiveBytes[0] === 0x50 && archiveBytes[1] === 0x4b && archiveBytes[2] === 0x05 && archiveBytes[3] === 0x06)) {
      throw new ScreenshotLessonError(400, 'Это не zip-архив')
    }
  }

  let catalog: ZipCatalogEntry[]
  try {
    catalog = readZipCatalog(new Uint8Array(archiveBytes), { maxEntries: MAX_ARCHIVE_ENTRIES })
  } catch (error) {
    zipError(error)
  }

  const skipped: ScreenshotSkip[] = []
  const images: NamedImage[] = []
  const indexCandidates = new Map<string, string>()
  let unpackedTotal = 0
  const seenPaths: string[] = []

  for (const entry of catalog) {
    const rawPath = entry.path
    if (entry.directory) {
      const dirPath = rawPath.replace(/\/+$/, '')
      if (dirPath) assertSafeImportPath(dirPath)
      continue
    }
    const safePath = assertSafeImportPath(rawPath)
    seenPaths.push(safePath)
  }

  const rootPrefix = commonArchiveRootPrefix(seenPaths)

  for (const entry of catalog) {
    if (entry.directory) continue
    const safePath = normalizeOrderPath(entry.path)

    if (entry.encrypted) {
      skipped.push({ path: safePath, reason: 'зашифрованная запись' })
      continue
    }
    if (entry.symlink) {
      skipped.push({ path: safePath, reason: 'симлинк' })
      continue
    }

    const junk = skipReasonForImportPath(safePath)
    const unpacked = unpackArchiveEntry(new Uint8Array(archiveBytes), entry, unpackedTotal)
    unpackedTotal = unpacked.unpackedTotal
    const bytes = Buffer.from(unpacked.bytes)

    if (junk) {
      skipped.push({ path: safePath, reason: junk })
      continue
    }
    if (isIndexFileName(safePath)) {
      if (isRootIndexPath(safePath, rootPrefix)) indexCandidates.set(safePath, decodeIndexFileBytes(bytes))
      continue
    }
    if (!looksLikePngOrJpeg(bytes)) {
      skipped.push({ path: safePath, reason: 'не PNG/JPEG' })
      continue
    }
    try {
      inspectImageBytes(bytes)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'повреждённое изображение'
      skipped.push({ path: safePath, reason })
      continue
    }
    images.push({ path: safePath, bytes })
  }

  const rootIndexPath = rootPrefix ? `${rootPrefix}/index.txt` : 'index.txt'
  const indexText = [...indexCandidates.entries()].find(([candidate]) => (
    candidate.toLowerCase() === rootIndexPath.toLowerCase()
  ))?.[1] ?? null

  if (images.length === 0) throw new ScreenshotLessonError(400, 'В архиве нет PNG/JPG')
  if (images.length > MAX_SCREENS_PER_LESSON) {
    throw new ScreenshotLessonError(400, `В уроке не больше ${MAX_SCREENS_PER_LESSON} скриншотов`)
  }
  return { images, skipped, indexText, rootPrefix }
}

function finishArchiveImages(
  images: NamedImage[],
  skipped: ScreenshotSkip[],
  indexCandidates: Map<string, string>,
  rootPrefix: string,
): ArchiveReadResult {
  const rootIndexPath = rootPrefix ? `${rootPrefix}/index.txt` : 'index.txt'
  const indexText = [...indexCandidates.entries()].find(([candidate]) => (
    candidate.toLowerCase() === rootIndexPath.toLowerCase()
  ))?.[1] ?? null

  if (images.length === 0) throw new ScreenshotLessonError(400, 'В архиве нет PNG/JPG')
  if (images.length > MAX_SCREENS_PER_LESSON) {
    throw new ScreenshotLessonError(400, `В уроке не больше ${MAX_SCREENS_PER_LESSON} скриншотов`)
  }
  return { images, skipped, indexText, rootPrefix }
}

async function readRarScreenshotArchive(archiveBytes: Buffer): Promise<ArchiveReadResult> {
  let wasmBinary: ArrayBuffer
  try {
    wasmBinary = loadNodeUnrarWasm()
  } catch (error) {
    rarError(error)
  }

  let catalog
  try {
    catalog = await listRarEntries(new Uint8Array(archiveBytes), wasmBinary)
  } catch (error) {
    rarError(error)
  }
  if (catalog.length > MAX_ARCHIVE_ENTRIES) {
    throw new ScreenshotLessonError(400, `В архиве больше ${MAX_ARCHIVE_ENTRIES} записей`)
  }

  const skipped: ScreenshotSkip[] = []
  const images: NamedImage[] = []
  const indexCandidates = new Map<string, string>()
  const seenPaths: string[] = []

  for (const entry of catalog) {
    const rawPath = normalizeRarImportPath(entry.path)
    if (entry.directory) {
      const dirPath = rawPath.replace(/\/+$/, '')
      if (dirPath) assertSafeImportPath(dirPath)
      continue
    }
    seenPaths.push(assertSafeImportPath(rawPath))
  }

  const rootPrefix = commonArchiveRootPrefix(seenPaths)
  let headerTotal = 0
  for (const entry of catalog) {
    if (entry.directory || entry.encrypted || entry.symlink) continue
    if (entry.unpSize > MAX_SCREENSHOT_FILE_BYTES) {
      throw new ScreenshotLessonError(400, `Файл больше ${MAX_SCREENSHOT_FILE_BYTES} байт`)
    }
    headerTotal += entry.unpSize
    if (headerTotal > MAX_LESSON_IMAGE_BYTES) {
      throw new ScreenshotLessonError(400, `Суммарный размер скриншотов урока не больше ${MAX_LESSON_IMAGE_BYTES} байт`)
    }
  }

  let unpackedTotal = 0
  let extracted
  try {
    extracted = await extractRarEntries(
      new Uint8Array(archiveBytes),
      wasmBinary,
      (entry) => !entry.directory && !entry.encrypted && !entry.symlink,
    )
  } catch (error) {
    rarError(error)
  }

  for (const entry of extracted) {
    if (entry.directory) continue
    const safePath = normalizeOrderPath(normalizeRarImportPath(entry.path))

    if (entry.encrypted) {
      skipped.push({ path: safePath, reason: 'зашифрованная запись' })
      continue
    }
    if (entry.symlink) {
      skipped.push({ path: safePath, reason: 'симлинк' })
      continue
    }

    if (entry.unpSize > MAX_SCREENSHOT_FILE_BYTES) {
      throw new ScreenshotLessonError(400, `Файл больше ${MAX_SCREENSHOT_FILE_BYTES} байт`)
    }
    if (entry.bytes === null) throw new ScreenshotLessonError(400, 'Повреждён rar-архив')
    const bytes = Buffer.from(entry.bytes)
    if (bytes.length > MAX_SCREENSHOT_FILE_BYTES) {
      throw new ScreenshotLessonError(400, `Файл больше ${MAX_SCREENSHOT_FILE_BYTES} байт`)
    }
    unpackedTotal += bytes.length
    if (unpackedTotal > MAX_LESSON_IMAGE_BYTES) {
      throw new ScreenshotLessonError(400, `Суммарный размер скриншотов урока не больше ${MAX_LESSON_IMAGE_BYTES} байт`)
    }
    assertCompressionRatio(safePath, entry.packSize, bytes.length)

    const junk = skipReasonForImportPath(safePath)
    if (junk) {
      skipped.push({ path: safePath, reason: junk })
      continue
    }
    if (isIndexFileName(safePath)) {
      if (isRootIndexPath(safePath, rootPrefix)) indexCandidates.set(safePath, decodeIndexFileBytes(bytes))
      continue
    }
    if (!looksLikePngOrJpeg(bytes)) {
      skipped.push({ path: safePath, reason: 'не PNG/JPEG' })
      continue
    }
    try {
      inspectImageBytes(bytes)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'повреждённое изображение'
      skipped.push({ path: safePath, reason })
      continue
    }
    images.push({ path: safePath, bytes })
  }

  return finishArchiveImages(images, skipped, indexCandidates, rootPrefix)
}

export async function readScreenshotArchive(archiveBytes: Buffer): Promise<ArchiveReadResult> {
  const kind = detectArchiveKind(archiveBytes)
  if (kind === 'rar') return readRarScreenshotArchive(archiveBytes)
  if (kind === 'zip') return readZipScreenshotArchive(archiveBytes)
  throw new ScreenshotLessonError(400, 'Это не zip- или rar-архив')
}

async function fileFieldToBuffer(entry: FormDataEntryValue, label: string): Promise<Buffer> {
  if (!(entry instanceof File)) throw new ScreenshotLessonError(400, `Нет поля ${label}`)
  safeUploadName(entry.name)
  const bytes = Buffer.from(await entry.arrayBuffer())
  if (bytes.length === 0) throw new ScreenshotLessonError(400, 'Пустой файл изображения')
  return bytes
}

async function namedFileFieldToBuffer(entry: FormDataEntryValue, label: string): Promise<{ name: string; bytes: Buffer }> {
  if (!(entry instanceof File)) throw new ScreenshotLessonError(400, `Нет поля ${label}`)
  const bytes = Buffer.from(await entry.arrayBuffer())
  if (bytes.length === 0) throw new ScreenshotLessonError(400, 'Пустой файл изображения')
  return { name: entry.name, bytes }
}

export async function buffersFromMultipartFiles(form: FormData): Promise<Buffer[]> {
  const names = ['files', 'files[]']
  const buffers: Buffer[] = []
  for (const name of names) {
    for (const entry of form.getAll(name)) {
      buffers.push(await fileFieldToBuffer(entry, name))
    }
  }
  if (buffers.length === 0) throw new ScreenshotLessonError(400, 'Добавьте хотя бы один скриншот')
  return buffers
}

function formFiles(form: FormData): FormDataEntryValue[] {
  return [...form.getAll('files'), ...form.getAll('files[]')]
}

function formPaths(form: FormData): string[] {
  return [...form.getAll('paths'), ...form.getAll('paths[]')].map((value) => String(value))
}

async function readIndexField(form: FormData): Promise<string | null> {
  const entry = form.get('index')
  if (entry === null) return null
  if (typeof entry === 'string') return entry
  if (entry instanceof File) return decodeIndexFileBytes(new Uint8Array(await entry.arrayBuffer()))
  return String(entry)
}

export type FolderReadResult = {
  images: NamedImage[]
  skipped: ScreenshotSkip[]
  indexText: string | null
  rootPrefix: string
}

export async function readScreenshotFolder(
  files: { name: string; bytes: Buffer }[],
  paths: string[],
  indexText: string | null,
): Promise<FolderReadResult> {
  if (paths.length > 0 && paths.length !== files.length) {
    throw new ScreenshotLessonError(400, 'Число paths[] должно совпадать с числом файлов')
  }
  const skipped: ScreenshotSkip[] = []
  const images: NamedImage[] = []
  const relativePaths = files.map((file, index) => {
    const raw = paths[index] ?? file.name
    if (file.name.includes('\0') || file.name.replace(/\\/g, '/').split('/').includes('..')) {
      throw new ScreenshotLessonError(400, 'Некорректное имя файла')
    }
    return assertSafeImportPath(raw.replace(/\\/g, '/'))
  })
  const rootPrefix = commonArchiveRootPrefix(relativePaths)
  let resolvedIndex = indexText
  if (resolvedIndex === null) {
    for (let i = 0; i < files.length; i += 1) {
      if (isRootIndexPath(relativePaths[i]!, rootPrefix)) {
        resolvedIndex = decodeIndexFileBytes(files[i]!.bytes)
        break
      }
    }
  }

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i]!
    const relative = relativePaths[i]!
    if (file.bytes.length > MAX_SCREENSHOT_FILE_BYTES) {
      throw new ScreenshotLessonError(400, `Файл больше ${MAX_SCREENSHOT_FILE_BYTES} байт`)
    }
    const junk = skipReasonForImportPath(relative)
    if (junk) {
      skipped.push({ path: relative, reason: junk })
      continue
    }
    if (isIndexFileName(relative)) continue
    if (!looksLikePngOrJpeg(file.bytes)) {
      skipped.push({ path: relative, reason: 'не PNG/JPEG' })
      continue
    }
    try {
      inspectImageBytes(file.bytes)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'повреждённое изображение'
      skipped.push({ path: relative, reason })
      continue
    }
    images.push({ path: relative, bytes: file.bytes })
  }

  if (images.length === 0) throw new ScreenshotLessonError(400, 'Нет PNG/JPG для импорта')
  if (images.length > MAX_SCREENS_PER_LESSON) {
    throw new ScreenshotLessonError(400, `В уроке не больше ${MAX_SCREENS_PER_LESSON} скриншотов`)
  }
  return { images, skipped, indexText: resolvedIndex, rootPrefix }
}

function orderImportedImages(
  images: NamedImage[],
  indexText: string | null,
  rootPrefix: string,
): { buffers: Buffer[]; warnings: IndexOrderWarning[] } {
  const ordered = orderByIndexFile(images, (item) => item.path, indexText, rootPrefix)
  return { buffers: ordered.ordered.map((item) => item.bytes), warnings: ordered.warnings }
}

async function collectImportedScreenshots(form: FormData): Promise<{
  buffers: Buffer[]
  skipped: ScreenshotSkip[]
  warnings: IndexOrderWarning[]
  report: boolean
}> {
  const archiveEntry = form.get('archive')
  const files = formFiles(form)
  const paths = formPaths(form)
  const indexText = await readIndexField(form)

  if (archiveEntry !== null && files.length > 0) {
    throw new ScreenshotLessonError(400, 'Передайте либо файлы, либо архив ZIP/RAR')
  }

  if (archiveEntry !== null) {
    if (!(archiveEntry instanceof File)) throw new ScreenshotLessonError(400, 'Нет поля archive')
    const archiveBytes = Buffer.from(await archiveEntry.arrayBuffer())
    const parsed = await readScreenshotArchive(archiveBytes)
    const ordered = orderImportedImages(parsed.images, parsed.indexText, parsed.rootPrefix)
    return { buffers: ordered.buffers, skipped: parsed.skipped, warnings: ordered.warnings, report: true }
  }

  if (paths.length > 0 || indexText !== null) {
    const named: { name: string; bytes: Buffer }[] = []
    for (const entry of files) named.push(await namedFileFieldToBuffer(entry, 'files'))
    if (named.length === 0) throw new ScreenshotLessonError(400, 'Добавьте хотя бы один скриншот')
    const parsed = await readScreenshotFolder(named, paths, indexText)
    const ordered = orderImportedImages(parsed.images, parsed.indexText, parsed.rootPrefix)
    return { buffers: ordered.buffers, skipped: parsed.skipped, warnings: ordered.warnings, report: true }
  }

  const buffers = await buffersFromMultipartFiles(form)
  return { buffers, skipped: [], warnings: [], report: false }
}

function parseInsertIndex(form: FormData, lesson: Lesson): number {
  const raw = form.get('insertIndex')
  if (raw === null || raw === undefined || raw === '') return lesson.screens.length
  const text = String(raw)
  const value = Number.parseInt(text, 10)
  if (!Number.isFinite(value) || value < 0 || value > lesson.screens.length) {
    throw new ScreenshotLessonError(400, 'Некорректный insertIndex')
  }
  return value
}

async function validateNewImages(
  buffers: Buffer[],
  lesson: Lesson | null,
  lessonRoot: string | null,
): Promise<InspectedImage[]> {
  const screenCount = lesson?.screens.length ?? 0
  let totalBytes = 0
  if (lesson && lessonRoot) totalBytes = await totalOriginalBytes(lessonRoot, lesson)
  if (screenCount + buffers.length > MAX_SCREENS_PER_LESSON) {
    throw new ScreenshotLessonError(400, `В уроке не больше ${MAX_SCREENS_PER_LESSON} скриншотов`)
  }
  const inspected: InspectedImage[] = []
  let pendingBytes = 0
  for (const buffer of buffers) {
    const info = inspectImageBytes(buffer)
    if (info.bytes > MAX_SCREENSHOT_FILE_BYTES) {
      throw new ScreenshotLessonError(400, `Файл больше ${MAX_SCREENSHOT_FILE_BYTES} байт`)
    }
    if (info.width <= 0 || info.height <= 0 || info.width > MAX_IMAGE_DIMENSION || info.height > MAX_IMAGE_DIMENSION) {
      throw new ScreenshotLessonError(400, 'Недопустимый размер изображения')
    }
    inspected.push(info)
    pendingBytes += info.bytes
  }
  if (totalBytes + pendingBytes > MAX_LESSON_IMAGE_BYTES) {
    throw new ScreenshotLessonError(400, `Суммарный размер скриншотов урока не больше ${MAX_LESSON_IMAGE_BYTES} байт`)
  }
  return inspected
}

async function writeScreenshots(
  lessonRoot: string,
  startNumber: number,
  inspected: InspectedImage[],
  buffers: Buffer[],
): Promise<{ screens: LessonScreen[]; paths: string[] }> {
  await mkdir(path.join(lessonRoot, 'original'), { recursive: true })
  const screens: LessonScreen[] = []
  const paths: string[] = []
  for (let i = 0; i < inspected.length; i += 1) {
    const info = inspected[i]!
    const buffer = buffers[i]!
    const screenNum = startNumber + i
    const screenId = `s${screenNum}`
    const ext = screenshotExtension(info.format)
    const relative = `original/${screenId}.${ext}`
    assertSafeScreenshotRelative(relative)
    const file = resolveOriginalFile(lessonRoot, relative)
    await writeFile(file, buffer)
    paths.push(relative)
    screens.push(screenFromImage(screenId, screenNum - 1, info, relative))
  }
  return { screens, paths }
}

export type CreateScreenshotLessonOptions = {
  description?: string
  courseId?: string
  containsSensitiveData?: boolean
  importSource?: LessonImportSource
}

export async function createScreenshotLesson(
  lessonsDir: string,
  title: string,
  buffers: Buffer[],
  options: CreateScreenshotLessonOptions = {},
): Promise<Lesson> {
  const inspected = await validateNewImages(buffers, null, null)
  const id = allocateLessonId(lessonsDir, title)
  const root = lessonDir(lessonsDir, id)
  await mkdir(root, { recursive: true })
  const { screens } = await writeScreenshots(root, 1, inspected, buffers)
  const lesson = buildLessonSkeleton(id, title, options.description ?? '')
  lesson.screens = screens
  lesson.steps = screens.map((screen, index) => defaultStep(screen.id, index, screen.title))
  if (screens[0]) {
    lesson.viewport = { ...screens[0].viewport }
  }
  reindexSteps(lesson)
  lesson.meta.generatedAt = new Date().toISOString()
  lesson.meta.sourceKind = 'screenshots'
  if (options.courseId) lesson.meta.courseId = options.courseId
  if (typeof options.containsSensitiveData === 'boolean') {
    lesson.meta.containsSensitiveData = options.containsSensitiveData
  }
  if (options.importSource) lesson.meta.importSource = options.importSource
  const lessonPath = path.join(root, 'lesson.json')
  await writeLessonAtomic(lessonPath, lesson)
  await writeCatalog(lessonsDir)
  return parseLesson(JSON.parse(await readFile(lessonPath, 'utf8')))
}

export async function createLessonFromScreenshots(
  lessonsDir: string,
  title: string,
  description: string,
  buffers: Buffer[],
): Promise<Lesson> {
  return createScreenshotLesson(lessonsDir, title, buffers, { description })
}

export async function addScreensToLesson(
  lessonsDir: string,
  lessonId: string,
  insertIndex: number,
  buffers: Buffer[],
): Promise<Lesson> {
  return withLessonLock(lessonId, async () => {
    const root = lessonDir(lessonsDir, lessonId)
    const file = lessonFile(lessonsDir, lessonId)
    if (!existsSync(file)) throw new ScreenshotLessonError(404, 'Урок не найден')
    const lesson = parseLesson(JSON.parse(await readFile(file, 'utf8')))
    assertScreenshotLesson(lesson)
    const inspected = await validateNewImages(buffers, lesson, root)
    const start = nextScreenNumber(lesson.screens)
    const { screens: added } = await writeScreenshots(root, start, inspected, buffers)
    const index = Math.max(0, Math.min(insertIndex, lesson.screens.length))
    lesson.screens.splice(index, 0, ...added)
    const newSteps = added.map((screen, offset) => defaultStep(screen.id, index + offset, screen.title))
    lesson.steps.splice(index, 0, ...newSteps)
    reindexSteps(lesson)
    await writeLessonAtomic(file, lesson)
    await writeCatalog(lessonsDir)
    return parseLesson(lesson)
  })
}

export async function replaceScreenImage(
  lessonsDir: string,
  lessonId: string,
  screenId: string,
  buffer: Buffer,
): Promise<Lesson> {
  assertScreenId(screenId)
  return withLessonLock(lessonId, async () => {
    const root = lessonDir(lessonsDir, lessonId)
    const file = lessonFile(lessonsDir, lessonId)
    if (!existsSync(file)) throw new ScreenshotLessonError(404, 'Урок не найден')
    const lesson = parseLesson(JSON.parse(await readFile(file, 'utf8')))
    assertScreenshotLesson(lesson)
    const screen = lesson.screens.find((item) => item.id === screenId)
    if (!screen) throw new ScreenshotLessonError(404, 'Экран не найден')
    const oldRelative = screen.screenshot
    const oldW = screen.viewport.width
    const oldH = screen.viewport.height
    const inspected = inspectImageBytes(buffer)
    let oldSize = 0
    try {
      oldSize = (await stat(resolveOriginalFile(root, oldRelative))).size
    } catch {
      oldSize = 0
    }
    const withoutOld = (await totalOriginalBytes(root, lesson)) - oldSize
    if (inspected.bytes > MAX_SCREENSHOT_FILE_BYTES) {
      throw new ScreenshotLessonError(400, `Файл больше ${MAX_SCREENSHOT_FILE_BYTES} байт`)
    }
    if (inspected.width <= 0 || inspected.height <= 0 || inspected.width > MAX_IMAGE_DIMENSION || inspected.height > MAX_IMAGE_DIMENSION) {
      throw new ScreenshotLessonError(400, 'Недопустимый размер изображения')
    }
    if (withoutOld + inspected.bytes > MAX_LESSON_IMAGE_BYTES) {
      throw new ScreenshotLessonError(400, `Суммарный размер скриншотов урока не больше ${MAX_LESSON_IMAGE_BYTES} байт`)
    }
    const newRelative = nextScreenshotPath(oldRelative, inspected.format)
    const newFile = resolveOriginalFile(root, newRelative)
    await mkdir(path.dirname(newFile), { recursive: true })
    await writeFile(newFile, buffer)
    try {
      for (const hotspot of screen.hotspots) {
        hotspot.box = rescaleBox(hotspot.box, oldW, oldH, inspected.width, inspected.height)
      }
      screen.screenshot = newRelative
      screen.viewport = { width: inspected.width, height: inspected.height }
      await writeLessonAtomic(file, lesson)
    } catch (error) {
      await rm(newFile, { force: true })
      throw error
    }
    if (newRelative !== oldRelative) {
      await unlink(resolveOriginalFile(root, oldRelative)).catch(() => undefined)
    }
    await writeCatalog(lessonsDir)
    return parseLesson(lesson)
  })
}

export async function deleteScreenshotScreen(
  lessonsDir: string,
  lessonId: string,
  screenId: string,
): Promise<Lesson> {
  assertScreenId(screenId)
  return withLessonLock(lessonId, async () => {
    const root = lessonDir(lessonsDir, lessonId)
    const file = lessonFile(lessonsDir, lessonId)
    if (!existsSync(file)) throw new ScreenshotLessonError(404, 'Урок не найден')
    const lesson = parseLesson(JSON.parse(await readFile(file, 'utf8')))
    assertScreenshotLesson(lesson)
    const screenIndex = lesson.screens.findIndex((item) => item.id === screenId)
    if (screenIndex < 0) throw new ScreenshotLessonError(404, 'Экран не найден')
    const [screen] = lesson.screens.splice(screenIndex, 1)
    if (!screen) throw new ScreenshotLessonError(404, 'Экран не найден')
    const removedSteps = lesson.steps.filter((step) => step.screenId === screenId)
    lesson.steps = lesson.steps.filter((step) => step.screenId !== screenId)
    for (const step of removedSteps) {
      if (step.audio) {
        const audioPath = path.resolve(root, step.audio)
        if (isInsideRoot(root, audioPath) && !hasDotSegment(root, audioPath)) {
          await unlink(audioPath).catch(() => undefined)
        }
      }
    }
    if (lesson.screens.length === 0) {
      lesson.viewport = { width: 1280, height: 800 }
    } else if (screenIndex === 0) {
      lesson.viewport = { ...lesson.screens[0]!.viewport }
    }
    reindexSteps(lesson)
    await writeLessonAtomic(file, lesson)
    await unlink(resolveOriginalFile(root, screen.screenshot)).catch(() => undefined)
    await writeCatalog(lessonsDir)
    return parseLesson(lesson)
  })
}

export async function handleCreateFromScreenshotsMultipart(
  lessonsDir: string,
  form: FormData,
): Promise<Lesson | ScreenshotImportResult> {
  const title = String(form.get('title') ?? '')
  const description = String(form.get('description') ?? '')
  const collected = await collectImportedScreenshots(form)
  const lesson = await createLessonFromScreenshots(lessonsDir, title, description, collected.buffers)
  if (!collected.report) return lesson
  return {
    lesson,
    imported: collected.buffers.length,
    skipped: collected.skipped,
    warnings: collected.warnings,
  }
}

export async function handleAddScreensMultipart(
  lessonsDir: string,
  lessonId: string,
  form: FormData,
): Promise<Lesson | ScreenshotImportResult> {
  const file = lessonFile(lessonsDir, lessonId)
  if (!existsSync(file)) throw new ScreenshotLessonError(404, 'Урок не найден')
  const lesson = parseLesson(JSON.parse(await readFile(file, 'utf8')))
  const insertIndex = parseInsertIndex(form, lesson)
  const collected = await collectImportedScreenshots(form)
  const updated = await addScreensToLesson(lessonsDir, lessonId, insertIndex, collected.buffers)
  if (!collected.report) return updated
  return {
    lesson: updated,
    imported: collected.buffers.length,
    skipped: collected.skipped,
    warnings: collected.warnings,
  }
}

export async function handleReplaceScreenMultipart(
  lessonsDir: string,
  lessonId: string,
  screenId: string,
  form: FormData,
): Promise<Lesson> {
  const entry = form.get('file')
  if (entry === null) throw new ScreenshotLessonError(400, 'Нет поля file')
  const buffer = await fileFieldToBuffer(entry, 'file')
  return replaceScreenImage(lessonsDir, lessonId, screenId, buffer)
}