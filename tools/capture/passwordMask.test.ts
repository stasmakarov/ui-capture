// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('rrweb-snapshot', () => ({
  snapshot: vi.fn(() => ({ id: 1 })),
}))

import { snapshot } from 'rrweb-snapshot'
import './inpage-entry.ts'

type Trainer = {
  describe: (el: Element) => { label: string; inputType?: string; autocomplete?: string }
  freeze: () => string
  takeSnapshot: () => unknown
}

function trainer(): Trainer {
  return (window as Window & { __trainer: Trainer }).__trainer
}

describe('маскировка пароля в снимке страницы', () => {
  beforeEach(() => {
    document.body.innerHTML = `<input id="pw" type="password" value="s3cret-attr" aria-label="Пароль">
      <input id="np" type="text" autocomplete="current-password" value="n3w-secret">
      <input id="name" type="text" value="ann">`
    const pw = document.querySelector('#pw') as HTMLInputElement
    const np = document.querySelector('#np') as HTMLInputElement
    const name = document.querySelector('#name') as HTMLInputElement
    pw.value = 's3cret-live'
    np.value = 'n3w-secret-live'
    name.value = 'ann-live'
    vi.mocked(snapshot).mockClear()
  })

  it('freeze() не копирует value пароля и поля autocomplete=password', () => {
    const html = trainer().freeze()
    expect(html).not.toContain('s3cret')
    expect(html).not.toContain('n3w-secret')
    expect(html).toContain('ann-live')
    expect(html).not.toMatch(/type="password"[^>]*value=/)
  })

  it('labelOf() не подставляет value пароля', () => {
    const api = trainer()
    const pw = document.querySelector('#pw')
    const np = document.querySelector('#np')
    const name = document.querySelector('#name')
    if (!pw || !np || !name) throw new Error('нет полей')
    expect(api.describe(pw).label).toBe('Пароль')
    expect(api.describe(pw).label).not.toContain('s3cret')
    np.removeAttribute('aria-label')
    expect(api.describe(np).label).not.toContain('n3w-secret')
    expect(api.describe(np).autocomplete).toContain('current-password')
    expect(api.describe(name).label).toBe('ann-live')
  })

  it('takeSnapshot() включает маскировку пароля rrweb-snapshot', () => {
    const np = document.querySelector('#np') as HTMLInputElement
    trainer().takeSnapshot()
    expect(snapshot).toHaveBeenCalledWith(document, expect.objectContaining({
      maskAllInputs: { password: true },
    }))
    expect(np.value).toBe('n3w-secret-live')
    const options = vi.mocked(snapshot).mock.calls[0]?.[1] as { maskInputOptions?: unknown } | undefined
    expect(options?.maskInputOptions).toBeUndefined()
  })
})
