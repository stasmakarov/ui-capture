import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import type { Browser } from 'playwright'
import { parseAutoRenderMatchThreshold } from '../../shared/lesson.ts'
import { createWindowsRegistry, executableFromRegistryPath, type WindowsRegistry } from './windowsRegistry.ts'

export type BrowserId = 'chromium' | 'chrome' | 'yandex' | 'chromium-gost' | 'custom'

export type BrowserOption = {
  id: BrowserId
  label: string
  available: boolean
  executablePath: string
  channel: string
  gostSuitable: boolean
}

export type DetectBrowsersDeps = {
  exists?: (file: string) => boolean
  chromiumReady?: (existsFn: (file: string) => boolean) => boolean
  platform?: string
  env?: NodeJS.ProcessEnv
  homedir?: string
  registry?: WindowsRegistry | null
}

const home = os.homedir()

export const browserCandidates: Array<{ id: Exclude<BrowserId, 'chromium' | 'custom'>; label: string; paths: string[]; channel: string }> = [
  {
    id: 'chrome',
    label: 'Google Chrome',
    channel: 'chrome',
    paths: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      path.join(home, 'AppData/Local/Google/Chrome/Application/chrome.exe'),
    ],
  },
  {
    id: 'yandex',
    label: 'Яндекс Браузер',
    channel: '',
    paths: [
      '/Applications/Yandex.app/Contents/MacOS/Yandex',
      '/Applications/Yandex Browser.app/Contents/MacOS/Yandex Browser',
      '/Applications/Yandex Browser.app/Contents/MacOS/Yandex',
      path.join(home, 'Applications/Yandex.app/Contents/MacOS/Yandex'),
      '/usr/bin/yandex-browser',
      path.join(home, 'AppData/Local/Yandex/YandexBrowser/Application/browser.exe'),
    ],
  },
]

const KNOWN_BROWSER_IDS: BrowserId[] = ['chromium', 'chrome', 'yandex', 'chromium-gost', 'custom']

export function isBrowserId(value: string | undefined): value is BrowserId {
  return Boolean(value && KNOWN_BROWSER_IDS.includes(value as BrowserId))
}

export function playwrightChromiumPath(): string {
  const require = createRequire(typeof __filename === 'string' ? __filename : import.meta.url)
  const playwright = require('playwright') as { chromium: { executablePath: () => string } }
  return playwright.chromium.executablePath()
}

export function chromiumInstalled(
  exists: (file: string) => boolean = existsSync,
  executablePath: () => string = playwrightChromiumPath,
): boolean {
  try {
    const file = executablePath()
    return Boolean(file) && exists(file)
  } catch {
    return false
  }
}

function windowsRoots(env: NodeJS.ProcessEnv, homedir: string): { local: string; pf: string; pf86: string } {
  return {
    local: env.LOCALAPPDATA || path.win32.join(homedir, 'AppData', 'Local'),
    pf: env.ProgramFiles || env.PROGRAMFILES || 'C:\\Program Files',
    pf86: env['ProgramFiles(x86)'] || env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)',
  }
}

function winJoin(root: string, ...parts: string[]): string {
  return path.win32.join(root, ...parts)
}

