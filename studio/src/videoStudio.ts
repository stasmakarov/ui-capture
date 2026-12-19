import { resolveEffectiveSensitivity, type CourseSensitivity } from '../../shared/sensitivity.ts'

export const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024
export const MAX_VIDEO_DURATION_MS = 7_200_000
export const MAX_VIDEO_FRAMES = 100
export const MIN_STABLE_MS = 300
export const MAX_STABLE_MS = 2000
export const DEFAULT_STABLE_MS = 700
export const ALLOWED_VIDEO_EXTENSIONS = ['.mkv', '.mp4', '.mov', '.webm'] as const
export const VIDEO_FILE_ACCEPT = '.mkv,.mp4,.mov,.webm,video/x-matroska,video/mp4,video/quicktime,video/webm'
export const SENSITIVE_EXPORT_WARNING =
  'В уроке отмечены конфиденциальные данные. Перед выгрузкой или публикацией проверьте кадры и подтвердите действие.'
export const COURSE_FLAG_UNSET_NOTE =
  'У выбранного курса признак конфиденциальности ещё не задан, поэтому флажок включён.'

export type VideoRect = { x: number; y: number; width: number; height: number }

export type VideoUiMask = VideoRect & {
  id: string
  mode: 'blur' | 'fill'
  color?: string
  wholeRange: boolean
  startMs: number
  endMs: number
}

export type VideoMaskPayload = VideoRect & {
  mode: 'blur' | 'fill'
  color?: string
  startMs?: number
  endMs?: number
}

export type CatalogSensitivityItem = {
  sourceKind?: 'recording' | 'screenshots'
  containsSensitiveData?: boolean
  importSourceKind?: 'video'
}

export function formatTimecode(ms: number, withMillis = false): string {
  const clamped = Math.max(0, Math.round(Number.isFinite(ms) ? ms : 0))
  const hours = Math.floor(clamped / 3_600_000)
  const minutes = Math.floor((clamped % 3_600_000) / 60_000)
  const seconds = Math.floor((clamped % 60_000) / 1000)
  const millis = clamped % 1000
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  const base = hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
  return withMillis ? `${base}.${String(millis).padStart(3, '0')}` : base
}

export function parseTimecode(value: string): number | null {
  const raw = value.trim().replace(',', '.')
  if (!raw) return null
  if (/^\d+$/.test(raw)) return Number(raw)
  const match = raw.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/)
  if (!match) return null
  const hours = match[1] ? Number(match[1]) : 0
  const minutes = Number(match[2])
  const seconds = Number(match[3])
  const fraction = match[4] ? match[4].padEnd(3, '0') : '0'
  if (minutes > 59 || seconds > 59) return null
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + Number(fraction)
}

export function clampMs(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)))
}

export function rangeError(startMs: number, endMs: number, durationMs: number): string | null {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 'Укажите время отрезка'
  if (startMs < 0 || endMs < 0) return 'Время не может быть отрицательным'
  if (!(startMs < endMs)) return 'Начало отрезка должно быть раньше конца'
  if (endMs > durationMs + 50) return 'Отрезок выходит за длительность видео'
  return null
}

export function maskIntervalError(
  mask: Pick<VideoUiMask, 'wholeRange' | 'startMs' | 'endMs'>,
  range: { startMs: number; endMs: number },
): string | null {
  if (mask.wholeRange) return null
  if (!Number.isFinite(mask.startMs) || !Number.isFinite(mask.endMs)) return 'Укажите интервал маски'
  if (!(mask.startMs < mask.endMs)) return 'Начало интервала маски должно быть раньше конца'
  if (mask.startMs < range.startMs || mask.endMs > range.endMs) {
    return 'Интервал маски должен лежать внутри выбранного отрезка'
  }
  return null
}

export function masksAreValid(masks: readonly VideoUiMask[], range: { startMs: number; endMs: number }): string | null {
  for (const [index, mask] of masks.entries()) {
    const error = maskIntervalError(mask, range)
    if (error) return `Маска ${index + 1}: ${error}`
  }
  return null
}

export function maskToPayload(mask: VideoUiMask): VideoMaskPayload {
  const payload: VideoMaskPayload = {
    x: Math.round(mask.x),
    y: Math.round(mask.y),
    width: Math.round(mask.width),
    height: Math.round(mask.height),
    mode: mask.mode,
  }
  if (mask.mode === 'fill' && mask.color) payload.color = mask.color
  if (!mask.wholeRange) {
    payload.startMs = Math.round(mask.startMs)
    payload.endMs = Math.round(mask.endMs)
  }
  return payload
}

export function isMaskActiveAt(mask: Pick<VideoUiMask, 'wholeRange' | 'startMs' | 'endMs'>, tMs: number): boolean {
  if (mask.wholeRange) return true
  return tMs >= mask.startMs && tMs <= mask.endMs
}

export function sensitivityToMinStableMs(sensitivity: number): number {
  const unit = Math.min(100, Math.max(0, sensitivity)) / 100
  return Math.round(MAX_STABLE_MS - unit * (MAX_STABLE_MS - MIN_STABLE_MS))
}

export function defaultStableSensitivity(): number {
  return Math.round(((MAX_STABLE_MS - DEFAULT_STABLE_MS) / (MAX_STABLE_MS - MIN_STABLE_MS)) * 100)
}

export function defaultLessonSensitive(course?: CourseSensitivity | null): boolean {
  return resolveEffectiveSensitivity({ meta: {} }, course)
}

export function courseSensitivityNote(course?: CourseSensitivity | null): string | null {
  if (!course) return null
  if (course.containsSensitiveData === true || course.containsSensitiveData === false) return null
  return COURSE_FLAG_UNSET_NOTE
}

export function lessonSensitiveChecked(flag: boolean | undefined): boolean {
  return flag !== false
}

export function needsSensitiveExportWarning(item: CatalogSensitivityItem | undefined): boolean {
  if (!item) return false
  const screenshotOrVideo = item.sourceKind === 'screenshots' || item.importSourceKind === 'video'
  return screenshotOrVideo && item.containsSensitiveData !== false
}

export function videoFileIssue(file: { name: string; size: number }): string | null {
  const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
  if (!ALLOWED_VIDEO_EXTENSIONS.includes(ext as typeof ALLOWED_VIDEO_EXTENSIONS[number])) {
    return 'Допустимы только файлы MKV, MP4, MOV и WebM'
  }
  if (file.size <= 0) return 'Пустой файл'
  if (file.size > MAX_VIDEO_BYTES) return 'Размер видео не больше 2 ГБ'
  return null
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`
}

export function nextMaskId(): string {
  return `mask-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function clampRect(rect: VideoRect, size: { width: number; height: number }, minSize = 8): VideoRect {
  const width = Math.min(size.width, Math.max(minSize, Math.round(rect.width)))
  const height = Math.min(size.height, Math.max(minSize, Math.round(rect.height)))
  const x = Math.min(Math.max(0, Math.round(rect.x)), Math.max(0, size.width - width))
  const y = Math.min(Math.max(0, Math.round(rect.y)), Math.max(0, size.height - height))
  return { x, y, width, height }
}

export function rectFromDrag(
  start: { x: number; y: number },
  end: { x: number; y: number },
  size: { width: number; height: number },
): VideoRect {
  return clampRect({
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  }, size, 1)
}
