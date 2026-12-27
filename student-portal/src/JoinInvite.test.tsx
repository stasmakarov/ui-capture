/** @vitest-environment jsdom */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AuthClient, type StorageLike } from './auth.ts'
import { PortalApi } from './api.ts'
import { PortalApp } from './PortalApp.tsx'
import type { CourseSummary, InvitePreview, Me, ProgressSummary } from './types.ts'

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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const me: Me = {
  id: 'u1',
  username: 'student',
  fullName: 'Студент Сидоров',
  email: 'student@example.test',
  roles: ['student'],
}

const courses: CourseSummary[] = []
const progress: ProgressSummary = {
  totalCourses: 0,
  completedCourses: 0,
  overdueCourses: 0,
  inProgressCourses: 0,
  completedLessons: 0,
  totalAttempts: 0,
  recentAttempts: [],
}

const preview: InvitePreview = {
  code: 'ABCD1234',
  valid: true,
  reason: null,
  message: null,
  groupName: 'Поток А',
  courseCount: 1,
  courseNames: ['Основы'],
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

describe('приглашения в группу', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/')
    localStorage.clear()
    sessionStorage.clear()
  })

  afterEach(() => {
    cleanup()
  })

  it('показывает приглашение без входа и предлагает регистрацию', async () => {
    window.history.replaceState({}, '', '/join/ABCD1234')
    const auth = new AuthClient({
      apiBaseUrl: 'https://platform.test',
      storage: memoryStorage(),
    })
    const api = new PortalApi({
      apiBaseUrl: 'https://platform.test',
      auth,
      fetchImpl: (async (input) => {
        const url = String(input)
        if (url.endsWith('/api/v1/public/invites/ABCD1234')) return jsonResponse(preview)
        return jsonResponse({ error: `unexpected ${url}` }, 404)
      }) as typeof fetch,
    })
    render(<PortalApp auth={auth} api={api} />)
    expect(await screen.findByRole('heading', { name: 'Приглашение в группу' })).toBeTruthy()
    expect(screen.getByText('Группа «Поток А»')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Войти' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Зарегистрироваться' })).toBeTruthy()
  })

  it('вступает в группу по кнопке, если студент уже вошел', async () => {
    const user = userEvent.setup()
    window.history.replaceState({}, '', '/join/ABCD1234')
    const auth = seedAuth()
    let joined = false
    const api = new PortalApi({
      apiBaseUrl: 'https://platform.test',
      auth,
      fetchImpl: (async (input, init) => {
        const url = String(input)
        if (url.endsWith('/api/v1/public/invites/ABCD1234')) return jsonResponse(preview)
        if (url.endsWith('/api/v1/me')) return jsonResponse(me)
        if (url.endsWith('/api/v1/me/courses')) return jsonResponse(joined ? [{
          groupId: 'g-new',
          groupName: 'Поток А',
          courseId: 'c-new',
          title: 'Основы',
          description: null,
          sortOrder: 1,
          accessible: true,
          status: 'NOT_STARTED',
          dueDate: null,
          completedLessons: 0,
          totalLessons: 1,
        }] : courses)
        if (url.endsWith('/api/v1/me/progress')) return jsonResponse(progress)
        if (url.endsWith('/api/v1/me/invites/ABCD1234/join') && init?.method === 'POST') {
          joined = true
          return jsonResponse({
            groupId: 'g-new',
            groupName: 'Поток А',
            status: 'ACTIVE',
            joined: true,
            created: true,
            alreadyMember: false,
            courseCount: 1,
            courses: [{ courseId: 'c-new', title: 'Основы' }],
          }, 201)
        }
        return jsonResponse({ error: `unexpected ${url}` }, 404)
      }) as typeof fetch,
    })
    render(<PortalApp auth={auth} api={api} />)
    expect(await screen.findByRole('button', { name: 'Вступить в группу' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Вступить в группу' }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Мои курсы' })).toBeTruthy()
    })
    expect(screen.getByText('Поток А')).toBeTruthy()
  })

  it('принимает код на кабинете через «Вступить по коду»', async () => {
    const user = userEvent.setup()
    const auth = seedAuth()
    const api = new PortalApi({
      apiBaseUrl: 'https://platform.test',
      auth,
      fetchImpl: (async (input, init) => {
        const url = String(input)
        if (url.endsWith('/api/v1/me')) return jsonResponse(me)
        if (url.endsWith('/api/v1/me/courses')) return jsonResponse(courses)
        if (url.endsWith('/api/v1/me/progress')) return jsonResponse(progress)
        if (url.includes('/api/v1/me/invites/') && init?.method === 'POST') {
          expect(url).toContain('/api/v1/me/invites/ABCD1234/join')
          return jsonResponse({
            groupId: 'g-new',
            groupName: 'Поток А',
            status: 'ACTIVE',
            joined: true,
            created: true,
            alreadyMember: false,
            courseCount: 1,
            courses: [{ courseId: 'c-new', title: 'Основы' }],
          }, 201)
        }
        return jsonResponse({ error: `unexpected ${url}` }, 404)
      }) as typeof fetch,
    })
    render(<PortalApp auth={auth} api={api} />)
    expect(await screen.findByRole('heading', { name: 'Мои курсы' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Вступить по коду' }))
    await user.type(screen.getByLabelText('Код или ссылка приглашения'), 'https://portal.test/join/abcd1234')
    await user.click(screen.getByRole('button', { name: 'Вступить в группу' }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Мои курсы' })).toBeTruthy()
    })
    expect(screen.getByText('Вы вступили в группу «Поток А».')).toBeTruthy()
  })
})
