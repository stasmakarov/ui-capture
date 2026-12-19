import { createServer, type ViteDevServer } from 'vite'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromium, type Browser, type Page, type Route } from 'playwright'

const API = 'http://127.0.0.1:8080'
const GROUP_ID = '11111111-1111-1111-1111-111111111111'
const COURSE_DONE = '22222222-2222-2222-2222-222222222221'
const COURSE_PROGRESS = '22222222-2222-2222-2222-222222222222'
const COURSE_OVERDUE = '22222222-2222-2222-2222-222222222223'
const LESSON_DONE = '33333333-3333-3333-3333-333333333331'
const LESSON_OPEN = '33333333-3333-3333-3333-333333333332'
const VERSION_OPEN = '44444444-4444-4444-4444-444444444442'
const ATTEMPT_ID = '55555555-5555-5555-5555-555555555555'
const USER_ID = '66666666-6666-6666-6666-666666666666'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

const SCREEN_HTML = `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Экран</title></head>
<body><button id="done-btn" type="button" data-hotspot="hs-done">Готово</button></body></html>`

const LESSON = {
  schemaVersion: 1,
  id: 'e2e-open-lesson',
  title: 'Открыть карточку',
  description: 'Один шаг для проверки портала',
  sourceSite: 'https://example.test',
  viewport: { width: 1280, height: 800 },
  screens: [{
    id: 's1',
    title: 'Экран',
    url: 'https://example.test/s1',
    html: 'screens/s1.html',
    screenshot: 'original/s1.png',
    viewport: { width: 1280, height: 800 },
    hotspots: [{
      id: 'hs-done',
      kind: 'button',
      label: 'Готово',
      selector: '#done-btn',
      box: { x: 20, y: 20, width: 120, height: 36 },
    }],
  }],
  steps: [{
    id: 'step-1',
    index: 0,
    screenId: 's1',
    action: 'click',
    hotspotId: 'hs-done',
    expectedValue: '',
    confirm: null,
    nextScreenId: null,
    instruction: 'Нажмите «Готово»',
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
  },
}

type Posted = { method: string; path: string; body: string }

describe('портал ученика', () => {
  let server: ViteDevServer
  let origin: string
  let browser: Browser

  beforeAll(async () => {
    process.env.VITE_API_BASE_URL = API
    server = await createServer({
      root: path.resolve('student-portal'),
      configFile: path.resolve('student-portal/vite.config.ts'),
      server: { host: '127.0.0.1', port: 0, strictPort: false },
    })
    await server.listen()
    const address = server.httpServer?.address()
    const port = typeof address === 'object' && address ? address.port : 5174
    origin = `http://127.0.0.1:${port}`
    browser = await chromium.launch({ headless: true })
  }, 120000)

  afterAll(async () => {
    await browser?.close()
    await server?.close()
  })

  it('проходит вход PKCE, курсы, урок в режиме Проверь и отправку попытки', async () => {
    const posted: Posted[] = []
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'ru-RU' })
    await mockPlatform(page, posted, origin)
    const shots = path.resolve('artifacts/student-portal')
    await mkdir(shots, { recursive: true })

    try {
      await page.goto(origin + '/')
      await page.getByRole('heading', { name: 'Тренажёр' }).waitFor()
      await page.getByRole('button', { name: 'Войти' }).click()
      await page.getByRole('heading', { name: 'Мои курсы' }).waitFor()
      await page.screenshot({ path: path.join(shots, 'dashboard.png') })

      expect(page.url()).toContain(origin)
      await expectVisible(page, 'Основы портала')
      await expectVisible(page, 'Практика реестра')
      await expectVisible(page, 'Работа с реестром')
      await expectVisible(page, 'Пройден')
      await expectVisible(page, 'В процессе')
      await expectVisible(page, 'Просрочен')
      await page.getByRole('progressbar').first().waitFor()
      await expectVisible(page, 'Срок:')
      await page.getByRole('tab', { name: 'Просроченные' }).click()
      await expectVisible(page, 'Работа с реестром')
      expect(await page.getByText('Основы портала').count()).toBe(0)
      await page.getByRole('tab', { name: 'Все' }).click()

      await page.getByRole('button', { name: /Работа с реестром/ }).click()
      await page.getByRole('heading', { name: 'Уроки курса' }).waitFor()
      await expectVisible(page, 'Найти карточку')
      await expectVisible(page, 'Открыть карточку')
      await expectVisible(page, 'Порог: 85%')
      await expectVisible(page, '2 попытки')
      await expectVisible(page, '0 попыток')
      await page.screenshot({ path: path.join(shots, 'course.png') })

      const openLesson = page.locator('.lesson-row', { hasText: 'Открыть карточку' })
      await openLesson.getByRole('button', { name: 'Проверь' }).click()
      await page.getByText('Режим: Проверь').waitFor()
      await page.getByText('Шаг 1 из 1').waitFor()
      const frame = page.frameLocator('iframe.frame')
      await frame.locator('#done-btn[data-hotspot="hs-done"]').waitFor()
      await frame.locator('#done-btn').click()
      await page.getByRole('heading', { name: 'Урок зачтён!' }).waitFor()
      await page.screenshot({ path: path.join(shots, 'attempt-summary.png') })

      expect(posted.some((item) => item.method === 'POST' && item.path === '/api/v1/attempts')).toBe(true)
      expect(posted.some((item) => item.method === 'POST' && item.path === `/api/v1/attempts/${ATTEMPT_ID}/step-results`)).toBe(true)
      expect(posted.some((item) => item.method === 'POST' && item.path === `/api/v1/attempts/${ATTEMPT_ID}/finish`)).toBe(true)
      const start = posted.find((item) => item.path === '/api/v1/attempts')
      expect(start?.body).toContain(VERSION_OPEN)
      expect(start?.body).toContain('TEST')
    } finally {
      await page.close()
    }
  }, 120000)
})

