import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withLessonLock } from './lessonLock.ts'
import { setLessonCopyFileForTests } from './lessonSplitMerge.ts'
import { startStudio } from './server.ts'

function lessonJson(id: string, screens: number, extra: Record<string, unknown> = {}) {
  const screenList = Array.from({ length: screens }, (_, index) => ({
    id: `s${index + 1}`,
    title: `Экран ${index + 1}`,
    url: 'https://example.test',
    html: `screens/s${index + 1}.html`,
    screenshot: `original/s${index + 1}.png`,
    hotspots: [{
      id: `hs-s${index + 1}-1`,
      kind: 'button',
      label: 'Далее',
      selector: '#go',
      box: { x: 0, y: 0, width: 10, height: 10 },
    }],
    viewport: { width: 1280, height: 800 },
  }))
  return {
    schemaVersion: 1,
    id,
    title: id,
    description: '',
    sourceSite: 'https://example.test',
    viewport: { width: 1280, height: 800 },
    screens: screenList,
    steps: screenList.map((screen, index) => ({
      id: `step-${index + 1}`,
      index,
      screenId: screen.id,
      action: 'click',
      hotspotId: screen.hotspots[0]!.id,
      expectedValue: '',
      confirm: null,
      nextScreenId: index === screenList.length - 1 ? null : screenList[index + 1]!.id,
      instruction: `Шаг ${index + 1}`,
      hint: '',
      errorText: '',
    })),
    meta: {
      generatedAt: '2026-12-19T00:00:00.000Z',
      generator: 'test',
      stepCount: screens,
      manuallyEditedSteps: 0,
      autoStepRatio: 1,
      fidelity: [],
      warnings: [],
      defaultRenderMode: 'dom',
      sourceKind: 'recording',
      containsSensitiveData: false,
      passThresholdPercent: 75,
    },
    ...extra,
  }
}

async function writeLesson(lessonsDir: string, id: string, screens: number, extra: Record<string, unknown> = {}) {
  const root = path.join(lessonsDir, id)
  await mkdir(path.join(root, 'screens'), { recursive: true })
  await mkdir(path.join(root, 'original'), { recursive: true })
  await mkdir(path.join(root, 'replay'), { recursive: true })
  await mkdir(path.join(root, 'compare'), { recursive: true })
  const lesson = lessonJson(id, screens, extra)
  await writeFile(path.join(root, 'lesson.json'), JSON.stringify(lesson, null, 2))
  for (let i = 1; i <= screens; i += 1) {
    await writeFile(path.join(root, 'screens', `s${i}.html`), `<html><body data-hotspot="hs-s${i}-1">${id}-s${i}</body></html>`)
    await writeFile(path.join(root, 'original', `s${i}.png`), `${id}-original-${i}`)
    await writeFile(path.join(root, 'replay', `s${i}.png`), `${id}-replay-${i}`)
    await writeFile(path.join(root, 'compare', `s${i}.png`), `${id}-compare-${i}`)
  }
}

