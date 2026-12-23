import { randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type http from 'node:http'
import { isLoopbackHost } from './localAuth.ts'

export const EXTENSION_PAIRING_HEADER = 'x-extension-pairing'
export const EXTENSION_TOKEN_FILE = '.studio-extension.json'

export function createPairingToken(): string {
  return randomBytes(24).toString('hex')
}

export function pairingMatches(expected: string, provided: string | undefined): boolean {
  if (!provided) return false
  const left = Buffer.from(expected)
  const right = Buffer.from(provided)
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

export function pairingFromRequest(request: http.IncomingMessage): string | undefined {
  const header = request.headers[EXTENSION_PAIRING_HEADER]
  if (typeof header === 'string' && header.trim()) return header.trim()
  return undefined
}

export function isExtensionOrigin(origin: string | undefined): boolean {
  if (!origin) return true
  const value = origin.trim().toLowerCase()
  if (!value || value === 'null') return true
  return value.startsWith('chrome-extension://')
    || value.startsWith('moz-extension://')
}

export function rejectNonLoopback(request: http.IncomingMessage): string | null {
  if (!isLoopbackHost(request.headers.host)) return 'Расширение доступно только с этого компьютера'
  return null
}

export async function loadOrCreatePairingToken(dataDir: string): Promise<string> {
  const file = path.join(dataDir, EXTENSION_TOKEN_FILE)
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as { token?: unknown }
    if (typeof parsed.token === 'string' && /^[a-f0-9]{32,}$/i.test(parsed.token)) return parsed.token
  } catch {
    /* создаём новый токен */
  }
  const token = createPairingToken()
  await mkdir(dataDir, { recursive: true })
  await writeFile(file, JSON.stringify({ token }, null, 2))
  return token
}

export function redactSecrets(text: string, secrets: string[]): string {
  let safe = text
  for (const secret of secrets) {
    if (secret) safe = safe.split(secret).join('[скрыто]')
  }
  return safe
}
