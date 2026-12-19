import { useEffect, useRef, useState } from 'react'
import type { Lesson } from '../../shared/lesson.ts'
import { studioFetch } from './studioApi.ts'
import { ScreenshotDropzone } from './ScreenshotDropzone.tsx'
import {
  appendCreateForm,
  revokeShotUrls,
  unwrapLessonPayload,
  type ImportSource,
  type PreviewShot,
  type ScreenshotImportReport,
} from './screenshotStudio.ts'

export function NewScreenshotLesson({
  onCancel,
  onCreated,
  onError,
}: {
  onCancel: () => void
  onCreated: (lesson: Lesson, report: ScreenshotImportReport | null) => void
  onError: (message: string) => void
}) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [shots, setShots] = useState<PreviewShot[]>([])
  const [source, setSource] = useState<ImportSource>({ kind: 'files' })
  const [report, setReport] = useState<ScreenshotImportReport | null>(null)
  const [orderDirty, setOrderDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState('')
  const shotsRef = useRef(shots)

  useEffect(() => {
    shotsRef.current = shots
  }, [shots])

  useEffect(() => () => revokeShotUrls(shotsRef.current), [])

  async function create() {
    setBusy(true)
    setLocalError('')
    onError('')
    try {
      const response = await studioFetch('/api/lessons/from-screenshots', {
        method: 'POST',
        body: appendCreateForm({ title, description, shots, source, orderDirty }),
      })
      const payload = await response.json() as { error?: string }
      if (!response.ok) {
        setLocalError(payload.error ?? 'Не удалось создать урок')
        return
      }
      const created = unwrapLessonPayload(payload)
      onCreated(created.lesson, created.report ?? report)
    } catch {
      setLocalError('Студия не отвечает. Перезапустите её.')
    } finally {
      setBusy(false)
    }
  }

  const missing: string[] = []
  if (!title.trim()) missing.push('название урока')
  if (shots.length === 0) missing.push('хотя бы один скриншот')

  return (
    <section>
      <h1>Собрать из скриншотов</h1>
      <p className="hint">Загрузите серию PNG или JPG. Каждый скриншот станет отдельным шагом.</p>
      <form className="form" onSubmit={(event) => {
        event.preventDefault()
        void create()
      }}>
        <label>Название урока
          <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Например: Поиск документа" />
        </label>
        <label>Описание
          <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Необязательно" />
        </label>
        <ScreenshotDropzone
          shots={shots}
          source={source}
          report={report}
          disabled={busy}
          onChange={(next) => {
            setShots(next.shots)
            setSource(next.source)
            setReport(next.report)
            setOrderDirty(next.orderDirty)
          }}
        />
        <div className="action-bar">
          <button type="submit" className="primary" disabled={busy || missing.length > 0}>
            {busy ? 'Создаю урок…' : 'Создать урок'}
          </button>
          <button type="button" className="tertiary" onClick={onCancel}>Отмена</button>
          {missing.length > 0 && <p className="hint">Заполните: {missing.join(', ')}</p>}
          {localError && <p className="error" role="alert">{localError}</p>}
        </div>
      </form>
    </section>
  )
}
