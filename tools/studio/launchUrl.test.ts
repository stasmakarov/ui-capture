import { describe, expect, it } from 'vitest'
import { parseCreateMode, parseLaunchUrl } from './launchUrl.ts'

describe('uitrainer://', () => {
  it('разбирает одноразовое задание с платформы', () => {
    const task = parseLaunchUrl('uitrainer://new?course=eis-1&server=https%3A%2F%2Flearn.example&ticket=abc')
    expect(task).toEqual({ course: 'eis-1', server: 'https://learn.example', ticket: 'abc', mode: 'record' })
  })

  it('передаёт режим создания урока и по умолчанию ставит запись', () => {
    expect(parseLaunchUrl('uitrainer://new?course=eis-1&server=https://learn.example&ticket=abc&mode=screenshots').mode)
      .toBe('screenshots')
    expect(parseLaunchUrl('uitrainer://new?course=eis-1&server=https://learn.example&ticket=abc&mode=video').mode)
      .toBe('video')
    expect(parseCreateMode(undefined)).toBe('record')
    expect(parseCreateMode('nope')).toBe('record')
  })

  it('отклоняет схему uicapture://', () => {
    expect(() => parseLaunchUrl('uicapture://new?course=eis-1&server=https%3A%2F%2Flearn.example&ticket=abc')).toThrow(/uitrainer/)
  })

  it('отклоняет ссылку без ticket', () => {
    expect(() => parseLaunchUrl('uitrainer://new?course=eis-1&server=https://learn.example')).toThrow(/ticket/)
  })

  it('допускает пустой course при запуске из платформы', () => {
    const task = parseLaunchUrl('uitrainer://new?course=&server=https://learn.example&ticket=abc')
    expect(task.course).toBe('')
    expect(task.server).toBe('https://learn.example')
  })
})
