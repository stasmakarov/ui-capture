import { useMemo, useState } from 'react'
import { courseBadge, dueTone, formatDueDate, formatOpenDate, isUpcoming, plural, progressPercent } from './format.ts'
import { JoinByCode } from './JoinByCode.tsx'
import type { CourseSummary, ProgressSummary } from './types.ts'

type FilterId = 'all' | 'progress' | 'done' | 'overdue'

const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'all', label: 'Все' },
  { id: 'progress', label: 'В процессе' },
  { id: 'done', label: 'Пройденные' },
  { id: 'overdue', label: 'Просроченные' },
]

type DashboardProps = {
  courses: CourseSummary[]
  progress: ProgressSummary | null
  onOpenCourse: (course: CourseSummary) => void
  joinBusy?: boolean
  joinError?: string | null
  joinSuccess?: string | null
  onJoinByCode?: (code: string) => void
}

export function Dashboard({ courses, progress, onOpenCourse, joinBusy = false, joinError = null, joinSuccess = null, onJoinByCode }: DashboardProps) {
  const [filter, setFilter] = useState<FilterId>('all')
  const visible = useMemo(() => courses.filter((course) => matchesFilter(course, filter)), [courses, filter])
  const groups = useMemo(() => groupCourses(visible), [visible])

  return (
    <main className="page">
      <h1>Мои курсы</h1>
      <p className="lead">Назначенные курсы, сроки и прогресс по урокам.</p>
      {onJoinByCode && <JoinByCode busy={joinBusy} error={joinError} success={joinSuccess} onJoin={onJoinByCode} />}
      {progress && (
        <section className="summary-bar" aria-label="Сводка прогресса">
          <article className="summary-card"><span>Курсы</span><strong>{progress.totalCourses}</strong></article>
          <article className="summary-card"><span>Пройденные уроки</span><strong>{progress.completedLessons}</strong></article>
          <article className="summary-card"><span>Просроченные курсы</span><strong>{progress.overdueCourses}</strong></article>
          <article className="summary-card"><span>Попытки</span><strong>{progress.totalAttempts}</strong></article>
        </section>
      )}
      {courses.length > 1 && (
        <div className="filters" role="tablist" aria-label="Фильтр курсов">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              className={filter === item.id ? 'on' : ''}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
      {courses.length === 0 && <p className="empty">Пока нет назначенных курсов.</p>}
      {courses.length > 0 && visible.length === 0 && <p className="empty">В этом фильтре курсов нет.</p>}
      {groups.map((group) => (
        <section key={group.name} className="group-block">
          <h2>{group.name}</h2>
          <div className="course-grid">
            {group.courses.map((course) => (
              <CourseCard key={`${course.groupId ?? 'self'}:${course.courseId}`} course={course} onOpen={onOpenCourse} />
            ))}
          </div>
        </section>
      ))}
    </main>
  )
}

function CourseCard({ course, onOpen }: { course: CourseSummary; onOpen: (course: CourseSummary) => void }) {
  const badge = courseBadge(course)
  const percent = progressPercent(course.completedLessons, course.totalLessons)
  const due = formatDueDate(course.dueDate)
  const tone = dueTone(course.dueDate, course.status)
  const cta = courseCta(course)
  return (
    <article className={course.accessible ? 'course-card' : 'course-card is-locked'}>
      <div className="card-top">
        <div>
          {course.code && <p className="course-code">{course.code}</p>}
          <h3>{course.title}</h3>
        </div>
        <span className={`badge ${badge.tone}`}>{course.selfEnrolled ? 'Самозапись' : badge.label}</span>
      </div>
      <p>{course.description || 'Описание курса появится позже.'}</p>
      <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <span style={{ width: `${percent}%` }} />
      </div>
      <div className="progress-meta">
        <span>{course.completedLessons} из {plural(course.totalLessons, 'урока', 'уроков', 'уроков')}</span>
        <span className="metric">{percent}%</span>
      </div>
      {due && <p className={`due ${tone ?? 'normal'}`}>Срок: {due}</p>}
      {course.accessible && isUpcoming(course.availableFrom) && formatOpenDate(course.availableFrom) && (
        <p className="due soon">Откроется {formatOpenDate(course.availableFrom)}</p>
      )}
      <div className="course-card-actions">
        <button
          type="button"
          className="primary"
          disabled={!course.accessible}
          aria-label={`${cta}: ${course.title}`}
          onClick={() => onOpen(course)}
        >
          {cta}
        </button>
      </div>
    </article>
  )
}

function courseCta(course: CourseSummary): string {
  if (!course.accessible) return 'Недоступен'
  if (course.status === 'IN_PROGRESS' || course.status === 'OVERDUE' || course.status === 'COMPLETED') {
    return 'Продолжить'
  }
  return 'Начать курс'
}

function matchesFilter(course: CourseSummary, filter: FilterId): boolean {
  if (filter === 'all') return true
  if (filter === 'progress') return course.status === 'IN_PROGRESS'
  if (filter === 'done') return course.status === 'COMPLETED'
  return course.status === 'OVERDUE'
}

function groupCourses(courses: CourseSummary[]): { name: string; courses: CourseSummary[] }[] {
  const map = new Map<string, CourseSummary[]>()
  for (const course of courses) {
    const name = course.groupName || (course.selfEnrolled || !course.groupId ? 'Самозапись' : 'Группа')
    const list = map.get(name) ?? []
    list.push(course)
    map.set(name, list)
  }
  return [...map.entries()].map(([name, items]) => ({ name, courses: items }))
}
