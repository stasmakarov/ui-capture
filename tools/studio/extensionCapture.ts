import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseAutoRenderMatchThreshold } from '../../shared/lesson.ts'
import { CheckpointStore, scheduleCheckpoint, withTimeout } from '../capture/checkpoint.ts'
import { maskPasswordInputValue } from '../capture/interactive.ts'
import { prepareCaptureDir } from '../capture/interactive.ts'
import type { CaptureAction, CaptureBundle, CaptureScreen, DescribedElement } from '../capture/types.ts'
import { undoLastAction } from '../capture/undo.ts'
import { removeScreenFiles } from '../capture/undo.ts'

export type IncomingDescribed = DescribedElement

export type IncomingEvent = {
  id: string
  type: 'click' | 'fill' | 'select' | 'press'
  described: IncomingDescribed
  value: string
  text?: string
  confirm: 'match' | 'enter' | null
  changedInputs: Array<{ described: IncomingDescribed; value: string }>
  href?: string
}

export type IncomingScreen = {
  title: string
  url: string
  pageTitle: string
  viewport: { width: number; height: number }
  scroll?: { x: number; y: number }
  screenshotPngBase64: string
  frozenHtml: string
  rrweb: unknown
  elements: DescribedElement[]
  fingerprint?: string
}

export type LiveCaptureStep = {
  id: string
  label: string
  kind: string
  value: string
  at: number
}

function sourceFromStartUrl(url: string): { origin: string; href: string } {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return { origin: parsed.origin, href: parsed.href }
    }
  } catch {
    /* стартовый адрес может быть пустым */
  }
  return { origin: '', href: url || 'about:blank' }
}

function decodePng(data: string): Buffer {
  const trimmed = data.trim()
  const comma = trimmed.indexOf(',')
  const base64 = trimmed.startsWith('data:') && comma >= 0 ? trimmed.slice(comma + 1) : trimmed
  const buffer = Buffer.from(base64, 'base64')
  if (buffer.length < 8 || buffer[0] !== 0x89 || buffer[1] !== 0x50) {
    throw new Error('Снимок вкладки повреждён')
  }
  return buffer
}

function remember(screen: CaptureScreen, described: DescribedElement): DescribedElement {
  const existing = screen.elements.find((item) => item.hotspotId === described.hotspotId || item.selector === described.selector)
  if (existing) return existing
  screen.elements.push(described)
  return described
}

function maskEventValue(described: DescribedElement, value: string): string {
  return maskPasswordInputValue(described, value)
}

export class ExtensionCaptureSession {
  readonly lessonId: string
  readonly lessonName: string
  readonly mode: 'dom' | 'screenshot' | 'auto'
  readonly autoRenderMatchThreshold: number
  readonly captureDir: string
  readonly screens: CaptureScreen[] = []
  readonly actions: CaptureAction[] = []
  readonly steps: LiveCaptureStep[] = []
  paused = false
  private readonly checkpoint: CheckpointStore
  private readonly seen = new Set<string>()
  private current: CaptureScreen | null = null
  private currentPrint = ''
  private nextScreenSeq = 0
  private recordedStart = { origin: '', href: 'about:blank' }
  private started = false

  private constructor(input: {
    lessonId: string
    lessonName: string
    mode: 'dom' | 'screenshot' | 'auto'
    autoRenderMatchThreshold: number
    captureDir: string
  }) {
    this.lessonId = input.lessonId
    this.lessonName = input.lessonName
    this.mode = input.mode
    this.autoRenderMatchThreshold = input.autoRenderMatchThreshold
    this.captureDir = input.captureDir
    this.checkpoint = new CheckpointStore(input.captureDir)
  }

  static async open(input: {
    capturesDir: string
    lessonId: string
    lessonName: string
    mode: 'dom' | 'screenshot' | 'auto'
    autoRenderMatchThreshold?: number
    diskTimeoutMs?: number
  }): Promise<ExtensionCaptureSession> {
    const diskTimeoutMs = input.diskTimeoutMs ?? 10_000
    const captureDir = await withTimeout(
      prepareCaptureDir(input.capturesDir, input.lessonId),
      diskTimeoutMs,
      'Не удалось создать папку записи — доступ к папке данных заблокирован или диск не отвечает',
    )
    return new ExtensionCaptureSession({
      lessonId: input.lessonId,
      lessonName: input.lessonName,
      mode: input.mode,
      autoRenderMatchThreshold: parseAutoRenderMatchThreshold(input.autoRenderMatchThreshold),
      captureDir,
    })
  }

  bundleNow(): CaptureBundle {
    return {
      id: this.lessonId,
      title: this.lessonName,
      description: `Запись ${this.recordedStart.href}. Пройдите шаги так же, как при записи.`,
      sourceSite: this.recordedStart.origin,
      startUrl: this.recordedStart.href,
      viewport: this.screens[0]?.viewport ?? { width: 1280, height: 800 },
      capturedAt: new Date().toISOString(),
      screens: this.screens,
      actions: this.actions,
      assets: [],
      preferredRender: this.mode,
      ...(this.mode === 'auto' ? { autoRenderMatchThreshold: this.autoRenderMatchThreshold } : {}),
    }
  }

