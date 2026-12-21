import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Lesson, Mode } from '../../shared/lesson.ts'
import { LessonPlayer, type LessonPlayerProps } from '../../player/src/LessonPlayer.tsx'
import type { PlayerComponent } from './LessonPlayView.tsx'
import {
  loadPreviewMetadata,
  PreviewLessonSource,
  type PreviewMetadata,
} from './previewLessonSource.ts'

const defaultFetch = fetch.bind(globalThis)

const MODES: { id: Mode; label: string }[] = [
  { id: 'show', label: 'Покажи' },
  { id: 'try', label: 'Попробуй' },
  { id: 'test', label: 'Проверь' },
]

type PreviewPlayViewProps = {
  token: string
  apiBaseUrl: string
  player?: PlayerComponent
  fetchImpl?: typeof fetch
}

export function PreviewPlayView({
  token,
  apiBaseUrl,
  player: Player = LessonPlayer,
  fetchImpl,
}: PreviewPlayViewProps) {
  const request = fetchImpl ?? defaultFetch
  const [metadata, setMetadata] = useState<PreviewMetadata | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [versionId, setVersionId] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>('try')
  const [highlight, setHighlight] = useState(true)
  const [thumbsOpen, setThumbsOpen] = useState(true)
  const [lesson, setLesson] = useState<Lesson | null>(null)
  const [stepIndex, setStepIndex] = useState(0)
  const [seekNonce, setSeekNonce] = useState<number | undefined>(undefined)
  const [seekStep, setSeekStep] = useState(0)

  useEffect(() => {
    let cancelled = false
    setError(null)
    setMetadata(null)
    setLesson(null)
    void loadPreviewMetadata(apiBaseUrl, token, request)
      .then((next) => {
        if (cancelled) return
        setMetadata(next)
        setVersionId(next.initialVersionId)
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Не удалось открыть превью')
      })
    return () => {
      cancelled = true
    }
  }, [apiBaseUrl, request, token])

  const source = useMemo(() => {
    if (!versionId) return null
    return new PreviewLessonSource(apiBaseUrl, token, versionId, request)
  }, [apiBaseUrl, request, token, versionId])

  const onLessonReady = useCallback((next: Lesson) => {
    setLesson(next)
    setStepIndex(0)
  }, [])

  const onStepChange = useCallback((index: number) => {
    setStepIndex(index)
  }, [])

  function jumpTo(index: number) {
    setSeekStep(index)
    setSeekNonce((value) => (value ?? 0) + 1)
    setStepIndex(index)
  }

  if (error) {
    return (
      <div className="portal preview-shell">
        <header className="preview-toolbar">
          <span className="preview-badge">Превью</span>
          <strong>Предпросмотр недоступен</strong>
        </header>
        <p className="error-banner page" role="alert">{error}</p>
      </div>
    )
  }

  if (!metadata || !source || !versionId) {
    return (
      <div className="portal preview-shell">
        <header className="preview-toolbar">
          <span className="preview-badge">Превью</span>
          <strong>Загрузка урока…</strong>
        </header>
      </div>
    )
  }

  const playerProps: LessonPlayerProps = {
    source,
    initialMode: mode,
    embedded: true,
    hideModeSwitch: true,
    highlightHotspot: highlight,
    seekStepIndex: seekStep,
    seekNonce,
    onLessonReady,
    onStepChange,
    onExit: () => window.close(),
    exitLabel: 'Закрыть превью',
  }

  return (
    <div className={highlight ? 'portal preview-shell highlight-hotspot' : 'portal preview-shell'}>
      <header className="preview-toolbar">
        <span className="preview-badge">Превью</span>
        <div className="preview-title">
          <strong>{metadata.title}</strong>
          <span className={`preview-status preview-status-${metadata.status.toLowerCase()}`}>
            {metadata.statusLabel}
          </span>
        </div>
        {metadata.versions.length > 1 && (
          <div className="preview-versions" role="tablist" aria-label="Версия урока">
            {metadata.versions.map((version) => (
              <button
                key={version.id}
                type="button"
                role="tab"
                aria-selected={version.id === versionId}
                className={version.id === versionId ? 'on' : ''}
                onClick={() => {
                  setVersionId(version.id)
                  setLesson(null)
                  setStepIndex(0)
                  setSeekNonce(undefined)
                  setSeekStep(0)
                }}
              >
                v{version.versionNo}
              </button>
            ))}
          </div>
        )}
        <div className="preview-modes" role="tablist" aria-label="Режим урока">
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={mode === item.id}
              className={mode === item.id ? 'on' : ''}
              onClick={() => setMode(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <label className="preview-toggle">
          <input
            type="checkbox"
            checked={highlight}
            onChange={(event) => setHighlight(event.currentTarget.checked)}
          />
          Подсветить мишень
        </label>
        <button
          type="button"
          className="ghost preview-thumbs-toggle"
          onClick={() => setThumbsOpen((value) => !value)}
        >
          {thumbsOpen ? 'Скрыть шаги' : 'Показать шаги'}
        </button>
      </header>
      <div className={thumbsOpen ? 'preview-body' : 'preview-body thumbs-collapsed'}>
        {thumbsOpen && (
          <aside className="preview-thumbs" aria-label="Шаги урока">
            {(lesson?.steps ?? []).map((step, index) => {
              const screen = lesson?.screens.find((item) => item.id === step.screenId)
              const title = step.instruction || screen?.title || `Шаг ${index + 1}`
              return (
                <button
                  key={step.id}
                  type="button"
                  className={index === stepIndex ? 'preview-thumb on' : 'preview-thumb'}
                  onClick={() => jumpTo(index)}
                >
                  <span className="preview-thumb-index">{index + 1}</span>
                  <span className="preview-thumb-copy">
                    <strong>Шаг {index + 1}</strong>
                    <span>{snippet(title)}</span>
                  </span>
                  <ThumbImage
                    src={screen?.screenshot ? source.resolveAssetUrl(screen.screenshot) : ''}
                    alt=""
                    fallback={`${index + 1}`}
                    title={snippet(title)}
                  />
                </button>
              )
            })}
            {!lesson && <p className="preview-thumbs-empty">Загрузка шагов…</p>}
          </aside>
        )}
        <div className="preview-stage player-stage">
          <Player
            key={`${versionId}:${mode}`}
            {...playerProps}
          />
        </div>
      </div>
    </div>
  )
}

function ThumbImage({
  src,
  alt,
  fallback,
  title,
}: {
  src: string
  alt: string
  fallback: string
  title: string
}) {
  const [failed, setFailed] = useState(!src)
  if (failed) {
    return (
      <span className="preview-thumb-fallback" aria-hidden="true">
        <strong>{fallback}</strong>
        <span>{title}</span>
      </span>
    )
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}

function snippet(text: string): string {
  const value = text.trim()
  if (value.length <= 72) return value
  return `${value.slice(0, 69)}…`
}
