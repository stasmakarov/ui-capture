import type { Me, ProgressSummary } from './types.ts'

type AppHeaderProps = {
  me: Me | null
  progress: ProgressSummary | null
  onLogout: () => void
}

export function AppHeader({ me, progress, onLogout }: AppHeaderProps) {
  const name = me?.fullName || me?.username || 'Ученик'
  const compact = progress
    ? `${progress.completedCourses} из ${progress.totalCourses} курсов · ${progress.completedLessons} ур.`
    : 'Загрузка прогресса…'

  return (
    <header className="app-header">
      <div className="header-brand">
        <div className="brand-mark" aria-hidden="true">Т</div>
        <div>
          <strong>Тренажёр</strong>
          <span>Портал ученика</span>
        </div>
      </div>
      <div className="header-progress">{compact}</div>
      <div className="header-user">
        <strong>{name}</strong>
        <span>{me?.username ?? ''}</span>
      </div>
      <button type="button" className="ghost" onClick={onLogout}>Выйти</button>
    </header>
  )
}
