import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, stat, unlink, writeFile } from 'node:fs/promises'
import type http from 'node:http'
import path from 'node:path'
import {
  parseLesson,
  type Box,
  type Lesson,
  type LessonScreen,
  type LessonStep,
} from '../../shared/lesson.ts'
import { writeCatalog } from '../builder/build.ts'
import { lessonIdFromName } from '../capture/interactive.ts'
import { hasDotSegment, isInsideRoot } from './safePath.ts'
import { lessonFile, withLessonLock, writeLessonAtomic } from './lessonLock.ts'

export const MAX_SCREENSHOT_FILE_BYTES = 15 * 1024 * 1024
export const MAX_SCREENS_PER_LESSON = 100
export const MAX_LESSON_IMAGE_BYTES = 200 * 1024 * 1024
export const MAX_IMAGE_DIMENSION = 16_384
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

async function fileFieldToBuffer(entry: FormDataEntryValue, label: string): Promise<Buffer> {
  if (!(entry instanceof File)) throw new ScreenshotLessonError(400, `Нет поля ${label}`)
  safeUploadName(entry.name)
  const bytes = Buffer.from(await entry.arrayBuffer())
  if (bytes.length === 0) throw new ScreenshotLessonError(400, 'Пустой файл изображения')
  return bytes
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

export async function createLessonFromScreenshots(
  lessonsDir: string,
  title: string,
  description: string,
  buffers: Buffer[],
): Promise<Lesson> {
  const inspected = await validateNewImages(buffers, null, null)
  const id = allocateLessonId(lessonsDir, title)
  const root = lessonDir(lessonsDir, id)
  await mkdir(root, { recursive: true })
  const { screens } = await writeScreenshots(root, 1, inspected, buffers)
  const lesson = buildLessonSkeleton(id, title, description)
  lesson.screens = screens
  lesson.steps = screens.map((screen, index) => defaultStep(screen.id, index, screen.title))
  if (screens[0]) {
    lesson.viewport = { ...screens[0].viewport }
  }
  reindexSteps(lesson)
  lesson.meta.generatedAt = new Date().toISOString()
  const lessonPath = path.join(root, 'lesson.json')
  await writeLessonAtomic(lessonPath, lesson)
  await writeCatalog(lessonsDir)
  return parseLesson(JSON.parse(await readFile(lessonPath, 'utf8')))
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
): Promise<Lesson> {
  const title = String(form.get('title') ?? '')
  const description = String(form.get('description') ?? '')
  const buffers = await buffersFromMultipartFiles(form)
  return createLessonFromScreenshots(lessonsDir, title, description, buffers)
}

export async function handleAddScreensMultipart(
  lessonsDir: string,
  lessonId: string,
  form: FormData,
): Promise<Lesson> {
  const file = lessonFile(lessonsDir, lessonId)
  if (!existsSync(file)) throw new ScreenshotLessonError(404, 'Урок не найден')
  const lesson = parseLesson(JSON.parse(await readFile(file, 'utf8')))
  const insertIndex = parseInsertIndex(form, lesson)
  const buffers = await buffersFromMultipartFiles(form)
  return addScreensToLesson(lessonsDir, lessonId, insertIndex, buffers)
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