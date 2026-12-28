import type http from 'node:http'
import { randomBytes } from 'node:crypto'
import { parseAutoRenderMatchThreshold } from '../../shared/lesson.ts'
import { lessonIdFromName } from '../capture/interactive.ts'
import { sendJson } from './presence.ts'
import {
  EXTENSION_PAIRING_HEADER,
  isExtensionOrigin,
  pairingFromRequest,
  pairingMatches,
  rejectNonLoopback,
} from './extensionAuth.ts'
import { ExtensionCaptureSession, type IncomingEvent, type IncomingScreen } from './extensionCapture.ts'
import { describeExtensionTab, type ExtensionTab } from './extensionTabs.ts'
import { isStudioLoopbackOrigin, rejectUnauthenticatedMutation } from './localAuth.ts'

export type ExtensionCommand =
  | { id: string; type: 'listTabs' }
  | { id: string; type: 'start'; tabId: number; sessionId: string }
  | { id: string; type: 'stop' }
  | { id: string; type: 'pause' }
  | { id: string; type: 'resume' }
  | { id: string; type: 'ping' }

type Waiter = {
  resolve: (commands: ExtensionCommand[]) => void
  timer: NodeJS.Timeout
}

type Pending<T> = {
  resolve: (value: T) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

export type ExtensionBridgeOptions = {
  capturesDir: string
  pairingToken: string
  port: () => number
  studioSecret: string
}

const CONNECTED_MS = 45_000
const COMMAND_WAIT_MS = 20_000
const REPLY_WAIT_MS = 12_000

export class ExtensionBridge {
  readonly pairingToken: string
  private readonly capturesDir: string
  private readonly port: () => number
  private readonly studioSecret: string
  private lastSeen = 0
  private polling = false
  private commands: ExtensionCommand[] = []
  private waiters: Waiter[] = []
  private tabs: ExtensionTab[] = []
  private tabWaiters: Array<Pending<ExtensionTab[]>> = []
  private startWaiters: Array<Pending<IncomingScreen>> = []
  capture: ExtensionCaptureSession | null = null
  recordingTabId: number | null = null
  onLiveStep: ((step: { id: string; label: string; kind: string; value: string; at: number }) => void) | null = null
  onStoppedFromExtension: (() => void) | null = null
  onPausedFromExtension: ((paused: boolean) => void) | null = null
  onStartFromExtension: ((input: { tabId: number; title?: string; url?: string }) => Promise<{ lessonId: string }>) | null = null
  onAbortedFromExtension: ((reason: string) => Promise<void> | void) | null = null
  onStartScreenFromExtension: ((url: string) => void) | null = null
  onExtensionError: ((info: { message: string; phase?: string; tabId?: number }) => void) | null = null

  constructor(options: ExtensionBridgeOptions) {
    this.capturesDir = options.capturesDir
    this.pairingToken = options.pairingToken
    this.port = options.port
    this.studioSecret = options.studioSecret
  }

  connected(): boolean {
    return this.polling || Date.now() - this.lastSeen < CONNECTED_MS
  }

  status() {
    return {
      connected: this.connected(),
      recording: this.capture !== null,
      paused: this.capture?.paused ?? false,
      stepCount: this.capture?.steps.length ?? 0,
      tabId: this.recordingTabId,
      port: this.port(),
      lastSeen: this.lastSeen || null,
    }
  }

  pairPayload() {
    return {
      token: this.pairingToken,
      ...this.status(),
    }
  }

  enqueue(command: {
    id?: string
    type: ExtensionCommand['type']
    tabId?: number
    sessionId?: string
  }): ExtensionCommand {
    const next = { ...command, id: command.id ?? randomBytes(8).toString('hex') } as ExtensionCommand
    this.commands.push(next)
    this.flushWaiters()
    return next
  }

  async requestTabs(): Promise<ExtensionTab[]> {
    if (!this.connected()) throw new Error('Расширение не подключено. Установите его и вставьте токен сопряжения.')
    const pending = this.waitFor(this.tabWaiters, REPLY_WAIT_MS, 'Расширение не прислало список вкладок')
    this.enqueue({ type: 'listTabs' })
    return pending
  }

  async openCaptureFromExtension(input: {
    tabId: number
    lessonName: string
    mode: 'dom' | 'screenshot' | 'auto'
    autoRenderMatchThreshold?: number
  }): Promise<ExtensionCaptureSession> {
    if (this.capture) throw new Error('Запись уже идет')
    const lessonId = lessonIdFromName(input.lessonName)
    const capture = await ExtensionCaptureSession.open({
      capturesDir: this.capturesDir,
      lessonId,
      lessonName: input.lessonName,
      mode: input.mode,
      autoRenderMatchThreshold: parseAutoRenderMatchThreshold(input.autoRenderMatchThreshold),
    })
    this.capture = capture
    this.recordingTabId = input.tabId
    return capture
  }

  async startRecording(input: {
    tabId: number
    lessonName: string
    mode: 'dom' | 'screenshot' | 'auto'
    autoRenderMatchThreshold?: number
  }): Promise<ExtensionCaptureSession> {
    if (!this.connected()) throw new Error('Расширение не подключено. Установите его и вставьте токен сопряжения.')
    if (this.capture) throw new Error('Запись уже идет')
    const tab = this.tabs.find((item) => item.tabId === input.tabId)
    if (tab && !tab.recordable) throw new Error(tab.reason ?? 'Эту вкладку нельзя записать')
    const lessonId = lessonIdFromName(input.lessonName)
    const capture = await ExtensionCaptureSession.open({
      capturesDir: this.capturesDir,
      lessonId,
      lessonName: input.lessonName,
      mode: input.mode,
      autoRenderMatchThreshold: parseAutoRenderMatchThreshold(input.autoRenderMatchThreshold),
    })
    this.capture = capture
    this.recordingTabId = input.tabId
    const started = this.waitFor(this.startWaiters, 20_000, 'Не удалось снять стартовый экран вкладки')
    this.enqueue({ type: 'start', tabId: input.tabId, sessionId: lessonId })
    try {
      const screen = await started
      await capture.addScreen(screen, { start: true, linkPrevious: false })
      return capture
    } catch (error) {
      this.capture = null
      this.recordingTabId = null
      this.enqueue({ type: 'stop' })
      await capture.discard().catch(() => undefined)
      throw error
    }
  }

  async stopCapture(): Promise<string> {
    const capture = this.capture
    if (!capture) throw new Error('Запись не идет')
    this.enqueue({ type: 'stop' })
    this.capture = null
    this.recordingTabId = null
    return capture.finalize()
  }

  async discardCapture(): Promise<void> {
    const capture = this.capture
    this.enqueue({ type: 'stop' })
    this.capture = null
    this.recordingTabId = null
    if (capture) await capture.discard().catch(() => undefined)
  }

  setPaused(paused: boolean): void {
    if (!this.capture) return
    this.capture.paused = paused
    this.enqueue({ type: paused ? 'pause' : 'resume' })
  }

  noteSeen(): void {
    this.lastSeen = Date.now()
  }

  close(): void {
    this.polling = false
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer)
      waiter.resolve([])
    }
    this.waiters = []
  }

  async handle(
    request: http.IncomingMessage,
    response: http.ServerResponse,
    url: URL,
  ): Promise<boolean> {
    if (!url.pathname.startsWith('/api/extension')) return false
    const loopback = rejectNonLoopback(request)
    if (loopback) {
      sendJson(response, 403, { error: loopback })
      return true
    }
    this.applyCors(request, response)
    if (request.method === 'OPTIONS') {
      response.writeHead(204, {
        'Access-Control-Allow-Origin': typeof request.headers.origin === 'string' ? request.headers.origin : 'null',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': `Content-Type, ${EXTENSION_PAIRING_HEADER}, X-Studio-Secret`,
        'Access-Control-Max-Age': '600',
        Vary: 'Origin',
      })
      response.end()
      return true
    }

    if (this.isStudioUiRoute(request.method ?? 'GET', url.pathname)) {
      await this.handleStudioUi(request, response, url)
      return true
    }
    await this.handleExtensionClient(request, response, url)
    return true
  }

  private isStudioUiRoute(method: string, pathname: string): boolean {
    if (method === 'GET' && (pathname === '/api/extension/pair' || pathname === '/api/extension/status' || pathname === '/api/extension/tabs')) {
      return true
    }
    if (method === 'POST' && (pathname === '/api/extension/tabs/refresh' || pathname === '/api/extension/record/start')) {
      return true
    }
    return false
  }

  private applyCors(request: http.IncomingMessage, response: http.ServerResponse): void {
    const origin = typeof request.headers.origin === 'string' ? request.headers.origin : ''
    if (origin && (isExtensionOrigin(origin) || isStudioLoopbackOrigin(origin, this.port()))) {
      response.setHeader('Access-Control-Allow-Origin', origin)
      response.setHeader('Vary', 'Origin')
    }
  }

  private requireStudioUi(request: http.IncomingMessage, response: http.ServerResponse): boolean {
    const origin = request.headers.origin
    if (typeof origin === 'string' && origin.trim() && origin.trim().toLowerCase() !== 'null' && !isStudioLoopbackOrigin(origin, this.port())) {
      sendJson(response, 403, { error: 'Запрос доступен только странице студии' })
      return false
    }
    return true
  }

  private requirePairing(request: http.IncomingMessage, response: http.ServerResponse): boolean {
    const origin = typeof request.headers.origin === 'string' ? request.headers.origin : undefined
    if (origin && !isExtensionOrigin(origin) && !isStudioLoopbackOrigin(origin, this.port())) {
      sendJson(response, 403, { error: 'Сторонней странице нельзя обращаться к расширению' })
      return false
    }
    if (!pairingMatches(this.pairingToken, pairingFromRequest(request))) {
      sendJson(response, 403, { error: 'Нужен токен сопряжения расширения' })
      return false
    }
    this.noteSeen()
    return true
  }

  private async handleStudioUi(
    request: http.IncomingMessage,
    response: http.ServerResponse,
    url: URL,
  ): Promise<void> {
    if (!this.requireStudioUi(request, response)) return
    if (request.method === 'POST' && rejectUnauthenticatedMutation(request, response, this.studioSecret)) return
    if (request.method === 'GET' && url.pathname === '/api/extension/pair') {
      sendJson(response, 200, this.pairPayload())
      return
    }
    if (request.method === 'GET' && url.pathname === '/api/extension/status') {
      sendJson(response, 200, this.status())
      return
    }
    if (request.method === 'GET' && url.pathname === '/api/extension/tabs') {
      sendJson(response, 200, { tabs: this.tabs, connected: this.connected() })
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/extension/tabs/refresh') {
      try {
        const tabs = await this.requestTabs()
        sendJson(response, 200, { tabs, connected: true })
      } catch (error) {
        sendJson(response, 409, { error: error instanceof Error ? error.message : String(error), tabs: this.tabs, connected: this.connected() })
      }
      return
    }
    sendJson(response, 404, { error: 'Неизвестный запрос' })
  }

  private async handleExtensionClient(
    request: http.IncomingMessage,
    response: http.ServerResponse,
    url: URL,
  ): Promise<void> {
    if (!this.requirePairing(request, response)) return
    if (request.method === 'POST' && url.pathname === '/api/extension/hello') {
      sendJson(response, 200, {
        ok: true,
        recording: this.capture !== null,
        paused: this.capture?.paused ?? false,
        tabId: this.recordingTabId,
        stepCount: this.capture?.steps.length ?? 0,
      })
      return
    }
    if (request.method === 'GET' && url.pathname === '/api/extension/commands') {
      this.polling = true
      request.on('close', () => {
        this.polling = this.waiters.length > 0
      })
      const commands = await this.takeCommands()
      this.polling = false
      this.noteSeen()
      sendJson(response, 200, { commands })
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/extension/tabs') {
      const body = JSON.parse(await readBody(request)) as { tabs?: Array<{ tabId?: number; id?: number; title?: string; url?: string; active?: boolean }> }
      const tabs = (body.tabs ?? [])
        .map((item) => describeExtensionTab({
          tabId: Number(item.tabId ?? item.id),
          title: item.title,
          url: item.url,
          active: item.active,
        }))
        .filter((item) => Number.isInteger(item.tabId) && item.tabId >= 0)
      this.tabs = tabs
      this.resolveAll(this.tabWaiters, tabs)
      sendJson(response, 200, { ok: true, tabs })
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/extension/error') {
      const body = JSON.parse(await readBody(request)) as { message?: string; phase?: string; tabId?: number }
      const message = typeof body.message === 'string' && body.message.trim()
        ? body.message.trim()
        : 'Расширение не смогло начать запись вкладки'
      this.onExtensionError?.({ message, phase: body.phase, tabId: body.tabId })
      if (this.startWaiters.length > 0) {
        this.rejectAll(this.startWaiters, new Error(message))
      }
      if (body.phase === 'start-from-extension') {
        await this.onAbortedFromExtension?.(message)
      }
      sendJson(response, 200, { ok: true })
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/extension/record/start-from-extension') {
      const body = JSON.parse(await readBody(request)) as { tabId?: number; title?: string; url?: string }
      const tabId = Number(body.tabId)
      if (!Number.isInteger(tabId) || tabId < 0) {
        sendJson(response, 400, { error: 'Не удалось определить активную вкладку' })
        return
      }
      const described = describeExtensionTab({ tabId, title: body.title, url: body.url, active: true })
      if (!described.recordable) {
        sendJson(response, 400, { error: described.reason ?? 'Эту вкладку нельзя записать' })
        return
      }
      if (!this.onStartFromExtension) {
        sendJson(response, 501, { error: 'Старт записи из расширения не поддерживается' })
        return
      }
      try {
        const started = await this.onStartFromExtension({ tabId, title: described.title, url: described.url })
        sendJson(response, 200, { ok: true, lessonId: started.lessonId, sessionId: started.lessonId })
      } catch (error) {
        sendJson(response, 409, { error: error instanceof Error ? error.message : String(error) })
      }
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/extension/record/pause') {
      if (!this.capture) {
        sendJson(response, 409, { error: 'Запись не идет' })
        return
      }
      this.capture.paused = true
      this.onPausedFromExtension?.(true)
      sendJson(response, 200, { ok: true, paused: true })
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/extension/record/resume') {
      if (!this.capture) {
        sendJson(response, 409, { error: 'Запись не идет' })
        return
      }
      this.capture.paused = false
      this.onPausedFromExtension?.(false)
      sendJson(response, 200, { ok: true, paused: false })
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/extension/screen') {
      const body = JSON.parse(await readBody(request, 40_000_000)) as IncomingScreen & { start?: boolean }
      if (this.startWaiters.length > 0 && (body.start === true || !this.capture?.screens.length)) {
        this.resolveAll(this.startWaiters, body)
        sendJson(response, 200, { ok: true, start: true })
        return
      }
      if (!this.capture) {
        sendJson(response, 409, { error: 'Запись не идет' })
        return
      }
      if (body.start === true && this.capture.screens.length === 0) {
        const screen = await this.capture.addScreen(body, { start: true, linkPrevious: false })
        this.onStartScreenFromExtension?.(body.url)
        sendJson(response, 200, { ok: true, start: true, screenId: screen.id })
        return
      }
      if (this.capture.paused) {
        sendJson(response, 200, { ok: true, paused: true })
        return
      }
      if (this.capture.shouldAdoptScreen(body)) {
        const screen = await this.capture.addScreen(body)
        sendJson(response, 200, { ok: true, screenId: screen.id })
        return
      }
      sendJson(response, 200, { ok: true, unchanged: true })
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/extension/event') {
      if (!this.capture) {
        sendJson(response, 409, { error: 'Запись не идет' })
        return
      }
      if (this.capture.paused) {
        sendJson(response, 200, { ok: true, steps: [], totalSteps: this.capture.steps.length, paused: true })
        return
      }
      const body = JSON.parse(await readBody(request)) as IncomingEvent
      const steps = this.capture.ingestEvent(sanitizeEvent(body))
      for (const step of steps) this.onLiveStep?.(step)
      sendJson(response, 200, { ok: true, steps, totalSteps: this.capture.steps.length })
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/extension/record/stop') {
      this.onStoppedFromExtension?.()
      sendJson(response, 200, { ok: true })
      return
    }
    sendJson(response, 404, { error: 'Неизвестный запрос' })
  }

  private takeCommands(): Promise<ExtensionCommand[]> {
    if (this.commands.length > 0) {
      const batch = this.commands
      this.commands = []
      return Promise.resolve(batch)
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((item) => item.resolve !== resolve)
        resolve([])
      }, COMMAND_WAIT_MS)
      this.waiters.push({ resolve, timer })
    })
  }

  private flushWaiters(): void {
    if (this.commands.length === 0 || this.waiters.length === 0) return
    const batch = this.commands
    this.commands = []
    const waiters = this.waiters
    this.waiters = []
    for (const waiter of waiters) {
      clearTimeout(waiter.timer)
      waiter.resolve(batch)
    }
  }

  private waitFor<T>(bucket: Array<Pending<T>>, ms: number, message: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = bucket.findIndex((item) => item.timer === timer)
        if (index >= 0) bucket.splice(index, 1)
        reject(new Error(message))
      }, ms)
      bucket.push({ resolve, reject, timer })
    })
  }

  private resolveAll<T>(bucket: Array<Pending<T>>, value: T): void {
    const pending = bucket.splice(0)
    for (const item of pending) {
      clearTimeout(item.timer)
      item.resolve(value)
    }
  }

  private rejectAll<T>(bucket: Array<Pending<T>>, error: Error): void {
    const pending = bucket.splice(0)
    for (const item of pending) {
      clearTimeout(item.timer)
      item.reject(error)
    }
  }
}

function sanitizeEvent(event: IncomingEvent): IncomingEvent {
  return {
    ...event,
    value: typeof event.value === 'string' ? event.value : '',
    changedInputs: Array.isArray(event.changedInputs) ? event.changedInputs : [],
    described: event.described,
  }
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
