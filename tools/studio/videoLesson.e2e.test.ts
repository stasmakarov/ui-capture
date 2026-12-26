import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromium, type Page } from 'playwright'
import { openPackage } from '../package/lessonPackage.ts'
import { checkFfmpegAvailability } from './ffmpeg.ts'
import { startStudioDev } from './devStudio.ts'
import { videoSessionsRoot } from './videoLesson.ts'
import { SENSITIVE_EXPORT_WARNING } from '../../studio/src/videoStudio.ts'

process.env.UITRAINER_HEADLESS = '1'

const availability = await checkFfmpegAvailability()
const ffmpegAvailable = availability.available
const LESSON_TITLE = 'E2E урок из видео'
const VIDEO_NAME = 'секретный-ролик-e2e.mp4'

function generateSceneVideo(file: string): void {
  const result = spawnSync(availability.ffmpeg.path ?? 'ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=0xcc3333:s=320x240:d=3:r=10,drawbox=x=120:y=40:w=20:h=20:color=white:t=fill',
    '-f', 'lavfi', '-i', 'color=c=0x33cc33:s=320x240:d=3:r=10,drawbox=x=120:y=40:w=20:h=20:color=white:t=fill',
    '-f', 'lavfi', '-i', 'color=c=0x3333cc:s=320x240:d=3:r=10,drawbox=x=120:y=40:w=20:h=20:color=white:t=fill',
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p',
    file,
  ], { encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`Не удалось создать тестовое видео: ${result.stderr}`)
  }
}

async function drawOnCanvas(page: Page, fromX: number, fromY: number, toX: number, toY: number): Promise<void> {
  const layer = page.locator('.video-canvas .shot-zone-layer')
  await layer.waitFor({ state: 'visible' })
  const box = await layer.boundingBox()
  expect(box).toBeTruthy()
  const rect = box!
  await page.mouse.move(rect.x + rect.width * fromX, rect.y + rect.height * fromY)
  await page.mouse.down()
  await page.mouse.move(rect.x + rect.width * toX, rect.y + rect.height * toY, { steps: 8 })
  await page.mouse.up()
}

function fieldInput(page: Page, label: string) {
  return page.locator('label.field').filter({ hasText: label }).locator('input').first()
}

async function sessionDirs(sessionsRoot: string): Promise<string[]> {
  if (!existsSync(sessionsRoot)) return []
  return (await readdir(sessionsRoot)).filter((name) => name !== '.' && name !== '..')
}

function assertExportHasNoVideoSecrets(label: string, haystack: string | Buffer, fileName: string): void {
  const text = typeof haystack === 'string' ? haystack : haystack.toString('utf8')
  expect(text.includes(fileName), `${label} содержит имя исходного видео`).toBe(false)
  expect(text.includes('"fileName"'), `${label} содержит importSource.fileName`).toBe(false)
  expect(text.includes('"masks"'), `${label} содержит importSource.masks`).toBe(false)
  expect(/\.(?:mp4|mkv|mov|webm)\b/i.test(text), `${label} содержит видеофайл`).toBe(false)
}

