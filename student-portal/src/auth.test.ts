import { describe, expect, it } from 'vitest'
import {
  AuthClient,
  createCodeChallenge,
  createPkcePair,
  type StorageLike,
} from './auth.ts'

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

describe('PKCE', () => {
  it('создаёт verifier и S256 challenge', async () => {
    const pair = await createPkcePair()
    expect(pair.verifier).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/)
    expect(pair.challenge).toMatch(/^[A-Za-z0-9\-_]+$/)
    expect(await createCodeChallenge(pair.verifier)).toBe(pair.challenge)
    expect(pair.challenge).not.toBe(pair.verifier)
  })
})

describe('AuthClient', () => {
  it('проверяет state и обменивает код на токены', async () => {
    const storage = memoryStorage()
    const navigated: string[] = []
    const replaced: string[] = []
    const bodies: string[] = []
    const auth = new AuthClient({
      apiBaseUrl: 'https://platform.test',
      storage,
      redirectUri: 'http://127.0.0.1:5174/callback',
      getOrigin: () => 'http://127.0.0.1:5174',
      navigate: (url) => {
        navigated.push(url)
      },
      replaceUrl: (url) => {
        replaced.push(url)
      },
      fetchImpl: (async (_input, init) => {
        bodies.push(String(init?.body))
        return jsonResponse({
          access_token: 'access-1',
          refresh_token: 'refresh-1',
          expires_in: 900,
          token_type: 'Bearer',
        })
      }) as typeof fetch,
    })

    await auth.beginLogin()
    expect(navigated).toHaveLength(1)
    const authorize = new URL(navigated[0] ?? '')
    expect(authorize.pathname).toBe('/oauth2/authorize')
    expect(authorize.searchParams.get('client_id')).toBe('student-portal')
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256')
    expect(authorize.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:5174/callback')
    const state = authorize.searchParams.get('state')
    expect(state).toBeTruthy()

    await expect(auth.handleCallback(`?code=abc&state=wrong`)).rejects.toThrow(/state|вход/i)

    await auth.beginLogin()
    const nextState = new URL(navigated[1] ?? '').searchParams.get('state')
    const tokens = await auth.handleCallback(`?code=abc&state=${nextState}`)
    expect(tokens.accessToken).toBe('access-1')
    expect(tokens.refreshToken).toBe('refresh-1')
    expect(auth.isAuthenticated()).toBe(true)
    expect(replaced.at(-1)).toBe('/')
    expect(bodies.at(-1)).toContain('grant_type=authorization_code')
    expect(bodies.at(-1)).toContain('code_verifier=')
    expect(bodies.at(-1)).toContain('client_id=student-portal')
  })

  it('обновляет токен одним запросом при параллельных вызовах', async () => {
    const storage = memoryStorage()
    let refreshCalls = 0
    let now = 1_000_000
    storage.setItem('uitrainer.portal.tokens', JSON.stringify({
      accessToken: 'old-access',
      refreshToken: 'refresh-1',
      expiresAt: now + 10_000,
      tokenType: 'Bearer',
    }))
    const auth = new AuthClient({
      apiBaseUrl: 'https://platform.test',
      storage,
      now: () => now,
      fetchImpl: (async (_input, init) => {
        const body = String(init?.body)
        expect(body).toContain('grant_type=refresh_token')
        expect(body).toContain('refresh_token=refresh-1')
        expect(body).toContain('client_id=student-portal')
        refreshCalls += 1
        await new Promise((resolve) => setTimeout(resolve, 30))
        return jsonResponse({
          access_token: 'new-access',
          refresh_token: 'refresh-2',
          expires_in: 900,
          token_type: 'Bearer',
        })
      }) as typeof fetch,
    })

    const [first, second] = await Promise.all([auth.getAccessToken(), auth.getAccessToken()])
    expect(first).toBe('new-access')
    expect(second).toBe('new-access')
    expect(refreshCalls).toBe(1)
    now += 1
    expect(await auth.getAccessToken()).toBe('new-access')
    expect(refreshCalls).toBe(1)
  })

  it('очищает токены при выходе', () => {
    const storage = memoryStorage()
    const replaced: string[] = []
    storage.setItem('uitrainer.portal.tokens', JSON.stringify({
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: Date.now() + 60_000,
      tokenType: 'Bearer',
    }))
    const auth = new AuthClient({
      storage,
      replaceUrl: (url) => {
        replaced.push(url)
      },
    })
    auth.signOut()
    expect(auth.isAuthenticated()).toBe(false)
    expect(replaced).toEqual(['/'])
  })
})
