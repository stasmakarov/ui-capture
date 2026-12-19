import { joinUrl, resolveApiBaseUrl } from './config.ts'

export type StorageLike = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export type TokenSet = {
  accessToken: string
  refreshToken: string
  expiresAt: number
  tokenType: string
}

export type PkceRecord = {
  verifier: string
  state: string
}

export type AuthClientOptions = {
  apiBaseUrl?: string
  clientId?: string
  redirectUri?: string
  scope?: string
  storage?: StorageLike
  pkceStorage?: StorageLike
  fetchImpl?: typeof fetch
  now?: () => number
  cryptoImpl?: Crypto
  navigate?: (url: string) => void
  replaceUrl?: (url: string) => void
  getOrigin?: () => string
}

type TokenResponse = {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  token_type?: string
}

const TOKEN_KEY = 'uitrainer.portal.tokens'
const PKCE_KEY = 'uitrainer.portal.pkce'
const REFRESH_SKEW_MS = 60_000
const CLIENT_ID = 'student-portal'
const SCOPE = 'portal'

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  for (const value of bytes) binary += String.fromCharCode(value)
  const base64 = btoa(binary)
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function randomUrlSafe(byteLength: number, cryptoImpl: Crypto = globalThis.crypto): string {
  const bytes = new Uint8Array(byteLength)
  cryptoImpl.getRandomValues(bytes)
  return base64UrlEncode(bytes)
}

export async function createCodeChallenge(verifier: string, cryptoImpl: Crypto = globalThis.crypto): Promise<string> {
  const digest = await cryptoImpl.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return base64UrlEncode(new Uint8Array(digest))
}

export async function createPkcePair(cryptoImpl: Crypto = globalThis.crypto): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomUrlSafe(32, cryptoImpl)
  const challenge = await createCodeChallenge(verifier, cryptoImpl)
  return { verifier, challenge }
}

export function createState(cryptoImpl: Crypto = globalThis.crypto): string {
  return randomUrlSafe(24, cryptoImpl)
}

export class AuthClient {
  readonly apiBaseUrl: string
  readonly clientId: string
  readonly scope: string
  private readonly storage: StorageLike
  private readonly pkceStorage: StorageLike
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly cryptoImpl: Crypto
  private readonly navigate: (url: string) => void
  private readonly replaceUrl: (url: string) => void
  private readonly getOrigin: () => string
  private readonly redirectUriOverride?: string
  private refreshInFlight: Promise<string> | null = null

