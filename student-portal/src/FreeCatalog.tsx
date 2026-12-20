import type { PublicCourseSummary } from './types.ts'
import { plural } from './format.ts'

type FreeCatalogProps = {
  courses: PublicCourseSummary[]
  loading: boolean
  error: string | null
  onOpenCourse: (course: PublicCourseSummary) => void
  onLogin: () => void
}

export function FreeCatalog({ courses, loading, error, onOpenCourse, onLogin }: FreeCatalogProps) {
  return (
    <div className="portal">
      <header className="app-header">
        <div>
          <p className="brand-inline">Тренажёр</p>
          <h1>Открытые курсы</h1>
        </div>
        <button type="button" className="secondary" onClick={onLogin}>Войти</button>
      </header>
      <main className="page">
        <p className="lead">Эти курсы можно пройти без входа: Покажи, Попробуй и Проверь. Попытки не сохраняются.</p>
        {error && <p className="error-banner" role="alert">{error}</p>}
        {loading && <p className="loading">Загрузка курсов…</p>}
        {!loading && courses.length === 0 && <p className="empty">Пока нет открытых курсов.</p>}
        <div className="course-grid">
          {courses.map((course) => (
            <button
              key={course.courseId}
              type="button"
              className="course-card"
              onClick={() => onOpenCourse(course)}
            >
              <div className="card-top">
                <h3>{course.title}</h3>
                <span className="badge idle">Открытый доступ</span>
              </div>
              <p>{course.description || 'Описание курса появится позже.'}</p>
              <div className="progress-meta">
                <span>{plural(course.totalLessons, 'урок', 'урока', 'уроков')}</span>
              </div>
            </button>
          ))}
        </div>
      </main>
    </div>
  )
}
