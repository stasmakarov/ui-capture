import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeWavMono } from '../../shared/wav.ts'

const asr = vi.fn(async (_audio: Float32Array) => ({ text: ' распознано ' }))
const pipeline = vi.fn(async () => asr)

vi.mock('@xenova/transformers', () => ({
  env: { cacheDir: '', allowRemoteModels: true },
  pipeline,
}))

const previousFake = process.env.UITRAINER_FAKE_TRANSCRIPT
const previousModel = process.env.UITRAINER_MODEL_DIR

function sineWav(seconds = 1, rate = 48000): Uint8Array {
  const samples = new Float32Array(rate * seconds)
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin((i / rate) * Math.PI * 2 * 440)
  return encodeWavMono(samples, rate)
}

describe('кэш ASR pipeline', () => {
  beforeEach(() => {
    delete process.env.UITRAINER_FAKE_TRANSCRIPT
    asr.mockClear()
    pipeline.mockClear()
    asr.mockImplementation(async (_audio: Float32Array) => ({ text: ' распознано ' }))
  })

  afterEach(() => {
    if (previousFake === undefined) delete process.env.UITRAINER_FAKE_TRANSCRIPT
    else process.env.UITRAINER_FAKE_TRANSCRIPT = previousFake
    if (previousModel === undefined) delete process.env.UITRAINER_MODEL_DIR
    else process.env.UITRAINER_MODEL_DIR = previousModel
  })

  it('передаёт Float32Array 16 кГц и не сбрасывает кэш при ошибке клипа', async () => {
    const { resetAsrPipeline, transcribeWav } = await import('./transcribe.ts')
    resetAsrPipeline()
    const dir = await mkdtemp(path.join(tmpdir(), 'ui-asr-'))
    process.env.UITRAINER_MODEL_DIR = dir
    await writeFile(path.join(dir, 'whisper-small.ready'), 'ok')
    const a = path.join(dir, 'a.wav')
    const b = path.join(dir, 'b.wav')
    await writeFile(a, sineWav())
    await writeFile(b, sineWav())
    asr.mockImplementationOnce(async () => {
      throw new Error('clip fail')
    })
    try {
      await expect(transcribeWav(a)).rejects.toThrow('clip fail')
      await expect(transcribeWav(b)).resolves.toBe('распознано')
      expect(pipeline).toHaveBeenCalledTimes(1)
      const audio = asr.mock.calls[1]?.[0] as Float32Array
      expect(audio).toBeInstanceOf(Float32Array)
      expect(audio.length).toBe(16000)
    } finally {
      resetAsrPipeline()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
