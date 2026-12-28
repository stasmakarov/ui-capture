import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, session, shell } from 'electron'
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { applyDataEnv, cacheRoot, readConfig, writeConfig, type StudioConfig } from './config.ts'
import { checkUpdatesNow, startUpdater } from './updater.ts'
import { findLaunchUrl } from './findLaunchUrl.ts'
import { PendingLaunchUrls } from './pendingLaunchUrls.ts'
import { parseCreateMode, parseLaunchUrl } from '../../tools/studio/launchUrl.ts'
import { platformLinkErrorMessage } from '../../tools/studio/platformLinkMessage.ts'
import { flushLog, installConsoleFileHook, log } from '../../tools/studio/log.ts'
import { isInsideOneDrive } from '../../tools/studio/studioPaths.ts'

type StudioServer = { url: string; secret: string; close: () => Promise<void> }

let mainWindow: BrowserWindow | null = null
let studio: StudioServer | null = null
let config: StudioConfig
let lessonsDir = ''
let lastPlatformError: string | null = null
const pendingLaunchUrls = new PendingLaunchUrls()

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    const url = findLaunchUrl(argv)
    if (url) {
      if (!studio) pendingLaunchUrls.enqueue(url)
      else void handleLaunchUrl(url)
    }
    mainWindow?.show()
    mainWindow?.focus()
  })
}

if (process.defaultApp) {
  app.setAsDefaultProtocolClient('uitrainer', process.execPath, [path.resolve(process.argv[1] ?? '.')])
} else {
  app.setAsDefaultProtocolClient('uitrainer')
}

app.on('open-url', (event, url) => {
  event.preventDefault()
  if (!studio) {
    pendingLaunchUrls.enqueue(url)
    return
  }
  void handleLaunchUrl(url)
})

function staticDir(): string | undefined {
  if (app.isPackaged) return path.join(process.resourcesPath, 'studio-ui')
  const fromRepo = path.join(path.dirname(path.dirname(__dirname)), 'dist')
  if (existsSync(path.join(fromRepo, 'index.html'))) return fromRepo
  return undefined
}

function bundledFfmpegDir(): string | undefined {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'ffmpeg')]
    : [path.join(__dirname, '..', 'ffmpeg')]
  return candidates.find((dir) => existsSync(dir))
}

function bundledYtdlpDir(): string | undefined {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'ytdlp')]
    : [path.join(__dirname, '..', 'ytdlp')]
  return candidates.find((dir) => existsSync(dir))
}

function extensionDir(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'browser-extension')
  return path.join(__dirname, '..', '..', 'extension', 'unpacked')
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => {
      server.close(() => resolve(true))
    })
  })
}

async function askPort(busy: number): Promise<number | null> {
  const prompt = new BrowserWindow({
    width: 420,
    height: 220,
    parent: mainWindow ?? undefined,
    modal: Boolean(mainWindow),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs') },
  })
  const html = `<!doctype html><meta charset="utf-8"><title>Порт занят</title>
  <body style="margin:0;font-family:Inter,'Segoe UI',system-ui,sans-serif;background:#F4F7F8;color:#182931;padding:20px">
  <p style="margin:0 0 12px">Порт ${busy} занят. Укажите другой (1024–65535).</p>
  <form id="f"><input id="p" type="number" min="1024" max="65535" value="${busy + 1}" required
    style="width:100%;box-sizing:border-box;min-height:36px;border:1px solid #DCE5E9;border-radius:8px;padding:8px 12px;margin-bottom:12px">
  <button type="submit" style="background:#00A59C;color:#fff;border:0;border-radius:8px;min-height:36px;padding:0 16px;font-weight:600">Запустить</button>
  <button type="button" id="c" style="background:transparent;color:#008982;border:0;border-radius:8px;min-height:36px;padding:0 16px;font-weight:600">Отмена</button></form>
  <script>
    document.getElementById('f').onsubmit = (e) => {
      e.preventDefault()
      window.portDialog.submit(Number(document.getElementById('p').value))
    }
    document.getElementById('c').onclick = () => window.portDialog.cancel()
  </script></body>`
  await prompt.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
  return new Promise((resolve) => {
    const done = (port: number | null) => {
      ipcMain.removeListener('port-chosen', onChosen)
      if (!prompt.isDestroyed()) prompt.close()
      resolve(port)
    }
    const onChosen = (_event: Electron.IpcMainEvent, port: number | null) => {
      if (port == null) {
        done(null)
        return
      }
      if (!Number.isInteger(port) || port < 1024 || port > 65535) return
      done(port)
    }
    ipcMain.on('port-chosen', onChosen)
    prompt.on('closed', () => done(null))
  })
}

