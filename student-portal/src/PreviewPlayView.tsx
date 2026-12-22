import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { Lesson, RenderMode } from '../../shared/lesson.ts'
import { LessonPlayer, type LessonPlayerProps } from '../../player/src/LessonPlayer.tsx'
import { isScreenshotOnlyLesson } from '../../player/src/screenshotLesson.ts'
import type { PlayerComponent } from './LessonPlayView.tsx'
import {
  loadPreviewMetadata,
  PreviewLessonSource,
  type PreviewMetadata,
} from './previewLessonSource.ts'

const defaultFetch = fetch.bind(globalThis)
const SIDEBAR_MIN = 168
const SIDEBAR_MAX = 480
const SIDEBAR_DEFAULT = 240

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
  const [highlight, setHighlight] = useState(true)
  const [thumbsOpen, setThumbsOpen] = useState(true)
  const [lesson, setLesson] = useState<Lesson | null>(null)
  const [stepIndex, setStepIndex] = useState(0)
  const [seekNonce, setSeekNonce] = useState<number | undefined>(undefined)
  const [seekStep, setSeekStep] = useState(0)
  const [renderMode, setRenderMode] = useState<RenderMode>('dom')
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_DEFAULT)
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null)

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
    setRenderMode(isScreenshotOnlyLesson(next) ? 'screenshot' : 'dom')
  }, [])

  const onStepChange = useCallback((index: number) => {
    setStepIndex(index)
  }, [])

  function jumpTo(index: number) {
    setSeekStep(index)
    setSeekNonce((value) => (value ?? 0) + 1)
    setStepIndex(index)
  }

  function closePreview() {
    window.close()
  }

  function onSplitterPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault()
    dragRef.current = { startX: event.clientX, startWidth: sidebarWidth }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onSplitterPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag) return
    const next = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, drag.startWidth + (event.clientX - drag.startX)))
    setSidebarWidth(next)
  }

  function onSplitterPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  if (error) {
    return (
      <div className="portal preview-shell">
        <header className="preview-header">
          <div className="preview-header-info">
            <span className="preview-badge">Превью</span>
            <strong>Предпросмотр недоступен</strong>
          </div>
        </header>
        <p className="error-banner page" role="alert">{error}</p>
      </div>
    )
  }

  if (!metadata || !source || !versionId) {
    return (
      <div className="portal preview-shell">
        <header className="preview-header">
          <div className="preview-header-info">
            <span className="preview-badge">Превью</span>
            <strong>Загрузка урока…</strong>
          </div>
        </header>
      </div>
    )
  }

  const screenshotOnly = lesson ? isScreenshotOnlyLesson(lesson) : false
  const showRenderToggle = Boolean(lesson) && !screenshotOnly

  const playerProps: LessonPlayerProps = {
    source,
    initialMode: 'try',
    embedded: true,
    hideModeSwitch: true,
    hideExit: true,
    inspect: true,
    fillWidth: true,
    renderMode,
    highlightHotspot: highlight,
    seekStepIndex: seekStep,
    seekNonce,
    onLessonReady,
    onStepChange,
    onExit: closePreview,
    exitLabel: 'Закрыть превью',
  }

  return (
    <div className={highlight ? 'portal preview-shell highlight-hotspot' : 'portal preview-shell'}>
      <header className="preview-header">
        <div className="preview-header-info">
          <span className="preview-badge">Превью</span>
          <strong className="preview-lesson-title">{metadata.title}</strong>
        </div>
        <div className="preview-header-controls">
          <span className={`preview-status preview-status-${metadata.status.toLowerCase()}`}>
            {metadata.statusLabel}
          </span>
          <label className="preview-version-field">
            <span className="preview-sr-only">Версия урока</span>
            <select
              aria-label="Версия урока"
              value={versionId}
              onChange={(event) => {
                setVersionId(event.currentTarget.value)
                setLesson(null)
                setStepIndex(0)
                setSeekNonce(undefined)
                setSeekStep(0)
              }}
            >
              {metadata.versions.map((version) => (
                <option key={version.id} value={version.id}>
                  v{version.versionNo}
                </option>
              ))}
            </select>
          </label>
          <label className="preview-toggle">
            <input
              type="checkbox"
              checked={highlight}
              onChange={(event) => setHighlight(event.currentTarget.checked)}
            />
            Подсветить мишень
          </label>
          {showRenderToggle ? (
            <div className="preview-render-toggle" role="tablist" aria-label="Способ показа">
              <button
                type="button"
                role="tab"
                aria-selected={renderMode === 'dom'}
                className={renderMode === 'dom' ? 'on' : ''}
                onClick={() => setRenderMode('dom')}
              >
                Разметка
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={renderMode === 'screenshot'}
                className={renderMode === 'screenshot' ? 'on' : ''}
                onClick={() => setRenderMode('screenshot')}
              >
                Скриншот
              </button>
            </div>
          ) : null}
          <button
            type="button"
            className="ghost preview-thumbs-toggle"
            onClick={() => setThumbsOpen((value) => !value)}
          >
            {thumbsOpen ? 'Скрыть шаги' : 'Показать шаги'}
          </button>
          <button type="button" className="preview-close" onClick={closePreview}>
            Закрыть превью
          </button>
        </div>
      </header>
      <div
        className={thumbsOpen ? 'preview-body' : 'preview-body thumbs-collapsed'}
        style={thumbsOpen ? { gridTemplateColumns: `${sidebarWidth}px 6px minmax(0, 1fr)` } : undefined}
      >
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
        {thumbsOpen ? (
          <div
            className="preview-splitter"
            role="separator"
            aria-orientation="vertical"
            aria-label="Изменить ширину списка шагов"
            aria-valuemin={SIDEBAR_MIN}
            aria-valuemax={SIDEBAR_MAX}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            onPointerDown={onSplitterPointerDown}
            onPointerMove={onSplitterPointerMove}
            onPointerUp={onSplitterPointerUp}
            onPointerCancel={onSplitterPointerUp}
          />
        ) : null}
        <div className="preview-stage player-stage">
          <Player
            key={versionId}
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
