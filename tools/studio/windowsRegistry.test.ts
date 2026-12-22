import { describe, expect, it } from 'vitest'
import { executableFromRegistryPath } from './windowsRegistry.ts'

describe('executableFromRegistryPath', () => {
  it('снимает кавычки и номер иконки', () => {
    expect(executableFromRegistryPath('"C:\\Program Files\\Chromium-Gost\\Application\\chrome.exe",0'))
      .toBe('C:\\Program Files\\Chromium-Gost\\Application\\chrome.exe')
    expect(executableFromRegistryPath('C:\\Yandex\\browser.exe')).toBe('C:\\Yandex\\browser.exe')
  })
})
