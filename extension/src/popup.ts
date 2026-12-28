type ActiveTabInfo = {
  tabId: number
  title: string
  url: string
  recordable: boolean
  reason?: string
}

type StatusPayload = {
  connected?: boolean
  error?: string
  port?: number
  token?: string
  recording?: boolean
  paused?: boolean
  stepCount?: number
  busy?: boolean
  actionError?: string
  activeTab?: ActiveTabInfo | null
}

const statusEl = document.querySelector('#status') as HTMLSpanElement
const controlsEl = document.querySelector('#controls') as HTMLElement
const idlePanelEl = document.querySelector('#idle-panel') as HTMLDivElement
const recordingPanelEl = document.querySelector('#recording-panel') as HTMLDivElement
const tabTitleEl = document.querySelector('#tab-title') as HTMLDivElement
const tabUrlEl = document.querySelector('#tab-url') as HTMLDivElement
const startEl = document.querySelector('#start') as HTMLButtonElement
const recStateEl = document.querySelector('#rec-state') as HTMLSpanElement
const stepCountEl = document.querySelector('#step-count') as HTMLSpanElement
const pauseEl = document.querySelector('#pause') as HTMLButtonElement
const stopEl = document.querySelector('#stop') as HTMLButtonElement
const actionErrorEl = document.querySelector('#action-error') as HTMLParagraphElement
const pairingBoxEl = document.querySelector('#pairing-box') as HTMLDetailsElement
const portEl = document.querySelector('#port') as HTMLInputElement
const tokenEl = document.querySelector('#token') as HTMLInputElement
const saveEl = document.querySelector('#save') as HTMLButtonElement

let currentPaused = false
let pairingAutoCollapsed = false
let localError = ''

function showError(message: string): void {
  actionErrorEl.textContent = message
  actionErrorEl.hidden = !message
}

async function refresh(): Promise<void> {
  const status = await chrome.runtime.sendMessage({ type: 'status' }) as StatusPayload
  portEl.value = String(status.port ?? 44731)
  if (!tokenEl.value && status.token) tokenEl.value = status.token

  const connected = status.connected === true
  if (connected) {
    statusEl.textContent = 'Подключено'
    statusEl.className = 'status ok'
    if (!pairingAutoCollapsed) {
      pairingBoxEl.open = false
      pairingAutoCollapsed = true
    }
  } else {
    statusEl.textContent = status.error || 'Нет связи'
    statusEl.className = 'status bad'
    pairingBoxEl.open = true
    pairingAutoCollapsed = false
  }

  controlsEl.hidden = !connected
  if (!connected) return

  const isRecording = status.recording === true
  const isBusy = status.busy === true
  currentPaused = status.paused === true

  idlePanelEl.hidden = isRecording
  recordingPanelEl.hidden = !isRecording

  if (!isRecording) {
    const tab = status.activeTab
    tabTitleEl.textContent = tab?.title || 'Текущая вкладка'
    tabUrlEl.textContent = tab?.url || 'Адрес недоступен'
    const canStart = Boolean(tab?.recordable) && !isBusy
    startEl.disabled = !canStart
    startEl.textContent = isBusy ? 'Начинаю…' : 'Начать запись'
    const tabReason = tab && !tab.recordable ? (tab.reason ?? 'Эту вкладку нельзя записать') : ''
    showError(localError || status.actionError || tabReason)
  } else {
    recStateEl.textContent = currentPaused ? 'На паузе' : 'Идет запись'
    recStateEl.className = currentPaused ? 'rec-state paused' : 'rec-state'
    stepCountEl.textContent = `Шагов: ${status.stepCount ?? 0}`
    pauseEl.textContent = currentPaused ? 'Продолжить' : 'Пауза'
    pauseEl.disabled = isBusy
    stopEl.disabled = isBusy
    showError(localError || status.actionError || '')
  }
}

saveEl.addEventListener('click', () => {
  localError = ''
  void chrome.runtime.sendMessage({
    type: 'pair',
    port: Number(portEl.value),
    token: tokenEl.value.trim(),
  }).then(() => refresh())
})

startEl.addEventListener('click', () => {
  localError = ''
  startEl.disabled = true
  startEl.textContent = 'Начинаю…'
  void chrome.runtime.sendMessage({ type: 'start-recording' }).then((res) => {
    const result = res as { ok?: boolean; error?: string } | undefined
    if (!result?.ok && result?.error) localError = result.error
    return refresh()
  })
})

pauseEl.addEventListener('click', () => {
  localError = ''
  const type = currentPaused ? 'resume-recording' : 'pause-recording'
  void chrome.runtime.sendMessage({ type }).then((res) => {
    const result = res as { ok?: boolean; error?: string } | undefined
    if (!result?.ok && result?.error) localError = result.error
    return refresh()
  })
})

stopEl.addEventListener('click', () => {
  localError = ''
  stopEl.disabled = true
  void chrome.runtime.sendMessage({ type: 'stop-recording' }).then((res) => {
    const result = res as { ok?: boolean; error?: string } | undefined
    if (!result?.ok && result?.error) localError = result.error
    return refresh()
  })
})

void refresh()
setInterval(() => { void refresh() }, 1000)
