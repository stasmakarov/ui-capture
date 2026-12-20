import type { Box, Hotspot, Lesson, LessonStep, SelectOption, StepAction } from '../../shared/lesson.ts'
import { DEFAULT_AUTO_RENDER_MATCH_THRESHOLD } from '../../shared/lesson.ts'
import {
  commonArchiveRootPrefix,
  decodeIndexFileBytes,
  isRootIndexPath,
  normalizeOrderPath,
  orderByIndexFile,
  type IndexOrderWarning,
} from '../../shared/screenshotOrder.ts'

export const MAX_SCREENSHOT_FILE_BYTES = 15 * 1024 * 1024
export const MAX_SCREENS_PER_LESSON = 100
export const MAX_LESSON_IMAGE_BYTES = 200 * 1024 * 1024
export const MAX_IMAGE_DIMENSION = 16_384
export const WARN_IMAGE_SIDE = 3840
export const RESIZE_IMAGE_SIDE = 1920
export const MIN_ZONE_SIZE = 12
export const MAX_ARCHIVE_ENTRIES = 500
export const MAX_COMPRESSION_RATIO = 100

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const NESTED_ARCHIVE_EXT = /\.(?:zip|7z|rar|tar|gz|tgz|bz2|xz)$/i
const JUNK_BASENAMES = new Set(['thumbs.db', 'desktop.ini'])

export type ScreenshotSkip = { path: string; reason: string }

export type ScreenshotImportReport = {
  imported: number
  skipped: ScreenshotSkip[]
  warnings: IndexOrderWarning[]
}

export type InspectedClientImage = {
  format: 'png' | 'jpeg'
  width: number
  height: number
  bytes: number
}

export type PreviewShot = {
  id: string
  name: string
  path: string
  file: File
  previewUrl: string
  width: number
  height: number
  bytes: number
  oversized: boolean
}

export type FolderImportSource = {
  kind: 'folder'
  paths: string[]
  indexText: string | null
}

export type ZipImportSource = {
  kind: 'zip'
  archive: File
}

export type FilesImportSource = {
  kind: 'files'
}

export type ImportSource = FolderImportSource | ZipImportSource | FilesImportSource

export type PreparedImport = {
  shots: PreviewShot[]
  skipped: ScreenshotSkip[]
  warnings: IndexOrderWarning[]
  source: ImportSource
}

export function isScreenshotLesson(lesson: Pick<Lesson, 'meta'>): boolean {
  return lesson.meta.sourceKind === 'screenshots'
}

export function skipReasonForImportPath(relative: string): string | null {
  const normalized = normalizeOrderPath(relative)
  const segments = normalized.split('/').filter(Boolean)
  if (segments.some((part) => part === '__MACOSX')) return 'служебный каталог __MACOSX'
  if (segments.some((part) => part.startsWith('.'))) return 'скрытый файл'
  const base = segments[segments.length - 1] ?? ''
  if (JUNK_BASENAMES.has(base.toLowerCase())) return 'служебный файл'
  if (NESTED_ARCHIVE_EXT.test(base)) return 'вложенный архив'
  return null
}

export function isIndexFileName(relative: string): boolean {
  const base = normalizeOrderPath(relative).split('/').filter(Boolean).pop() ?? ''
  return base.toLowerCase() === 'index.txt'
}

function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && PNG_SIGNATURE.every((value, index) => bytes[index] === value)
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
}

function readU32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset]! << 24) | (bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!) >>> 0
}

function readU16(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset]! << 8) | bytes[offset + 1]!) >>> 0
}

function readPngDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 24) throw new Error('Повреждённый PNG')
  const type = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!)
  if (type !== 'IHDR') throw new Error('Повреждённый PNG: нет IHDR')
  return { width: readU32(bytes, 16), height: readU32(bytes, 20) }
}

function readJpegDimensions(bytes: Uint8Array): { width: number; height: number } {
  let offset = 2
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1
      continue
    }
    const marker = bytes[offset + 1]
    if (marker === undefined) break
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2
      continue
    }
    if (offset + 3 >= bytes.length) break
    const length = readU16(bytes, offset + 2)
    if (length < 2) throw new Error('Повреждённый JPEG')
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (offset + 8 >= bytes.length) throw new Error('Повреждённый JPEG')
      return { height: readU16(bytes, offset + 5), width: readU16(bytes, offset + 7) }
    }
    offset += 2 + length
  }
  throw new Error('Повреждённый JPEG: не найден кадр SOF')
}

