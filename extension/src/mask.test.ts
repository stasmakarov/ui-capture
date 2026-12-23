import { describe, expect, it } from 'vitest'
import { maskRecordedEvent } from './mask.ts'

describe('маскировка пароля в расширении', () => {
  it('очищает value пароля и не кладёт пароль в changedInputs', () => {
    const masked = maskRecordedEvent({
      type: 'click',
      value: '',
      described: { inputType: 'button' },
      changedInputs: [
        { described: { inputType: 'password' }, value: 's3cret' },
        { described: { inputType: 'text', autocomplete: 'current-password' }, value: 'n3w-secret' },
        { described: { inputType: 'text' }, value: 'ann' },
      ],
    })
    expect(masked.changedInputs?.map((item) => item.value)).toEqual(['ann'])
    expect(JSON.stringify(masked)).not.toContain('s3cret')
    expect(JSON.stringify(masked)).not.toContain('n3w-secret')
  })

  it('очищает fill пароля', () => {
    const masked = maskRecordedEvent({
      type: 'fill',
      value: 's3cret',
      described: { inputType: 'password' },
      changedInputs: [],
    })
    expect(masked.value).toBe('')
  })
})
