import { describe, expect, it } from 'vitest'
import { EXTENSION_SETUP_STEPS } from './extensionSetup.ts'

describe('EXTENSION_SETUP_STEPS', () => {
  it('явно указывает страницы расширений и отделяет режим разработчика браузера от Windows', () => {
    const first = EXTENSION_SETUP_STEPS[0]
    expect(first).toContain('chrome://extensions')
    expect(first).toContain('edge://extensions')
    expect(first).toContain('browser://extensions')
    expect(first).toContain('Режим разработчика')
    expect(first).toContain('не режим разработчика Windows')
    expect(first).not.toContain('ё')
  })
})
