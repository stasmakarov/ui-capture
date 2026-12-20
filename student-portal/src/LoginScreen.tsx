import { AuthLayout } from './AuthLayout.tsx'

type LoginScreenProps = {
  error: string | null
  busy: boolean
  onLogin: () => void
  onOpenFree?: () => void
  onRegister?: () => void
}

export function LoginScreen({ error, busy, onLogin, onOpenFree, onRegister }: LoginScreenProps) {
  return (
    <AuthLayout onOpenFree={onOpenFree}>
      <div className="auth-card">
        <h1>Вход</h1>
        <p>
          Войдите через корпоративный аккаунт, чтобы открыть назначенные курсы, сроки и уроки
          в режимах «Покажи», «Попробуй» и «Проверь».
        </p>
        {error && <p className="error-banner" role="alert">{error}</p>}
        <button type="button" className="primary" onClick={onLogin} disabled={busy}>
          {busy ? 'Переходим ко входу…' : 'Войти'}
        </button>
        {onRegister && (
          <button type="button" className="secondary register-link" onClick={onRegister}>
            Регистрация
          </button>
        )}
        {onOpenFree && (
          <div className="auth-free-card">
            <strong>Можно начать без аккаунта</strong>
            <p>Открытые курсы доступны сразу: пройдите урок и вернитесь к записи позже.</p>
            <button type="button" className="ghost free-link" onClick={onOpenFree}>
              Открытые курсы без входа
            </button>
          </div>
        )}
      </div>
    </AuthLayout>
  )
}