async function expectVisible(page: Page, text: string) {
  await page.getByText(text, { exact: false }).first().waitFor()
}

async function mockPlatform(page: Page, posted: Posted[], portalOrigin: string) {
  await page.route(`${API}/**`, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'OPTIONS') {
      await cors(route, 204, '')
      return
    }
    if (url.pathname === '/oauth2/authorize') {
      const redirect = url.searchParams.get('redirect_uri') ?? `${portalOrigin}/callback`
      const state = url.searchParams.get('state') ?? ''
      await route.fulfill({
        status: 302,
        headers: { Location: `${redirect}?code=e2e-code&state=${encodeURIComponent(state)}` },
      })
      return
    }
    if (url.pathname === '/oauth2/token' && request.method() === 'POST') {
      posted.push({ method: 'POST', path: url.pathname, body: request.postData() ?? '' })
      await json(route, {
        access_token: 'e2e-access',
        refresh_token: 'e2e-refresh',
        expires_in: 900,
        token_type: 'Bearer',
      })
      return
    }
    if (request.method() === 'POST') {
      posted.push({ method: 'POST', path: url.pathname, body: request.postData() ?? '' })
    }
    if (url.pathname === '/api/v1/me') {
      await json(route, {
        id: USER_ID,
        username: 'student',
        fullName: 'Ученик Сидоров',
        email: 'student@example.test',
        roles: ['student'],
      })
      return
    }
    if (url.pathname === '/api/v1/me/courses') {
      await json(route, courses())
      return
    }
    if (url.pathname === '/api/v1/me/progress') {
      await json(route, {
        totalCourses: 3,
        completedCourses: 1,
        overdueCourses: 1,
        inProgressCourses: 1,
        completedLessons: 3,
        totalAttempts: 4,
        recentAttempts: [],
      })
      return
    }
    if (url.pathname === `/api/v1/me/courses/${COURSE_OVERDUE}`) {
      await json(route, courseDetail())
      return
    }
    if (url.pathname === `/api/v1/lesson-versions/${VERSION_OPEN}/content`) {
      await route.fulfill({
        status: 200,
        headers: {
          ...corsHeaders(),
          'Content-Type': 'application/json',
          'X-Asset-Token': 'sig',
          'X-Asset-Token-Exp': String(Math.floor(Date.now() / 1000) + 600),
          'X-Asset-User': USER_ID,
        },
        body: JSON.stringify(LESSON),
      })
      return
    }
    if (url.pathname === `/api/v1/lesson-versions/${VERSION_OPEN}/asset-token`) {
      await json(route, { uid: USER_ID, exp: Math.floor(Date.now() / 1000) + 600, sig: 'sig' })
      return
    }
    if (url.pathname.startsWith(`/api/v1/lesson-versions/${VERSION_OPEN}/files/`)) {
      if (url.pathname.endsWith('.png')) {
        await route.fulfill({ status: 200, headers: { ...corsHeaders(), 'Content-Type': 'image/png' }, body: PNG })
        return
      }
      await route.fulfill({
        status: 200,
        headers: { ...corsHeaders(), 'Content-Type': 'text/html; charset=utf-8' },
        body: SCREEN_HTML,
      })
      return
    }
    if (url.pathname === '/api/v1/attempts' && request.method() === 'POST') {
      await json(route, { attemptId: ATTEMPT_ID, id: ATTEMPT_ID, status: 'IN_PROGRESS' }, 201)
      return
    }
    if (url.pathname === `/api/v1/attempts/${ATTEMPT_ID}/step-results` && request.method() === 'POST') {
      await json(route, [{ stepId: 'step-1', stepIndex: 0, correct: true }])
      return
    }
    if (url.pathname === `/api/v1/attempts/${ATTEMPT_ID}/finish` && request.method() === 'POST') {
      await json(route, {
        attemptId: ATTEMPT_ID,
        status: 'FINISHED',
        mode: 'TEST',
        score: 100,
        passScoreApplied: 85,
        passed: true,
        mistakes: 0,
        firstTryCorrect: 1,
        stepCount: 1,
        finishedAt: '2026-12-19T12:00:00Z',
      })
      return
    }
    await json(route, { error: `unexpected ${request.method()} ${url.pathname}` }, 404)
  })
}