export function inspectClientImage(bytes: Uint8Array): InspectedClientImage {
  if (bytes.length === 0) throw new Error('Пустой файл изображения')
  if (isPng(bytes)) {
    const { width, height } = readPngDimensions(bytes)
    return { format: 'png', width, height, bytes: bytes.length }
  }
  if (isJpeg(bytes)) {
    const { width, height } = readJpegDimensions(bytes)
    return { format: 'jpeg', width, height, bytes: bytes.length }
  }
  throw new Error('Поддерживаются только PNG и JPEG')
}

export function imageSideWarning(width: number, height: number): boolean {
  return width > WARN_IMAGE_SIDE || height > WARN_IMAGE_SIDE
}

export function fileIssue(file: { name: string; size: number }, inspected?: InspectedClientImage | null, inspectError?: string): string | null {
  if (file.size > MAX_SCREENSHOT_FILE_BYTES) return `Файл больше ${MAX_SCREENSHOT_FILE_BYTES / (1024 * 1024)} МБ`
  if (inspectError) return inspectError
  if (!inspected) return 'Не удалось прочитать изображение'
  if (inspected.width <= 0 || inspected.height <= 0 || inspected.width > MAX_IMAGE_DIMENSION || inspected.height > MAX_IMAGE_DIMENSION) {
    return 'Недопустимый размер изображения'
  }
  return null
}

let shotSeq = 0

export function nextShotId(): string {
  shotSeq += 1
  return `shot-${shotSeq}`
}

export function revokeShotUrls(shots: readonly PreviewShot[]): void {
  for (const shot of shots) URL.revokeObjectURL(shot.previewUrl)
}

export async function previewShotFromFile(file: File, relativePath = file.name): Promise<PreviewShot> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const inspected = inspectClientImage(bytes)
  const issue = fileIssue(file, inspected)
  if (issue) throw new Error(issue)
  return {
    id: nextShotId(),
    name: file.name,
    path: relativePath || file.name,
    file,
    previewUrl: URL.createObjectURL(file),
    width: inspected.width,
    height: inspected.height,
    bytes: inspected.bytes,
    oversized: imageSideWarning(inspected.width, inspected.height),
  }
}

export function relativePathOf(file: File): string {
  const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath
  return relative && relative.trim() ? relative.replace(/\\/g, '/') : file.name
}

type NamedBytes = { path: string; file: File; bytes: Uint8Array }

export async function prepareFolderImport(files: readonly File[]): Promise<PreparedImport> {
  const skipped: ScreenshotSkip[] = []
  const named: NamedBytes[] = []
  const relativePaths = files.map((file) => relativePathOf(file))
  const rootPrefix = commonArchiveRootPrefix(relativePaths)
  let indexText: string | null = null

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i]!
    const relative = relativePaths[i]!
    const junk = skipReasonForImportPath(relative)
    if (junk) {
      skipped.push({ path: relative, reason: junk })
      continue
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (isIndexFileName(relative)) {
      if (isRootIndexPath(relative, rootPrefix) && indexText === null) {
        indexText = decodeIndexFileBytes(bytes)
      }
      continue
    }
    if (file.size > MAX_SCREENSHOT_FILE_BYTES) {
      skipped.push({ path: relative, reason: `файл больше ${MAX_SCREENSHOT_FILE_BYTES / (1024 * 1024)} МБ` })
      continue
    }
    try {
      inspectClientImage(bytes)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'не PNG/JPEG'
      skipped.push({ path: relative, reason: reason === 'Поддерживаются только PNG и JPEG' ? 'не PNG/JPEG' : reason })
      continue
    }
    named.push({ path: relative, file, bytes })
  }

  const ordered = orderByIndexFile(named, (item) => item.path, indexText, rootPrefix)
  const shots: PreviewShot[] = []
  for (const item of ordered.ordered) {
    shots.push(await previewShotFromFile(item.file, item.path))
  }
  return {
    shots,
    skipped,
    warnings: ordered.warnings,
    source: { kind: 'folder', paths: shots.map((shot) => shot.path), indexText },
  }
}

