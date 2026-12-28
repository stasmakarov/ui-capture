// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyTextToClipboard } from './copyText.ts'

function setNavigatorClipboard(value: unknown) {
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true })
}

afterEach(() => {
  vi.restoreAllMocks()
  setNavigatorClipboard(undefined)
  delete (document as unknown as { execCommand?: unknown }).execCommand
  document.body.innerHTML = ''
})

describe('copyTextToClipboard', () => {
  it('сначала использует нативный буфер Electron', async () => {
    const writeText = vi.fn(async () => undefined)
    setNavigatorClipboard({ writeText })
    const copyText = vi.fn(async () => true)
    expect(await copyTextToClipboard('tok-1', { copyText })).toBe(true)
    expect(copyText).toHaveBeenCalledWith('tok-1')
    expect(writeText).not.toHaveBeenCalled()
  })

  it('если Electron не скопировал, пробует navigator.clipboard', async () => {
    const writeText = vi.fn(async () => undefined)
    setNavigatorClipboard({ writeText })
    const copyText = vi.fn(async () => false)
    expect(await copyTextToClipboard('tok-2', { copyText })).toBe(true)
    expect(writeText).toHaveBeenCalledWith('tok-2')
  })

  it('если navigator.clipboard падает, копирует через скрытый textarea', async () => {
    setNavigatorClipboard({ writeText: vi.fn(async () => { throw new Error('denied') }) })
    let seen = ''
    const exec = vi.fn(() => {
      const area = document.querySelector('textarea')
      seen = area?.value ?? ''
      return true
    })
    ;(document as unknown as { execCommand: unknown }).execCommand = exec
    expect(await copyTextToClipboard('tok-3', null)).toBe(true)
    expect(exec).toHaveBeenCalledWith('copy')
    expect(seen).toBe('tok-3')
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('без navigator.clipboard тоже использует textarea', async () => {
    setNavigatorClipboard(undefined)
    ;(document as unknown as { execCommand: unknown }).execCommand = vi.fn(() => true)
    expect(await copyTextToClipboard('tok-4')).toBe(true)
  })

  it('возвращает false, если ни один способ не сработал', async () => {
    setNavigatorClipboard({ writeText: vi.fn(async () => { throw new Error('denied') }) })
    ;(document as unknown as { execCommand: unknown }).execCommand = vi.fn(() => false)
    const copyText = vi.fn(async () => { throw new Error('ipc') })
    expect(await copyTextToClipboard('tok-5', { copyText })).toBe(false)
  })
})
