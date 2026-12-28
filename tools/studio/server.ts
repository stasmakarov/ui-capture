import { createReadStream, existsSync, statSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { STUDIO_API_VERSION, fetchPlatformVersion, isApiCompatible } from './apiVersion.ts'
import {
  anonymizationStatusOf,
  lessonHasAudio,
  parseAutoRenderMatchThreshold,
  parseLesson,
  type Lesson,
  type LessonStep,
} from '../../shared/lesson.ts'
import { normalizeStudioStartUrl } from '../../shared/startUrl.ts'
import { lessonIdFromName, recordInteractive, type RecordingControls } from '../capture/interactive.ts'
import { loadOrCreatePairingToken } from './extensionAuth.ts'
import { ExtensionBridge } from './extensionBridge.ts'
import { discardInterruptedCapture, isLessonPublished, listInterruptedCaptures, markLessonPublished, RecoveryHttpError, restoreInterruptedCapture } from './recovery.ts'
import {
  AnonymizerHttpError,
  applyAnonymizeLesson,
  findAnonymizeOccurrences,
  getAnonymizerDictionary,
  markLessonClean,
  parseJsonBody,
  previewAnonymizeLesson,
  putAnonymizerDictionary,
  scanAnonymizeLesson,
  suggestAnonymizeValues,
} from './anonymizerApi.ts'
import { buildCapture, writeCatalog } from '../builder/build.ts'
import { serveLessons } from '../builder/staticServer.ts'
import { packHtml } from '../pack/packHtml.ts'
import { exportLessonPackage, importLessonPackage } from '../package/lessonPackage.ts'
import { assertRecordingBrowser, chromiumInstalled, detectBrowsers, gostBrowserHint, isBrowserId, launchHeadless, rejectClientExecutablePath, rejectClientProfilePath, resolveRecordingRequest, settingsFromSaved, type BrowserId, type BrowserLaunch, type StudioSettings } from './browsers.ts'
import { createStudioSecret, isLoopbackHost, isMutatingMethod, isStudioLoopbackOrigin, rejectUnauthenticatedMutation } from './localAuth.ts'
import { exchangeTicket, forgetPlatformLink, listPlatformCourses, migratePlatformFile, normalizeServer, publicLink, publishLesson, readPlatformLink } from './platform.ts'
import { hasDotSegment, isInsideRoot } from './safePath.ts'
import { attachStepAudio, lessonFile } from './attachAudio.ts'
import { attachLessonFile, removeLessonAttachment } from './lessonAttachments.ts'
import { withLessonLock, writeLessonAtomic } from './lessonLock.ts'
import { log } from './log.ts'
import { isInsideOneDrive, studioBrowserProfileDir } from './studioPaths.ts'
import { configureTranscribeQueue, transcribeQueue } from './transcribeQueue.ts'
import { downloadWhisper, onWhisperStatus, refreshWhisperModelBytes, whisperModelDir, whisperStatus } from './transcribe.ts'
import { loadInpageScript } from '../capture/inpageBundle.ts'
import { consumeCreateMode, rememberCreateMode } from './launchIntent.ts'
import { broadcastPlatformLinked, subscribePlatformEvents } from './platformEvents.ts'
import { parseCreateMode } from './launchUrl.ts'
import { handleHealth, handlePresence, sendJson, studioVersionOf } from './presence.ts'
import {
  ScreenshotLessonError,
  deleteScreenshotScreen,
  handleAddScreensMultipart,
  handleCreateFromScreenshotsMultipart,
  handleReplaceScreenMultipart,
  readMultipart,
  relinkScreenshotSteps,
} from './screenshotLesson.ts'
import {
  LessonSplitMergeError,
  mergeLessonsOnDisk,
  parseMergeBody,
  parseSplitBody,
  previewMerge,
  splitLessonOnDisk,
} from './lessonSplitMerge.ts'
import { FfmpegError } from './ffmpeg.ts'
import { VideoFramesError } from './videoFrames.ts'
import { UrlDownloadError } from './urlDownload.ts'
import { UrlLessonError, createLessonFromScreenshotUrls, startVideoSessionFromUrl, ytdlpAvailabilityForStudio } from './urlLesson.ts'
import { YtdlpError } from './ytdlp.ts'
import {
  VideoLessonError,
  createLessonFromVideoSession,
  createVideoSessionFromRequest,
  deleteVideoSession,
  extractPreviewFrame,
  ffmpegAvailabilityForStudio,
  getVideoSession,
  isVideoSessionId,
  readConfiguredFfmpegPath,
  readExtractedFrame,
  shutdownVideoSessions,
  startVideoSessionRuntime,
  startVideoSlice,
  subscribeVideoSessionEvents,
  cancelVideoSlice,
} from './videoLesson.ts'

export { loadInpageScript }

export type DevMiddleware = {
  middlewares: (request: http.IncomingMessage, response: http.ServerResponse, next: () => void) => void
  close: () => Promise<void>
}

export type StudioOptions = {
  port: number
  open: boolean
  lessonsDir: string
  capturesDir: string
  staticDir?: string
  studioVersion?: string
  dev?: DevMiddleware
  oneDriveWarningDismissed?: boolean
  onConfigPatch?: (patch: { oneDriveWarningDismissed: boolean }) => Promise<void>
}

type ChromiumInstallPhase = 'idle' | 'installing' | 'ready' | 'error'

type ChromiumInstallStatus = {
  phase: ChromiumInstallPhase
  installed: boolean
  error: string
}

let chromiumInstall: ChromiumInstallStatus = { phase: 'idle', installed: false, error: '' }

function chromiumStatus(): ChromiumInstallStatus {
  const installed = chromiumInstalled()
  if (installed && chromiumInstall.phase !== 'installing') {
    return { phase: 'ready', installed: true, error: '' }
  }
  return { ...chromiumInstall, installed }
}

function browsersPayload() {
  return { options: detectBrowsers(), hint: gostBrowserHint, chromium: chromiumStatus() }
}

type LiveStep = {
  id: string
  label: string
  kind: string
  value: string
  at: number
}

type SessionState = 'waiting' | 'recording'

type Session = {
  controls: RecordingControls
  done: Promise<string>
  steps: LiveStep[]
  listeners: http.ServerResponse[]
  paused: boolean
  state: SessionState
  waitForStart: boolean
  persistentProfile: boolean
  launch: BrowserLaunch
  url: string
  lessonName: string
  mode: 'dom' | 'screenshot' | 'auto'
  autoRenderMatchThreshold: number
  lessonId: string
  source: 'playwright' | 'extension'
  tabId?: number
}

let session: Session | null = null
let lastCompletedLesson: { id: string; completedAt: number } | null = null
let extensionBridge: ExtensionBridge | null = null

/** Только для тестов: отмечает идущую запись, не открывая браузер. */
export function setActiveRecordingForTests(lessonId: string | null): void {
  if (!lessonId) {
    session = null
    return
  }
  session = {
    controls: {
      stop: async () => undefined,
      setPaused: () => undefined,
      undoLast: async () => ({ undone: false, removedScreenId: null, recapturedScreenId: null }),
      beginRecording: async () => undefined,
      listTabs: async () => [],
    },
    done: Promise.resolve(lessonId),
    steps: [],
    listeners: [],
    paused: false,
    state: 'recording',
    waitForStart: false,
    persistentProfile: false,
    launch: {},
    url: 'https://example.com/',
    lessonName: lessonId,
    mode: 'auto',
    autoRenderMatchThreshold: 85,
    lessonId,
    source: 'playwright',
  }
}

function settingsFile(lessonsDir: string): string {
  return path.join(lessonsDir, '.studio-settings.json')
}

async function readSettings(lessonsDir: string): Promise<StudioSettings> {
  try {
    const parsed = JSON.parse(await readFile(settingsFile(lessonsDir), 'utf8')) as {
      browser?: string
      channel?: string
      executablePath?: string
      autoRenderMatchThreshold?: unknown
    }
    return settingsFromSaved(parsed)
  } catch {
    return settingsFromSaved({})
  }
}

async function readConfiguredYtdlpPathLocal(lessonsDir: string): Promise<string> {
  try {
    const parsed = JSON.parse(await readFile(settingsFile(lessonsDir), 'utf8')) as { ytdlpPath?: unknown }
    return typeof parsed.ytdlpPath === 'string' ? parsed.ytdlpPath.trim() : ''
  } catch {
    return ''
  }
}

async function writeSettings(lessonsDir: string, settings: StudioSettings, ffmpegPath?: string, ytdlpPath?: string): Promise<void> {
  const priorPath = ffmpegPath ?? await readConfiguredFfmpegPath(lessonsDir)
  const priorYtdlp = ytdlpPath ?? await readConfiguredYtdlpPathLocal(lessonsDir)
  const payload = {
    ...settings,
    ...(priorPath ? { ffmpegPath: priorPath } : {}),
    ...(priorYtdlp ? { ytdlpPath: priorYtdlp } : {}),
  }
  const file = settingsFile(lessonsDir)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(payload, null, 2))
}

