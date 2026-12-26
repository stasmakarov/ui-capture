import { describe, expect, it } from 'vitest'
import { detectBrowsers, gostBrowserHint, resolveBrowserLaunch, resolveHeadlessLaunch, resolveRecordingRequest, settingsFromSaved, windowsBrowserPaths } from './browsers.ts'
import type { WindowsRegistry } from './windowsRegistry.ts'

describe('detectBrowsers', () => {
  it('находит Chrome и Яндекс Браузер по путям в /Applications', () => {
    const present = new Set([
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Yandex.app/Contents/MacOS/Yandex',
    ])
    const options = detectBrowsers((file) => present.has(file), () => true)
    expect(options.find((item) => item.id === 'chrome')).toMatchObject({ available: true })
    expect(options.find((item) => item.id === 'yandex')?.executablePath).toContain('Yandex.app')
    expect(options.find((item) => item.id === 'chromium')?.available).toBe(true)
  })

  it('помечает встроенный Chromium недоступным, если бинарника нет', () => {
    const options = detectBrowsers(() => false, () => false)
    expect(options.find((item) => item.id === 'chromium')?.available).toBe(false)
  })

  it('помечает отсутствующий Яндекс Браузер и не даёт его запустить', () => {
    const options = detectBrowsers(() => false)
    expect(options.find((item) => item.id === 'yandex')?.available).toBe(false)
    expect(() => resolveBrowserLaunch('yandex', '', options)).toThrow(/не найден/)
  })
})

describe('resolveHeadlessLaunch', () => {
  it('для сборки урока берёт системный Chrome, если Playwright Chromium нет', () => {
    const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    const options = detectBrowsers((file) => file === chrome, () => false)
    expect(resolveHeadlessLaunch({}, options, false)).toEqual({ executablePath: chrome })
  })
})

describe('settingsFromSaved', () => {
  it('переносит старый путь Яндекс Браузера в пункт списка', () => {
    const yandex = '/Applications/Yandex.app/Contents/MacOS/Yandex'
    const options = detectBrowsers((file) => file === yandex)
    expect(settingsFromSaved({ executablePath: yandex }, options)).toEqual({
      browser: 'yandex',
      executablePath: '',
      autoRenderMatchThreshold: 85,
      persistentProfile: true,
    })
    expect(settingsFromSaved({ channel: 'chrome' }, options)).toEqual({
      browser: 'chrome',
      executablePath: '',
      autoRenderMatchThreshold: 85,
      persistentProfile: true,
    })
    expect(settingsFromSaved({ executablePath: '/opt/browser' }, options)).toEqual({
      browser: 'custom',
      executablePath: '/opt/browser',
      autoRenderMatchThreshold: 85,
      persistentProfile: true,
    })
    expect(settingsFromSaved({ autoRenderMatchThreshold: 90 }, options).autoRenderMatchThreshold).toBe(90)
    expect(settingsFromSaved({ persistentProfile: true }, options).persistentProfile).toBe(true)
    expect(settingsFromSaved({ persistentProfile: false }, options).persistentProfile).toBe(false)
  })
})

describe('resolveRecordingRequest', () => {
  const yandex = '/Applications/Yandex.app/Contents/MacOS/Yandex'
  const options = detectBrowsers((file) => file === yandex, () => true)
  const saved = { browser: 'chromium' as const, executablePath: '', autoRenderMatchThreshold: 90, persistentProfile: false }

  it('для пункта списка берёт найденный браузер и не принимает чужой путь', () => {
    expect(resolveRecordingRequest({ browser: 'yandex' }, saved, options)).toEqual({ browser: 'yandex', executablePath: '', autoRenderMatchThreshold: 90, persistentProfile: false })
    expect(resolveRecordingRequest({ browser: 'chromium' }, saved, options)).toEqual({ browser: 'chromium', executablePath: '', autoRenderMatchThreshold: 90, persistentProfile: false })
    expect(() => resolveRecordingRequest({ browser: 'yandex', executablePath: '/bin/evil' }, saved, options)).toThrow(/нельзя передать/)
    expect(() => resolveRecordingRequest({ browser: 'chromium', executablePath: '/bin/evil' }, saved, options)).toThrow(/нельзя передать/)
  })

  it('для своего браузера берёт путь только из локальных настроек', () => {
    const custom = { browser: 'custom' as const, executablePath: '/opt/browser', autoRenderMatchThreshold: 90, persistentProfile: false }
    expect(resolveRecordingRequest({ browser: 'custom' }, custom, options)).toEqual(custom)
    expect(resolveRecordingRequest({ browser: 'custom', executablePath: '/opt/browser' }, custom, options)).toEqual(custom)
    expect(() => resolveRecordingRequest({ browser: 'custom', executablePath: '/bin/evil' }, custom, options)).toThrow(/нельзя передать/)
  })

  it('путь найденного браузера выбирает этот браузер из списка', () => {
    expect(resolveRecordingRequest({ browser: 'custom', executablePath: yandex }, saved, options)).toEqual({ browser: 'yandex', executablePath: '', autoRenderMatchThreshold: 90, persistentProfile: false })
  })

  it('не принимает путь профиля из запроса и сохраняет флаг постоянного профиля', () => {
    expect(() => resolveRecordingRequest({ browser: 'chromium', profilePath: '/tmp/evil-profile' }, saved, options)).toThrow(/профил/)
    expect(resolveRecordingRequest({ browser: 'chromium', persistentProfile: true }, saved, options).persistentProfile).toBe(true)
    expect(resolveRecordingRequest({ browser: 'chromium', profilePath: '' }, { ...saved, persistentProfile: true }, options).persistentProfile).toBe(true)
  })
})

