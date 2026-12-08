import { describe, expect, it } from 'vitest'
import { MIN_CLIP_SECONDS, hasSpeech } from './speech.ts'

describe('hasSpeech', () => {
  const rate = 16000

  it('тишина — нет речи', () => {
    expect(hasSpeech(new Float32Array(rate * 2), rate)).toBe(false)
  })

  it('шум ниже порога — нет речи', () => {
    const samples = new Float32Array(rate * 2)
    for (let i = 0; i < samples.length; i += 1) samples[i] = 0.002
    expect(hasSpeech(samples, rate)).toBe(false)
  })

  it('синус выше порога — речь есть', () => {
    const samples = new Float32Array(rate * 2)
    for (let i = 0; i < samples.length; i += 1) samples[i] = 0.2 * Math.sin((i / rate) * Math.PI * 2 * 200)
    expect(hasSpeech(samples, rate)).toBe(true)
  })

  it('клип короче MIN_CLIP_SECONDS — нет речи', () => {
    const samples = new Float32Array(Math.floor(rate * (MIN_CLIP_SECONDS - 0.2)))
    for (let i = 0; i < samples.length; i += 1) samples[i] = 0.5
    expect(hasSpeech(samples, rate)).toBe(false)
  })

  it('короткий всплеск — нет речи', () => {
    const samples = new Float32Array(rate * 2)
    for (let i = 0; i < rate * 0.1; i += 1) samples[i] = 0.5
    expect(hasSpeech(samples, rate)).toBe(false)
  })
})
