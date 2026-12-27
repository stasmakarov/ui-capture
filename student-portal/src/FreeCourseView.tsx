import { CourseMaterials } from './CourseMaterials.tsx'
import { plural } from './format.ts'
import type { CourseMaterial, LessonMode, Me, PublicCourseDetail, PublicCourseLesson } from './types.ts'
import { AppHeader } from './AppHeader.tsx'

type FreeCourseViewProps = {
  course: PublicCourseDetail
  enrollBusy?: boolean
  me?: Me | null
  onBack: () => void
  onPlay: (lesson: PublicCourseLesson, mode: LessonMode) => void
  onEnroll: () => void
  onLogin?: () => void
  onLogout?: () => void
  onOpenCourses?: () => void
  onDownloadMaterial?: (material: CourseMaterial) => void
}

const MODES: { id: LessonMode; label: string }[] = [
  { id: 'show', label: 'Покажи' },
  { id: 'try', label: 'Попробуй' },
  { id: 'test', label: 'Проверь' },
]

export function FreeCourseView({
  course,
  enrollBusy,
  me = null,
  onBack,
  onPlay,
  onEnroll,
  onLogin,
  onLogout,
  onOpenCourses,
  onDownloadMaterial,
}: FreeCourseViewProps) {
  const lessons = [...course.lessons].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
  return (
    <div className="portal">
      <AppHeader
        me={me}
        section="free"
        onLogin={onLogin}
        onLogout={onLogout}
        onOpenCourses={onOpenCourses ?? onLogin}
        onOpenFree={onBack}
      />
      <main className="page">
        <button type="button" className="ghost crumb" onClick={onBack}>← Открытые курсы</button>
        <section className="course-hero">
          <div className="card-top">
            <div>
              <p className="lead" style={{ marginBottom: 6 }}>Без входа</p>
              <p className="course-code">{course.code}</p>
              <h1>{course.title}</h1>
            </div>
            <span className="badge idle">Открытый доступ</span>
          </div>
          {course.description && <p>{course.description}</p>}
          <div className="course-card-actions">
            <button type="button" className="primary" disabled={enrollBusy} onClick={onEnroll}>
              {enrollBusy ? 'Записываем…' : 'Записаться на курс'}
            </button>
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
                  {`${plural(lesson.stepCount ?? 0, 'шаг', 'шага', 'шагов')} · Порог: ${lesson.effectivePassScore}%`}
                </p>
              </div>
              <div className="mode-picker">
                {MODES.map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    className={mode.id === 'test' ? 'primary' : 'secondary'}
                    disabled={!lesson.publishedVersionId}
                    onClick={() => onPlay(lesson, mode.id)}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </article>
          ))}
        </div>
      </main>
    </div>
  )
}
