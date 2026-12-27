import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import type { Lesson } from '../../shared/lesson.ts'
import { studioFetch, studioSecret } from './studioApi.ts'
import { VideoCropMaskCanvas } from './VideoCropMaskCanvas.tsx'
import { VideoFrameReview, type ReviewFrame } from './VideoFrameReview.tsx'
import {
  MAX_VIDEO_FRAMES,
  VIDEO_FILE_ACCEPT,
  clampMs,
  courseSensitivityNote,
  defaultLessonSensitive,
  defaultStableSensitivity,
  formatBytes,
  formatTimecode,
  maskToPayload,
  masksAreValid,
  nextMaskId,
  parseTimecode,
  rangeError,
  sensitivityToMinStableMs,
  videoFileIssue,
  type VideoRect,
  type VideoUiMask,
} from './videoStudio.ts'

type WizardStep = 1 | 2 | 3

type FfmpegStatus = {
  available: boolean
  ffmpeg: { found: boolean; version: string | null; source: string | null }
  ffprobe: { found: boolean; version: string | null; source: string | null }
  configuredPathSet: boolean
  configuredPathFound: boolean
}

type VideoSession = {
  id: string
  durationMs: number
  width: number
  height: number
  fps: number
  hasAudio: boolean
  codec: string
  sizeBytes: number
}

type PlatformCourse = {
  id: string
  title: string
  containsSensitiveData: boolean | null
}

type SliceEvent = {
  phase: 'idle' | 'analyzing' | 'extracting' | 'done' | 'error' | 'cancelled'
  progress: number
  frames: { index: number; tMs: number }[]
  error?: string
}

async function readError(response: Response, fallback: string): Promise<string> {
  try {
    const payload = await response.json() as { error?: string }
    return payload.error ?? fallback
  } catch {
    return fallback
  }
}