let processHooks = false

function hookConsole() {
  installConsoleFileHook()
}

async function startHttp(current: StudioConfig): Promise<StudioServer> {
  process.env.UITRAINER_LOG_DIR = app.getPath('logs')
  hookConsole()
  if (!processHooks) {
    processHooks = true
    process.on('uncaughtException', (error) => {
      log.error('uncaughtException', error)
      void flushLog().finally(() => app.exit(1))
    })
    process.on('unhandledRejection', (reason) => log.error('unhandledRejection', reason))
  }
  const dirs = applyDataEnv(current)
  const ffmpegDir = bundledFfmpegDir()
  if (ffmpegDir) process.env.UITRAINER_FFMPEG_DIR = ffmpegDir
  const ytdlpDir = bundledYtdlpDir()
  if (ytdlpDir) process.env.UITRAINER_YTDLP_DIR = ytdlpDir
  process.env.UITRAINER_YTDLP_CACHE = path.join(cacheRoot(), 'ytdlp')
  lessonsDir = dirs.lessonsDir
  await mkdir(dirs.lessonsDir, { recursive: true })
  await mkdir(dirs.capturesDir, { recursive: true })
  log.info('Старт студии', {
    version: app.getVersion(),
    os: `${os.platform()} ${os.release()}`,
    dataDir: current.dataDir,
    platformDir: dirs.platformDir,
    port: current.port,
    modelDir: dirs.modelDir,
    browsersDir: dirs.browsersDir,
    cacheRoot: cacheRoot(),
    logsDir: process.env.UITRAINER_LOG_DIR,
    oneDrive: isInsideOneDrive(current.dataDir),
  })
  const { startStudio } = require('./server.cjs') as typeof import('../../tools/studio/server.ts')
  return startStudio({
    port: current.port,
    open: false,
    lessonsDir: dirs.lessonsDir,
    capturesDir: dirs.capturesDir,
    staticDir: staticDir(),
    studioVersion: app.getVersion(),
    oneDriveWarningDismissed: current.oneDriveWarningDismissed,
    onConfigPatch: async (patch) => {
      config = { ...config, ...patch }
      await writeConfig(config)
    },
  })
}

async function ensureStudio(): Promise<void> {
  config = await readConfig()
  for (;;) {
    const free = await isPortFree(config.port)
    if (free) break
    const next = await askPort(config.port)
    if (next == null) {
      app.quit()
      return
    }
    const nextFree = await isPortFree(next)
    if (!nextFree) {
      await dialog.showMessageBox({ type: 'warning', message: `Порт ${next} занят` })
      continue
    }
    config = { ...config, port: next }
    await writeConfig(config)
    break
  }
  studio = await startHttp(config)
  startUpdater()
}

function reportPlatformError(message: string): void {
  lastPlatformError = message
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('desktop:platform-error', message)
    mainWindow.show()
    mainWindow.focus()
  }
}

async function handleLaunchUrl(raw: string): Promise<void> {
  try {
    const task = parseLaunchUrl(raw)
    if (!studio) {
      pendingLaunchUrls.enqueue(raw)
      return
    }
    const linkResponse = await fetch(new URL('/api/platform/link', studio.url), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Studio-Secret': studio.secret,
        Origin: new URL(task.server).origin,
      },
      body: JSON.stringify({ server: task.server, ticket: task.ticket, course: task.course, mode: task.mode }),
      signal: AbortSignal.timeout(5000),
    })
    let linkBody: { error?: string; createMode?: string } = {}
    try {
      linkBody = await linkResponse.json() as { error?: string; createMode?: string }
    } catch {
      linkBody = {}
    }
    if (!linkResponse.ok) {
      const message = platformLinkErrorMessage(linkResponse.status, linkBody)
      log.error('Ошибка подключения к платформе', { status: linkResponse.status, message })
      reportPlatformError(message)
      return
    }
    lastPlatformError = null
    const next = new URL(studio.url)
    next.searchParams.set('mode', parseCreateMode(linkBody.createMode ?? task.mode))
    if (mainWindow) await mainWindow.loadURL(next.toString())
    else await createWindow()
    mainWindow?.webContents.send('desktop:platform-error', null)
    mainWindow?.webContents.send('desktop:platform-linked')
    mainWindow?.show()
    mainWindow?.focus()
  } catch (error) {
    const message = error instanceof Error
      ? (error.name === 'TimeoutError'
        ? 'Превышено время ожидания подключения к платформе (5 с)'
        : error.message)
      : String(error)
    log.error('Исключение при подключении к платформе', error)
    reportPlatformError(message)
  }
}

