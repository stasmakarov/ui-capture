import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Lesson } from '../../shared/lesson.ts'
import { recordingElapsedMs } from '../../shared/recordingTime.ts'
import { normalizeStartUrl, normalizeStudioStartUrl } from '../../shared/startUrl.ts'
import { mergeAutoNarrationBaseline, pendingForLesson } from '../../shared/transcribeUi.ts'
import { sliceRecording, type StepMark } from './sliceAudio.ts'
import { downloadLabel } from '../../tools/studio/downloadProgress.ts'
import { AnonymizeGuardDialog } from './AnonymizeGuardDialog.tsx'
import { AnonymizerView } from './AnonymizerView.tsx'
import {
  ANONYMIZED_CONFIRMATION,
  anonymizationBadgeLabel,
  anonymizationBadgeTone,
  anonymizeActionLabel,
  pendingAnonymizeIds,
  shouldGuardAnonymize,
} from './anonymizerUi.ts'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { MergeLessonsDialog } from './MergeLessonsDialog.tsx'
import { ExtensionTabRecorder } from './ExtensionTabRecorder.tsx'
import { NewScreenshotLesson } from './NewScreenshotLesson.tsx'
import { NewVideoLesson } from './NewVideoLesson.tsx'
import { SENSITIVE_EXPORT_WARNING, needsSensitiveExportWarning } from './videoStudio.ts'
import { SplitLessonDialog } from './SplitLessonDialog.tsx'
import { StepEditor } from './StepEditor.tsx'
import { parseCreateMode } from './createMode.ts'
import { newLessonFieldHints, newLessonMissingFields, shouldValidateStartUrl } from './newLessonForm.ts'
import { platformPollIntervalMs } from './platformRefresh.ts'
import { MIC_KEY, MIC_READY, readMicMuted, shouldActivateMic, writeMicMuted } from './micCapture.ts'
import { studioFetch } from './studioApi.ts'
import { BrandLogo } from './BrandLogo.tsx'
import './studio.css'

type View = 'catalog' | 'new' | 'recording' | 'preview' | 'editor' | 'anonymize'
type CaptureMode = 'auto' | 'dom' | 'screenshot'
type CatalogItem = {
  id: string
  title: string
  description: string
  screens: number
  steps: number
  sourceKind?: 'recording' | 'screenshots'
  courseId?: string
  containsSensitiveData?: boolean
  importSourceKind?: 'video'
  published?: boolean
  transcribing?: number
  anonymizationStatus?: 'pending' | 'done' | 'not_needed'
  hasAudio?: boolean
}
type PrivacyAction =
  | { kind: 'publish'; id: string }
  | { kind: 'package'; id: string }
type AnonymizeGuard = PrivacyAction
type InterruptedCapture = { id: string; title: string; screens: number; steps: number; capturedAt: string; url: string }
type TranscribeStatus = 'queued' | 'running' | 'done' | 'skipped' | 'error'
type StepTranscribeState = { status: TranscribeStatus; error?: string; updatedAt?: number }
type LiveStep = { id: string; label: string; kind: string; value: string; at: number }
type WhisperPhase = 'idle' | 'downloading' | 'ready' | 'error'
type Whisper = {
  ready: boolean
  model: string
  hint: string
  phase: WhisperPhase
  percent: number
  loadedBytes: number
  totalBytes: number
  file: string
  error: string
  modelBytes: number
}
type BrowserChoice = 'chromium' | 'chrome' | 'yandex' | 'chromium-gost' | 'custom'
type BrowserOption = { id: BrowserChoice; label: string; available: boolean; gostSuitable?: boolean }
type RecordingTab = { id: string; title: string; url: string }
type ChromiumStatus = { phase: 'idle' | 'installing' | 'ready' | 'error'; installed: boolean; error: string }
type BrowsersPayload = { options: BrowserOption[]; hint: string; chromium: ChromiumStatus }

function ruCount(count: number, one: string, few: string, many: string): string {
  const abs = Math.abs(count) % 100
  const last = abs % 10
  if (abs > 10 && abs < 20) return `${count} ${many}`
  if (last === 1) return `${count} ${one}`
  if (last >= 2 && last <= 4) return `${count} ${few}`
  return `${count} ${many}`
}

const GOST_HINT = 'Для порталов с сертификатами ГОСТ и электронной подписью выберите Chromium-Gost или Яндекс Браузер.'

