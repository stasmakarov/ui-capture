import type { Me, PublicCourseSummary } from './types.ts'
import { plural } from './format.ts'
import { AppHeader } from './AppHeader.tsx'

type FreeCatalogProps = {
  courses: PublicCourseSummary[]
  loading: boolean
  error: string | null
  enrollBusyId?: string | null
  me?: Me | null
  onOpenCourse: (course: PublicCourseSummary) => void
  onEnroll: (course: PublicCourseSummary) => void
  onLogin: () => void
  onLogout?: () => void
  onOpenCourses?: () => void
}

export function FreeCatalog({
  courses,
  loading,
  error,
  enrollBusyId,
  me = null,
  onOpenCourse,
  onEnroll,
  onLogin,
  onLogout,
  onOpenCourses,
}: FreeCatalogProps) {
  return (
    <div className="portal">
      <AppHeader
        me={me}
        section="free"
        onLogin={onLogin}
        onLogout={onLogout}
        onOpenCourses={onOpenCourses ?? onLogin}
        onOpenFree={() => undefined}
      />
      <main className="page">
        <section className="free-hero">
          <p className="free-hero-kicker">Открытый каталог</p>
          <h1>Открытые курсы</h1>
          <p>Эти курсы можно пройти без входа: Покажи, Попробуй и Проверь. Чтобы сохранить прогресс, запишитесь на курс.</p>
        </section>
        {error && <p className="error-banner" role="alert">{error}</p>}
        {loading && <p className="loading">Загрузка курсов…</p>}
        {!loading && !error && courses.length === 0 && <p className="empty">Пока нет открытых курсов.</p>}
        <div className="course-grid">
          {courses.map((course) => (
            <article key={course.courseId} className="course-card">
              <button
                type="button"
                className="course-card-open"
                onClick={() => onOpenCourse(course)}
              >
                <div className="card-top">
                  <div>
                    <p className="course-code">{course.code}</p>
                    <h3>{course.title}</h3>
                  </div>
                  <span className="badge idle">Открытый доступ</span>
                </div>
                <p>{course.description || 'Описание курса появится позже.'}</p>
                <div className="progress-meta">
                  <span>{plural(course.totalLessons, 'урок', 'урока', 'уроков')}</span>
                </div>
              </button>
              <div className="course-card-actions">
                <button type="button" className="secondary" onClick={() => onOpenCourse(course)}>
                  Начать курс
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={enrollBusyId === course.courseId}
                  onClick={() => onEnroll(course)}
                >
                  {enrollBusyId === course.courseId ? 'Записываем…' : 'Записаться на курс'}
                </button>
              </div>
            </article>
          ))}
        </div>
      </main>
    </div>
  )
}
