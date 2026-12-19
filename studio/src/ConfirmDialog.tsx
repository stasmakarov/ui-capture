import { useEffect } from 'react'

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel = 'Отмена',
  extraLabel,
  tone = 'primary',
  locked = false,
  onConfirm,
  onCancel,
  onExtra,
}: {
  title: string
  message: string
  confirmLabel: string
  cancelLabel?: string
  extraLabel?: string
  tone?: 'danger' | 'primary'
  locked?: boolean
  onConfirm: () => void
  onCancel: () => void
  onExtra?: () => void
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !locked) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [locked, onCancel])

  return (
    <div className="dialog-backdrop" onMouseDown={locked ? undefined : onCancel}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="confirm-title">{title}</h2>
        <p>{message}</p>
        <div className="dialog-actions">
          {extraLabel && onExtra && (
            <button type="button" className="tertiary" onClick={onExtra}>{extraLabel}</button>
          )}
          <button type="button" className="tertiary" onClick={onCancel}>{cancelLabel}</button>
          <button type="button" className={tone} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  )
}
