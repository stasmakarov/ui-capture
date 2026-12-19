import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startStudio } from './server.ts'

type CatalogRow = {
  id: string
  anonymizationStatus: 'pending' | 'done' | 'not_needed'
  hasAudio: boolean
}

function lessonJson(id: string, extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    id,
    title: id,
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
      hotspotId: 'hs',
      expectedValue: '',
      confirm: null,
      nextScreenId: null,
      instruction: 'Шаг',
      hint: '',
      errorText: '',
    }],
    meta: {
      generatedAt: '2026-12-19T00:00:00.000Z',
      generator: 'test',
      stepCount: 1,
      manuallyEditedSteps: 0,
      autoStepRatio: 1,
      fidelity: [],
      warnings: [],
      defaultRenderMode: 'dom',
    },
    ...extra,
  }
}

describe('GET /api/lessons — anonymizationStatus', () => {
  const rootPromise = mkdtemp(path.join(tmpdir(), 'ui-studio-catalog-'))
  let base = ''
  let close: () => Promise<void> = async () => undefined

  beforeAll(async () => {
    const root = await rootPromise
    const lessons = path.join(root, 'lessons')
    await mkdir(path.join(lessons, 'legacy-lesson'), { recursive: true })
    await mkdir(path.join(lessons, 'done-lesson'), { recursive: true })
    await mkdir(path.join(lessons, 'audio-lesson'), { recursive: true })
    await writeFile(path.join(lessons, 'legacy-lesson', 'lesson.json'), JSON.stringify(lessonJson('legacy-lesson')))
    await writeFile(path.join(lessons, 'done-lesson', 'lesson.json'), JSON.stringify(lessonJson('done-lesson', {
      anonymization: { status: 'done', updatedAt: '2026-12-19T10:00:00.000Z' },
    })))
    await writeFile(path.join(lessons, 'audio-lesson', 'lesson.json'), JSON.stringify(lessonJson('audio-lesson', {
      anonymization: { status: 'not_needed' },
      steps: [{
        ...lessonJson('audio-lesson').steps[0],
        audio: 'audio/step-1.wav',
      }],
    })))
    const studio = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(root, 'captures'),
      staticDir: path.join(root, 'static'),
    })
    close = studio.close
    base = studio.url
  })

  afterAll(async () => {
    await close()
    await rm(await rootPromise, { recursive: true, force: true })
  })

  it('возвращает pending для legacy и сохранённые статусы для размеченных уроков', async () => {
    const catalog = await (await fetch(`${base}api/lessons`)).json() as CatalogRow[]
    const legacy = catalog.find((item) => item.id === 'legacy-lesson')
    const done = catalog.find((item) => item.id === 'done-lesson')
    const audio = catalog.find((item) => item.id === 'audio-lesson')
    expect(legacy?.anonymizationStatus).toBe('pending')
    expect(done?.anonymizationStatus).toBe('done')
    expect(audio?.anonymizationStatus).toBe('not_needed')
    expect(legacy?.hasAudio).toBe(false)
    expect(audio?.hasAudio).toBe(true)
  })
})