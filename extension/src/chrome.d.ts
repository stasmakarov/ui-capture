/* Minimal Chrome MV3 types used by the unpacked recorder. */
declare namespace chrome {
  namespace runtime {
    const lastError: { message?: string } | undefined
    function sendMessage(message: unknown): Promise<unknown>
    const onMessage: {
      addListener(callback: (message: unknown, sender: unknown, sendResponse: (response?: unknown) => void) => boolean | void): void
    }
    const onInstalled: { addListener(callback: () => void): void }
    const onStartup: { addListener(callback: () => void): void }
  }
  namespace storage {
    namespace local {
      function get(keys: string[] | string): Promise<Record<string, unknown>>
      function set(items: Record<string, unknown>): Promise<void>
    }
  }
  namespace alarms {
    function create(name: string, info: { periodInMinutes: number }): void
    const onAlarm: { addListener(callback: (alarm: { name: string }) => void): void }
  }
  namespace tabs {
    type Tab = {
      id?: number
      title?: string
      url?: string
      active?: boolean
      windowId?: number
      status?: string
    }
    function query(queryInfo: Record<string, unknown>): Promise<Tab[]>
    function get(tabId: number): Promise<Tab>
    function update(tabId: number, updateProperties: { active?: boolean }): Promise<Tab>
    function captureVisibleTab(windowId: number, options?: { format?: 'png' | 'jpeg' }): Promise<string>
    const onUpdated: {
      addListener(callback: (tabId: number, changeInfo: { status?: string; url?: string }, tab: Tab) => void): void
    }
    const onRemoved: { addListener(callback: (tabId: number) => void): void }
  }
  namespace windows {
    function update(windowId: number, updateInfo: { focused?: boolean }): Promise<unknown>
  }
  namespace scripting {
    function executeScript(injection: {
      target: { tabId: number; allFrames?: boolean; frameIds?: number[] }
      files?: string[]
      func?: (...args: any[]) => unknown
      args?: unknown[]
    }): Promise<Array<{ frameId?: number; result?: unknown }>>
  }
  namespace dom {
    function openOrClosedShadowRoot(element: Element): ShadowRoot | null
  }
  namespace webNavigation {
    function getAllFrames(details: { tabId: number }): Promise<Array<{
      frameId: number
      parentFrameId: number
      url: string
    }> | null>
  }
  namespace action {
    function setBadgeText(details: { text: string }): Promise<void>
    function setBadgeBackgroundColor(details: { color: string }): Promise<void>
  }
}
