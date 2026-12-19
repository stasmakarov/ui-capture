import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  MAX_LESSON_IMAGE_BYTES,
  MAX_SCREENSHOT_FILE_BYTES,
  MAX_SCREENS_PER_LESSON,
  ScreenshotLessonError,
  assertImageLimits,
  createLessonFromScreenshots,
  inspectImageBytes,
  nextScreenshotPath,
  replaceScreenImage,
  rescaleBox,
} from './screenshotLesson.ts'
import { startStudio } from './server.ts'

export function minimalPng(width: number, height: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const chunk = Buffer.alloc(25)
  chunk.writeUInt32BE(13, 0)
  chunk.write('IHDR', 4)
  chunk.writeUInt32BE(width, 8)
  chunk.writeUInt32BE(height, 12)
  chunk[16] = 8
  chunk[17] = 2
  chunk.writeUInt32BE(0, 21)
  return Buffer.concat([signature, chunk])
}

export function minimalJpeg(width: number, height: number): Buffer {
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x0b,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01, 0x11, 0x00,
    0xff, 0xd9,
  ])
}

describe('inspectImageBytes', () => {
  it('принимает PNG и JPEG по magic bytes', () => {
    expect(inspectImageBytes(minimalPng(640, 480))).toMatchObject({ format: 'png', width: 640, height: 480 })
    expect(inspectImageBytes(minimalJpeg(320, 200))).toMatchObject({ format: 'jpeg', width: 320, height: 200 })
  })

  it('отклоняет подделку и не-изображения', () => {
    const text = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
    expect(() => inspectImageBytes(text)).toThrow(ScreenshotLessonError)
    const fakePng = Buffer.concat([Buffer.from('PNG'), minimalPng(1, 1).subarray(3)])
    expect(() => inspectImageBytes(fakePng)).toThrow(/PNG и JPEG/)
  })
})

describe('лимиты и rescale', () => {
  it('проверяет размер файла и число экранов', () => {
    const big = Buffer.alloc(MAX_SCREENSHOT_FILE_BYTES + 1, 0)
    big[0] = 0x89
    big[1] = 0x50
    big[2] = 0x4e
    big[3] = 0x47
    expect(() => inspectImageBytes(big)).toThrow(ScreenshotLessonError)
    const ok = minimalPng(10, 10)
    expect(() => assertImageLimits(
      { ...inspectImageBytes(ok), bytes: MAX_SCREENSHOT_FILE_BYTES + 1 },
      { screenCount: 0, totalBytes: 0, addingScreens: 1 },
    )).toThrow()
    expect(() => assertImageLimits(inspectImageBytes(ok), {
      screenCount: MAX_SCREENS_PER_LESSON,
      totalBytes: 0,
      addingScreens: 1,
    })).toThrow()
  })

  it('масштабирует hotspot.box и версионирует имя файла', () => {
    const scaled = rescaleBox({ x: 100, y: 50, width: 200, height: 100 }, 1000, 800, 2000, 1600)
    expect(scaled).toEqual({ x: 200, y: 100, width: 400, height: 200 })
    expect(nextScreenshotPath('original/s2.png', 'png')).toBe('original/s2-r2.png')
    expect(nextScreenshotPath('original/s2-r2.jpg', 'jpeg')).toBe('original/s2-r3.jpg')
  })
})

