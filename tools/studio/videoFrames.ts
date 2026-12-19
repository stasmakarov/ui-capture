import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import type { LessonImportMask, LessonImportMaskMode } from '../../shared/lesson.ts'
import {
  FfmpegError,
  requireFfmpegBinaries,
  runBinary,
  type FfmpegResolveOptions,
} from './ffmpeg.ts'
import { hasDotSegment, isInsideRoot } from './safePath.ts'

/**
 * Система координат crop и масок
 * --------------------------------
 * Все прямоугольники задаются в пикселях исходного кадра видео:
 * начало — левый верхний угол полного кадра, как у непроцессного
 * `GET /api/video-sessions/:id/frame?t=`.
 *
 * - `crop` вырезает область исходного кадра.
 * - `masks` тоже задаются в координатах исходного кадра. Перед отрисовкой
 *   прямоугольник переносится в пространство после crop (`x - crop.x`,
 *   `y - crop.y`) и обрезается по границам вырезанного кадра.
 * - Предпросмотр с `processed=1` и итоговый PNG проходят один и тот же
 *   filtergraph crop → masks, поэтому пиксель на обработанном превью
 *   совпадает с пикселем извлечённого PNG.
 * - Если задан интервал `[startMs, endMs]`, маска действует только для
 *   кадров с `startMs <= tMs <= endMs`. Без интервала маска действует
 *   на всём выбранном отрезке.
 */

export const ANALYSIS_FPS = 5
export const ANALYSIS_WIDTH = 320
export const ANALYSIS_FRAME_INTERVAL_MS = 1000 / ANALYSIS_FPS
export const DIFF_LUMA_THRESHOLD = 12
export const STABLE_DIFF_RATIO = 0.004
export const DEDUP_DIFF_RATIO = 0.01
export const DEFAULT_MIN_STABLE_MS = 700
export const MIN_MIN_STABLE_MS = 300
export const MAX_MIN_STABLE_MS = 2000
export const DEFAULT_MAX_FRAMES = 100
export const MAX_FRAMES_CAP = 100
export const DEFAULT_FILL_COLOR = 'black'
export const BLUR_RADIUS = 8

const HEX_COLOR = /^#?[0-9a-fA-F]{6}$/
const NAMED_COLORS = new Set(['black', 'white', 'gray', 'grey', 'red', 'blue', 'green'])

export class VideoFramesError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'VideoFramesError'
    this.status = status
  }
}

export type Rect = {
  x: number
  y: number
  width: number
  height: number
}

export type VideoMask = Rect & {
  mode: LessonImportMaskMode
  color?: string
  startMs?: number
  endMs?: number
}

export type VideoRange = {
  startMs: number
  endMs: number
}

export type FrameSize = {
  width: number
  height: number
}

export type GrayFrame = {
  tMs: number
  width: number
  height: number
  pixels: Uint8Array
}

export type DetectedFrame = {
  index: number
  tMs: number
}

export type DetectStableFramesOptions = {
  minStableMs?: number
  maxFrames?: number
  sampleIntervalMs?: number
  stableDiffRatio?: number
  dedupDiffRatio?: number
}

export type BuiltFiltergraph = {
  graph: string
  outputLabel: string
  outputSize: FrameSize
  crop: Rect
}

export type ExtractFrameOptions = {
  sourceFile: string
  outputFile?: string
  tMs: number
  durationMs: number
  sourceSize: FrameSize
  crop?: Rect
  masks?: VideoMask[]
  format: 'png' | 'jpeg'
  resolveOptions?: FfmpegResolveOptions
  signal?: AbortSignal
  sessionId?: string
  cwd?: string
  timeoutMs?: number
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function asInteger(value: unknown, label: string): number {
  if (!isFiniteNumber(value)) throw new VideoFramesError(400, `${label} должен быть числом`)
  return Math.round(value)
}

export function parseRect(value: unknown, label: string): Rect {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new VideoFramesError(400, `${label} задан неверно`)
  }
  const raw = value as Record<string, unknown>
  const rect = {
    x: asInteger(raw.x, `${label}.x`),
    y: asInteger(raw.y, `${label}.y`),
    width: asInteger(raw.width, `${label}.width`),
    height: asInteger(raw.height, `${label}.height`),
  }
  if (rect.width <= 0 || rect.height <= 0) {
    throw new VideoFramesError(400, `${label}: ширина и высота должны быть больше нуля`)
  }
  return rect
}

