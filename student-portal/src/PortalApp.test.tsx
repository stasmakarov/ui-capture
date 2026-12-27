/** @vitest-environment jsdom */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Lesson } from '../../shared/lesson.ts'
import type { LessonPlayerProps } from '../../player/src/LessonPlayer.tsx'
import { AuthClient, type StorageLike } from './auth.ts'
import { PortalApi } from './api.ts'
import { PortalApp } from './PortalApp.tsx'
import type { CourseDetail, CourseSummary, Me, ProgressSummary } from './types.ts'

function memoryStorage(): StorageLike {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
}

const me: Me = {
  id: 'u1',
  username: 'student',
  fullName: 'Ученик Сидоров',
  email: 'student@example.test',
  roles: ['student'],
}

const courses: CourseSummary[] = [
  {
    groupId: 'g1',
    groupName: 'Группа А',
    courseId: 'c-done',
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
    groupId: 'g1',
    groupName: 'Группа А',
    courseId: 'c-overdue',
    title: 'Работа с реестром',
    description: 'Практика',
    sortOrder: 2,
    accessible: true,
    status: 'OVERDUE',
    dueDate: '2026-12-01',
    completedLessons: 1,
    totalLessons: 3,
  },
  {
    groupId: 'g2',
    groupName: 'Группа Б',
    courseId: 'c-locked',
    title: 'Следующий модуль',
    description: 'Откроется после предыдущего',
    sortOrder: 1,
    accessible: false,
    status: 'NOT_STARTED',
    dueDate: null,
    completedLessons: 0,
    totalLessons: 2,
  },
]

const progress: ProgressSummary = {
  totalCourses: 3,
  completedCourses: 1,
  overdueCourses: 1,
  inProgressCourses: 0,
  completedLessons: 3,
  totalAttempts: 5,
  recentAttempts: [],
}

