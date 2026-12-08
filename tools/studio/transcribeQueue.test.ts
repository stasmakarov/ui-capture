import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { encodeWavMono } from '../../shared/wav.ts'
import { createTranscribeQueue } from './transcribeQueue.ts'

function lessonJson(id: string, steps: Array<{ id: string; narration?: string; hint?: string; audio?: string }>) {
  return {
    schemaVersion: 1,
    id,
    title: 'Урок',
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
    steps: steps.map((step, index) => ({
      id: step.id,
      index,
      screenId: 's1',
      action: 'click',
      hotspotId: 'h1',
      expectedValue: '',
      confirm: null,
      nextScreenId: null,
      instruction: 'Нажмите',
      hint: step.hint ?? '',
      errorText: '',
      narration: step.narration ?? '',
      audio: step.audio,
    })),
    meta: {
      generatedAt: '2026-11-13',
      generator: 'test',
      stepCount: steps.length,
      manuallyEditedSteps: 0,
      autoStepRatio: 1,
      fidelity: [],
      warnings: [],
      defaultRenderMode: 'dom',
    },
  }
}

function voicedWav(): Buffer {
  const rate = 16000
  const samples = new Float32Array(rate)
  for (let i = 0; i < samples.length; i += 1) samples[i] = 0.2 * Math.sin((i / rate) * Math.PI * 2 * 220)
  return Buffer.from(encodeWavMono(samples, rate))
}

function silentWav(): Buffer {
  return Buffer.from(encodeWavMono(new Float32Array(16000), 16000))
}

async function waitFor(queue: ReturnType<typeof createTranscribeQueue>, lessonId: string, stepId: string, status: string) {
  for (let i = 0; i < 50; i += 1) {
    if (queue.snapshot(lessonId).steps[stepId]?.status === status) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`нет статуса ${status}`)
}

