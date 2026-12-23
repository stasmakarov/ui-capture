import { isNoiseRecordingTab } from '../capture/interactive.ts'

export type ExtensionTab = {
  id: string
  tabId: number
  title: string
  url: string
  active: boolean
  recordable: boolean
  reason?: string
}

const INTERNAL_PREFIXES = [
  'chrome://',
  'chrome-extension://',
  'chrome-search://',
  'chrome-untrusted://',
  'devtools://',
  'edge://',
  'browser://',
  'yandex://',
  'atom://',
  'gost://',
  'view-source:',
]

export function isInternalBrowserUrl(url: string): boolean {
  const href = url.trim().toLowerCase()
  if (!href) return true
  if (href === 'about:blank' || href === 'about:newtab' || href === 'about:newtab/') return true
  return INTERNAL_PREFIXES.some((prefix) => href.startsWith(prefix))
}

export function describeExtensionTab(input: {
  tabId: number
  title?: string
  url?: string
  active?: boolean
}): ExtensionTab {
  const url = (input.url ?? '').trim()
  const title = (input.title ?? '').trim()
  const internal = isInternalBrowserUrl(url)
  const noise = isNoiseRecordingTab(url, title, true)
  const recordable = !internal && !noise && /^https?:/i.test(url)
  return {
    id: String(input.tabId),
    tabId: input.tabId,
    title,
    url,
    active: input.active === true,
    recordable,
    ...(recordable ? {} : { reason: internal || noise ? 'Служебная страница браузера' : 'Эту вкладку нельзя записать' }),
  }
}

export function listRecordableTabs(tabs: ExtensionTab[]): ExtensionTab[] {
  return tabs.filter((tab) => tab.recordable)
}