function browserChoice(value: string | undefined): BrowserId {
  if (isBrowserId(value)) return value
  return 'chromium'
}

function sendBytes(response: http.ServerResponse, status: number, body: Uint8Array, type: string, filename?: string) {
  response.writeHead(status, {
    'Content-Type': type,
    'Content-Length': body.length,
    ...(filename ? { 'Content-Disposition': `attachment; filename="${filename}"` } : {}),
  })
  response.end(body)
}

function readRaw(request: http.IncomingMessage, limit = 80_000_000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('Слишком большой пакет'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks)))
    request.on('error', reject)
  })
}

function readBody(request: http.IncomingMessage, limit = 32_000_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('Слишком большой запрос'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

function broadcast(current: Session, event: unknown) {
  const line = `data: ${JSON.stringify(event)}\n\n`
  current.listeners = current.listeners.filter((listener) => !listener.writableEnded)
  for (const listener of current.listeners) listener.write(line)
}

async function lessonList(lessonsDir: string) {
  await mkdir(lessonsDir, { recursive: true })
  const { readdir } = await import('node:fs/promises')
  const entries = await readdir(lessonsDir, { withFileTypes: true })
  const items = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const file = path.join(lessonsDir, entry.name, 'lesson.json')
    if (!existsSync(file)) continue
    const lesson = JSON.parse(await readFile(file, 'utf8')) as Lesson
    const pending = transcribeQueue().snapshot(lesson.id).pending
    items.push({
      id: lesson.id,
      title: lesson.title,
      description: lesson.description,
      sourceSite: lesson.sourceSite,
      screens: lesson.screens.length,
      steps: lesson.steps.length,
      autoStepRatio: lesson.meta.autoStepRatio,
      sourceKind: lesson.meta.sourceKind ?? 'recording',
      courseId: lesson.meta.courseId,
      containsSensitiveData: lesson.meta.containsSensitiveData,
      importSourceKind: lesson.meta.importSource?.kind,
      published: await isLessonPublished(lessonsDir, lesson.id),
      transcribing: pending,
      anonymizationStatus: anonymizationStatusOf(lesson),
      hasAudio: lessonHasAudio(lesson),
    })
  }
  items.sort((a, b) => a.title.localeCompare(b.title, 'ru'))
  return items
}

const STATIC_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.wav': 'audio/wav',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
  '.ico': 'image/x-icon',
}

function sendFile(response: http.ServerResponse, file: string) {
  response.writeHead(200, { 'Content-Type': STATIC_TYPES[path.extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(response)
}

function serveStatic(staticDir: string, pathname: string, response: http.ServerResponse): boolean {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname.split('?')[0] ?? '/')
  } catch {
    return false
  }
  const target = path.resolve(staticDir, '.' + (decoded === '/' ? '/index.html' : decoded))
  if (!isInsideRoot(staticDir, target)) return false
  if (existsSync(target) && statSync(target).isFile()) {
    sendFile(response, target)
    return true
  }
  const index = path.join(staticDir, 'index.html')
  if (existsSync(index)) {
    sendFile(response, index)
    return true
  }
  return false
}

export async function startStudio(options: StudioOptions): Promise<{ url: string; secret: string; close: () => Promise<void> }> {
  void refreshWhisperModelBytes()
  const lessonsDir = options.lessonsDir
  const secret = createStudioSecret()
  const pairingToken = await loadOrCreatePairingToken(path.dirname(lessonsDir))
  await mkdir(lessonsDir, { recursive: true })
  await mkdir(options.capturesDir, { recursive: true })
  await migratePlatformFile(lessonsDir)
  leftoverCachePromise = refreshLeftoverCache(path.dirname(lessonsDir))
  configureTranscribeQueue(lessonsDir)
  if (!process.env.UITRAINER_YTDLP_CACHE) {
    process.env.UITRAINER_YTDLP_CACHE = path.join(path.dirname(lessonsDir), 'ytdlp')
  }
  await startVideoSessionRuntime(lessonsDir, {
    configuredFfmpegPath: await readConfiguredFfmpegPath(lessonsDir),
  })
  let boundPort = options.port
  const bridge = new ExtensionBridge({
    capturesDir: options.capturesDir,
    pairingToken,
    port: () => boundPort,
    studioSecret: secret,
  })
  extensionBridge = bridge
  bridge.onExtensionError = (info) => {
    log.warn('Ошибка расширения браузера', info)
  }
  bridge.onLiveStep = (step) => {
    if (!session || session.source !== 'extension' || session.state === 'waiting') return
    session.steps.push(step)
    broadcast(session, { type: 'step', step })
  }
  bridge.onPausedFromExtension = (paused) => {
    if (!session || session.source !== 'extension') return
    session.paused = paused
    broadcast(session, { type: paused ? 'paused' : 'resumed', state: session.state })
  }
  bridge.onStartScreenFromExtension = (screenUrl) => {
    if (!session || session.source !== 'extension' || !screenUrl) return
    session.url = screenUrl
  }
  bridge.onStartFromExtension = async ({ tabId, title, url: tabUrl }) => {
    if (session) throw new Error('Запись уже идет')
    const prior = await readSettings(lessonsDir).catch(() => null)
    const fallbackName = (() => {
      if (tabUrl) {
        try {
          return new URL(tabUrl).hostname || 'Урок'
        } catch {
          return 'Урок'
        }
      }
      return 'Урок'
    })()
    const lessonName = (title?.trim() || fallbackName).slice(0, 80)
    const mode: 'dom' | 'screenshot' | 'auto' = 'auto'
    const autoRenderMatchThreshold = parseAutoRenderMatchThreshold(prior?.autoRenderMatchThreshold)
    try {
      const capture = await bridge.openCaptureFromExtension({
        tabId,
        lessonName,
        mode,
        autoRenderMatchThreshold,
      })
      attachExtensionSession(bridge, capture, { tabId, lessonName, mode, url: tabUrl ?? '' })
      log.info('Запись вкладки начата из расширения', { lessonId: capture.lessonId, tabId, lessonName })
      return { lessonId: capture.lessonId }
    } catch (error) {
      log.warn('Не удалось начать запись из расширения', {
        tabId,
        lessonName,
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  }
  bridge.onAbortedFromExtension = async (reason) => {
    if (!session || session.source !== 'extension') return
    const current = session
    session = null
    broadcast(current, { type: 'idle', state: 'recording' })
    await bridge.discardCapture().catch(() => undefined)
    log.warn('Старт записи из расширения отменен', { lessonId: current.lessonId, reason })
  }
  bridge.onStoppedFromExtension = () => {
    if (!session || session.source !== 'extension') return
    if (session.listeners.length > 0) {
      broadcast(session, { type: 'extension-stop' })
      return
    }
    const current = session
    session = null
    void finalizeRecordingSession(current, lessonsDir).catch((error) => {
      log.error('Не удалось завершить запись из расширения', error)
    })
  }

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (url.pathname.startsWith('/api/')) {
        await handleApi(request, response, url, options, { secret, port: boundPort, bridge })
        return
      }
      if (url.pathname.startsWith('/lessons/')) {
        let relative = ''
        try {
          relative = decodeURIComponent(url.pathname.slice('/lessons/'.length))
        } catch {
          response.writeHead(404)
          response.end('not found')
          return
        }
        const file = path.resolve(lessonsDir, relative)
        if (!isInsideRoot(lessonsDir, file) || hasDotSegment(lessonsDir, file) || !existsSync(file) || statSync(file).isDirectory()) {
          response.writeHead(404)
          response.end('not found')
          return
        }
        sendFile(response, file)
        return
      }
      if (options.staticDir) {
        if (!serveStatic(options.staticDir, url.pathname, response)) {
          response.writeHead(404)
          response.end('not found')
        }
        return
      }
      if (options.dev) {
        options.dev.middlewares(request, response, () => {
          response.writeHead(404)
          response.end('not found')
        })
        return
      }
      response.writeHead(404)
      response.end('not found')
    } catch (error) {
      if (
        error instanceof ScreenshotLessonError
        || error instanceof AnonymizerHttpError
        || error instanceof LessonSplitMergeError
        || error instanceof VideoLessonError
        || error instanceof VideoFramesError
        || error instanceof FfmpegError
        || error instanceof UrlLessonError
        || error instanceof UrlDownloadError
        || error instanceof YtdlpError
      ) {
        sendJson(response, error.status, { error: error.message, ...(error instanceof LessonSplitMergeError && error.details ? error.details : {}) })
        return
      }
      log.error('Ошибка запроса', { method: request.method, path: (request.url ?? '').split('?')[0], error })
      sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port, '127.0.0.1', () => {
      const address = server.address()
      boundPort = typeof address === 'object' && address ? address.port : options.port
      resolve()
    })
  })
  const url = `http://127.0.0.1:${boundPort}/`
  if (options.open) openBrowser(url)
  return {
    url,
    secret,
    close: async () => {
      if (session) await session.controls.stop().catch(() => undefined)
      bridge.close()
      if (extensionBridge === bridge) extensionBridge = null
      await shutdownVideoSessions()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await options.dev?.close()
    },
  }
}

function openBrowser(url: string) {
  const child = process.platform === 'win32'
    ? spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true })
    : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' })
  child.unref()
}

