import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { encodeWavMono } from '../../shared/wav.ts'
import { attachStepAudio } from './attachAudio.ts'
import { configureTranscribeQueue } from './transcribeQueue.ts'

const lesson = {
  schemaVersion: 1,
  id: 'audio-demo',
  title: 'Звук',
  description: '',
  sourceSite: 'https://example.test',
  viewport: { width: 1280, height: 800 },
  screens: [{
    id: 's1',
    title: 'Экран',
    url: 'https://example.test',
    html: 'screens/s1.html',
    screenshot: 'original/s1.png',
    hotspots: [],
    viewport: { width: 1280, height: 800 },
  }],
  steps: [{
    id: 'step-1',
    index: 0,
    screenId: 's1',
    action: 'click',
    hotspotId: 'h1',
    expectedValue: '',
    confirm: null,
    nextScreenId: null,
    instruction: 'Нажмите',
    hint: '',
    errorText: '',
  }],
  meta: {
    generatedAt: '2026-11-13',
    generator: 'test',
    stepCount: 1,
    manuallyEditedSteps: 0,
    autoStepRatio: 1,
    fidelity: [],
    warnings: [],
    defaultRenderMode: 'dom',
  },
}

describe('attachStepAudio', () => {
  const previousFake = process.env.UITRAINER_FAKE_TRANSCRIPT

  afterEach(() => {
    if (previousFake === undefined) delete process.env.UITRAINER_FAKE_TRANSCRIPT
    else process.env.UITRAINER_FAKE_TRANSCRIPT = previousFake
  })

  it('пишет wav и ставит распознавание в очередь, не дожидаясь модели', async () => {
    process.env.UITRAINER_FAKE_TRANSCRIPT = 'фраза'
    const root = await mkdtemp(path.join(tmpdir(), 'ui-audio-'))
    const dir = path.join(root, 'audio-demo')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'lesson.json'), JSON.stringify(lesson))
    const queue = configureTranscribeQueue(root, {
      transcribeWav: async () => 'фраза',
      transcribeSamples: async () => {
        await new Promise((resolve) => setTimeout(resolve, 200))
        return 'фраза'
      },
      whisperReady: () => true,
      whisperHint: () => '',
    })
    try {
      const samples = new Float32Array(16000)
      for (let i = 0; i < samples.length; i += 1) samples[i] = 0.2 * Math.sin((i / 16000) * Math.PI * 2 * 220)
      const wav = Buffer.from(encodeWavMono(samples, 16000))
      const started = Date.now()
      const result = await attachStepAudio(root, 'audio-demo', 'step-1', wav)
      expect(Date.now() - started).toBeLessThan(150)
      expect(result.queued).toBe(true)
      expect(result.lesson.steps[0]?.audio).toBe('audio/step-1.wav')
      expect(result.lesson.steps[0]?.narration).toBeUndefined()
      expect(queue.snapshot('audio-demo').pending).toBe(1)
      const saved = await readFile(path.join(dir, 'audio/step-1.wav'))
      expect(saved.subarray(0, 4).toString()).toBe('RIFF')
      await new Promise((resolve) => setTimeout(resolve, 250))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