export function assertRectInside(rect: Rect, size: FrameSize, label: string): void {
  if (rect.x < 0 || rect.y < 0) {
    throw new VideoFramesError(400, `${label}: координаты не могут быть отрицательными`)
  }
  if (rect.x + rect.width > size.width || rect.y + rect.height > size.height) {
    throw new VideoFramesError(400, `${label} выходит за границы кадра ${size.width}×${size.height}`)
  }
}

export function fullFrameRect(size: FrameSize): Rect {
  return { x: 0, y: 0, width: size.width, height: size.height }
}

export function normalizeCrop(crop: Rect | undefined, size: FrameSize): Rect {
  const resolved = crop ?? fullFrameRect(size)
  assertRectInside(resolved, size, 'crop')
  return resolved
}

function parseMaskMode(value: unknown, label: string): LessonImportMaskMode {
  if (value === 'fill' || value === 'blur') return value
  throw new VideoFramesError(400, `${label}.mode должен быть fill или blur`)
}

function parseMaskColor(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !value.trim()) {
    throw new VideoFramesError(400, `${label}.color должен быть строкой`)
  }
  const color = value.trim()
  if (HEX_COLOR.test(color)) return color.startsWith('#') ? color : `#${color}`
  if (NAMED_COLORS.has(color.toLowerCase())) return color.toLowerCase()
  throw new VideoFramesError(400, `${label}.color задан неверно`)
}

export function parseMask(value: unknown, index: number, size: FrameSize): VideoMask {
  const label = `masks[${index}]`
  const rect = parseRect(value, label)
  assertRectInside(rect, size, label)
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new VideoFramesError(400, `${label} задан неверно`)
  }
  const raw = value as Record<string, unknown>
  const mode = parseMaskMode(raw.mode ?? raw.style, label)
  const mask: VideoMask = { ...rect, mode }
  const color = parseMaskColor(raw.color, label)
  if (color) mask.color = color
  const hasStart = raw.startMs !== undefined
  const hasEnd = raw.endMs !== undefined
  if (hasStart !== hasEnd) {
    throw new VideoFramesError(400, `${label}: startMs и endMs задаются вместе`)
  }
  if (hasStart && hasEnd) {
    const startMs = asInteger(raw.startMs, `${label}.startMs`)
    const endMs = asInteger(raw.endMs, `${label}.endMs`)
    if (startMs < 0 || endMs < 0 || !(startMs < endMs)) {
      throw new VideoFramesError(400, `${label}: нужно 0 <= startMs < endMs`)
    }
    mask.startMs = startMs
    mask.endMs = endMs
  }
  return mask
}

export function parseMasks(value: unknown, size: FrameSize): VideoMask[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new VideoFramesError(400, 'masks должен быть массивом')
  if (value.length > 32) throw new VideoFramesError(400, 'Слишком много масок')
  return value.map((item, index) => parseMask(item, index, size))
}

export function parseRange(value: unknown, durationMs: number): VideoRange {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new VideoFramesError(400, 'Нужен отрезок range.startMs/endMs')
  }
  const raw = value as Record<string, unknown>
  const startMs = asInteger(raw.startMs, 'range.startMs')
  const endMs = asInteger(raw.endMs, 'range.endMs')
  if (startMs < 0 || endMs < 0 || !(startMs < endMs)) {
    throw new VideoFramesError(400, 'Нужно 0 <= range.startMs < range.endMs')
  }
  if (endMs > durationMs + 50) {
    throw new VideoFramesError(400, 'Отрезок выходит за длительность видео')
  }
  return { startMs, endMs: Math.min(endMs, durationMs) }
}

/**
 * Маска без интервала действует на всём отрезке.
 * Маска с интервалом действует только при startMs <= tMs <= endMs.
 */
export function isMaskActiveAt(mask: VideoMask, tMs: number): boolean {
  if (mask.startMs === undefined || mask.endMs === undefined) return true
  return tMs >= mask.startMs && tMs <= mask.endMs
}

export function selectActiveMasks(masks: readonly VideoMask[] | undefined, tMs: number): VideoMask[] {
  if (!masks || masks.length === 0) return []
  return masks.filter((mask) => isMaskActiveAt(mask, tMs))
}