function originFor(port: number): string {
  return `http://127.0.0.1:${port}`
}

async function createWindow(): Promise<void> {
  if (!studio) return
  const origin = originFor(config.port)
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents.getURL()
    callback(permission === 'media' && url.startsWith(origin))
  })
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 900,
    title: 'Тренажёр FinXXI · Студия',
    backgroundColor: '#F4F7F8',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: false,
    },
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })
  await mainWindow.loadURL(studio.url)
}

function installMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'Справка',
      submenu: [
        {
          label: 'О программе',
          click: () => {
            mainWindow?.webContents.send('desktop:open-about')
            void mainWindow?.webContents.executeJavaScript(
              "document.querySelector('button.tertiary') && Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'О программе')?.click()",
            )
          },
        },
        {
          label: 'Проверить обновления',
          click: () => {
            void checkUpdatesNow()
          },
        },
        {
          label: 'Открыть логи',
          click: () => {
            void shell.openPath(app.getPath('logs'))
          },
        },
      ],
    },
  ]
  if (process.platform === 'darwin') {
    template.unshift({ role: 'appMenu' })
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

ipcMain.handle('desktop:getConfig', async () => config)
ipcMain.handle('desktop:getLastPlatformError', () => lastPlatformError)
ipcMain.handle('desktop:getAppVersion', () => app.getVersion())
ipcMain.handle('desktop:copyText', (_event, text: unknown) => {
  if (typeof text !== 'string' || !text) return false
  clipboard.writeText(text)
  return clipboard.readText() === text
})
ipcMain.handle('desktop:checkUpdates', () => checkUpdatesNow())
ipcMain.handle('desktop:pickDataDir', async () => {
  const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
    properties: ['openDirectory', 'createDirectory'],
  })
  return result.canceled ? null : result.filePaths[0]
})
ipcMain.handle('desktop:openExtensionFolder', async () => {
  const dir = extensionDir()
  if (!existsSync(dir)) return null
  await shell.openPath(dir)
  return dir
})
ipcMain.handle('desktop:pickBrowserExe', async () => {
  const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
    title: 'Выберите браузер',
    properties: ['openFile'],
    filters: [{ name: 'Программы', extensions: ['exe'] }],
  })
  if (result.canceled) return null
  const picked = result.filePaths[0] ?? ''
  if (!picked.toLowerCase().endsWith('.exe')) return null
  return picked
})
ipcMain.handle('desktop:saveSettings', async (_event, payload: { dataDir: string; port: number; migrate: 'move' | 'switch' | null }) => {
  const port = Number(payload.port)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return { error: 'Порт должен быть от 1024 до 65535' }
  if (!(await isPortFree(port)) && port !== config.port) return { error: `Порт ${port} занят` }
  const nextDir = payload.dataDir.trim()
  if (!nextDir) return { error: 'Укажите папку данных' }
  if (payload.migrate === 'move' && nextDir !== config.dataDir) {
    try {
      const entries = existsSync(nextDir) ? await readdir(nextDir) : []
      if (entries.length > 0) {
        const confirm = await dialog.showMessageBox(mainWindow ?? undefined, {
          type: 'warning',
          buttons: ['Отмена', 'Перенести'],
          defaultId: 0,
          message: 'Новая папка не пуста. Перенести данные всё равно?',
        })
        if (confirm.response !== 1) return { error: 'Перенос отменён' }
      }
      await mkdir(nextDir, { recursive: true })
      for (const name of ['lessons', 'captures']) {
        const from = path.join(config.dataDir, name)
        if (existsSync(from)) await cp(from, path.join(nextDir, name), { recursive: true })
      }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }
  if (payload.migrate === 'switch' && nextDir !== config.dataDir) {
    await dialog.showMessageBox(mainWindow ?? undefined, {
      type: 'info',
      message: 'Старые уроки остались в прежней папке.',
    })
  }
  config = { ...config, dataDir: nextDir, port }
  await writeConfig(config)
  await dialog.showMessageBox(mainWindow ?? undefined, { message: 'Перезапустите студию, чтобы применить настройки.' })
  return { ok: true as const }
})

app.whenReady().then(async () => {
  if (!app.isPackaged) process.chdir(path.join(__dirname, '..', '..'))
  installMenu()
  await ensureStudio()
  await createWindow()
  const cold = findLaunchUrl(process.argv)
  if (cold) pendingLaunchUrls.enqueue(cold)
  await pendingLaunchUrls.flush(async (url) => {
    await handleLaunchUrl(url)
  })
})

app.on('window-all-closed', () => {
  void studio?.close()
  app.quit()
})

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
})