describe('transcribeQueue', () => {
  it('выполняет задачи по одной и не дублирует шаг', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-q-'))
    const id = 'q-demo'
    await mkdir(path.join(root, id, 'audio'), { recursive: true })
    await writeFile(path.join(root, id, 'lesson.json'), JSON.stringify(lessonJson(id, [
      { id: 'step-1', audio: 'audio/step-1.wav' },
      { id: 'step-2', audio: 'audio/step-2.wav' },
    ])))
    await writeFile(path.join(root, id, 'audio/step-1.wav'), voicedWav())
    await writeFile(path.join(root, id, 'audio/step-2.wav'), voicedWav())
    let active = 0
    let max = 0
    const seen: string[] = []
    const queue = createTranscribeQueue(root, {
      transcribeWav: async () => '',
      transcribeSamples: async () => {
        active += 1
        max = Math.max(max, active)
        await new Promise((resolve) => setTimeout(resolve, 40))
        active -= 1
        const n = seen.length + 1
        seen.push(`t${n}`)
        return `текст ${n}`
      },
      whisperReady: () => true,
      whisperHint: () => '',
    })
    try {
      await queue.enqueue({ lessonId: id, stepId: 'step-1', wavPath: path.join(root, id, 'audio/step-1.wav') })
      await queue.enqueue({ lessonId: id, stepId: 'step-1', wavPath: path.join(root, id, 'audio/step-1.wav') })
      await queue.enqueue({ lessonId: id, stepId: 'step-2', wavPath: path.join(root, id, 'audio/step-2.wav') })
      await waitFor(queue, id, 'step-1', 'done')
      await waitFor(queue, id, 'step-2', 'done')
      expect(max).toBe(1)
      expect(seen).toHaveLength(2)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('ещё раз встаёт в начало', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-q2-'))
    const id = 'q-front'
    await mkdir(path.join(root, id, 'audio'), { recursive: true })
    await writeFile(path.join(root, id, 'lesson.json'), JSON.stringify(lessonJson(id, [
      { id: 'a', audio: 'audio/a.wav' },
      { id: 'b', audio: 'audio/b.wav' },
    ])))
    await writeFile(path.join(root, id, 'audio/a.wav'), voicedWav())
    await writeFile(path.join(root, id, 'audio/b.wav'), voicedWav())
    const order: string[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const queue = createTranscribeQueue(root, {
      transcribeWav: async () => '',
      transcribeSamples: async () => {
        await gate
        return 'ok'
      },
      whisperReady: () => true,
      whisperHint: () => '',
    })
    queue.onEvent((event) => {
      if (event.status === 'running') order.push(event.stepId)
    })
    try {
      await queue.enqueue({ lessonId: id, stepId: 'a', wavPath: path.join(root, id, 'audio/a.wav') })
      await waitFor(queue, id, 'a', 'running')
      await queue.enqueue({ lessonId: id, stepId: 'b', wavPath: path.join(root, id, 'audio/b.wav') })
      await queue.enqueue({ lessonId: id, stepId: 'b', wavPath: path.join(root, id, 'audio/b.wav'), force: true, front: true })
      release()
      await waitFor(queue, id, 'b', 'done')
      expect(order[0]).toBe('a')
      expect(order[1]).toBe('b')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('ошибка одной задачи не останавливает очередь', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-q3-'))
    const id = 'q-err'
    await mkdir(path.join(root, id, 'audio'), { recursive: true })
    await writeFile(path.join(root, id, 'lesson.json'), JSON.stringify(lessonJson(id, [
      { id: 'bad', audio: 'audio/bad.wav' },
      { id: 'ok', audio: 'audio/ok.wav' },
    ])))
    await writeFile(path.join(root, id, 'audio/bad.wav'), voicedWav())
    await writeFile(path.join(root, id, 'audio/ok.wav'), voicedWav())
    let n = 0
    const queue = createTranscribeQueue(root, {
      transcribeWav: async () => '',
      transcribeSamples: async () => {
        n += 1
        if (n === 1) throw new Error('boom')
        return 'хорошо'
      },
      whisperReady: () => true,
      whisperHint: () => '',
    })
    try {
      await queue.enqueue({ lessonId: id, stepId: 'bad', wavPath: path.join(root, id, 'audio/bad.wav') })
      await queue.enqueue({ lessonId: id, stepId: 'ok', wavPath: path.join(root, id, 'audio/ok.wav') })
      await waitFor(queue, id, 'bad', 'error')
      await waitFor(queue, id, 'ok', 'done')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('не перезаписывает narration, изменённое автором', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-q4-'))
    const id = 'q-edit'
    await mkdir(path.join(root, id, 'audio'), { recursive: true })
    const file = path.join(root, id, 'lesson.json')
    await writeFile(file, JSON.stringify(lessonJson(id, [{ id: 'step-1', audio: 'audio/step-1.wav', narration: '' }])))
    await writeFile(path.join(root, id, 'audio/step-1.wav'), voicedWav())
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const queue = createTranscribeQueue(root, {
      transcribeWav: async () => '',
      transcribeSamples: async () => {
        await gate
        return 'модель'
      },
      whisperReady: () => true,
      whisperHint: () => '',
    })
    try {
      await queue.enqueue({ lessonId: id, stepId: 'step-1', wavPath: path.join(root, id, 'audio/step-1.wav') })
      await waitFor(queue, id, 'step-1', 'running')
      const current = JSON.parse(await readFile(file, 'utf8'))
      current.steps[0].narration = 'правка автора'
      await writeFile(file, JSON.stringify(current))
      release()
      await waitFor(queue, id, 'step-1', 'done')
      const saved = JSON.parse(await readFile(file, 'utf8'))
      expect(saved.steps[0].narration).toBe('правка автора')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('удалённый шаг не ломает очередь', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-q5-'))
    const id = 'q-del'
    await mkdir(path.join(root, id, 'audio'), { recursive: true })
    await writeFile(path.join(root, id, 'lesson.json'), JSON.stringify(lessonJson(id, [{ id: 'gone', audio: 'audio/gone.wav' }])))
    await writeFile(path.join(root, id, 'audio/gone.wav'), voicedWav())
    const queue = createTranscribeQueue(root, {
      transcribeWav: async () => '',
      transcribeSamples: async () => 'текст',
      whisperReady: () => true,
      whisperHint: () => '',
    })
    try {
      await rm(path.join(root, id), { recursive: true, force: true })
      await queue.enqueue({ lessonId: id, stepId: 'gone', wavPath: path.join(root, id, 'audio/gone.wav') })
      await new Promise((resolve) => setTimeout(resolve, 50))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('тишину не гоняет в модель', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-q6-'))
    const id = 'q-sil'
    await mkdir(path.join(root, id, 'audio'), { recursive: true })
    await writeFile(path.join(root, id, 'lesson.json'), JSON.stringify(lessonJson(id, [{ id: 'quiet', audio: 'audio/quiet.wav' }])))
    await writeFile(path.join(root, id, 'audio/quiet.wav'), silentWav())
    let called = 0
    const queue = createTranscribeQueue(root, {
      transcribeWav: async () => '',
      transcribeSamples: async () => {
        called += 1
        return 'не должно'
      },
      whisperReady: () => true,
      whisperHint: () => '',
    })
    try {
      await queue.enqueue({ lessonId: id, stepId: 'quiet', wavPath: path.join(root, id, 'audio/quiet.wav') })
      await waitFor(queue, id, 'quiet', 'skipped')
      expect(called).toBe(0)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('нет wav — error и pending 0', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-q7-'))
    const id = 'q-nowav'
    await mkdir(path.join(root, id, 'audio'), { recursive: true })
    await writeFile(path.join(root, id, 'lesson.json'), JSON.stringify(lessonJson(id, [{ id: 'step-1', audio: 'audio/step-1.wav' }])))
    const queue = createTranscribeQueue(root, {
      transcribeWav: async () => '',
      transcribeSamples: async () => 'нет',
      whisperReady: () => true,
      whisperHint: () => '',
    })
    try {
      await queue.enqueue({ lessonId: id, stepId: 'step-1', wavPath: path.join(root, id, 'audio/step-1.wav') })
      await waitFor(queue, id, 'step-1', 'error')
      expect(queue.snapshot(id).steps['step-1']?.error).toContain('Нет файла звука')
      expect(queue.pendingCount()).toBe(0)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('новый wav во время running ставит задачу после текущей', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-q8-'))
    const id = 'q-rewav'
    const wav = path.join(root, id, 'audio/step-1.wav')
    await mkdir(path.join(root, id, 'audio'), { recursive: true })
    await writeFile(path.join(root, id, 'lesson.json'), JSON.stringify(lessonJson(id, [{ id: 'step-1', audio: 'audio/step-1.wav' }])))
    await writeFile(wav, voicedWav())
    let n = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const queue = createTranscribeQueue(root, {
      transcribeWav: async () => '',
      transcribeSamples: async () => {
        n += 1
        if (n === 1) await gate
        return `текст ${n}`
      },
      whisperReady: () => true,
      whisperHint: () => '',
    })
    try {
      await queue.enqueue({ lessonId: id, stepId: 'step-1', wavPath: wav })
      await waitFor(queue, id, 'step-1', 'running')
      const rate = 16000
      const longer = new Float32Array(rate * 2)
      for (let i = 0; i < longer.length; i += 1) longer[i] = 0.2 * Math.sin((i / rate) * Math.PI * 2 * 220)
      const wav2 = path.join(root, id, 'audio/step-1b.wav')
      await writeFile(wav2, Buffer.from(encodeWavMono(longer, rate)))
      await queue.enqueue({ lessonId: id, stepId: 'step-1', wavPath: wav2 })
      expect(queue.snapshot(id).steps['step-1']?.status).toBe('running')
      release()
      await waitFor(queue, id, 'step-1', 'done')
      expect(n).toBe(2)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('force во время running не ставит done, пока есть следующая задача', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-q9-'))
    const id = 'q-force-run'
    const wav = path.join(root, id, 'audio/step-1.wav')
    await mkdir(path.join(root, id, 'audio'), { recursive: true })
    await writeFile(path.join(root, id, 'lesson.json'), JSON.stringify(lessonJson(id, [{ id: 'step-1', audio: 'audio/step-1.wav' }])))
    await writeFile(wav, voicedWav())
    let n = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const seen: string[] = []
    const queue = createTranscribeQueue(root, {
      transcribeWav: async () => '',
      transcribeSamples: async () => {
        n += 1
        if (n === 1) await gate
        return `текст ${n}`
      },
      whisperReady: () => true,
      whisperHint: () => '',
    })
    queue.onEvent((event) => {
      if (event.stepId === 'step-1') seen.push(event.status)
    })
    try {
      await queue.enqueue({ lessonId: id, stepId: 'step-1', wavPath: wav })
      await waitFor(queue, id, 'step-1', 'running')
      await queue.enqueue({ lessonId: id, stepId: 'step-1', wavPath: wav, force: true })
      expect(queue.snapshot(id).steps['step-1']?.status).toBe('running')
      release()
      await waitFor(queue, id, 'step-1', 'done')
      expect(n).toBe(2)
      expect(seen.filter((status) => status === 'done')).toHaveLength(1)
      expect(seen).toContain('queued')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