export function translateMaskToCrop(mask: Rect, crop: Rect): Rect | null {
  const left = Math.max(mask.x, crop.x)
  const top = Math.max(mask.y, crop.y)
  const right = Math.min(mask.x + mask.width, crop.x + crop.width)
  const bottom = Math.min(mask.y + mask.height, crop.y + crop.height)
  const width = right - left
  const height = bottom - top
  if (width <= 0 || height <= 0) return null
  return {
    x: left - crop.x,
    y: top - crop.y,
    width,
    height,
  }
}

function ffmpegNumber(value: number): string {
  if (!Number.isInteger(value)) throw new VideoFramesError(400, 'Параметры фильтра должны быть целыми')
  return String(value)
}

function blurRadiusFor(rect: Rect): number {
  const limit = Math.max(1, Math.floor(Math.min(rect.width, rect.height) / 2) - 1)
  return Math.max(1, Math.min(BLUR_RADIUS, limit))
}

/** luma:power:chroma:power — chroma radius у ffmpeg ограничен сильнее, чем luma. */
function boxblurFilter(rect: Rect): string {
  const luma = blurRadiusFor(rect)
  const chroma = Math.max(0, Math.min(luma, Math.floor(Math.min(rect.width, rect.height) / 4) - 1))
  return `boxblur=${luma}:2:${chroma}:2`
}

function maskColor(mask: VideoMask): string {
  return mask.color ?? DEFAULT_FILL_COLOR
}

/**
 * Строит filtergraph crop + fill (`drawbox`) + blur (`boxblur` + `overlay`).
 * Координаты crop и масок — пиксели исходного кадра; маски переносятся
 * в пространство после crop. Для покадрового извлечения передавайте уже
 * отфильтрованный список `selectActiveMasks(...)`.
 */
export function buildCropMaskFiltergraph(options: {
  sourceSize: FrameSize
  crop?: Rect
  masks?: readonly VideoMask[]
  tMs?: number
  trailingFilters?: string[]
}): BuiltFiltergraph {
  const crop = normalizeCrop(options.crop, options.sourceSize)
  const active = options.tMs === undefined
    ? [...(options.masks ?? [])]
    : selectActiveMasks(options.masks, options.tMs)
  const translated: { mask: VideoMask; rect: Rect }[] = []
  for (const mask of active) {
    const rect = translateMaskToCrop(mask, crop)
    if (rect) translated.push({ mask, rect })
  }

  const parts: string[] = []
  let current = '0:v'
  const cropFilter = crop.x === 0 && crop.y === 0 && crop.width === options.sourceSize.width && crop.height === options.sourceSize.height
    ? 'format=rgb24'
    : `crop=${ffmpegNumber(crop.width)}:${ffmpegNumber(crop.height)}:${ffmpegNumber(crop.x)}:${ffmpegNumber(crop.y)},format=rgb24`
  parts.push(`[${current}]${cropFilter}[v0]`)
  current = 'v0'

  translated.forEach((item, index) => {
    const next = `v${index + 1}`
    const { rect, mask } = item
    if (mask.mode === 'fill') {
      parts.push(
        `[${current}]drawbox=x=${ffmpegNumber(rect.x)}:y=${ffmpegNumber(rect.y)}:w=${ffmpegNumber(rect.width)}:h=${ffmpegNumber(rect.height)}:color=${maskColor(mask)}:t=fill[${next}]`,
      )
    } else {
      const splitA = `s${index}a`
      const splitB = `s${index}b`
      const blurred = `b${index}`
      parts.push(`[${current}]split[${splitA}][${splitB}]`)
      parts.push(
        `[${splitB}]crop=${ffmpegNumber(rect.width)}:${ffmpegNumber(rect.height)}:${ffmpegNumber(rect.x)}:${ffmpegNumber(rect.y)},format=rgb24,${boxblurFilter(rect)}[${blurred}]`,
      )
      parts.push(`[${splitA}][${blurred}]overlay=${ffmpegNumber(rect.x)}:${ffmpegNumber(rect.y)}[${next}]`)
    }
    current = next
  })

  const trailing = options.trailingFilters?.filter(Boolean) ?? []
  if (trailing.length > 0) {
    parts.push(`[${current}]${trailing.join(',')}[vout]`)
    current = 'vout'
  }

  return {
    graph: parts.join(';'),
    outputLabel: current,
    outputSize: { width: crop.width, height: crop.height },
    crop,
  }
}

