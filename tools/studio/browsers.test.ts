import { describe, expect, it } from 'vitest'
import { detectBrowsers, gostBrowserHint, resolveBrowserLaunch, resolveHeadlessLaunch, resolveRecordingRequest, settingsFromSaved } from './browsers.ts'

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
      persistentProfile: false,
    })
    expect(settingsFromSaved({ channel: 'chrome' }, options)).toEqual({
      browser: 'chrome',
      executablePath: '',
      autoRenderMatchThreshold: 85,
      persistentProfile: false,
    })
    expect(settingsFromSaved({ executablePath: '/opt/browser' }, options)).toEqual({
      browser: 'custom',
      executablePath: '/opt/browser',
      autoRenderMatchThreshold: 85,
      persistentProfile: false,
    })
    expect(settingsFromSaved({ autoRenderMatchThreshold: 90 }, options).autoRenderMatchThreshold).toBe(90)
    expect(settingsFromSaved({ persistentProfile: true }, options).persistentProfile).toBe(true)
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
  it('объясняет выбор Яндекс Браузера простыми словами', () => {
    expect(gostBrowserHint).toContain('российские сертификаты ГОСТ')
    expect(gostBrowserHint).toContain('Яндекс Браузер')
  })
})