async function handleApi(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  url: URL,
  options: StudioOptions,
  guard: { secret: string; port: number; bridge: ExtensionBridge },
) {
  const { lessonsDir, capturesDir } = options
  if (url.pathname === '/api/presence') {
    if (handlePresence(request, response, studioVersionOf(options))) return
  }
  if (url.pathname === '/api/health') {
    if (handleHealth(request, response, studioVersionOf(options))) return
  }
  if (url.pathname.startsWith('/api/extension')) {
    if (request.method === 'POST' && url.pathname === '/api/extension/record/start') {
      if (isMutatingMethod(request.method) && rejectUnauthenticatedMutation(request, response, guard.secret)) return
      await startExtensionRecording(request, response, guard.bridge)
      return
    }
    await guard.bridge.handle(request, response, url)
    return
  }
  if (isMutatingMethod(request.method) && rejectUnauthenticatedMutation(request, response, guard.secret)) return
  if (request.method === 'GET' && url.pathname === '/api/session') {
    if (!isLoopbackHost(request.headers.host)) {
      sendJson(response, 403, { error: 'Сессия доступна только с этого компьютера' })
      return
    }
    const origin = request.headers.origin
    if (typeof origin === 'string' && origin.trim() && origin.trim().toLowerCase() !== 'null' && !isStudioLoopbackOrigin(origin, guard.port)) {
      sendJson(response, 403, { error: 'Сессия доступна только странице студии' })
      return
    }
    sendJson(response, 200, { secret: guard.secret })
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/launch-intent') {
    sendJson(response, 200, { mode: consumeCreateMode() })
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/studio-info') {
    const link = await readPlatformLink(lessonsDir)
    const platform = link ? await fetchPlatformVersion(link.server) : null
    const dataDir = path.dirname(lessonsDir)
    if (url.searchParams.get('refresh') === '1' || leftoverCache === null) {
      leftoverCachePromise = refreshLeftoverCache(dataDir)
    }
    const leftover = leftoverCache ?? (await leftoverCachePromise) ?? emptyLeftover()
    sendJson(response, 200, {
      studioVersion: studioVersionOf(options),
      studioApiVersion: STUDIO_API_VERSION,
      port: options.port,
      dataDir,
      logsDir: process.env.UITRAINER_LOG_DIR ?? '',
      modelDir: whisperModelDir(),
      browsersDir: process.env.PLAYWRIGHT_BROWSERS_PATH ?? '',
      insideOneDrive: isInsideOneDrive(dataDir),
      oneDriveWarningDismissed: Boolean(options.oneDriveWarningDismissed),
      leftoverCacheMb: leftover.mb,
      leftoverCachePath: leftover.paths.join(' и '),
      leftoverCachePaths: leftover.paths,
      platform: link
        ? {
            connected: true,
            server: link.server,
            platformVersion: platform?.platformVersion ?? null,
            apiVersion: platform?.apiVersion ?? null,
            compatible: isApiCompatible(platform?.apiVersion),
          }
        : { connected: false },
    })
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/studio-info/onedrive-dismiss') {
    options.oneDriveWarningDismissed = true
    await options.onConfigPatch?.({ oneDriveWarningDismissed: true })
    sendJson(response, 200, { ok: true })
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/settings') {
    const settings = await readSettings(lessonsDir)
    const ffmpegPath = await readConfiguredFfmpegPath(lessonsDir)
    const ytdlpPath = await readConfiguredYtdlpPathLocal(lessonsDir)
    sendJson(response, 200, {
      ...settings,
      ...(ffmpegPath ? { ffmpegPath } : {}),
      ...(ytdlpPath ? { ytdlpPath } : {}),
    })
    return
  }
  if (request.method === 'PUT' && url.pathname === '/api/settings') {
    const body = JSON.parse(await readBody(request)) as {
      browser?: string
      executablePath?: string
      autoRenderMatchThreshold?: unknown
      persistentProfile?: unknown
      profilePath?: unknown
      ffmpegPath?: unknown
      ytdlpPath?: unknown
    }
    try {
      rejectClientProfilePath(body)
    } catch (error) {
      sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
      return
    }
    // Сохранение пути браузера из формы записи не передаёт порог — тогда оставляем сохранённый.
    const prior = await readSettings(lessonsDir)
    const settings: StudioSettings = settingsFromSaved({
      browser: browserChoice(body.browser),
      executablePath: body.executablePath ?? '',
      autoRenderMatchThreshold:
        body.autoRenderMatchThreshold !== undefined ? body.autoRenderMatchThreshold : prior.autoRenderMatchThreshold,
      persistentProfile: true,
    })
    const ffmpegPath = typeof body.ffmpegPath === 'string' ? body.ffmpegPath.trim() : await readConfiguredFfmpegPath(lessonsDir)
    const ytdlpPath = typeof body.ytdlpPath === 'string' ? body.ytdlpPath.trim() : await readConfiguredYtdlpPathLocal(lessonsDir)
    await writeSettings(lessonsDir, settings, ffmpegPath, ytdlpPath)
    sendJson(response, 200, {
      ...settings,
      ...(ffmpegPath ? { ffmpegPath } : {}),
      ...(ytdlpPath ? { ytdlpPath } : {}),
    })
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/browsers') {
    sendJson(response, 200, browsersPayload())
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/browsers/install-chromium') {
    if (chromiumInstalled()) {
      chromiumInstall = { phase: 'ready', installed: true, error: '' }
      sendJson(response, 200, browsersPayload())
      return
    }
    if (chromiumInstall.phase !== 'installing') {
      chromiumInstall = { phase: 'installing', installed: false, error: '' }
      void installPlaywrightChromium()
        .then(() => {
          chromiumInstall = { phase: 'ready', installed: true, error: '' }
        })
        .catch((error) => {
          const detail = error instanceof Error ? error.message : String(error)
          chromiumInstall = {
            phase: 'error',
            installed: false,
            error: `Не удалось установить Chromium. Проверьте интернет и нажмите «Установить Chromium» ещё раз. ${detail}`,
          }
        })
    }
    sendJson(response, 200, browsersPayload())
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/whisper') {
    sendJson(response, 200, whisperStatus())
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/whisper/events') {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    response.write(`data: ${JSON.stringify(whisperStatus())}\n\n`)
    const stop = onWhisperStatus((status) => {
      if (!response.writableEnded) response.write(`data: ${JSON.stringify(status)}\n\n`)
    })
    request.on('close', stop)
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/whisper/download') {
    void downloadWhisper().catch(() => undefined)
    sendJson(response, 200, whisperStatus())
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/platform') {
    sendJson(response, 200, publicLink(await readPlatformLink(lessonsDir)))
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/platform/events') {
    subscribePlatformEvents(response)
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/platform/courses') {
    sendJson(response, 200, { courses: await listPlatformCourses(lessonsDir) })
    return
  }
  if (request.method === 'DELETE' && url.pathname === '/api/platform') {
    await forgetPlatformLink(lessonsDir)
    sendJson(response, 200, { connected: false })
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/platform/link') {
    // Задание с платформы: страница студии (в адресе server и ticket) или оболочка по ссылке uitrainer://new.
    // Пустой Origin и строка «null» уже отклонены для любого изменения.
    const body = JSON.parse(await readBody(request)) as { server?: string; ticket?: string; course?: string; mode?: string }
    if (!body.server || !body.ticket) throw new Error('Нужны server и ticket')
    const server = normalizeServer(body.server)
    const origin = request.headers.origin
    if (typeof origin !== 'string' || (!isStudioLoopbackOrigin(origin, guard.port) && new URL(origin).origin !== new URL(server).origin)) {
      sendJson(response, 403, { error: `Задание пришло со страницы ${origin ?? ''}, а сервер в нём ${server}` })
      return
    }
    const link = await exchangeTicket(lessonsDir, server, body.ticket, body.course, options.port)
    rememberCreateMode(body.mode)
    broadcastPlatformLinked()
    sendJson(response, 200, { ...publicLink(link), createMode: parseCreateMode(body.mode) })
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/lessons') {
    sendJson(response, 200, await lessonList(lessonsDir))
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/anonymizer/dictionary') {
    sendJson(response, 200, await getAnonymizerDictionary({
      lessonsDir,
      key: url.searchParams.get('key'),
    }))
    return
  }
  if (request.method === 'PUT' && url.pathname === '/api/anonymizer/dictionary') {
    sendJson(response, 200, await putAnonymizerDictionary({
      lessonsDir,
      body: parseJsonBody(await readBody(request)),
    }))
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/lessons/merge/preview') {
    const body = parseMergeBody(parseJsonBody(await readBody(request)), true)
    sendJson(response, 200, await previewMerge(lessonsDir, body.lessonIds))
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/lessons/merge') {
    const body = parseMergeBody(parseJsonBody(await readBody(request)))
    sendJson(response, 200, await mergeLessonsOnDisk({
      lessonsDir,
      lessonIds: body.lessonIds,
      title: body.title,
      courseId: body.courseId,
    }))
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/video-sessions/ytdlp') {
    const availability = await ytdlpAvailabilityForStudio()
    sendJson(response, 200, {
      available: availability.available,
      ytdlp: {
        found: availability.ytdlp.found,
        version: availability.ytdlp.version,
        source: availability.ytdlp.source,
      },
      configuredPathSet: Boolean(availability.configuredPath),
      configuredPathFound: availability.configuredPathFound,
    })
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/video-sessions/ffmpeg') {
    const availability = await ffmpegAvailabilityForStudio()
    sendJson(response, 200, {
      available: availability.available,
      ffmpeg: {
        found: availability.ffmpeg.found,
        version: availability.ffmpeg.version,
        source: availability.ffmpeg.source,
      },
      ffprobe: {
        found: availability.ffprobe.found,
        version: availability.ffprobe.version,
        source: availability.ffprobe.source,
      },
      configuredPathSet: Boolean(availability.configuredPath),
      configuredPathFound: availability.configuredPathFound,
    })
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/video-sessions') {
    const created = await createVideoSessionFromRequest(request, url)
    sendJson(response, 201, created)
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/video-sessions/from-url') {
    const created = await startVideoSessionFromUrl(JSON.parse(await readBody(request, 1_000_000)))
    sendJson(response, 202, created)
    return
  }
  const videoSessionMatch = url.pathname.match(/^\/api\/video-sessions\/([^/]+)(?:\/(.*))?$/)
  if (videoSessionMatch) {
    let sessionId = ''
    try {
      sessionId = decodeURIComponent(videoSessionMatch[1] ?? '')
    } catch {
      sendJson(response, 400, { error: 'Некорректный идентификатор сессии' })
      return
    }
    if (sessionId === 'ffmpeg' || sessionId === 'ytdlp' || sessionId === 'from-url') {
      sendJson(response, 404, { error: 'Не найдено' })
      return
    }
    if (!isVideoSessionId(sessionId)) {
      sendJson(response, 400, { error: 'Некорректный идентификатор сессии' })
      return
    }
    const rest = videoSessionMatch[2] ?? ''
    if (request.method === 'GET' && rest === '') {
      sendJson(response, 200, getVideoSession(sessionId))
      return
    }
    if (request.method === 'GET' && rest === 'frame') {
      const rawT = url.searchParams.get('t')
      const tMs = rawT === null || rawT === '' ? 0 : Number(rawT)
      const processed = url.searchParams.get('processed') === '1' || url.searchParams.get('processed') === 'true'
      const cropRaw = url.searchParams.get('crop')
      const masksRaw = url.searchParams.get('masks')
      let crop: unknown
      let masks: unknown
      try {
        crop = cropRaw ? JSON.parse(cropRaw) as unknown : undefined
        masks = masksRaw ? JSON.parse(masksRaw) as unknown : undefined
      } catch {
        sendJson(response, 400, { error: 'Некорректные параметры crop/masks' })
        return
      }
      const preview = await extractPreviewFrame(sessionId, tMs, {
        processed,
        crop,
        masks,
        format: processed ? 'png' : 'jpeg',
      })
      sendBytes(response, 200, preview.bytes, preview.contentType)
      return
    }
    if (request.method === 'POST' && rest === 'frame') {
      const body = JSON.parse(await readBody(request, 1_000_000)) as {
        tMs?: unknown
        t?: unknown
        crop?: unknown
        masks?: unknown
        format?: unknown
      }
      const tMs = Number(body.tMs ?? body.t ?? 0)
      const format = body.format === 'jpeg' ? 'jpeg' : 'png'
      const preview = await extractPreviewFrame(sessionId, tMs, {
        processed: true,
        crop: body.crop,
        masks: body.masks,
        format,
      })
      sendBytes(response, 200, preview.bytes, preview.contentType)
      return
    }
    const extractedFrameMatch = rest.match(/^frames\/([0-9]+)$/)
    if (request.method === 'GET' && extractedFrameMatch) {
      const index = Number.parseInt(extractedFrameMatch[1] ?? '', 10)
      const png = await readExtractedFrame(sessionId, index)
      sendBytes(response, 200, png, 'image/png')
      return
    }
    if (request.method === 'POST' && rest === 'slice') {
      const started = startVideoSlice(sessionId, JSON.parse(await readBody(request, 1_000_000)))
      sendJson(response, 202, started)
      return
    }
    if (request.method === 'POST' && rest === 'cancel') {
      sendJson(response, 200, cancelVideoSlice(sessionId))
      return
    }
    if (request.method === 'GET' && rest === 'events') {
      response.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })
      const stop = subscribeVideoSessionEvents(sessionId, (event) => {
        if (!response.writableEnded) response.write(`data: ${JSON.stringify(event)}\n\n`)
      })
      request.on('close', stop)
      return
    }
    if (request.method === 'POST' && rest === 'lesson') {
      const lesson = await createLessonFromVideoSession(
        sessionId,
        lessonsDir,
        JSON.parse(await readBody(request, 1_000_000)),
      )
      sendJson(response, 201, lesson)
      return
    }
    if (request.method === 'DELETE' && rest === '') {
      await deleteVideoSession(sessionId)
      sendJson(response, 200, { ok: true })
      return
    }
  }
  if (request.method === 'POST' && url.pathname === '/api/lessons/from-screenshots') {
    const form = await readMultipart(request)
    const lesson = await handleCreateFromScreenshotsMultipart(lessonsDir, form)
    sendJson(response, 201, lesson)
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/lessons/from-screenshots-url') {
    const lesson = await createLessonFromScreenshotUrls(lessonsDir, JSON.parse(await readBody(request, 1_000_000)))
    sendJson(response, 201, lesson)
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/import') {
    const lesson = await importLessonPackage(new Uint8Array(await readRaw(request)), lessonsDir)
    await writeCatalog(lessonsDir)
    sendJson(response, 200, { id: lesson.id, title: lesson.title })
    return
  }
  const lessonMatch = url.pathname.match(/^\/api\/lessons\/([a-z0-9-]+)(.*)$/)
  if (lessonMatch) {
    const id = lessonMatch[1] ?? ''
    const rest = lessonMatch[2] ?? ''
    if (request.method === 'GET' && rest === '') {
      sendJson(response, 200, JSON.parse(await readFile(lessonFile(lessonsDir, id), 'utf8')))
      return
    }
    if (request.method === 'GET' && rest === '/anonymize/scan') {
      sendJson(response, 200, await scanAnonymizeLesson({ lessonsDir, capturesDir, lessonId: id }))
      return
    }
    if (request.method === 'POST' && rest === '/anonymize/occurrences') {
      sendJson(response, 200, await findAnonymizeOccurrences({
        lessonsDir,
        lessonId: id,
        body: parseJsonBody(await readBody(request)),
      }))
      return
    }
    if (request.method === 'POST' && rest === '/anonymize/suggest') {
      sendJson(response, 200, await suggestAnonymizeValues({
        lessonsDir,
        lessonId: id,
        body: parseJsonBody(await readBody(request)),
      }))
      return
    }
    if (request.method === 'POST' && rest === '/anonymize/preview') {
      sendJson(response, 200, await previewAnonymizeLesson({
        lessonsDir,
        lessonId: id,
        body: parseJsonBody(await readBody(request)),
      }))
      return
    }
    if (request.method === 'POST' && rest === '/anonymize/apply') {
      sendJson(response, 200, await applyAnonymizeLesson({
        lessonsDir,
        capturesDir,
        lessonId: id,
        body: parseJsonBody(await readBody(request)),
      }))
      return
    }
    if (request.method === 'POST' && rest === '/anonymize/mark-clean') {
      sendJson(response, 200, await markLessonClean({ lessonsDir, lessonId: id }))
      return
    }
    if (request.method === 'GET' && rest === '/package') {
      const bytes = await exportLessonPackage(path.join(lessonsDir, id))
      sendBytes(response, 200, bytes, 'application/zip', `${id}.lesson.zip`)
      return
    }
    if (request.method === 'POST' && rest === '/publish') {
      const published = await publishLesson(lessonsDir, id)
      if (published.status === 'PUBLISHED') await markLessonPublished(lessonsDir, id)
      sendJson(response, 200, published)
      return
    }
    if (request.method === 'POST' && rest === '/split') {
      const body = parseSplitBody(parseJsonBody(await readBody(request)))
      sendJson(response, 200, await splitLessonOnDisk({
        lessonsDir,
        lessonId: id,
        boundaries: body.boundaries,
        titles: body.titles,
        replaceOriginal: body.replaceOriginal,
      }))
      return
    }
    if (request.method === 'PUT' && rest === '') {
      const parsed = parseLesson(JSON.parse(await readBody(request)))
      if (parsed.id !== id) throw new Error('Идентификатор урока менять нельзя')
      if (parsed.meta.sourceKind === 'screenshots') {
        parsed.steps.forEach((step, index) => {
          step.index = index
        })
        relinkScreenshotSteps(parsed.steps)
        const screensById = new Map(parsed.screens.map((screen) => [screen.id, screen]))
        const ordered = parsed.steps
          .map((step) => screensById.get(step.screenId))
          .filter((screen): screen is NonNullable<typeof screen> => !!screen)
        const leftover = parsed.screens.filter((screen) => !ordered.some((item) => item.id === screen.id))
        parsed.screens = [...ordered, ...leftover]
        if (parsed.screens[0]) parsed.viewport = { ...parsed.screens[0].viewport }
      }
      await withLessonLock(id, async () => {
        await writeLessonAtomic(lessonFile(lessonsDir, id), parsed)
      })
      await writeCatalog(lessonsDir)
      sendJson(response, 200, parsed)
      return
    }
    if (request.method === 'DELETE' && rest === '') {
      await rm(path.join(lessonsDir, id), { recursive: true, force: true })
      await writeCatalog(lessonsDir)
      sendJson(response, 200, { ok: true })
      return
    }
    if (request.method === 'POST' && rest === '/attachments') {
      const form = await readMultipart(request)
      const uploaded = form.get('file')
      if (!(uploaded instanceof File)) throw new Error('Нужен файл вложения')
      const bytes = Buffer.from(await uploaded.arrayBuffer())
      sendJson(response, 200, await attachLessonFile(lessonsDir, id, uploaded.name, bytes, uploaded.type || undefined))
      return
    }
    const attachmentDeleteMatch = rest.match(/^\/attachments\/([^/]+)$/)
    if (request.method === 'DELETE' && attachmentDeleteMatch) {
      let attachmentId = ''
      try {
        attachmentId = decodeURIComponent(attachmentDeleteMatch[1] ?? '')
      } catch {
        sendJson(response, 400, { error: 'Некорректный идентификатор вложения' })
        return
      }
      sendJson(response, 200, await removeLessonAttachment(lessonsDir, id, attachmentId))
      return
    }
    const audioMatch = rest.match(/^\/steps\/([^/]+)\/audio$/)
    if (request.method === 'POST' && audioMatch) {
      const stepId = decodeURIComponent(audioMatch[1] ?? '')
      sendJson(response, 200, await attachStepAudio(lessonsDir, id, stepId, await readRaw(request)))
      return
    }
    const transcribeMatch = rest.match(/^\/steps\/([^/]+)\/transcribe$/)
    if (request.method === 'POST' && transcribeMatch) {
      const stepId = decodeURIComponent(transcribeMatch[1] ?? '')
      const file = lessonFile(lessonsDir, id)
      const lesson = parseLesson(JSON.parse(await readFile(file, 'utf8')))
      const step = lesson.steps.find((item) => item.id === stepId)
      if (!step?.audio) throw new Error('У шага нет аудио')
      await transcribeQueue().enqueue({
        lessonId: id,
        stepId,
        wavPath: path.join(lessonsDir, id, step.audio),
        force: true,
        front: true,
      })
      sendJson(response, 202, { queued: true })
      return
    }
    if (request.method === 'POST' && rest === '/transcribe-missing') {
      const count = await transcribeQueue().enqueueMissing(id)
      sendJson(response, 202, { queued: count })
      return
    }
    if (request.method === 'GET' && rest === '/transcription') {
      sendJson(response, 200, transcribeQueue().snapshot(id))
      return
    }
    if (request.method === 'POST' && rest === '/screens') {
      const form = await readMultipart(request)
      const lesson = await handleAddScreensMultipart(lessonsDir, id, form)
      sendJson(response, 200, lesson)
      return
    }
    const screenImageMatch = rest.match(/^\/screens\/([^/]+)\/image$/)
    if (request.method === 'PUT' && screenImageMatch) {
      let screenId = ''
      try {
        screenId = decodeURIComponent(screenImageMatch[1] ?? '')
      } catch {
        sendJson(response, 400, { error: 'Некорректный идентификатор экрана' })
        return
      }
      const form = await readMultipart(request)
      const lesson = await handleReplaceScreenMultipart(lessonsDir, id, screenId, form)
      sendJson(response, 200, lesson)
      return
    }
    const screenDeleteMatch = rest.match(/^\/screens\/([^/]+)$/)
    if (request.method === 'DELETE' && screenDeleteMatch) {
      let screenId = ''
      try {
        screenId = decodeURIComponent(screenDeleteMatch[1] ?? '')
      } catch {
        sendJson(response, 400, { error: 'Некорректный идентификатор экрана' })
        return
      }
      const lesson = await deleteScreenshotScreen(lessonsDir, id, screenId)
      sendJson(response, 200, lesson)
      return
    }
  }
  if (request.method === 'GET' && url.pathname === '/api/transcribe/events') {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    const stop = transcribeQueue().onEvent((event) => {
      if (!response.writableEnded) response.write(`data: ${JSON.stringify(event)}\n\n`)
    })
    request.on('close', stop)
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/export') {
    const body = JSON.parse(await readBody(request)) as { ids?: string[] }
    const outFile = path.join(lessonsDir, 'trainer.html')
    const packed = await packHtml({ lessonsDir, outFile, ids: body.ids })
    sendJson(response, 200, { file: 'trainer.html', bytes: packed.bytes, ids: packed.ids })
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/record/state') {
    if (!session) {
      sendJson(response, 200, {
        active: false,
        lastCompletedLessonId: lastCompletedLesson?.id ?? null,
        lastCompletedAt: lastCompletedLesson?.completedAt ?? null,
      })
      return
    }
    sendJson(response, 200, {
      active: true,
      source: session.source ?? 'launch',
      state: session.state,
      paused: session.paused,
      lessonName: session.lessonName,
      lessonId: session.lessonId,
      url: session.url,
      mode: session.mode,
      stepCount: session.steps.length,
      lastCompletedLessonId: lastCompletedLesson?.id ?? null,
      lastCompletedAt: lastCompletedLesson?.completedAt ?? null,
    })
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/record/events') {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    if (!session) {
      response.write(`data: ${JSON.stringify({ type: 'idle' })}\n\n`)
    } else {
      const type = session.state === 'waiting' ? 'waiting' : 'ready'
      response.write(`data: ${JSON.stringify({ type, steps: session.steps, paused: session.paused, state: session.state })}\n\n`)
      session.listeners.push(response)
    }
    request.on('close', () => {
      if (!session) return
      session.listeners = session.listeners.filter((item) => item !== response)
    })
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/record/start') {
    if (session) throw new Error('Запись уже идёт')
    const body = JSON.parse(await readBody(request)) as {
      url?: string
      lessonName?: string
      mode?: 'dom' | 'screenshot' | 'auto'
      autoRenderMatchThreshold?: unknown
      browser?: string
      executablePath?: string
      waitForStart?: unknown
      persistentProfile?: unknown
      profilePath?: unknown
    }
    const normalized = normalizeStudioStartUrl(body.url ?? '')
    if ('error' in normalized) {
      sendJson(response, 400, { error: normalized.error })
      return
    }
    let settings: StudioSettings
    try {
      const prior = await readSettings(lessonsDir)
      const resolved = resolveRecordingRequest(body, prior)
      settings = {
        ...resolved,
        persistentProfile: true,
        autoRenderMatchThreshold: parseAutoRenderMatchThreshold(
          body.autoRenderMatchThreshold !== undefined ? body.autoRenderMatchThreshold : prior.autoRenderMatchThreshold,
        ),
      }
    } catch (error) {
      sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
      return
    }
    await writeSettings(lessonsDir, settings)
    const launch = assertRecordingBrowser(settings.browser, settings.executablePath)
    const lessonName = body.lessonName?.trim()
      || (normalized.url === 'about:blank' ? 'Урок' : new URL(normalized.url).hostname)
    const waitForStart = body.waitForStart !== false
    const persistentProfile = true
    const startedAt = Date.now()
    log.info('Старт записи', { url: normalized.url, browser: launch.channel ?? launch.executablePath, lessonName, waitForStart, persistentProfile })
    try {
    const lessonId = await openRecording({
      url: normalized.url,
      lessonName,
      mode: body.mode ?? 'auto',
      autoRenderMatchThreshold: settings.autoRenderMatchThreshold,
      launch,
      capturesDir,
      listeners: [],
      event: 'ready',
      waitForStart,
      persistentProfile,
      profileDir: persistentProfile ? studioBrowserProfileDir(path.dirname(lessonsDir)) : undefined,
    })
    sendJson(response, 200, { ok: true, lessonId })
    log.info('Запись открыта', { lessonId, ms: Date.now() - startedAt })
    } catch (error) {
      log.error('Не удалось начать запись', error)
      throw error
    }
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/record/tabs') {
    if (!session) {
      sendJson(response, 409, { error: 'Браузер ещё не открыт' })
      return
    }
    const tabs = await session.controls.listTabs()
    sendJson(response, 200, { tabs, state: session.state })
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/record/begin') {
    const raw = await readBody(request)
    const body = raw.trim() ? JSON.parse(raw) as { tabId?: unknown; executablePath?: unknown; profilePath?: unknown } : {}
    try {
      rejectClientProfilePath(body)
      rejectClientExecutablePath(body)
    } catch (error) {
      sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
      return
    }
    if (!session) throw new Error('Запись не идёт')
    const tabId = typeof body.tabId === 'string' ? body.tabId : undefined
    await session.controls.beginRecording(tabId)
    session.state = 'recording'
    session.paused = false
    broadcast(session, { type: 'recording', state: 'recording', steps: session.steps, paused: false })
    sendJson(response, 200, { ok: true })
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/record/pause') {
    if (!session) throw new Error('Запись не идёт')
    if (session.state === 'waiting') {
      sendJson(response, 409, { error: 'Сначала начните запись' })
      return
    }
    session.paused = true
    session.controls.setPaused(true)
    if (session.source === 'extension') guard.bridge.setPaused(true)
    broadcast(session, { type: 'paused', state: session.state })
    sendJson(response, 200, { ok: true })
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/record/resume') {
    if (!session) throw new Error('Запись не идёт')
    if (session.state === 'waiting') {
      sendJson(response, 409, { error: 'Сначала начните запись' })
      return
    }
    session.paused = false
    session.controls.setPaused(false)
    if (session.source === 'extension') guard.bridge.setPaused(false)
    broadcast(session, { type: 'resumed', state: session.state })
    sendJson(response, 200, { ok: true })
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/record/profile/reset') {
    if (session) {
      sendJson(response, 409, { error: 'Нельзя сбросить сессию браузера во время записи' })
      return
    }
    await rm(studioBrowserProfileDir(path.dirname(lessonsDir)), { recursive: true, force: true })
    sendJson(response, 200, { ok: true })
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/record/stop') {
    if (!session) throw new Error('Запись не идёт')
    const current = session
    session = null
    if (current.state === 'waiting') {
      broadcast(current, { type: 'idle', state: 'waiting' })
      await current.controls.stop()
      await current.done.catch(() => undefined)
      await rm(path.join(capturesDir, current.lessonId), { recursive: true, force: true })
      sendJson(response, 200, { cancelled: true })
      return
    }
    broadcast(current, { type: 'stopping' })
    const lesson = await finalizeRecordingSession(current, lessonsDir)
    sendJson(response, 200, { id: lesson.id, steps: lesson.steps.map(summarizeStep) })
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/record/reset') {
    if (!session) throw new Error('Запись не идёт')
    const current = session
    session = null
    broadcast(current, { type: 'reset', steps: [] })
    for (const listener of current.listeners) {
      if (!listener.writableEnded) listener.end()
    }
    current.listeners = []
    await current.controls.stop()
    await current.done.catch(() => undefined)
    await rm(path.join(capturesDir, current.lessonId), { recursive: true, force: true })
    if (current.source === 'extension') {
      if (current.tabId == null) throw new Error('Вкладка записи уже закрыта')
      const capture = await guard.bridge.startRecording({
        tabId: current.tabId,
        lessonName: current.lessonName,
        mode: current.mode,
        autoRenderMatchThreshold: current.autoRenderMatchThreshold,
      })
      let resolveDone: (dir: string) => void = () => undefined
      let rejectDone: (error: unknown) => void = () => undefined
      const done = new Promise<string>((resolve, reject) => {
        resolveDone = resolve
        rejectDone = reject
      })
      session = {
        controls: {
          stop: async () => {
            try {
              const dir = guard.bridge.capture ? await guard.bridge.stopCapture() : capture.captureDir
              resolveDone(dir)
            } catch (error) {
              rejectDone(error)
              throw error
            }
          },
          setPaused: (paused) => {
            guard.bridge.setPaused(paused)
          },
          undoLast: async () => {
            const result = guard.bridge.capture ? await guard.bridge.capture.undoLast() : { undone: false, removedScreenId: null }
            return { ...result, recapturedScreenId: null }
          },
          beginRecording: async () => undefined,
          listTabs: async () => {
            const tabs = await guard.bridge.requestTabs()
            return tabs.filter((tab) => tab.recordable).map((tab) => ({ id: tab.id, title: tab.title, url: tab.url }))
          },
        },
        done,
        steps: [],
        listeners: current.listeners,
        paused: false,
        state: 'recording',
        waitForStart: false,
        persistentProfile: false,
        launch: {},
        url: capture.screens[0]?.url ?? current.url,
        lessonName: current.lessonName,
        mode: current.mode,
        autoRenderMatchThreshold: current.autoRenderMatchThreshold,
        lessonId: capture.lessonId,
        source: 'extension',
        tabId: current.tabId,
      }
      broadcast(session, { type: 'reset', steps: [], paused: false, state: 'recording' })
      sendJson(response, 200, { ok: true, lessonId: capture.lessonId })
      return
    }
    const lessonId = await openRecording({
      url: current.url,
      lessonName: current.lessonName,
      mode: current.mode,
      autoRenderMatchThreshold: current.autoRenderMatchThreshold,
      launch: current.launch,
      capturesDir,
      listeners: [],
      event: 'reset',
      waitForStart: current.waitForStart,
      persistentProfile: true,
      profileDir: studioBrowserProfileDir(path.dirname(lessonsDir)),
    })
    sendJson(response, 200, { ok: true, lessonId })
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/record/undo') {
    if (!session) throw new Error('Запись не идёт')
    const result = session.source === 'extension' && guard.bridge.capture
      ? await guard.bridge.capture.undoLast().then((value) => ({ ...value, recapturedScreenId: null }))
      : await session.controls.undoLast()
    if (result.undone) session.steps.pop()
    broadcast(session, {
      type: 'undo',
      steps: session.steps,
      removedScreenId: result.removedScreenId,
      recapturedScreenId: result.recapturedScreenId,
    })
    sendJson(response, 200, { ok: true, undone: result.undone, steps: session.steps })
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/record/recoveries') {
    sendJson(response, 200, await listInterruptedCaptures(capturesDir, session?.lessonId ?? null))
    return
  }
  const recoveryMatch = url.pathname.match(/^\/api\/record\/recoveries\/([^/]+)(\/restore)?$/)
  if (recoveryMatch) {
    let id = ''
    try {
      id = decodeURIComponent(recoveryMatch[1] ?? '')
    } catch {
      sendJson(response, 400, { error: 'Некорректный идентификатор записи' })
      return
    }
    const action = recoveryMatch[2] ?? ''
    const recordingActive = session !== null
    try {
      if (request.method === 'POST' && action === '/restore') {
        const lesson = await restoreInterruptedCapture({ capturesDir, lessonsDir, id, recordingActive })
        sendJson(response, 200, {
          id: lesson.id,
          title: lesson.title,
          screens: lesson.screens.length,
          steps: lesson.steps.length,
        })
        return
      }
      if (request.method === 'DELETE' && action === '') {
        await discardInterruptedCapture(capturesDir, id, recordingActive)
        sendJson(response, 200, { ok: true })
        return
      }
    } catch (error) {
      if (error instanceof RecoveryHttpError || error instanceof AnonymizerHttpError) {
        sendJson(response, error.status, { error: error.message })
        return
      }
      throw error
    }
  }
  sendJson(response, 404, { error: 'Неизвестный запрос' })
}

