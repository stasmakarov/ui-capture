import { describe, expect, it } from 'vitest'
import { isNoiseRecordingTab, keepBrowserExtensions, recordingLaunchArgs } from './interactive.ts'

describe('запуск браузера для ГОСТ', () => {
  it('не отключает расширения у Яндекс Браузера, Chrome и своего пути', () => {
    expect(keepBrowserExtensions({ executablePath: 'C:\\Program Files\\Chromium-Gost\\Application\\chrome.exe', persistentProfile: true })).toBe(true)
    expect(keepBrowserExtensions({ channel: 'chrome' })).toBe(true)
    const launch = recordingLaunchArgs({
      executablePath: 'C:\\Users\\t\\AppData\\Local\\Yandex\\YandexBrowser\\Application\\browser.exe',
      persistentProfile: true,
    })
    expect(launch.ignoreDefaultArgs).toContain('--disable-extensions')
    expect(launch.args).not.toContain('--disable-extensions')
  })

  it('для встроенного Chromium оставляет обычные аргументы Playwright', () => {
    expect(keepBrowserExtensions({})).toBe(false)
    expect(recordingLaunchArgs({}).ignoreDefaultArgs).toBeUndefined()
  })
})

describe('список вкладок', () => {
  it('прячет служебные и пустые вкладки, если есть обычная страница', () => {
    expect(isNoiseRecordingTab('chrome://settings', 'Настройки', true)).toBe(true)
    expect(isNoiseRecordingTab('about:blank', '', true)).toBe(true)
    expect(isNoiseRecordingTab('https://zakupki.gov.ru/', 'Закупки', true)).toBe(false)
    expect(isNoiseRecordingTab('about:blank', '', false)).toBe(false)
  })
})
