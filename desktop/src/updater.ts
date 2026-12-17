import { autoUpdater, type ProgressInfo, type UpdateDownloadedEvent, type UpdateInfo } from 'electron-updater'
import { app, BrowserWindow, dialog } from 'electron'
import { unlink } from 'node:fs/promises'
import { InstallerChecksumError, verifyInstallerSha512 } from './installerSha512.ts'
import { log } from '../../tools/studio/log.ts'
import { resolveUpdateFeedUrl, UpdateFeedConfigError } from './updateFeed.ts'

const SIX_HOURS = 6 * 60 * 60 * 1000

let pendingVersion = ''
let configuredFeedUrl = ''

export function startUpdater(): void {
  if (!app.isPackaged) return
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.disableWebInstaller = true
  void configureFeedAndCheck()
  autoUpdater.on('update-available', (info: UpdateInfo) => {
    pendingVersion = info.version
    sendProgress({ version: info.version, percent: 0 })
  })
  autoUpdater.on('download-progress', (progress: ProgressInfo) => {
    sendProgress({ version: pendingVersion || app.getVersion(), percent: Math.round(progress.percent) })
  })
  autoUpdater.on('update-downloaded', (event: UpdateDownloadedEvent) => {
    void onUpdateDownloaded(event)
  })
  autoUpdater.on('error', (error) => {
    void onUpdaterError(error)
  })
  setInterval(() => {
    void configureFeedAndCheck()
  }, SIX_HOURS)
}

export async function checkUpdatesNow(): Promise<void> {
  if (!app.isPackaged) {
    await dialog.showMessageBox({ message: 'Обновления выключены в режиме разработки.' })
    return
  }
  try {
    await applyConfiguredFeed()
  } catch (error) {
    await showFeedConfigError(error)
    return
  }
  try {
    const result = await autoUpdater.checkForUpdates()
    const current = app.getVersion()
    if (result?.isUpdateAvailable) {
      const next = result.updateInfo.version
      pendingVersion = next
      await dialog.showMessageBox({ message: `Найдена версия ${next}, скачиваю…` })
    } else {
      await dialog.showMessageBox({ message: `У вас последняя версия ${current}` })
    }
  } catch (error) {
    const detail = formatUpdaterError(error)
    await dialog.showMessageBox({
      type: 'warning',
      message: `Не удалось проверить обновления (${configuredFeedUrl}). ${detail}`,
    })
  }
}

async function configureFeedAndCheck(): Promise<void> {
  try {
    await applyConfiguredFeed()
  } catch (error) {
    log.warn('[updater]', error instanceof Error ? error.message : String(error))
    return
  }
  await autoUpdater.checkForUpdates().catch(() => undefined)
}

async function applyConfiguredFeed(): Promise<void> {
  const url = await resolveUpdateFeedUrl({
    isPackaged: app.isPackaged,
    resourcesPath: app.isPackaged ? process.resourcesPath : null,
  })
  configuredFeedUrl = url
  autoUpdater.setFeedURL({ provider: 'generic', url })
}

async function onUpdateDownloaded(event: UpdateDownloadedEvent): Promise<void> {
  const expectedSha512 = sha512FromUpdateInfo(event)
  try {
    await verifyInstallerSha512(event.downloadedFile, expectedSha512)
  } catch (error) {
    sendProgress(null)
    pendingVersion = ''
    const detail = error instanceof Error ? error.message : String(error)
    log.error('[updater] проверка sha512 перед установкой:', detail)
    await unlink(event.downloadedFile).catch(() => undefined)
    const win = BrowserWindow.getAllWindows()[0]
    const message =
      error instanceof InstallerChecksumError
        ? detail
        : `Не удалось проверить установщик перед запуском: ${detail}`
    const box = win
      ? dialog.showMessageBox(win, { type: 'error', message })
      : dialog.showMessageBox({ type: 'error', message })
    await box
    return
  }
  sendProgress(null)
  const win = BrowserWindow.getAllWindows()[0]
  const box = win
    ? dialog.showMessageBox(win, {
        type: 'info',
        buttons: ['Перезапустить', 'Позже'],
        defaultId: 0,
        message: 'Обновление загружено и проверено. Перезапустить сейчас?',
      })
    : dialog.showMessageBox({
        type: 'info',
        buttons: ['Перезапустить', 'Позже'],
        defaultId: 0,
        message: 'Обновление загружено и проверено. Перезапустить сейчас?',
      })
  const result = await box
  if (result.response === 0) autoUpdater.quitAndInstall()
}

async function onUpdaterError(error: Error): Promise<void> {
  const downloading = pendingVersion.length > 0
  sendProgress(null)
  const detail = formatUpdaterError(error)
  log.warn('[updater]', detail)
  if (isChecksumMismatch(error)) {
    pendingVersion = ''
    const win = BrowserWindow.getAllWindows()[0]
    const message =
      'Контрольная сумма загруженного установщика не совпадает с фидом (sha512). Обновление отменено.'
    const box = win
      ? dialog.showMessageBox(win, {
          type: 'error',
          buttons: ['Закрыть'],
          message,
          detail,
        })
      : dialog.showMessageBox({ type: 'error', buttons: ['Закрыть'], message, detail })
    await box
    return
  }
  if (!downloading) return
  pendingVersion = ''
  const win = BrowserWindow.getAllWindows()[0]
  const box = win
    ? dialog.showMessageBox(win, {
        type: 'warning',
        buttons: ['Повторить', 'Закрыть'],
        defaultId: 0,
        message: `Не удалось скачать обновление: ${detail}`,
      })
    : dialog.showMessageBox({
        type: 'warning',
        buttons: ['Повторить', 'Закрыть'],
        defaultId: 0,
        message: `Не удалось скачать обновление: ${detail}`,
      })
  const result = await box
  if (result.response === 0) void checkUpdatesNow()
}

function sha512FromUpdateInfo(info: UpdateDownloadedEvent): string {
  const files = info.files
  if (files && files.length > 0) {
    const exe =
      files.find((f) => /\.exe$/i.test(f.url)) ??
      files.find((f) => Boolean(f.sha512))
    if (exe?.sha512) return exe.sha512
  }
  if (info.sha512) return info.sha512
  return ''
}

function isChecksumMismatch(error: Error): boolean {
  const code = (error as Error & { code?: string }).code
  return code === 'ERR_CHECKSUM_MISMATCH'
}

function formatUpdaterError(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

async function showFeedConfigError(error: unknown): Promise<void> {
  const message =
    error instanceof UpdateFeedConfigError
      ? error.message
      : `Настройка фида обновлений: ${formatUpdaterError(error)}`
  log.error('[updater]', message)
  await dialog.showMessageBox({ type: 'warning', message })
}

function sendProgress(payload: { version: string; percent: number } | null): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('desktop:update-progress', payload)
  }
}