export async function prepareLooseFiles(files: readonly File[]): Promise<PreparedImport> {
  const skipped: ScreenshotSkip[] = []
  const accepted: File[] = []
  for (const file of files) {
    const relative = relativePathOf(file)
    const junk = skipReasonForImportPath(relative)
    if (junk) {
      skipped.push({ path: relative, reason: junk })
      continue
    }
    if (file.size > MAX_SCREENSHOT_FILE_BYTES) {
      skipped.push({ path: relative, reason: `файл больше ${MAX_SCREENSHOT_FILE_BYTES / (1024 * 1024)} МБ` })
      continue
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      inspectClientImage(bytes)
      accepted.push(file)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'не PNG/JPEG'
      skipped.push({ path: relative, reason: reason === 'Поддерживаются только PNG и JPEG' ? 'не PNG/JPEG' : reason })
    }
  }
  const ordered = orderByIndexFile(accepted, (file) => relativePathOf(file), null)
  const shots: PreviewShot[] = []
  for (const file of ordered.ordered) {
    shots.push(await previewShotFromFile(file, relativePathOf(file)))
  }
  return { shots, skipped, warnings: [], source: { kind: 'files' } }
}

export function mergePreviewShots(current: PreviewShot[], incoming: PreviewShot[]): PreviewShot[] {
  return [...current, ...incoming]
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return [...items]
  const next = [...items]
  const [item] = next.splice(from, 1)
  if (item === undefined) return [...items]
  next.splice(to, 0, item)
  return next
}

export function appendCreateForm(input: {
  title: string
  description: string
  shots: readonly PreviewShot[]
  source: ImportSource
  orderDirty: boolean
}): FormData {
  const form = new FormData()
  form.append('title', input.title)
  form.append('description', input.description)
  appendImportPayload(form, input.shots, input.source, input.orderDirty)
  return form
}

export function appendAddForm(input: {
  insertIndex: number
  shots: readonly PreviewShot[]
  source: ImportSource
  orderDirty: boolean
}): FormData {
  const form = new FormData()
  form.append('insertIndex', String(input.insertIndex))
  appendImportPayload(form, input.shots, input.source, input.orderDirty)
  return form
}

function appendImportPayload(
  form: FormData,
  shots: readonly PreviewShot[],
  source: ImportSource,
  orderDirty: boolean,
): void {
  if (!orderDirty && source.kind === 'zip') {
    form.append('archive', source.archive, source.archive.name)
    return
  }
  if (!orderDirty && source.kind === 'folder') {
    for (const shot of shots) {
      form.append('files', shot.file, shot.file.name)
      form.append('paths[]', shot.path)
    }
    if (source.indexText !== null) {
      form.append('index', new Blob([source.indexText], { type: 'text/plain' }), 'index.txt')
    }
    return
  }
  for (const shot of shots) form.append('files', shot.file, shot.file.name)
}

export function unwrapLessonPayload(payload: unknown): { lesson: Lesson; report: ScreenshotImportReport | null } {
  if (!payload || typeof payload !== 'object') throw new Error('Пустой ответ студии')
  const record = payload as { lesson?: Lesson; imported?: number; skipped?: ScreenshotSkip[]; warnings?: IndexOrderWarning[]; id?: string }
  if (record.lesson && typeof record.lesson === 'object') {
    return {
      lesson: record.lesson,
      report: {
        imported: record.imported ?? record.lesson.screens.length,
        skipped: record.skipped ?? [],
        warnings: record.warnings ?? [],
      },
    }
  }
  if (typeof record.id === 'string') {
    return { lesson: payload as Lesson, report: null }
  }
  throw new Error('Некорректный ответ студии')
}

export function reportLines(report: ScreenshotImportReport): string[] {
  const lines = [`Принято скриншотов: ${report.imported}`]
  for (const item of report.skipped) lines.push(`Пропущен ${item.path}: ${item.reason}`)
  for (const warning of report.warnings) {
    if (warning.kind === 'unlisted') lines.push(`Нет в index.txt, добавлен в конец: ${warning.path}`)
    else lines.push(`В index.txt нет картинки: ${warning.path}`)
  }
  return lines
}

export function clientPointToViewport(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  viewport: { width: number; height: number },
): { x: number; y: number } {
  const width = rect.width || 1
  const height = rect.height || 1
  return {
    x: Math.round((clientX - rect.left) * (viewport.width / width)),
    y: Math.round((clientY - rect.top) * (viewport.height / height)),
  }
}

export function clampBox(box: Box, viewport: { width: number; height: number }, minSize = MIN_ZONE_SIZE): Box {
  const maxW = Math.max(0, viewport.width)
  const maxH = Math.max(0, viewport.height)
  let width = Math.max(minSize, Math.round(box.width))
  let height = Math.max(minSize, Math.round(box.height))
  width = Math.min(width, maxW)
  height = Math.min(height, maxH)
  let x = Math.round(box.x)
  let y = Math.round(box.y)
  x = Math.max(0, Math.min(x, Math.max(0, maxW - width)))
  y = Math.max(0, Math.min(y, Math.max(0, maxH - height)))
  return { x, y, width, height }
}

