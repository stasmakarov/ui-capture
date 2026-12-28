import { useEffect, useState, type ReactNode } from 'react'
import { studioFetch } from './studioApi.ts'
import { EXTENSION_SETUP_STEPS } from './extensionSetup.ts'
import { copyTextToClipboard } from './copyText.ts'

type CaptureMode = 'dom' | 'screenshot' | 'auto'

type ExtensionTab = {
  id: string
  tabId: number
  title: string
  url: string
  active: boolean
  recordable: boolean
  reason?: string
}

type PairPayload = {
  token: string
  port: number
  connected: boolean
}

export function ExtensionTabRecorder({
  children,
  lessonName,
  mode,
  matchThreshold,
  muteMic,
  onMuteMic,
  onStarted,
  onCancel,
  onError,
}: {
  children: ReactNode
  lessonName: string
  mode: CaptureMode
  matchThreshold: string
  muteMic: boolean
  onMuteMic: (value: boolean) => void
  onStarted: (draft: { lessonName: string; url: string; mode: CaptureMode; waitForStart: boolean }) => void
  onCancel: () => void
  onError: (message: string) => void
}) {
  const [source, setSource] = useState<'launch' | 'tab'>('launch')
  const [pair, setPair] = useState<PairPayload | null>(null)
  const [tabs, setTabs] = useState<ExtensionTab[]>([])
  const [tabId, setTabId] = useState('')
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [copied, setCopied] = useState(false)
  const [localName, setLocalName] = useState(lessonName)
  const desktop = window.uitrainerDesktop

  async function loadPair() {
    const response = await fetch('/api/extension/pair')
    if (!response.ok) return
    setPair(await response.json() as PairPayload)
  }

  async function refreshTabs() {
    setRefreshing(true)
    try {
      const response = await studioFetch('/api/extension/tabs/refresh', { method: 'POST' })
      const payload = await response.json() as { tabs?: ExtensionTab[]; error?: string; connected?: boolean }
      if (!response.ok) {
        onError(payload.error ?? 'Не удалось получить список вкладок')
        setTabs(payload.tabs ?? [])
        return
      }
      const next = payload.tabs ?? []
      setTabs(next)
      setTabId((current) => (next.some((tab) => tab.id === current && tab.recordable) ? current : next.find((tab) => tab.recordable)?.id ?? ''))
      await loadPair()
    } catch {
      onError('Студия не отвечает. Перезапустите ее.')
    } finally {
      setRefreshing(false)
    }
  }

  useEffect(() => {
    if (source !== 'tab') return
    void loadPair()
    const timer = window.setInterval(() => { void loadPair() }, 2000)
    return () => window.clearInterval(timer)
  }, [source])

  async function copyToken() {
    if (!pair?.token) return
    const ok = await copyTextToClipboard(pair.token, desktop)
    if (ok) {
      onError('')
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } else {
      setCopied(false)
      onError('Не удалось скопировать токен. Выделите его и скопируйте вручную.')
    }
  }

  async function startTabRecording() {
    if (!localName.trim()) {
      onError('Укажите название урока')
      return
    }
    if (!tabId) {
      onError('Выберите вкладку')
      return
    }
    const threshold = Number(matchThreshold)
    setBusy(true)
    onError('')
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 30_000)
    try {
      const response = await studioFetch('/api/extension/record/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          tabId: Number(tabId),
          lessonName: localName,
          mode,
          autoRenderMatchThreshold: Number.isFinite(threshold) ? Math.round(threshold) : 85,
        }),
      })
      const payload = await response.json() as { error?: string }
      if (!response.ok) {
        onError(payload.error ?? 'Не удалось начать запись вкладки')
        return
      }
      const selected = tabs.find((tab) => tab.id === tabId)
      onStarted({
        lessonName: localName,
        url: selected?.url ?? '',
        mode,
        waitForStart: false,
      })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        onError('Превышено время ожидания старта записи (30 с). Проверьте вкладку браузера и доступ к папке данных студии.')
      } else {
        onError('Студия не отвечает. Перезапустите ее.')
      }
    } finally {
      window.clearTimeout(timer)
      setBusy(false)
    }
  }

  return (
    <section>
      <div className="row create-kind" role="radiogroup" aria-label="Как записывать браузер">
        <button type="button" className={source === 'launch' ? 'primary' : 'tertiary'} onClick={() => setSource('launch')}>
          Запустить браузер из студии
        </button>
        <button type="button" className={source === 'tab' ? 'primary' : 'tertiary'} onClick={() => setSource('tab')}>
          Вкладка уже открытого браузера
        </button>
      </div>
      {source === 'launch' ? children : (
        <>
          <h1>Запись вкладки</h1>
          <p>Откройте нужный сайт в своём браузере и войдите заранее. Студия запишет выбранную вкладку через расширение.</p>
          <label>Название урока
            <input name="extensionLessonName" value={localName} onChange={(event) => setLocalName(event.target.value)} placeholder="Например: Поиск документа" />
          </label>
          <div className="extension-pair">
            <p className={pair?.connected ? 'status-ok' : 'hint'}>
              {pair?.connected ? 'Расширение подключено к студии' : 'Расширение пока не подключено'}
            </p>
            <p className="hint">Порт студии: {pair?.port ?? '—'}. Скопируйте токен и вставьте его во всплывающем окне расширения.</p>
            <div className="row">
              <code className="pair-token">{pair?.token ?? '…'}</code>
              <button type="button" className="tertiary" onClick={() => void copyToken()}>{copied ? 'Скопировано' : 'Скопировать токен'}</button>
              {desktop?.openExtensionFolder && (
                <button type="button" className="tertiary" onClick={() => { void desktop.openExtensionFolder?.() }}>
                  Открыть папку расширения
                </button>
              )}
            </div>
            <ol className="hint">
              {EXTENSION_SETUP_STEPS.map((step) => <li key={step}>{step}</li>)}
            </ol>
          </div>
          <label className="check wide">
            <input
              type="checkbox"
              name="muteMic"
              checked={muteMic}
              onChange={(event) => onMuteMic(event.target.checked)}
            />
            Без звука
          </label>
          <p className="hint">Микрофон включится только после начала записи вкладки, если звук не выключен.</p>
          <div className="tab-pick" role="listbox" aria-label="Открытые вкладки">
            <div className="row">
              <strong>Выбрать вкладку и начать запись</strong>
              <button type="button" className="tertiary" disabled={refreshing} onClick={() => void refreshTabs()}>
                {refreshing ? 'Обновляю…' : 'Обновить'}
              </button>
            </div>
            {tabs.length === 0 && <p className="hint">Список пуст. Подключите расширение и нажмите «Обновить».</p>}
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="option"
                aria-selected={tab.id === tabId}
                disabled={!tab.recordable}
                className={`tab-card${tab.id === tabId ? ' selected' : ''}${tab.recordable ? '' : ' unavailable'}`}
                onClick={() => { if (tab.recordable) setTabId(tab.id) }}
              >
                <strong>{tab.title || 'Вкладка без названия'}{tab.active ? ' · активная' : ''}</strong>
                <span>{tab.url || 'Без адреса'}{tab.recordable ? '' : ` · ${tab.reason ?? 'нельзя записать'}`}</span>
              </button>
            ))}
          </div>
          <div className="action-bar">
            <button type="button" className="primary" disabled={busy || !pair?.connected || !tabId} onClick={() => void startTabRecording()}>
              {busy ? 'Начинаю…' : 'Начать запись'}
            </button>
            <button type="button" className="tertiary" onClick={onCancel}>Отмена</button>
          </div>
        </>
      )}
    </section>
  )
}
