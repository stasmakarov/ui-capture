import { describe, expect, it } from 'vitest'
import { clipBounds, decodeWav, encodeWavMono, resampleLinear, sliceChannel } from './wav.ts'

describe('wav', () => {
  it('режет канал и пишет заголовок RIFF', () => {
    const rate = 16000
    const samples = new Float32Array(rate)
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin((i / rate) * Math.PI * 2 * 440)
    const clip = sliceChannel(samples, rate, 0.25, 0.5)
    expect(clip.length).toBe(4000)
    const wav = encodeWavMono(clip, rate)
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF')
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE')
    expect(wav.length).toBe(44 + clip.length * 2)
  })

  it('последний шаг забирает запись до конца, а не долю секунды после клика', () => {
    expect(clipBounds(0, [0.2], 3)).toEqual({ start: 0, end: 3 })
    expect(clipBounds(0, [1, 2.5], 4)).toEqual({ start: 0, end: 2.5 })
    expect(clipBounds(1, [1, 2.5], 4)).toEqual({ start: 1, end: 4 })
  })

  it('encodeWavMono → decodeWav даёт те же сэмплы и частоту', () => {
    const rate = 48000
    const samples = new Float32Array(100)
    for (let i = 0; i < samples.length; i += 1) samples[i] = (i % 7) / 10 - 0.3
    const decoded = decodeWav(encodeWavMono(samples, rate))
    expect(decoded.sampleRate).toBe(rate)
    expect(decoded.samples.length).toBe(samples.length)
    for (let i = 0; i < samples.length; i += 1) {
      expect(decoded.samples[i]).toBeCloseTo(Math.max(-1, Math.min(1, samples[i] ?? 0)), 4)
    }
  })

  it('стерео 16 бит сводит в моно', () => {
    const wav = stereo16(2, 8000, [0.5, -0.5, 1, 1])
    const decoded = decodeWav(wav)
    expect(decoded.samples.length).toBe(2)
    expect(decoded.samples[0]).toBeCloseTo(0, 4)
    expect(decoded.samples[1]).toBeCloseTo(1, 4)
  })

  it('читает файл с чанком LIST перед data', () => {
    const pcm = encodeWavMono(new Float32Array([0.25, -0.25]), 16000)
    const withList = insertChunk(pcm, 'LIST', new Uint8Array([73, 78, 70, 79]))
    const decoded = decodeWav(withList)
    expect(decoded.sampleRate).toBe(16000)
    expect(decoded.samples.length).toBe(2)
    expect(decoded.samples[0]).toBeCloseTo(0.25, 3)
  })

  it('битый заголовок даёт ошибку', () => {
    expect(() => decodeWav(new Uint8Array([1, 2, 3, 4]))).toThrow(/WAV/)
    expect(() => decodeWav(new TextEncoder().encode('NOTAWAVEFILE!!'))).toThrow(/WAV/)
  })

  it('resampleLinear 48000 → 16000 даёт длину ×1/3 и сохраняет 440 Гц', () => {
    const fromRate = 48000
    const toRate = 16000
    const seconds = 1
    const samples = new Float32Array(fromRate * seconds)
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin((i / fromRate) * Math.PI * 2 * 440)
    const out = resampleLinear(samples, fromRate, toRate)
    expect(out.length).toBe(toRate * seconds)
    let crossings = 0
    for (let i = 1; i < out.length; i += 1) {
      const prev = out[i - 1] ?? 0
      const value = out[i] ?? 0
      if (prev <= 0 && value > 0) crossings += 1
    }
    expect(crossings).toBeGreaterThan(430)
    expect(crossings).toBeLessThan(450)
  })
})

function stereo16(frames: number, sampleRate: number, interleaved: number[]): Uint8Array {
  const bytes = new Uint8Array(44 + frames * 4)
  const view = new DataView(bytes.buffer)
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) bytes[offset + i] = text.charCodeAt(i)
  }
  write(0, 'RIFF')
  view.setUint32(4, 36 + frames * 4, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 2, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 4, true)
  view.setUint16(32, 4, true)
  view.setUint16(34, 16, true)
  write(36, 'data')
  view.setUint32(40, frames * 4, true)
  let offset = 44
  for (const sample of interleaved) {
    const clipped = Math.max(-1, Math.min(1, sample))
    view.setInt16(offset, clipped < 0 ? clipped * 0x8000 : clipped * 0x7fff, true)
    offset += 2
  }
  return bytes
}

function insertChunk(wav: Uint8Array, id: string, payload: Uint8Array): Uint8Array {
  const dataIndex = indexOfAscii(wav, 'data')
  const out = new Uint8Array(wav.length + 8 + payload.length)
  out.set(wav.subarray(0, dataIndex), 0)
  const view = new DataView(out.buffer)
  for (let i = 0; i < 4; i += 1) out[dataIndex + i] = id.charCodeAt(i)
  view.setUint32(dataIndex + 4, payload.length, true)
  out.set(payload, dataIndex + 8)
  out.set(wav.subarray(dataIndex), dataIndex + 8 + payload.length)
  view.setUint32(4, out.length - 8, true)
  return out
}

function indexOfAscii(bytes: Uint8Array, text: string): number {
  for (let i = 0; i <= bytes.length - text.length; i += 1) {
    let ok = true
    for (let j = 0; j < text.length; j += 1) {
      if (bytes[i + j] !== text.charCodeAt(j)) {
        ok = false
        break
      }
    }
    if (ok) return i
  }
  throw new Error(`нет ${text}`)
}