describe('HTTP API разрезки и склейки', () => {
  const rootPromise = mkdtemp(path.join(tmpdir(), 'ui-split-merge-'))
  let root = ''
  let lessons = ''
  let base = ''
  let secret = ''
  let origin = ''
  let close: () => Promise<void> = async () => undefined

  beforeAll(async () => {
    root = await rootPromise
    lessons = path.join(root, 'lessons')
    await mkdir(lessons, { recursive: true })
    await writeLesson(lessons, 'split-src', 4)
    await writeLesson(lessons, 'keep-src', 3)
    await writeLesson(lessons, 'replace-src', 3)
    await writeLesson(lessons, 'published-src', 3)
    await writeFile(path.join(lessons, 'published-src', '.studio-published'), '2026-12-19T00:00:00.000Z\n')
    await writeLesson(lessons, 'merge-a', 2)
    await writeLesson(lessons, 'merge-b', 2, { meta: { ...lessonJson('merge-b', 2).meta, containsSensitiveData: true } })
    await writeLesson(lessons, 'shot-a', 2, { meta: { ...lessonJson('shot-a', 2).meta, sourceKind: 'screenshots', defaultRenderMode: 'screenshot' } })
    await writeLesson(lessons, 'lock-src', 3)
    await writeLesson(lessons, 'copy-fail', 3)
    const studio = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(root, 'captures'),
    })
    close = studio.close
    base = studio.url
    secret = studio.secret
    origin = new URL(base).origin
  })

  afterAll(async () => {
    setLessonCopyFileForTests(null)
    await close()
    await rm(root, { recursive: true, force: true })
  })

  function authHeaders(): Record<string, string> {
    return { 'X-Studio-Secret': secret, Origin: origin, 'Content-Type': 'application/json' }
  }

  it('разрезает урок и не меняет исходник', async () => {
    const before = await readFile(path.join(lessons, 'keep-src', 'lesson.json'), 'utf8')
    const response = await fetch(`${base}api/lessons/keep-src/split`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ boundaries: [1], titles: ['Кусок А', 'Кусок Б'] }),
    })
    expect(response.status).toBe(200)
    const body = await response.json() as { lessons: Array<{ id: string; title: string; stepCount: number }> }
    expect(body.lessons).toHaveLength(2)
    expect(body.lessons[0]?.stepCount).toBe(1)
    expect(await readFile(path.join(lessons, 'keep-src', 'lesson.json'), 'utf8')).toBe(before)
    const created = JSON.parse(await readFile(path.join(lessons, body.lessons[1]!.id, 'lesson.json'), 'utf8')) as {
      screens: Array<{ id: string }>
      steps: Array<{ nextScreenId: string | null }>
      meta: { derivedFrom: { op: string } }
    }
    expect(created.screens.map((item) => item.id)).toEqual(['s1', 's2'])
    expect(created.steps.at(-1)?.nextScreenId).toBeNull()
    expect(created.meta.derivedFrom.op).toBe('split')
    expect(await readFile(path.join(lessons, body.lessons[1]!.id, 'original', 's1.png'), 'utf8')).toBe('keep-src-original-2')
  })

  it('возвращает 400 на пустую часть и неверные границы', async () => {
    const empty = await fetch(`${base}api/lessons/split-src/split`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ boundaries: [0] }),
    })
    expect(empty.status).toBe(400)
    const bad = await fetch(`${base}api/lessons/split-src/split`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ boundaries: ['x'] }),
    })
    expect(bad.status).toBe(400)
  })

  it('переносит исходник в корзину при replaceOriginal и запрещает опубликованный урок', async () => {
    const published = await fetch(`${base}api/lessons/published-src/split`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ boundaries: [1], replaceOriginal: true }),
    })
    expect(published.status).toBe(409)
    expect(existsSync(path.join(lessons, 'published-src', 'lesson.json'))).toBe(true)

    const response = await fetch(`${base}api/lessons/replace-src/split`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ boundaries: [1], replaceOriginal: true }),
    })
    expect(response.status).toBe(200)
    expect(existsSync(path.join(lessons, 'replace-src'))).toBe(false)
    const trash = await readdir(path.join(lessons, '.recovery'))
    expect(trash.some((name) => name.startsWith('replace-src-'))).toBe(true)
    const recovered = trash.find((name) => name.startsWith('replace-src-'))!
    expect(existsSync(path.join(lessons, '.recovery', recovered, 'lesson.json'))).toBe(true)
  })

  it('склеивает уроки, показывает preview и отклоняет несовместимые типы', async () => {
    const preview = await fetch(`${base}api/lessons/merge/preview`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ lessonIds: ['merge-a', 'merge-b'] }),
    })
    expect(preview.status).toBe(200)
    const previewBody = await preview.json() as { ok: boolean; containsSensitiveData: boolean; screenCount: number }
    expect(previewBody.ok).toBe(true)
    expect(previewBody.screenCount).toBe(4)
    expect(previewBody.containsSensitiveData).toBe(true)

    const merged = await fetch(`${base}api/lessons/merge`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ lessonIds: ['merge-a', 'merge-b'], title: 'Склейка API' }),
    })
    expect(merged.status).toBe(200)
    const mergedBody = await merged.json() as { id: string; containsSensitiveData: boolean; stepCount: number }
    expect(mergedBody.stepCount).toBe(4)
    expect(mergedBody.containsSensitiveData).toBe(true)
    const lesson = JSON.parse(await readFile(path.join(lessons, mergedBody.id, 'lesson.json'), 'utf8')) as {
      steps: Array<{ nextScreenId: string | null }>
      meta: { passThresholdPercent?: number; derivedFrom: { op: string } }
    }
    expect(lesson.steps[1]?.nextScreenId).toBe('s3')
    expect(lesson.meta.passThresholdPercent).toBeUndefined()
    expect(lesson.meta.derivedFrom.op).toBe('merge')
    expect(existsSync(path.join(lessons, 'merge-a', 'lesson.json'))).toBe(true)

    const mixed = await fetch(`${base}api/lessons/merge`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ lessonIds: ['merge-a', 'shot-a'], title: 'Смесь' }),
    })
    expect(mixed.status).toBe(409)

    const tooFew = await fetch(`${base}api/lessons/merge`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ lessonIds: ['merge-a'], title: 'Один' }),
    })
    expect(tooFew.status).toBe(400)
  })

  it('возвращает 413 при превышении лимита размера скриншотов', async () => {
    await writeLesson(lessons, 'shot-heavy-a', 1, { meta: { ...lessonJson('shot-heavy-a', 1).meta, sourceKind: 'screenshots' } })
    await writeLesson(lessons, 'shot-heavy-b', 1, { meta: { ...lessonJson('shot-heavy-b', 1).meta, sourceKind: 'screenshots' } })
    await writeFile(path.join(lessons, 'shot-heavy-a', 'original', 's1.png'), Buffer.alloc(120 * 1024 * 1024, 1))
    await writeFile(path.join(lessons, 'shot-heavy-b', 'original', 's1.png'), Buffer.alloc(90 * 1024 * 1024, 1))
    const merged = await fetch(`${base}api/lessons/merge`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ lessonIds: ['shot-heavy-a', 'shot-heavy-b'], title: 'Тяжёлая склейка' }),
    })
    expect(merged.status).toBe(413)
    const error = await merged.json() as { error: string }
    expect(error.error).toMatch(/лимит размера/)
    expect(error.error).toMatch(/превышение на/)
  })

  it('возвращает 413 при превышении лимита скриншотов', async () => {
    await writeLesson(lessons, 'shot-big-a', 60, { meta: { ...lessonJson('shot-big-a', 60).meta, sourceKind: 'screenshots' } })
    await writeLesson(lessons, 'shot-big-b', 41, { meta: { ...lessonJson('shot-big-b', 41).meta, sourceKind: 'screenshots' } })
    const preview = await fetch(`${base}api/lessons/merge/preview`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ lessonIds: ['shot-big-a', 'shot-big-b'] }),
    })
    const previewBody = await preview.json() as { ok: boolean; errors: string[] }
    expect(previewBody.ok).toBe(false)
    expect(previewBody.errors.join(' ')).toMatch(/превышение на 1/)
    const merged = await fetch(`${base}api/lessons/merge`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ lessonIds: ['shot-big-a', 'shot-big-b'], title: 'Оверлимит' }),
    })
    expect(merged.status).toBe(413)
    const error = await merged.json() as { error: string; exceededBy?: number }
    expect(error.error).toMatch(/превышение на 1/)
  })

  it('возвращает 409 если урок занят', async () => {
    let release: () => void = () => undefined
    let started = false
    const held = withLessonLock('lock-src', async () => {
      started = true
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    while (!started) await new Promise((resolve) => setTimeout(resolve, 10))
    const response = await fetch(`${base}api/lessons/lock-src/split`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ boundaries: [1] }),
    })
    expect(response.status).toBe(409)
    release()
    await held
  })

  it('откатывает временный каталог при ошибке копирования', async () => {
    setLessonCopyFileForTests(async () => {
      throw new Error('copy failed')
    })
    const before = (await readdir(lessons)).filter((name) => !name.startsWith('.'))
    const response = await fetch(`${base}api/lessons/copy-fail/split`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ boundaries: [1] }),
    })
    setLessonCopyFileForTests(null)
    expect(response.status).toBeGreaterThanOrEqual(400)
    const after = (await readdir(lessons)).filter((name) => !name.startsWith('.'))
    expect(after.sort()).toEqual(before.sort())
    expect((await readdir(lessons)).some((name) => name.startsWith('.tmp-'))).toBe(false)
    expect(existsSync(path.join(lessons, 'copy-fail', 'lesson.json'))).toBe(true)
  })
})