describe.skipIf(!ffmpegAvailable)('урок из видео (E2E)', () => {
  const rootPromise = mkdtemp(path.join(tmpdir(), 'ui-video-lesson-e2e-'))
  let root = ''
  let lessonsDir = ''
  let videoPath = ''
  let studio: Awaited<ReturnType<typeof startStudioDev>>
  let browser: Awaited<ReturnType<typeof chromium.launch>>

  beforeAll(async () => {
    root = await rootPromise
    lessonsDir = path.join(root, 'lessons')
    videoPath = path.join(root, VIDEO_NAME)
    await mkdir(lessonsDir, { recursive: true })
    generateSceneVideo(videoPath)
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

  it('мастер, ревизия кадров, редактор и экспорт без исходного видео', { timeout: 300_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'ru-RU' })
    const sessionsRoot = videoSessionsRoot(lessonsDir)
    try {
      await page.goto(studio.url)
      await page.getByRole('heading', { name: 'Уроки' }).waitFor()
      await page.getByRole('button', { name: 'Новый урок' }).click()
      await page.getByRole('tab', { name: /Из видео/ }).click()
      await page.getByRole('heading', { name: 'Из видео' }).waitFor()

      await page.locator('.shot-dropzone input[type="file"]').setInputFiles(videoPath)
      await page.locator('p.meta').filter({ hasText: '320×240' }).waitFor({ timeout: 30_000 })
      await page.getByAltText('Предпросмотр кадра').waitFor()

      await fieldInput(page, 'От').fill('00:00.200')
      await fieldInput(page, 'До').fill('00:08.500')
      await page.getByRole('button', { name: 'Далее' }).click()
      await page.getByRole('button', { name: 'Обрезка' }).waitFor()
      await page.locator('.video-canvas img').waitFor()
      await expect.poll(async () => page.locator('.video-canvas img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)

      await drawOnCanvas(page, 0.08, 0.08, 0.92, 0.92)
      await expect.poll(async () => page.getByRole('button', { name: 'Сбросить обрезку' }).isEnabled()).toBe(true)

      await page.getByRole('button', { name: 'Маска' }).click()
      await expect.poll(async () => page.getByRole('button', { name: 'Маска' }).getAttribute('class')).toContain('primary')
      await drawOnCanvas(page, 0.18, 0.16, 0.38, 0.34)
      const maskCard = page.locator('.video-mask-list article').first()
      await maskCard.waitFor()
      await maskCard.getByRole('radio', { name: 'Интервал по времени' }).check()
      const maskFrom = maskCard.locator('label.field').filter({ hasText: 'От' }).locator('input')
      const maskTo = maskCard.locator('label.field').filter({ hasText: 'До' }).locator('input')
      await maskFrom.fill('00:02.000')
      await maskFrom.blur()
      await maskTo.fill('00:05.000')
      await maskTo.blur()

      const uploadedSessions = await sessionDirs(sessionsRoot)
      expect(uploadedSessions.length).toBe(1)
      const sessionId = uploadedSessions[0]!

      await page.getByRole('button', { name: 'Нарезать кадры' }).click()
      await page.getByRole('button', { name: 'Создать урок' }).waitFor({ timeout: 120_000 })
      await expect.poll(async () => page.locator('.video-filmstrip li').count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
      await page.locator('.video-filmstrip img').first().waitFor()

      const framesBefore = await page.locator('.video-filmstrip li').count()
      await page.locator('.video-filmstrip li').last().getByRole('button', { name: 'Удалить' }).click()
      await expect.poll(async () => page.locator('.video-filmstrip li').count()).toBe(framesBefore - 1)

      const firstStamp = page.locator('.video-filmstrip li').first().locator('strong')
      const stampBefore = await firstStamp.innerText()
      await page.locator('.video-filmstrip li').first().getByRole('button', { name: '+1 с' }).click()
      await expect.poll(async () => firstStamp.innerText(), { timeout: 15_000 }).not.toBe(stampBefore)

      const slider = page.locator('label.field').filter({ hasText: 'Позиция на шкале' }).locator('input[type="range"]')
      await slider.fill(String(Math.round(Number(await slider.getAttribute('max') ?? '8000') / 2)))
      const beforeAdd = await page.locator('.video-filmstrip li').count()
      await page.getByRole('button', { name: 'Добавить кадр в текущей позиции' }).click()
      await expect.poll(async () => page.locator('.video-filmstrip li').count(), { timeout: 15_000 }).toBe(beforeAdd + 1)

      const sensitive = page.getByRole('checkbox', { name: 'Содержатся конфиденциальные данные' })
      await expect.poll(async () => sensitive.isChecked()).toBe(true)
      await sensitive.uncheck()
      await expect.poll(async () => sensitive.isChecked()).toBe(false)
      await sensitive.check()
      await expect.poll(async () => sensitive.isChecked()).toBe(true)

      await page.locator('label').filter({ hasText: 'Название урока' }).locator('input').fill(LESSON_TITLE)
      await page.getByRole('button', { name: 'Создать урок' }).click()
      await page.getByRole('heading', { name: LESSON_TITLE }).waitFor({ timeout: 60_000 })
      await expect.poll(async () => existsSync(path.join(sessionsRoot, sessionId)), { timeout: 15_000 }).toBe(false)
      expect(await sessionDirs(sessionsRoot)).toEqual([])

      const editorSensitive = page.getByRole('checkbox', { name: 'Содержатся конфиденциальные данные' })
      await expect.poll(async () => editorSensitive.isChecked()).toBe(true)

      await page.getByRole('button', { name: 'К просмотру' }).click()
      await page.getByRole('button', { name: 'К каталогу' }).click()
      await page.getByRole('heading', { name: 'Уроки' }).waitFor()
      const card = page.locator('.card').filter({ hasText: LESSON_TITLE })
      await card.waitFor()

      await card.getByRole('button', { name: 'Пакет' }).click()
      await page.getByTestId('anonymize-guard').waitFor()
      await page.getByText(SENSITIVE_EXPORT_WARNING).waitFor()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('anonymize-guard-as-is').click(),
      ])
      const zipPath = path.join(root, 'video.lesson.zip')
      await download.saveAs(zipPath)
      const zipBytes = await readFile(zipPath)
      const packed = openPackage(zipBytes)
      const packedNames = [...packed.files.keys()]
      expect(packedNames.some((name) => /\.(?:mp4|mkv|mov|webm)$/i.test(name))).toBe(false)
      expect(packed.lesson.meta.importSource?.fileName).toBeUndefined()
      expect(packed.lesson.meta.importSource?.masks).toBeUndefined()
      expect(packed.lesson.meta.containsSensitiveData).toBe(true)
      expect(packed.lesson.meta.sourceKind).toBe('screenshots')
      for (const [name, bytes] of packed.files) {
        if (name.endsWith('.png') || name.endsWith('.jpg')) continue
        assertExportHasNoVideoSecrets(`lesson.zip:${name}`, Buffer.from(bytes), VIDEO_NAME)
      }
      assertExportHasNoVideoSecrets('lesson.zip', zipBytes, VIDEO_NAME)

      await page.getByRole('heading', { name: 'Уроки' }).waitFor()
      expect(await page.getByRole('button', { name: 'Скачать trainer.html' }).count()).toBe(0)
      await page.locator('.card').filter({ hasText: LESSON_TITLE }).getByRole('button', { name: 'Пакет' }).click()
      await page.getByTestId('anonymize-guard').waitFor()
      await page.getByText(SENSITIVE_EXPORT_WARNING).waitFor()
      await page.getByRole('button', { name: 'Отмена' }).click()
      const exported = await page.evaluate(async () => {
        const session = await fetch('/api/session').then((response) => response.json()) as { secret: string }
        const response = await fetch('/api/export', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Studio-Secret': session.secret },
          body: JSON.stringify({}),
        })
        return { ok: response.ok }
      })
      expect(exported.ok).toBe(true)
      await expect.poll(async () => existsSync(path.join(lessonsDir, 'trainer.html')), { timeout: 15_000 }).toBe(true)
      const trainer = await readFile(path.join(lessonsDir, 'trainer.html'), 'utf8')
      expect(trainer).toContain(LESSON_TITLE)
      assertExportHasNoVideoSecrets('trainer.html', trainer, VIDEO_NAME)
    } finally {
      await page.close()
    }
  })
})

describe.skipIf(ffmpegAvailable)('урок из видео без ffmpeg (E2E)', () => {
  it('пропускает Playwright-проверки, если ffmpeg недоступен', () => {
    expect(ffmpegAvailable).toBe(false)
    console.info('Пропуск videoLesson.e2e: ffmpeg/ffprobe недоступны в этой среде')
  })
})