  async addScreen(input: IncomingScreen, options?: { linkPrevious?: boolean; start?: boolean }): Promise<CaptureScreen> {
    this.nextScreenSeq += 1
    const screenId = `s${this.nextScreenSeq}`
    const screenshotFile = `screens/${screenId}.original.png`
    const rrwebFile = `screens/${screenId}.rrweb.json`
    const frozenHtmlFile = `screens/${screenId}.freeze.html`
    await withTimeout(
      (async () => {
        await mkdir(path.join(this.captureDir, 'screens'), { recursive: true })
        await writeFile(path.join(this.captureDir, screenshotFile), decodePng(input.screenshotPngBase64))
        await writeFile(path.join(this.captureDir, rrwebFile), JSON.stringify(input.rrweb ?? null))
        await writeFile(path.join(this.captureDir, frozenHtmlFile), input.frozenHtml || '<!DOCTYPE html><html><body></body></html>')
      })(),
      15_000,
      'Не удалось сохранить экран на диск — проверьте доступ к папке данных студии',
    )
    const screen: CaptureScreen = {
      id: screenId,
      title: (input.pageTitle || input.title).trim() || `Экран ${screenId.slice(1)}`,
      url: input.url,
      pageTitle: input.pageTitle || input.title,
      viewport: input.viewport,
      scroll: input.scroll,
      screenshotFile,
      rrwebFile,
      frozenHtmlFile,
      elements: Array.isArray(input.elements) ? input.elements : [],
    }
    this.screens.push(screen)
    const previous = this.actions[this.actions.length - 1]
    if (options?.linkPrevious !== false && previous && previous.nextScreenId === null) previous.nextScreenId = screen.id
    this.current = screen
    this.currentPrint = input.fingerprint || input.url
    if (options?.start || !this.started) {
      this.recordedStart = sourceFromStartUrl(input.url)
      this.started = true
    }
    this.saveCheckpoint()
    return screen
  }

  ingestEvent(event: IncomingEvent): LiveCaptureStep[] {
    if (!event?.id || this.seen.has(event.id) || this.paused || !this.current) return []
    this.seen.add(event.id)
    const screen = this.current
    const added: LiveCaptureStep[] = []
    const fills = event.type === 'click' ? event.changedInputs ?? [] : []
    for (const input of fills) {
      const described = remember(screen, input.described)
      const value = maskEventValue(described, maskEventValue(input.described, input.value))
      if (value !== input.value) continue
      this.actions.push({
        screenId: screen.id,
        kind: 'fill',
        confirm: 'match',
        value,
        hotspotId: described.hotspotId,
        selector: described.selector,
        label: described.label,
        box: described.box,
        nextScreenId: null,
        prelude: false,
      })
      added.push(this.pushStep(described.label, 'fill', value))
    }
    const described = remember(screen, event.described)
    const value = maskEventValue(described, event.value)
    const kind = event.type === 'fill' ? 'fill' : event.type === 'select' ? 'select' : event.type === 'press' ? 'press' : 'click'
    this.actions.push({
      screenId: screen.id,
      kind,
      confirm: event.type === 'fill' ? event.confirm : null,
      value,
      ...(event.type === 'select' ? { text: event.text ?? '' } : {}),
      hotspotId: described.hotspotId,
      selector: described.selector,
      label: described.label,
      box: described.box,
      nextScreenId: null,
      prelude: false,
    })
    added.push(this.pushStep(described.label, kind, value))
    this.saveCheckpoint()
    return added
  }

  shouldAdoptScreen(next: IncomingScreen): boolean {
    if (this.paused) return false
    if (!this.current) return true
    if (next.url && next.url !== this.current.url) return true
    const print = next.fingerprint || next.url
    return Boolean(print && this.currentPrint && print !== this.currentPrint)
  }

  async undoLast(): Promise<{ undone: boolean; removedScreenId: string | null }> {
    const result = undoLastAction(this.actions, this.screens)
    if (!result.undone) return { undone: false, removedScreenId: null }
    this.actions.length = 0
    this.actions.push(...result.actions)
    this.steps.pop()
    if (result.removedScreen) {
      this.screens.length = 0
      this.screens.push(...result.screens)
      await removeScreenFiles(this.captureDir, result.removedScreen)
      this.current = this.screens.at(-1) ?? null
      this.saveCheckpoint()
      return { undone: true, removedScreenId: result.removedScreen.id }
    }
    this.saveCheckpoint()
    return { undone: true, removedScreenId: null }
  }

  async finalize(): Promise<string> {
    if (!this.started || this.screens.length === 0) {
      await this.checkpoint.abandon()
      throw new Error('Не удалось сохранить ни одного экрана')
    }
    await this.checkpoint.finalize(this.bundleNow())
    return this.captureDir
  }

  async discard(): Promise<void> {
    await this.checkpoint.abandon(5_000)
  }

  private pushStep(label: string, kind: string, value: string): LiveCaptureStep {
    const step = {
      id: `live-${this.steps.length + 1}`,
      label,
      kind,
      value,
      at: Date.now(),
    }
    this.steps.push(step)
    return step
  }

  private saveCheckpoint(): void {
    if (!this.started || this.screens.length === 0) return
    try {
      scheduleCheckpoint(this.checkpoint, true, this.bundleNow())
    } catch {
      /* промежуточная запись не должна ронять сессию */
    }
  }
}
