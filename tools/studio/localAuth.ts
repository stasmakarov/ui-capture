import { timingSafeEqual, randomBytes } from 'node:crypto'
import type http from 'node:http'
import { sendJson } from './presence.ts'

/** Заголовок, без которого студия не принимает изменяющие запросы. */
export const STUDIO_SECRET_HEADER = 'x-studio-secret'

export function createStudioSecret(): string {
  return randomBytes(32).toString('hex')
}

export function isMutatingMethod(method: string | undefined): boolean {
  const name = (method ?? '').toUpperCase()
  return name !== 'GET' && name !== 'HEAD' && name !== 'OPTIONS'
}

export function secretMatches(expected: string, provided: string | undefined): boolean {
  if (!provided) return false
  const left = Buffer.from(expected)
  const right = Buffer.from(provided)
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

/** Origin браузера для непрозрачного источника — строка «null». Пустой и отсутствующий тоже не годятся. */
export function mutationOrigin(origin: string | string[] | undefined): string | null {
  if (typeof origin !== 'string') return null
  const value = origin.trim()
  if (!value || value.toLowerCase() === 'null') return null
  return value
}

export function isStudioLoopbackOrigin(origin: string, port: number): boolean {
  try {
    const url = new URL(origin)
    const host = url.hostname
    const local = host === '127.0.0.1' || host === 'localhost' || host === '::1'
    return local && url.port === String(port)
  } catch {
    return false
  }
}

export function isLoopbackHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false
  const name = hostHeader.startsWith('[')
    ? hostHeader.slice(1, hostHeader.indexOf(']'))
    : hostHeader.replace(/:\d+$/, '')
  return name === '127.0.0.1' || name === 'localhost' || name === '::1'
}

/** true — ответ уже отправлен, обработчик должен остановиться. */
export function rejectUnauthenticatedMutation(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  secret: string,
): boolean {
  const header = request.headers[STUDIO_SECRET_HEADER]
  const provided = typeof header === 'string' ? header : undefined
  if (!secretMatches(secret, provided)) {
    sendJson(response, 403, { error: 'Нужен секрет этой студии' })
    return true
  }
  if (!mutationOrigin(request.headers.origin)) {
    sendJson(response, 403, { error: 'Запрос на изменение без Origin отклонён' })
    return true
  }
  return false
}
