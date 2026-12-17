import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { maskPasswordInputValue, recorderScript } from './interactive.ts'

type QueueItem = {
  type: string
  value?: string
  changedInputs?: Array<{ value: string; described: { hotspotId: string } }>
}

function recordedPage() {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <input id="pw" type="password" value="s3cret">
    <input id="np" type="text" autocomplete="new-password" value="n3w-secret">
    <input id="name" type="text" value="ann">
    <button id="go" type="button">Дальше</button>
  </body></html>`, { url: 'https://example.test/', runScripts: 'dangerously' })
  const window = dom.window
  const view = window as unknown as {
    __trainer: { describe: (el: Element) => { hotspotId: string; inputType?: string; label: string } }
    __trainerQueue: QueueItem[]
    __trainerSetBaseline: () => void
    __trainerBaseline: Record<string, { value: string }>
  }
  view.__trainer = {
    describe: (el) => ({
      hotspotId: el.id,
      inputType: el.getAttribute('type') ?? undefined,
      label: el.id,
    }),
  }
  const script = window.document.createElement('script')
  script.textContent = recorderScript
  window.document.body.appendChild(script)
  return { window, view }
}

describe('recorderScript не пишет пароли', () => {
  it('пропускает пароль в changedInputs, Enter и baseline', () => {
    const { window, view } = recordedPage()
    const pw = window.document.querySelector('#pw')
    const name = window.document.querySelector('#name')
    const button = window.document.querySelector('#go')
    if (!pw || !name || !button) throw new Error('нет элементов')

    pw.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(view.__trainerQueue).toEqual([])

    name.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(view.__trainerQueue.map((item) => item.value)).toEqual(['ann'])

    button.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    const click = view.__trainerQueue.find((item) => item.type === 'click')
    const values = (click?.changedInputs ?? []).map((item) => item.value)
    expect(values).toContain('ann')
    expect(values).not.toContain('s3cret')
    expect(values).not.toContain('n3w-secret')
    expect(JSON.stringify(view.__trainerQueue)).not.toContain('s3cret')
    expect(JSON.stringify(view.__trainerQueue)).not.toContain('n3w-secret')

    view.__trainerSetBaseline()
    expect(JSON.stringify(view.__trainerBaseline)).not.toContain('s3cret')
    expect(JSON.stringify(view.__trainerBaseline)).not.toContain('n3w-secret')
    expect(view.__trainerBaseline.name?.value).toBe('ann')
  })
})

describe('maskPasswordInputValue', () => {
  it('очищает value пароля и autocomplete current/new-password', () => {
    expect(maskPasswordInputValue({ inputType: 'password' }, 's3cret')).toBe('')
    expect(maskPasswordInputValue({ inputType: 'Password' }, 's3cret')).toBe('')
    expect(maskPasswordInputValue({ inputType: 'text', autocomplete: 'current-password' }, 'old-secret')).toBe('')
    expect(maskPasswordInputValue({ autocomplete: 'section-login new-password' }, 'n3w')).toBe('')
    expect(maskPasswordInputValue({ inputType: 'text' }, 'ann')).toBe('ann')
    expect(maskPasswordInputValue({}, 'ann')).toBe('ann')
  })
})