/**
 * Filtergraph анализа: crop → маски с enable по времени отрезка → fps=5 →
 * scale=320:-1 → gray. Время `t` считается от начала выбранного range,
 * потому что перед `-i` стоит `-ss range.startMs`.
 */
export function buildAnalysisFiltergraph(options: {
  sourceSize: FrameSize
  range: VideoRange
  crop?: Rect
  masks?: readonly VideoMask[]
}): BuiltFiltergraph {
  const crop = normalizeCrop(options.crop, options.sourceSize)
  const masks = options.masks ?? []
  const parts: string[] = []
  let current = '0:v'
  const cropFilter = crop.x === 0 && crop.y === 0 && crop.width === options.sourceSize.width && crop.height === options.sourceSize.height
    ? 'format=rgb24'
    : `crop=${ffmpegNumber(crop.width)}:${ffmpegNumber(crop.height)}:${ffmpegNumber(crop.x)}:${ffmpegNumber(crop.y)},format=rgb24`
  parts.push(`[${current}]${cropFilter}[v0]`)
  current = 'v0'

  masks.forEach((mask, index) => {
    const rect = translateMaskToCrop(mask, crop)
    if (!rect) return
    const next = `v${index + 1}`
    const enable = mask.startMs !== undefined && mask.endMs !== undefined
      ? `:enable='between(t,${((mask.startMs - options.range.startMs) / 1000).toFixed(3)},${((mask.endMs - options.range.startMs) / 1000).toFixed(3)})'`
      : ''
    if (mask.mode === 'fill') {
      parts.push(
        `[${current}]drawbox=x=${ffmpegNumber(rect.x)}:y=${ffmpegNumber(rect.y)}:w=${ffmpegNumber(rect.width)}:h=${ffmpegNumber(rect.height)}:color=${maskColor(mask)}:t=fill${enable}[${next}]`,
      )
    } else {
      parts.push(`[${current}]split[s${index}a][s${index}b]`)
      parts.push(
        `[s${index}b]crop=${ffmpegNumber(rect.width)}:${ffmpegNumber(rect.height)}:${ffmpegNumber(rect.x)}:${ffmpegNumber(rect.y)},format=rgb24,${boxblurFilter(rect)}[b${index}]`,
      )
      parts.push(
        `[s${index}a][b${index}]overlay=${ffmpegNumber(rect.x)}:${ffmpegNumber(rect.y)}${enable}[${next}]`,
      )
    }
    current = next
  })

  parts.push(`[${current}]fps=${ANALYSIS_FPS},scale=${ANALYSIS_WIDTH}:-1,format=gray[vout]`)
  return {
    graph: parts.join(';'),
    outputLabel: 'vout',
    outputSize: { width: crop.width, height: crop.height },
    crop,
  }
}

export function resolveMinStableMs(input: { sensitivity?: unknown; minStableMs?: unknown }): number {
  if (input.minStableMs !== undefined) {
    const value = asInteger(input.minStableMs, 'minStableMs')
    if (value < MIN_MIN_STABLE_MS || value > MAX_MIN_STABLE_MS) {
      throw new VideoFramesError(400, `minStableMs должен быть от ${MIN_MIN_STABLE_MS} до ${MAX_MIN_STABLE_MS}`)
    }
    return value
  }
  if (input.sensitivity === undefined || input.sensitivity === null || input.sensitivity === '') {
    return DEFAULT_MIN_STABLE_MS
  }
  const sensitivity = typeof input.sensitivity === 'number' ? input.sensitivity : Number(input.sensitivity)
  if (!Number.isFinite(sensitivity)) throw new VideoFramesError(400, 'sensitivity должен быть числом')
  if (sensitivity >= MIN_MIN_STABLE_MS && sensitivity <= MAX_MIN_STABLE_MS) {
    return Math.round(sensitivity)
  }
  const unit = sensitivity > 1 ? sensitivity / 100 : sensitivity
  if (unit < 0 || unit > 1) {
    throw new VideoFramesError(400, 'sensitivity должен быть от 0 до 100 либо длительностью 300–2000 мс')
  }
  return Math.round(MAX_MIN_STABLE_MS - unit * (MAX_MIN_STABLE_MS - MIN_MIN_STABLE_MS))
}