export function StudioApp() {
  const [view, setView] = useState<View>('catalog')
  const [bannerHost, setBannerHost] = useState<HTMLDivElement | null>(null)
  const [catalog, setCatalog] = useState<CatalogItem[]>([])
  const [recoveries, setRecoveries] = useState<InterruptedCapture[]>([])
  const [recoveryBusy, setRecoveryBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [whisper, setWhisper] = useState<Whisper | null>(null)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [editor, setEditor] = useState<Lesson | null>(null)
  const [baseline, setBaseline] = useState('')
  const [leaveOpen, setLeaveOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<CatalogItem | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [platform, setPlatform] = useState<PlatformState>({ connected: false })
  const [notice, setNotice] = useState<string | null>(null)
  const [anonymizedBanner, setAnonymizedBanner] = useState<string | null>(null)
  const [publishing, setPublishing] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ lessonName: string; url: string; mode: CaptureMode }>({ lessonName: '', url: '', mode: 'auto' })
  const [muteMic, setMuteMic] = useState(() => readMicMuted())
  const [recordingWait, setRecordingWait] = useState(true)
  const [recordingKey, setRecordingKey] = useState(0)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [studioInfo, setStudioInfo] = useState<StudioInfo | null>(null)
  const [updateProgress, setUpdateProgress] = useState<{ version: string; percent: number } | null>(null)
  const [browsersInfo, setBrowsersInfo] = useState<BrowsersPayload | null>(null)
  const [transcribe, setTranscribe] = useState<Record<string, Record<string, StepTranscribeState>>>({})
  const [publishConfirm, setPublishConfirm] = useState<string | null>(null)
  const [privacyConfirm, setPrivacyConfirm] = useState<PrivacyAction | null>(null)
  const [anonymizeGuard, setAnonymizeGuard] = useState<AnonymizeGuard | null>(null)
  const [anonymizeId, setAnonymizeId] = useState<string | null>(null)
  const [anonymizeReturn, setAnonymizeReturn] = useState<'catalog' | 'editor'>('catalog')
  const [createKind, setCreateKind] = useState<'record' | 'screenshots' | 'video'>('record')
  const [oneDriveOpen, setOneDriveOpen] = useState(false)
  const [pendingNarration, setPendingNarration] = useState<Record<string, string>>({})
  const [mergeOpen, setMergeOpen] = useState(false)
  const [splitLesson, setSplitLesson] = useState<Lesson | null>(null)
  const [splitBoundary, setSplitBoundary] = useState<number | undefined>(undefined)
  const localNarration = useRef(new Set<string>())
  const localHint = useRef(new Set<string>())
  const previewRef = useRef(previewId)
  const editorRef = useRef(editor)
  const lastSeenCompletedAt = useRef<number | null>(null)
  previewRef.current = previewId
  editorRef.current = editor
  const dirty = !!editor && JSON.stringify(editor) !== baseline

  function stepKey(lessonId: string, stepId: string) {
    return `${lessonId}:${stepId}`
  }

  function clearLocalEdits() {
    localNarration.current.clear()
    localHint.current.clear()
  }
  const desktop = window.uitrainerDesktop
  const [platformError, setPlatformError] = useState<string | null>(null)

  async function reloadPlatform(): Promise<PlatformCheckResult> {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 5000)
    try {
      const response = await fetch('/api/platform', { signal: controller.signal })
      if (!response.ok) return { ok: false, error: `Ошибка проверки подключения (HTTP ${response.status})` }
      const next = await response.json() as PlatformState
      setPlatform(next)
      if (next.connected) setPlatformError(null)
      return { ok: true, platform: next }
    } catch (err) {
      const message = err instanceof DOMException && err.name === 'AbortError'
        ? 'Превышено время ожидания ответа от студии (5 с)'
        : err instanceof Error ? err.message : 'Не удалось проверить подключение'
      return { ok: false, error: message }
    } finally {
      window.clearTimeout(timer)
    }
  }

  async function reload() {
    const response = await fetch('/api/lessons')
    setCatalog(await response.json() as CatalogItem[])
  }

  async function reloadRecoveries() {
    const response = await fetch('/api/record/recoveries')
    if (!response.ok) return
    setRecoveries(await response.json() as InterruptedCapture[])
  }

  useEffect(() => {
    if (view === 'recording') return
    let cancelled = false
    const checkState = async () => {
      try {
        const response = await fetch('/api/record/state')
        if (!response.ok || cancelled) return
        const state = await response.json() as {
          active?: boolean
          source?: string
          lessonName?: string
          url?: string
          mode?: 'dom' | 'screenshot' | 'auto'
          lastCompletedLessonId?: string | null
          lastCompletedAt?: number | null
        }
        if (cancelled) return
        if (state.active && state.source === 'extension') {
          setDraft({
            lessonName: state.lessonName ?? 'Урок',
            url: state.url ?? '',
            mode: state.mode ?? 'auto',
          })
          setRecordingWait(false)
          setError(null)
          setRecordingKey((value) => value + 1)
          setView('recording')
          return
        }
        if (
          state.lastCompletedLessonId
          && typeof state.lastCompletedAt === 'number'
          && lastSeenCompletedAt.current !== null
          && state.lastCompletedAt > lastSeenCompletedAt.current
        ) {
          lastSeenCompletedAt.current = state.lastCompletedAt
          setPreviewId(state.lastCompletedLessonId)
          setView('preview')
          await reload()
          void loadTranscription(state.lastCompletedLessonId)
          return
        }
        if (lastSeenCompletedAt.current === null) {
          lastSeenCompletedAt.current = state.lastCompletedAt ?? 0
        }
      } catch {
        /* студия перезапускается */
      }
    }
    void checkState()
    const timer = window.setInterval(() => { void checkState() }, 1500)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [view])

  async function restoreRecovery(item: InterruptedCapture) {
    setRecoveryBusy(item.id)
    setError(null)
    try {
      const response = await studioFetch(`/api/record/recoveries/${encodeURIComponent(item.id)}/restore`, { method: 'POST' })
      const payload = await response.json() as { error?: string; id?: string }
      if (!response.ok || !payload.id) {
        setError(payload.error ?? 'Не удалось восстановить урок')
        return
      }
      setPreviewId(payload.id)
      setView('preview')
      await reload()
      await reloadRecoveries()
    } finally {
      setRecoveryBusy(null)
    }
  }

  async function discardRecovery(item: InterruptedCapture) {
    setRecoveryBusy(item.id)
    setError(null)
    try {
      const response = await studioFetch(`/api/record/recoveries/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
      const payload = await response.json() as { error?: string }
      if (!response.ok) {
        setError(payload.error ?? 'Не удалось удалить черновик')
        return
      }
      setRecoveries((current) => current.filter((entry) => entry.id !== item.id))
    } finally {
      setRecoveryBusy(null)
    }
  }

  async function loadTranscription(id: string) {
    const response = await fetch(`/api/lessons/${id}/transcription`)
    if (!response.ok) return
    const payload = await response.json() as { steps: Record<string, StepTranscribeState> }
    setTranscribe((current) => ({ ...current, [id]: payload.steps }))
  }

  function catalogItem(id: string): CatalogItem | undefined {
    return catalog.find((item) => item.id === id)
  }

  function isScreenshotCatalogItem(id: string): boolean {
    return catalogItem(id)?.sourceKind === 'screenshots'
  }

  function sensitiveExportWarning(ids: string[]): string | null {
    return ids.some((id) => needsSensitiveExportWarning(catalogItem(id))) ? SENSITIVE_EXPORT_WARNING : null
  }

  function selectedCatalogItems(): CatalogItem[] {
    return selected.map((id) => catalogItem(id)).filter((item): item is CatalogItem => !!item)
  }

  function mergeBlockedReason(): string | null {
    const items = selectedCatalogItems()
    if (items.length < 2) return 'Выберите не меньше двух уроков, чтобы склеить.'
    const kinds = new Set(items.map((item) => item.sourceKind ?? 'recording'))
    if (kinds.size > 1) return 'Склеивать можно только уроки одного типа: запись с записью или скриншоты со скриншотами.'
    return null
  }

  async function openSplitDialog(id: string, boundary?: number) {
    setError(null)
    const response = await fetch(`/api/lessons/${encodeURIComponent(id)}`)
    if (!response.ok) {
      setError('Не удалось открыть урок для разрезки')
      return
    }
    setSplitLesson(await response.json() as Lesson)
    setSplitBoundary(boundary)
  }

  async function afterSplit(created: Array<{ id: string; title: string }>) {
    setSplitLesson(null)
    setSplitBoundary(undefined)
    await reload()
    const listed = created.map((item) => `«${item.title}»`).join(', ')
    setNotice(`Созданы уроки: ${listed}`)
    const first = created[0]
    if (first) await openEditor(first.id)
  }

  async function afterMerge(result: { id: string; title: string }) {
    setMergeOpen(false)
    setSelected([])
    await reload()
    setNotice(`Создан урок «${result.title}»`)
    await openEditor(result.id)
  }

  async function openEditor(id: string) {
    const response = await fetch(`/api/lessons/${id}`)
    const lesson = await response.json() as Lesson
    clearLocalEdits()
    setPendingNarration({})
    setEditor(lesson)
    setBaseline(JSON.stringify(lesson))
    setView('editor')
    void loadTranscription(id)
  }

  function lessonAnonymizationStatus(id: string) {
    return catalogItem(id)?.anonymizationStatus
  }

  function openAnonymizer(id: string, from: 'catalog' | 'editor') {
    setError(null)
    setAnonymizeId(id)
    setAnonymizeReturn(from)
    setView('anonymize')
  }

  function requestPublish(id: string) {
    if (shouldGuardAnonymize(lessonAnonymizationStatus(id))) {
      setAnonymizeGuard({ kind: 'publish', id })
      return
    }
    continueAfterAnonymizeGuard({ kind: 'publish', id })
  }

  function continuePublish(id: string) {
    if (pendingForLesson(transcribe[id], catalogItem(id)) > 0) setPublishConfirm(id)
    else void publishLesson(id)
  }

  function requestPackage(id: string) {
    if (shouldGuardAnonymize(lessonAnonymizationStatus(id))) {
      setAnonymizeGuard({ kind: 'package', id })
      return
    }
    continueAfterAnonymizeGuard({ kind: 'package', id })
  }

  function continueAfterAnonymizeGuard(action: PrivacyAction, skipScreenshotPrivacy = false) {
    if (action.kind === 'publish') {
      if (!skipScreenshotPrivacy && isScreenshotCatalogItem(action.id)) {
        setPrivacyConfirm(action)
        return
      }
      continuePublish(action.id)
      return
    }
    if (!skipScreenshotPrivacy && isScreenshotCatalogItem(action.id)) {
      setPrivacyConfirm(action)
      return
    }
    window.location.href = `/api/lessons/${action.id}/package`
  }

  function proceedAnonymizeGuard(action: AnonymizeGuard) {
    setAnonymizeGuard(null)
    continueAfterAnonymizeGuard(action, isScreenshotCatalogItem(action.id))
  }

  function startAnonymizeFromGuard(action: AnonymizeGuard) {
    const pending = pendingAnonymizeIds([action.id], lessonAnonymizationStatus)
    setAnonymizeGuard(null)
    if (pending[0]) openAnonymizer(pending[0], 'catalog')
  }

  async function proceedPrivacyAction(action: PrivacyAction) {
    setPrivacyConfirm(null)
    if (action.kind === 'publish') continuePublish(action.id)
    else window.location.href = `/api/lessons/${action.id}/package`
  }

  async function returnFromPrivacy(action: PrivacyAction) {
    setPrivacyConfirm(null)
    if (action.id) await openEditor(action.id)
  }

  async function publishLesson(id: string) {
    setPublishConfirm(null)
    setError(null)
    setNotice(null)
    setPublishing(id)
    try {
      const response = await studioFetch(`/api/lessons/${id}/publish`, { method: 'POST' })
      const payload = await response.json() as { error?: string; title?: string; versionNo?: number; adminUrl?: string; status?: string }
      if (!response.ok) { setError(payload.error ?? 'Не удалось опубликовать'); return }
      const course = platform.connected && platform.courseTitle ? ` Курс: ${platform.courseTitle}.` : ''
      const published = payload.status === 'PUBLISHED'
      setNotice(published
        ? `Загружена версия ${payload.versionNo}. Ученики пока видят прежнюю — опубликуйте новую в карточке урока.${course} ${payload.adminUrl ?? ''}`
        : `«${payload.title}» отправлен на платформу черновиком, версия ${payload.versionNo}.${course} ${payload.adminUrl ?? ''}`)
    } finally {
      setPublishing(null)
    }
  }

  useEffect(() => {
    void reload()
    void reloadRecoveries()
    void (async () => {
      // Ссылка с платформы: ?server=…&ticket=…&course=… (схема uitrainer:// или ручной переход)
      const params = new URLSearchParams(window.location.search)
      const server = params.get('server')
      const ticket = params.get('ticket')
      const requestedMode = params.get('mode')
      if (server && ticket) {
        const response = await studioFetch('/api/platform/link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ server, ticket, course: params.get('course'), mode: parseCreateMode(requestedMode) }),
        })
        const payload = await response.json() as { error?: string }
        if (!response.ok) setError(payload.error ?? 'Не удалось связать студию с платформой')
        window.history.replaceState(null, '', '/')
      } else if (requestedMode) {
        window.history.replaceState(null, '', '/')
      }
      await reloadPlatform()
      let launchMode = requestedMode
      const intentResponse = await fetch('/api/launch-intent')
      if (intentResponse.ok) {
        const intent = await intentResponse.json() as { mode?: string | null }
        if (!launchMode) launchMode = intent.mode ?? null
      }
      if (ticket || requestedMode || launchMode) {
        setCreateKind(parseCreateMode(launchMode))
        setView('new')
      }
      const infoResponse = await fetch('/api/studio-info')
      if (infoResponse.ok) {
        const info = await infoResponse.json() as StudioInfo
        setStudioInfo(info)
        if (info.insideOneDrive && !info.oneDriveWarningDismissed) setOneDriveOpen(true)
      }
    })()
    const source = new EventSource('/api/whisper/events')
    source.onmessage = (event) => setWhisper(JSON.parse(event.data) as Whisper)
    const transcribeSource = new EventSource('/api/transcribe/events')
    transcribeSource.onopen = () => {
      const openId = editorRef.current?.id ?? previewRef.current
      if (openId) void loadTranscription(openId)
    }
    transcribeSource.onmessage = (event) => {
      const payload = JSON.parse(event.data) as { lessonId: string; stepId: string; status: TranscribeStatus; error?: string; narration?: string; hint?: string }
      setTranscribe((current) => ({
        ...current,
        [payload.lessonId]: { ...current[payload.lessonId], [payload.stepId]: { status: payload.status, error: payload.error } },
      }))
      if (payload.status === 'done' && payload.narration) {
        const key = `${payload.lessonId}:${payload.stepId}`
        setEditor((current) => {
          if (!current || current.id !== payload.lessonId) return current
          const step = current.steps.find((item) => item.id === payload.stepId)
          if (!step) return current
          if (localNarration.current.has(key)) {
            setPendingNarration((map) => ({ ...map, [payload.stepId]: payload.narration ?? '' }))
            return current
          }
          const hintApplied = Boolean(!step.hint.trim() && !localHint.current.has(key) && payload.hint)
          const next = {
            ...current,
            steps: current.steps.map((item) => {
              if (item.id !== payload.stepId) return item
              const hint = hintApplied ? (payload.hint ?? item.hint) : item.hint
              return { ...item, narration: payload.narration ?? item.narration, hint }
            }),
          }
          setBaseline((prev) => mergeAutoNarrationBaseline(prev, payload.lessonId, payload.stepId, {
            narration: payload.narration ?? '',
            ...(hintApplied ? { hint: payload.hint } : {}),
          }))
          return next
        })
      }
    }
    void fetch('/api/browsers').then(async (response) => {
      setBrowsersInfo(await response.json() as BrowsersPayload)
    }).catch(() => undefined)
    const stopUpdates = desktop?.onUpdateProgress(setUpdateProgress)
    return () => {
      source.close()
      transcribeSource.close()
      stopUpdates?.()
    }
  }, [desktop])

  useEffect(() => {
    const onFocus = () => { void reloadPlatform() }
    const onVisible = () => { if (document.visibilityState === 'visible') void reloadPlatform() }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    const platformEvents = new EventSource('/api/platform/events')
    platformEvents.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as { type?: string }
        if (payload.type === 'linked') void reloadPlatform()
      } catch {
        void reloadPlatform()
      }
    }
    void desktop?.getLastPlatformError?.().then((msg) => {
      if (msg) setPlatformError(msg)
    }).catch(() => undefined)
    const stopDesktopLink = desktop?.onPlatformLinked?.(() => {
      setPlatformError(null)
      void reloadPlatform()
    })
    const stopPlatformError = desktop?.onPlatformError?.((msg) => {
      setPlatformError(msg)
    })
    const pollTimer = window.setInterval(() => { void reloadPlatform() }, platformPollIntervalMs(platform.connected))
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
      platformEvents.close()
      stopDesktopLink?.()
      stopPlatformError?.()
      window.clearInterval(pollTimer)
    }
  }, [desktop, platform.connected])

  const viewTitle = view === 'catalog' ? 'Уроки'
    : view === 'new' ? 'Новый урок'
    : view === 'recording' ? 'Запись'
    : view === 'preview' ? 'Просмотр урока'
    : view === 'editor' ? 'Редактор шагов'
    : 'Обезличивание'

  return (
    <div className="studio-shell">
      <aside className="studio-nav">
        <div className="studio-brand">
          <BrandLogo />
          <div>
            <strong>Тренажёр FinXXI</strong>
            <span>Студия</span>
          </div>
        </div>
        <nav className="studio-nav-list" aria-label="Разделы студии">
          <button
            type="button"
            className={view === 'catalog' ? 'active' : undefined}
            onClick={() => {
              if (view === 'recording') return
              if (view === 'editor' && dirty) {
                setLeaveOpen(true)
                return
              }
              setView('catalog')
            }}
          >
            Уроки
          </button>
          <button
            type="button"
            className={view === 'new' || view === 'recording' ? 'active' : undefined}
            onClick={() => {
              if (view === 'recording') return
              setError(null)
              setCreateKind('record')
              setView('new')
            }}
          >
            Создание урока
          </button>
        </nav>
        <div className="studio-nav-foot">
          <button type="button" className="tertiary" onClick={() => {
            setSettingsOpen(true)
            void fetch('/api/studio-info?refresh=1').then(async (response) => {
              if (response.ok) setStudioInfo(await response.json() as StudioInfo)
            }).catch(() => undefined)
          }}>Настройки</button>
          <button type="button" className="tertiary" onClick={() => setAboutOpen(true)}>О программе</button>
        </div>
      </aside>
      <div className="studio-workspace">
      <header className="studio-topbar">
        <div className="studio-topbar-title">
          <strong>{viewTitle}</strong>
          <span>Тренажёр FinXXI · Студия</span>
        </div>
        <div className="studio-topbar-end">
          {updateProgress && (
            <span className="studio-update">Скачиваю обновление {updateProgress.version}… {updateProgress.percent}%</span>
          )}
          {view === 'recording' && (
            <span className="studio-pill rec"><i />Запись</span>
          )}
          <button
            type="button"
            className={platform.connected ? 'studio-pill on' : 'studio-pill'}
            data-testid="platform-pill"
            title={platform.connected ? 'Платформа подключена' : 'Открыть настройки и подключить платформу'}
            onClick={() => {
              setSettingsOpen(true)
              void reloadPlatform()
              void fetch('/api/studio-info?refresh=1').then(async (response) => {
                if (response.ok) setStudioInfo(await response.json() as StudioInfo)
              }).catch(() => undefined)
            }}
          >
            <i />
            {platform.connected ? 'Платформа подключена' : 'Платформа не подключена'}
          </button>
          {platform.connected && (
            <div className="studio-user" data-testid="studio-user">
              <span className="studio-avatar" aria-hidden="true">{initial(platform.displayName || platform.username)}</span>
              <span>{platform.displayName || platform.username}</span>
            </div>
          )}
          <div className="studio-actions" ref={setBannerHost} />
        </div>
      </header>
      <main className="studio">
        {error && <p className="error" role="alert">{error}</p>}
        {platformError && !platform.connected && (
          <div className="error platform-error-banner" role="alert" data-testid="platform-error">
            <span>{platformError}</span>
            <button type="button" className="tertiary" onClick={() => setPlatformError(null)}>Скрыть</button>
          </div>
        )}
        {studioInfo?.platform.connected && studioInfo.platform.compatible === false && (
          <p className="error" role="alert">
            Платформа требует более новую студию, обновитесь
            {desktop && (
              <button type="button" className="tertiary" onClick={() => { void desktop.checkUpdates() }}>Проверить обновления</button>
            )}
          </p>
        )}
        {anonymizedBanner && (
          <p className="anon-done-banner" role="status" data-testid="anonymized-banner">{anonymizedBanner}</p>
        )}
        {notice && <p className="installed" role="status" data-testid="platform-notice">{notice}</p>}
        <PlatformBar platform={platform} onOpenSettings={() => {
          setSettingsOpen(true)
          void reloadPlatform()
        }} onForget={async () => {
          await studioFetch('/api/platform', { method: 'DELETE' })
          await reloadPlatform()
        }} />
        {view === 'catalog' && (
          <Catalog
            items={catalog}
            recoveries={recoveries}
            recoveryBusy={recoveryBusy}
            onRestore={(item) => { void restoreRecovery(item) }}
            onDiscard={(item) => { void discardRecovery(item) }}
            selected={selected}
            whisper={whisper}
            browsers={browsersInfo}
            onWhisper={setWhisper}
            onError={setError}
            onBrowsers={setBrowsersInfo}
            onSelect={setSelected}
            onNew={() => { setError(null); setCreateKind('record'); setView('new') }}
            onOpen={(id) => { setPreviewId(id); setView('preview'); void loadTranscription(id) }}
            onEdit={async (id) => { await openEditor(id) }}
            onAnonymize={(id) => openAnonymizer(id, 'catalog')}
            onSplit={(id) => { void openSplitDialog(id) }}
            onMerge={() => { if (!mergeBlockedReason()) setMergeOpen(true) }}
            mergeBlockedReason={mergeBlockedReason()}
            onDelete={(item) => setPendingDelete(item)}
            onPackage={(id) => { requestPackage(id) }}
            platformConnected={platform.connected}
            publishing={publishing}
            transcribe={transcribe}
            onPublish={(id) => { requestPublish(id) }}
          />
        )}
        {view === 'new' && (
          <>
            <div className="create-kind-wrap">
              <p className="create-kind-label">Способ создания урока</p>
              <div className="create-kind" role="tablist" aria-label="Способ создания урока">
                <button
                  type="button"
                  role="tab"
                  aria-selected={createKind === 'record'}
                  className={`create-kind-tab${createKind === 'record' ? ' selected' : ''}`}
                  onClick={() => setCreateKind('record')}
                >
                  <strong>Записать в браузере</strong>
                  <span>Пошаговая запись действий в окне браузера</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={createKind === 'screenshots'}
                  className={`create-kind-tab${createKind === 'screenshots' ? ' selected' : ''}`}
                  onClick={() => setCreateKind('screenshots')}
                >
                  <strong>Собрать из скриншотов</strong>
                  <span>Папка или архив со снимками экрана</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={createKind === 'video'}
                  className={`create-kind-tab${createKind === 'video' ? ' selected' : ''}`}
                  onClick={() => setCreateKind('video')}
                >
                  <strong>Из видео</strong>
                  <span>Разметка шагов по записи экрана</span>
                </button>
              </div>
            </div>
            {createKind === 'record' ? (
              <ExtensionTabRecorder
                lessonName={draft.lessonName}
                mode={draft.mode}
                matchThreshold="85"
                onCancel={() => setView('catalog')}
                onError={setError}
                muteMic={muteMic}
                onMuteMic={(value) => {
                  setMuteMic(value)
                  writeMicMuted(value)
                }}
                onStarted={(next) => {
                  setDraft(next)
                  setRecordingWait(next.waitForStart)
                  setError(null)
                  setRecordingKey((value) => value + 1)
                  setView('recording')
                }}
              >
              <NewLesson
                whisper={whisper}
                courseTitle={platform.connected ? platform.courseTitle : null}
                initial={draft}
                muteMic={muteMic}
                onMuteMic={(value) => {
                  setMuteMic(value)
                  writeMicMuted(value)
                }}
                onCancel={() => setView('catalog')}
                onError={setError}
                onWhisper={setWhisper}
                onStarted={(next) => {
                  setDraft(next)
                  setRecordingWait(next.waitForStart)
                  setError(null)
                  setRecordingKey((value) => value + 1)
                  setView('recording')
                }}
              />
              </ExtensionTabRecorder>
            ) : createKind === 'screenshots' ? (
              <NewScreenshotLesson
                onCancel={() => setView('catalog')}
                onError={setError}
                onCreated={async (lesson, createdReport) => {
                  await reload()
                  clearLocalEdits()
                  setPendingNarration({})
                  setEditor(lesson)
                  setBaseline(JSON.stringify(lesson))
                  if (createdReport && (createdReport.skipped.length > 0 || createdReport.warnings.length > 0)) {
                    setNotice(`Импорт: принято ${createdReport.imported}, пропущено ${createdReport.skipped.length}, предупреждений ${createdReport.warnings.length}`)
                  }
                  setView('editor')
                }}
              />
            ) : (
              <NewVideoLesson
                platformConnected={platform.connected}
                linkedCourseId={platform.connected ? platform.courseId : null}
                linkedCourseSensitive={platform.connected ? platform.containsSensitiveData : null}
                onCancel={() => setView('catalog')}
                onError={setError}
                onCreated={async (lesson) => {
                  await reload()
                  clearLocalEdits()
                  setPendingNarration({})
                  setEditor(lesson)
                  setBaseline(JSON.stringify(lesson))
                  setView('editor')
                }}
              />
            )}
          </>
        )}
        {view === 'recording' && (
          <Recording
            key={recordingKey}
            bannerHost={bannerHost}
            waitForStart={recordingWait}
            muteMic={muteMic}
            onError={setError}
            onResetFailed={() => {
              setView('new')
            }}
            onRestart={() => setRecordingKey((value) => value + 1)}
            onStopped={async (id, marks, blob, progress, steps) => {
              if (blob && marks.length) {
                try {
                  const clips = await sliceRecording(blob, marks)
                  const warnings: string[] = []
                  const n = Math.min(clips.length, steps.length)
                  for (let index = 0; index < n; index += 1) {
                    const clip = clips[index]
                    const stepId = steps[index]?.id ?? `step-${index + 1}`
                    progress(`Отправляю звук: ${index + 1} из ${n}`)
                    if (!clip?.size) continue
                    try {
                      const response = await studioFetch(`/api/lessons/${id}/steps/${encodeURIComponent(stepId)}/audio`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'audio/wav' },
                        body: clip,
                      })
                      const payload = await response.json() as { error?: string; warnings?: string[] }
                      if (!response.ok) warnings.push(payload.error ?? `Клип ${index + 1}`)
                      else if (payload.warnings?.length) warnings.push(...payload.warnings)
                    } catch (error) {
                      warnings.push(error instanceof Error ? error.message : `Клип ${index + 1}`)
                    }
                  }
                  if (warnings.length) setError(uniqueWarningText(warnings))
                } catch {
                  setError('Не удалось разобрать запись микрофона. Шаги сохранены без звука.')
                }
              }
              lastSeenCompletedAt.current = Date.now() + 5000
              setPreviewId(id)
              setView('preview')
              await reload()
              void loadTranscription(id)
            }}
          />
        )}
        {view === 'preview' && previewId && (
          <section>
            <div className="row">
              <h1>Просмотр урока</h1>
              <button type="button" className="tertiary" onClick={() => setView('catalog')}>К каталогу</button>
              <button type="button" className="primary" onClick={async () => {
                const response = await fetch(`/api/lessons/${previewId}`)
                const lesson = await response.json() as Lesson
                clearLocalEdits()
                setPendingNarration({})
                setEditor(lesson)
                setBaseline(JSON.stringify(lesson))
                setView('editor')
              }}>Править шаги</button>
              <button type="button" className="tertiary" onClick={() => {
                void studioFetch(`/api/lessons/${previewId}/transcribe-missing`, { method: 'POST' })
              }}>Распознать шаги без текста</button>
            </div>
            <TranscribeSummary lessonId={previewId} states={transcribe[previewId] ?? {}} />
            <iframe className="preview-frame" title="Просмотр" src={`/?play=${previewId}`} />
          </section>
        )}
        {view === 'editor' && editor && (
          <StepEditor
            lesson={editor}
            dirty={dirty}
            transcribe={transcribe[editor.id] ?? {}}
            pendingNarration={pendingNarration}
            onApplyNarration={(stepId) => {
              const text = pendingNarration[stepId]
              if (text == null) return
              localNarration.current.delete(stepKey(editor.id, stepId))
              localHint.current.delete(stepKey(editor.id, stepId))
              setPendingNarration((map) => {
                const next = { ...map }
                delete next[stepId]
                return next
              })
              setEditor({
                ...editor,
                steps: editor.steps.map((step) => step.id === stepId ? { ...step, narration: text } : step),
              })
            }}
            onChange={(lesson) => {
              if (editor) {
                for (const step of lesson.steps) {
                  const prev = editor.steps.find((item) => item.id === step.id)
                  if (prev && prev.narration !== step.narration) localNarration.current.add(stepKey(editor.id, step.id))
                  if (prev && prev.hint !== step.hint) localHint.current.add(stepKey(editor.id, step.id))
                }
              }
              setEditor(lesson)
            }}
            onTranscribeMissing={() => { void studioFetch(`/api/lessons/${editor.id}/transcribe-missing`, { method: 'POST' }) }}
            onBack={() => {
              if (dirty) setLeaveOpen(true)
              else { setPreviewId(editor.id); setView('preview') }
            }}
            onReplaceLesson={(lesson) => {
              clearLocalEdits()
              setEditor(lesson)
              setBaseline(JSON.stringify(lesson))
              void reload()
            }}
            onSave={async () => {
              const response = await studioFetch(`/api/lessons/${editor.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(editor),
              })
              if (!response.ok) {
                const payload = await response.json() as { error?: string }
                setError(payload.error ?? 'Не удалось сохранить')
                return false
              }
              const saved = await response.json() as Lesson
              clearLocalEdits()
              setEditor(saved)
              setBaseline(JSON.stringify(saved))
              await reload()
              return true
            }}
            onTranscribe={async (stepId) => {
              localNarration.current.delete(stepKey(editor.id, stepId))
              localHint.current.delete(stepKey(editor.id, stepId))
              const response = await studioFetch(`/api/lessons/${editor.id}/steps/${encodeURIComponent(stepId)}/transcribe`, { method: 'POST' })
              if (!response.ok) {
                const payload = await response.json() as { error?: string }
                setError(payload.error ?? 'Не удалось распознать')
              }
            }}
            anonymizationStatus={catalogItem(editor.id)?.anonymizationStatus ?? editor.anonymization?.status}
            onSplitHere={(boundary) => {
              setSplitLesson(editor)
              setSplitBoundary(boundary)
            }}
            onAnonymize={async () => {
              if (dirty) {
                const response = await studioFetch(`/api/lessons/${editor.id}`, {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(editor),
                })
                if (!response.ok) {
                  const payload = await response.json() as { error?: string }
                  setError(payload.error ?? 'Не удалось сохранить')
                  return
                }
                const saved = await response.json() as Lesson
                clearLocalEdits()
                setEditor(saved)
                setBaseline(JSON.stringify(saved))
                await reload()
              }
              openAnonymizer(editor.id, 'editor')
            }}
          />
        )}
        {view === 'anonymize' && anonymizeId && (
          <AnonymizerView
            lessonId={anonymizeId}
            onBack={() => {
              if (anonymizeReturn === 'editor') void openEditor(anonymizeId)
              else setView('catalog')
            }}
            onApplied={async (lesson) => {
              await reload()
              setAnonymizedBanner(ANONYMIZED_CONFIRMATION)
              setNotice(`Урок «${lesson.title}» обезличен`)
              if (anonymizeReturn === 'editor') {
                clearLocalEdits()
                setPendingNarration({})
                setEditor(lesson)
                setBaseline(JSON.stringify(lesson))
                setView('editor')
                return
              }
              setView('catalog')
            }}
            onMarkedClean={async (lesson) => {
              await reload()
              setNotice(`Урок «${lesson.title}»: реальных данных нет`)
              if (anonymizeReturn === 'editor') {
                clearLocalEdits()
                setPendingNarration({})
                setEditor(lesson)
                setBaseline(JSON.stringify(lesson))
                setView('editor')
                return
              }
              setView('catalog')
            }}
          />
        )}
        {mergeOpen && (
          <MergeLessonsDialog
            lessons={selectedCatalogItems()}
            onCancel={() => setMergeOpen(false)}
            onMerged={(result) => { void afterMerge(result) }}
          />
        )}
        {splitLesson && (
          <SplitLessonDialog
            lesson={splitLesson}
            published={catalogItem(splitLesson.id)?.published === true}
            initialBoundary={splitBoundary}
            dirty={view === 'editor' && editor?.id === splitLesson.id && dirty}
            onCancel={() => { setSplitLesson(null); setSplitBoundary(undefined) }}
            onSplit={(created) => { void afterSplit(created) }}
          />
        )}
        {pendingDelete && (
          <ConfirmDialog
            title={`Удалить урок «${pendingDelete.title}»?`}
            message="Действие нельзя отменить."
            confirmLabel="Удалить"
            tone="danger"
            onCancel={() => setPendingDelete(null)}
            onConfirm={async () => {
              await studioFetch(`/api/lessons/${pendingDelete.id}`, { method: 'DELETE' })
              setPendingDelete(null)
              await reload()
            }}
          />
        )}
        {anonymizeGuard && (
          <AnonymizeGuardDialog
            kind={anonymizeGuard.kind}
            pendingTitles={pendingAnonymizeIds(
              [anonymizeGuard.id],
              lessonAnonymizationStatus,
            ).map((id) => catalogItem(id)?.title ?? id)}
            hasAudio={Boolean(catalogItem(anonymizeGuard.id)?.hasAudio)}
            screenshotLessons={isScreenshotCatalogItem(anonymizeGuard.id)}
            sensitiveWarning={sensitiveExportWarning([anonymizeGuard.id])}
            onCancel={() => setAnonymizeGuard(null)}
            onProceed={() => proceedAnonymizeGuard(anonymizeGuard)}
            onAnonymize={() => startAnonymizeFromGuard(anonymizeGuard)}
          />
        )}
        {privacyConfirm && (
          <ConfirmDialog
            title="Проверьте скриншоты перед отправкой"
            message={[
              'Проверьте, что на скриншотах нет реальных данных. Студия не распознаёт и не скрывает текст на самих изображениях.',
              sensitiveExportWarning([privacyConfirm.id]),
            ].filter(Boolean).join(' ')}
            confirmLabel={privacyConfirm.kind === 'publish' ? 'Отправить урок' : 'Экспортировать'}
            cancelLabel="Вернуться к редактированию"
            locked
            onCancel={() => { void returnFromPrivacy(privacyConfirm) }}
            onConfirm={() => { void proceedPrivacyAction(privacyConfirm) }}
          />
        )}
        {publishConfirm && (
          <ConfirmDialog
            title="Распознавание ещё идёт"
            message={`Распознавание ещё идёт (${pendingForLesson(transcribe[publishConfirm], catalog.find((item) => item.id === publishConfirm))} шагов); текст этих шагов не попадёт в отправку`}
            confirmLabel="Опубликовать всё равно"
            cancelLabel="Подождать"
            onCancel={() => setPublishConfirm(null)}
            onConfirm={() => void publishLesson(publishConfirm)}
          />
        )}
        {oneDriveOpen && studioInfo && (
          <ConfirmDialog
            title="Папка данных в OneDrive"
            message={`Папка данных лежит в OneDrive (${studioInfo.dataDir}). Синхронизация может замедлять запись и блокировать файлы. Рекомендуем выбрать папку вне OneDrive, например C:\\uitrainer.`}
            confirmLabel="Выбрать другую папку"
            cancelLabel="Позже"
            extraLabel="Больше не показывать"
            onCancel={() => setOneDriveOpen(false)}
            onExtra={async () => {
              await studioFetch('/api/studio-info/onedrive-dismiss', { method: 'POST' })
              setOneDriveOpen(false)
            }}
            onConfirm={() => {
              setOneDriveOpen(false)
              setSettingsOpen(true)
            }}
          />
        )}
        {leaveOpen && editor && (
          <ConfirmDialog
            title="Есть несохранённые изменения"
            message="Уйти без сохранения? Правки урока пропадут."
            confirmLabel="Уйти"
            tone="danger"
            onCancel={() => setLeaveOpen(false)}
            onConfirm={() => {
              setLeaveOpen(false)
              setPreviewId(editor.id)
              setView('preview')
            }}
          />
        )}
        {settingsOpen && (
          <SettingsDialog
            desktop={desktop}
            info={studioInfo}
            platform={platform}
            platformError={platformError}
            onRefreshPlatform={reloadPlatform}
            onClose={() => setSettingsOpen(false)}
          />
        )}
        {aboutOpen && (
          <AboutDialog
            info={studioInfo ?? { studioVersion: '0.7.0', studioApiVersion: 1, port: 44731, dataDir: '', platform: { connected: false } }}
            desktop={desktop}
            onClose={() => setAboutOpen(false)}
          />
        )}
      </main>
      </div>
    </div>
  )
}