describe('gostBrowserHint', () => {
  it('объясняет выбор Chromium-Gost и Яндекс Браузера простыми словами', () => {
    expect(gostBrowserHint).toContain('ГОСТ')
    expect(gostBrowserHint).toContain('Chromium-Gost')
    expect(gostBrowserHint).toContain('Яндекс Браузер')
  })
})

describe('обнаружение браузеров Windows', () => {
  const env = {
    LOCALAPPDATA: 'C:\\Users\\teacher\\AppData\\Local',
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  }
  const paths = windowsBrowserPaths(env, 'C:\\Users\\teacher')

  function detect(present: Iterable<string>, registry: WindowsRegistry | null = null) {
    const files = new Set(present)
    return detectBrowsers({
      exists: (file) => files.has(file),
      chromiumReady: () => true,
      platform: 'win32',
      env,
      homedir: 'C:\\Users\\teacher',
      registry,
    })
  }

  it('находит Chromium-Gost, Яндекс Браузер и Chrome в стандартных папках', () => {
    const options = detect([
      paths.gost[0]!,
      paths.yandex[0]!,
      paths.chrome[0]!,
    ])
    expect(options.find((item) => item.id === 'chromium-gost')).toMatchObject({ available: true, executablePath: paths.gost[0], gostSuitable: true })
    expect(options.find((item) => item.id === 'yandex')).toMatchObject({ available: true, executablePath: paths.yandex[0], gostSuitable: true })
    expect(options.find((item) => item.id === 'chrome')).toMatchObject({ available: true, executablePath: paths.chrome[0] })
  })

  it('находит корпоративный Яндекс Браузер', () => {
    const corp = paths.yandex.find((item) => item.includes('YandexBrowserCorp'))
    expect(corp).toBeTruthy()
    const options = detect([corp!])
    expect(options.find((item) => item.id === 'yandex')?.executablePath).toBe(corp)
  })

  it('берёт путь из реестра, если файла нет в стандартной папке', () => {
    const gost = 'D:\\Apps\\Chromium-Gost\\Application\\chrome.exe'
    const yandex = 'D:\\Corp\\YandexBrowserCorp\\Application\\browser.exe'
    const chrome = 'D:\\Chrome\\Application\\chrome.exe'
    const registry: WindowsRegistry = {
      readValue(key, name) {
        if (key.endsWith('App Paths\\chrome.exe') && name === '') return gost
        if (key.endsWith('\\Uninstall\\YandexCorp') && name === 'DisplayName') return 'Яндекс Браузер для организаций'
        if (key.endsWith('\\Uninstall\\YandexCorp') && name === 'DisplayIcon') return `"${yandex}",0`
        if (key.endsWith('\\Uninstall\\GoogleChrome') && name === 'DisplayName') return 'Google Chrome'
        if (key.endsWith('\\Uninstall\\GoogleChrome') && name === 'InstallLocation') return 'D:\\Chrome\\Application'
        return null
      },
      listSubkeys(key) {
        if (key.endsWith('\\Uninstall')) return ['YandexCorp', 'GoogleChrome']
        return []
      },
    }
    const options = detect([gost, yandex, chrome], registry)
    expect(options.find((item) => item.id === 'chromium-gost')?.executablePath).toBe(gost)
    expect(options.find((item) => item.id === 'yandex')?.executablePath).toBe(yandex)
    expect(options.find((item) => item.id === 'chrome')?.executablePath).toBe(chrome)
  })

  it('для chromium-gost не принимает чужой путь из запроса', () => {
    const options = detect([paths.gost[2]!])
    const saved = { browser: 'chromium' as const, executablePath: '', autoRenderMatchThreshold: 85, persistentProfile: true }
    expect(resolveRecordingRequest({ browser: 'chromium-gost' }, saved, options).browser).toBe('chromium-gost')
    expect(() => resolveRecordingRequest({ browser: 'chromium-gost', executablePath: 'C:\\evil.exe' }, saved, options)).toThrow(/нельзя передать/)
  })
})
