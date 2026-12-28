import { maskRecordedEvent } from './mask.ts'

type Pairing = { port: number; token: string }

type Command =
  | { id: string; type: 'listTabs' }
  | { id: string; type: 'start'; tabId: number; sessionId: string }
  | { id: string; type: 'stop' }
  | { id: string; type: 'pause' }
  | { id: string; type: 'resume' }
  | { id: string; type: 'ping' }

type TrainerApi = {
  listInteractive: () => unknown[]
  freeze: () => string
  takeSnapshot: () => unknown
}

const DEFAULT_PORT = 44731
const PAIRING_HEADER = 'X-Extension-Pairing'

let pairing: Pairing = { port: DEFAULT_PORT, token: '' }
let polling = false
let recording = false
let paused = false
let recordingTabId: number | null = null
let stepCount = 0
let busy = false
let actionError = ''
let captureChain = Promise.resolve()

function studioUrl(pathname: string): string {
  return `http://127.0.0.1:${pairing.port}${pathname}`
}

async function loadPairing(): Promise<void> {
  const stored = await chrome.storage.local.get(['port', 'token'])
  const port = Number(stored.port)
  pairing = {
    port: Number.isInteger(port) && port > 0 ? port : DEFAULT_PORT,
    token: typeof stored.token === 'string' ? stored.token : '',
  }
}

async function studioFetch(pathname: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set(PAIRING_HEADER, pairing.token)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  return fetch(studioUrl(pathname), { ...init, headers })
}

async function setBadge(): Promise<void> {
  if (recording && paused) {
    await chrome.action.setBadgeText({ text: '||' })
    await chrome.action.setBadgeBackgroundColor({ color: '#D97706' })
    return
  }
  if (recording) {
    await chrome.action.setBadgeText({ text: 'REC' })
    await chrome.action.setBadgeBackgroundColor({ color: '#C62828' })
    return
  }
  await chrome.action.setBadgeText({ text: pairing.token ? 'ON' : '' })
  await chrome.action.setBadgeBackgroundColor({ color: '#008982' })
}

function describeActiveTab(tab: chrome.tabs.Tab | undefined): {
  tabId: number
  title: string
  url: string
  recordable: boolean
  reason?: string
} | null {
  if (!tab || typeof tab.id !== 'number') return null
  const url = (tab.url ?? '').trim()
  const title = (tab.title ?? '').trim()
  const lower = url.toLowerCase()
  if (!/^https?:\/\//i.test(url)) {
    return { tabId: tab.id, title, url, recordable: false, reason: 'Откройте обычную веб-страницу (http/https)' }
  }
  if (
    lower.startsWith('https://chrome.google.com/webstore')
    || lower.startsWith('https://chromewebstore.google.com')
  ) {
    return { tabId: tab.id, title, url, recordable: false, reason: 'Страницу магазина Chrome нельзя записать' }
  }
  return { tabId: tab.id, title, url, recordable: true }
}

function formatExtensionStartError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '')
  if (/cannot access a chrome:|extensions gallery cannot be scripted|cannot access contents of url|frame with id .* was removed/i.test(raw)) {
    return 'Эту вкладку нельзя записать (служебная или защищенная страница Chrome). Выберите обычную веб-страницу.'
  }
  return raw || 'Не удалось начать запись вкладки'
}

async function reportExtensionError(message: string, phase: string, tabId?: number): Promise<void> {
  try {
    await studioFetch('/api/extension/error', {
      method: 'POST',
      body: JSON.stringify({ message, phase, tabId }),
    })
  } catch {
    /* студия может быть недоступна */
  }
}

async function listTabs(): Promise<void> {
  const tabs = await chrome.tabs.query({})
  await studioFetch('/api/extension/tabs', {
    method: 'POST',
    body: JSON.stringify({
      tabs: tabs
        .filter((tab) => typeof tab.id === 'number')
        .map((tab) => ({
          tabId: tab.id,
          title: tab.title ?? '',
          url: tab.url ?? '',
          active: tab.active === true,
        })),
    }),
  })
}

