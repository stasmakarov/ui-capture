import { describe, expect, it } from 'vitest'
import { findLaunchUrl } from './findLaunchUrl.ts'

describe('findLaunchUrl', () => {
  it('находит ссылку в argv упакованной студии', () => {
    expect(findLaunchUrl([
      'C:\\Program Files\\uitrainer Studio\\uitrainer Studio.exe',
      'uitrainer://new?course=c1&server=https://learn.example&ticket=abc',
    ])).toBe('uitrainer://new?course=c1&server=https://learn.example&ticket=abc')
  })

  it('снимает кавычки Windows и собирает query, разрезанный по &', () => {
    expect(findLaunchUrl([
      'uitrainer Studio.exe',
      '"uitrainer://new?course=c1"',
      'server=https://learn.example',
      'ticket=abc',
    ])).toBe('uitrainer://new?course=c1&server=https://learn.example&ticket=abc')
  })

  it('принимает закодированную схему', () => {
    expect(findLaunchUrl(['uitrainer%3A%2F%2Fnew%3Fserver%3Dhttps%3A%2F%2Flearn.example%26ticket%3Dabc']))
      .toBe('uitrainer://new?server=https://learn.example&ticket=abc')
  })
})