describe('HTTP: урок из скриншотов', () => {
  const data = mkdtemp(path.join(tmpdir(), 'ui-shot-lesson-'))
  let root = ''
  let lessons = ''
  let base = ''
  let secret = ''
  let origin = ''
  let close: () => Promise<void> = async () => undefined

  beforeAll(async () => {
    root = await data
    lessons = path.join(root, 'lessons')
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
    await close()
    await rm(root, { recursive: true, force: true })
  })

  function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return { 'X-Studio-Secret': secret, Origin: origin, ...extra }
  }

  it('создаёт урок, добавляет и удаляет экраны, заменяет картинку', async () => {
    const form = new FormData()
    form.append('title', 'Скриншотный урок')
    form.append('description', 'тест')
    form.append('files', new Blob([pngPart(minimalPng(400, 300))], { type: 'image/png' }), 'one.png')
    form.append('files', new Blob([pngPart(minimalJpeg(200, 100))], { type: 'image/jpeg' }), 'two.jpg')

    const created = await fetch(`${base}api/lessons/from-screenshots`, {
      method: 'POST',
      headers: authHeaders(),
      body: form,
    })
    expect(created.status).toBe(201)
    const lesson = await created.json() as { id: string; meta: { sourceKind: string }; screens: { id: string; html: string; viewport: { width: number } }[]; steps: { nextScreenId: string | null; screenId: string }[] }
    expect(lesson.meta.sourceKind).toBe('screenshots')
    expect(lesson.screens).toHaveLength(2)
    expect(lesson.screens.every((screen) => screen.html === '')).toBe(true)
    expect(lesson.steps[0]?.nextScreenId).toBe('s2')
    expect(lesson.steps[1]?.nextScreenId).toBeNull()

    const addForm = new FormData()
    addForm.append('insertIndex', '1')
    addForm.append('files', new Blob([pngPart(minimalPng(100, 100))], { type: 'image/png' }), 'mid.png')
    const added = await fetch(`${base}api/lessons/${lesson.id}/screens`, {
      method: 'POST',
      headers: authHeaders(),
      body: addForm,
    })
    expect(added.status).toBe(200)
    const withMid = await added.json() as typeof lesson
    expect(withMid.screens.map((s) => s.id)).toEqual(['s1', 's3', 's2'])
    expect(withMid.steps[0]?.nextScreenId).toBe('s3')
    expect(withMid.steps[1]?.nextScreenId).toBe('s2')

    const catalog = await (await fetch(`${base}api/lessons`)).json() as { id: string; sourceKind: string }[]
    expect(catalog.find((item) => item.id === lesson.id)?.sourceKind).toBe('screenshots')

    const replaceForm = new FormData()
    replaceForm.append('file', new Blob([pngPart(minimalPng(800, 600))], { type: 'image/png' }), 'new.png')
    const replaced = await fetch(`${base}api/lessons/${lesson.id}/screens/s1/image`, {
      method: 'PUT',
      headers: authHeaders(),
      body: replaceForm,
    })
    expect(replaced.status).toBe(200)
    const afterReplace = await replaced.json() as { screens: { id: string; screenshot: string; viewport: { width: number }; hotspots: { box: { width: number } }[] }[] }
    expect(afterReplace.screens[0]?.screenshot).toBe('original/s1-r2.png')
    expect(afterReplace.screens[0]?.viewport.width).toBe(800)
    await expect(access(path.join(lessons, lesson.id, 'original/s1.png'))).rejects.toThrow()
    await expect(access(path.join(lessons, lesson.id, 'original/s1-r2.png'))).resolves.toBeUndefined()

    const deleted = await fetch(`${base}api/lessons/${lesson.id}/screens/s2`, {
      method: 'DELETE',
      headers: authHeaders(),
    })
    expect(deleted.status).toBe(200)
    const afterDelete = await deleted.json() as typeof lesson
    expect(afterDelete.screens.map((s) => s.id)).toEqual(['s1', 's3'])
    expect(afterDelete.steps).toHaveLength(2)
    await expect(access(path.join(lessons, lesson.id, 'original/s2.jpg'))).rejects.toThrow()
  })

  it('требует секрет и отклоняет traversal в screenId', async () => {
    const denied = await fetch(`${base}api/lessons/from-screenshots`, {
      method: 'POST',
      headers: { Origin: origin },
      body: new FormData(),
    })
    expect(denied.status).toBe(403)

    const lesson = await createLessonFromScreenshots(lessons, 'Безопасность', '', [minimalPng(10, 10)])
    const evil = await fetch(`${base}api/lessons/${lesson.id}/screens/..%2F..%2Fevil/image`, {
      method: 'PUT',
      headers: authHeaders(),
      body: new FormData(),
    })
    expect(evil.status).toBe(400)

    const badName = new FormData()
    badName.append('title', 'x')
    badName.append('files', new Blob([pngPart(minimalPng(5, 5))]), '../evil.png')
    const badUpload = await fetch(`${base}api/lessons/from-screenshots`, {
      method: 'POST',
      headers: authHeaders(),
      body: badName,
    })
    expect(badUpload.status).toBe(400)
  })
})

describe('замена с пересчётом зоны', () => {
  it('удаляет старый файл после сохранения lesson.json', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-shot-replace-'))
    const lessons = path.join(root, 'lessons')
    const png = minimalPng(100, 100)
    const lesson = await createLessonFromScreenshots(lessons, 'Replace', '', [png])
    const file = path.join(lessons, lesson.id, 'lesson.json')
    const raw = JSON.parse(await readFile(file, 'utf8')) as {
      screens: { hotspots: { box: { x: number; y: number; width: number; height: number } }[] }[]
    }
    raw.screens[0]!.hotspots[0]!.box = { x: 10, y: 10, width: 50, height: 25 }
    await writeLessonForTest(file, raw)

    await replaceScreenImage(lessons, lesson.id, 's1', minimalPng(200, 200))
    const updated = JSON.parse(await readFile(file, 'utf8')) as { screens: { screenshot: string; hotspots: { box: { x: number; width: number } }[] }[] }
    expect(updated.screens[0]?.screenshot).toBe('original/s1-r2.png')
    expect(updated.screens[0]?.hotspots[0]?.box).toEqual({ x: 20, y: 20, width: 100, height: 50 })
    await expect(access(path.join(lessons, lesson.id, 'original/s1.png'))).rejects.toThrow()
    await rm(root, { recursive: true, force: true })
  })
})

function pngPart(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer
}

async function writeLessonForTest(file: string, lesson: unknown): Promise<void> {
  const { writeFile } = await import('node:fs/promises')
  await writeFile(file, JSON.stringify(lesson))
}

describe('суммарный лимит урока', () => {
  it('не даёт превысить 200 МБ', () => {
    const info = inspectImageBytes(minimalPng(2, 2))
    expect(() => assertImageLimits(
      { ...info, bytes: 1 },
      { screenCount: 0, totalBytes: MAX_LESSON_IMAGE_BYTES, addingScreens: 1 },
    )).toThrow(ScreenshotLessonError)
  })
})