export function resolveMaxFrames(value: unknown): number {
  if (value === undefined || value === null || value === '') return DEFAULT_MAX_FRAMES
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric) || numeric < 1) throw new VideoFramesError(400, 'maxFrames должен быть положительным числом')
  return Math.min(MAX_FRAMES_CAP, Math.round(numeric))
}

export function diffRatio(a: Uint8Array, b: Uint8Array, threshold = DIFF_LUMA_THRESHOLD): number {
  if (a.length === 0 || a.length !== b.length) return 1
  let changed = 0
  for (let i = 0; i < a.length; i += 1) {
    if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > threshold) changed += 1
  }
  return changed / a.length
}

function subsampleFrames(frames: DetectedFrame[], maxFrames: number): DetectedFrame[] {
  if (frames.length <= maxFrames) {
    return frames.map((frame, index) => ({ index, tMs: frame.tMs }))
  }
  if (maxFrames === 1) return [{ index: 0, tMs: frames[Math.floor(frames.length / 2)]!.tMs }]
  const picked: DetectedFrame[] = []
  for (let i = 0; i < maxFrames; i += 1) {
    const sourceIndex = Math.round((i * (frames.length - 1)) / (maxFrames - 1))
    const frame = frames[sourceIndex]!
    if (picked.length === 0 || picked[picked.length - 1]!.tMs !== frame.tMs) {
      picked.push({ index: picked.length, tMs: frame.tMs })
    }
  }
  return picked
}

type Plateau = {
  start: number
  end: number
  mid: number
}

/**
 * Плато-детекция по последовательности grayscale-кадров.
 * Плато — серия соседних кадров с diffRatio < 0,4 % длительностью ≥ minStableMs.
 * Короткие всплывашки и непрерывная анимация отбрасываются; соседние плато
 * с отличием < 1 % объединяются; результат не длиннее maxFrames.
 */
export function detectStableFrames(
  frames: readonly GrayFrame[],
  options: DetectStableFramesOptions = {},
): DetectedFrame[] {
  if (frames.length === 0) return []
  const minStableMs = options.minStableMs ?? DEFAULT_MIN_STABLE_MS
  const maxFrames = Math.min(MAX_FRAMES_CAP, options.maxFrames ?? DEFAULT_MAX_FRAMES)
  const sampleIntervalMs = options.sampleIntervalMs ?? ANALYSIS_FRAME_INTERVAL_MS
  const stableDiffRatio = options.stableDiffRatio ?? STABLE_DIFF_RATIO
  const dedupDiffRatio = options.dedupDiffRatio ?? DEDUP_DIFF_RATIO

  const plateaus: Plateau[] = []
  let start = 0
  for (let i = 1; i <= frames.length; i += 1) {
    const broken = i === frames.length
      || diffRatio(frames[i - 1]!.pixels, frames[i]!.pixels) >= stableDiffRatio
    if (!broken) continue
    const end = i - 1
    const durationMs = (end - start + 1) * sampleIntervalMs
    if (durationMs >= minStableMs) {
      plateaus.push({ start, end, mid: Math.floor((start + end) / 2) })
    }
    start = i
  }

  const merged: Plateau[] = []
  for (const plateau of plateaus) {
    const previous = merged[merged.length - 1]
    if (
      previous
      && diffRatio(frames[previous.mid]!.pixels, frames[plateau.mid]!.pixels) < dedupDiffRatio
    ) {
      previous.end = plateau.end
      previous.mid = Math.floor((previous.start + previous.end) / 2)
      continue
    }
    merged.push({ ...plateau })
  }

  const detected = merged.map((plateau, index) => ({
    index,
    tMs: frames[plateau.mid]!.tMs,
  }))
  return subsampleFrames(detected, maxFrames)
}

export function seekSeconds(tMs: number, durationMs: number): string {
  const clamped = Math.min(durationMs, Math.max(0, Math.round(tMs)))
  const seekMs = clamped >= durationMs ? Math.max(0, durationMs - 1) : clamped
  return (seekMs / 1000).toFixed(3)
}

function assertSafeOutput(file: string, cwd: string | undefined): void {
  if (!cwd) return
  const resolved = path.resolve(file)
  if (!isInsideRoot(cwd, resolved) || hasDotSegment(cwd, resolved)) {
    throw new VideoFramesError(400, 'Некорректный путь кадра')
  }
}

