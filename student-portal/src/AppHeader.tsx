import type { Me } from './types.ts'
import { BrandLockup } from './BrandMark.tsx'

export type HeaderSection = 'courses' | 'free'

type AppHeaderProps = {
  me: Me | null
  section?: HeaderSection
  onLogout?: () => void
  onLogin?: () => void
  onOpenCourses?: () => void
  onOpenFree?: () => void
}

export function AppHeader({
  me,
  section = 'courses',
  onLogout,
  onLogin,
  onOpenCourses,
  onOpenFree,
}: AppHeaderProps) {
  const name = me?.fullName || me?.username || 'Студент'
  const detail = me?.email || me?.username || ''
  const initials = initialsOf(name)

  return (
    <header className="app-header">
      <div className="header-brand">
        <BrandLockup compact />
      </div>
      <nav className="header-nav" aria-label="Разделы портала">
        <button
          type="button"
          className={section === 'courses' ? 'header-nav-link on' : 'header-nav-link'}
          aria-current={section === 'courses' ? 'page' : undefined}
          onClick={onOpenCourses}
        >
          Мои курсы
        </button>
        <button
          type="button"
          className={section === 'free' ? 'header-nav-link on' : 'header-nav-link'}
          aria-current={section === 'free' ? 'page' : undefined}
          onClick={onOpenFree}
        >
          Открытые курсы
        </button>
      </nav>
      <div className="header-user-chip">
        {me ? (
          <>
            <span className="header-avatar" aria-hidden="true">{initials}</span>
            <div className="header-user">
              <strong>{name}</strong>
              <span>{detail}</span>
            </div>
            {onLogout && (
              <button type="button" className="ghost header-logout" onClick={onLogout}>Выйти</button>
            )}
          </>
        ) : (
          onLogin && (
            <button type="button" className="primary" onClick={onLogin}>Войти</button>
          )
        )}
      </div>
    </header>
  )
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const first = parts[0]?.[0] ?? 'С'
  const second = parts[1]?.[0] ?? ''
  return `${first}${second}`.toUpperCase()
}