  constructor(options: AuthClientOptions = {}) {
    this.apiBaseUrl = options.apiBaseUrl ?? resolveApiBaseUrl()
    this.clientId = options.clientId ?? CLIENT_ID
    this.scope = options.scope ?? SCOPE
    this.storage = options.storage ?? defaultSessionStorage()
    this.pkceStorage = options.pkceStorage ?? this.storage
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis)
    this.now = options.now ?? (() => Date.now())
    this.cryptoImpl = options.cryptoImpl ?? globalThis.crypto
    this.navigate = options.navigate ?? ((url) => {
      window.location.assign(url)
    })
    this.replaceUrl = options.replaceUrl ?? ((url) => {
      window.history.replaceState({}, '', url)
    })
    this.getOrigin = options.getOrigin ?? (() => window.location.origin)
    this.redirectUriOverride = options.redirectUri
  }

  redirectUri(): string {
    return this.redirectUriOverride ?? `${this.getOrigin()}/callback`
  }

  isAuthenticated(): boolean {
    const tokens = this.readTokens()
    return Boolean(tokens?.accessToken && tokens.refreshToken)
  }

  readTokens(): TokenSet | null {
    const raw = this.storage.getItem(TOKEN_KEY)
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw) as TokenSet
      if (!parsed?.accessToken || !parsed.refreshToken || typeof parsed.expiresAt !== 'number') return null
      return parsed
    } catch {
      return null
    }
  }

  async beginLogin(): Promise<void> {
    const { verifier, challenge } = await createPkcePair(this.cryptoImpl)
    const state = createState(this.cryptoImpl)
    this.pkceStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state } satisfies PkceRecord))
    const url = new URL(joinUrl(this.apiBaseUrl, '/oauth2/authorize'), this.getOrigin() || 'http://127.0.0.1')
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('client_id', this.clientId)
    url.searchParams.set('redirect_uri', this.redirectUri())
    url.searchParams.set('scope', this.scope)
    url.searchParams.set('state', state)
    url.searchParams.set('code_challenge', challenge)
    url.searchParams.set('code_challenge_method', 'S256')
    this.navigate(url.toString())
  }

  async handleCallback(search: string): Promise<TokenSet> {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
    const error = params.get('error')
    if (error) {
      this.clearPkce()
      this.replaceUrl('/')
      const description = params.get('error_description')
      throw new Error(description || 'Не удалось войти. Попробуйте ещё раз.')
    }
    const code = params.get('code')
    const state = params.get('state')
    const stored = this.readPkce()
    if (!code || !state || !stored || stored.state !== state) {
      this.clearPkce()
      this.replaceUrl('/')
      throw new Error('Не удалось подтвердить вход. Начните вход заново.')
    }
    try {
      const tokens = await this.exchangeCode(code, stored.verifier)
      this.clearPkce()
      this.replaceUrl('/')
      return tokens
    } catch (cause) {
      this.clearPkce()
      this.replaceUrl('/')
      throw cause instanceof Error ? cause : new Error('Не удалось получить токены входа.')
    }
  }

  async getAccessToken(): Promise<string> {
    const tokens = this.readTokens()
    if (!tokens) throw new Error('Нужно войти в портал')
    if (tokens.expiresAt - this.now() > REFRESH_SKEW_MS) return tokens.accessToken
    return this.refresh()
  }

  async refresh(): Promise<string> {
    if (this.refreshInFlight) return this.refreshInFlight
    this.refreshInFlight = this.doRefresh().finally(() => {
      this.refreshInFlight = null
    })
    return this.refreshInFlight
  }

  signOut(): void {
    this.storage.removeItem(TOKEN_KEY)
    this.clearPkce()
    this.replaceUrl('/')
  }

  private async exchangeCode(code: string, verifier: string): Promise<TokenSet> {
    const body = new URLSearchParams()
    body.set('grant_type', 'authorization_code')
    body.set('code', code)
    body.set('redirect_uri', this.redirectUri())
    body.set('client_id', this.clientId)
    body.set('code_verifier', verifier)
    return this.requestTokens(body)
  }

  private async doRefresh(): Promise<string> {
    const current = this.readTokens()
    if (!current?.refreshToken) {
      this.storage.removeItem(TOKEN_KEY)
      throw new Error('Сессия истекла. Войдите снова.')
    }
    const body = new URLSearchParams()
    body.set('grant_type', 'refresh_token')
    body.set('refresh_token', current.refreshToken)
    body.set('client_id', this.clientId)
    try {
      const next = await this.requestTokens(body, current.refreshToken)
      return next.accessToken
    } catch (cause) {
      this.storage.removeItem(TOKEN_KEY)
      throw cause instanceof Error ? cause : new Error('Сессия истекла. Войдите снова.')
    }
  }

  private async requestTokens(body: URLSearchParams, fallbackRefresh?: string): Promise<TokenSet> {
    const response = await this.fetchImpl(joinUrl(this.apiBaseUrl, '/oauth2/token'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    })
    if (!response.ok) {
      throw new Error('Не удалось получить токены входа.')
    }
    const payload = await response.json() as TokenResponse
    if (!payload.access_token) throw new Error('Сервер не вернул токен доступа.')
    const tokens: TokenSet = {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token || fallbackRefresh || '',
      expiresAt: this.now() + Math.max(1, payload.expires_in ?? 900) * 1000,
      tokenType: payload.token_type || 'Bearer',
    }
    if (!tokens.refreshToken) throw new Error('Сервер не вернул токен обновления.')
    this.storage.setItem(TOKEN_KEY, JSON.stringify(tokens))
    return tokens
  }

  private readPkce(): PkceRecord | null {
    const raw = this.pkceStorage.getItem(PKCE_KEY)
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw) as PkceRecord
      if (!parsed?.verifier || !parsed.state) return null
      return parsed
    } catch {
      return null
    }
  }

  private clearPkce(): void {
    this.pkceStorage.removeItem(PKCE_KEY)
  }
}

let defaultAuth: AuthClient | null = null

export function getAuth(): AuthClient {
  if (!defaultAuth) defaultAuth = new AuthClient()
  return defaultAuth
}

export function resetAuthForTests(): void {
  defaultAuth = null
}

function defaultSessionStorage(): StorageLike {
  if (typeof sessionStorage === 'undefined') {
    throw new Error('sessionStorage недоступен')
  }
  return sessionStorage
}
