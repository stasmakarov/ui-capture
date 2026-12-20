import type { CourseStatus, CourseSummary, LessonMode } from './types.ts'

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