export function boxFromDrag(
  start: { x: number; y: number },
  end: { x: number; y: number },
  viewport: { width: number; height: number },
): Box {
  const x = Math.min(start.x, end.x)
  const y = Math.min(start.y, end.y)
  const width = Math.abs(end.x - start.x)
  const height = Math.abs(end.y - start.y)
  return clampBox({ x, y, width, height }, viewport)
}

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export function resizeBox(
  box: Box,
  handle: ResizeHandle,
  point: { x: number; y: number },
  viewport: { width: number; height: number },
): Box {
  let left = box.x
  let top = box.y
  let right = box.x + box.width
  let bottom = box.y + box.height
  if (handle.includes('w')) left = point.x
  if (handle.includes('e')) right = point.x
  if (handle.includes('n')) top = point.y
  if (handle.includes('s')) bottom = point.y
  if (handle === 'n' || handle === 's') {
    left = box.x
    right = box.x + box.width
  }
  if (handle === 'e' || handle === 'w') {
    top = box.y
    bottom = box.y + box.height
  }
  return boxFromDrag({ x: left, y: top }, { x: right, y: bottom }, viewport)
}

export function pointInBox(point: { x: number; y: number }, box: Box): boolean {
  return point.x >= box.x && point.y >= box.y && point.x <= box.x + box.width && point.y <= box.y + box.height
}

export function zoneIsDrawn(box: Box | undefined): boolean {
  return !!box && box.width >= MIN_ZONE_SIZE && box.height >= MIN_ZONE_SIZE
}

export function screenshotStepIssues(lesson: Lesson, step: LessonStep): string[] {
  const issues: string[] = []
  const screen = lesson.screens.find((item) => item.id === step.screenId)
  const hotspot = screen?.hotspots.find((item) => item.id === step.hotspotId)
  if (!zoneIsDrawn(hotspot?.box)) issues.push('Нет активной зоны')
  const flexibleInput = step.action === 'input' && (step.inputMatchMode === 'anyNonEmpty' || step.inputMatchMode === 'anyFile' || step.inputMatchMode === 'relativeDate')
  if ((step.action === 'input' || step.action === 'select') && !flexibleInput && !step.expectedValue.trim()) {
    issues.push('Не указано ожидаемое значение')
  }
  if (step.action === 'select' && (hotspot?.options?.length ?? 0) < 2) {
    issues.push('Нужно не меньше двух вариантов списка')
  }
  return issues
}

export function screenshotLessonIssues(lesson: Lesson): { stepId: string; issues: string[] }[] {
  return lesson.steps
    .map((step) => ({ stepId: step.id, issues: screenshotStepIssues(lesson, step) }))
    .filter((item) => item.issues.length > 0)
}

export function relinkScreenshotLesson(lesson: Lesson): Lesson {
  const screensById = new Map(lesson.screens.map((screen) => [screen.id, screen]))
  const screens = lesson.steps
    .map((step) => screensById.get(step.screenId))
    .filter((screen): screen is Lesson['screens'][number] => !!screen)
  const leftover = lesson.screens.filter((screen) => !screens.some((item) => item.id === screen.id))
  const orderedScreens = [...screens, ...leftover]
  const steps = lesson.steps.map((step, index) => ({
    ...step,
    index,
    nextScreenId: lesson.steps[index + 1]?.screenId ?? null,
  }))
  return {
    ...lesson,
    screens: orderedScreens,
    steps,
    viewport: orderedScreens[0]?.viewport ?? lesson.viewport,
    meta: {
      ...lesson.meta,
      stepCount: steps.length,
      autoRenderMatchThreshold: lesson.meta.autoRenderMatchThreshold ?? DEFAULT_AUTO_RENDER_MATCH_THRESHOLD,
    },
  }
}

