type LoginScreenProps = {
  error: string | null
  busy: boolean
  onLogin: () => void
  onOpenFree?: () => void
}

export function LoginScreen({ error, busy, onLogin, onOpenFree }: LoginScreenProps) {
  return (
    <div className="portal login-screen">
      <section className="login-card">
        <div className="brand-mark" aria-hidden="true">Т</div>
        <h1>Тренажёр</h1>
        <p>
          Портал ученика: ваши курсы, сроки и уроки в режимах «Покажи», «Попробуй» и «Проверь».
          Войдите, чтобы продолжить обучение.
        </p>
        {error && <p className="error-banner" role="alert">{error}</p>}
        <button type="button" className="primary" onClick={onLogin} disabled={busy}>
          {busy ? 'Переходим ко входу…' : 'Войти'}
        </button>
        {onOpenFree && (
          <button type="button" className="ghost free-link" onClick={onOpenFree}>
            Открытые курсы без входа
          </button>
        )}
      </section>
    </div>
  )
}