async function startExtensionRecording(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  bridge: ExtensionBridge,
): Promise<void> {
  if (session) {
    sendJson(response, 409, { error: 'Запись уже идёт' })
    return
  }
  const body = JSON.parse(await readBody(request)) as {
    tabId?: unknown
    lessonName?: string
    mode?: 'dom' | 'screenshot' | 'auto'
    autoRenderMatchThreshold?: unknown
  }
  const tabId = Number(body.tabId)
  if (!Number.isInteger(tabId) || tabId < 0) {
    sendJson(response, 400, { error: 'Выберите вкладку' })
    return
  }
  const lessonName = body.lessonName?.trim() || 'Урок'
  const mode = body.mode === 'dom' || body.mode === 'screenshot' || body.mode === 'auto' ? body.mode : 'auto'
  try {
    const capture = await bridge.startRecording({
      tabId,
      lessonName,
      mode,
      autoRenderMatchThreshold: parseAutoRenderMatchThreshold(body.autoRenderMatchThreshold),
    })
    attachExtensionSession(bridge, capture, {
      tabId,
      lessonName,
      mode,
      url: capture.screens[0]?.url ?? '',
    })
    sendJson(response, 200, { ok: true, lessonId: capture.lessonId })
    log.info('Запись вкладки открыта', { lessonId: capture.lessonId, tabId })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log.warn('Не удалось начать запись вкладки через расширение', { tabId, lessonName, error: message })
    sendJson(response, 409, { error: message })
  }
}