export async function extractProcessedFrame(options: ExtractFrameOptions): Promise<Buffer> {
  const { ffmpeg } = await requireFfmpegBinaries(options.resolveOptions ?? {})
  const graph = buildCropMaskFiltergraph({
    sourceSize: options.sourceSize,
    crop: options.crop,
    masks: options.masks,
    tMs: options.tMs,
  })
  const codec = options.format === 'png' ? 'png' : 'mjpeg'
  const muxer = options.outputFile ? 'image2' : 'image2pipe'
  if (options.outputFile) assertSafeOutput(options.outputFile, options.cwd)
  const args = [
    '-hide_banner',
    '-loglevel', 'error',
    '-ss', seekSeconds(options.tMs, options.durationMs),
    '-i', options.sourceFile,
    '-an',
    '-frames:v', '1',
    '-filter_complex', graph.graph,
    '-map', `[${graph.outputLabel}]`,
    '-f', muxer,
    '-vcodec', codec,
  ]
  if (options.outputFile) {
    args.push('-update', '1', options.outputFile)
  } else {
    args.push('pipe:1')
  }
  const result = await runBinary({
    binary: ffmpeg,
    args,
    timeoutMs: options.timeoutMs ?? 30_000,
    signal: options.signal,
    sessionId: options.sessionId,
    collectStdout: !options.outputFile,
    maxStdoutBytes: 30 * 1024 * 1024,
    cwd: options.cwd,
  })
  if (result.code !== 0) {
    throw new VideoFramesError(500, 'Не удалось извлечь кадр')
  }
  if (options.outputFile) return Buffer.alloc(0)
  if (result.stdout.length === 0) throw new VideoFramesError(500, 'Не удалось извлечь кадр')
  return result.stdout
}

export async function extractPngFrames(options: {
  sourceFile: string
  outputDir: string
  timestampsMs: number[]
  durationMs: number
  sourceSize: FrameSize
  crop?: Rect
  masks?: VideoMask[]
  resolveOptions?: FfmpegResolveOptions
  signal?: AbortSignal
  sessionId?: string
  onProgress?: (done: number, total: number) => void
}): Promise<{ index: number; tMs: number; file: string }[]> {
  await mkdir(options.outputDir, { recursive: true })
  const written: { index: number; tMs: number; file: string }[] = []
  for (let index = 0; index < options.timestampsMs.length; index += 1) {
    if (options.signal?.aborted) throw new FfmpegError(499, 'Операция отменена')
    const tMs = options.timestampsMs[index]!
    const file = path.join(options.outputDir, `${String(index).padStart(3, '0')}.png`)
    if (!isInsideRoot(options.outputDir, file) || hasDotSegment(options.outputDir, file)) {
      throw new VideoFramesError(400, 'Некорректный путь кадра')
    }
    await extractProcessedFrame({
      sourceFile: options.sourceFile,
      outputFile: file,
      tMs,
      durationMs: options.durationMs,
      sourceSize: options.sourceSize,
      crop: options.crop,
      masks: options.masks,
      format: 'png',
      resolveOptions: options.resolveOptions,
      signal: options.signal,
      sessionId: options.sessionId,
      cwd: options.outputDir,
    })
    written.push({ index, tMs, file })
    options.onProgress?.(index + 1, options.timestampsMs.length)
  }
  return written
}

async function probeAnalysisFrameBytes(options: {
  ffmpeg: string
  sourceFile: string
  range: VideoRange
  durationMs: number
  graph: BuiltFiltergraph
  signal?: AbortSignal
  sessionId?: string
  cwd?: string
}): Promise<{ width: number; height: number; bytes: number }> {
  const result = await runBinary({
    binary: options.ffmpeg,
    args: [
      '-hide_banner',
      '-loglevel', 'error',
      '-ss', seekSeconds(options.range.startMs, options.durationMs),
      '-i', options.sourceFile,
      '-an',
      '-frames:v', '1',
      '-filter_complex', options.graph.graph,
      '-map', `[${options.graph.outputLabel}]`,
      '-f', 'rawvideo',
      'pipe:1',
    ],
    timeoutMs: 30_000,
    signal: options.signal,
    sessionId: options.sessionId,
    collectStdout: true,
    maxStdoutBytes: ANALYSIS_WIDTH * 4096,
    cwd: options.cwd,
  })
  if (result.code !== 0 || result.stdout.length === 0 || result.stdout.length % ANALYSIS_WIDTH !== 0) {
    throw new VideoFramesError(500, 'Не удалось подготовить кадры для анализа')
  }
  return {
    width: ANALYSIS_WIDTH,
    height: result.stdout.length / ANALYSIS_WIDTH,
    bytes: result.stdout.length,
  }
}

