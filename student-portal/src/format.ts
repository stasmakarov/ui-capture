import type { CourseMaterial, CourseStatus, CourseSummary, LessonMode } from './types.ts'

export function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return `${count} ${one}`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} ${few}`
  return `${count} ${many}`
}

export function formatDueDate(dueDate: string | null): string | null {
  if (!dueDate) return null
  const date = parseDate(dueDate)
  if (!date) return dueDate
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(date)
}

export function dueTone(dueDate: string | null, status: string, now = new Date()): 'overdue' | 'soon' | 'normal' | null {
  if (!dueDate) return null
  if (status === 'OVERDUE') return 'overdue'
  const date = parseDate(dueDate)
  if (!date) return 'normal'
  const today = startOfDay(now)
  const due = startOfDay(date)
  if (due < today) return 'overdue'
  const diffDays = Math.round((due.getTime() - today.getTime()) / 86_400_000)
  if (diffDays <= 3) return 'soon'
  return 'normal'
}

export function formatOpenDate(availableFrom: string | null | undefined): string | null {
  if (!availableFrom) return null
  const date = new Date(availableFrom)
  if (Number.isNaN(date.getTime())) return availableFrom
  const dd = String(date.getDate()).padStart(2, '0')
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  return `${dd}.${mm}.${date.getFullYear()}`
}

export function isUpcoming(availableFrom: string | null | undefined, now = new Date()): boolean {
  if (!availableFrom) return false
  const date = new Date(availableFrom)
  return !Number.isNaN(date.getTime()) && now.getTime() < date.getTime()
}

export function courseBadge(course: Pick<CourseSummary, 'accessible' | 'status' | 'availableFrom'>): { label: string; tone: string } {
  if (!course.accessible) return { label: 'Доступ откроется позже', tone: 'locked' }
  const opens = formatOpenDate(course.availableFrom)
  if (isUpcoming(course.availableFrom) && opens) return { label: `Откроется ${opens}`, tone: 'locked' }
  return statusBadge(course.status)
}

export function statusBadge(status: CourseStatus | string): { label: string; tone: string } {
  if (status === 'COMPLETED') return { label: 'Пройден', tone: 'done' }
  if (status === 'IN_PROGRESS') return { label: 'В процессе', tone: 'progress' }
  if (status === 'OVERDUE') return { label: 'Просрочен', tone: 'overdue' }
  return { label: 'Не начат', tone: 'idle' }
}

export function modeLabel(mode: LessonMode | string): string {
  const value = mode.toLowerCase()
  if (value === 'show') return 'Покажи'
  if (value === 'try') return 'Попробуй'
  return 'Проверь'
}

export function progressPercent(completed: number, total: number): number {
  if (total <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((completed / total) * 100)))
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes == null || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} Б`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb >= 10 ? Math.round(kb) : kb.toFixed(1)} КБ`
  const mb = kb / 1024
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} МБ`
}

export function materialHost(url: string | null | undefined): string {
  if (!url) return ''
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

export function materialBadge(material: CourseMaterial): { label: string; tone: string; open: boolean } {
  if (material.type === 'LINK') return { label: 'Ссылка', tone: 'link', open: true }
  const name = (material.fileName || material.title || '').toLowerCase()
  const mime = (material.contentType || '').toLowerCase()
  if (name.endsWith('.pdf') || mime.includes('pdf')) return { label: 'PDF', tone: 'pdf', open: true }
  if (name.endsWith('.docx') || name.endsWith('.doc') || name.endsWith('.odt') || name.endsWith('.rtf')) {
    return { label: name.endsWith('.doc') ? 'DOC' : 'DOCX', tone: 'doc', open: false }
  }
  if (name.endsWith('.xlsx') || name.endsWith('.xls') || name.endsWith('.ods') || name.endsWith('.csv')) {
    return { label: name.endsWith('.csv') ? 'CSV' : 'XLSX', tone: 'sheet', open: false }
  }
  if (name.endsWith('.pptx') || name.endsWith('.ppt')) return { label: 'PPTX', tone: 'slide', open: false }
  if (name.endsWith('.zip') || name.endsWith('.rar') || name.endsWith('.7z')) return { label: 'ZIP', tone: 'zip', open: false }
  if (name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.jpeg') || name.endsWith('.webp')
      || mime.startsWith('image/png') || mime.startsWith('image/jpeg') || mime.startsWith('image/webp')) {
    return { label: 'IMG', tone: 'image', open: true }
  }
  return { label: 'Файл', tone: 'file', open: false }
}

export function materialMeta(material: CourseMaterial): string {
  if (material.type === 'LINK') return materialHost(material.externalUrl)
  const size = formatFileSize(material.fileSize)
  if (material.fileName && size) return `${material.fileName} · ${size}`
  return material.fileName || size
}

function parseDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  if (!match) {
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}