async function uploadVideoFile(
  file: File,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
): Promise<VideoSession> {
  const secret = await studioSecret()
  return await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/video-sessions?filename=${encodeURIComponent(file.name)}`)
    xhr.setRequestHeader('X-Studio-Secret', secret)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name))
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100))
    }
    xhr.onload = () => {
      try {
        const payload = JSON.parse(xhr.responseText) as VideoSession & { error?: string }
        if (xhr.status >= 200 && xhr.status < 300 && payload.id) resolve(payload)
        else reject(new Error(payload.error ?? 'Не удалось загрузить видео'))
      } catch {
        reject(new Error('Не удалось загрузить видео'))
      }
    }
    xhr.onerror = () => reject(new Error('Студия не отвечает. Перезапустите её.'))
    xhr.onabort = () => reject(new Error('Загрузка отменена'))
    signal.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(file)
  })
}

async function processedPreview(
  sessionId: string,
  tMs: number,
  crop: VideoRect | null,
  masks: VideoUiMask[],
): Promise<string> {
  const response = await studioFetch(`/api/video-sessions/${encodeURIComponent(sessionId)}/frame`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tMs,
      format: 'png',
      ...(crop ? { crop } : {}),
      masks: masks.map(maskToPayload),
    }),
  })
  if (!response.ok) throw new Error(await readError(response, 'Не удалось получить кадр'))
  return URL.createObjectURL(await response.blob())
}

export function NewVideoLesson({
  platformConnected,
  linkedCourseId,
  linkedCourseSensitive,
  onCancel,
  onCreated,
  onError,
}: {
  platformConnected: boolean
  linkedCourseId: string | null
  linkedCourseSensitive: boolean | null | undefined
  onCancel: () => void
  onCreated: (lesson: Lesson) => void
  onError: (message: string) => void
}) {
  const [ffmpeg, setFfmpeg] = useState<FfmpegStatus | null>(null)
  const [ffmpegError, setFfmpegError] = useState('')
  const [step, setStep] = useState<WizardStep>(1)
  const [session, setSession] = useState<VideoSession | null>(null)
  const [uploadPercent, setUploadPercent] = useState<number | null>(null)
  const [localError, setLocalError] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [startText, setStartText] = useState('00:00')
  const [endText, setEndText] = useState('00:00')
  const [currentMs, setCurrentMs] = useState(0)
  const [crop, setCrop] = useState<VideoRect | null>(null)
  const [masks, setMasks] = useState<VideoUiMask[]>([])
  const [tool, setTool] = useState<'crop' | 'mask'>('crop')
  const [selectedMaskId, setSelectedMaskId] = useState<string | null>(null)
  const [processedSrc, setProcessedSrc] = useState('')
  const [sensitivity, setSensitivity] = useState(defaultStableSensitivity())
  const [slicing, setSlicing] = useState(false)
  const [sliceProgress, setSliceProgress] = useState(0)
  const [slicePhase, setSlicePhase] = useState('')
  const [frames, setFrames] = useState<ReviewFrame[]>([])
  const [title, setTitle] = useState('')
  const [courses, setCourses] = useState<PlatformCourse[]>([])
  const [courseId, setCourseId] = useState(linkedCourseId ?? '')
  const [containsSensitiveData, setContainsSensitiveData] = useState(() => defaultLessonSensitive(
    linkedCourseId ? { containsSensitiveData: linkedCourseSensitive ?? null } : null,
  ))
  const [busy, setBusy] = useState(false)
  const [inputMode, setInputMode] = useState<'file' | 'url'>('file')
  const [videoUrl, setVideoUrl] = useState('')
  const [downloadPhase, setDownloadPhase] = useState('')
  const sessionIdRef = useRef<string | null>(null)
  const createdRef = useRef(false)
  const uploadAbort = useRef<AbortController | null>(null)
  const framesRef = useRef(frames)
  const fileRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    framesRef.current = frames
  }, [frames])

  useEffect(() => {
    sessionIdRef.current = session?.id ?? null
  }, [session])

  const range = useMemo(() => {
    const startMs = parseTimecode(startText)
    const endMs = parseTimecode(endText)
    return {
      startMs: startMs ?? 0,
      endMs: endMs ?? 0,
      error: session ? rangeError(startMs ?? Number.NaN, endMs ?? Number.NaN, session.durationMs) : 'Сначала загрузите видео',
    }
  }, [startText, endText, session])

  const selectedCourse = courses.find((course) => course.id === courseId)
    ?? (courseId && courseId === linkedCourseId ? { id: courseId, title: '', containsSensitiveData: linkedCourseSensitive ?? null } : null)
  const sensitivityNote = courseSensitivityNote(selectedCourse)
  const selectedMask = masks.find((mask) => mask.id === selectedMaskId) ?? null

  useEffect(() => {
    void fetch('/api/video-sessions/ffmpeg').then(async (response) => {
      if (!response.ok) {
        setFfmpegError('Не удалось проверить наличие ffmpeg')
        return
      }
      setFfmpeg(await response.json() as FfmpegStatus)
    }).catch(() => setFfmpegError('Не удалось проверить наличие ffmpeg'))
  }, [])

  useEffect(() => {
    if (!platformConnected) return
    void fetch('/api/platform/courses').then(async (response) => {
      if (!response.ok) return
      const payload = await response.json() as { courses?: PlatformCourse[] }
      const next = payload.courses ?? []
      setCourses(next)
      const selected = next.find((course) => course.id === (linkedCourseId ?? ''))
      if (selected) setContainsSensitiveData(defaultLessonSensitive(selected))
    }).catch(() => undefined)
  }, [platformConnected, linkedCourseId])

  function applyCourseDefaults(nextCourseId: string) {
    setCourseId(nextCourseId)
    const course = courses.find((item) => item.id === nextCourseId)
      ?? (nextCourseId && nextCourseId === linkedCourseId
        ? { containsSensitiveData: linkedCourseSensitive ?? null }
        : null)
    setContainsSensitiveData(defaultLessonSensitive(course))
  }

  useEffect(() => () => {
    uploadAbort.current?.abort()
    for (const frame of framesRef.current) URL.revokeObjectURL(frame.previewUrl)
    const id = sessionIdRef.current
    if (id && !createdRef.current) {
      void studioFetch(`/api/video-sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => undefined)
    }
  }, [])

  const livePreviewSrc = session ? `/api/video-sessions/${encodeURIComponent(session.id)}/frame?t=${Math.round(currentMs)}` : ''

  useEffect(() => {
    if (!session || step === 1) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void processedPreview(session.id, currentMs, crop, masks).then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url)
          return
        }
        setProcessedSrc((current) => {
          if (current) URL.revokeObjectURL(current)
          return url
        })
      }).catch(() => undefined)
    }, 180)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [session, step, currentMs, crop, masks])

  async function deleteSession(id: string | null) {
    if (!id) return
    await studioFetch(`/api/video-sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => undefined)
    if (sessionIdRef.current === id) {
      sessionIdRef.current = null
      setSession(null)
    }
  }

  async function waitForUrlSession(id: string, signal: AbortSignal): Promise<VideoSession> {
    while (!signal.aborted) {
      const response = await fetch(`/api/video-sessions/${encodeURIComponent(id)}`)
      const payload = await response.json() as VideoSession & { error?: string; status?: string; progress?: number; phase?: string }
      if (!response.ok) throw new Error(payload.error ?? 'Не удалось получить состояние загрузки')
      if (payload.status === 'error') throw new Error(payload.error ?? 'Не удалось скачать видео по ссылке')
      if (payload.status === 'ready' && payload.durationMs) {
        setUploadPercent(100)
        setDownloadPhase('Видео готово')
        return payload
      }
      setUploadPercent(typeof payload.progress === 'number' ? payload.progress : 0)
      setDownloadPhase(payload.phase ?? 'Скачиваю видео…')
      await new Promise((resolve) => window.setTimeout(resolve, 400))
    }
    throw new Error('Загрузка отменена')
  }

  async function takeUrl() {
    const url = videoUrl.trim()
    if (!url) {
      setLocalError('Укажите ссылку на видео')
      return
    }
    setLocalError('')
    onError('')
    if (session) await deleteSession(session.id)
    const abort = new AbortController()
    uploadAbort.current = abort
    setUploadPercent(0)
    setDownloadPhase('Начинаю скачивание…')
    try {
      const started = await studioFetch('/api/video-sessions/from-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
        signal: abort.signal,
      })
      const payload = await started.json() as { id?: string; error?: string }
      if (!started.ok || !payload.id) throw new Error(payload.error ?? 'Не удалось начать скачивание')
      sessionIdRef.current = payload.id
      const created = await waitForUrlSession(payload.id, abort.signal)
      setSession(created)
      sessionIdRef.current = created.id
      setStartText(formatTimecode(0, true))
      setEndText(formatTimecode(created.durationMs, true))
      setCurrentMs(0)
      setCrop(null)
      setMasks([])
      setFrames((current) => {
        for (const frame of current) URL.revokeObjectURL(frame.previewUrl)
        return []
      })
      if (!title.trim()) {
        try {
          const parsed = new URL(url)
          const base = parsed.pathname.split('/').filter(Boolean).pop() ?? 'Видео по ссылке'
          setTitle(decodeURIComponent(base).replace(/\.[^.]+$/, '') || 'Видео по ссылке')
        } catch {
          setTitle('Видео по ссылке')
        }
      }
    } catch (error) {
      if (sessionIdRef.current) await deleteSession(sessionIdRef.current)
      setLocalError(error instanceof Error ? error.message : 'Не удалось скачать видео по ссылке')
    } finally {
      setUploadPercent(null)
      setDownloadPhase('')
      uploadAbort.current = null
    }
  }

  async function takeFile(file: File) {
    const issue = videoFileIssue(file)
    if (issue) {
      setLocalError(issue)
      return
    }
    setLocalError('')
    onError('')
    if (session) await deleteSession(session.id)
    const abort = new AbortController()
    uploadAbort.current = abort
    setUploadPercent(0)
    try {
      const created = await uploadVideoFile(file, setUploadPercent, abort.signal)
      setSession(created)
      sessionIdRef.current = created.id
      setStartText(formatTimecode(0, true))
      setEndText(formatTimecode(created.durationMs, true))
      setCurrentMs(0)
      setCrop(null)
      setMasks([])
      setFrames((current) => {
        for (const frame of current) URL.revokeObjectURL(frame.previewUrl)
        return []
      })
      if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, ''))
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Не удалось загрузить видео')
    } finally {
      setUploadPercent(null)
      uploadAbort.current = null
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragOver(false)
    const file = event.dataTransfer.files[0]
    if (file) void takeFile(file)
  }

  function seek(next: number) {
    if (!session) return
    setCurrentMs(clampMs(next, 0, session.durationMs))
  }

  function updateMask(id: string, patch: Partial<VideoUiMask>) {
    setMasks((current) => current.map((mask) => mask.id === id ? { ...mask, ...patch } : mask))
  }

  async function sliceFrames() {
    if (!session || range.error) return
    const maskError = masksAreValid(masks, range)
    if (maskError) {
      setLocalError(maskError)
      return
    }
    setLocalError('')
    setSlicing(true)
    setSliceProgress(0)
    setSlicePhase('Запускаю нарезку…')
    const source = new EventSource(`/api/video-sessions/${encodeURIComponent(session.id)}/events`)
    try {
      let acceptTerminal = false
      let postStarted = false
      const buffered: { current: SliceEvent | null } = { current: null }
      let settle: ((event: SliceEvent) => void) | null = null
      let fail: ((error: Error) => void) | null = null
      const settledPromise = new Promise<SliceEvent>((resolve, reject) => {
        settle = resolve
        fail = reject
      })
      source.onmessage = (event) => {
        const payload = JSON.parse(event.data) as SliceEvent
        setSliceProgress(Math.round(payload.progress * 100))
        setSlicePhase(
          payload.phase === 'analyzing' ? 'Ищу устойчивые кадры…'
            : payload.phase === 'extracting' ? 'Извлекаю кадры…'
              : payload.phase === 'done' ? 'Нарезка завершена'
                : payload.phase === 'cancelled' ? 'Нарезка отменена'
                  : payload.phase === 'error' ? (payload.error ?? 'Ошибка нарезки')
                    : 'Нарезка…',
        )
        if (payload.phase === 'done' || payload.phase === 'error' || payload.phase === 'cancelled') {
          if (!postStarted) return
          if (!acceptTerminal) {
            buffered.current = payload
            return
          }
          settle?.(payload)
        }
      }
      source.onerror = () => fail?.(new Error('Потеряна связь с нарезкой'))
      postStarted = true
      const started = await studioFetch(`/api/video-sessions/${encodeURIComponent(session.id)}/slice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          range: { startMs: range.startMs, endMs: range.endMs },
          ...(crop ? { crop } : {}),
          masks: masks.map(maskToPayload),
          minStableMs: sensitivityToMinStableMs(sensitivity),
        }),
      })
      if (!started.ok) throw new Error(await readError(started, 'Не удалось начать нарезку'))
      acceptTerminal = true
      const startedState = await started.json() as SliceEvent
      const bufferedEvent = buffered.current
      const settled = (bufferedEvent && bufferedEvent.phase !== 'idle' ? bufferedEvent : null)
        ?? (startedState.phase === 'done' || startedState.phase === 'error' || startedState.phase === 'cancelled' ? startedState : null)
        ?? await settledPromise
      if (settled.phase === 'cancelled') {
        setLocalError('Нарезка отменена')
        return
      }
      if (settled.phase === 'error') throw new Error(settled.error ?? 'Не удалось нарезать видео')
      const next: ReviewFrame[] = []
      for (const frame of settled.frames) {
        const response = await fetch(`/api/video-sessions/${encodeURIComponent(session.id)}/frames/${frame.index}`)
        if (!response.ok) throw new Error('Не удалось загрузить извлечённый кадр')
        next.push({
          id: `frame-${frame.index}-${frame.tMs}`,
          tMs: frame.tMs,
          previewUrl: URL.createObjectURL(await response.blob()),
        })
      }
      setFrames((current) => {
        for (const frame of current) URL.revokeObjectURL(frame.previewUrl)
        return next
      })
      setStep(3)
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Не удалось нарезать видео')
    } finally {
      source.close()
      setSlicing(false)
    }
  }

  async function cancelSlice() {
    if (!session) return
    await studioFetch(`/api/video-sessions/${encodeURIComponent(session.id)}/cancel`, { method: 'POST' }).catch(() => undefined)
  }

  async function refreshFramePreview(id: string, tMs: number) {
    if (!session) return
    const url = await processedPreview(session.id, tMs, crop, masks)
    setFrames((current) => current.map((frame) => {
      if (frame.id !== id) return frame
      URL.revokeObjectURL(frame.previewUrl)
      return { ...frame, tMs, previewUrl: url }
    }))
  }

  async function addFrameAt(tMs: number) {
    if (!session) return
    if (frames.length >= MAX_VIDEO_FRAMES) {
      setLocalError(`В уроке не больше ${MAX_VIDEO_FRAMES} кадров`)
      return
    }
    const clamped = clampMs(tMs, range.startMs, range.endMs)
    setBusy(true)
    try {
      const url = await processedPreview(session.id, clamped, crop, masks)
      setFrames((current) => [...current, { id: nextMaskId(), tMs: clamped, previewUrl: url }])
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Не удалось добавить кадр')
    } finally {
      setBusy(false)
    }
  }

  async function createLesson() {
    if (!session) return
    if (!title.trim()) {
      setLocalError('Укажите название урока')
      return
    }
    if (frames.length === 0) {
      setLocalError('Оставьте хотя бы один кадр')
      return
    }
    setBusy(true)
    setLocalError('')
    try {
      const response = await studioFetch(`/api/video-sessions/${encodeURIComponent(session.id)}/lesson`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          ...(courseId ? { courseId } : {}),
          containsSensitiveData,
          frames: frames.map((frame) => frame.tMs),
          range: { startMs: range.startMs, endMs: range.endMs },
          ...(crop ? { crop } : {}),
          masks: masks.map(maskToPayload),
        }),
      })
      const payload = await response.json() as Lesson & { error?: string }
      if (!response.ok) {
        setLocalError(payload.error ?? 'Не удалось создать урок')
        return
      }
      createdRef.current = true
      sessionIdRef.current = null
      onCreated(payload)
    } catch {
      setLocalError('Студия не отвечает. Перезапустите её.')
    } finally {
      setBusy(false)
    }
  }

  async function cancelWizard() {
    uploadAbort.current?.abort()
    await deleteSession(sessionIdRef.current)
    onCancel()
  }

  if (ffmpegError) {
    return (
      <section>
        <h1>Из видео</h1>
        <p className="error" role="alert">{ffmpegError}</p>
        <button type="button" className="tertiary" onClick={() => { void cancelWizard() }}>Отмена</button>
      </section>
    )
  }

  if (!ffmpeg) {
    return (
      <section>
        <h1>Из видео</h1>
        <p className="muted">Проверяю ffmpeg…</p>
      </section>
    )
  }

  if (!ffmpeg.available) {
    return (
      <section>
        <h1>Из видео</h1>
        <div className="whisper" role="status">
          <p>Для сборки урока из видео нужны ffmpeg и ffprobe. Студия не нашла их в PATH и среди встроенных файлов.</p>
          <p>Установите ffmpeg и перезапустите студию. В Windows можно скачать сборку с ffmpeg.org и добавить папку bin в PATH.</p>
          {ffmpeg.configuredPathSet && !ffmpeg.configuredPathFound && (
            <p>В настройках указан путь к ffmpeg, но файл по этому пути не найден.</p>
          )}
          {!ffmpeg.ffmpeg.found && <p>Не найден ffmpeg.</p>}
          {ffmpeg.ffmpeg.found && !ffmpeg.ffprobe.found && <p>ffmpeg найден, но не найден ffprobe.</p>}
        </div>
        <button type="button" className="tertiary" onClick={() => { void cancelWizard() }}>К каталогу</button>
      </section>
    )
  }

  return (
    <section className="video-wizard">
      <h1>Из видео</h1>
      <p className="hint">Загрузите запись экрана MKV, MP4, MOV или WebM. До 2 ГБ и до 2 часов. Из ролика берётся один отрезок «от — до».</p>
      <ol className="video-steps">
        <li className={step === 1 ? 'current' : undefined}>1. Файл и отрезок</li>
        <li className={step === 2 ? 'current' : undefined}>2. Обрезка и маски</li>
        <li className={step === 3 ? 'current' : undefined}>3. Проверка кадров</li>
      </ol>
      {localError && <p className="error" role="alert">{localError}</p>}

      {step === 1 && (
        <div className="form">
          <div className="source-tabs" role="tablist" aria-label="Источник видео">
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === 'file'}
              className={inputMode === 'file' ? 'primary' : 'tertiary'}
              onClick={() => setInputMode('file')}
            >
              Файл
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === 'url'}
              className={inputMode === 'url' ? 'primary' : 'tertiary'}
              onClick={() => setInputMode('url')}
            >
              По ссылке (URL)
            </button>
          </div>
          {inputMode === 'file' ? (
          <div
            className={`shot-dropzone${dragOver ? ' over' : ''}`}
            onDragOver={(event) => { event.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
          >
            <p>Перетащите видео сюда или выберите файл. Ограничение: 2 ГБ и 2 часа.</p>
            <label className="primary file-button">
              Выбрать видео
              <input
                ref={fileRef}
                type="file"
                accept={VIDEO_FILE_ACCEPT}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) void takeFile(file)
                }}
              />
            </label>
            {uploadPercent !== null && (
              <p className="meta" role="status">Загрузка: {uploadPercent}%</p>
            )}
          </div>
          ) : (
            <div className="shot-dropzone">
              <label>Ссылка на видео
                <input
                  value={videoUrl}
                  onChange={(event) => setVideoUrl(event.target.value)}
                  placeholder="Прямая ссылка, Яндекс Диск, Google Диск, YouTube, Rutube или VK Видео"
                  disabled={uploadPercent !== null}
                />
              </label>
              <p className="hint">Можно указать прямую ссылку на файл, публичную ссылку Яндекс Диска или Google Диска, а также YouTube, Rutube и VK Видео.</p>
              <button type="button" className="primary" disabled={uploadPercent !== null} onClick={() => { void takeUrl() }}>
                {uploadPercent !== null ? 'Скачиваю…' : 'Скачать видео'}
              </button>
              {uploadPercent !== null && (
                <div className="download-progress" role="status">
                  <progress max={100} value={uploadPercent} />
                  <p className="meta">{downloadPhase || 'Скачиваю видео…'} {uploadPercent}%</p>
                </div>
              )}
            </div>
          )}
          {session && (
            <>
              <p className="meta">
                {formatTimecode(session.durationMs, true)} · {session.width}×{session.height} · {session.fps} кадр/с · {session.codec} · {formatBytes(session.sizeBytes)}
                {session.hasAudio ? ' · есть звук (в урок не попадёт)' : ''}
              </p>
              {livePreviewSrc && <img className="video-preview" alt="Предпросмотр кадра" src={livePreviewSrc} width={session.width} height={session.height} />}
              <label className="field">
                Позиция на шкале
                <input
                  type="range"
                  min={0}
                  max={session.durationMs}
                  value={currentMs}
                  onChange={(event) => seek(Number(event.target.value))}
                />
              </label>
              <div className="row">
                <label className="field">
                  От
                  <input value={startText} onChange={(event) => setStartText(event.target.value)} />
                </label>
                <label className="field">
                  До
                  <input value={endText} onChange={(event) => setEndText(event.target.value)} />
                </label>
                <button type="button" className="tertiary" onClick={() => setStartText(formatTimecode(currentMs, true))}>От с текущего момента</button>
                <button type="button" className="tertiary" onClick={() => setEndText(formatTimecode(currentMs, true))}>До текущего момента</button>
              </div>
              {range.error && <p className="field-error">{range.error}</p>}
            </>
          )}
          <div className="action-bar">
            <button type="button" className="primary" disabled={!session || !!range.error} onClick={() => setStep(2)}>Далее</button>
            <button type="button" className="tertiary" onClick={() => { void cancelWizard() }}>Отмена</button>
          </div>
        </div>
      )}

      {step === 2 && session && (
        <div className="form">
          <div className="row">
            <button type="button" className={tool === 'crop' ? 'primary' : 'tertiary'} onClick={() => setTool('crop')}>Обрезка</button>
            <button type="button" className={tool === 'mask' ? 'primary' : 'tertiary'} onClick={() => setTool('mask')}>Маска</button>
            <button type="button" className="tertiary" disabled={!crop} onClick={() => setCrop(null)}>Сбросить обрезку</button>
            <span className="meta">Рисуйте прямоугольник на исходном кадре {session.width}×{session.height}</span>
          </div>
          {livePreviewSrc && (
            <VideoCropMaskCanvas
              src={livePreviewSrc}
              sourceSize={{ width: session.width, height: session.height }}
              crop={crop}
              masks={masks}
              currentMs={currentMs}
              tool={tool}
              selectedMaskId={selectedMaskId}
              disabled={slicing}
              onCropChange={setCrop}
              onMaskChange={(id, rect) => updateMask(id, rect)}
              onSelectMask={setSelectedMaskId}
              onCreateMask={(rect) => {
                const mask: VideoUiMask = {
                  id: nextMaskId(),
                  ...rect,
                  mode: 'blur',
                  wholeRange: true,
                  startMs: range.startMs,
                  endMs: range.endMs,
                }
                setMasks((current) => [...current, mask])
                setSelectedMaskId(mask.id)
                setTool('mask')
              }}
            />
          )}
          <label className="field">
            Позиция на шкале
            <input
              type="range"
              min={range.startMs}
              max={range.endMs}
              value={clampMs(currentMs, range.startMs, range.endMs)}
              onChange={(event) => seek(Number(event.target.value))}
            />
          </label>
          {processedSrc && (
            <div>
              <p className="meta">Предпросмотр после обрезки и масок</p>
              <img className="video-preview" alt="Обработанный кадр" src={processedSrc} />
            </div>
          )}
          <div className="video-mask-list">
            {masks.map((mask, index) => (
              <article key={mask.id} className={`panel${selectedMaskId === mask.id ? ' selected' : ''}`}>
                <div className="row">
                  <button type="button" className="tertiary" onClick={() => setSelectedMaskId(mask.id)}>Маска {index + 1}</button>
                  <button type="button" className="tertiary danger-text" onClick={() => {
                    setMasks((current) => current.filter((item) => item.id !== mask.id))
                    if (selectedMaskId === mask.id) setSelectedMaskId(null)
                  }}>Удалить</button>
                </div>
                <div className="row">
                  <label className="check">
                    <input type="radio" name={`mode-${mask.id}`} checked={mask.mode === 'blur'} onChange={() => updateMask(mask.id, { mode: 'blur' })} />
                    Замазать (размытие)
                  </label>
                  <label className="check">
                    <input type="radio" name={`mode-${mask.id}`} checked={mask.mode === 'fill'} onChange={() => updateMask(mask.id, { mode: 'fill' })} />
                    Заливка
                  </label>
                  {mask.mode === 'fill' && (
                    <label className="field">
                      Цвет
                      <input type="color" value={mask.color ?? '#000000'} onChange={(event) => updateMask(mask.id, { color: event.target.value })} />
                    </label>
                  )}
                </div>
                <div className="row">
                  <label className="check">
                    <input
                      type="radio"
                      name={`span-${mask.id}`}
                      checked={mask.wholeRange}
                      onChange={() => updateMask(mask.id, { wholeRange: true })}
                    />
                    На весь отрезок
                  </label>
                  <label className="check">
                    <input
                      type="radio"
                      name={`span-${mask.id}`}
                      checked={!mask.wholeRange}
                      onChange={() => updateMask(mask.id, { wholeRange: false, startMs: range.startMs, endMs: range.endMs })}
                    />
                    Интервал по времени
                  </label>
                </div>
                {!mask.wholeRange && (
                  <div className="row">
                    <label className="field">
                      От
                      <input
                        defaultValue={formatTimecode(mask.startMs, true)}
                        onBlur={(event) => {
                          const parsed = parseTimecode(event.target.value)
                          if (parsed != null) updateMask(mask.id, { startMs: parsed })
                        }}
                      />
                    </label>
                    <label className="field">
                      До
                      <input
                        defaultValue={formatTimecode(mask.endMs, true)}
                        onBlur={(event) => {
                          const parsed = parseTimecode(event.target.value)
                          if (parsed != null) updateMask(mask.id, { endMs: parsed })
                        }}
                      />
                    </label>
                    <button type="button" className="tertiary" onClick={() => updateMask(mask.id, { startMs: currentMs })}>С текущего момента</button>
                    <button type="button" className="tertiary" onClick={() => updateMask(mask.id, { endMs: currentMs })}>До текущего момента</button>
                  </div>
                )}
              </article>
            ))}
          </div>
          {selectedMask && <p className="meta">Выбрана маска {masks.findIndex((mask) => mask.id === selectedMask.id) + 1}</p>}
          <label className="field">
            Чувствительность нарезки
            <input
              type="range"
              min={0}
              max={100}
              value={sensitivity}
              disabled={slicing}
              onChange={(event) => setSensitivity(Number(event.target.value))}
            />
          </label>
          <p className="hint">Выше чувствительность — больше кадров. Сейчас порог устойчивости {sensitivityToMinStableMs(sensitivity)} мс.</p>
          {slicing && (
            <div className="whisper" role="status">
              <p>{slicePhase} {sliceProgress}%</p>
              <button type="button" className="tertiary" onClick={() => { void cancelSlice() }}>Отмена</button>
            </div>
          )}
          <div className="action-bar">
            <button type="button" className="tertiary" disabled={slicing} onClick={() => setStep(1)}>Назад</button>
            <button type="button" className="primary" disabled={slicing} onClick={() => { void sliceFrames() }}>
              {slicing ? 'Нарезаю…' : 'Нарезать кадры'}
            </button>
            <button type="button" className="tertiary" disabled={slicing || frames.length === 0} onClick={() => setStep(3)}>К проверке кадров</button>
            <button type="button" className="tertiary" onClick={() => { void cancelWizard() }}>Закрыть мастер</button>
          </div>
        </div>
      )}

      {step === 3 && session && (
        <div className="form">
          {livePreviewSrc && <img className="video-preview" alt="Предпросмотр кадра" src={processedSrc || livePreviewSrc} />}
          <label className="field">
            Позиция на шкале
            <input
              type="range"
              min={range.startMs}
              max={range.endMs}
              value={clampMs(currentMs, range.startMs, range.endMs)}
              onChange={(event) => seek(Number(event.target.value))}
            />
          </label>
          <VideoFrameReview
            frames={frames}
            range={range}
            currentMs={currentMs}
            busy={busy}
            onChange={setFrames}
            onSelectTime={seek}
            onAddAt={(tMs) => { void addFrameAt(tMs) }}
            onShift={(id, deltaMs) => {
              const frame = frames.find((item) => item.id === id)
              if (!frame) return
              const next = clampMs(frame.tMs + deltaMs, range.startMs, range.endMs)
              void refreshFramePreview(id, next)
            }}
            onRetime={(id, tMs) => { void refreshFramePreview(id, tMs) }}
          />
          <label>Название урока
            <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Например: Поиск документа" />
          </label>
          {platformConnected && (
            <label>Курс
              <select
                value={courseId}
                onChange={(event) => applyCourseDefaults(event.target.value)}
              >
                <option value="">Без курса</option>
                {courses.map((course) => (
                  <option key={course.id} value={course.id}>{course.title}</option>
                ))}
              </select>
            </label>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={containsSensitiveData}
              onChange={(event) => setContainsSensitiveData(event.target.checked)}
            />
            Содержатся конфиденциальные данные
          </label>
          {sensitivityNote && <p className="hint">{sensitivityNote}</p>}
          <div className="action-bar">
            <button type="button" className="tertiary" disabled={busy} onClick={() => setStep(2)}>Назад</button>
            <button type="button" className="primary" disabled={busy} onClick={() => { void createLesson() }}>
              {busy ? 'Создаю урок…' : 'Создать урок'}
            </button>
            <button type="button" className="tertiary" onClick={() => { void cancelWizard() }}>Отмена</button>
          </div>
        </div>
      )}
    </section>
  )
}