export async function sampleAnalysisFrames(options: {
  sourceFile: string
  range: VideoRange
  durationMs: number
  sourceSize: FrameSize
  crop?: Rect
  masks?: VideoMask[]
  resolveOptions?: FfmpegResolveOptions
  signal?: AbortSignal
  sessionId?: string
  cwd?: string
  onProgress?: (sampled: number, expected: number) => void
}): Promise<GrayFrame[]> {
  const { ffmpeg } = await requireFfmpegBinaries(options.resolveOptions ?? {})
  const graph = buildAnalysisFiltergraph({
    sourceSize: options.sourceSize,
    range: options.range,
    crop: options.crop,
    masks: options.masks,
  })
  const frameSize = await probeAnalysisFrameBytes({
    ffmpeg,
    sourceFile: options.sourceFile,
    range: options.range,
    durationMs: options.durationMs,
    graph,
    signal: options.signal,
    sessionId: options.sessionId,
    cwd: options.cwd,
  })
  const durationMs = Math.max(1, options.range.endMs - options.range.startMs)
  const expected = Math.max(1, Math.ceil(durationMs / ANALYSIS_FRAME_INTERVAL_MS))
  const timeoutMs = Math.min(15 * 60_000, Math.max(60_000, durationMs * 2))
  const frames: GrayFrame[] = []
  let pending: Buffer = Buffer.alloc(0)

  const result = await runBinary({
    binary: ffmpeg,
    args: [
      '-hide_banner',
      '-loglevel', 'error',
      '-ss', seekSeconds(options.range.startMs, options.durationMs),
      '-i', options.sourceFile,
      '-t', (durationMs / 1000).toFixed(3),
      '-an',
      '-filter_complex', graph.graph,
      '-map', `[${graph.outputLabel}]`,
      '-f', 'rawvideo',
      'pipe:1',
    ],
    timeoutMs,
    signal: options.signal,
    sessionId: options.sessionId,
    collectStdout: false,
    cwd: options.cwd,
    onStdout: (chunk) => {
      pending = pending.length === 0 ? Buffer.from(chunk) : Buffer.concat([pending, chunk])
      while (pending.length >= frameSize.bytes) {
        const pixels = Uint8Array.from(pending.subarray(0, frameSize.bytes))
        pending = pending.subarray(frameSize.bytes)
        const tMs = options.range.startMs + Math.round(frames.length * ANALYSIS_FRAME_INTERVAL_MS)
        frames.push({
          tMs: Math.min(tMs, options.range.endMs),
          width: frameSize.width,
          height: frameSize.height,
          pixels,
        })
        options.onProgress?.(frames.length, expected)
      }
    },
  })
  if (result.code !== 0) {
    throw new VideoFramesError(500, 'Не удалось проанализировать видео')
  }
  if (frames.length === 0) throw new VideoFramesError(500, 'Не удалось получить кадры для анализа')
  return frames
}

export async function detectFramesFromVideo(options: {
  sourceFile: string
  range: VideoRange
  durationMs: number
  sourceSize: FrameSize
  crop?: Rect
  masks?: VideoMask[]
  minStableMs?: number
  maxFrames?: number
  resolveOptions?: FfmpegResolveOptions
  signal?: AbortSignal
  sessionId?: string
  cwd?: string
  onProgress?: (sampled: number, expected: number) => void
}): Promise<DetectedFrame[]> {
  const frames = await sampleAnalysisFrames(options)
  return detectStableFrames(frames, {
    minStableMs: options.minStableMs,
    maxFrames: options.maxFrames,
  })
}

export function toImportMasks(masks: readonly VideoMask[]): LessonImportMask[] {
  return masks.map((mask) => {
    const item: LessonImportMask = {
      x: mask.x,
      y: mask.y,
      width: mask.width,
      height: mask.height,
      mode: mask.mode,
    }
    if (mask.color) item.color = mask.color
    if (mask.startMs !== undefined && mask.endMs !== undefined) {
      item.startMs = mask.startMs
      item.endMs = mask.endMs
    }
    return item
  })
}