async function focusTab(tabId: number): Promise<chrome.tabs.Tab> {
  const tab = await chrome.tabs.get(tabId)
  if (typeof tab.windowId === 'number') {
    await chrome.windows.update(tab.windowId, { focused: true })
  }
  return chrome.tabs.update(tabId, { active: true })
}

async function injectRecorder(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['inpage.js'] })
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['recorder.js'] })
}

type FrameSnapshot = {
  title: string
  url: string
  pageTitle: string
  viewport: { width: number; height: number }
  scroll: { x: number; y: number }
  elements: Array<{ hotspotId: string; selector: string; box: { x: number; y: number; width: number; height: number }; [key: string]: unknown }>
  rrweb: unknown
  frozenHtml: string
  fingerprint: string
  isolated: boolean
  href: string
}

function hotspotIdFor(selector: string): string {
  let hash = 2166136261
  for (let i = 0; i < selector.length; i += 1) {
    hash ^= selector.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `h${(hash >>> 0).toString(16)}`
}

async function frameDomSnapshot(tabId: number, frameId: number): Promise<FrameSnapshot | null> {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      func: () => {
        const api = (window as Window & { __trainer?: TrainerApi; __trainerSetBaseline?: () => void }).__trainer
        const fingerprint = (() => {
          const text = `${location.href}\n${document.title}\n${document.body?.innerText?.slice(0, 4000) ?? ''}`
          let hash = 2166136261
          for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
          return (hash >>> 0).toString(16)
        })()
        let isolated = false
        try {
          if (window.top && window.top !== window) void window.top.document.documentElement
        } catch {
          isolated = true
        }
        const payload = {
          title: document.title,
          url: location.href,
          pageTitle: document.title,
          viewport: { width: window.innerWidth, height: window.innerHeight },
          scroll: { x: Math.round(window.scrollX), y: Math.round(window.scrollY) },
          elements: api ? api.listInteractive() : [],
          rrweb: api ? api.takeSnapshot() : null,
          frozenHtml: api ? api.freeze() : '<!DOCTYPE html><html><body></body></html>',
          fingerprint,
          isolated,
          href: location.href,
        }
        const setBaseline = (window as Window & { __trainerSetBaseline?: () => void }).__trainerSetBaseline
        setBaseline?.()
        return payload
      },
    })
    if (!result || typeof result !== 'object') return null
    return result as FrameSnapshot
  } catch {
    return null
  }
}

async function iframeBoxes(tabId: number, frameId: number): Promise<Array<{
  index: number
  src: string
  selector: string
  box: { x: number; y: number; width: number; height: number }
  inset: { left: number; top: number }
}>> {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      func: () => {
        const api = (window as Window & { __trainer?: { selector?: (el: Element) => string } }).__trainer
        return [...document.querySelectorAll('iframe, frame')].map((node, index) => {
          const el = node as HTMLIFrameElement
          const rect = el.getBoundingClientRect()
          const style = getComputedStyle(el)
          return {
            index,
            src: el.src || el.getAttribute('src') || '',
            selector: api?.selector ? api.selector(el) : (el.id ? `#${CSS.escape(el.id)}` : el.tagName.toLowerCase()),
            box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            inset: {
              left: el.clientLeft + (Number.parseFloat(style.paddingLeft || '0') || 0),
              top: el.clientTop + (Number.parseFloat(style.paddingTop || '0') || 0),
            },
          }
        })
      },
    })
    return Array.isArray(result) ? result as Array<{
      index: number
      src: string
      selector: string
      box: { x: number; y: number; width: number; height: number }
      inset: { left: number; top: number }
    }> : []
  } catch {
    return []
  }
}

function rewriteSelector(selector: string, prefix: string): { selector: string; hotspotId: string } {
  const next = prefix ? `${prefix} >> ${selector}` : selector
  return { selector: next, hotspotId: hotspotIdFor(next) }
}

