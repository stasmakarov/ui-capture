import { useEffect } from 'react'
import {
  AUDIO_REMINDER,
  SCREENSHOT_PIXEL_REMINDER,
  guardAsIsLabel,
  guardTitle,
  type GuardKind,
} from './anonymizerUi.ts'

export function AnonymizeGuardDialog({
  kind,
  pendingTitles,
  hasAudio,
  screenshotLessons,
  sensitiveWarning,
  onAnonymize,
  onProceed,
  onCancel,
}: {
  kind: GuardKind
  pendingTitles: string[]
  hasAudio: boolean
  screenshotLessons: boolean
  sensitiveWarning?: string | null
  onAnonymize: () => void
  onProceed: () => void
  onCancel: () => void
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const pendingCount = pendingTitles.length
  const listed = pendingTitles.slice(0, 4).map((title) => `«${title}»`).join(', ')
  const extra = pendingCount > 4 ? ` и ещё ${pendingCount - 4}` : ''
  const action = kind === 'publish' ? 'отправкой на сервер' : 'выгрузкой'

  return (
    <div className="dialog-backdrop" onMouseDown={onCancel}>
      <div
        className="dialog dialog-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="anonymize-guard-title"
        data-testid="anonymize-guard"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="anonymize-guard-title">{guardTitle(kind, pendingCount)}</h2>
        <p>
          Перед {action} стоит обезличить {pendingCount > 1 ? 'уроки' : 'урок'} {listed}{extra}.
          Можно перейти к заменам или осознанно продолжить как есть.
        </p>
        {hasAudio && <p className="whisper" role="status">{AUDIO_REMINDER}</p>}
        {screenshotLessons && <p className="hint">{SCREENSHOT_PIXEL_REMINDER}</p>}
        {sensitiveWarning && <p className="whisper" role="status">{sensitiveWarning}</p>}
        <div className="dialog-actions">
          <button type="button" className="tertiary" onClick={onCancel}>Отмена</button>
          <button type="button" className="tertiary" data-testid="anonymize-guard-as-is" onClick={onProceed}>
            {guardAsIsLabel(kind)}
          </button>
          <button type="button" className="primary" data-testid="anonymize-guard-now" onClick={onAnonymize}>
            Обезличить сейчас
          </button>
        </div>
      </div>
    </div>
  )
}
