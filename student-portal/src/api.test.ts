/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it } from 'vitest'
import { AuthClient, type StorageLike } from './auth.ts'
import { PortalApi } from './api.ts'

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

describe('PortalApi', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('повторяет запрос после 401 и обновления токена', async () => {
    const storage = memoryStorage()
    storage.setItem('uitrainer.portal.tokens', JSON.stringify({
      accessToken: 'stale',
      refreshToken: 'refresh-1',
      expiresAt: Date.now() + 10 * 60_000,
      tokenType: 'Bearer',
    }))
    const auth = new AuthClient({
      apiBaseUrl: 'https://platform.test',
      storage,
      fetchImpl: (async (input, init) => {
        const url = String(input)
        if (url.endsWith('/oauth2/token')) {
          expect(String(init?.body)).toContain('grant_type=refresh_token')
          return jsonResponse({
            access_token: 'fresh',
            refresh_token: 'refresh-2',
            expires_in: 900,
            token_type: 'Bearer',
          })
        }
        throw new Error(`unexpected auth fetch ${url}`)
      }) as typeof fetch,
    })

    const seen: string[] = []
    const api = new PortalApi({
      apiBaseUrl: 'https://platform.test',
      auth,
      fetchImpl: (async (input, init) => {
        const url = String(input)
        const headers = new Headers(init?.headers)
        seen.push(`${url} ${headers.get('Authorization')}`)
        if (url.endsWith('/api/v1/me') && headers.get('Authorization') === 'Bearer stale') {
          return jsonResponse({ error: 'unauthorized' }, 401)
        }
        if (url.endsWith('/api/v1/me') && headers.get('Authorization') === 'Bearer fresh') {
          return jsonResponse({
            id: 'u1',
            username: 'student',
            fullName: 'Ученик Сидоров',
            email: null,
            roles: ['student'],
          })
        }
        return jsonResponse({ error: 'not found' }, 404)
      }) as typeof fetch,
    })

    const me = await api.me()
    expect(me.fullName).toBe('Ученик Сидоров')
    expect(seen).toEqual([
      'https://platform.test/api/v1/me Bearer stale',
      'https://platform.test/api/v1/me Bearer fresh',
    ])
  })

  it('отправляет отложенную очередь попыток через flushPendingQueues', async () => {
    const storage = memoryStorage()
    storage.setItem('uitrainer.portal.tokens', JSON.stringify({
      accessToken: 'jwt',
      refreshToken: 'refresh-1',
      expiresAt: Date.now() + 10 * 60_000,
      tokenType: 'Bearer',
    }))
    const auth = new AuthClient({ apiBaseUrl: 'https://platform.test', storage })
    localStorage.setItem('uitrainer.attempt.queue.index', JSON.stringify(['attempt-1']))
    localStorage.setItem('uitrainer.attempt.queue.attempt-1', JSON.stringify({
      attemptId: 'attempt-1',
      clientId: 'client-1',
      apiBaseUrl: 'https://platform.test',
      lessonVersionId: 'version-1',
      pending: [{
        stepId: 'step-1',
        stepIndex: 0,
        correct: true,
        firstTry: true,
        wrongCount: 0,
        wrongTargetCount: 0,
        wrongValueCount: 0,
        hintShown: false,
        timeMs: 100,
        completedAt: '2026-12-19T00:00:00.000Z',
      }],
    }))

    const calls: string[] = []
    const api = new PortalApi({
      apiBaseUrl: 'https://platform.test',
      auth,
      fetchImpl: (async (input, init) => {
        calls.push(`${init?.method ?? 'GET'} ${String(input)}`)
        return jsonResponse({ recorded: 1 })
      }) as typeof fetch,
    })

    await api.syncPendingAttempts()
    expect(calls).toContain('POST https://platform.test/api/v1/attempts/attempt-1/step-results')
    const leftover = JSON.parse(localStorage.getItem('uitrainer.attempt.queue.attempt-1') ?? '{}') as { pending: unknown[] }
    expect(leftover.pending).toEqual([])
  })

  it('запрашивает курс самозаписи без groupId', async () => {
    const storage = memoryStorage()
    storage.setItem('uitrainer.portal.tokens', JSON.stringify({
      accessToken: 'jwt',
      refreshToken: 'refresh-1',
      expiresAt: Date.now() + 10 * 60_000,
      tokenType: 'Bearer',
    }))
    const auth = new AuthClient({ apiBaseUrl: 'https://platform.test', storage })
    const seen: string[] = []
    const api = new PortalApi({
      apiBaseUrl: 'https://platform.test',
      auth,
      fetchImpl: (async (input) => {
        seen.push(String(input))
        return jsonResponse({
          groupId: null,
          groupName: 'Самозапись',
          selfEnrolled: true,
          courseId: 'c-self',
          title: 'Курс',
          description: null,
          sortOrder: null,
          accessible: true,
          status: 'NOT_STARTED',
          dueDate: null,
          completedLessons: 0,
          totalLessons: 1,
          lessons: [],
        })
      }) as typeof fetch,
    })
    const detail = await api.course('c-self', null)
    expect(detail.groupName).toBe('Самозапись')
    expect(seen[0]).toBe('https://platform.test/api/v1/me/courses/c-self')
  })
})
