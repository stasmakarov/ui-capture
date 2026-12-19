const SECRET_HEADER = 'X-Studio-Secret'

let pending: Promise<string> | null = null

/** Секрет этого запуска студии. Его отдаёт только локальная страница студии. */
export function studioSecret(): Promise<string> {
  if (!pending) {
    pending = fetch('/api/session')
      .then(async (response) => {
        if (!response.ok) throw new Error('Нет сессии студии')
        const body = await response.json() as { secret?: string }
        if (!body.secret) throw new Error('Нет сессии студии')
        return body.secret
      })
      .catch((error: unknown) => {
        pending = null
        throw error
      })
  }
  return pending
}

/** fetch с секретом на POST/PUT/DELETE/PATCH. GET и HEAD идут как есть. */
export async function studioFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  const method = (init.method ?? 'GET').toUpperCase()
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    headers.set(SECRET_HEADER, await studioSecret())
  }
  return fetch(input, { ...init, headers })
}
