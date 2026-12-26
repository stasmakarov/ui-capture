import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PNG } from 'pngjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromium, type Page } from 'playwright'
import { openPackage } from '../package/lessonPackage.ts'
import { startStudioDev } from './devStudio.ts'

process.env.UITRAINER_HEADLESS = '1'

const VIEW_W = 400
const VIEW_H = 300

const SPLIT_ID = 'split-src-e2e'
const SPLIT_TITLE = 'Длинный урок E2E'
const MERGE_A_ID = 'merge-shot-a'
const MERGE_B_ID = 'merge-shot-b'
const MERGE_A_TITLE = 'Склейка А'
const MERGE_B_TITLE = 'Склейка Б'
const RECORD_ID = 'merge-record-e2e'
const RECORD_TITLE = 'Запись для склейки'

function pngBuffer(width: number, height: number, fill: [number, number, number]): Buffer {
  const png = new PNG({ width, height })
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (width * y + x) << 2
      png.data[idx] = fill[0]
      png.data[idx + 1] = fill[1]
      png.data[idx + 2] = fill[2]
      png.data[idx + 3] = 255
    }
  }
  return PNG.sync.write(png)
}

function sha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function screenshotLesson(id: string, title: string, steps: number, extra: Record<string, unknown> = {}) {
  const screens = Array.from({ length: steps }, (_, index) => ({
    id: `s${index + 1}`,
    title: `Экран ${index + 1}`,
    url: '',
    html: '',
    screenshot: `original/s${index + 1}.png`,
    hotspots: [{
      id: `hs-s${index + 1}-1`,
      kind: 'clickable',
      label: `Цель ${index + 1}`,
      selector: '',
      box: { x: 40, y: 40, width: 160, height: 80 },
    }],
    viewport: { width: VIEW_W, height: VIEW_H },
  }))
  return {
    schemaVersion: 1,
    id,
    title,
    description: '',
    sourceSite: '',
    viewport: { width: VIEW_W, height: VIEW_H },
    screens,
    steps: screens.map((screen, index) => ({
      id: `step-${index + 1}`,
      index,
      screenId: screen.id,
      action: 'click',
      hotspotId: screen.hotspots[0]!.id,
      expectedValue: '',
      confirm: null,
      nextScreenId: index === screens.length - 1 ? null : screens[index + 1]!.id,
      instruction: `${title}: шаг ${index + 1}`,
      hint: `Подсказка ${index + 1}`,
      errorText: '',
    })),
    ...extra,
    meta: {
      generatedAt: '2026-12-19T00:00:00.000Z',
      generator: 'e2e',
      stepCount: steps,
      manuallyEditedSteps: 0,
      autoStepRatio: 1,
      fidelity: [],
      warnings: [],
      defaultRenderMode: 'screenshot',
      sourceKind: 'screenshots',
      containsSensitiveData: false,
      ...(typeof extra.meta === 'object' && extra.meta ? extra.meta as Record<string, unknown> : {}),
    },
  }
}

function recordingLesson(id: string, title: string) {
  return {
    schemaVersion: 1,
    id,
    title,
    description: '',
    sourceSite: 'https://example.test',
    viewport: { width: VIEW_W, height: VIEW_H },
    screens: [{
      id: 's1',
      title: 'Экран',
      url: 'https://example.test',
      html: 'screens/s1.html',
      screenshot: 'original/s1.png',
      hotspots: [{
        id: 'hs-s1-1',
        kind: 'button',
        label: 'Далее',
        selector: '#go',
        box: { x: 10, y: 10, width: 40, height: 20 },
      }],
      viewport: { width: VIEW_W, height: VIEW_H },
    }],
    steps: [{
      id: 'step-1',
      index: 0,
      screenId: 's1',
      action: 'click',
      hotspotId: 'hs-s1-1',
      expectedValue: '',
      confirm: null,
      nextScreenId: null,
      instruction: 'Нажмите Далее',
      hint: '',
      errorText: '',
    }],
    meta: {
      generatedAt: '2026-12-19T00:00:00.000Z',
      generator: 'e2e',
      stepCount: 1,
      manuallyEditedSteps: 0,
      autoStepRatio: 1,
      fidelity: [],
      warnings: [],
      defaultRenderMode: 'dom',
      sourceKind: 'recording',
      containsSensitiveData: false,
    },
  }
}

