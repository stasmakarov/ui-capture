import { CourseMaterials } from './CourseMaterials.tsx'
import { dueTone, formatDueDate, formatOpenDate, isUpcoming, plural, progressPercent, statusBadge } from './format.ts'
import type { CourseDetail, CourseLesson, CourseMaterial, LessonMode } from './types.ts'

type CourseViewProps = {
  course: CourseDetail
  onBack: () => void
  onPlay: (lesson: CourseLesson, mode: LessonMode) => void
  onDownloadMaterial?: (material: CourseMaterial) => void
}

const MODES: { id: LessonMode; label: string }[] = [
  { id: 'show', label: 'Покажи' },
  { id: 'try', label: 'Попробуй' },
  { id: 'test', label: 'Проверь' },
]

export function CourseView({ course, onBack, onPlay, onDownloadMaterial }: CourseViewProps) {
  const badge = statusBadge(course.status)
  const percent = progressPercent(course.completedLessons, course.totalLessons)
  const due = formatDueDate(course.dueDate)
  const tone = dueTone(course.dueDate, course.status)
  const upcoming = isUpcoming(course.availableFrom)
  const opens = formatOpenDate(course.availableFrom)
  const lessons = [...course.lessons].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))

  return (
    <main className="page">
      <button type="button" className="ghost crumb" onClick={onBack}>← Мои курсы</button>
      <section className="course-hero">
        <div className="card-top">
          <div>
            <p className="lead" style={{ marginBottom: 6 }}>{course.groupName || (course.selfEnrolled ? 'Самозапись' : '')}</p>
            {course.code && <p className="course-code">{course.code}</p>}
            <h1>Уроки курса</h1>
            <p className="lead">{course.title}</p>
            {course.courseRevisionNumber != null && (
              <p className="lesson-meta">Ревизия курса №{course.courseRevisionNumber}</p>
            )}
          </div>
          <span className={`badge ${upcoming ? 'locked' : badge.tone}`}>
            {upcoming && opens ? `Откроется ${opens}` : badge.label}
          </span>
        </div>
        {course.description && <p>{course.description}</p>}
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <span style={{ width: `${percent}%` }} />
        </div>
        <div className="progress-meta">
          <span>{course.completedLessons} из {plural(course.totalLessons, 'урока', 'уроков', 'уроков')}</span>
          {due && <span className={`due ${tone ?? 'normal'}`}>Срок: {due}</span>}
        </div>
      </section>
      <CourseMaterials materials={course.materials} onDownload={onDownloadMaterial} />
      <div className="lesson-list">
        {lessons.map((lesson, index) => (
          <article key={lesson.lessonId} className="lesson-row">
            <div className="lesson-index">{index + 1}</div>
            <div>
              <h3>{lesson.title}</h3>
              <p className="lesson-meta">
                {`${plural(lesson.stepCount ?? 0, 'шаг', 'шага', 'шагов')} · Порог: ${lesson.effectivePassScore}% · ${plural(lesson.attemptCount, 'попытка', 'попытки', 'попыток')}`}
              </p>
              <span className={`badge ${upcoming ? 'locked' : lesson.completed ? 'done' : 'idle'}`}>
                {upcoming && opens
                  ? `Откроется ${opens}`
                  : lesson.completed
                    ? `Пройден${lesson.bestScore != null ? ` · ${lesson.bestScore}%` : ''}`
                    : 'Не пройден'}
              </span>
            </div>
            <div className="mode-picker">
              {MODES.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  className={mode.id === 'test' ? 'primary' : 'secondary'}
                  disabled={!lesson.publishedVersionId || upcoming}
                  onClick={() => onPlay(lesson, mode.id)}
                >
                  {lesson.completed && mode.id === 'test' ? 'Повторить' : mode.label}
                </button>
              ))}
            </div>
          </article>
        ))}
      </div>
    </main>
  )
}
