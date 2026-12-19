import { useEffect, useMemo, useState } from 'react'
import type { Lesson } from '../../shared/lesson.ts'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { studioFetch } from './studioApi.ts'

export type SplitCreatedLesson = { id: string; title: string; stepCount: number }

function defaultPartTitle(title: string, index: number): string {
  return `${title} — часть ${index + 1}`
}

function partsFromBoundaries(stepCount: number, boundaries: number[]): Array<{ start: number; end: number }> {
  const cuts = [...new Set(boundaries)].filter((item) => item > 0 && item < stepCount).sort((a, b) => a - b)
  const edges = [0, ...cuts, stepCount]
  const parts: Array<{ start: number; end: number }> = []
  for (let i = 0; i < edges.length - 1; i += 1) {
    parts.push({ start: edges[i]!, end: edges[i + 1]! })
  }
  return parts
}

export function SplitLessonDialog({
  lesson,
  published = false,
  initialBoundary,
  dirty = false,
  onCancel,
  onSplit,
}: {
  lesson: Lesson
  published?: boolean
  initialBoundary?: number
  dirty?: boolean
  onCancel: () => void
  onSplit: (lessons: SplitCreatedLesson[]) => void
}) {
  const stepCount = lesson.steps.length
  const canSplit = stepCount >= 2 && !dirty
  const [boundaries, setBoundaries] = useState<number[]>(() => {
    if (initialBoundary && initialBoundary > 0 && initialBoundary < stepCount) return [initialBoundary]
    return []
  })
  const parts = useMemo(() => partsFromBoundaries(stepCount, boundaries), [boundaries, stepCount])
  const [titleDrafts, setTitleDrafts] = useState<Record<number, string>>({})
  const titles = parts.map((_, index) => titleDrafts[index] ?? defaultPartTitle(lesson.title, index))
  const [replaceOriginal, setReplaceOriginal] = useState(false)
  const [replaceConfirm, setReplaceConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy && !replaceConfirm) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onCancel, replaceConfirm])

  function toggleBoundary(boundary: number) {
    setTitleDrafts({})
    setBoundaries((current) => (
      current.includes(boundary)
        ? current.filter((item) => item !== boundary)
        : [...current, boundary].sort((a, b) => a - b)
    ))
  }

  async function submit(replace: boolean) {
    if (!canSplit || boundaries.length === 0 || titles.some((item) => !item.trim())) return
    setBusy(true)
    setError(null)
    try {
      const response = await studioFetch(`/api/lessons/${encodeURIComponent(lesson.id)}/split`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boundaries,
          titles: titles.map((item) => item.trim()),
          replaceOriginal: replace,
        }),
      })
      const payload = await response.json() as { error?: string; lessons?: SplitCreatedLesson[] }
      if (!response.ok || !payload.lessons?.length) {
        setError(payload.error ?? 'Не удалось разрезать урок')
        return
      }
      onSplit(payload.lessons)
    } catch {
      setError('Не удалось разрезать урок')
    } finally {
      setBusy(false)
      setReplaceConfirm(false)
    }
  }

  function requestSplit() {
    if (replaceOriginal) {
      setReplaceConfirm(true)
      return
    }
    void submit(false)
  }

  const confirmDisabled = !canSplit || boundaries.length === 0 || titles.some((item) => !item.trim()) || busy

  return (
    <>
      <div className="dialog-backdrop" onMouseDown={busy || replaceConfirm ? undefined : onCancel}>
        <div
          className="dialog dialog-wide dialog-split"
          role="dialog"
          aria-modal="true"
          aria-labelledby="split-lesson-title"
          data-testid="split-lesson-dialog"
          onMouseDown={(event) => event.stopPropagation()}
        >
          <h2 id="split-lesson-title">Разрезать урок</h2>
          <p>Отметьте границы «перед шагом». Каждая часть будет новым уроком, исходный сохранится.</p>
          {dirty && <p className="field-error" role="alert">Сначала сохраните урок, затем разрежьте его.</p>}
          {stepCount < 2 && <p className="field-error" role="alert">Урок слишком короткий для разрезки.</p>}
          <fieldset className="split-boundaries" disabled={!canSplit || busy}>
            <legend>Границы</legend>
            {lesson.steps.map((step, index) => {
              if (index === 0) return null
              const checked = boundaries.includes(index)
              return (
                <label key={step.id} className="row">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleBoundary(index)}
                  />
                  Перед шагом {index + 1}
                  <span className="muted">{step.instruction || 'Без инструкции'}</span>
                </label>
              )
            })}
          </fieldset>
          {boundaries.length === 0 && canSplit && (
            <p className="hint">Выберите хотя бы одну границу, чтобы получить непустые части.</p>
          )}
          {parts.length > 1 && (
            <div className="split-parts">
              {parts.map((part, index) => (
                <label key={`${part.start}-${part.end}`} className="field">
                  <span>Часть {index + 1}: шаги {part.start + 1}–{part.end}</span>
                  <input
                    value={titles[index] ?? defaultPartTitle(lesson.title, index)}
                    disabled={busy}
                    onChange={(event) => {
                      const value = event.target.value
                      setTitleDrafts((current) => ({ ...current, [index]: value }))
                    }}
                  />
                </label>
              ))}
            </div>
          )}
          <label className="row">
            <input
              type="checkbox"
              checked={replaceOriginal}
              disabled={!canSplit || published || busy}
              onChange={(event) => setReplaceOriginal(event.target.checked)}
            />
            Заменить исходный урок частями
          </label>
          {published && (
            <p className="hint" data-testid="split-replace-disabled">
              Опубликованный урок нельзя заменить частями: можно только создать новые уроки.
            </p>
          )}
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="tertiary" disabled={busy} onClick={onCancel}>Отмена</button>
            <button
              type="button"
              className="primary"
              data-testid="split-confirm"
              disabled={confirmDisabled}
              onClick={requestSplit}
            >
              {busy ? 'Разрезаю…' : 'Разрезать'}
            </button>
          </div>
        </div>
      </div>
      {replaceConfirm && (
        <ConfirmDialog
          title="Заменить исходный урок частями?"
          message="Исходный урок будет перемещён в корзину восстановления, а вместо него останутся созданные части."
          confirmLabel="Заменить"
          tone="danger"
          locked={busy}
          onCancel={() => { if (!busy) setReplaceConfirm(false) }}
          onConfirm={() => { void submit(true) }}
        />
      )}
    </>
  )
}