async function writeScreenshotLesson(
  lessonsDir: string,
  id: string,
  title: string,
  steps: number,
  fill: [number, number, number],
  extra: Record<string, unknown> = {},
) {
  const root = path.join(lessonsDir, id)
  await mkdir(path.join(root, 'original'), { recursive: true })
  const lesson = screenshotLesson(id, title, steps, extra)
  await writeFile(path.join(root, 'lesson.json'), JSON.stringify(lesson, null, 2))
  for (let i = 1; i <= steps; i += 1) {
    await writeFile(path.join(root, 'original', `s${i}.png`), pngBuffer(VIEW_W, VIEW_H, fill))
  }
}

async function writeRecordingLesson(lessonsDir: string, id: string, title: string) {
  const root = path.join(lessonsDir, id)
  await mkdir(path.join(root, 'screens'), { recursive: true })
  await mkdir(path.join(root, 'original'), { recursive: true })
  await writeFile(path.join(root, 'lesson.json'), JSON.stringify(recordingLesson(id, title), null, 2))
  await writeFile(path.join(root, 'screens', 's1.html'), '<html><body><button id="go">Далее</button></body></html>')
  await writeFile(path.join(root, 'original', 's1.png'), pngBuffer(VIEW_W, VIEW_H, [40, 40, 40]))
}

async function snapshotLesson(lessonsDir: string, id: string): Promise<string> {
  const json = await readFile(path.join(lessonsDir, id, 'lesson.json'))
  return sha256(json)
}

async function completeClickLesson(page: Page, expectedSteps: number, instructions: string[]) {
  const frame = page.frameLocator('iframe.preview-frame')
  await frame.getByText('Режим: скриншот').waitFor({ timeout: 30_000 })
  for (let index = 0; index < expectedSteps; index += 1) {
    await expect.poll(
      async () => await frame.locator('.now .kicker').innerText(),
      { timeout: 15_000 },
    ).toContain(`Шаг ${index + 1} из ${expectedSteps}`)
    if (instructions[index]) {
      await expect.poll(
        async () => await frame.locator('.now .instruction').innerText(),
        { timeout: 10_000 },
      ).toContain(instructions[index]!)
    }
    const spot = frame.locator('button.spot-on').first()
    await spot.waitFor({ state: 'visible', timeout: 15_000 })
    await spot.click({ force: true })
  }
  await frame.getByText('Урок пройден').waitFor({ timeout: 20_000 })
}

