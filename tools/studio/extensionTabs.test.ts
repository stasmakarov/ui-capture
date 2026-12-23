import { describe, expect, it } from 'vitest'
import { describeExtensionTab, isInternalBrowserUrl, listRecordableTabs } from './extensionTabs.ts'

describe('вкладки расширения', () => {
  it('помечает служебные страницы как недоступные для записи', () => {
    expect(isInternalBrowserUrl('chrome://extensions')).toBe(true)
    expect(isInternalBrowserUrl('edge://settings')).toBe(true)
    expect(isInternalBrowserUrl('browser://extensions')).toBe(true)
    expect(isInternalBrowserUrl('https://example.test/login')).toBe(false)
    const internal = describeExtensionTab({ tabId: 1, title: 'Расширения', url: 'chrome://extensions', active: true })
    expect(internal.recordable).toBe(false)
    const page = describeExtensionTab({ tabId: 2, title: 'Вход', url: 'https://example.test/login', active: false })
    expect(page.recordable).toBe(true)
    expect(listRecordableTabs([internal, page]).map((tab) => tab.tabId)).toEqual([2])
  })
})