function attachExtensionSession(
  bridge: ExtensionBridge,
  capture: NonNullable<ExtensionBridge['capture']>,
  meta: { tabId: number; lessonName: string; mode: 'dom' | 'screenshot' | 'auto'; url: string },
): void {
  let resolveDone: (dir: string) => void = () => undefined
  let rejectDone: (error: unknown) => void = () => undefined
  const done = new Promise<string>((resolve, reject) => {
    resolveDone = resolve
    rejectDone = reject
  })
  session = {
    controls: {
      stop: async () => {
        try {
          const dir = bridge.capture ? await bridge.stopCapture() : capture.captureDir
          resolveDone(dir)
        } catch (error) {
          rejectDone(error)
          throw error
        }
      },
      setPaused: (paused) => {
        bridge.setPaused(paused)
      },
      undoLast: async () => {
        const result = bridge.capture ? await bridge.capture.undoLast() : { undone: false, removedScreenId: null }
        return { ...result, recapturedScreenId: null }
      },
      beginRecording: async () => undefined,
      listTabs: async () => {
        const tabs = await bridge.requestTabs()
        return tabs.filter((tab) => tab.recordable).map((tab) => ({ id: tab.id, title: tab.title, url: tab.url }))
      },
    },
    done,
    steps: [],
    listeners: [],
    paused: false,
    state: 'recording',
    waitForStart: false,
    persistentProfile: false,
    launch: {},
    url: meta.url,
    lessonName: meta.lessonName,
    mode: meta.mode,
    autoRenderMatchThreshold: capture.autoRenderMatchThreshold,
    lessonId: capture.lessonId,
    source: 'extension',
    tabId: meta.tabId,
  }
  broadcast(session, { type: 'ready', steps: [], paused: false, state: 'recording' })
}

