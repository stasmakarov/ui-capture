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
  if (recording) {
    await chrome.action.setBadgeText({ text: 'REC' })
    await chrome.action.setBadgeBackgroundColor({ color: '#C62828' })
    return
  }
  await chrome.action.setBadgeText({ text: pairing.token ? 'ON' : '' })
  await chrome.action.setBadgeBackgroundColor({ color: '#008982' })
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
  await chrome.scripting.executeScript({ target: { tabId }, files: ['inpage.js'] })
  await chrome.scripting.executeScript({ target: { tabId }, files: ['recorder.js'] })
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
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const api = (window as Window & { __trainer?: TrainerApi; __trainerSetBaseline?: () => void }).__trainer
      const fingerprint = (() => {
        const text = `${location.href}\n${document.title}\n${document.body?.innerText?.slice(0, 4000) ?? ''}`
        let hash = 2166136261
        for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
        return (hash >>> 0).toString(16)
      })()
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
      }
      const setBaseline = (window as Window & { __trainerSetBaseline?: () => void }).__trainerSetBaseline
      setBaseline?.()
      return payload
    },
  })
  if (!result || typeof result !== 'object') throw new Error('Не удалось снять DOM вкладки')
  return result as {
    title: string
    url: string
    pageTitle: string
    viewport: { width: number; height: number }
    scroll: { x: number; y: number }
    elements: unknown[]
    rrweb: unknown
    frozenHtml: string
    fingerprint: string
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

async function startRecording(tabId: number): Promise<void> {
  recording = true
  paused = false
  recordingTabId = tabId
  await setBadge()
  await captureAndSend(tabId, true)
}

async function stopRecording(): Promise<void> {
  recording = false
  paused = false
  recordingTabId = null
  await setBadge()
}

async function handleCommand(command: Command): Promise<void> {
  if (command.type === 'ping') return
  if (command.type === 'listTabs') {
    await listTabs()
    return
  }
  if (command.type === 'start') {
    await startRecording(command.tabId)
    return
  }
  if (command.type === 'stop') {
    await stopRecording()
    return
  }
  if (command.type === 'pause') {
    paused = true
    return
  }
  if (command.type === 'resume') {
    paused = false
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
    await studioFetch('/api/extension/hello', { method: 'POST', body: '{}' })
    await chrome.storage.local.set({ connected: true, error: '' })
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

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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
      sendResponse({
        connected: stored.connected === true,
        error: stored.error ?? '',
        port: pairing.port,
        token: pairing.token,
        recording,
        tabId: recordingTabId,
      })
    })
    return true
  }
  if (payload?.type === 'stop-recording') {
    void studioFetch('/api/extension/record/stop', { method: 'POST', body: '{}' }).then(() => {
      sendResponse({ ok: true })
    }).catch(() => sendResponse({ ok: false }))
    return true
  }
  if (payload?.type === 'trainer-event' && recording && !paused && recordingTabId != null) {
    const event = maskRecordedEvent((payload.payload ?? {}) as {
      described?: { inputType?: string; autocomplete?: string }
      value?: string
      changedInputs?: Array<{ described?: { inputType?: string; autocomplete?: string }; value?: string }>
    })
    const tabId = recordingTabId
    void studioFetch('/api/extension/event', {
      method: 'POST',
      body: JSON.stringify(event),
    }).then(() => {
      queueCapture(tabId, false)
    }).catch(() => undefined)
    sendResponse({ ok: true })
    return true
  }
  return false
})

void ensureConnected()
