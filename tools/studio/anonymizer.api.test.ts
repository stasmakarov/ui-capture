import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { startStudio } from './server.ts'
import { setScreenshotRerendererForTests } from './anonymizerRerender.ts'
import { anonymizerDirFromLessons } from '../anonymizer/index.ts'

const REAL_NAME = 'Иванов Иван Иванович'
const FAKE_NAME = 'Соколов Пётр Сергеевич'
const REAL_PHONE = '+7 (495) 123-45-67'

function lessonJson(id: string, extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    id,
    title: `Карточка ${REAL_NAME}`,
    description: `Клиент ${REAL_NAME}`,
    sourceSite: 'https://crm.example.test',
    viewport: { width: 1280, height: 800 },
    screens: [{
      id: 's1',
      title: 'Карточка',
      url: 'https://crm.example.test/card',
      html: 'screens/s1.html',
      screenshot: 'original/s1.png',
      hotspots: [{
        id: 'h-name',
        kind: 'input',
        label: 'ФИО',
        selector: '#name',
        box: { x: 0, y: 0, width: 10, height: 10 },
      }],
      viewport: { width: 1280, height: 800 },
    }, {
      id: 's2',
      title: 'Список',
      url: 'https://crm.example.test/list',
      html: 'screens/s2.html',
      screenshot: 'original/s2.png',
      hotspots: [],
      viewport: { width: 1280, height: 800 },
    }],
    steps: [{
      id: 'step-1',
      index: 0,
      screenId: 's1',
      action: 'input',
      hotspotId: 'h-name',
      expectedValue: REAL_NAME,
      confirm: 'enter',
      nextScreenId: 's2',
      instruction: `Введите ${REAL_NAME}`,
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

function screenHtml(name: string): string {
  return `<!DOCTYPE html><html><body>
    <h1>Клиент ${name}</h1>
    <input id="name" value="${name}">
    <p>Телефон ${REAL_PHONE}</p>
    <select id="owner"><option value="ivanov">${name}</option><option value="petrov">Петров Пётр</option></select>
  </body></html>`
}

async function writeLessonFixture(lessonsDir: string, capturesDir: string, id: string): Promise<void> {
  const lessonDir = path.join(lessonsDir, id)
  await mkdir(path.join(lessonDir, 'screens'), { recursive: true })
  await mkdir(path.join(lessonDir, 'original'), { recursive: true })
  await mkdir(path.join(lessonDir, 'replay'), { recursive: true })
  await mkdir(path.join(lessonDir, 'compare'), { recursive: true })
  await writeFile(path.join(lessonDir, 'lesson.json'), JSON.stringify(lessonJson(id), null, 2))
  await writeFile(path.join(lessonDir, 'screens', 's1.html'), screenHtml(REAL_NAME))
  await writeFile(path.join(lessonDir, 'screens', 's2.html'), `<!DOCTYPE html><html><body><p>${REAL_NAME} в списке</p></body></html>`)
  await writeFile(path.join(lessonDir, 'original', 's1.png'), 'original-s1')
  await writeFile(path.join(lessonDir, 'original', 's2.png'), 'original-s2')
  await writeFile(path.join(lessonDir, 'replay', 's1.png'), 'replay-s1')
  await writeFile(path.join(lessonDir, 'compare', 's1.png'), 'compare-s1')
  const captureDir = path.join(capturesDir, id)
  await mkdir(path.join(captureDir, 'screens'), { recursive: true })
  await writeFile(path.join(captureDir, 'capture.json'), JSON.stringify({ id, secret: REAL_NAME }))
  await writeFile(path.join(captureDir, 'screens', 's1.freeze.html'), `<p>${REAL_NAME}</p>`)
}

describe('HTTP API обезличивания', () => {
  const rootPromise = mkdtemp(path.join(tmpdir(), 'ui-studio-anon-api-'))
  let root = ''
  let lessons = ''
  let captures = ''
  let base = ''
  let secret = ''
  let origin = ''
  let close: () => Promise<void> = async () => undefined

  beforeAll(async () => {
    root = await rootPromise
    lessons = path.join(root, 'lessons')
    captures = path.join(root, 'captures')
    await mkdir(lessons, { recursive: true })
    await mkdir(captures, { recursive: true })
    await writeLessonFixture(lessons, captures, 'anon-scan')
    await writeLessonFixture(lessons, captures, 'anon-apply')
    await writeLessonFixture(lessons, captures, 'anon-fail')
    await writeLessonFixture(lessons, captures, 'anon-clean')
    await writeLessonFixture(lessons, captures, 'anon-shotless')
    await writeLessonFixture(lessons, captures, 'anon-norender')
    const shotless = JSON.parse(await readFile(path.join(lessons, 'anon-shotless', 'lesson.json'), 'utf8')) as {
      screens: Array<{ html: string }>
      meta: { sourceKind?: string }
    }
    shotless.screens.forEach((screen) => {
      screen.html = ''
    })
    shotless.meta.sourceKind = 'screenshots'
    await writeFile(path.join(lessons, 'anon-shotless', 'lesson.json'), JSON.stringify(shotless, null, 2))
    await rm(path.join(lessons, 'anon-shotless', 'screens'), { recursive: true, force: true })

    const studio = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: captures,
      staticDir: path.join(root, 'static'),
    })
    close = studio.close
    base = studio.url
    secret = studio.secret
    origin = new URL(base).origin
  })

  afterEach(() => {
    setScreenshotRerendererForTests(null)
  })

  afterAll(async () => {
    setScreenshotRerendererForTests(null)
    await close()
    await rm(root, { recursive: true, force: true })
  })

  function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return { 'X-Studio-Secret': secret, Origin: origin, 'Content-Type': 'application/json', ...extra }
  }

  it('сканирует урок, словарь курса, форматные подсказки и сырую запись', async () => {
    const scan = await fetch(`${base}api/lessons/anon-scan/anonymize/scan`)
    expect(scan.status).toBe(200)
    const body = await scan.json() as {
      status: string
      dictionaryKey: string
      courseTitle: string | null
      hasAudio: boolean
      hasRawCapture: boolean
      candidates: Array<{ real: string }>
      selectGroups: Array<{ options: Array<{ text: string }> }>
      formatHints: Array<{ real: string; kind: string }>
    }
    expect(body.status).toBe('pending')
    expect(body.dictionaryKey).toBe('_uncategorized')
    expect(body.courseTitle).toBe('Без курса')
    expect(body.hasAudio).toBe(false)
    expect(body.hasRawCapture).toBe(true)
    expect(body.candidates.some((item) => item.real === REAL_NAME)).toBe(true)
    expect(body.selectGroups.some((group) => group.options.some((option) => option.text === REAL_NAME))).toBe(true)
    expect(body.formatHints.some((hint) => hint.kind === 'phone' && hint.real.includes('495'))).toBe(true)
  })

  it('считает вхождения произвольной строки по экранам и полям урока', async () => {
    const response = await fetch(`${base}api/lessons/anon-scan/anonymize/occurrences`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ text: REAL_NAME }),
    })
    expect(response.status).toBe(200)
    const body = await response.json() as { screens: string[]; screenCount: number; totalMatches: number; sampleFields: string[] }
    expect(body.screenCount).toBe(2)
    expect(body.screens).toEqual(expect.arrayContaining(['s1', 's2']))
    expect(body.totalMatches).toBeGreaterThan(2)
    expect(body.sampleFields.length).toBeGreaterThan(0)
  })

  it('предлагает локальные замены и не пишет их на диск', async () => {
    const before = await readFile(path.join(lessons, 'anon-scan', 'lesson.json'), 'utf8')
    const response = await fetch(`${base}api/lessons/anon-scan/anonymize/suggest`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        items: [
          { real: REAL_NAME, category: 'person_fio' },
          { real: REAL_PHONE, category: 'phone' },
        ],
      }),
    })
    expect(response.status).toBe(200)
    const body = await response.json() as { suggestions: Array<{ real: string; fake: string; category: string }> }
    expect(body.suggestions).toHaveLength(2)
    expect(body.suggestions[0]?.fake).toBeTruthy()
    expect(body.suggestions[0]?.fake).not.toBe(REAL_NAME)
    expect(body.suggestions[1]?.fake).toMatch(/\+7/)
    expect(await readFile(path.join(lessons, 'anon-scan', 'lesson.json'), 'utf8')).toBe(before)
    expect(await readFile(path.join(lessons, 'anon-scan', 'screens', 's1.html'), 'utf8')).toContain(REAL_NAME)
  })

  it('строит предпросмотр HTML без изменения файлов урока', async () => {
    const beforeHtml = await readFile(path.join(lessons, 'anon-scan', 'screens', 's1.html'), 'utf8')
    const response = await fetch(`${base}api/lessons/anon-scan/anonymize/preview`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        rules: [{ real: REAL_NAME, fake: FAKE_NAME, action: 'replace' }],
      }),
    })
    expect(response.status).toBe(200)
    const body = await response.json() as { screens: Array<{ screenId: string; previewHtml: string; replacementsCount: number }> }
    const first = body.screens.find((screen) => screen.screenId === 's1')
    expect(first?.previewHtml).toContain(FAKE_NAME)
    expect(first?.previewHtml).not.toContain(REAL_NAME)
    expect(first?.replacementsCount).toBeGreaterThan(0)
    expect(await readFile(path.join(lessons, 'anon-scan', 'screens', 's1.html'), 'utf8')).toBe(beforeHtml)
  })

  it('применяет замены, перерисовывает скриншоты через мок и очищает replay/compare/captures', async () => {
    setScreenshotRerendererForTests(async ({ workDir, lesson }) => {
      await mkdir(path.join(workDir, 'original'), { recursive: true })
      for (const screen of lesson.screens) {
        if (!screen.html) continue
        await writeFile(path.join(workDir, screen.screenshot), `rerendered-${screen.id}`)
      }
    })
    const response = await fetch(`${base}api/lessons/anon-apply/anonymize/apply`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        rules: [
          { real: REAL_NAME, fake: FAKE_NAME, action: 'replace', category: 'person_fio', source: 'input' },
          { real: REAL_PHONE, fake: '+7 (900) 000-00-00', action: 'replace', category: 'phone', source: 'format_hint' },
        ],
        deleteRawCapture: true,
        rerenderScreenshots: true,
        saveToDictionary: true,
      }),
    })
    expect(response.status).toBe(200)
    const body = await response.json() as {
      lesson: { anonymization?: { status: string; screenshotsRerendered?: boolean; replacementsCount?: number } }
      appliedCount: number
      screenshotsRerendered: boolean
      rawCaptureDeleted: boolean
    }
    expect(body.lesson.anonymization?.status).toBe('done')
    expect(body.screenshotsRerendered).toBe(true)
    expect(body.rawCaptureDeleted).toBe(true)
    expect(body.appliedCount).toBeGreaterThan(0)

    const lessonRaw = await readFile(path.join(lessons, 'anon-apply', 'lesson.json'), 'utf8')
    const html = await readFile(path.join(lessons, 'anon-apply', 'screens', 's1.html'), 'utf8')
    expect(lessonRaw).toContain(FAKE_NAME)
    expect(lessonRaw).not.toContain(REAL_NAME)
    expect(html).toContain(FAKE_NAME)
    expect(html).not.toContain(REAL_NAME)
    expect(await readFile(path.join(lessons, 'anon-apply', 'original', 's1.png'), 'utf8')).toBe('rerendered-s1')
    expect(existsSync(path.join(lessons, 'anon-apply', 'replay'))).toBe(false)
    expect(existsSync(path.join(lessons, 'anon-apply', 'compare'))).toBe(false)
    expect(existsSync(path.join(captures, 'anon-apply'))).toBe(false)

    const dictionary = JSON.parse(await readFile(path.join(anonymizerDirFromLessons(lessons), '_uncategorized.json'), 'utf8')) as {
      entries: Array<{ real: string; fake: string; usedInLessons: string[] }>
    }
    expect(dictionary.entries.some((entry) => entry.real === REAL_NAME && entry.fake === FAKE_NAME && entry.usedInLessons.includes('anon-apply'))).toBe(true)
    expect(existsSync(path.join(lessons, 'anonymizer'))).toBe(false)
  })

  it('при ошибке перерисовки не портит урок и не удаляет captures/replay/compare', async () => {
    setScreenshotRerendererForTests(async () => {
      throw new Error('mock rerender failed')
    })
    const beforeLesson = await readFile(path.join(lessons, 'anon-fail', 'lesson.json'), 'utf8')
    const beforeHtml = await readFile(path.join(lessons, 'anon-fail', 'screens', 's1.html'), 'utf8')
    const response = await fetch(`${base}api/lessons/anon-fail/anonymize/apply`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        rules: [{ real: REAL_NAME, fake: FAKE_NAME, action: 'replace' }],
        deleteRawCapture: true,
        rerenderScreenshots: true,
      }),
    })
    expect(response.status).toBe(503)
    expect(await readFile(path.join(lessons, 'anon-fail', 'lesson.json'), 'utf8')).toBe(beforeLesson)
    expect(await readFile(path.join(lessons, 'anon-fail', 'screens', 's1.html'), 'utf8')).toBe(beforeHtml)
    expect(existsSync(path.join(lessons, 'anon-fail', 'replay', 's1.png'))).toBe(true)
    expect(existsSync(path.join(lessons, 'anon-fail', 'compare', 's1.png'))).toBe(true)
    expect(existsSync(path.join(captures, 'anon-fail', 'capture.json'))).toBe(true)
    expect(await readFile(path.join(captures, 'anon-fail', 'capture.json'), 'utf8')).toContain(REAL_NAME)
  })

  it('при rerenderScreenshots: false применяет замены без браузера и не трогает исходные PNG', async () => {
    const beforeShot = await readFile(path.join(lessons, 'anon-norender', 'original', 's1.png'), 'utf8')
    const response = await fetch(`${base}api/lessons/anon-norender/anonymize/apply`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        rules: [{ real: REAL_NAME, fake: FAKE_NAME, action: 'replace' }],
        deleteRawCapture: true,
        rerenderScreenshots: false,
      }),
    })
    expect(response.status).toBe(200)
    const body = await response.json() as { screenshotsRerendered: boolean; warnings: string[]; rawCaptureDeleted: boolean }
    expect(body.screenshotsRerendered).toBe(false)
    expect(body.rawCaptureDeleted).toBe(true)
    expect(body.warnings.some((item) => item.includes('Перерисовка'))).toBe(true)
    expect(await readFile(path.join(lessons, 'anon-norender', 'screens', 's1.html'), 'utf8')).toContain(FAKE_NAME)
    expect(await readFile(path.join(lessons, 'anon-norender', 'original', 's1.png'), 'utf8')).toBe(beforeShot)
    expect(existsSync(path.join(lessons, 'anon-norender', 'replay'))).toBe(false)
    expect(existsSync(path.join(captures, 'anon-norender'))).toBe(false)
  })

  it('для урока без HTML пропускает перерисовку и всё равно очищает артефакты после успеха', async () => {
    const response = await fetch(`${base}api/lessons/anon-shotless/anonymize/apply`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        rules: [{ real: REAL_NAME, fake: FAKE_NAME, action: 'replace' }],
        deleteRawCapture: true,
        rerenderScreenshots: true,
      }),
    })
    expect(response.status).toBe(200)
    const body = await response.json() as { screenshotsRerendered: boolean; warnings: string[]; lesson: { title: string; anonymization?: { status: string } } }
    expect(body.screenshotsRerendered).toBe(false)
    expect(body.warnings.some((item) => item.includes('без HTML'))).toBe(true)
    expect(body.lesson.title).toContain(FAKE_NAME)
    expect(body.lesson.anonymization?.status).toBe('done')
    expect(existsSync(path.join(captures, 'anon-shotless'))).toBe(false)
    expect(existsSync(path.join(lessons, 'anon-shotless', 'replay'))).toBe(false)
  })

  it('помечает урок как not_needed', async () => {
    const response = await fetch(`${base}api/lessons/anon-clean/anonymize/mark-clean`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({}),
    })
    expect(response.status).toBe(200)
    const body = await response.json() as { lesson: { anonymization?: { status: string; updatedAt?: string } } }
    expect(body.lesson.anonymization?.status).toBe('not_needed')
    expect(body.lesson.anonymization?.updatedAt).toBeTruthy()
    const saved = JSON.parse(await readFile(path.join(lessons, 'anon-clean', 'lesson.json'), 'utf8')) as { anonymization?: { status: string } }
    expect(saved.anonymization?.status).toBe('not_needed')
    expect(existsSync(path.join(captures, 'anon-clean'))).toBe(true)
  })

  it('читает, правит и очищает словарь курса', async () => {
    const empty = await fetch(`${base}api/anonymizer/dictionary`)
    expect(empty.status).toBe(200)
    const current = await empty.json() as { entries: unknown[]; courseTitle: string | null }

    const saved = await fetch(`${base}api/anonymizer/dictionary`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({
        key: '_uncategorized',
        entries: [{
          real: 'ООО Ромашка',
          fake: 'ООО Вектор',
          category: 'org',
          source: 'manual',
          updatedAt: '2026-12-19T00:00:00.000Z',
          usedInLessons: [],
        }],
      }),
    })
    expect(saved.status).toBe(200)
    const written = await saved.json() as { entries: Array<{ real: string; fake: string }> }
    expect(written.entries).toEqual([expect.objectContaining({ real: 'ООО Ромашка', fake: 'ООО Вектор' })])

    const scan = await fetch(`${base}api/lessons/anon-clean/anonymize/scan`)
    const scanned = await scan.json() as { dictionaryHits: Array<{ real: string }> }
    expect(Array.isArray(scanned.dictionaryHits)).toBe(true)

    const cleared = await fetch(`${base}api/anonymizer/dictionary`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ key: '_uncategorized', entries: [] }),
    })
    expect(cleared.status).toBe(200)
    expect(((await cleared.json()) as { entries: unknown[] }).entries).toEqual([])
    expect(current.courseTitle === null || typeof current.courseTitle === 'string').toBe(true)
  })

  it('не выпускает ключ словаря за каталог anonymizer', async () => {
    const response = await fetch(`${base}api/anonymizer/dictionary?key=${encodeURIComponent('../outside')}`)
    expect(response.status).toBe(200)
    const body = await response.json() as { entries: unknown[] }
    expect(Array.isArray(body.entries)).toBe(true)
    expect(existsSync(path.join(root, 'outside.json'))).toBe(false)
    const traversal = await fetch(`${base}api/anonymizer/dictionary`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({
        key: '../../etc/passwd',
        entries: [],
      }),
    })
    expect(traversal.status).toBe(200)
    expect(existsSync('/etc/passwd.json')).toBe(false)
  })
})