export function windowsBrowserPaths(env: NodeJS.ProcessEnv = process.env, homedir: string = os.homedir()): {
  chrome: string[]
  yandex: string[]
  gost: string[]
} {
  const { local, pf, pf86 } = windowsRoots(env, homedir)
  return {
    chrome: [
      winJoin(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      winJoin(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      winJoin(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ],
    yandex: [
      winJoin(local, 'Yandex', 'YandexBrowser', 'Application', 'browser.exe'),
      winJoin(pf, 'Yandex', 'YandexBrowser', 'Application', 'browser.exe'),
      winJoin(pf86, 'Yandex', 'YandexBrowser', 'Application', 'browser.exe'),
      winJoin(local, 'Yandex', 'YandexBrowserCorp', 'Application', 'browser.exe'),
      winJoin(pf, 'Yandex', 'YandexBrowserCorp', 'Application', 'browser.exe'),
      winJoin(pf86, 'Yandex', 'YandexBrowserCorp', 'Application', 'browser.exe'),
    ],
    gost: [
      winJoin(pf, 'Chromium-Gost', 'Application', 'chrome.exe'),
      winJoin(pf86, 'Chromium-Gost', 'Application', 'chrome.exe'),
      winJoin(local, 'Chromium-Gost', 'Application', 'chrome.exe'),
      winJoin(pf, 'Chromium-Gost', 'chrome.exe'),
      winJoin(pf86, 'Chromium-Gost', 'chrome.exe'),
      winJoin(local, 'Chromium-Gost', 'chrome.exe'),
      winJoin(pf, 'Chromium', 'Application', 'chrome.exe'),
      winJoin(pf86, 'Chromium', 'Application', 'chrome.exe'),
      winJoin(local, 'Chromium', 'Application', 'chrome.exe'),
    ],
  }
}

const UNINSTALL_ROOTS = [
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
]

const APP_PATH_KEYS = [
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\browser.exe',
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\browser.exe',
]

function firstExisting(paths: string[], exists: (file: string) => boolean): string {
  return paths.find((file) => file && exists(file)) ?? ''
}

function classifyExecutable(file: string): Exclude<BrowserId, 'chromium' | 'custom'> | null {
  const lower = file.replace(/\//g, '\\').toLowerCase()
  if (lower.includes('chromium-gost') || lower.includes('chromium\\application\\chrome.exe')) return 'chromium-gost'
  if (lower.includes('yandexbrowsercorp') || lower.includes('yandexbrowser') || lower.includes('\\yandex\\')) return 'yandex'
  if (lower.includes('\\google\\chrome\\')) return 'chrome'
  return null
}

function uninstallMatch(displayName: string): Exclude<BrowserId, 'chromium' | 'custom'> | null {
  const name = displayName.toLowerCase()
  if (name.includes('gost') || name.includes('гост')) return 'chromium-gost'
  if (name.includes('яндекс') || name.includes('yandex')) return 'yandex'
  if (name.includes('google chrome') || name === 'chrome') return 'chrome'
  return null
}

function registryCandidates(registry: WindowsRegistry, exists: (file: string) => boolean): Record<'chrome' | 'yandex' | 'chromium-gost', string> {
  const found = { chrome: '', yandex: '', 'chromium-gost': '' }
  const consider = (file: string, hint?: Exclude<BrowserId, 'chromium' | 'custom'> | null) => {
    const exe = executableFromRegistryPath(file)
    if (!exe || !exists(exe)) return
    const id = hint ?? classifyExecutable(exe)
    if (!id || found[id]) return
    found[id] = exe
  }
  for (const key of APP_PATH_KEYS) {
    consider(registry.readValue(key, '') ?? '')
  }
  for (const root of UNINSTALL_ROOTS) {
    for (const sub of registry.listSubkeys(root)) {
      const key = `${root}\\${sub}`
      const display = registry.readValue(key, 'DisplayName') ?? ''
      const hint = uninstallMatch(display)
      if (!hint) continue
      const icon = executableFromRegistryPath(registry.readValue(key, 'DisplayIcon'))
      if (icon) consider(icon, hint)
      const location = (registry.readValue(key, 'InstallLocation') ?? '').trim()
      if (!location) continue
      const guesses = hint === 'yandex'
        ? [winJoin(location, 'browser.exe'), winJoin(location, 'Application', 'browser.exe')]
        : [winJoin(location, 'chrome.exe'), winJoin(location, 'Application', 'chrome.exe')]
      for (const guess of guesses) consider(guess, hint)
    }
  }
  return found
}

function resolveDeps(
  existsOrDeps: ((file: string) => boolean) | DetectBrowsersDeps,
  chromiumReady?: (existsFn: (file: string) => boolean) => boolean,
): Required<Pick<DetectBrowsersDeps, 'exists' | 'platform' | 'env' | 'homedir'>> & {
  chromiumReady: (existsFn: (file: string) => boolean) => boolean
  registry: WindowsRegistry | null
} {
  const deps: DetectBrowsersDeps = typeof existsOrDeps === 'function' ? { exists: existsOrDeps, chromiumReady } : existsOrDeps
  const exists = deps.exists ?? existsSync
  const platform = deps.platform ?? process.platform
  return {
    exists,
    platform,
    env: deps.env ?? process.env,
    homedir: deps.homedir ?? os.homedir(),
    chromiumReady: deps.chromiumReady ?? chromiumReady ?? ((existsFn) => chromiumInstalled(existsFn)),
    registry: deps.registry === undefined ? createWindowsRegistry(platform) : deps.registry,
  }
}

export function detectBrowsers(
  existsOrDeps: ((file: string) => boolean) | DetectBrowsersDeps = existsSync,
  chromiumReady: (existsFn: (file: string) => boolean) => boolean = (existsFn) => chromiumInstalled(existsFn),
): BrowserOption[] {
  const deps = resolveDeps(existsOrDeps, chromiumReady)
  const windows = windowsBrowserPaths(deps.env, deps.homedir)
  const registryFound = deps.registry ? registryCandidates(deps.registry, deps.exists) : { chrome: '', yandex: '', 'chromium-gost': '' }

  const chromePath = firstExisting([
    ...browserCandidates.find((item) => item.id === 'chrome')!.paths,
    ...windows.chrome,
    registryFound.chrome,
  ], deps.exists)
  const yandexPath = firstExisting([
    ...browserCandidates.find((item) => item.id === 'yandex')!.paths,
    ...windows.yandex,
    registryFound.yandex,
  ], deps.exists)
  const gostPath = firstExisting([
    ...windows.gost,
    registryFound['chromium-gost'],
  ], deps.exists)

  return [
    { id: 'chromium-gost', label: 'Chromium-Gost', available: gostPath.length > 0, executablePath: gostPath, channel: '', gostSuitable: true },
    { id: 'yandex', label: 'Яндекс Браузер', available: yandexPath.length > 0, executablePath: yandexPath, channel: '', gostSuitable: true },
    { id: 'chrome', label: 'Google Chrome', available: chromePath.length > 0, executablePath: chromePath, channel: 'chrome', gostSuitable: false },
    { id: 'chromium', label: 'Встроенный Chromium', available: deps.chromiumReady(deps.exists), executablePath: '', channel: '', gostSuitable: false },
    { id: 'custom', label: 'Другой браузер', available: true, executablePath: '', channel: '', gostSuitable: false },
  ]
}

export type BrowserLaunch = { channel?: string; executablePath?: string }

export function resolveBrowserLaunch(choice: BrowserId, customPath: string, options = detectBrowsers()): BrowserLaunch {
  if (choice === 'chromium') return {}
  if (choice === 'custom') {
    if (!customPath.trim()) throw new Error('Выберите файл браузера.')
    return { executablePath: customPath.trim() }
  }
  const match = options.find((item) => item.id === choice)
  if (!match?.available || !match.executablePath) {
    throw new Error(`${match?.label ?? 'Браузер'} не найден. Выберите другой браузер или укажите файл программы.`)
  }
  return { executablePath: match.executablePath }
}

function sameLaunch(left: BrowserLaunch, right: BrowserLaunch): boolean {
  return (left.channel ?? '') === (right.channel ?? '') && (left.executablePath ?? '') === (right.executablePath ?? '')
}

export function headlessLaunchAttempts(
  preferred: BrowserLaunch,
  options = detectBrowsers(),
  chromiumReady = chromiumInstalled(),
): BrowserLaunch[] {
  const attempts: BrowserLaunch[] = []
  const add = (item: BrowserLaunch) => {
    if (attempts.some((existing) => sameLaunch(existing, item))) return
    attempts.push(item)
  }
  if (preferred.executablePath || preferred.channel) add(preferred)
  else if (chromiumReady) add({})
  if (chromiumReady) add({})
  const chrome = options.find((item) => item.id === 'chrome' && item.available && item.executablePath)
  if (chrome) add({ executablePath: chrome.executablePath })
  add({ channel: 'chrome' })
  add({ channel: 'msedge' })
  return attempts
}

export function resolveHeadlessLaunch(
  preferred: BrowserLaunch,
  options = detectBrowsers(),
  chromiumReady = chromiumInstalled(),
): BrowserLaunch {
  const attempts = headlessLaunchAttempts(preferred, options, chromiumReady)
  if (!chromiumReady) {
    const system = attempts.find((item) => item.executablePath)
    if (system) return system
  }
  const first = attempts[0]
  if (!first) throw new Error('Не найден браузер для сборки урока. Установите Chromium или Google Chrome.')
  return first
}

function requestedBrowser(value: string | undefined): BrowserId {
  if (isBrowserId(value)) return value
  return 'chromium'
}

/** Путь профиля нельзя прислать с клиента: каталог выбирает только сервер. */
export function rejectClientProfilePath(requested: { profilePath?: unknown }): void {
  if (!Object.prototype.hasOwnProperty.call(requested, 'profilePath')) return
  const value = requested.profilePath
  if (value == null) return
  if (typeof value === 'string' && value.trim() === '') return
  throw new Error('Путь к профилю браузера нельзя передать в запросе.')
}

export function rejectClientExecutablePath(requested: { executablePath?: unknown }): void {
  if (!Object.prototype.hasOwnProperty.call(requested, 'executablePath')) return
  const value = requested.executablePath
  if (value == null) return
  if (typeof value === 'string' && value.trim() === '') return
  throw new Error('Путь к браузеру нельзя передать в запросе.')
}

/**
 * Путь к браузеру для записи не берётся произвольно из тела HTTP-запроса.
 * Для chrome/yandex/chromium-gost/chromium — только путь из списка найденных браузеров.
 * Для «другого» — только путь, уже записанный в локальных настройках.
 * Если в запросе передан путь найденного браузера, выбирается этот браузер из списка.
 */
export function resolveRecordingRequest(
  requested: { browser?: string; executablePath?: string; profilePath?: unknown; persistentProfile?: unknown },
  saved: StudioSettings,
  options: BrowserOption[] = detectBrowsers(),
): StudioSettings {
  rejectClientProfilePath(requested)
  const browser = requestedBrowser(requested.browser)
  const supplied = (requested.executablePath ?? '').trim()
  const savedPath = saved.executablePath.trim()
  const persistentProfile = typeof requested.persistentProfile === 'boolean' ? requested.persistentProfile : saved.persistentProfile
  if (browser !== 'custom') {
    const known = options.find((item) => item.id === browser)
    const allowedPath = known?.executablePath ?? ''
    if (supplied && supplied !== allowedPath) {
      throw new Error('Путь к браузеру нельзя передать в запросе. Для выбранного браузера используется найденный путь.')
    }
    return { browser, executablePath: '', autoRenderMatchThreshold: saved.autoRenderMatchThreshold, persistentProfile }
  }
  if (!supplied || supplied === savedPath) {
    return { browser: 'custom', executablePath: savedPath, autoRenderMatchThreshold: saved.autoRenderMatchThreshold, persistentProfile }
  }
  const listed = options.find((item) => item.id !== 'custom' && item.id !== 'chromium' && item.executablePath === supplied)
  if (listed) return { browser: listed.id, executablePath: '', autoRenderMatchThreshold: saved.autoRenderMatchThreshold, persistentProfile }
  throw new Error('Путь к браузеру нельзя передать в запросе. Укажите его в локальных настройках студии или выберите найденный браузер.')
}

export function isSystemRecordingBrowser(id: BrowserId): boolean {
  return id === 'chrome' || id === 'yandex' || id === 'chromium-gost'
}

export function assertRecordingBrowser(
  choice: BrowserId,
  customPath: string,
  options = detectBrowsers(),
  chromiumReady = chromiumInstalled(),
): BrowserLaunch {
  const system = options.some((item) => isSystemRecordingBrowser(item.id) && item.available)
  if (!chromiumReady && !system && choice !== 'custom') {
    throw new Error('Не найден браузер для записи. Установите Chromium, Google Chrome, Яндекс Браузер или Chromium-Gost.')
  }
  if (choice === 'chromium' && !chromiumReady) {
    throw new Error('Chromium не установлен. Выберите Google Chrome, Яндекс Браузер или Chromium-Gost, либо установите Chromium.')
  }
  return resolveBrowserLaunch(choice, customPath, options)
}

export async function launchHeadless(
  preferred: BrowserLaunch,
  options = detectBrowsers(),
  chromiumReady = chromiumInstalled(),
): Promise<Browser> {
  const { chromium } = await import('playwright')
  const attempts = headlessLaunchAttempts(preferred, options, chromiumReady)
  let last: unknown
  for (const attempt of attempts) {
    try {
      const launch: { headless: true; channel?: string; executablePath?: string } = { headless: true }
      if (attempt.channel) launch.channel = attempt.channel
      if (attempt.executablePath) launch.executablePath = attempt.executablePath
      return await chromium.launch(launch)
    } catch (error) {
      last = error
    }
  }
  const detail = last instanceof Error ? last.message : String(last ?? '')
  throw new Error(
    detail
      ? `Не найден браузер для сборки урока. Установите Chromium или Google Chrome. ${detail}`
      : 'Не найден браузер для сборки урока. Установите Chromium или Google Chrome.',
  )
}

export const gostBrowserHint = 'Для порталов с сертификатами ГОСТ и электронной подписью выберите Chromium-Gost или Яндекс Браузер.'

export type StudioSettings = {
  browser: BrowserId
  executablePath: string
  autoRenderMatchThreshold: number
  persistentProfile: boolean
}

export function settingsFromSaved(
  parsed: {
    browser?: string
    channel?: string
    executablePath?: string
    autoRenderMatchThreshold?: unknown
    persistentProfile?: unknown
  },
  options = detectBrowsers(),
): StudioSettings {
  const autoRenderMatchThreshold = parseAutoRenderMatchThreshold(parsed.autoRenderMatchThreshold)
  const persistentProfile = parsed.persistentProfile !== false
  if (isBrowserId(parsed.browser) && parsed.browser !== 'custom') {
    return { browser: parsed.browser, executablePath: parsed.executablePath ?? '', autoRenderMatchThreshold, persistentProfile }
  }
  if (parsed.browser === 'custom') {
    return { browser: 'custom', executablePath: parsed.executablePath ?? '', autoRenderMatchThreshold, persistentProfile }
  }
  const executablePath = parsed.executablePath ?? ''
  if (executablePath) {
    const known = options.find((item) => item.executablePath === executablePath)
    if (known && known.id !== 'chromium' && known.id !== 'custom') {
      return { browser: known.id, executablePath: '', autoRenderMatchThreshold, persistentProfile }
    }
    return { browser: 'custom', executablePath, autoRenderMatchThreshold, persistentProfile }
  }
  if (parsed.channel === 'chrome') return { browser: 'chrome', executablePath: '', autoRenderMatchThreshold, persistentProfile }
  return { browser: 'chromium', executablePath: '', autoRenderMatchThreshold, persistentProfile }
}
