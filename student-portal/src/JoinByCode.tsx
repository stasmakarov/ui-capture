import { useState, type FormEvent } from 'react'
import { normalizeInviteCode } from './inviteCode.ts'

type JoinByCodeProps = {
  busy: boolean
  error: string | null
  success: string | null
  onJoin: (code: string) => void
}

export function JoinByCode({ busy, error, success, onJoin }: JoinByCodeProps) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  function submit(event: FormEvent) {
    event.preventDefault()
    const code = normalizeInviteCode(value)
    if (!code) {
      setLocalError('Вставьте код или ссылку приглашения')
      return
    }
    setLocalError(null)
    onJoin(code)
  }

  return (
    <section className="join-by-code" aria-label="Вступить по коду">
      {!open ? (
        <button type="button" className="secondary" onClick={() => setOpen(true)}>
          Вступить по коду
        </button>
      ) : (
        <form className="join-by-code-form" onSubmit={submit}>
          <label>
            Код или ссылка приглашения
            <input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="ABCD1234 или https://…/join/ABCD1234"
              autoComplete="off"
            />
          </label>
          {(error || localError) && <p className="error-banner" role="alert">{error || localError}</p>}
          {success && <p className="success-banner" role="status">{success}</p>}
          <div className="join-by-code-actions">
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Вступаем…' : 'Вступить в группу'}
            </button>
            <button type="button" className="ghost" onClick={() => { setOpen(false); setLocalError(null) }}>
              Отмена
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