const courseDetail: CourseDetail = {
  ...courses[1]!,
  lessons: [
    {
      lessonId: 'l1',
      title: 'Найти карточку',
      sortOrder: 1,
      publishedVersionId: 'v1',
      stepCount: 4,
      effectivePassScore: 85,
      completed: true,
      bestScore: 90,
      attemptCount: 2,
      lastAttemptAt: '2026-12-10T10:00:00Z',
    },
    {
      lessonId: 'l2',
      title: 'Открыть вкладку',
      sortOrder: 2,
      publishedVersionId: 'v2',
      stepCount: 3,
      effectivePassScore: 85,
      completed: false,
      bestScore: null,
      attemptCount: 0,
      lastAttemptAt: null,
    },
  ],
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function seedAuth(): AuthClient {
  const storage = memoryStorage()
  storage.setItem('uitrainer.portal.tokens', JSON.stringify({
    accessToken: 'jwt',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 10 * 60_000,
    tokenType: 'Bearer',
  }))
  return new AuthClient({
    apiBaseUrl: 'https://platform.test',
    storage,
    replaceUrl: (url) => {
      window.history.replaceState({}, '', url)
    },
  })
}

function mockApi(auth: AuthClient): PortalApi {
  return new PortalApi({
    apiBaseUrl: 'https://platform.test',
    auth,
    fetchImpl: (async (input) => {
      const url = String(input)
      if (url.endsWith('/api/v1/me')) return jsonResponse(me)
      if (url.endsWith('/api/v1/me/courses')) return jsonResponse(courses)
      if (url.endsWith('/api/v1/me/progress')) return jsonResponse(progress)
      if (url.includes('/api/v1/me/courses/c-overdue')) return jsonResponse(courseDetail)
      return jsonResponse({ error: `unexpected ${url}` }, 404)
    }) as typeof fetch,
  })
}

const previewLesson: Lesson = {
  schemaVersion: 1,
  id: 'preview-lesson',
  title: 'Черновик закупки',
  description: 'Превью',
  sourceSite: 'https://example.test',
  viewport: { width: 1280, height: 800 },
  screens: [
    {
      id: 's1',
      title: 'Экран 1',
      url: 'https://example.test/s1',
      html: 'screens/s1.html',
      screenshot: 'original/s1.png',
      viewport: { width: 1280, height: 800 },
      hotspots: [],
    },
    {
      id: 's2',
      title: 'Экран 2',
      url: 'https://example.test/s2',
      html: 'screens/s2.html',
      screenshot: '',
      viewport: { width: 1280, height: 800 },
      hotspots: [],
    },
  ],
  steps: [
    {
      id: 'step-1',
      index: 0,
      screenId: 's1',
      action: 'click',
      hotspotId: 'h1',
      expectedValue: '',
      confirm: null,
      nextScreenId: 's2',
      instruction: 'Нажмите центр экрана',
      hint: '',
      errorText: '',
    },
    {
      id: 'step-2',
      index: 1,
      screenId: 's2',
      action: 'click',
      hotspotId: 'h2',
      expectedValue: '',
      confirm: null,
      nextScreenId: null,
      instruction: 'Откройте карточку',
      hint: '',
      errorText: '',
    },
  ],
  meta: {
    generatedAt: '2026-12-21T00:00:00.000Z',
    generator: 'test',
    stepCount: 2,
    manuallyEditedSteps: 0,
    autoStepRatio: 1,
    fidelity: [],
    warnings: [],
    defaultRenderMode: 'screenshot',
  },
}

function StubPlayer({ lessonVersionId, initialMode, onAttemptFinished, onExit }: LessonPlayerProps) {
  return (
    <div>
      <p>Плеер {lessonVersionId} · {initialMode}</p>
      <button
        type="button"
        onClick={() => onAttemptFinished?.({
          score: 90,
          passScoreApplied: 85,
          passed: true,
          mistakes: 1,
          firstTryCorrect: 3,
          stepCount: 4,
          finishedAt: '2026-12-19T12:00:00Z',
          mode: 'TEST',
        })}
      >
        Завершить попытку
      </button>
      <button type="button" onClick={() => onExit?.()}>Выйти из урока</button>
    </div>
  )
}

function PreviewStubPlayer({ source, onLessonReady }: LessonPlayerProps) {
  useEffect(() => {
    void source.loadLesson().then((lesson) => onLessonReady?.(lesson))
  }, [onLessonReady, source])
  return <p>Плеер · try</p>
}

describe('PortalApp', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/')
    localStorage.clear()
  })

  afterEach(() => {
    cleanup()
  })

  it('показывает экран входа без сессии', () => {
    const auth = new AuthClient({
      apiBaseUrl: 'https://platform.test',
      storage: memoryStorage(),
    })
    render(<PortalApp auth={auth} api={mockApi(auth)} player={StubPlayer} />)
    expect(screen.getByRole('heading', { name: 'Вход' })).toBeTruthy()
    expect(screen.getAllByText('Тренажёр FinXXI').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Войти' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Регистрация' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Открытые курсы без входа' })).toBeTruthy()
  })

  it('открывает форму регистрации с экрана входа', async () => {
    const user = userEvent.setup()
    const auth = new AuthClient({
      apiBaseUrl: 'https://platform.test',
      storage: memoryStorage(),
    })
    render(<PortalApp auth={auth} api={mockApi(auth)} player={StubPlayer} />)
    await user.click(screen.getByRole('button', { name: 'Регистрация' }))
    expect(await screen.findByRole('heading', { name: 'Регистрация' })).toBeTruthy()
    expect(screen.getByText(/\.ru, \.рф, \.su или vk.com/)).toBeTruthy()
  })

  it('открывает каталог /free без входа', async () => {
    const user = userEvent.setup()
    const auth = new AuthClient({
      apiBaseUrl: 'https://platform.test',
      storage: memoryStorage(),
    })
    const api = new PortalApi({
      apiBaseUrl: 'https://platform.test',
      auth,
      fetchImpl: (async (input) => {
        const url = String(input)
        if (url.endsWith('/api/v1/public/courses')) {
          return jsonResponse([{
            courseId: 'free-1',
            title: 'Открытый вводный курс',
            description: 'Можно пройти без входа',
            code: 'FREE',
            totalLessons: 1,
          }])
        }
        return jsonResponse({ error: `unexpected ${url}` }, 404)
      }) as typeof fetch,
    })
    render(<PortalApp auth={auth} api={api} player={StubPlayer} />)
    await user.click(screen.getByRole('button', { name: 'Открытые курсы без входа' }))
    expect(await screen.findByRole('heading', { name: 'Открытые курсы' })).toBeTruthy()
    expect(screen.getByText('Открытый вводный курс')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Записаться на курс' })).toBeTruthy()
  })

  it('показывает самозаписанный курс без groupId', async () => {
    const auth = seedAuth()
    const selfCourse: CourseSummary = {
      groupId: null,
      groupName: 'Самозапись',
      selfEnrolled: true,
      courseId: 'c-self',
      title: 'Открытый курс самозаписи',
      description: 'Без группы',
      sortOrder: null,
      accessible: true,
      status: 'NOT_STARTED',
      dueDate: null,
      completedLessons: 0,
      totalLessons: 1,
    }
    const api = new PortalApi({
      apiBaseUrl: 'https://platform.test',
      auth,
      fetchImpl: (async (input) => {
        const url = String(input)
        if (url.endsWith('/api/v1/me')) return jsonResponse(me)
        if (url.endsWith('/api/v1/me/courses')) return jsonResponse([selfCourse])
        if (url.endsWith('/api/v1/me/progress')) return jsonResponse(progress)
        if (url.includes('/api/v1/me/courses/c-self') && !url.includes('groupId=')) {
          return jsonResponse({
            ...selfCourse,
            lessons: [{
              lessonId: 'l-self',
              title: 'Первый урок',
              sortOrder: 1,
              publishedVersionId: 'v-self',
              stepCount: 2,
              effectivePassScore: 85,
              completed: false,
              bestScore: null,
              attemptCount: 0,
              lastAttemptAt: null,
            }],
          })
        }
        return jsonResponse({ error: `unexpected ${url}` }, 404)
      }) as typeof fetch,
    })
    const user = userEvent.setup()
    render(<PortalApp auth={auth} api={api} player={StubPlayer} />)
    expect(await screen.findByRole('heading', { name: 'Самозапись' })).toBeTruthy()
    expect(screen.getByText('Открытый курс самозаписи')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Открытый курс самозаписи/ }))
    expect(await screen.findByRole('heading', { name: 'Уроки курса' })).toBeTruthy()
    expect(screen.getByText('Самозапись')).toBeTruthy()
  })

  it('показывает бейдж Откроется и не даёт стартовать будущий курс', async () => {
    const user = userEvent.setup()
    const auth = seedAuth()
    const upcoming: CourseSummary = {
      groupId: 'g1',
      groupName: 'Группа А',
      courseId: 'c-soon',
      title: 'Курс следующей недели',
      description: 'Ещё закрыт',
      sortOrder: 3,
      accessible: true,
      status: 'NOT_STARTED',
      dueDate: null,
      availableFrom: '2099-01-15T09:00:00Z',
      completedLessons: 0,
      totalLessons: 1,
    }
    const api = new PortalApi({
      apiBaseUrl: 'https://platform.test',
      auth,
      fetchImpl: (async (input) => {
        const url = String(input)
        if (url.endsWith('/api/v1/me')) return jsonResponse(me)
        if (url.endsWith('/api/v1/me/courses')) return jsonResponse([upcoming])
        if (url.endsWith('/api/v1/me/progress')) return jsonResponse(progress)
        if (url.includes('/api/v1/me/courses/c-soon')) {
          return jsonResponse({
            ...upcoming,
            lessons: [{
              lessonId: 'l-soon',
              title: 'Будущий урок',
              sortOrder: 1,
              publishedVersionId: 'v-soon',
              stepCount: 2,
              effectivePassScore: 85,
              completed: false,
              bestScore: null,
              attemptCount: 0,
              lastAttemptAt: null,
              availableFrom: upcoming.availableFrom,
            }],
          })
        }
        return jsonResponse({ error: `unexpected ${url}` }, 404)
      }) as typeof fetch,
    })
    render(<PortalApp auth={auth} api={api} player={StubPlayer} />)
    expect(await screen.findByText('Курс следующей недели')).toBeTruthy()
    expect(screen.getAllByText(/Откроется/).length).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: /Курс следующей недели/ }))
    expect(await screen.findByRole('heading', { name: 'Уроки курса' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Проверь' })).toHaveProperty('disabled', true)
  })

  it('показывает курсы со статусами просрочки, блокировки и завершения', async () => {
    const auth = seedAuth()
    render(<PortalApp auth={auth} api={mockApi(auth)} player={StubPlayer} />)
    expect(await screen.findByRole('heading', { name: 'Мои курсы' })).toBeTruthy()
    expect(screen.getByText('Ученик Сидоров')).toBeTruthy()
    expect(screen.getByText('Основы портала')).toBeTruthy()
    expect(screen.getByText('Пройден')).toBeTruthy()
    expect(screen.getByText('Просрочен')).toBeTruthy()
    expect(screen.getByText('Доступ откроется позже')).toBeTruthy()
    expect(screen.getByText('Попытки')).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Просроченные' })).toBeTruthy()
  })

  it('открывает список уроков, запускает урок и показывает итог попытки', async () => {
    const user = userEvent.setup()
    const auth = seedAuth()
    render(<PortalApp auth={auth} api={mockApi(auth)} player={StubPlayer} />)
    await screen.findByRole('heading', { name: 'Мои курсы' })
    await user.click(screen.getByRole('button', { name: /Работа с реестром/ }))
    expect(await screen.findByRole('heading', { name: 'Уроки курса' })).toBeTruthy()
    expect(screen.getByText('Найти карточку')).toBeTruthy()
    expect(screen.getAllByText(/Порог: 85%/).length).toBeGreaterThan(0)
    expect(screen.getByText('Пройден · 90%')).toBeTruthy()
    expect(screen.getByText('Не пройден')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Материалы курса' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Проверь' }))
    expect(await screen.findByText('Плеер v2 · test')).toBeTruthy()
    expect(screen.getByText('Режим: Проверь')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Завершить попытку' }))
    expect(await screen.findByRole('heading', { name: 'Урок зачтён!' })).toBeTruthy()
    expect(screen.getByText('90%')).toBeTruthy()
    expect(screen.getByText('85%')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Попробовать ещё раз' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'К списку уроков' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'К списку уроков' }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Уроки курса' })).toBeTruthy()
    })
  })

  it('показывает материалы курса и скрывает блок без материалов', async () => {
    const user = userEvent.setup()
    const auth = seedAuth()
    const withMaterials: CourseDetail = {
      ...courseDetail,
      materials: [
        {
          id: 'm-file',
          type: 'FILE',
          title: 'Памятка PDF',
          description: 'Кратко о курсе',
          fileName: 'pamyatka.pdf',
          contentType: 'application/pdf',
          fileSize: 2048,
          downloadUrl: '/api/portal/courses/c-overdue/materials/m-file/download',
          externalUrl: null,
        },
        {
          id: 'm-link',
          type: 'LINK',
          title: 'Нормативный акт',
          description: null,
          fileName: null,
          contentType: null,
          fileSize: null,
          downloadUrl: null,
          externalUrl: 'https://publication.pravo.gov.ru/document/1',
        },
      ],
    }
    const api = new PortalApi({
      apiBaseUrl: 'https://platform.test',
      auth,
      fetchImpl: (async (input) => {
        const url = String(input)
        if (url.endsWith('/api/v1/me')) return jsonResponse(me)
        if (url.endsWith('/api/v1/me/courses')) return jsonResponse(courses)
        if (url.endsWith('/api/v1/me/progress')) return jsonResponse(progress)
        if (url.includes('/api/v1/me/courses/c-overdue')) return jsonResponse(withMaterials)
        return jsonResponse({ error: `unexpected ${url}` }, 404)
      }) as typeof fetch,
    })
    render(<PortalApp auth={auth} api={api} player={StubPlayer} />)
    await screen.findByRole('heading', { name: 'Мои курсы' })
    await user.click(screen.getByRole('button', { name: /Работа с реестром/ }))
    expect(await screen.findByRole('heading', { name: 'Материалы курса' })).toBeTruthy()
    expect(screen.getByText('Памятка PDF')).toBeTruthy()
    expect(screen.getByText('PDF')).toBeTruthy()
    expect(screen.getByText('Нормативный акт')).toBeTruthy()
    expect(screen.getByText('Ссылка')).toBeTruthy()
    expect(screen.getByText('publication.pravo.gov.ru')).toBeTruthy()
    const link = screen.getByRole('link', { name: 'Открыть' })
    expect(link.getAttribute('href')).toBe('https://publication.pravo.gov.ru/document/1')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('показывает материалы на открытом курсе /free', async () => {
    const user = userEvent.setup()
    const auth = new AuthClient({
      apiBaseUrl: 'https://platform.test',
      storage: memoryStorage(),
    })
    const api = new PortalApi({
      apiBaseUrl: 'https://platform.test',
      auth,
      fetchImpl: (async (input) => {
        const url = String(input)
        if (url.endsWith('/api/v1/public/courses')) {
          return jsonResponse([{
            courseId: 'free-1',
            title: 'Открытый вводный курс',
            description: 'Можно пройти без входа',
            code: 'FREE',
            totalLessons: 1,
          }])
        }
        if (url.endsWith('/api/v1/public/courses/free-1')) {
          return jsonResponse({
            courseId: 'free-1',
            title: 'Открытый вводный курс',
            description: 'Можно пройти без входа',
            code: 'FREE',
            totalLessons: 1,
            lessons: [{
              lessonId: 'l-free',
              title: 'Первый урок',
              sortOrder: 1,
              publishedVersionId: 'v-free',
              stepCount: 2,
              effectivePassScore: 85,
            }],
            materials: [{
              id: 'm-zip',
              type: 'FILE',
              title: 'Архив шаблонов',
              description: null,
              fileName: 'templates.zip',
              contentType: 'application/zip',
              fileSize: 4096,
              downloadUrl: '/api/public/courses/free-1/materials/m-zip/download',
              externalUrl: null,
            }],
          })
        }
        return jsonResponse({ error: `unexpected ${url}` }, 404)
      }) as typeof fetch,
    })
    render(<PortalApp auth={auth} api={api} player={StubPlayer} />)
    await user.click(screen.getByRole('button', { name: 'Открытые курсы без входа' }))
    expect(await screen.findByRole('heading', { name: 'Открытые курсы' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Открытый вводный курс/ }))
    expect(await screen.findByRole('heading', { name: 'Материалы курса' })).toBeTruthy()
    expect(screen.getByText('Архив шаблонов')).toBeTruthy()
    expect(screen.getByText('ZIP')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Скачать' })).toBeTruthy()
  })

  it('открывает превью без входа и не создаёт попытку', async () => {
    window.history.replaceState({}, '', '/preview/demo-token')
    const auth = new AuthClient({
      apiBaseUrl: 'https://platform.test',
      storage: memoryStorage(),
    })
    const calls: string[] = []
    const fetchImpl = (async (input) => {
      const url = String(input)
      calls.push(url)
      if (url.endsWith('/api/preview/demo-token')) {
        return jsonResponse({
          lessonId: 'l1',
          title: 'Черновик закупки',
          status: 'DRAFT',
          statusLabel: 'Черновик',
          currentVersionId: 'v2',
          publishedVersionId: 'v1',
          initialVersionId: 'v2',
          expiresAt: '2026-12-21T15:00:00Z',
          versions: [
            { id: 'v1', versionNo: 1, publishedFlag: true, createdAt: '2026-12-01T00:00:00Z' },
            { id: 'v2', versionNo: 2, publishedFlag: false, createdAt: '2026-12-20T00:00:00Z' },
          ],
        })
      }
      if (url.includes('/api/preview/demo-token/versions/') && url.endsWith('/content')) {
        return jsonResponse(previewLesson)
      }
      return jsonResponse({ error: `unexpected ${url}` }, 404)
    }) as typeof fetch
    const api = new PortalApi({
      apiBaseUrl: 'https://platform.test',
      auth,
      fetchImpl,
    })
    try {
      render(<PortalApp auth={auth} api={api} player={PreviewStubPlayer} previewFetch={fetchImpl} />)
      expect(await screen.findByText('Черновик закупки')).toBeTruthy()
      expect(screen.getByText('Превью')).toBeTruthy()
      expect(screen.getByText('Черновик')).toBeTruthy()
      expect(screen.getByLabelText('Версия урока')).toBeTruthy()
      expect(screen.getByRole('option', { name: 'v1' })).toBeTruthy()
      expect(screen.getByRole('option', { name: 'v2' })).toBeTruthy()
      expect(screen.queryByRole('tab', { name: 'Покажи' })).toBeNull()
      expect(screen.queryByRole('tab', { name: 'Попробуй' })).toBeNull()
      expect(screen.queryByRole('tab', { name: 'Проверь' })).toBeNull()
      expect(screen.getByLabelText('Подсветить мишень')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Закрыть превью' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Скрыть шаги' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Показать шаги' })).toBeNull()
      expect(screen.getByText(/Плеер\s+· try/)).toBeTruthy()
      expect(await screen.findByRole('button', { name: 'Шаг 1: Нажмите центр экрана' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Шаг 2: Откройте карточку' })).toBeTruthy()
      const thumb = document.querySelector('.preview-thumb img')
      expect(thumb?.getAttribute('loading')).toBe('lazy')
      expect(screen.getByText('Нет снимка')).toBeTruthy()
      expect(calls.some((item) => item.includes('/api/v1/attempts'))).toBe(false)
    } finally {
      cleanup()
    }
  })
})