async function pageSnapshot(tabId: number): Promise<{
  title: string
  url: string
  pageTitle: string
  viewport: { width: number; height: number }
  scroll: { x: number; y: number }
  elements: unknown[]
  rrweb: unknown
  frozenHtml: string
  fingerprint: string
}> {
  const main = await frameDomSnapshot(tabId, 0)
  if (!main) throw new Error('Не удалось снять DOM вкладки')
  const frames = (await chrome.webNavigation.getAllFrames({ tabId }).catch(() => null)) ?? [{ frameId: 0, parentFrameId: -1, url: main.url }]
  const snapshots = new Map<number, FrameSnapshot>()
  snapshots.set(0, main)
  for (const frame of frames) {
    if (frame.frameId === 0) continue
    const snap = await frameDomSnapshot(tabId, frame.frameId)
    if (snap) snapshots.set(frame.frameId, snap)
  }
  const elements = [...main.elements]
  const htmlByFrame = new Map<number, string>()
  htmlByFrame.set(0, main.frozenHtml)
  for (const [frameId, snap] of snapshots) htmlByFrame.set(frameId, snap.frozenHtml)

  const childrenOf = (parentId: number) => frames.filter((frame) => frame.parentFrameId === parentId)
  const stitch = async (frameId: number, prefix: string, offset: { x: number; y: number }): Promise<void> => {
    const kids = childrenOf(frameId)
    if (!kids.length) return
    const boxes = await iframeBoxes(tabId, frameId)
    const used = new Set<number>()
    const patches: Array<{ index: number; html: string }> = []
    for (const child of kids) {
      const snap = snapshots.get(child.frameId)
      if (!snap) continue
      const match = boxes.find((item) => !used.has(item.index) && (item.src === child.url || item.src === snap.href || (!item.src && snap.href.startsWith('about:'))))
        ?? boxes.find((item) => !used.has(item.index))
      if (!match) continue
      used.add(match.index)
      const childOffset = {
        x: offset.x + match.box.x + match.inset.left,
        y: offset.y + match.box.y + match.inset.top,
      }
      const childPrefix = prefix ? `${prefix} >> ${match.selector}` : match.selector
      if (snap.isolated) {
        for (const item of snap.elements) {
          const rewritten = rewriteSelector(item.selector, childPrefix)
          elements.push({
            ...item,
            selector: rewritten.selector,
            hotspotId: rewritten.hotspotId,
            box: {
              x: item.box.x + childOffset.x,
              y: item.box.y + childOffset.y,
              width: item.box.width,
              height: item.box.height,
            },
          })
        }
      }
      await stitch(child.frameId, childPrefix, childOffset)
      patches.push({ index: match.index, html: htmlByFrame.get(child.frameId) ?? snap.frozenHtml })
    }
    if (!patches.length) return
    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [frameId] },
        func: (html: string, next: Array<{ index: number; html: string }>) => {
          const doc = new DOMParser().parseFromString(html, 'text/html')
          const nodes = [...doc.querySelectorAll('iframe, frame')]
          for (const patch of next) {
            const node = nodes[patch.index]
            if (!node) continue
            node.setAttribute('srcdoc', patch.html)
            node.removeAttribute('src')
          }
          return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`
        },
        args: [htmlByFrame.get(frameId) ?? '', patches],
      })
      if (typeof result === 'string') htmlByFrame.set(frameId, result)
    } catch {
      /* оставляем HTML родителя как есть */
    }
  }
  await stitch(0, '', { x: 0, y: 0 })
  return {
    title: main.title,
    url: main.url,
    pageTitle: main.pageTitle,
    viewport: main.viewport,
    scroll: main.scroll,
    elements,
    rrweb: main.rrweb,
    frozenHtml: htmlByFrame.get(0) ?? main.frozenHtml,
    fingerprint: main.fingerprint,
  }
}

type ChildEvent = {
  described?: { selector?: string; hotspotId?: string; box?: { x: number; y: number; width: number; height: number }; inputType?: string; autocomplete?: string }
  changedInputs?: Array<{ described?: { selector?: string; hotspotId?: string; box?: { x: number; y: number; width: number; height: number }; inputType?: string; autocomplete?: string }; value?: string }>
  href?: string
  [key: string]: unknown
}

async function adjustChildEvent(tabId: number, frameId: number, event: ChildEvent): Promise<ChildEvent> {
  if (!frameId) return event
  const frames = (await chrome.webNavigation.getAllFrames({ tabId }).catch(() => null)) ?? []
  const byId = new Map(frames.map((frame) => [frame.frameId, frame]))
  let current = byId.get(frameId)
  if (!current || current.parentFrameId < 0) return event
  let isolated = false
  try {
    const snap = await frameDomSnapshot(tabId, frameId)
    isolated = snap?.isolated === true
  } catch {
    isolated = true
  }
  if (!isolated) return { ...event, href: undefined }
  let prefix = ''
  let offsetX = 0
  let offsetY = 0
  const chain: number[] = []
  let walk: typeof current | undefined = current
  while (walk && walk.parentFrameId >= 0) {
    chain.unshift(walk.frameId)
    walk = byId.get(walk.parentFrameId)
  }
  let parentId = 0
  for (const childId of chain) {
    const child = byId.get(childId)
    if (!child) break
    const boxes = await iframeBoxes(tabId, parentId)
    const match = boxes.find((item) => item.src === child.url) ?? boxes[0]
    if (!match) break
    prefix = prefix ? `${prefix} >> ${match.selector}` : match.selector
    offsetX += match.box.x + match.inset.left
    offsetY += match.box.y + match.inset.top
    parentId = childId
  }
  const rewrite = (described?: ChildEvent['described']) => {
    if (!described?.selector || !described.box) return described
    const next = rewriteSelector(described.selector, prefix)
    return {
      ...described,
      selector: next.selector,
      hotspotId: next.hotspotId,
      box: {
        x: described.box.x + offsetX,
        y: described.box.y + offsetY,
        width: described.box.width,
        height: described.box.height,
      },
    }
  }
  return {
    ...event,
    href: undefined,
    described: rewrite(event.described),
    changedInputs: (event.changedInputs ?? []).map((item) => ({ ...item, described: rewrite(item.described) })),
  }
}

async function captureAndSend(tabId: number, start: boolean): Promise<void> {
  const tab = await focusTab(tabId)
  await injectRecorder(tabId)
  await new Promise((resolve) => setTimeout(resolve, start ? 250 : 400))
  const snapshot = await pageSnapshot(tabId)
  const windowId = tab.windowId
  if (typeof windowId !== 'number') throw new Error('Не удалось определить окно вкладки')
  const screenshotPngBase64 = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' })
  await studioFetch('/api/extension/screen', {
    method: 'POST',
    body: JSON.stringify({ ...snapshot, screenshotPngBase64, start }),
  })
}

function queueCapture(tabId: number, start: boolean): void {
  captureChain = captureChain.then(() => captureAndSend(tabId, start)).catch(() => undefined)
}

async function startRecording(tabId: number, phase: 'start' | 'start-from-extension' = 'start'): Promise<void> {
  recording = true
  paused = false
  recordingTabId = tabId
  stepCount = 0
  actionError = ''
  await setBadge()
  try {
    await captureAndSend(tabId, true)
  } catch (error) {
    recording = false
    paused = false
    recordingTabId = null
    stepCount = 0
    await setBadge()
    const message = formatExtensionStartError(error)
    actionError = message
    await reportExtensionError(message, phase, tabId)
    throw new Error(message)
  }
}

async function stopRecording(): Promise<void> {
  recording = false
  paused = false
  recordingTabId = null
  stepCount = 0
  await setBadge()
}

async function startFromExtension(): Promise<{ ok: boolean; error?: string }> {
  if (busy) return { ok: false, error: 'Запись уже запускается' }
  if (recording) return { ok: false, error: 'Запись уже идет' }
  busy = true
  actionError = ''
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    const described = describeActiveTab(tab)
    if (!described) {
      const msg = 'Не удалось определить активную вкладку'
      actionError = msg
      return { ok: false, error: msg }
    }
    if (!described.recordable) {
      const msg = described.reason ?? 'Эту вкладку нельзя записать'
      actionError = msg
      return { ok: false, error: msg }
    }
    const response = await studioFetch('/api/extension/record/start-from-extension', {
      method: 'POST',
      body: JSON.stringify({
        tabId: described.tabId,
        title: described.title,
        url: described.url,
      }),
    })
    const payload = await response.json().catch(() => ({})) as { error?: string }
    if (!response.ok) {
      const msg = payload.error ?? 'Студия не смогла начать запись'
      actionError = msg
      return { ok: false, error: msg }
    }
    await startRecording(described.tabId, 'start-from-extension')
    return { ok: true }
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Не удалось начать запись'
    actionError = msg
    return { ok: false, error: msg }
  } finally {
    busy = false
  }
}

async function handleCommand(command: Command): Promise<void> {
  if (command.type === 'ping') return
  if (command.type === 'listTabs') {
    await listTabs()
    return
  }
  if (command.type === 'start') {
    try {
      await startRecording(command.tabId, 'start')
    } catch {
      /* ошибка уже отправлена в студию через /api/extension/error */
    }
    return
  }
  if (command.type === 'stop') {
    await stopRecording()
    return
  }
  if (command.type === 'pause') {
    paused = true
    await setBadge()
    return
  }
  if (command.type === 'resume') {
    paused = false
    await setBadge()
  }
}

async function pollLoop(): Promise<void> {
  if (polling) return
  polling = true
  try {
    while (pairing.token) {
      try {
        const response = await studioFetch('/api/extension/commands')
        if (response.status === 403) {
          await chrome.storage.local.set({ connected: false, error: 'Неверный токен сопряжения' })
          break
        }
        if (!response.ok) {
          await new Promise((resolve) => setTimeout(resolve, 1500))
          continue
        }
        await chrome.storage.local.set({ connected: true, error: '' })
        const payload = await response.json() as { commands?: Command[] }
        for (const command of payload.commands ?? []) {
          await handleCommand(command)
        }
      } catch {
        await chrome.storage.local.set({ connected: false, error: 'Студия недоступна' })
        await new Promise((resolve) => setTimeout(resolve, 1500))
      }
    }
  } finally {
    polling = false
  }
}

async function ensureConnected(): Promise<void> {
  await loadPairing()
  await setBadge()
  if (!pairing.token) return
  try {
    const response = await studioFetch('/api/extension/hello', { method: 'POST', body: '{}' })
    if (response.status === 403) {
      await chrome.storage.local.set({ connected: false, error: 'Неверный токен сопряжения' })
      return
    }
    if (response.ok) {
      const hello = await response.json().catch(() => ({})) as {
        recording?: boolean
        paused?: boolean
        tabId?: number | null
        stepCount?: number
      }
      recording = hello.recording === true
      paused = hello.paused === true
      recordingTabId = typeof hello.tabId === 'number' ? hello.tabId : null
      stepCount = typeof hello.stepCount === 'number' ? hello.stepCount : 0
      await setBadge()
      await chrome.storage.local.set({ connected: true, error: '' })
    } else {
      await chrome.storage.local.set({ connected: false, error: 'Студия недоступна' })
    }
  } catch {
    await chrome.storage.local.set({ connected: false, error: 'Студия недоступна' })
  }
  void pollLoop()
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('uitrainer-keepalive', { periodInMinutes: 0.5 })
  void ensureConnected()
})

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create('uitrainer-keepalive', { periodInMinutes: 0.5 })
  void ensureConnected()
})

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== 'uitrainer-keepalive') return
  void ensureConnected()
  if (recording && recordingTabId != null) {
    void injectRecorder(recordingTabId).catch(() => undefined)
  }
})

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!recording || paused || recordingTabId !== tabId) return
  if (changeInfo.status !== 'complete') return
  void injectRecorder(tabId).then(() => queueCapture(tabId, false)).catch(() => undefined)
})

chrome.tabs.onRemoved.addListener((tabId) => {
  if (recordingTabId === tabId) void stopRecording()
})

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const payload = message as { type?: string; payload?: Record<string, unknown>; port?: number; token?: string }
  if (payload?.type === 'pair') {
    void (async () => {
      const port = Number(payload.port)
      const token = typeof payload.token === 'string' ? payload.token.trim() : ''
      await chrome.storage.local.set({
        port: Number.isInteger(port) && port > 0 ? port : DEFAULT_PORT,
        token,
      })
      pairing = { port: Number.isInteger(port) && port > 0 ? port : DEFAULT_PORT, token }
      await ensureConnected()
      sendResponse({ ok: true })
    })()
    return true
  }
  if (payload?.type === 'status') {
    void loadPairing().then(async () => {
      const stored = await chrome.storage.local.get(['connected', 'error', 'port', 'token'])
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => [])
      sendResponse({
        connected: stored.connected === true,
        error: stored.error ?? '',
        port: pairing.port,
        token: pairing.token,
        recording,
        paused,
        stepCount,
        busy,
        actionError,
        tabId: recordingTabId,
        activeTab: describeActiveTab(active),
      })
    })
    return true
  }
  if (payload?.type === 'start-recording') {
    void startFromExtension().then((result) => sendResponse(result))
    return true
  }
  if (payload?.type === 'pause-recording') {
    void (async () => {
      if (!recording) {
        sendResponse({ ok: false, error: 'Запись не идет' })
        return
      }
      paused = true
      await setBadge()
      try {
        await studioFetch('/api/extension/record/pause', { method: 'POST', body: '{}' })
        sendResponse({ ok: true })
      } catch {
        sendResponse({ ok: false, error: 'Не удалось поставить запись на паузу' })
      }
    })()
    return true
  }
  if (payload?.type === 'resume-recording') {
    void (async () => {
      if (!recording) {
        sendResponse({ ok: false, error: 'Запись не идет' })
        return
      }
      paused = false
      await setBadge()
      try {
        await studioFetch('/api/extension/record/resume', { method: 'POST', body: '{}' })
        sendResponse({ ok: true })
      } catch {
        sendResponse({ ok: false, error: 'Не удалось продолжить запись' })
      }
    })()
    return true
  }
  if (payload?.type === 'stop-recording') {
    void (async () => {
      try {
        await studioFetch('/api/extension/record/stop', { method: 'POST', body: '{}' })
        await stopRecording()
        sendResponse({ ok: true })
      } catch {
        sendResponse({ ok: false, error: 'Не удалось остановить запись' })
      }
    })()
    return true
  }
  if (payload?.type === 'trainer-event' && recording && !paused && recordingTabId != null) {
    const tabId = recordingTabId
    const frameId = typeof (sender as { frameId?: number }).frameId === 'number' ? (sender as { frameId?: number }).frameId ?? 0 : 0
    void (async () => {
      if (paused || !recording) return
      const adjusted = await adjustChildEvent(tabId, frameId, (payload.payload ?? {}) as ChildEvent)
      const event = maskRecordedEvent(adjusted as {
        described?: { inputType?: string; autocomplete?: string }
        value?: string
        changedInputs?: Array<{ described?: { inputType?: string; autocomplete?: string }; value?: string }>
      })
      const response = await studioFetch('/api/extension/event', {
        method: 'POST',
        body: JSON.stringify(event),
      })
      if (response.ok) {
        const result = await response.json().catch(() => ({})) as { totalSteps?: number; steps?: unknown[] }
        if (typeof result.totalSteps === 'number') {
          stepCount = result.totalSteps
        } else if (Array.isArray(result.steps)) {
          stepCount += result.steps.length
        }
      }
      if (recording && !paused) queueCapture(tabId, false)
    })().catch(() => undefined)
    sendResponse({ ok: true })
    return true
  }
  return false
})

void ensureConnected()