export function applyScreenshotAction(
  lesson: Lesson,
  stepIndex: number,
  action: Extract<StepAction, 'click' | 'input' | 'select'>,
): Lesson {
  const step = lesson.steps[stepIndex]
  if (!step) return lesson
  const screens = lesson.screens.map((screen) => {
    if (screen.id !== step.screenId) return screen
    return {
      ...screen,
      hotspots: screen.hotspots.map((hotspot) => {
        if (hotspot.id !== step.hotspotId) return hotspot
        return hotspotForAction(hotspot, action)
      }),
    }
  })
  const steps = lesson.steps.map((item, index) => {
    if (index !== stepIndex) return item
    if (action === 'click') {
      const next = { ...item, action, confirm: null, expectedValue: '' }
      delete next.expectedText
      delete next.inputMatchMode
      delete next.relativeDateOffsetDays
      delete next.relativeDateFormat
      return next
    }
    if (action === 'input') {
      const next = { ...item, action, confirm: 'match' as const, expectedValue: item.action === 'input' ? item.expectedValue : '' }
      delete next.expectedText
      delete next.expectedChecked
      return next
    }
    const next = {
      ...item,
      action,
      confirm: null,
      expectedValue: item.action === 'select' ? item.expectedValue : '',
      expectedText: item.action === 'select' ? item.expectedText : '',
    }
    delete next.inputMatchMode
    delete next.relativeDateOffsetDays
    delete next.relativeDateFormat
    delete next.expectedChecked
    return next
  })
  return { ...lesson, screens, steps }
}

function hotspotForAction(hotspot: Hotspot, action: Extract<StepAction, 'click' | 'input' | 'select'>): Hotspot {
  if (action === 'click') {
    const next = { ...hotspot, kind: 'clickable' as const }
    delete next.options
    return next
  }
  if (action === 'input') {
    const next = { ...hotspot, kind: 'input' as const }
    delete next.options
    return next
  }
  const options = hotspot.options && hotspot.options.length > 0
    ? hotspot.options
    : [{ value: 'Вариант 1', text: 'Вариант 1' }, { value: 'Вариант 2', text: 'Вариант 2' }]
  return { ...hotspot, kind: 'select', options }
}

export function updateHotspotBox(lesson: Lesson, screenId: string, hotspotId: string, box: Box): Lesson {
  return {
    ...lesson,
    screens: lesson.screens.map((screen) => {
      if (screen.id !== screenId) return screen
      return {
        ...screen,
        hotspots: screen.hotspots.map((hotspot) => hotspot.id === hotspotId ? { ...hotspot, box } : hotspot),
      }
    }),
  }
}

export function updateSelectOptions(lesson: Lesson, screenId: string, hotspotId: string, options: SelectOption[]): Lesson {
  return {
    ...lesson,
    screens: lesson.screens.map((screen) => {
      if (screen.id !== screenId) return screen
      return {
        ...screen,
        hotspots: screen.hotspots.map((hotspot) => hotspot.id === hotspotId ? { ...hotspot, options } : hotspot),
      }
    }),
  }
}

export async function resizeImageFile(file: File, maxSide = RESIZE_IMAGE_SIDE): Promise<File> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close()
    throw new Error('Не удалось уменьшить изображение')
  }
  context.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  const type = file.type === 'image/jpeg' || /\.jpe?g$/i.test(file.name) ? 'image/jpeg' : 'image/png'
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((next) => next ? resolve(next) : reject(new Error('Не удалось уменьшить изображение')), type, 0.92)
  })
  const extension = type === 'image/jpeg' ? '.jpg' : '.png'
  const base = file.name.replace(/\.(png|jpe?g)$/i, '')
  return new File([blob], `${base}${extension}`, { type })
}

export async function readDroppedEntries(dataTransfer: DataTransfer): Promise<{ files: File[]; fromFolder: boolean }> {
  const items = [...dataTransfer.items]
  const entries = items
    .map((item) => item.webkitGetAsEntry?.() ?? null)
    .filter((entry): entry is FileSystemEntry => !!entry)
  if (entries.length === 0) {
    return { files: [...dataTransfer.files], fromFolder: false }
  }
  const files: File[] = []
  let fromFolder = false
  for (const entry of entries) {
    if (entry.isDirectory) fromFolder = true
    await collectEntryFiles(entry, files)
  }
  return { files, fromFolder }
}

async function collectEntryFiles(entry: FileSystemEntry, files: File[]): Promise<void> {
  if (entry.isFile) {
    const file = await fileFromEntry(entry as FileSystemFileEntry)
    const relative = entry.fullPath.replace(/^\//, '')
    Object.defineProperty(file, 'webkitRelativePath', { value: relative })
    files.push(file)
    return
  }
  if (!entry.isDirectory) return
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  const children = await readAllDirectoryEntries(reader)
  for (const child of children) await collectEntryFiles(child, files)
}

function readAllDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const all: FileSystemEntry[] = []
    const next = () => {
      reader.readEntries((batch) => {
        if (batch.length === 0) {
          resolve(all)
          return
        }
        all.push(...batch)
        next()
      }, reject)
    }
    next()
  })
}

function fileFromEntry(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject)
  })
}
