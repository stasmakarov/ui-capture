import { useState, type FormEvent } from 'react'

export type RegisterPayload = {
  firstName: string
  lastName: string
  email: string
  phone?: string
  password: string
  courseId?: string
}

type RegisterFormProps = {
  courseId?: string
  courseTitle?: string
  busy: boolean
  error: string | null
  success: string | null
  onSubmit: (payload: RegisterPayload) => void
  onLogin: () => void
  onCancel: () => void
}

export function RegisterForm({
  courseId,
  courseTitle,
  busy,
  error,
  success,
  onSubmit,
  onLogin,
  onCancel,
}: RegisterFormProps) {
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!firstName.trim() || !lastName.trim()) {
      setLocalError('Укажите имя и фамилию')
      return
    }
    if (password.length < 6) {
      setLocalError('Пароль должен содержать не меньше 6 символов')
      return
    }
    if (password !== confirm) {
      setLocalError('Пароли не совпадают')
      return
    }
    setLocalError(null)
    onSubmit({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      email: email.trim(),
      phone: phone.trim() || undefined,
      password,
      courseId,
    })
  }

  return (
    <div className="portal login-screen">
      <section className="login-card register-card">
        <div className="brand-mark" aria-hidden="true">Т</div>
        <h1>Регистрация</h1>
        <p>
          {courseTitle
            ? `Создайте аккаунт, чтобы записаться на курс «${courseTitle}» и сохранить прогресс.`
            : 'Создайте аккаунт ученика, чтобы записываться на открытые курсы и сохранять прогресс.'}
        </p>
        {(error || localError) && <p className="error-banner" role="alert">{error || localError}</p>}
        {success && (
          <div className="success-banner" role="status">
            <p>{success}</p>
            <button type="button" className="primary" onClick={onLogin}>Войти</button>
          </div>
        )}
        {!success && (
          <form className="register-form" onSubmit={submit}>
            <label>
              Имя
              <input value={firstName} onChange={(e) => setFirstName(e.target.value)} autoComplete="given-name" required />
            </label>
            <label>
              Фамилия
              <input value={lastName} onChange={(e) => setLastName(e.target.value)} autoComplete="family-name" required />
            </label>
            <label>
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
              <span className="field-hint">Используйте email в зоне .ru, .рф, .su или vk.com</span>
            </label>
            <label>
              Телефон <span className="optional">необязательно</span>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
            </label>
            <label>
              Пароль
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                required
                minLength={6}
              />
            </label>
            <label>
              Подтверждение пароля
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
                required
                minLength={6}
              />
            </label>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Регистрируем…' : 'Зарегистрироваться'}
            </button>
          </form>
        )}
        <button type="button" className="ghost free-link" onClick={onCancel}>Назад</button>
      </section>
    </div>
  )
}