async function finalizeRecordingSession(current: Session, lessonsDir: string): Promise<Lesson> {
  const startedAt = Date.now()
  log.info('Стоп записи', { lessonId: current.lessonId, url: current.url })
  await current.controls.stop()
  const captureDir = await current.done
  const preview = await serveLessons(lessonsDir)
  const browser = await launchHeadless(current.launch)
  let lesson: Lesson
  try {
    lesson = await buildCapture(captureDir, browser, preview.url, lessonsDir)
    await writeCatalog(lessonsDir)
    log.info('Сборка урока', {
      lessonId: lesson.id,
      screens: lesson.screens.length,
      steps: lesson.steps.length,
      ms: Date.now() - startedAt,
      warnings: lesson.meta.warnings,
    })
  } finally {
    await browser.close()
    await preview.close()
  }
  lastCompletedLesson = { id: lesson.id, completedAt: Date.now() }
  return lesson
}

async function openRecording(input: {
  url: string
  lessonName: string
  mode: 'dom' | 'screenshot' | 'auto'
  autoRenderMatchThreshold?: number
  launch: BrowserLaunch
  capturesDir: string
  listeners: http.ServerResponse[]
  event: 'ready' | 'reset'
  waitForStart: boolean
  persistentProfile: boolean
  profileDir?: string
}): Promise<string> {
  const lessonId = lessonIdFromName(input.lessonName)
  let controls: RecordingControls | null = null
  const ready = new Promise<void>((resolve, reject) => {
    const done = recordInteractive({
      url: input.url,
      lessonName: input.lessonName,
      lessonId,
      mode: input.mode,
      autoRenderMatchThreshold: input.autoRenderMatchThreshold,
      capturesDir: input.capturesDir,
      headless: process.env.UITRAINER_HEADLESS === '1',
      channel: input.launch.channel,
      executablePath: input.launch.executablePath,
      waitForStart: input.waitForStart,
      persistentProfile: input.persistentProfile,
      profileDir: input.profileDir,
      onAction: (action) => {
        if (!session || session.state === 'waiting') return
        const step: LiveStep = {
          id: `live-${session.steps.length + 1}`,
          label: action.label,
          kind: action.kind,
          value: action.value,
          at: Date.now(),
        }
        session.steps.push(step)
        broadcast(session, { type: 'step', step })
      },
      onSession: (value) => {
        controls = value
        const state: SessionState = input.waitForStart ? 'waiting' : 'recording'
        session = {
          controls: value,
          done,
          steps: [],
          listeners: input.listeners,
          paused: false,
          state,
          waitForStart: input.waitForStart,
          persistentProfile: input.persistentProfile,
          launch: input.launch,
          url: input.url,
          lessonName: input.lessonName,
          mode: input.mode,
          autoRenderMatchThreshold:
            input.autoRenderMatchThreshold ?? settingsFromSaved({}).autoRenderMatchThreshold,
          lessonId,
          source: 'playwright',
        }
        const type = state === 'waiting' ? 'waiting' : input.event
        broadcast(session, { type, steps: [], paused: false, state })
        resolve()
      },
    })
    done.then(() => {
      if (!session || session.done !== done || session.state !== 'waiting') return
      const current = session
      session = null
      broadcast(current, { type: 'idle', state: 'waiting' })
      for (const listener of current.listeners) {
        if (!listener.writableEnded) listener.end()
      }
    }, () => undefined)
    done.catch((error: unknown) => {
      if (!controls) reject(error)
    })
  })
  await ready
  return lessonId
}