function courses() {
  return [
    {
      groupId: GROUP_ID,
      groupName: 'Группа А',
      courseId: COURSE_DONE,
      title: 'Основы портала',
      description: 'Вводный курс',
      sortOrder: 1,
      accessible: true,
      status: 'COMPLETED',
      dueDate: '2026-12-30',
      completedLessons: 2,
      totalLessons: 2,
    },
    {
      groupId: GROUP_ID,
      groupName: 'Группа А',
      courseId: COURSE_PROGRESS,
      title: 'Практика реестра',
      description: 'Текущий курс',
      sortOrder: 2,
      accessible: true,
      status: 'IN_PROGRESS',
      dueDate: '2026-12-28',
      completedLessons: 1,
      totalLessons: 2,
    },
    {
      groupId: GROUP_ID,
      groupName: 'Группа А',
      courseId: COURSE_OVERDUE,
      title: 'Работа с реестром',
      description: 'Практика',
      sortOrder: 3,
      accessible: true,
      status: 'OVERDUE',
      dueDate: '2026-12-01',
      completedLessons: 1,
      totalLessons: 2,
    },
  ]
}

function courseDetail() {
  return {
    ...courses()[2],
    lessons: [
      {
        lessonId: LESSON_DONE,
        title: 'Найти карточку',
        sortOrder: 1,
        publishedVersionId: '44444444-4444-4444-4444-444444444441',
        stepCount: 4,
        effectivePassScore: 85,
        completed: true,
        bestScore: 90,
        attemptCount: 2,
        lastAttemptAt: '2026-12-10T10:00:00Z',
      },
      {
        lessonId: LESSON_OPEN,
        title: 'Открыть карточку',
        sortOrder: 2,
        publishedVersionId: VERSION_OPEN,
        stepCount: 1,
        effectivePassScore: 85,
        completed: false,
        bestScore: null,
        attemptCount: 0,
        lastAttemptAt: null,
      },
    ],
  }
}

function corsHeaders(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  }
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    headers: { ...corsHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function cors(route: Route, status: number, body: string) {
  await route.fulfill({ status, headers: corsHeaders(), body })
}