function uniqueWarningText(warnings: string[]): string {
  const counts = new Map<string, number>()
  for (const item of warnings) counts.set(item, (counts.get(item) ?? 0) + 1)
  return [...counts].map(([text, n]) => (n > 1 ? `Не удалось распознать речь в ${n} шагах: ${text}` : text)).join(' ')
}

function transcribeLabel(state?: StepTranscribeState): string {
  if (!state) return ''
  if (state.status === 'queued') return 'В очереди'
  if (state.status === 'running') return 'Распознаю…'
  if (state.status === 'done') return 'Готово'
  if (state.status === 'skipped') return state.error || 'Без речи'
  return state.error ? `Ошибка: ${state.error}` : 'Ошибка'
}

function TranscribeSummary({ lessonId, states }: { lessonId: string; states: Record<string, StepTranscribeState> }) {
  const items = Object.values(states)
  if (items.length === 0) return null
  const done = items.filter((item) => item.status === 'done' || item.status === 'skipped').length
  const pending = items.filter((item) => item.status === 'queued' || item.status === 'running').length
  const errors = uniqueWarningText(items.filter((item) => item.status === 'error' && item.error).map((item) => item.error ?? ''))
  return (
    <div>
      <p className="meta">Распознано {done} из {items.length}{pending ? `, в очереди ${pending}` : ''}</p>
      {errors && <p className="error" role="alert">{errors}</p>}
      <ol className="live-steps">
        {Object.entries(states).map(([stepId, state]) => (
          <li key={`${lessonId}-${stepId}`}>{stepId}: {transcribeLabel(state)}</li>
        ))}
      </ol>
    </div>
  )
}