describe('склейка и разрезка уроков (E2E)', () => {
  const rootPromise = mkdtemp(path.join(tmpdir(), 'ui-split-merge-e2e-'))
  let root = ''
  let lessonsDir = ''
  let studio: Awaited<ReturnType<typeof startStudioDev>>
  let browser: Awaited<ReturnType<typeof chromium.launch>>
  let splitOriginalHash = ''
  let mergeAHash = ''
  let mergeBHash = ''

  beforeAll(async () => {
    root = await rootPromise
    lessonsDir = path.join(root, 'lessons')
    await mkdir(lessonsDir, { recursive: true })
    await writeScreenshotLesson(lessonsDir, SPLIT_ID, SPLIT_TITLE, 6, [70, 130, 180])
    await writeScreenshotLesson(lessonsDir, MERGE_A_ID, MERGE_A_TITLE, 2, [200, 80, 80], {
      meta: { courseId: 'course-a', containsSensitiveData: false },
    })
    await writeScreenshotLesson(lessonsDir, MERGE_B_ID, MERGE_B_TITLE, 2, [80, 160, 80], {
      meta: { courseId: 'course-b', containsSensitiveData: true },
    })
    await writeRecordingLesson(lessonsDir, RECORD_ID, RECORD_TITLE)
    splitOriginalHash = await snapshotLesson(lessonsDir, SPLIT_ID)
    mergeAHash = await snapshotLesson(lessonsDir, MERGE_A_ID)
    mergeBHash = await snapshotLesson(lessonsDir, MERGE_B_ID)
    studio = await startStudioDev({
      port: 0,
      open: false,
      lessonsDir,
      capturesDir: path.join(root, 'captures'),
    })
    browser = await chromium.launch({ headless: true })
  })

  afterAll(async () => {
    await browser?.close()
    await studio?.close()
    delete process.env.UITRAINER_HEADLESS
    await rm(root, { recursive: true, force: true })
  })

  it('разрезает урок на 3 части и проходит часть 2 в плеере', { timeout: 180_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'ru-RU' })
    try {
      await page.goto(studio.url)
      await page.getByRole('heading', { name: 'Уроки' }).waitFor()
      await page.getByTestId(`split-${SPLIT_ID}`).click()
      await page.getByTestId('split-lesson-dialog').waitFor()
      await page.getByRole('checkbox', { name: /Перед шагом 3/ }).check()
      await page.getByRole('checkbox', { name: /Перед шагом 5/ }).check()
      await expect.poll(async () => page.locator('.split-parts input').nth(0).inputValue()).toBe(`${SPLIT_TITLE} — часть 1`)
      await page.getByTestId('split-confirm').click()
      await page.getByRole('heading', { name: `${SPLIT_TITLE} — часть 1` }).waitFor({ timeout: 30_000 })
      await expect.poll(async () => page.getByTestId('platform-notice').innerText()).toContain(`${SPLIT_TITLE} — часть 2`)

      await page.getByRole('button', { name: 'К просмотру' }).click()
      await page.getByRole('button', { name: 'К каталогу' }).click()
      const part2 = page.locator('.card').filter({ hasText: `${SPLIT_TITLE} — часть 2` })
      await part2.getByRole('button', { name: 'Открыть' }).click()
      await page.getByRole('heading', { name: 'Просмотр урока' }).waitFor()
      await completeClickLesson(page, 2, [
        `${SPLIT_TITLE}: шаг 3`,
        `${SPLIT_TITLE}: шаг 4`,
      ])

      expect(await snapshotLesson(lessonsDir, SPLIT_ID)).toBe(splitOriginalHash)
      const original = JSON.parse(await readFile(path.join(lessonsDir, SPLIT_ID, 'lesson.json'), 'utf8')) as { steps: unknown[] }
      expect(original.steps).toHaveLength(6)
    } finally {
      await page.close()
    }
  })

  it('склеивает два урока из скриншотов и проходит стык в плеере', { timeout: 180_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'ru-RU' })
    try {
      await page.goto(studio.url)
      await page.getByRole('heading', { name: 'Уроки' }).waitFor()
      await page.getByTestId(`select-lesson-${MERGE_A_ID}`).check()
      await page.getByTestId(`select-lesson-${MERGE_B_ID}`).check()
      await expect.poll(async () => page.getByTestId('merge-lessons').isDisabled()).toBe(false)
      await page.getByTestId('merge-lessons').click()
      await page.getByTestId('merge-lessons-dialog').waitFor()
      await expect.poll(async () => page.getByLabel('Название результата').inputValue()).toBe(`${MERGE_A_TITLE} (объединённый)`)
      await page.getByLabel('Курс результата').waitFor()
      await page.getByTestId('merge-preview').waitFor()
      await expect.poll(async () => page.getByTestId('merge-preview').innerText()).toContain('Экранов: 4')
      await expect.poll(async () => page.getByTestId('merge-privacy-badge').innerText()).toContain('Содержатся конфиденциальные данные')
      await page.getByRole('button', { name: `Переместить «${MERGE_B_TITLE}» выше` }).click()
      await page.getByRole('button', { name: `Переместить «${MERGE_B_TITLE}» ниже` }).click()
      await expect.poll(async () => page.getByTestId('merge-confirm').isDisabled()).toBe(false)
      await page.getByTestId('merge-confirm').click()

      const mergedTitle = `${MERGE_A_TITLE} (объединённый)`
      await page.getByRole('heading', { name: mergedTitle }).waitFor({ timeout: 30_000 })
      await expect.poll(async () => page.getByTestId('platform-notice').innerText()).toContain(mergedTitle)

      await page.getByRole('button', { name: 'К просмотру' }).click()
      await page.getByRole('heading', { name: 'Просмотр урока' }).waitFor()
      await completeClickLesson(page, 4, [
        `${MERGE_A_TITLE}: шаг 1`,
        `${MERGE_A_TITLE}: шаг 2`,
        `${MERGE_B_TITLE}: шаг 1`,
        `${MERGE_B_TITLE}: шаг 2`,
      ])

      expect(await snapshotLesson(lessonsDir, MERGE_A_ID)).toBe(mergeAHash)
      expect(await snapshotLesson(lessonsDir, MERGE_B_ID)).toBe(mergeBHash)

      const catalog = await (await fetch(`${studio.url}api/lessons`)).json() as Array<{ id: string; title: string }>
      const merged = catalog.find((item) => item.title === mergedTitle)
      expect(merged).toBeTruthy()
      const mergedLesson = JSON.parse(await readFile(path.join(lessonsDir, merged!.id, 'lesson.json'), 'utf8')) as {
        meta: { containsSensitiveData?: boolean; courseId?: string }
        steps: Array<{ nextScreenId: string | null }>
      }
      expect(mergedLesson.meta.containsSensitiveData).toBe(true)
      expect(mergedLesson.meta.courseId).toBe('course-a')
      expect(mergedLesson.steps[1]?.nextScreenId).toBe('s3')
    } finally {
      await page.close()
    }
  })

  it('не даёт склеить запись со скриншотами', { timeout: 120_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' })
    try {
      await page.goto(studio.url)
      await page.getByRole('heading', { name: 'Уроки' }).waitFor()
      await page.getByTestId(`select-lesson-${RECORD_ID}`).check()
      await page.getByTestId(`select-lesson-${MERGE_A_ID}`).check()
      expect(await page.getByTestId('merge-lessons').isDisabled()).toBe(true)
      await expect.poll(async () => page.getByTestId('merge-lessons-hint').innerText())
        .toContain('Склеивать можно только уроки одного типа')
    } finally {
      await page.close()
    }
  })

  it('экспортирует объединённый урок с предупреждением', { timeout: 180_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'ru-RU' })
    try {
      await page.goto(studio.url)
      await page.getByRole('heading', { name: 'Уроки' }).waitFor()
      const mergedTitle = `${MERGE_A_TITLE} (экспорт E2E)`
      await page.getByTestId(`select-lesson-${MERGE_A_ID}`).check()
      await page.getByTestId(`select-lesson-${MERGE_B_ID}`).check()
      await page.getByTestId('merge-lessons').click()
      await page.getByLabel('Название результата').fill(mergedTitle)
      await page.getByTestId('merge-confirm').click()
      await page.getByRole('heading', { name: mergedTitle }).waitFor({ timeout: 30_000 })
      await page.getByRole('button', { name: 'К просмотру' }).click()
      await page.getByRole('button', { name: 'К каталогу' }).click()
      const card = page.locator('.card').filter({ hasText: mergedTitle })
      await expect.poll(async () => card.count()).toBe(1)
      await card.waitFor()

      await card.getByRole('button', { name: 'Пакет' }).click()
      await page.getByTestId('anonymize-guard').waitFor()
      await page.getByRole('heading', { name: 'Урок ещё не обезличен' }).waitFor()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('anonymize-guard-as-is').click(),
      ])
      const zipPath = path.join(root, 'merged.lesson.zip')
      await download.saveAs(zipPath)
      const packed = openPackage(await readFile(zipPath))
      expect(packed.lesson.title).toBe(mergedTitle)
      expect(packed.lesson.meta.containsSensitiveData).toBe(true)
      expect(packed.lesson.steps).toHaveLength(4)

      await page.getByRole('heading', { name: 'Уроки' }).waitFor()
      expect(await page.getByRole('button', { name: 'Скачать trainer.html' }).count()).toBe(0)
      await page.locator('.card').filter({ hasText: mergedTitle }).getByRole('button', { name: 'Пакет' }).click()
      await page.getByTestId('anonymize-guard').waitFor()
      await page.getByRole('heading', { name: 'Урок ещё не обезличен' }).waitFor()
      await page.getByRole('button', { name: 'Отмена' }).click()
      const exported = await page.evaluate(async () => {
        const session = await fetch('/api/session').then((response) => response.json()) as { secret: string }
        const response = await fetch('/api/export', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Studio-Secret': session.secret },
          body: JSON.stringify({}),
        })
        return { ok: response.ok, payload: await response.json() as { file?: string } }
      })
      expect(exported.ok).toBe(true)
      const trainer = await readFile(path.join(lessonsDir, exported.payload.file ?? 'trainer.html'), 'utf8')
      expect(trainer).toContain(mergedTitle)
    } finally {
      await page.close()
    }
  })
})
