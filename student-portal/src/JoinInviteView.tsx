import { AuthLayout } from './AuthLayout.tsx'
import type { InvitePreview } from './types.ts'

type JoinInviteViewProps = {
  code: string
  preview: InvitePreview | null
  loading: boolean
  error: string | null
  authenticated: boolean
  joinBusy: boolean
  onJoin: () => void
  onLogin: () => void
  onRegister: () => void
  onOpenCourses: () => void
}

export function JoinInviteView({
  code,
  preview,
  loading,
  error,
  authenticated,
  joinBusy,
  onJoin,
  onLogin,
  onRegister,
  onOpenCourses,
}: JoinInviteViewProps) {
  const valid = Boolean(preview?.valid)
  const groupName = preview?.groupName
  const courses = preview?.courseNames ?? []

  return (
    <AuthLayout>
      <div className="auth-card join-card">
        <h1>Приглашение в группу</h1>
        {loading && <p className="loading">Проверяем приглашение…</p>}
        {error && <p className="error-banner" role="alert">{error}</p>}
        {!loading && preview && (
          <>
            {groupName && <p className="join-group-name">Группа «{groupName}»</p>}
            <p className="join-code">Код: <strong>{preview.code || code}</strong></p>
            {valid ? (
              <p>Вас пригласили в учебную группу. После вступления откроются назначенные курсы.</p>
            ) : (
              <p className="error-banner" role="alert">{preview.message || 'Приглашение недействительно'}</p>
            )}
            {courses.length > 0 && (
              <ul className="join-courses">
                {courses.map((title) => <li key={title}>{title}</li>)}
              </ul>
            )}
            {valid && authenticated && (
              <button type="button" className="primary" onClick={onJoin} disabled={joinBusy}>
                {joinBusy ? 'Вступаем…' : 'Вступить в группу'}
              </button>
            )}
            {valid && !authenticated && (
              <div className="join-actions">
                <button type="button" className="primary" onClick={onLogin}>Войти</button>
                <button type="button" className="secondary register-link" onClick={onRegister}>Зарегистрироваться</button>
              </div>
            )}
          </>
        )}
        {authenticated && (
          <button type="button" className="ghost free-link" onClick={onOpenCourses}>Мои курсы</button>
        )}
      </div>
    </AuthLayout>
  )
}