function Catalog({ items, recoveries, recoveryBusy, onRestore, onDiscard, selected, whisper, browsers, onWhisper, onError, onBrowsers, onSelect, onNew, onOpen, onEdit, onAnonymize, onSplit, onMerge, mergeBlockedReason, onDelete, onPackage, platformConnected, publishing, onPublish, transcribe }: {
  items: CatalogItem[]
  recoveries: InterruptedCapture[]
  recoveryBusy: string | null
  onRestore: (item: InterruptedCapture) => void
  onDiscard: (item: InterruptedCapture) => void
  selected: string[]
  whisper: Whisper | null
  browsers: BrowsersPayload | null
  onWhisper: (value: Whisper) => void
  onError: (message: string) => void
  onBrowsers: (value: BrowsersPayload) => void
  onSelect: (ids: string[]) => void
  onNew: () => void
  onOpen: (id: string) => void
  onEdit: (id: string) => void
  onAnonymize: (id: string) => void
  onSplit: (id: string) => void
  onMerge: () => void
  mergeBlockedReason: string | null
  onDelete: (item: CatalogItem) => void
  onPackage: (id: string) => void
  platformConnected: boolean
  publishing: string | null
  onPublish: (id: string) => void
  transcribe: Record<string, Record<string, StepTranscribeState>>
}) {
  const systemBrowser = browsers?.options.find((item) => (item.id === 'chrome' || item.id === 'yandex' || item.id === 'chromium-gost') && item.available)
  const noBrowser = browsers != null && !browsers.chromium.installed && !systemBrowser
  return (
    <section>
      {recoveries.map((item) => (
        <article key={item.id} className="recovery" data-testid="recovery-banner" role="status">
          <p>
            Найдена незавершённая запись урока «{item.title}» ({ruCount(item.screens, 'экран', 'экрана', 'экранов')}, {ruCount(item.steps, 'шаг', 'шага', 'шагов')})
          </p>
          <div className="row">
            <button type="button" className="primary" disabled={recoveryBusy !== null} onClick={() => onRestore(item)}>Восстановить урок</button>
            <button type="button" className="tertiary danger-text" disabled={recoveryBusy !== null} onClick={() => onDiscard(item)}>Удалить черновик</button>
          </div>
        </article>
      ))}
      <div className="toolbar">
        <h1>Уроки</h1>
        <button type="button" className="primary" onClick={onNew}>Новый урок</button>
        <button
          type="button"
          className="tertiary"
          data-testid="merge-lessons"
          disabled={mergeBlockedReason !== null}
          title={mergeBlockedReason ?? undefined}
          aria-describedby={mergeBlockedReason ? 'merge-lessons-hint' : undefined}
          onClick={onMerge}
        >
          Склеить…
        </button>
      </div>
      {whisper?.ready && <p className="installed">Распознавание речи установлено</p>}
      {whisper && !whisper.ready && (
        <div className="whisper">
          <p>{whisper.hint}</p>
          <SpeechInstallButton whisper={whisper} onWhisper={onWhisper} onError={onError} />
        </div>
      )}
      {noBrowser && (
        <div className="whisper">
          <p>Не найден ни Chromium, ни поддерживаемый системный браузер.</p>
          <ChromiumInstall browsers={browsers} onBrowsers={onBrowsers} />
        </div>
      )}
      {!noBrowser && browsers && !browsers.chromium.installed && systemBrowser && (
        <p className="muted">Используется браузер: {systemBrowser.label}</p>
      )}
      {mergeBlockedReason && (
        <p className="hint" id="merge-lessons-hint" data-testid="merge-lessons-hint">{mergeBlockedReason}</p>
      )}
      {items.length === 0 && <p className="muted">Записей пока нет. Создайте первый урок.</p>}
      <div className="cards">
        {items.map((item) => (
          <article key={item.id} className="card">
            <label className="row">
              <input
                type="checkbox"
                data-testid={`select-lesson-${item.id}`}
                checked={selected.includes(item.id)}
                onChange={(event) => onSelect(event.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id))}
              />
              Выбрать
            </label>
            <h2>{item.title}</h2>
            <p>{item.description}</p>
            <p className="meta">{item.screens} экр. · {item.steps} шаг.{item.sourceKind === 'screenshots' ? ' · скриншоты' : ''}{transcribeBadge(item, transcribe)}</p>
            <p>
              <span
                className={`anon-badge ${anonymizationBadgeTone(item.anonymizationStatus)}`}
                data-testid={`anonymize-status-${item.id}`}
              >
                {anonymizationBadgeLabel(item.anonymizationStatus)}
              </span>
            </p>
            <div className="row">
              <button type="button" className="tertiary" onClick={() => onOpen(item.id)}>Открыть</button>
              <button type="button" className="tertiary" data-testid={`anonymize-${item.id}`} onClick={() => onAnonymize(item.id)}>
                {anonymizeActionLabel(item.anonymizationStatus)}
              </button>
              <button type="button" className="tertiary" onClick={() => onPackage(item.id)}>Пакет</button>
              {platformConnected && (
                <button type="button" className="primary" data-testid={`publish-${item.id}`} disabled={publishing !== null} onClick={() => onPublish(item.id)}>
                  {publishing === item.id ? 'Отправляю…' : 'Опубликовать на сервер'}
                </button>
              )}
              <button type="button" className="tertiary" onClick={() => onEdit(item.id)}>Править</button>
              <button type="button" className="tertiary" data-testid={`split-${item.id}`} onClick={() => onSplit(item.id)}>Разрезать…</button>
              <button type="button" className="tertiary danger-text" onClick={() => onDelete(item)}>Удалить</button>
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}

function transcribeBadge(item: CatalogItem, transcribe: Record<string, Record<string, StepTranscribeState>>): string {
  const states = Object.values(transcribe[item.id] ?? {})
  const pending = pendingForLesson(transcribe[item.id], item)
  if (pending === 0) return ''
  const done = states.filter((state) => state.status === 'done' || state.status === 'skipped').length
  const total = states.length || item.steps
  return ` · Распознаю речь: ${done} из ${total}`
}

function NewLesson({ whisper, courseTitle, initial, muteMic, onMuteMic, onCancel, onError, onWhisper, onStarted }: {
  whisper: Whisper | null
  courseTitle: string | null
  initial: { lessonName: string; url: string; mode: CaptureMode }
  muteMic: boolean
  onMuteMic: (value: boolean) => void
  onCancel: () => void
  onError: (message: string) => void
  onWhisper: (value: Whisper) => void
  onStarted: (draft: { lessonName: string; url: string; mode: CaptureMode; waitForStart: boolean }) => void
}) {
  const [url, setUrl] = useState(initial.url)
  const [lessonName, setLessonName] = useState(initial.lessonName)
  const [mode, setMode] = useState<CaptureMode>(initial.mode)
  const [browsers, setBrowsers] = useState<BrowserOption[]>([])
  const [chromium, setChromium] = useState<ChromiumStatus | null>(null)
  const [browser, setBrowser] = useState<BrowserChoice>('chromium')
  const [customPath, setCustomPath] = useState('')
  const [matchThreshold, setMatchThreshold] = useState('85')
  const [browserHint, setBrowserHint] = useState(GOST_HINT)
  const [mics, setMics] = useState<MediaDeviceInfo[]>([])
  const [micId, setMicId] = useState('')
  const [micGranted, setMicGranted] = useState(false)
  const [testingMic, setTestingMic] = useState(false)
  const [level, setLevel] = useState(0)
  const [busy, setBusy] = useState(false)
  const [startError, setStartError] = useState('')
  const desktop = window.uitrainerDesktop
  const [fieldHints, setFieldHints] = useState<{ lessonName: boolean; customBrowser: boolean }>({ lessonName: false, customBrowser: false })
  const lessonNameRef = useRef<HTMLInputElement | null>(null)
  const startErrorRef = useRef<HTMLParagraphElement | null>(null)

  async function refreshMics(prefer?: string) {
    const devices = await navigator.mediaDevices.enumerateDevices()
    const audio = devices.filter((device) => device.kind === 'audioinput')
    setMics(audio)
    const saved = prefer ?? localStorage.getItem(MIC_KEY) ?? ''
    const next = audio.find((device) => device.deviceId === saved)?.deviceId ?? audio[0]?.deviceId ?? ''
    setMicId(next)
    if (next) localStorage.setItem(MIC_KEY, next)
    return audio
  }

  useEffect(() => {
    void refreshMics().then((audio) => {
      const remembered = localStorage.getItem(MIC_READY) === '1'
      if (remembered && audio.some((device) => device.label)) setMicGranted(true)
    }).catch(() => undefined)
    const onChange = () => { void refreshMics().catch(() => undefined) }
    navigator.mediaDevices?.addEventListener('devicechange', onChange)
    void fetch('/api/browsers').then(async (response) => {
      const payload = await response.json() as BrowsersPayload
      setBrowsers(payload.options)
      setChromium(payload.chromium)
      if (payload.hint) setBrowserHint(payload.hint)
    }).catch(() => undefined)
    void fetch('/api/settings').then(async (response) => {
      const settings = await response.json() as {
        browser: BrowserChoice
        executablePath: string
        autoRenderMatchThreshold?: number
        persistentProfile?: boolean
      }
      setBrowser(settings.browser)
      setCustomPath(settings.executablePath)
      if (typeof settings.autoRenderMatchThreshold === 'number') {
        setMatchThreshold(String(settings.autoRenderMatchThreshold))
      }
    }).catch(() => undefined)
    return () => navigator.mediaDevices?.removeEventListener('devicechange', onChange)
  }, [])

  useEffect(() => {
    if (!shouldActivateMic({ muted: muteMic, recording: false, testing: testingMic }) || !micId) return
    let cancelled = false
    let frame = 0
    let context: AudioContext | null = null
    let stream: MediaStream | null = null
    void navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: micId } } }).then(async (next) => {
      if (cancelled) {
        next.getTracks().forEach((track) => track.stop())
        return
      }
      stream = next
      context = new AudioContext()
      await context.resume()
      if (cancelled) {
        next.getTracks().forEach((track) => track.stop())
        await context.close()
        return
      }
      const analyser = context.createAnalyser()
      context.createMediaStreamSource(next).connect(analyser)
      const data = new Uint8Array(analyser.fftSize)
      const tick = () => {
        analyser.getByteTimeDomainData(data)
        let sum = 0
        for (const value of data) sum += Math.abs(value - 128)
        setLevel(Math.min(100, sum / data.length))
        frame = requestAnimationFrame(tick)
      }
      tick()
    }).catch(() => onError('Не удалось открыть выбранный микрофон. Выберите другой или нажмите «Проверить микрофон» ещё раз.'))
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      stream?.getTracks().forEach((track) => track.stop())
      void context?.close()
      setLevel(0)
    }
  }, [testingMic, micId, muteMic, onError])

  async function startMicTest() {
    onError('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: micId ? { deviceId: { exact: micId } } : true })
      stream.getTracks().forEach((track) => track.stop())
      const audio = await refreshMics()
      localStorage.setItem(MIC_READY, '1')
      setMicGranted(true)
      setTestingMic(true)
      if (!audio.some((device) => device.label)) onError('Браузер не сообщил названия микрофонов. Разрешите доступ и повторите проверку.')
    } catch {
      setTestingMic(false)
      onError('Нет доступа к микрофону. Разрешите его в браузере и нажмите «Проверить микрофон» ещё раз.')
    }
  }

  function stopMicTest() {
    setTestingMic(false)
    setLevel(0)
  }

  const missing = newLessonMissingFields(lessonName, browser, customPath)

  function focusMissingFields() {
    const hints = newLessonFieldHints(missing)
    setFieldHints(hints)
    if (hints.lessonName) {
      lessonNameRef.current?.focus()
      lessonNameRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }

  return (
    <section>
      <h1>Новый урок</h1>
      {courseTitle && <p className="meta">Курс: {courseTitle}</p>}
      <form className="form lesson-form" onSubmit={async (event) => {
        event.preventDefault()
        if (missing.length > 0) {
          focusMissingFields()
          return
        }
        setBusy(true)
        setStartError('')
        setFieldHints({ lessonName: false, customBrowser: false })
        onError('')
        try {
          stopMicTest()
          const normalized = shouldValidateStartUrl('launch') ? normalizeStudioStartUrl(url) : { url: 'about:blank' }
          if ('error' in normalized) {
            setStartError(normalized.error)
            requestAnimationFrame(() => startErrorRef.current?.scrollIntoView({ block: 'nearest' }))
            return
          }
          if (normalized.url !== 'about:blank') setUrl(normalized.url)
          const threshold = Number(matchThreshold)
          if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) {
            setStartError('Порог сходства для режима «Авто» должен быть от 0 до 100')
            requestAnimationFrame(() => startErrorRef.current?.scrollIntoView({ block: 'nearest' }))
            return
          }
          if (browser === 'custom') {
            const saved = await studioFetch('/api/settings', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ browser: 'custom', executablePath: customPath }),
            })
            if (!saved.ok) {
              const payload = await saved.json() as { error?: string }
              setStartError(payload.error ?? 'Не удалось сохранить путь к браузеру')
              requestAnimationFrame(() => startErrorRef.current?.scrollIntoView({ block: 'nearest' }))
              return
            }
          }
          const response = await studioFetch('/api/record/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: normalized.url,
              lessonName,
              mode,
              autoRenderMatchThreshold: Math.round(threshold),
              browser,
              waitForStart: true,
              persistentProfile: true,
            }),
          })
          let payload: { error?: string } = {}
          try {
            payload = await response.json() as { error?: string }
          } catch {
            setStartError('Студия не отвечает. Перезапустите её.')
            requestAnimationFrame(() => startErrorRef.current?.scrollIntoView({ block: 'nearest' }))
            return
          }
          if (!response.ok) {
            setStartError(payload.error ?? 'Не удалось начать запись')
            requestAnimationFrame(() => startErrorRef.current?.scrollIntoView({ block: 'nearest' }))
            return
          }
          if (micId) localStorage.setItem(MIC_KEY, micId)
          onStarted({ lessonName, url: normalized.url === 'about:blank' ? '' : normalized.url, mode, waitForStart: true })
        } catch {
          setStartError('Студия не отвечает. Перезапустите её.')
          requestAnimationFrame(() => startErrorRef.current?.scrollIntoView({ block: 'nearest' }))
        } finally {
          setBusy(false)
        }
      }}>
        <label className={fieldHints.lessonName ? 'field-invalid' : undefined}>Название урока
          <input
            ref={lessonNameRef}
            name="lessonName"
            value={lessonName}
            aria-invalid={fieldHints.lessonName || undefined}
            aria-describedby={fieldHints.lessonName ? 'lesson-name-required' : undefined}
            onChange={(event) => {
              setLessonName(event.target.value)
              if (event.target.value.trim()) setFieldHints((current) => ({ ...current, lessonName: false }))
            }}
            placeholder="Например: Поиск документа"
          />
        </label>
        {fieldHints.lessonName && (
          <p className="validation-error wide" id="lesson-name-required" role="alert">
            Укажите название урока — без него кнопка «Открыть браузер» не запустит запись.
          </p>
        )}
        {shouldValidateStartUrl('launch') && (
          <>
            <label>Стартовая страница
              <input
                name="url"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                onBlur={() => {
                  if (!url.trim()) return
                  const normalized = normalizeStartUrl(url)
                  if ('url' in normalized) setUrl(normalized.url)
                }}
                placeholder="Можно не заполнять"
              />
            </label>
            <p className="hint">Адрес можно не указывать: сначала откроется браузер, войти на портал можно уже в нём. Если сайт открывается по http://, укажите это явно.</p>
          </>
        )}
        <label>Режим захвата
          <select name="mode" value={mode} onChange={(event) => setMode(event.target.value as CaptureMode)}>
            <option value="auto">Авто</option>
            <option value="dom">Разметка DOM</option>
            <option value="screenshot">Только скриншоты</option>
          </select>
        </label>
        {mode === 'auto' && (
          <label>Порог сходства для «Авто», %
            <input
              type="number"
              name="matchThreshold"
              min={0}
              max={100}
              value={matchThreshold}
              onChange={(event) => setMatchThreshold(event.target.value)}
            />
          </label>
        )}
        {mode === 'auto' && (
          <p className="hint wide">Среднее сходство повторов по экранам ниже порога — урок соберётся со скриншотами. По умолчанию 85.</p>
        )}
        <div className="field wide">
          <span>Какой браузер открыть</span>
          <div className="browser-pick" role="radiogroup" aria-label="Какой браузер открыть">
            {browsers.map((item) => (
              <label
                key={item.id}
                className={`browser-card${browser === item.id ? ' selected' : ''}${item.available ? '' : ' unavailable'}`}
              >
                <input
                  type="radio"
                  name="browser"
                  value={item.id}
                  checked={browser === item.id}
                  disabled={!item.available}
                  onChange={() => {
                    setBrowser(item.id)
                    void studioFetch('/api/settings', {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        browser: item.id,
                        executablePath: item.id === 'custom' ? customPath : '',
                        persistentProfile: true,
                      }),
                    }).catch(() => undefined)
                  }}
                />
                <span>
                  <strong>{item.label}{item.available ? '' : ' — не установлен'}</strong>
                  {item.gostSuitable && <span className="hint">Подходит для российских порталов с ГОСТ и электронной подписью</span>}
                  {item.id === 'chromium' && <span className="hint">Обычные сайты без ГОСТ</span>}
                </span>
              </label>
            ))}
          </div>
        </div>
        {browser === 'custom' && (
          <div className="field wide">
            <span>Файл браузера</span>
            {desktop?.pickBrowserExe ? (
              <div className="browser-file-row">
                <button
                  type="button"
                  className="tertiary"
                  onClick={() => {
                    void desktop.pickBrowserExe?.().then((picked) => {
                      if (!picked) return
                      setCustomPath(picked)
                      void studioFetch('/api/settings', {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ browser: 'custom', executablePath: picked, persistentProfile: true }),
                      }).catch(() => undefined)
                    }).catch(() => setStartError('Не удалось выбрать файл браузера'))
                  }}
                >
                  Выбрать файл…
                </button>
                <span className="hint">{customPath ? customPath.split(/[/\\]/).at(-1) : 'Файл ещё не выбран'}</span>
              </div>
            ) : (
              <label className="wide">Путь к браузеру
                <input name="executablePath" value={customPath} onChange={(event) => setCustomPath(event.target.value)} placeholder="Выберите browser.exe или chrome.exe" />
              </label>
            )}
          </div>
        )}
        <p className="hint wide">{browserHint}</p>
        <div className="wide">
          {chromium && (
            <ChromiumInstall
              browsers={{ options: browsers, hint: browserHint, chromium }}
              onBrowsers={(payload) => {
                setBrowsers(payload.options)
                setChromium(payload.chromium)
              }}
            />
          )}
        </div>
        <label className="check wide">
          <input
            type="checkbox"
            name="muteMic"
            checked={muteMic}
            onChange={(event) => {
              onMuteMic(event.target.checked)
              if (event.target.checked) stopMicTest()
            }}
          />
          Без звука
        </label>
        <label className="wide">Микрофон
          <select name="mic" value={micId} onChange={(event) => {
            setMicId(event.target.value)
            localStorage.setItem(MIC_KEY, event.target.value)
          }}>
            {mics.length === 0 && <option value="">Микрофон не найден</option>}
            {mics.map((mic) => <option key={mic.deviceId} value={mic.deviceId}>{mic.label || 'Микрофон без названия'}</option>)}
          </select>
        </label>
        <div className="wide">
          <button
            type="button"
            className="tertiary"
            disabled={muteMic}
            onClick={() => { if (testingMic) stopMicTest(); else void startMicTest() }}
          >
            {testingMic ? 'Остановить проверку' : 'Проверить микрофон'}
          </button>
          {testingMic && (
            <>
              <div
                className="level"
                role="meter"
                aria-label="Уровень сигнала"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(level)}
                data-level={level}
              >
                <span style={{ width: `${Math.min(100, level)}%` }} />
              </div>
              <p className="hint">Говорите — полоска должна двигаться. Проверка сама выключит микрофон, когда вы её остановите или уйдёте с экрана.</p>
            </>
          )}
          {!testingMic && <p className="hint">Микрофон включается только во время проверки или записи. На этом экране он не остаётся открытым.</p>}
          {micGranted && muteMic && <p className="hint">Запись пойдёт без голоса.</p>}
        </div>
        {whisper?.ready && <p className="installed wide">Распознавание речи установлено</p>}
        {whisper && !whisper.ready && (
          <div className="whisper wide">
            <p>{whisper.hint}</p>
            <SpeechInstallButton whisper={whisper} onWhisper={onWhisper} onError={onError} />
          </div>
        )}
        {whisper?.error && <p className="error wide" role="alert">{whisper.error}</p>}
        <div className="action-bar lesson-action-bar">
          <div className="lesson-action-primary">
            <button
              type="submit"
              className="primary"
              disabled={busy}
              onClick={(event) => {
                if (missing.length > 0) {
                  event.preventDefault()
                  focusMissingFields()
                }
              }}
            >
              {busy ? 'Открываю браузер…' : 'Открыть браузер'}
            </button>
            <button type="button" className="tertiary" onClick={onCancel}>Отмена</button>
          </div>
          {busy && <p className="hint">Первый запуск браузера может занять до минуты</p>}
          {startError && <p className="error" role="alert" ref={startErrorRef}>{startError}</p>}
        </div>
      </form>
    </section>
  )
}