function summarizeStep(step: LessonStep) {
  return { id: step.id, instruction: step.instruction, action: step.action }
}

type LeftoverCache = { mb: number; paths: string[] }

let leftoverCache: LeftoverCache | null = null
let leftoverCachePromise: Promise<LeftoverCache> = Promise.resolve({ mb: 0, paths: [] })

function emptyLeftover(): LeftoverCache {
  return { mb: 0, paths: [] }
}

function isExternalCachePath(dir: string, envName: 'UITRAINER_MODEL_DIR' | 'PLAYWRIGHT_BROWSERS_PATH'): boolean {
  const env = process.env[envName]
  if (!env) return false
  return path.resolve(dir) === path.resolve(env)
}

async function dirSize(dir: string): Promise<number> {
  try {
    const info = await stat(dir)
    if (!info.isDirectory()) return 0
  } catch {
    return 0
  }
  let total = 0
  try {
    for (const name of await readdir(dir)) {
      const full = path.join(dir, name)
      try {
        const info = await stat(full)
        total += info.isDirectory() ? await dirSize(full) : info.size
      } catch {
        /* пропускаем недоступные файлы */
      }
    }
  } catch {
    return 0
  }
  return total
}

async function refreshLeftoverCache(dataDir: string): Promise<LeftoverCache> {
  const modelsDir = path.join(dataDir, 'models')
  const browsersDir = path.join(dataDir, 'playwright-browsers')
  const modelsSize = isExternalCachePath(modelsDir, 'UITRAINER_MODEL_DIR') ? 0 : await dirSize(modelsDir)
  const browsersSize = isExternalCachePath(browsersDir, 'PLAYWRIGHT_BROWSERS_PATH') ? 0 : await dirSize(browsersDir)
  const paths: string[] = []
  if (modelsSize > 0) paths.push(modelsDir)
  if (browsersSize > 0) paths.push(browsersDir)
  leftoverCache = { mb: Math.round((modelsSize + browsersSize) / (1024 * 1024)), paths }
  return leftoverCache
}

function installPlaywrightChromium(): Promise<void> {
  const require = createRequire(typeof __filename === 'string' ? __filename : import.meta.url)
  const cli = path.join(path.dirname(require.resolve('playwright/package.json')), 'cli.js')
  const node = process.env.ELECTRON_RUN_AS_NODE === '1' ? process.execPath : process.execPath
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: process.versions.electron ? '1' : process.env.ELECTRON_RUN_AS_NODE ?? '' }
  return new Promise((resolve, reject) => {
    const child = spawn(node, [cli, 'install', 'chromium'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout?.on('data', (chunk: Buffer) => log.info(`Chromium: ${chunk.toString().trim()}`))
    child.stderr?.on('data', (chunk: Buffer) => log.warn(`Chromium: ${chunk.toString().trim()}`))
    child.on('error', reject)
    child.on('exit', (code) => {
      log.info('Установка Chromium завершена', { code })
      if (code === 0) resolve()
      else reject(new Error('Не удалось скачать Chromium'))
    })
  })
}
