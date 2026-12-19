import { useEffect, useMemo, useState } from 'react'
import { IconDown, IconUp } from './icons.tsx'
import { studioFetch } from './studioApi.ts'

export type MergeCatalogLesson = {
  id: string
  title: string
  sourceKind?: 'recording' | 'screenshots'
  courseId?: string
}

type MergePreview = {
  ok: boolean
  errors: string[]
  screenCount: number
  bytes: number
  containsSensitiveData: boolean
}

type LessonCourse = {
  id: string
  courseId?: string
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
}

function courseLabel(courseId: string | undefined): string {
  return courseId?.trim() ? courseId : 'Без курса'
}

function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items
  const next = [...items]
  const [item] = next.splice(from, 1)
  if (item === undefined) return items
  next.splice(to, 0, item)
  return next
}

export function MergeLessonsDialog({
  lessons,
  onCancel,
  onMerged,
}: {
  lessons: MergeCatalogLesson[]
  onCancel: () => void
  onMerged: (result: { id: string; title: string; stepCount: number; containsSensitiveData: boolean }) => void
}) {
  const [order, setOrder] = useState(() => lessons.map((item) => item.id))
  const [title, setTitle] = useState(() => `${lessons[0]?.title ?? 'Урок'} (объединённый)`)
  const [titleTouched, setTitleTouched] = useState(false)
  const [courseId, setCourseId] = useState(lessons[0]?.courseId ?? '')
  const [courseTouched, setCourseTouched] = useState(false)
  const [courses, setCourses] = useState<LessonCourse[]>([])
  const [preview, setPreview] = useState<MergePreview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)

  const lessonKey = lessons.map((item) => item.id).join(',')
  const byId = useMemo(() => new Map(lessons.map((item) => [item.id, item])), [lessons])
  const ordered = order.map((id) => byId.get(id)).filter((item): item is MergeCatalogLesson => !!item)
  const first = ordered[0]
  const uniqueCourses = [...new Set(ordered.map((item) => courses.find((row) => row.id === item.id)?.courseId ?? item.courseId ?? ''))]
  const showCourse = uniqueCourses.length > 1
  const shownTitle = titleTouched ? title : `${first?.title ?? 'Урок'} (объединённый)`
  const shownCourse = courseTouched ? courseId : (first ? (courses.find((row) => row.id === first.id)?.courseId ?? first.courseId ?? '') : '')

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onCancel])

  useEffect(() => {
    let cancelled = false
    void Promise.all(lessons.map(async (item) => {
      const response = await fetch(`/api/lessons/${encodeURIComponent(item.id)}`)
      if (!response.ok) return { id: item.id, courseId: item.courseId }
      const lesson = await response.json() as { meta?: { courseId?: string } }
      return { id: item.id, courseId: lesson.meta?.courseId }
    })).then((rows) => {
      if (!cancelled) setCourses(rows)
    }).catch(() => {
      if (!cancelled) setCourses(lessons.map((item) => ({ id: item.id, courseId: item.courseId })))
    })
    return () => { cancelled = true }
  }, [lessonKey])

  useEffect(() => {
    let cancelled = false
    setPreview(null)
    setPreviewError(null)
    void studioFetch('/api/lessons/merge/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lessonIds: order }),
    }).then(async (response) => {
      const payload = await response.json() as MergePreview & { error?: string }
      if (cancelled) return
      if (!response.ok && payload.ok === undefined) {
        setPreviewError(payload.error ?? 'Не удалось получить предпросмотр склейки')
        return
      }
      setPreview({
        ok: payload.ok === true,
        errors: payload.errors ?? [],
        screenCount: payload.screenCount ?? 0,
        bytes: payload.bytes ?? 0,
        containsSensitiveData: payload.containsSensitiveData === true,
      })
    }).catch(() => {
      if (!cancelled) setPreviewError('Не удалось получить предпросмотр склейки')
    })
    return () => { cancelled = true }
  }, [order])

  const canConfirm = !!preview?.ok && shownTitle.trim().length > 0 && !busy && !previewError

  async function confirm() {
    if (!canConfirm) return
    setBusy(true)
    setError(null)
    try {
      const response = await studioFetch('/api/lessons/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lessonIds: order,
          title: shownTitle.trim(),
          ...(showCourse ? { courseId: shownCourse } : shownCourse ? { courseId: shownCourse } : {}),
        }),
      })
      const payload = await response.json() as {
        error?: string
        id?: string
        title?: string
        stepCount?: number
        containsSensitiveData?: boolean
      }
      if (!response.ok || !payload.id || !payload.title) {
        setError(payload.error ?? 'Не удалось склеить уроки')
        return
      }
      onMerged({
        id: payload.id,
        title: payload.title,
        stepCount: payload.stepCount ?? 0,
        containsSensitiveData: payload.containsSensitiveData === true,
      })
    } catch {
      setError('Не удалось склеить уроки')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="dialog-backdrop" onMouseDown={busy ? undefined : onCancel}>
      <div
        className="dialog dialog-wide dialog-split"
        role="dialog"
        aria-modal="true"
        aria-labelledby="merge-lessons-title"
        data-testid="merge-lessons-dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="merge-lessons-title">Склеить уроки</h2>
        <p>Задайте порядок, название и проверьте лимиты. Исходные уроки не изменятся.</p>
        <ol className="merge-order">
          {ordered.map((item, index) => (
            <li
              key={item.id}
              className={dragOver === index ? 'drag-over' : undefined}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData('text/plain', String(index))
                event.dataTransfer.effectAllowed = 'move'
              }}
              onDragOver={(event) => {
                event.preventDefault()
                setDragOver(index)
              }}
              onDragLeave={() => setDragOver((current) => current === index ? null : current)}
              onDrop={(event) => {
                event.preventDefault()
                setDragOver(null)
                const from = Number(event.dataTransfer.getData('text/plain'))
                setOrder((current) => moveItem(current, from, index))
              }}
            >
              <span className="merge-order-title">{index + 1}. {item.title}</span>
              <span className="merge-order-actions">
                <button
                  type="button"
                  className="icon"
                  title="Переместить выше"
                  aria-label={`Переместить «${item.title}» выше`}
                  disabled={index === 0 || busy}
                  onClick={() => setOrder((current) => moveItem(current, index, index - 1))}
                >
                  <IconUp />
                </button>
                <button
                  type="button"
                  className="icon"
                  title="Переместить ниже"
                  aria-label={`Переместить «${item.title}» ниже`}
                  disabled={index === ordered.length - 1 || busy}
                  onClick={() => setOrder((current) => moveItem(current, index, index + 1))}
                >
                  <IconDown />
                </button>
              </span>
            </li>
          ))}
        </ol>
        <label className="field">
          <span>Название результата</span>
            <input
            value={shownTitle}
            onChange={(event) => {
              setTitleTouched(true)
              setTitle(event.target.value)
            }}
          />
        </label>
        {showCourse && (
          <label className="field">
            <span>Курс результата</span>
            <select
              value={shownCourse}
              onChange={(event) => {
                setCourseTouched(true)
                setCourseId(event.target.value)
              }}
            >
              {uniqueCourses.map((value) => (
                <option key={value || 'none'} value={value}>{courseLabel(value)}</option>
              ))}
            </select>
          </label>
        )}
        <div className="merge-preview" data-testid="merge-preview">
          {!preview && !previewError && <p className="muted">Считаю предпросмотр…</p>}
          {previewError && <p className="field-error" role="alert">{previewError}</p>}
          {preview && (
            <>
              <p className="meta">Экранов: {preview.screenCount} · размер: {formatBytes(preview.bytes)}</p>
              <p>
                <span
                  className={`anon-badge ${preview.containsSensitiveData ? 'pending' : 'not_needed'}`}
                  data-testid="merge-privacy-badge"
                >
                  {preview.containsSensitiveData
                    ? 'Содержатся конфиденциальные данные'
                    : 'Конфиденциальных данных нет'}
                </span>
              </p>
              {preview.errors.map((item) => (
                <p key={item} className="field-error" role="alert">{item}</p>
              ))}
            </>
          )}
        </div>
        <p className="hint">Дополнительные настройки урока (например, порог прохождения) при склейке сбрасываются к значениям по умолчанию.</p>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="tertiary" disabled={busy} onClick={onCancel}>Отмена</button>
          <button
            type="button"
            className="primary"
            data-testid="merge-confirm"
            disabled={!canConfirm}
            onClick={() => { void confirm() }}
          >
            {busy ? 'Склеиваю…' : 'Склеить'}
          </button>
        </div>
      </div>
    </div>
  )
}