function Recording({ bannerHost, waitForStart, muteMic, onError, onStopped, onResetFailed, onRestart }: {
  bannerHost: HTMLElement | null
  waitForStart: boolean
  muteMic: boolean
  onError: (message: string) => void
  onResetFailed: () => void
  onRestart: () => void
  onStopped: (
    id: string,
    marks: StepMark[],
    blob: Blob | null,
    progress: (message: string) => void,
    steps: Array<{ id: string }>,
  ) => Promise<void>
}) {
  const [steps, setSteps] = useState<LiveStep[]>([])
  const [paused, setPaused] = useState(false)
  const [phase, setPhase] = useState<'waiting' | 'recording'>(waitForStart ? 'waiting' : 'recording')
  const [beginning, setBeginning] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [status, setStatus] = useState('')
  const [seconds, setSeconds] = useState(0)
  const [level, setLevel] = useState(0)
  const [micOn, setMicOn] = useState(false)
  const [undoing, setUndoing] = useState(false)
  const [stopped, setStopped] = useState(false)
  const [tabs, setTabs] = useState<RecordingTab[]>([])
  const [tabId, setTabId] = useState('')
  const [tabsBusy, setTabsBusy] = useState(false)
  const marks = useRef<StepMark[]>([])
  const onResetFailedRef = useRef(onResetFailed)
  useEffect(() => {
    onResetFailedRef.current = onResetFailed
  }, [onResetFailed])
  const accumulatedMs = useRef(0)
  const runningSince = useRef<number | null>(waitForStart ? null : performance.now())
  const audioOrigin = useRef(performance.now())
  const audioArmed = useRef(!waitForStart)
  const recorder = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const streamRef = useRef<MediaStream | null>(null)
  const contextRef = useRef<AudioContext | null>(null)
  const frameRef = useRef(0)
  const timerRef = useRef(0)
  const busy = stopping || resetting || beginning

  function closeAudio(context: AudioContext | null) {
    if (context && context.state !== 'closed') void context.close()
  }

  function releaseMic() {
    cancelAnimationFrame(frameRef.current)
    frameRef.current = 0
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (contextRef.current) {
      closeAudio(contextRef.current)
      contextRef.current = null
    }
    if (recorder.current && recorder.current.state !== 'inactive') recorder.current.stop()
    recorder.current = null
    setMicOn(false)
    setLevel(0)
  }

  function startRecorderIfReady() {
    const stream = streamRef.current
    if (!audioArmed.current || !stream || recorder.current) return
    const delay = (performance.now() - audioOrigin.current) / 1000
    audioOrigin.current = performance.now()
    marks.current = marks.current.map((mark) => ({ t: Math.max(0, mark.t - delay) }))
    const media = new MediaRecorder(stream)
    chunks.current = []
    media.ondataavailable = (event) => { if (event.data.size) chunks.current.push(event.data) }
    media.start(1000)
    recorder.current = media
  }

  function armAudio() {
    if (!audioArmed.current) {
      audioArmed.current = true
      const now = performance.now()
      const shift = (now - audioOrigin.current) / 1000
      audioOrigin.current = now
      marks.current = marks.current.map((mark) => ({ t: Math.max(0, mark.t - shift) }))
    }
    startRecorderIfReady()
  }

  function syncClock() {
    setSeconds(Math.floor(recordingElapsedMs(performance.now(), accumulatedMs.current, runningSince.current) / 1000))
  }

  function freezeTimer() {
    if (runningSince.current != null) {
      accumulatedMs.current = recordingElapsedMs(performance.now(), accumulatedMs.current, runningSince.current)
      runningSince.current = null
    }
    window.clearInterval(timerRef.current)
    timerRef.current = 0
    syncClock()
    setLevel(0)
  }

  useEffect(() => {
    timerRef.current = window.setInterval(syncClock, 500)
    const source = new EventSource('/api/record/events')
    source.onmessage = (event) => {
      const payload = JSON.parse(event.data) as { type: string; step?: LiveStep; steps?: LiveStep[]; state?: string; paused?: boolean }
      if (payload.type === 'idle') {
        onError('Браузер закрыт до начала записи')
        onResetFailedRef.current()
        return
      }
      if (payload.type === 'extension-stop') {
        void stopRecording()
        return
      }
      if (payload.type === 'waiting' || payload.state === 'waiting') setPhase('waiting')
      if (payload.type === 'recording') {
        setPhase('recording')
        armAudio()
        if (runningSince.current == null) runningSince.current = performance.now()
      }
      if ((payload.type === 'ready' || payload.type === 'reset') && payload.state === 'recording') setPhase('recording')
      if ((payload.type === 'ready' || payload.type === 'reset') && typeof payload.paused === 'boolean') {
        setPaused(payload.paused)
      }
      if ((payload.type === 'ready' || payload.type === 'reset') && payload.steps) {
        setSteps(payload.steps)
        marks.current = payload.steps.map(() => ({ t: Math.max(0, (performance.now() - audioOrigin.current) / 1000) }))
      }
      if (payload.type === 'step' && payload.step) {
        marks.current.push({ t: Math.max(0, (performance.now() - audioOrigin.current) / 1000) })
        setSteps((current) => [...current, payload.step!])
      }
      if (payload.type === 'undo') {
        setSteps(payload.steps ?? [])
        marks.current = marks.current.slice(0, -1)
      }
      if (payload.type === 'paused') setPaused(true)
      if (payload.type === 'resumed') setPaused(false)
    }
    return () => {
      window.clearInterval(timerRef.current)
      source.close()
      releaseMic()
    }
  }, [onError])

  useEffect(() => {
    if (!shouldActivateMic({ muted: muteMic, recording: phase === 'recording' && !stopped, testing: false })) {
      releaseMic()
      return
    }
    let cancelled = false
    let lastLevelAt = 0
    const micId = localStorage.getItem(MIC_KEY) ?? ''
    void navigator.mediaDevices.getUserMedia({ audio: micId ? { deviceId: { exact: micId } } : true }).then(async (stream) => {
      if (cancelled) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      streamRef.current = stream
      setMicOn(true)
      const context = new AudioContext()
      contextRef.current = context
      await context.resume()
      if (cancelled) {
        stream.getTracks().forEach((track) => track.stop())
        if (context.state !== 'closed') await context.close()
        return
      }
      const node = context.createMediaStreamSource(stream)
      const analyser = context.createAnalyser()
      node.connect(analyser)
      const data = new Uint8Array(analyser.fftSize)
      const tick = () => {
        analyser.getByteTimeDomainData(data)
        const now = performance.now()
        if (now - lastLevelAt >= 100) {
          lastLevelAt = now
          let sum = 0
          for (const value of data) sum += Math.abs(value - 128)
          setLevel(Math.min(100, sum / data.length))
        }
        frameRef.current = requestAnimationFrame(tick)
      }
      tick()
      startRecorderIfReady()
    }).catch(() => {
      if (!cancelled) onError('Микрофон недоступен. Запись шагов продолжится без голоса.')
    })
    return () => {
      cancelled = true
      releaseMic()
    }
  }, [muteMic, onError, phase, stopped])

  async function refreshTabs() {
    try {
      const response = await fetch('/api/record/tabs')
      if (!response.ok) return
      const payload = await response.json() as { tabs?: RecordingTab[] }
      const next = payload.tabs ?? []
      setTabs(next)
      setTabId((current) => (next.some((tab) => tab.id === current) ? current : next[0]?.id ?? ''))
    } catch {
      /* список вкладок обновится при следующем опросе */
    }
  }

  useEffect(() => {
    if (phase !== 'waiting' || stopped) return
    void refreshTabs()
    const timer = window.setInterval(() => { void refreshTabs() }, 1500)
    return () => window.clearInterval(timer)
  }, [phase, stopped])

  const clock = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`

  async function stopRecording() {
    if (busy) return
    freezeTimer()
    setStopped(true)
    setStopping(true)
    setStatus('Собираю урок…')
    try {
      const blob = await stopRecorder(recorder.current, chunks.current)
      releaseMic()
      const response = await studioFetch('/api/record/stop', { method: 'POST' })
      const payload = await response.json() as { id?: string; steps?: Array<{ id: string }>; error?: string; cancelled?: boolean }
      if (payload.cancelled) {
        onResetFailed()
        return
      }
      if (!response.ok || !payload.id) {
        onError(payload.error ?? 'Не удалось остановить запись')
        setStopping(false)
        setStopped(false)
        setStatus('')
        if (!paused) {
          runningSince.current = performance.now()
          timerRef.current = window.setInterval(syncClock, 500)
        }
        return
      }
      await onStopped(
        payload.id,
        marks.current.slice(0, payload.steps?.length ?? marks.current.length),
        blob,
        setStatus,
        payload.steps ?? [],
      )
    } catch {
      onError('Не удалось остановить запись')
      setStopping(false)
      setStopped(false)
      setStatus('')
      if (!paused) {
        runningSince.current = performance.now()
        timerRef.current = window.setInterval(syncClock, 500)
      }
    }
  }

  async function resetRecording() {
    if (busy) return
    setConfirmReset(false)
    setResetting(true)
    try {
      const blobWait = stopRecorder(recorder.current, chunks.current)
      await blobWait.catch(() => undefined)
      releaseMic()
      const response = await studioFetch('/api/record/reset', { method: 'POST' })
      const payload = await response.json() as { error?: string }
      if (!response.ok) {
        onError(payload.error ?? 'Не удалось начать запись сначала')
        onResetFailed()
        return
      }
      onRestart()
    } catch {
      onError('Не удалось начать запись сначала')
      onResetFailed()
    }
  }

  async function undoLast() {
    if (busy || undoing || steps.length === 0) return
    setUndoing(true)
    try {
      const response = await studioFetch('/api/record/undo', { method: 'POST' })
      if (!response.ok) {
        const payload = await response.json() as { error?: string }
        onError(payload.error ?? 'Не удалось отменить шаг')
      }
    } finally {
      setUndoing(false)
    }
  }

  const stopLabel = stopping ? (status || 'Собираю урок…') : 'Стоп'

  async function begin() {
    if (busy) return
    setBeginning(true)
    try {
      const response = await studioFetch('/api/record/begin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tabId }),
      })
      const payload = await response.json() as { error?: string }
      if (!response.ok) {
        onError(payload.error ?? 'Не удалось начать запись')
        return
      }
      armAudio()
      setPhase('recording')
      if (runningSince.current == null) runningSince.current = performance.now()
    } catch {
      onError('Не удалось начать запись')
    } finally {
      setBeginning(false)
    }
  }

  const stopButton = (
    <button type="button" className={phase === 'waiting' ? 'tertiary' : 'danger'} disabled={busy} onClick={() => void stopRecording()}>
      {busy && stopping ? stopLabel : phase === 'waiting' ? 'Закрыть браузер' : 'Стоп'}
    </button>
  )

  const beginButton = (
    <button type="button" className="primary" disabled={busy || !tabId} onClick={() => void begin()}>
      {beginning ? 'Начинаю…' : 'Начать запись'}
    </button>
  )

  return (
    <section>
      <div className="row">
        <h1>{stopped ? 'Запись остановлена' : 'Запись'}</h1>
        <p className={stopped ? 'timer stopped' : 'timer'}>{clock}</p>
        {!stopped && <p className={micOn ? 'mic on' : 'mic'}><i />{micOn ? 'Микрофон' : 'Без микрофона'}</p>}
        {!stopped && <div className="level" aria-hidden="true"><span style={{ width: `${level}%` }} /></div>}
      </div>
      {stopped && <p>{status || 'Собираю урок…'}</p>}
      {!stopped && phase === 'waiting' && (
        <>
          <p>Сначала войдите на портал в открывшемся браузере. Затем выберите вкладку и начните запись.</p>
          <div className="tab-pick" role="listbox" aria-label="Открытые вкладки">
            <div className="row">
              <strong>Выбрать вкладку и начать запись</strong>
              <button
                type="button"
                className="tertiary"
                disabled={tabsBusy}
                onClick={() => {
                  setTabsBusy(true)
                  void refreshTabs().finally(() => setTabsBusy(false))
                }}
              >
                {tabsBusy ? 'Обновляю…' : 'Обновить список'}
              </button>
            </div>
            {tabs.length === 0 && <p className="hint">Открытых вкладок пока нет. Подождите или обновите список.</p>}
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="option"
                aria-selected={tab.id === tabId}
                className={`tab-card${tab.id === tabId ? ' selected' : ''}`}
                onClick={() => setTabId(tab.id)}
              >
                <strong>{tab.title || 'Вкладка без названия'}</strong>
                <span>{tab.url === 'about:blank' ? 'Пустая вкладка' : tab.url}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {!stopped && phase === 'recording' && <p>Сайт открыт в отдельном окне. Комментируйте действия вслух. После последнего шага подождите секунду.</p>}
      <ol className="live-steps">
        {steps.length === 0 && phase === 'waiting' && <li>Запись ещё не начата.</li>}
        {steps.length === 0 && phase === 'recording' && <li>Шагов пока нет — действуйте в окне сайта.</li>}
        {steps.map((step, index) => (
          <li key={`${step.id}-${index}`}>{index + 1}. {step.kind === 'fill' ? `Ввод «${step.value}»` : 'Нажатие'} — {step.label}</li>
        ))}
      </ol>
      {bannerHost && !stopped && createPortal(stopButton, bannerHost)}
      {!stopped && <div className="row">
        {phase === 'waiting' && beginButton}
        {phase === 'recording' && <button type="button" className="tertiary" disabled={busy} onClick={async () => {
          await studioFetch(paused ? '/api/record/resume' : '/api/record/pause', { method: 'POST' })
          if (paused) {
            runningSince.current = performance.now()
            recorder.current?.resume()
          } else {
            accumulatedMs.current = recordingElapsedMs(performance.now(), accumulatedMs.current, runningSince.current)
            runningSince.current = null
            recorder.current?.pause()
          }
        }}>{paused ? 'Продолжить' : 'Пауза'}</button>}
        <button type="button" className="tertiary" disabled={busy} onClick={() => setConfirmReset(true)}>Сбросить урок</button>
        <div>
          <button
            type="button"
            className="tertiary"
            title="Отменяется только запись шага. Страница в браузере не откатывается: если шаг открыл другой экран, студия снимет текущий экран заново — при желании вернитесь в браузере назад."
            disabled={busy || undoing || !steps.length}
            onClick={() => void undoLast()}
          >
            Отменить последний шаг
          </button>
          <p className="hint">Отменяется только запись шага. Страница в браузере не откатывается: если шаг открыл другой экран, студия снимет текущий экран заново — при желании вернитесь в браузере назад.</p>
        </div>
        {!bannerHost && stopButton}
      </div>}
      {confirmReset && (
        <ConfirmDialog
          title="Сбросить урок?"
          message="Начать запись сначала? Все шаги и звук будут удалены. Изменения на самом сайте (созданные записи, вход) не откатываются."
          confirmLabel="Сбросить"
          tone="danger"
          onConfirm={() => void resetRecording()}
          onCancel={() => setConfirmReset(false)}
        />
      )}
    </section>
  )
}

function stopRecorder(media: MediaRecorder | null, chunks: Blob[]): Promise<Blob | null> {
  if (!media || media.state === 'inactive') return Promise.resolve(chunks.length ? new Blob(chunks, { type: media?.mimeType || 'audio/webm' }) : null)
  return new Promise((resolve) => {
    media.onstop = () => resolve(new Blob(chunks, { type: media.mimeType || 'audio/webm' }))
    media.stop()
  })
}


type StudioInfo = {
  studioVersion: string
  studioApiVersion: number
  port: number
  dataDir: string
  logsDir?: string
  leftoverCacheMb?: number
  leftoverCachePath?: string
  leftoverCachePaths?: string[]
  insideOneDrive?: boolean
  oneDriveWarningDismissed?: boolean
  platform: { connected: false } | { connected: true; server: string; platformVersion: string | null; apiVersion: number | null; compatible: boolean }
}

type PlatformCheckResult =
  | { ok: true; platform: PlatformState }
  | { ok: false; error: string }

function SettingsDialog({ desktop, info, platform, platformError, onRefreshPlatform, onClose }: {
  desktop?: Window['uitrainerDesktop']
  info: StudioInfo | null
  platform: PlatformState
  platformError: string | null
  onRefreshPlatform: () => Promise<PlatformCheckResult>
  onClose: () => void
}) {
  const [dataDir, setDataDir] = useState(info?.dataDir ?? '')
  const [port, setPort] = useState(String(info?.port ?? 44731))
  const [error, setError] = useState<string | null>(null)
  const [pendingMigrate, setPendingMigrate] = useState(false)
  const [checkingPlatform, setCheckingPlatform] = useState(false)
  const [checkFeedback, setCheckFeedback] = useState<{ kind: 'ok' | 'info' | 'error'; text: string } | null>(null)

  async function handleCheckPlatform() {
    setCheckingPlatform(true)
    setCheckFeedback(null)
    try {
      const result = await onRefreshPlatform()
      if (!result.ok) {
        setCheckFeedback({ kind: 'error', text: result.error })
      } else if (result.platform.connected) {
        setCheckFeedback({ kind: 'ok', text: `Подключено к ${result.platform.server}` })
      } else {
        setCheckFeedback({
          kind: platformError ? 'error' : 'info',
          text: platformError ? `Платформа не подключена: ${platformError}` : 'Платформа не подключена',
        })
      }
    } finally {
      setCheckingPlatform(false)
    }
  }

  async function apply(migrate: 'move' | 'switch' | null) {
    if (!desktop) return
    const nextPort = Number(port)
    if (!Number.isInteger(nextPort) || nextPort < 1024 || nextPort > 65535) {
      setError('Порт должен быть от 1024 до 65535')
      return
    }
    const result = await desktop.saveSettings({ dataDir, port: nextPort, migrate })
    if ('error' in result) {
      setError(result.error)
      return
    }
    onClose()
  }

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <div className="dialog form dialog-settings" role="dialog" aria-modal="true" aria-labelledby="settings-title" onMouseDown={(event) => event.stopPropagation()}>
        <h2 id="settings-title">Настройки</h2>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="platform-card settings-platform-card" data-testid="settings-platform">
          <div className="settings-platform-row">
            <p className="settings-platform-text">
              {platform.connected
                ? `Подключена: ${platform.server}`
                : 'Платформа не подключена. Нажмите «Записать в студии» в кабинете платформы.'}
            </p>
            <button
              type="button"
              className="tertiary"
              disabled={checkingPlatform}
              onClick={() => { void handleCheckPlatform() }}
            >
              {checkingPlatform ? 'Проверяю…' : 'Проверить подключение'}
            </button>
          </div>
          {checkFeedback ? (
            <p
              className={`settings-check-status settings-check-${checkFeedback.kind}`}
              role={checkFeedback.kind === 'error' ? 'alert' : 'status'}
              data-testid="settings-platform-feedback"
            >
              {checkFeedback.text}
            </p>
          ) : (!platform.connected && platformError ? (
            <p className="settings-check-status settings-check-error" role="alert" data-testid="settings-platform-feedback">
              {platformError}
            </p>
          ) : null)}
        </div>
        <div className="field settings-field">
          <label htmlFor="settings-data-dir">Папка данных</label>
          <div className="settings-dir-row">
            <input id="settings-data-dir" value={dataDir} onChange={(event) => setDataDir(event.target.value)} readOnly={!desktop} />
            {desktop && (
              <button type="button" className="tertiary" onClick={async () => {
                const picked = await desktop.pickDataDir()
                if (picked) setDataDir(picked)
              }}>Выбрать…</button>
            )}
          </div>
        </div>
        <div className="settings-port-row">
          <label className="settings-port-label">Порт студии
            <input type="number" min={1024} max={65535} value={port} onChange={(event) => setPort(event.target.value)} />
          </label>
          <p className="hint settings-restart-hint">Изменения применятся после перезапуска студии.</p>
        </div>
        {info?.leftoverCacheMb ? (
          <p className="hint settings-meta-hint">
            Старый кеш в папке данных ({info.leftoverCacheMb} МБ): {(info.leftoverCachePaths?.length ? info.leftoverCachePaths : info.leftoverCachePath ? [info.leftoverCachePath] : []).join(', ')}
          </p>
        ) : null}
        {info?.logsDir ? <p className="hint settings-meta-hint">Логи: {info.logsDir}</p> : null}
        {pendingMigrate ? (
          <div className="dialog-actions">
            <button type="button" className="tertiary" onClick={() => void apply('switch')}>Просто переключиться</button>
            <button type="button" className="primary" onClick={() => void apply('move')}>Перенести данные</button>
          </div>
        ) : (
          <div className="dialog-actions">
            <button type="button" className="tertiary" onClick={onClose}>Закрыть</button>
            {desktop && (
              <button type="button" className="primary" onClick={() => {
                if (dataDir && info && dataDir !== info.dataDir) setPendingMigrate(true)
                else void apply(null)
              }}>Сохранить</button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function AboutDialog({ info, desktop, onClose }: { info: StudioInfo; desktop?: Window['uitrainerDesktop']; onClose: () => void }) {
  const [appVersion, setAppVersion] = useState(info.studioVersion)
  useEffect(() => {
    if (!desktop) return
    void desktop.getAppVersion().then(setAppVersion)
  }, [desktop])
  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="about-title" onMouseDown={(event) => event.stopPropagation()}>
        <h2 id="about-title">О программе</h2>
        <p>Студия {appVersion}</p>
        <p>API студии {info.studioApiVersion}</p>
        {info.logsDir ? <p>Логи: {info.logsDir}</p> : null}
        {info.platform.connected ? (
          <p>
            Платформа {info.platform.server}
            {info.platform.platformVersion ? ` · ${info.platform.platformVersion}` : ''}
            {info.platform.apiVersion != null ? ` · API ${info.platform.apiVersion}` : ''}
          </p>
        ) : (
          <p>Платформа не подключена</p>
        )}
        <div className="dialog-actions">
          <button type="button" className="primary" onClick={onClose}>Закрыть</button>
        </div>
      </div>
    </div>
  )
}

type PlatformState =
  | { connected: false }
  | { connected: true; server: string; username: string; displayName?: string | null; courseId: string | null; courseTitle: string | null; containsSensitiveData?: boolean | null; expiresAt: string | null }

function initial(name: string): string {
  const ch = name.trim().charAt(0)
  return ch ? ch.toLocaleUpperCase('ru-RU') : '?'
}

function speechInstallLabel(whisper: Whisper): string {
  if (whisper.phase === 'downloading') return downloadLabel(whisper.percent, whisper.loadedBytes, whisper.totalBytes)
  if (whisper.modelBytes > 0) return `Установить распознавание речи (около ${Math.round(whisper.modelBytes / (1024 * 1024))} МБ)`
  return 'Установить распознавание речи'
}

function SpeechInstallButton({ whisper, onWhisper, onError }: {
  whisper: Whisper
  onWhisper: (value: Whisper) => void
  onError: (message: string) => void
}) {
  const downloading = whisper.phase === 'downloading'
  return (
    <button type="button" className="tertiary" disabled={downloading} onClick={async () => {
      onError('')
      const response = await studioFetch('/api/whisper/download', { method: 'POST' })
      const payload = await response.json() as Whisper & { error?: string }
      if (!response.ok) {
        onError(payload.error ?? 'Не удалось установить распознавание речи. Проверьте интернет и повторите.')
        return
      }
      onWhisper(payload)
    }}>{speechInstallLabel(whisper)}</button>
  )
}

function ChromiumInstall({ browsers, onBrowsers }: {
  browsers: BrowsersPayload
  onBrowsers: (value: BrowsersPayload) => void
}) {
  const status = browsers.chromium
  useEffect(() => {
    if (status.phase !== 'installing') return
    const timer = window.setInterval(() => {
      void fetch('/api/browsers').then(async (response) => {
        onBrowsers(await response.json() as BrowsersPayload)
      }).catch(() => undefined)
    }, 2000)
    return () => window.clearInterval(timer)
  }, [status.phase])

  if (status.installed || status.phase === 'ready') {
    return <p className="installed">Chromium установлен</p>
  }
  return (
    <div>
      <button type="button" className="tertiary" disabled={status.phase === 'installing'} onClick={async () => {
        const response = await studioFetch('/api/browsers/install-chromium', { method: 'POST' })
        onBrowsers(await response.json() as BrowsersPayload)
      }}>{status.phase === 'installing' ? 'Устанавливаю…' : 'Установить Chromium'}</button>
      {status.phase === 'error' && <p className="error" role="alert">{status.error}</p>}
    </div>
  )
}

function PlatformBar({ platform, onForget, onOpenSettings }: { platform: PlatformState; onForget: () => void; onOpenSettings: () => void }) {
  if (!platform.connected) {
    return (
      <div className="platform-card" data-testid="platform-status">
        <p>
          Платформа не подключена. В кабинете платформы нажмите «Записать в студии» — студия получит доступ сама.
        </p>
        <button type="button" className="studio-pill" onClick={onOpenSettings}>
          <i />Открыть настройки и подключить
        </button>
      </div>
    )
  }
  return (
    <div className="platform-card" data-testid="platform-status">
      <p>
        Платформа: <a href={platform.server} target="_blank" rel="noreferrer">{platform.server}</a>
      </p>
      <button type="button" className="tertiary" onClick={onForget}>Отключить</button>
    </div>
  )
}
