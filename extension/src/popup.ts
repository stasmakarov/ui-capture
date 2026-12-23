const statusEl = document.querySelector('#status') as HTMLParagraphElement
const portEl = document.querySelector('#port') as HTMLInputElement
const tokenEl = document.querySelector('#token') as HTMLInputElement
const saveEl = document.querySelector('#save') as HTMLButtonElement
const recordingEl = document.querySelector('#recording') as HTMLParagraphElement
const stopEl = document.querySelector('#stop') as HTMLButtonElement

async function refresh(): Promise<void> {
  const status = await chrome.runtime.sendMessage({ type: 'status' }) as {
    connected?: boolean
    error?: string
    port?: number
    token?: string
    recording?: boolean
  }
  portEl.value = String(status.port ?? 44731)
  if (!tokenEl.value && status.token) tokenEl.value = status.token
  if (status.connected) {
    statusEl.textContent = 'Подключено к студии'
    statusEl.className = 'status ok'
  } else {
    statusEl.textContent = status.error || 'Нет связи со студией'
    statusEl.className = 'status bad'
  }
  recordingEl.hidden = status.recording !== true
  stopEl.hidden = status.recording !== true
}

saveEl.addEventListener('click', () => {
  void chrome.runtime.sendMessage({
    type: 'pair',
    port: Number(portEl.value),
    token: tokenEl.value.trim(),
  }).then(() => refresh())
})

stopEl.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'stop-recording' }).then(() => refresh())
})

void refresh()
setInterval(() => { void refresh() }, 1500)
